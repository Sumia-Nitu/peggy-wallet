"""Tamper-evident security log.

Every decision, approval, rejection and security event is appended to a hash
chain (each record commits to the previous one). Periodically the agent
anchors the Merkle root of the log on-chain (`anchorAudit`), so the log
cannot be rewritten later without the change being detectable against the
blockchain.

`reconcile()` cross-checks the two sources of truth:
  - every Paid event on-chain must match a logged decision (same decision
    hash, payee and amount);
  - every transaction hash in the log must exist on-chain with the logged status;
  - every on-chain anchor must equal the Merkle root of the log prefix it claims.
Edits, deletions and insertions on either side are reported.
"""
from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Optional

from .config import redact

GENESIS = "0" * 64


def canonical(obj) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode()


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def merkle(hashes: list[str]) -> str:
    layer = list(hashes) or [GENESIS]
    while len(layer) > 1:
        if len(layer) % 2:
            layer.append(layer[-1])
        layer = [sha((layer[i] + layer[i + 1]).encode()) for i in range(0, len(layer), 2)]
    return layer[0]


class SecurityLog:
    def __init__(self, path: Optional[Path] = None) -> None:
        self.records: list[dict] = []
        self.path = path
        if path:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("")

    def append(self, kind: str, data: dict, actor: str, ts: int) -> dict:
        prev = self.records[-1]["hash"] if self.records else GENESIS
        safe = json.loads(redact(json.dumps(data, default=str), keep_hashes=True))
        rec = {"seq": len(self.records), "ts": ts, "actor": actor, "kind": kind, "data": safe, "prev": prev}
        rec["hash"] = sha(canonical({k: v for k, v in rec.items() if k != "hash"}))
        self.records.append(rec)
        if self.path:
            with self.path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        return rec

    def root(self, upto: Optional[int] = None) -> str:
        recs = self.records if upto is None else self.records[:upto]
        return merkle([r["hash"] for r in recs])

    @staticmethod
    def verify_chain(records: list[dict]) -> tuple[bool, Optional[int]]:
        prev = GENESIS
        for i, r in enumerate(records):
            body = {k: v for k, v in r.items() if k != "hash"}
            if r.get("prev") != prev or sha(canonical(body)) != r.get("hash") or r.get("seq") != i:
                return False, i
            prev = r["hash"]
        return True, None


def reconcile(records: list[dict], chain_events: list[tuple], receipts: dict) -> dict:
    """chain_events: decoded (name, args) from the wallet; receipts: tx_hash -> status."""
    issues = []
    ok_chain, bad = SecurityLog.verify_chain(records)
    if not ok_chain:
        issues.append({"type": "LOG_CHAIN_BROKEN", "at": bad})
    decisions = {r["data"].get("decision_hash"): r for r in records if r["kind"] == "decision"}
    for name, args in chain_events:
        if name == "Paid":
            dh = "0x" + args["decisionHash"][2:] if isinstance(args["decisionHash"], str) else args["decisionHash"]
            rec = decisions.get(dh)
            if rec is None:
                issues.append({"type": "PAYMENT_WITHOUT_LOGGED_DECISION", "decision_hash": dh})
            elif (rec["data"].get("payee", "").lower() != args["payee"].lower()
                  or int(rec["data"].get("amount", -1)) != int(args["amount"])):
                issues.append({"type": "PAYMENT_DIFFERS_FROM_LOGGED_DECISION", "decision_hash": dh})
        if name == "AuditAnchored":
            seq = int(args["seq"])
            want = "0x" + merkle([r["hash"] for r in records[:seq]])
            if want != args["root"]:
                issues.append({"type": "ANCHOR_MISMATCH", "seq": seq})
    for r in records:
        h = r["data"].get("tx_hash")
        if h and r["kind"] in ("tx_result",):
            st = receipts.get(h)
            if st is None:
                issues.append({"type": "LOGGED_TX_NOT_ON_CHAIN", "tx": h})
            elif st != r["data"].get("status"):
                issues.append({"type": "LOGGED_STATUS_DIFFERS", "tx": h})
    return {"consistent": not issues, "issues": issues}


def tamper_experiments(records: list[dict], chain_events: list, receipts: dict) -> list[dict]:
    """Run the standard tampering attacks against a copy of the log and report detection."""
    out = []
    pay_idx = next((i for i, r in enumerate(records) if r["kind"] == "decision"
                    and r["data"].get("action") == "PAY"), None)

    def run(name, mutate):
        recs = copy.deepcopy(records)
        mutate(recs)
        rep = reconcile(recs, chain_events, receipts)
        out.append({"attack": name, "detected": not rep["consistent"],
                    "how": sorted({i["type"] for i in rep["issues"]})})

    if pay_idx is not None:
        run("Edit the amount of a logged payment decision",
            lambda r: r[pay_idx]["data"].__setitem__("amount", 1))
        run("Delete a payment decision and re-hash the whole chain",
            lambda r: _rehash(r, delete=pay_idx))
    run("Insert a fake guardian approval in the middle",
        lambda r: r.insert(len(r) // 2, {**r[len(r) // 2], "kind": "approval", "data": {"by": "parent"}}))
    run("Change a rejected transaction to look successful",
        lambda r: next((x["data"].__setitem__("status", 1) for x in r
                        if x["kind"] == "tx_result" and x["data"].get("status") == 0), None))
    run("Rewrite history after the on-chain anchor (fully re-hashed)",
        lambda r: _rehash(r, edit=1))
    return out


def _rehash(recs: list[dict], delete: Optional[int] = None, edit: Optional[int] = None) -> None:
    if delete is not None:
        del recs[delete]
    if edit is not None and edit < len(recs):
        recs[edit]["data"] = {**recs[edit]["data"], "note": "rewritten"}
    prev = GENESIS
    for i, r in enumerate(recs):
        r["seq"], r["prev"] = i, prev
        r["hash"] = sha(canonical({k: v for k, v in r.items() if k != "hash"}))
        prev = r["hash"]
