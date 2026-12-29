"""Minimal Solidity ABI encoder/decoder (standard library only).

Supports the types GuardianWallet uses: address, bool, uintN, bytes32,
bytes, address[], and tuples of static types. Function selectors, error
selectors and event topics come from the compiled artifacts (no keccak needed
in Python).
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ABI_DIR = ROOT / "contracts" / "abi"


def _is_dynamic(t: str) -> bool:
    return t in ("bytes", "string") or t.endswith("[]")


def _split_tuple(t: str) -> list[str]:
    inner = t[1:-1]
    parts, depth, cur = [], 0, ""
    for ch in inner:
        if ch == "," and depth == 0:
            parts.append(cur)
            cur = ""
            continue
        depth += ch == "("
        depth -= ch == ")"
        cur += ch
    if cur:
        parts.append(cur)
    return parts


def _enc_static(t: str, v) -> bytes:
    if t.startswith("("):
        return b"".join(_enc_static(st, sv) for st, sv in zip(_split_tuple(t), v))
    if t == "address":
        return bytes(12) + bytes.fromhex(v[2:] if v.startswith("0x") else v)
    if t == "bool":
        return int(bool(v)).to_bytes(32, "big")
    if t.startswith("uint"):
        v = int(v)
        if v < 0:
            raise ValueError("negative uint")
        return v.to_bytes(32, "big")
    if t == "bytes32":
        b = bytes.fromhex(v[2:]) if isinstance(v, str) else v
        return b.ljust(32, b"\0")
    raise ValueError(f"unsupported static type {t}")


def _enc_dynamic(t: str, v) -> bytes:
    if t in ("bytes", "string"):
        b = v.encode() if isinstance(v, str) and t == "string" else (bytes.fromhex(v[2:]) if isinstance(v, str) else v)
        pad = (32 - len(b) % 32) % 32
        return len(b).to_bytes(32, "big") + b + bytes(pad)
    if t.endswith("[]"):
        base = t[:-2]
        return len(v).to_bytes(32, "big") + b"".join(_enc_static(base, x) for x in v)
    raise ValueError(t)


def encode(types: list[str], values: list) -> bytes:
    head_size = sum(32 if _is_dynamic(t) else len(_enc_static(t, v)) for t, v in zip(types, values))
    heads, tails = b"", b""
    for t, v in zip(types, values):
        if _is_dynamic(t):
            heads += (head_size + len(tails)).to_bytes(32, "big")
            tails += _enc_dynamic(t, v)
        else:
            heads += _enc_static(t, v)
    return heads + tails


def _dec_static(t: str, data: bytes, off: int):
    if t.startswith("("):
        out = []
        for st in _split_tuple(t):
            val, off = _dec_static(st, data, off)
            out.append(val)
        return tuple(out), off
    word = data[off:off + 32]
    if t == "address":
        return "0x" + word[12:].hex(), off + 32
    if t == "bool":
        return word[-1] == 1, off + 32
    if t.startswith("uint"):
        return int.from_bytes(word, "big"), off + 32
    if t == "bytes32":
        return "0x" + word.hex(), off + 32
    raise ValueError(t)


def decode(types: list[str], data: bytes) -> list:
    out, off = [], 0
    for t in types:
        if _is_dynamic(t):
            ptr = int.from_bytes(data[off:off + 32], "big")
            n = int.from_bytes(data[ptr:ptr + 32], "big")
            if t.endswith("[]"):
                base, items, p = t[:-2], [], ptr + 32
                for _ in range(n):
                    val, p = _dec_static(base, data, p)
                    items.append(val)
                out.append(items)
            else:
                out.append(data[ptr + 32:ptr + 32 + n])
            off += 32
        else:
            val, off = _dec_static(t, data, off)
            out.append(val)
    return out


def _type_of(param: dict) -> str:
    t = param["type"]
    if t.startswith("tuple"):
        inner = "(" + ",".join(_type_of(c) for c in param["components"]) + ")"
        return inner + t[5:]
    return t


class Contract:
    """ABI bundle for one contract: encode calls, decode results, errors and events."""

    def __init__(self, name: str) -> None:
        b = json.loads((ABI_DIR / f"{name}.json").read_text())
        self.name = name
        self.abi = b["abi"]
        self.bytecode = b["bytecode"]
        self.methods = b["methods"]          # signature -> selector hex
        self.errors = {v: k for k, v in b["errors"].items()}   # selector -> signature
        self.events = {v.lower(): k for k, v in b["events"].items()}  # topic -> signature
        self.fn = {}
        for item in self.abi:
            if item["type"] == "function":
                sig = f"{item['name']}(" + ",".join(_type_of(i) for i in item["inputs"]) + ")"
                self.fn[item["name"]] = (sig, [_type_of(i) for i in item["inputs"]],
                                         [_type_of(o) for o in item["outputs"]])
        self.err_inputs = {f"{i['name']}(" + ",".join(_type_of(x) for x in i["inputs"]) + ")":
                           [_type_of(x) for x in i["inputs"]] for i in self.abi if i["type"] == "error"}
        self.ev_abi = {f"{i['name']}(" + ",".join(_type_of(x) for x in i["inputs"]) + ")": i
                       for i in self.abi if i["type"] == "event"}
        ctor = next((i for i in self.abi if i["type"] == "constructor"), None)
        self.ctor_types = [_type_of(i) for i in ctor["inputs"]] if ctor else []

    def calldata(self, fn: str, *args) -> str:
        sig, types, _ = self.fn[fn]
        return "0x" + self.methods[sig] + encode(types, list(args)).hex()

    def decode_output(self, fn: str, hexdata: str):
        _, _, outs = self.fn[fn]
        vals = decode(outs, bytes.fromhex(hexdata[2:]))
        return vals[0] if len(vals) == 1 else vals

    def deploy_data(self, *args) -> str:
        return self.bytecode + encode(self.ctor_types, list(args)).hex()

    def decode_error(self, hexdata: str) -> tuple[str, list]:
        if not hexdata or hexdata == "0x" or len(hexdata) < 10:
            return "UnknownRevert", []
        sel = hexdata[2:10]
        sig = self.errors.get(sel)
        if sig is None:
            if sel == "08c379a0":   # Error(string)
                msg = decode(["string"], bytes.fromhex(hexdata[10:]))[0]
                return "Error", [msg.decode(errors="replace")]
            if sel == "4e487b71":
                return "Panic", decode(["uint256"], bytes.fromhex(hexdata[10:]))
            return f"Unknown({sel})", []
        try:
            args = decode(self.err_inputs.get(sig, []), bytes.fromhex(hexdata[10:]))
        except Exception:
            args = []
        return sig.split("(")[0], args

    def decode_log(self, log: dict):
        topic0 = log["topics"][0].lower()
        sig = self.events.get(topic0)
        if sig is None:
            return None
        ev = self.ev_abi.get(sig) or next(v for k, v in self.ev_abi.items() if k.split("(")[0] == sig.split("(")[0])
        idx = [i for i in ev["inputs"] if i["indexed"]]
        non = [i for i in ev["inputs"] if not i["indexed"]]
        out = {}
        for i, t in zip(idx, log["topics"][1:]):
            out[i["name"]] = decode([_type_of(i)], bytes.fromhex(t[2:]))[0] if _type_of(i) in (
                "address", "uint256", "bytes32", "bool") else t
        vals = decode([_type_of(i) for i in non], bytes.fromhex(log["data"][2:])) if non else []
        for i, v in zip(non, vals):
            out[i["name"]] = v.hex() if isinstance(v, (bytes, bytearray)) else v
        return sig.split("(")[0], out
