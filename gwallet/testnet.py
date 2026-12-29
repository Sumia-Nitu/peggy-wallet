"""Public-testnet run: produces REAL on-chain transaction hashes (successes AND
policy rejections) for the submission's execution evidence.

Setup (once):
  1. Install Foundry and create three encrypted keystore accounts:
       cast wallet new                       # repeat 3x, note the private keys privately
       cast wallet import gw-parent  --interactive
       cast wallet import gw-student --interactive
       cast wallet import gw-agent   --interactive
     Use the same password for all three and save it in a file:
       echo 'your-password' > ~/.gw-pass && chmod 600 ~/.gw-pass
  2. Get free Sepolia ETH for all three addresses from a faucet.
  3. Copy .env.example to .env (chmod 600) and fill in GW_RPC_URL.
  4. python -m gwallet testnet

Delays are shortened (payee activation 2 minutes, large-payment wait 1 minute)
because real time cannot be fast-forwarded on a public chain. A full run takes
about 6-8 minutes and costs only test ETH.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from .agent import h32
from .chain import Chain
from .config import Config, redact
from .wallet import TESTNET_FAST, USD, Roles, Wallet


def demo_address(label: str) -> str:
    return "0x" + hashlib.sha256(f"guardianwallet-demo:{label}".encode()).hexdigest()[:40]


def run_testnet(out_dir: Path, env_file: Path = Path(".env")) -> dict:
    cfg = Config.from_env(env_file)
    if cfg.mode != "testnet":
        raise SystemExit("Set GW_MODE=testnet in .env (see .env.example).")
    chain = Chain(cfg)
    chain_id = int(chain.rpc("eth_chainId"), 16)
    from .config import check_chain
    check_chain(chain_id)
    names = {"agent": cfg.agent_account, "parent": cfg.guardian_accounts[0], "student": cfg.guardian_accounts[1]}
    addr = {k: chain.address_of(v) for k, v in names.items()}
    chain.account_names = {addr[k].lower(): names[k] for k in names}
    roles = Roles(deployer=addr["parent"], parent=addr["parent"], student=addr["student"], agent=addr["agent"],
                  university=demo_address("university"), hostel=demo_address("hostel"),
                  landlord=demo_address("landlord"), attacker=demo_address("attacker"),
                  attacker2=demo_address("attacker2"), aunt=demo_address("aunt"),
                  sentinel=demo_address("sentinel"), lp=addr["parent"])
    evidence = []

    def rec(label, tx):
        evidence.append({"step": label, "tx_hash": tx.tx_hash, "status": "success" if tx.ok else "rejected",
                         "error": tx.error, "explorer": f"{cfg.explorer}/tx/{tx.tx_hash}"})
        print(f"  {label:<55} {'OK' if tx.ok else 'REJECTED ' + tx.error:<28} {tx.tx_hash}")

    print("Deploying (testnet, fast delays) ...")
    w = Wallet.deploy(chain, roles, TESTNET_FAST, fund_usd=30_000)
    for h in w.deploy_txs:
        evidence.append({"step": "deploy", "tx_hash": h, "status": "success", "explorer": f"{cfg.explorer}/tx/{h}"})
    rec("addPayee university (parent)", w.add_payee(roles.parent, roles.university, 20_000 * USD))
    rec("addPayee hostel (parent)", w.add_payee(roles.parent, roles.hostel, 900 * USD))
    rec("agentPay hostel BEFORE activation", w.agent_pay(roles.hostel, 100 * USD, h32("t0"), h32("t0")))
    print("Waiting for the payee activation delay ...")
    chain.advance(TESTNET_FAST.payee_activation_delay + 15)
    rec("agentPay hostel 600", w.agent_pay(roles.hostel, 600 * USD, h32("t1"), h32("d1")))
    rec("agentPay attacker (fooled AI)", w.agent_pay(roles.attacker, 500 * USD, h32("t2"), h32("d2")))
    rec("agentPay university 5,000 without guardians", w.agent_pay(roles.university, 5_000 * USD, h32("t3"), h32("d3")))
    rec("agent setLimits (stolen key)", w.tx(roles.agent, "setLimits", (2**127, 2**127, 2**127, 0, 0)))
    rec("agentSwap with no slippage protection", w.tx(roles.agent, "agentSwap", 1_000 * USD, 0, h32("s0")))
    rec("agent replays invoice t1", w.agent_pay(roles.hostel, 600 * USD, h32("t1"), h32("d4")))
    p = w.agent_propose(roles.university, 14_500 * USD, h32("tuition"), h32("d5"))
    rec("agentPropose tuition 14,500", p)
    pid = w.proposal_id(p)
    rec("approve (parent)", w.tx(roles.parent, "approvePayment", pid))
    rec("execute with 1 approval", w.tx(roles.agent, "executePayment", pid))
    rec("approve (student)", w.tx(roles.student, "approvePayment", pid))
    print("Waiting for the large-payment safety wait ...")
    chain.advance(TESTNET_FAST.large_timelock + 15)
    rec("execute after 2 approvals + wait", w.tx(roles.agent, "executePayment", pid))
    rec("anchorAudit", w.tx(roles.agent, "anchorAudit", h32(evidence), len(evidence)))
    out = {"network_chain_id": chain_id, "wallet": w.address, "token": w.token,
           "wallet_explorer": f"{cfg.explorer}/address/{w.address}", "config": cfg.describe(), "transactions": evidence}
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "testnet_evidence.json").write_text(redact(json.dumps(out, indent=2), keep_hashes=True))
    print(f"Evidence written to {out_dir / 'testnet_evidence.json'}")
    return out
