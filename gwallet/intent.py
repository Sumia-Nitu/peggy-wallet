"""Transaction intent verification, chain/network validation, gas protection and a
human-readable transaction explainer.

The user (or guardian policy) states an INTENT in plain terms: pay X tUSD to
payee P for invoice I, or convert N tBDT into tUSD. The planner turns it into a
raw transaction. Before anything is signed, the PREPARED transaction is decoded
independently from its bytes and compared with the intent: recipient, asset,
amount, network, target contract, function and attached value. Any difference
(a tampered preparer, a buggy planner, an injected instruction) stops the
transaction before it reaches the chain.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from .abi import decode
from .wallet import GWEI, USD, Wallet

ALLOWED_AGENT_FUNCTIONS = {"agentPay", "agentPropose", "agentSwap", "executePayment", "anchorAudit"}
GAS_BUDGET_WEI = 3 * 10 ** 15          # max ETH the agent may spend on gas per transaction (0.003 ETH)


@dataclass
class Intent:
    kind: str                       # pay | propose | swap | execute | anchor
    recipient: str = ""
    asset: str = ""                 # token the money moves in
    amount: int = 0
    invoice_hash: str = ""
    decision_hash: str = ""
    chain_id: int = 31337
    min_out: int = 0
    proposal_id: Optional[int] = None
    description: str = ""


@dataclass
class PreparedTx:
    chain_id: int
    sender: str
    to: str
    data: str
    value: int = 0
    gas: int = 1_500_000
    gas_price: int = 2 * GWEI


@dataclass
class Verdict:
    ok: bool
    checks: list = field(default_factory=list)       # (name, passed, detail)

    def failed(self) -> list:
        return [c for c in self.checks if not c[1]]


def decode_call(w: Wallet, data: str):
    sel = data[2:10]
    for name, (sig, types, _) in w.abi.fn.items():
        if w.abi.methods.get(sig) == sel:
            return name, decode(types, bytes.fromhex(data[10:]))
    return None, []


def prepare(w: Wallet, intent: Intent, sender: str) -> PreparedTx:
    if intent.kind == "pay":
        data = w.abi.calldata("agentPay", intent.recipient, intent.amount, intent.invoice_hash, intent.decision_hash)
    elif intent.kind == "propose":
        data = w.abi.calldata("agentPropose", intent.recipient, intent.amount, intent.invoice_hash, intent.decision_hash)
    elif intent.kind == "swap":
        data = w.abi.calldata("agentSwap", intent.amount, intent.min_out, intent.decision_hash)
    elif intent.kind == "execute":
        data = w.abi.calldata("executePayment", intent.proposal_id)
    elif intent.kind == "anchor":
        data = w.abi.calldata("anchorAudit", intent.decision_hash, intent.amount)
    else:
        raise ValueError(intent.kind)
    return PreparedTx(intent.chain_id, sender, w.address, data)


def verify(w: Wallet, intent: Intent, tx: PreparedTx) -> Verdict:
    """Independent check that the bytes about to be signed do exactly what was intended."""
    v = Verdict(True)

    def chk(name, ok, detail=""):
        v.checks.append((name, bool(ok), detail))
        if not ok:
            v.ok = False

    live_chain = int(w.chain.rpc("eth_chainId"), 16)
    chk("network", tx.chain_id == intent.chain_id == live_chain,
        f"intent {intent.chain_id}, tx {tx.chain_id}, connected {live_chain}")
    chk("target contract", tx.to.lower() == w.address.lower(), "transaction must go to the guardian wallet only")
    code = w.chain.rpc("eth_getCode", [tx.to, "latest"])
    chk("target is a deployed wallet", code not in ("0x", "", None) and w.view("token").lower() == w.token.lower(),
        "code present and wallet token matches")
    chk("no native value attached", tx.value == 0, f"value={tx.value}")
    fn, args = decode_call(w, tx.data)
    chk("function allowed for agent", fn in ALLOWED_AGENT_FUNCTIONS, f"function={fn}")
    expected_fn = {"pay": "agentPay", "propose": "agentPropose", "swap": "agentSwap",
                   "execute": "executePayment", "anchor": "anchorAudit"}[intent.kind]
    chk("function matches intent", fn == expected_fn, f"intent={expected_fn}, tx={fn}")
    if fn in ("agentPay", "agentPropose") and intent.kind in ("pay", "propose"):
        chk("recipient matches intent", args[0].lower() == intent.recipient.lower(), f"tx pays {args[0]}")
        chk("amount matches intent", args[1] == intent.amount, f"tx amount {args[1] / USD:,.2f}")
        chk("invoice binding", args[2] == intent.invoice_hash, "invoice hash in tx equals intent")
        chk("asset matches intent", intent.asset.lower() == w.token.lower(), "wallet pays in its payment token")
        rc = w.chain.rpc("eth_getCode", [intent.recipient, "latest"])
        chk("recipient is not a contract", rc in ("0x", ""), "payees must be accounts, not contracts")
    if fn == "agentSwap" and intent.kind == "swap":
        chk("swap amount matches intent", args[0] == intent.amount, f"{args[0] / USD:,.0f} tBDT")
        chk("swap has slippage protection", args[1] == intent.min_out and args[1] > 0, f"minOut={args[1]}")
        chk("swap asset matches intent", intent.asset.lower() == w.bdt.lower(), "converts the funding asset only")
    if fn == "executePayment" and intent.kind == "execute":
        chk("proposal id matches", args[0] == intent.proposal_id, f"id={args[0]}")
    # gas protection
    est_ok, est = True, tx.gas
    try:
        est = int(w.chain.rpc("eth_estimateGas", [{"from": tx.sender, "to": tx.to, "data": tx.data}]), 16)
    except Exception:
        est_ok = False      # a revert at estimation is not a gas problem; the contract will say why
    cost = min(est, tx.gas) * tx.gas_price
    chk("gas price within cap", tx.gas_price <= w.cfg.gas_cap_gwei * GWEI if w.cfg.gas_cap_gwei else True,
        f"{tx.gas_price / GWEI:.1f} gwei")
    chk("gas budget", cost <= GAS_BUDGET_WEI, f"max {cost / 1e18:.5f} ETH (estimate {'ok' if est_ok else 'reverts'})")
    return v


def explain(w: Wallet, tx: PreparedTx, names: dict) -> dict:
    """Plain-language summary of what a transaction will do, what moves, what permissions change, and risk."""
    fn, args = decode_call(w, tx.data)
    nm = lambda a: names.get(a.lower(), a[:10] + "…")      # noqa: E731
    risk, reasons, moves, perms = "low", [], [], []
    if fn == "agentPay":
        moves.append(f"{args[1] / USD:,.2f} tUSD from the wallet to {nm(args[0])}")
        active = w.view("payeeActive", args[0])
        left = w.view("remainingToday") / USD
        if not active:
            risk = "blocked"
            reasons.append("recipient is not an active allow-listed payee")
        elif args[1] / USD > left:
            risk = "blocked"
            reasons.append(f"exceeds today's remaining allowance ({left:,.0f} tUSD)")
        else:
            reasons.append(f"verified payee, within limits ({left - args[1] / USD:,.0f} tUSD left today)")
        what = f"Pay {nm(args[0])}"
    elif fn == "agentPropose":
        what = f"Ask guardians to approve paying {nm(args[0])}"
        moves.append(f"nothing yet; {args[1] / USD:,.2f} tUSD after approvals and the safety wait")
        risk = "needs approval"
        reasons.append("large payment: both guardians must approve, then a 12-hour veto window")
    elif fn == "agentSwap":
        q = w.quote(args[0])
        what = "Convert tBDT to tUSD"
        moves.append(f"{args[0] / USD:,.0f} tBDT into the pool; at least {args[1] / USD:,.2f} tUSD back (quote {q / USD:,.2f})")
        reasons.append(f"slippage limited to {(q - args[1]) / q * 100:.2f}%; pool price checked against reference")
    elif fn == "executePayment":
        p = w.view("payments", args[0])
        what = f"Release approved payment #{args[0]}"
        moves.append(f"{p[1] / USD:,.2f} tUSD to {nm(p[0])}")
        reasons.append(f"{w.view('paymentApprovals', args[0])} guardian approval(s) recorded")
    elif fn in ("setLimits", "setAgent", "guardianTransfer", "addPayee", "setSwapConfig", "unpause", "submitAdmin"):
        what = f"Administrative change: {fn}"
        perms.append(f"{fn} changes wallet permissions")
        risk = "high"
        reasons.append("risk-increasing actions need both guardians and a 24-hour timelock")
    else:
        what = f"Call {fn}"
    return {"what": what, "assets_moving": moves or ["none"], "permission_changes": perms or ["none"],
            "risk": risk, "why": reasons, "network": tx.chain_id, "contract": tx.to}
