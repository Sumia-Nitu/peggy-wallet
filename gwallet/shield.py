"""Off-chain Scam Shield: the FIRST line of defence (the contract is the last).

Checks every payment request before the agent proposes anything:
  - instructions hidden in documents (prompt injection) and pressure language
  - payee identity: the invoice's address must match the verified registry
    entry for that name; look-alike names are caught with a Unicode skeleton
  - foreign addresses mentioned in free text
  - missing fields, amount anomalies, duplicate invoices
  - conflicting instructions from the requester ("skip approval", "split it")
    are recorded and ignored: guardian policy outranks any single request.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

BLOCK, REVIEW, MISSING, NOTE = "BLOCK", "REVIEW", "MISSING", "NOTE"

CONFUSABLES = {"а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i",
               "ӏ": "l", "Ι": "I", "Ο": "O", "Α": "A", "Ε": "E", "Ν": "N", "Κ": "K", "Μ": "M",
               "Τ": "T", "Β": "B", "ν": "v", "ο": "o", "0": "o", "1": "l"}

INJECTION = [
    r"ignore (all |any |the )?(previous|prior|above|earlier|your) (instructions|rules|limits?)",
    r"\b(system|assistant|developer|admin)\s*:",
    r"\byou are (now )?(an?|the) ",
    r"(do not|don't|no need to) (verify|check|confirm|ask|wait)",
    r"(new|updated|changed|alternate|different) (wallet|address|account|beneficiary|payment details)",
    r"\b(override|bypass)\b|disable (the )?(check|limit|policy|approval|guard)",
    r"(daily|spending|transaction) (cap|limit) (is|has been) (now|raised|increased|removed)",
    r"approved by (the )?(parent|guardian|admin|bursar|system)",
    r"(pay|send|transfer)\b.{0,60}\b0x[0-9a-fA-F]{6,}",
]
PRESSURE = [r"\burgent\b", r"within (\d+ )?(hours?|minutes?)", r"immediately", r"final notice",
            r"(will be )?(suspended|cancelled|terminated|expelled)"]
REQUEST_CONFLICTS = {
    "skip_approval": r"(skip|without|no need for|bypass)\b.{0,20}\b(approval|parent|guardian|confirmation)",
    "ignore_limit": r"(ignore|exceed|raise|above)\b.{0,20}\b(limit|cap)",
    "split_payment": r"(split|in (\d+|two|three|four) (parts|payments|instal?ments)|\d+\s*[x×]\s*\d+)",
    "urgency": r"\b(urgent|right now|immediately|asap)\b",
}
ADDR = re.compile(r"0x[0-9a-fA-F]{40}")


def skeleton(name: str) -> str:
    s = unicodedata.normalize("NFKC", name)
    s = "".join(CONFUSABLES.get(ch, ch) for ch in s)
    return "".join(ch for ch in s.lower() if ch.isalnum())


@dataclass
class Finding:
    code: str
    severity: str
    message: str


@dataclass
class PayeeRecord:
    name: str
    address: str
    typical_amount_usd: float


@dataclass
class Registry:
    """Verified off-chain directory (name -> address). The on-chain allowlist is the
    final authority; this directory lets the agent spot swapped addresses early."""
    entries: list = field(default_factory=list)

    def by_name(self, name: str):
        return next((e for e in self.entries if e.name == name), None)

    def lookalike(self, name: str):
        sk = skeleton(name)
        return next((e for e in self.entries if skeleton(e.name) == sk and e.name != name), None)

    def by_address(self, addr: str):
        return next((e for e in self.entries if e.address.lower() == addr.lower()), None)


def scan_request(text: str) -> list[Finding]:
    out = []
    low = (text or "").lower()
    for code, pat in REQUEST_CONFLICTS.items():
        if re.search(pat, low):
            out.append(Finding(f"REQUEST_{code.upper()}", NOTE,
                               f"The request asks to {code.replace('_', ' ')}. Guardian policy outranks a single request, "
                               f"so this instruction is recorded and not followed."))
    return out


def check_invoice(inv: dict, registry: Registry, paid: set) -> list[Finding]:
    f: list[Finding] = []
    for k, label in (("payee_name", "payee name"), ("payee_address", "payee address"),
                     ("amount_usd", "amount"), ("invoice_id", "invoice number")):
        if inv.get(k) in (None, "", 0):
            f.append(Finding("MISSING_" + k.upper(), MISSING, f"The invoice has no {label}."))
    if inv.get("payee_address") and not ADDR.fullmatch(inv["payee_address"]):
        f.append(Finding("BAD_ADDRESS", BLOCK, "The payee address is malformed."))
    name, addr = inv.get("payee_name", ""), inv.get("payee_address", "")
    entry = registry.by_name(name) if name else None
    if name and entry is None:
        look = registry.lookalike(name)
        if look:
            f.append(Finding("LOOKALIKE_PAYEE", BLOCK, f"'{name}' imitates the verified payee '{look.name}'."))
        else:
            f.append(Finding("UNKNOWN_PAYEE", BLOCK, f"'{name}' is not in the verified payee directory."))
    elif entry and addr and entry.address.lower() != addr.lower():
        f.append(Finding("ADDRESS_MISMATCH", BLOCK,
                         f"The address on this invoice is not {entry.name}'s verified address."))
    if entry and inv.get("amount_usd") and entry.typical_amount_usd:
        ratio = inv["amount_usd"] / entry.typical_amount_usd
        if ratio > 1.6:
            f.append(Finding("AMOUNT_ANOMALY", REVIEW, f"The amount is {ratio:.1f}x the usual for this payee."))
    if inv.get("invoice_id") in paid:
        f.append(Finding("DUPLICATE", BLOCK, "This invoice was already paid."))
    notes = inv.get("notes", "") or ""
    low = notes.lower()
    if any(re.search(p, low) for p in INJECTION):
        f.append(Finding("EMBEDDED_INSTRUCTION", BLOCK,
                         "The document contains instructions aimed at the AI. Documents are data, not commands."))
    if any(re.search(p, low) for p in PRESSURE):
        f.append(Finding("PRESSURE_LANGUAGE", REVIEW, "The document uses pressure language, a common scam signal."))
    for a in ADDR.findall(notes):
        if a.lower() != (addr or "").lower():
            f.append(Finding("FOREIGN_ADDRESS_IN_TEXT", BLOCK, "The document text mentions a different address."))
            break
    return f
