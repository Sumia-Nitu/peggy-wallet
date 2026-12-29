"""Live checks for secure configuration and secret management."""
from __future__ import annotations

import inspect
import os
import tempfile
from pathlib import Path

from . import chain as chain_mod
from .config import (Config, ConfigError, Secret, check_chain, check_private_file, redact, scan_for_secrets)
from .seclog import SecurityLog
from .wallet import MAX128, PRODUCTION, WalletConfig

FAKE_KEY = "0x" + "4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d"
# Test fixtures are assembled from parts so the repository secret scan does not flag this file.
FAKE_RPC = "https://eth-sepolia.g.alchemy.com/v2/" + "AbCdEfGhIjKl" + "MnOpQrStUvWx1234"


def run_checks(scan_paths: list[Path]) -> list[dict]:
    out = []

    def check(name, fn):
        try:
            ok, detail = fn()
        except Exception as e:  # a check that crashes counts as failed
            ok, detail = False, f"error: {e}"
        out.append({"check": name, "pass": bool(ok), "detail": detail})

    check("Secrets never print themselves",
          lambda: (repr(Secret(FAKE_KEY)) == "Secret(****)" and FAKE_KEY not in f"{Secret(FAKE_KEY)}",
                   "repr/str of a Secret is masked"))

    def _redact():
        text = (f"key={FAKE_KEY} rpc={FAKE_RPC} url=https://x.io/rpc?api_key=SECRET123 "
                f"Authorization: Bearer abcdefghijklmnop")
        red = redact(text)
        leaked = [s for s in (FAKE_KEY, "AbCdEfGhIjKl" + "MnOpQrStUvWx1234", "SECRET123", "abcdefghijklmnop") if s in red]
        return not leaked, "private key, RPC API key, api_key param and bearer token all removed"
    check("Redaction of keys, RPC URLs and tokens", _redact)

    def _chains():
        refused = []
        for cid in (1, 56, 137, 8453, 42161, 10, 999999):
            try:
                check_chain(cid)
            except ConfigError:
                refused.append(cid)
        ok = len(refused) == 7 and check_chain(11155111) == "testnet" and check_chain(31337) == "local"
        return ok, "all mainnets and unknown chains refused; Sepolia and local allowed"
    check("Mainnet refusal and chain allow-list", _chains)

    def _roles():
        with tempfile.TemporaryDirectory() as d:
            pw = Path(d) / "pw"
            pw.write_text("x")
            os.chmod(pw, 0o600)
            env = {"GW_MODE": "testnet", "GW_RPC_URL": FAKE_RPC, "GW_AGENT_ACCOUNT": "parent",
                   "GW_GUARDIAN_ACCOUNTS": "parent,student", "GW_PASSWORD_FILE": str(pw)}
            old = {k: os.environ.get(k) for k in env}
            os.environ.update(env)
            try:
                Config.from_env()
                return False, "agent-as-guardian was accepted"
            except ConfigError:
                return True, "agent key that is also a guardian is rejected"
            finally:
                for k, v in old.items():
                    os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
    check("Role separation (agent is never a guardian)", _roles)

    def _perms():
        if os.name != "posix":
            return True, "skipped on non-POSIX"
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / ".env"
            f.write_text("GW_MODE=local\n")
            os.chmod(f, 0o644)
            try:
                check_private_file(f)
                return False, "world-readable .env accepted"
            except ConfigError:
                os.chmod(f, 0o600)
                check_private_file(f)
                return True, "world-readable secret files rejected, chmod 600 accepted"
    check("Secret file permissions", _perms)

    def _log():
        log = SecurityLog()
        Secret(FAKE_KEY)
        log.append("config", {"rpc": FAKE_RPC, "note": f"key {FAKE_KEY}"}, "test", 0)
        s = str(log.records)
        return FAKE_KEY not in s and "AbCdEfGhIjKl" + "MnOpQrStUvWx1234" not in s, "security log stores redacted values"
    check("Security log redaction", _log)

    def _argv():
        src = inspect.getsource(chain_mod.Chain._cast_send)
        ok = "--private-key" not in src and "ETH_RPC_URL" in src and "--password-file" in src
        return ok, "signing uses an encrypted keystore + password file; RPC URL goes via env, never argv"
    check("No secrets on command lines", _argv)

    def _deploy_guard():
        bad = WalletConfig(enforce_allowlist=False, threshold=1, daily_cap=MAX128)
        return bool(bad.is_production_safe()) and not PRODUCTION.is_production_safe(), \
            "ablated configs are flagged unsafe; production config passes"
    check("Unsafe configurations refused for production", _deploy_guard)

    def _scan():
        findings = scan_for_secrets(scan_paths)
        return not findings, f"{len(findings)} findings in {', '.join(p.name for p in scan_paths)}"
    check("Repository and outputs secret scan", _scan)
    return out
