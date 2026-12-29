"""Secure configuration and secret management.

Rules this module enforces
  1. Secrets live only in the environment or an encrypted keystore, never in the
     repository and never on a command line (process lists are readable by
     other users). Transactions on public networks are signed by Foundry using
     an encrypted keystore plus a password FILE.
  2. Secret values are wrapped in `Secret`, whose repr/str is masked, so a
     stray print or log line cannot leak them.
  3. Every log line, error and output file passes through `redact()`, which
     removes private keys, RPC API keys in URLs, and bearer tokens.
  4. Only allow-listed chains are accepted. Mainnets are refused outright.
  5. Role separation: the agent key may never be a guardian key, and the
     agent process is never given guardian credentials.
  6. Permission checks: password files must not be readable by other users.
"""
from __future__ import annotations

import os
import re
import stat
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

LOCAL_CHAIN_ID = 31337
TESTNETS = {11155111: "Ethereum Sepolia", 84532: "Base Sepolia", 80002: "Polygon Amoy",
            421614: "Arbitrum Sepolia", 11155420: "OP Sepolia"}
MAINNETS = {1: "Ethereum", 56: "BNB Chain", 137: "Polygon", 8453: "Base", 42161: "Arbitrum", 10: "Optimism"}

_PATTERNS = [
    (re.compile(r"0x[0-9a-fA-F]{64}(?![0-9a-fA-F])"), "0x<redacted-64hex>"),          # private keys (and 32-byte values)
    (re.compile(r"(https?://[^\s/]+/(?:v2|v3|rpc|ws)/)[A-Za-z0-9_\-]{16,}"), r"\1<redacted-key>"),
    (re.compile(r"([?&](?:api[_-]?key|apikey|key|token)=)[^&\s]+", re.I), r"\1<redacted>"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]{10,}", re.I), r"\1<redacted>"),
    (re.compile(r"(?i)((?:mnemonic|seed phrase|seed)\s*[=:]\s*)[a-z ]{20,}"), r"\1<redacted-mnemonic>"),
]
_KNOWN_SECRETS: set[str] = set()


class Secret:
    """A value that refuses to print itself."""
    __slots__ = ("_v",)

    def __init__(self, value: str) -> None:
        self._v = value
        if value and len(value) >= 8:
            _KNOWN_SECRETS.add(value)

    def reveal(self) -> str:
        return self._v

    def __repr__(self) -> str:
        return "Secret(****)"

    __str__ = __repr__

    def __bool__(self) -> bool:
        return bool(self._v)


def redact(text: str, keep_hashes: bool = False) -> str:
    """Remove secrets from any text before it is logged or written.

    keep_hashes=True leaves 32-byte hex values (tx hashes, decision hashes)
    intact; known secret values are still removed exactly.
    """
    if not isinstance(text, str):
        text = str(text)
    for s in _KNOWN_SECRETS:
        text = text.replace(s, "<redacted-secret>")
    for i, (pat, rep) in enumerate(_PATTERNS):
        if keep_hashes and i in (0, 4):
            continue
        text = pat.sub(rep, text)
    return text


class ConfigError(Exception):
    pass


def load_dotenv(path: Path) -> dict:
    """Parse a .env file WITHOUT overriding variables already set in the environment."""
    vals = {}
    if not path.exists():
        return vals
    check_private_file(path)
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        vals[k.strip()] = v.strip().strip('"').strip("'")
    for k, v in vals.items():
        os.environ.setdefault(k, v)
    return vals


def check_private_file(path: Path) -> None:
    if os.name != "posix":
        return
    mode = path.stat().st_mode
    if mode & (stat.S_IRGRP | stat.S_IROTH | stat.S_IWGRP | stat.S_IWOTH):
        raise ConfigError(f"{path.name} is readable by other users. Run: chmod 600 {path}")


def check_chain(chain_id: int) -> str:
    if chain_id in MAINNETS:
        raise ConfigError(f"Refusing to run on {MAINNETS[chain_id]} mainnet. This prototype is testnet-only.")
    if chain_id == LOCAL_CHAIN_ID:
        return "local"
    if chain_id in TESTNETS:
        return "testnet"
    raise ConfigError(f"Chain id {chain_id} is not on the allow-list.")


@dataclass
class Config:
    mode: str = "local"                         # local | testnet
    rpc_url: Optional[Secret] = None            # testnet RPC (often embeds an API key)
    agent_account: str = ""                     # keystore account name (testnet)
    guardian_accounts: list = field(default_factory=list)
    password_file: Optional[Path] = None
    explorer: str = ""

    @staticmethod
    def from_env(env_file: Optional[Path] = None) -> "Config":
        if env_file:
            load_dotenv(env_file)
        mode = os.environ.get("GW_MODE", "local")
        if mode == "local":
            return Config(mode="local")
        rpc = os.environ.get("GW_RPC_URL", "")
        if not rpc.startswith("https://"):
            raise ConfigError("GW_RPC_URL must be an https:// URL for testnet mode.")
        agent = os.environ.get("GW_AGENT_ACCOUNT", "")
        guardians = [g.strip() for g in os.environ.get("GW_GUARDIAN_ACCOUNTS", "").split(",") if g.strip()]
        if not agent or len(guardians) < 2:
            raise ConfigError("Set GW_AGENT_ACCOUNT and at least two GW_GUARDIAN_ACCOUNTS (keystore names).")
        if agent in guardians:
            raise ConfigError("Role separation violated: the agent account must not be a guardian.")
        pw = Path(os.environ.get("GW_PASSWORD_FILE", ""))
        if not pw.is_file():
            raise ConfigError("GW_PASSWORD_FILE must point to the keystore password file.")
        check_private_file(pw)
        return Config(mode="testnet", rpc_url=Secret(rpc), agent_account=agent, guardian_accounts=guardians,
                      password_file=pw, explorer=os.environ.get("GW_EXPLORER", "https://sepolia.etherscan.io"))

    def describe(self) -> dict:
        """Safe-to-log summary (no secrets)."""
        return {"mode": self.mode, "rpc_url": redact(self.rpc_url.reveal()) if self.rpc_url else "local anvil",
                "agent_account": self.agent_account, "guardian_accounts": self.guardian_accounts,
                "password_file": str(self.password_file) if self.password_file else None}


SECRET_SCAN = [re.compile(r"(?i)private[_-]?key\s*[=:]\s*['\"]?0x?[0-9a-f]{64}"),
               re.compile(r"(?<![0-9a-fA-F])0x[0-9a-fA-F]{64}(?![0-9a-fA-F])"),
               re.compile(r"https?://[^\s\"']+/(?:v2|v3)/[A-Za-z0-9_\-]{20,}")]
# Anvil's published development keys are public test fixtures, not secrets.
PUBLIC_DEV_KEY_PREFIXES = ("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",)


def scan_for_secrets(paths: list[Path], allow_hash_like: bool = True) -> list[dict]:
    """Scan files for things that look like credentials.

    32-byte hex values are also tx/decision hashes, so by default only lines that
    label them as keys, RPC URLs with embedded keys, and exact known secret
    values count as findings.
    """
    findings = []
    for p in paths:
        files = [p] if p.is_file() else [f for f in p.rglob("*") if f.is_file()]
        for f in files:
            if any(part in ("lib", "out", "cache", ".git", "__pycache__") for part in f.parts):
                continue
            try:
                text = f.read_text(errors="ignore")
            except Exception:
                continue
            for i, line in enumerate(text.splitlines(), 1):
                for j, pat in enumerate(SECRET_SCAN):
                    if j == 1 and allow_hash_like:
                        continue
                    if pat.search(line) and not any(k in line for k in PUBLIC_DEV_KEY_PREFIXES):
                        findings.append({"file": str(f), "line": i, "rule": j})
                for s in _KNOWN_SECRETS:
                    if s in line:
                        findings.append({"file": str(f), "line": i, "rule": "known-secret"})
    return findings
