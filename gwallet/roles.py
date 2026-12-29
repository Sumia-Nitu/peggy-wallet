"""Role-based components with least privilege.

  Planner     reads chain state, writes plans. Has NO signing ability.
  Executor    the only component that signs as the agent. Accepts only intents that
              pass intent verification, allows only the agent's functions, and keeps a
              write-ahead journal so retries, timeouts and crashes never cause a
              duplicate payment (idempotency).
  Monitor     the sentinel: read-only except two on-chain powers (pause, revokeAgent).
              Auto-pauses on attack signals and raises alerts for guardians.
  Reconciler  read-only: checks the journal against on-chain receipts.

Transaction states: PREPARED -> VERIFIED -> SUBMITTING -> SUBMITTED -> CONFIRMED
                    or BLOCKED (intent check) / REJECTED (contract) / FAILED / PENDING
"""
from __future__ import annotations

import hashlib
import json
import time
from dataclasses import dataclass, field
from typing import Optional

from .chain import ChainError, TxResult
from .intent import Intent, explain, prepare, verify
from .wallet import Wallet


class ReadOnly:
    """Chain view without signing: planner, monitor (except sentinel calls) and reconciler use this."""

    def __init__(self, w: Wallet) -> None:
        self._w = w

    def view(self, fn, *args):
        return self._w.view(fn, *args)

    def send(self, *a, **k):
        raise PermissionError("read-only component cannot sign transactions")


def intent_key(it: Intent) -> str:
    """Idempotency key: WHAT should happen (kind, recipient, asset, amount, invoice, network), not the
    agent's wording or reasoning. Re-planning the same invoice therefore resumes, never duplicates."""
    body = {k: (v.lower() if isinstance(v, str) else v) for k, v in it.__dict__.items()
            if k not in ("description", "decision_hash")}
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=str).encode()).hexdigest()[:20]


@dataclass
class ExecResult:
    state: str
    intent_id: str
    tx: Optional[TxResult] = None
    checks: list = field(default_factory=list)
    explanation: dict = field(default_factory=dict)
    attempts: int = 0
    note: str = ""


class Executor:
    def __init__(self, w: Wallet, names: dict, verify_intents: bool = True, monitor: Optional["Monitor"] = None,
                 log=None, journal_path=None) -> None:
        self.w, self.names = w, names
        self.verify_intents = verify_intents
        self.monitor = monitor
        self.log = log
        self.journal_path = journal_path
        self.journal: dict[str, dict] = {}
        if journal_path is not None and journal_path.exists():
            self.journal = json.loads(journal_path.read_text())      # resume after a crash
        self.tamper_hook = None          # test hook: simulates a compromised preparer

    def _j(self, iid: str, **kw) -> None:
        self.journal.setdefault(iid, {}).update(kw)
        if self.journal_path is not None:      # write-ahead: persisted before the next step runs
            safe = {k: {kk: vv for kk, vv in v.items() if kk != "result"} for k, v in self.journal.items()}
            self.journal_path.write_text(json.dumps(safe, default=str))
        if self.log is not None:
            self.log.append("journal", {"intent_id": iid, **{k: v for k, v in kw.items() if k != "explanation"}},
                            "executor", self.w.chain.clock)

    def execute(self, it: Intent, gas: int = 1_500_000, gas_price: Optional[int] = None,
                confirm_polls: int = 600) -> ExecResult:
        iid = intent_key(it)
        j = self.journal.get(iid)
        if j and j.get("state") in ("CONFIRMED", "REJECTED", "BLOCKED"):
            res = j.get("result")
            if res is None and j.get("tx_hash"):
                res = self.w.chain.result(j["tx_hash"])
            return ExecResult(j["state"], iid, res, note="idempotent: already finalised, not resent")
        if j and j.get("state") in ("SUBMITTING", "SUBMITTED", "PENDING"):
            return self._resume(it, iid, j, gas, confirm_polls)

        tx = prepare(self.w, it, self.w.roles.agent)
        if gas_price:
            tx.gas_price = gas_price
        tx.gas = gas
        if self.tamper_hook:
            self.tamper_hook(tx)
        self._j(iid, state="PREPARED", intent=it.__dict__)
        expl = explain(self.w, tx, self.names)
        v = verify(self.w, it, tx) if self.verify_intents else None
        if v is not None and not v.ok:
            self._j(iid, state="BLOCKED", failed=[c[0] for c in v.failed()])
            if self.monitor:
                self.monitor.alert("intent_mismatch", f"blocked before signing: {', '.join(c[0] for c in v.failed())}")
            return ExecResult("BLOCKED", iid, checks=v.checks, explanation=expl,
                              note="prepared transaction did not match the intent")
        self._j(iid, state="VERIFIED")
        if it.kind == "pay" and self.w.view("invoiceUsed", it.invoice_hash):
            self._j(iid, state="BLOCKED", failed=["invoice already paid on-chain"])
            return ExecResult("BLOCKED", iid, explanation=expl, note="invoice already paid on-chain (duplicate)")
        return self._submit(it, iid, tx, gas, confirm_polls, expl, v.checks if v else [])

    def _submit(self, it, iid, tx, gas, polls, expl, checks, attempt=1) -> ExecResult:
        nonce = self.w.chain.nonce(tx.sender)
        self._j(iid, state="SUBMITTING", nonce=nonce, gas=gas)
        try:
            h = self.w.chain.submit(tx.sender, tx.to, tx.data, gas=gas, gas_price=tx.gas_price, nonce=nonce)
        except ChainError as e:
            self._j(iid, state="SUBMITTING", error=str(e))
            return ExecResult("UNKNOWN", iid, explanation=expl, attempts=attempt,
                              note=f"submission outcome unknown ({e}); will reconcile before any retry")
        self._j(iid, state="SUBMITTED", tx_hash=h)
        return self._await(it, iid, h, gas, polls, expl, checks, attempt)

    def _await(self, it, iid, h, gas, polls, expl, checks, attempt) -> ExecResult:
        res = None
        for _ in range(max(1, polls)):
            try:
                res = self.w.chain.result(h, wait=False)
            except ChainError:
                res = None
            if res is not None:
                break
            time.sleep(0.02)
        if res is None:
            self._j(iid, state="PENDING", tx_hash=h)
            return ExecResult("PENDING", iid, explanation=expl, attempts=attempt,
                              note="submitted, not yet confirmed: reported as pending, never as paid")
        if res.ok:
            self._j(iid, state="CONFIRMED", tx_hash=h, result=res)
            return ExecResult("CONFIRMED", iid, res, checks, expl, attempt)
        if res.error == "OutOfGas" and attempt < 2:
            self._j(iid, state="FAILED", tx_hash=h, error="OutOfGas")
            tx = prepare(self.w, it, self.w.roles.agent)
            return self._submit(it, iid, tx, gas * 4, polls, expl, checks, attempt + 1)
        self._j(iid, state="REJECTED", tx_hash=h, error=res.error, result=res)
        if self.monitor:
            self.monitor._seen_hashes = getattr(self.monitor, "_seen_hashes", set()) | {h}
            self.monitor.on_rejection(res)
        return ExecResult("REJECTED", iid, res, checks, expl, attempt, note=f"contract rejected: {res.error}")

    def _resume(self, it, iid, j, gas, polls) -> ExecResult:
        """Recover after a timeout, lost response or crash WITHOUT sending twice."""
        h = j.get("tx_hash")
        if not h:
            h = self._find_by_nonce(self.w.roles.agent, j["nonce"])
        if h:
            self._j(iid, tx_hash=h, state="SUBMITTED", note="recovered existing transaction")
            r = self._await(it, iid, h, gas, polls, {}, [], 1)
            if r.state != "PENDING" or self._seen(h):
                r.note = (r.note + "; " if r.note else "") + "resumed existing transaction, no resend"
                return r
        # Nothing on chain or in the mempool: the transaction was dropped. Re-send with the SAME nonce,
        # so at most one of the two can ever be mined.
        tx = prepare(self.w, it, self.w.roles.agent)
        h2 = self.w.chain.submit(tx.sender, tx.to, tx.data, gas=gas, gas_price=tx.gas_price, nonce=j["nonce"])
        self._j(iid, state="SUBMITTED", tx_hash=h2, note="re-sent with the same nonce after drop")
        r = self._await(it, iid, h2, gas, polls, {}, [], 2)
        r.note = (r.note + "; " if r.note else "") + "re-sent dropped transaction with the same nonce"
        return r

    def _seen(self, h: str) -> bool:
        return self.w.chain.rpc("eth_getTransactionByHash", [h]) is not None

    def _find_by_nonce(self, sender: str, nonce: int) -> Optional[str]:
        c = self.w.chain
        try:
            pool = c.rpc("txpool_content")
            for status in ("pending", "queued"):
                acct = {k.lower(): v for k, v in pool.get(status, {}).items()}.get(sender.lower(), {})
                if str(nonce) in acct:
                    return acct[str(nonce)]["hash"]
        except ChainError:
            pass
        latest = int(c.rpc("eth_blockNumber"), 16)
        for b in range(latest, max(-1, latest - 50), -1):
            blk = c.rpc("eth_getBlockByNumber", [hex(b), True])
            for tx in blk["transactions"]:
                if tx["from"].lower() == sender.lower() and int(tx["nonce"], 16) == nonce:
                    return tx["hash"]
        return None


class Monitor:
    """Sentinel bot. Read-only except pause() and revokeAgent()."""

    def __init__(self, w: Wallet, enabled: bool = True, max_rejections: int = 3, window_s: int = 3600,
                 log=None) -> None:
        self.w, self.enabled = w, enabled
        self.max_rejections, self.window_s = max_rejections, window_s
        self.rejections: list[int] = []
        self.alerts: list[dict] = []
        self.actions: list = []
        self.log = log
        self.last_block = 0

    def alert(self, kind: str, msg: str) -> None:
        a = {"kind": kind, "message": msg, "clock": self.w.chain.clock}
        self.alerts.append(a)
        if self.log is not None:
            self.log.append("security_event", a, "monitor", self.w.chain.clock)

    def on_rejection(self, res: TxResult) -> None:
        if not self.enabled:
            return
        now = self.w.chain.clock
        self.rejections = [t for t in self.rejections if now - t < self.window_s] + [now]
        self.alert("policy_rejection", f"contract rejected an agent transaction: {res.error}")
        if len(self.rejections) >= self.max_rejections and not self.w.view("paused"):
            p = self.w.tx(self.w.roles.sentinel, "pause")
            r = self.w.tx(self.w.roles.sentinel, "revokeAgent")
            self.actions += [p, r]
            self.alert("auto_pause", f"{len(self.rejections)} rejections within {self.window_s // 60} minutes: "
                                     "wallet paused and agent key revoked by the sentinel. Guardians must review.")

    def scan_chain(self) -> None:
        """Poll new blocks: failed agent transactions count as attack signals even if they
        bypassed our executor (e.g. an attacker using a stolen agent key directly)."""
        if not self.enabled:
            return
        c = self.w.chain
        latest = int(c.rpc("eth_blockNumber"), 16)
        start = getattr(self, "scan_block", latest - 1) + 1
        for b in range(start, latest + 1):
            blk = c.rpc("eth_getBlockByNumber", [hex(b), True])
            for tx in blk["transactions"]:
                if tx["from"].lower() == self.w.roles.agent.lower() and (tx.get("to") or "").lower() == self.w.address.lower():
                    if tx["hash"] in getattr(self, "_seen_hashes", set()):
                        continue
                    rc = c.rpc("eth_getTransactionReceipt", [tx["hash"]])
                    if int(rc["status"], 16) == 0:
                        self._seen_hashes = getattr(self, "_seen_hashes", set()) | {tx["hash"]}
                        self.on_rejection(c.result(tx["hash"]))
        self.scan_block = latest

    def scan_events(self) -> None:
        """Turn on-chain events into guardian alerts (new payees, proposals, admin ops)."""
        if not self.enabled:
            return
        for lg in self.w.chain.logs(self.w.address, self.last_block + 1):
            self.last_block = max(self.last_block, int(lg["blockNumber"], 16))
            d = self.w.abi.decode_log(lg)
            if not d:
                continue
            name, a = d
            if name == "PayeeAdded":
                self.alert("new_payee", f"payee {a['payee'][:10]}… added by {a['by'][:10]}…; veto window open until "
                                        f"{a['activeAt']}")
            elif name == "AdminSubmitted":
                self.alert("admin_change", f"admin action #{a['id']} submitted; executable after {a['eta']}")
            elif name == "PaymentProposed":
                self.alert("approval_needed", f"payment #{a['id']} of {a['amount'] / 1e6:,.0f} tUSD awaits approval")
