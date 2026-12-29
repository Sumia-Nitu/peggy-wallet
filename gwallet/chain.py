"""Chain adapter.

local    Launches a private Anvil node with a fixed genesis timestamp and a
         virtual clock, and sends transactions from Anvil's unlocked dev
         accounts (no private keys anywhere). Every run is bit-for-bit
         reproducible: same transactions, same hashes, same outcomes.
testnet  Signs with Foundry's `cast` using an ENCRYPTED keystore + password
         file. The RPC URL is passed through the environment, never argv.

Rejected transactions are still SENT (with a fixed gas limit), so a policy
violation produces a real, mined transaction with status 0: verifiable
evidence that the contract, not the agent, said no.
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from dataclasses import dataclass, field
from typing import Optional

from .abi import Contract
from .config import Config, redact

GENESIS_TS = 1_790_000_000        # fixed so every replay is identical
GAS_PRICE = 2_000_000_000         # legacy, fixed for deterministic tx hashes
GAS_LIMIT = 1_500_000
BLOCK_STEP = 12


@dataclass
class TxResult:
    tx_hash: str
    status: int
    block: int
    error: str = ""
    error_args: list = field(default_factory=list)
    logs: list = field(default_factory=list)
    contract_address: Optional[str] = None
    gas_used: int = 0

    @property
    def ok(self) -> bool:
        return self.status == 1


class ChainError(Exception):
    pass


def _free_port(preferred: int) -> int:
    for port in (preferred, 0):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    raise ChainError("no free port")


class Chain:
    def __init__(self, cfg: Optional[Config] = None, port: int = 8547) -> None:
        self.cfg = cfg or Config()
        self.proc = None
        self.faults: dict = {}           # failure injection: rpc_down (int), lose_response_after_submit (bool)
        self.clock = GENESIS_TS
        self.wallet_abi = Contract("GuardianWallet")
        self.token_abi = Contract("TestUSD")
        if self.cfg.mode == "local":
            self._start_anvil(port)
        else:
            self.url = None
            self.clock = int(time.time())

    # ------------------------------------------------------------------ lifecycle
    def _start_anvil(self, port: int) -> None:
        anvil = shutil.which("anvil")
        if not anvil:
            raise ChainError("Foundry's `anvil` is not installed. See README.")
        port = _free_port(port)
        self.url = f"http://127.0.0.1:{port}"
        self.proc = subprocess.Popen(
            [anvil, "--port", str(port), "--chain-id", "31337", "--timestamp", str(GENESIS_TS),
             "--block-base-fee-per-gas", "1000000000", "--gas-price", str(GAS_PRICE), "--accounts", "12",
             "--balance", "10000", "--silent"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                self.rpc("eth_chainId")
                break
            except Exception:
                time.sleep(0.1)
        else:
            self.close()
            raise ChainError("anvil did not start")
        self.accounts = self.rpc("eth_accounts")

    def close(self) -> None:
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except Exception:
                self.proc.kill()
            self.proc = None

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.close()

    # ------------------------------------------------------------------ JSON-RPC
    def rpc(self, method: str, params: Optional[list] = None):
        if self.faults.get("rpc_down", 0) > 0 and not method.startswith(("evm_", "anvil_", "debug_")):
            self.faults["rpc_down"] -= 1
            raise ChainError("RPC endpoint unavailable (injected fault)")
        url = self.url or (self.cfg.rpc_url.reveal() if self.cfg.rpc_url else "")
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params or []}).encode()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
        if getattr(self, "_opener", None) is None:
            self._opener = (urllib.request.build_opener(urllib.request.ProxyHandler({})) if self.url
                            else urllib.request.build_opener())
        with self._opener.open(req, timeout=60) as r:
            res = json.loads(r.read().decode())
        if "error" in res:
            raise ChainError(redact(json.dumps(res["error"])))
        return res["result"]

    # ------------------------------------------------------------------ time
    def advance(self, seconds: int) -> None:
        """Move the virtual clock forward (local) or wait in real time (testnet)."""
        if self.cfg.mode == "local":
            self.clock += seconds
            self.rpc("evm_setNextBlockTimestamp", [hex(self.clock)])
            self.rpc("evm_mine")
        else:
            time.sleep(seconds)

    def now(self) -> int:
        blk = self.rpc("eth_getBlockByNumber", ["latest", False])
        return int(blk["timestamp"], 16)

    def snapshot(self) -> str:
        return self.rpc("evm_snapshot")

    def revert(self, snap: str, clock: int) -> None:
        self.rpc("evm_revert", [snap])
        self.clock = clock

    # ------------------------------------------------------------------ transactions
    def submit(self, sender: str, to: Optional[str], data: str, gas: int = GAS_LIMIT,
               gas_price: int = GAS_PRICE, nonce: Optional[int] = None) -> str:
        """Broadcast without waiting. Returns the transaction hash."""
        if self.cfg.mode == "local":
            self.clock += BLOCK_STEP
            self.rpc("evm_setNextBlockTimestamp", [hex(self.clock)])
            tx = {"from": sender, "data": data, "gas": hex(gas), "gasPrice": hex(gas_price)}
            if to:
                tx["to"] = to
            if nonce is not None:
                tx["nonce"] = hex(nonce)
            h = self.rpc("eth_sendTransaction", [tx])
        else:
            self._pending_revert = self._simulate(sender, to, data) if to else None
            h = self._cast_send(sender, to, data, gas)
        if self.faults.get("lose_response_after_submit"):
            self.faults["lose_response_after_submit"] = False
            self.last_lost_hash = h
            raise ChainError("connection lost after submit (injected fault)")
        return h

    def result(self, h: str, abi: Optional[Contract] = None, gas: int = GAS_LIMIT,
               wait: bool = True) -> Optional[TxResult]:
        """Receipt for a submitted transaction (None if still pending and wait=False)."""
        abi = abi or self.wallet_abi
        rc = self._receipt(h) if wait else self.rpc("eth_getTransactionReceipt", [h])
        if rc is None:
            return None
        res = TxResult(h, int(rc["status"], 16), int(rc["blockNumber"], 16), logs=rc.get("logs", []),
                       contract_address=rc.get("contractAddress"), gas_used=int(rc["gasUsed"], 16))
        if not res.ok:
            data_hex = self._revert_data(h) if self.cfg.mode == "local" else getattr(self, "_pending_revert", "")
            res.error, res.error_args = abi.decode_error(data_hex or "")
            tx = self.rpc("eth_getTransactionByHash", [h]) or {}
            if res.error == "UnknownRevert" and tx and int(tx.get("gas", "0x0"), 16) == res.gas_used:
                res.error = "OutOfGas"
        return res

    def send(self, sender: str, to: Optional[str], data: str, abi: Optional[Contract] = None,
             gas: int = GAS_LIMIT, gas_price: int = GAS_PRICE) -> TxResult:
        return self.result(self.submit(sender, to, data, gas, gas_price), abi, gas)

    def nonce(self, addr: str, pending: bool = True) -> int:
        return int(self.rpc("eth_getTransactionCount", [addr, "pending" if pending else "latest"]), 16)

    def set_automine(self, on: bool) -> None:
        self.rpc("evm_setAutomine", [on])

    def mine(self) -> None:
        self.clock += BLOCK_STEP
        self.rpc("evm_setNextBlockTimestamp", [hex(self.clock)])
        self.rpc("evm_mine")

    def call(self, to: str, data: str, sender: Optional[str] = None) -> str:
        tx = {"to": to, "data": data}
        if sender:
            tx["from"] = sender
        return self.rpc("eth_call", [tx, "latest"])

    def _receipt(self, h: str) -> dict:
        for _ in range(600):
            try:
                rc = self.rpc("eth_getTransactionReceipt", [h])
            except ChainError:
                rc = None
            if rc:
                return rc
            time.sleep(0.05 if self.cfg.mode == "local" else 2)
        raise ChainError(f"no receipt for {h}")

    def _revert_data(self, h: str) -> str:
        try:
            tr = self.rpc("debug_traceTransaction", [h, {"tracer": "callTracer"}])
            return tr.get("output", "") or ""
        except ChainError:
            return ""

    def _simulate(self, sender: str, to: str, data: str) -> str:
        try:
            self.call(to, data, sender)
            return ""
        except ChainError as e:
            try:
                return json.loads(str(e)).get("data", "") or ""
            except Exception:
                return ""

    def _cast_send(self, sender: str, to: Optional[str], data: str, gas: int) -> str:
        cast = shutil.which("cast")
        if not cast:
            raise ChainError("Foundry's `cast` is required for testnet mode.")
        env = dict(os.environ, ETH_RPC_URL=self.cfg.rpc_url.reveal())   # secret via env, not argv
        account = getattr(self, "account_names", {}).get(sender.lower(), sender)
        args = [cast, "send", "--async", "--legacy", "--gas-limit", str(gas), "--account", account,
                "--password-file", str(self.cfg.password_file)]
        args += ["--create", data] if not to else [to, data]
        out = subprocess.run(args, env=env, capture_output=True, text=True)
        if out.returncode != 0:
            raise ChainError(redact(out.stderr.strip()))
        return out.stdout.strip().split()[-1]

    def address_of(self, account: str) -> str:
        """Resolve a keystore account name to its address (testnet)."""
        if account.startswith("0x"):
            return account
        cast = shutil.which("cast")
        out = subprocess.run([cast, "wallet", "address", "--account", account, "--password-file",
                              str(self.cfg.password_file)], capture_output=True, text=True, check=True)
        return out.stdout.strip()

    def logs(self, address: str, from_block: int = 0) -> list:
        return self.rpc("eth_getLogs", [{"address": address, "fromBlock": hex(from_block), "toBlock": "latest"}])
