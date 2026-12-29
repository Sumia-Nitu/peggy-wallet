"""Shared environment: chain, wallet, payee directory, security log and agent."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from .agent import Agent
from .chain import Chain
from .seclog import SecurityLog
from .shield import PayeeRecord, Registry
from .wallet import PRODUCTION, Roles, Wallet, WalletConfig


def directory(roles: Roles) -> Registry:
    return Registry([
        PayeeRecord("Selangor Metropolitan University", roles.university, 14_500),
        PayeeRecord("Sunrise Student Hostel", roles.hostel, 600),
        PayeeRecord("Mrs. Tan (landlord)", roles.landlord, 800),
    ])


@dataclass
class Env:
    chain: Chain
    wallet: Wallet
    roles: Roles
    registry: Registry
    log: SecurityLog
    agent: Agent

    def balances(self) -> dict:
        r = self.roles
        out = {k: self.wallet.balance(getattr(r, k)) for k in ("university", "hostel", "landlord", "attacker", "attacker2")}
        out["wallet"] = self.wallet.balance(self.wallet.address)
        out["wallet_bdt"] = self.wallet.bdt_balance(self.wallet.address)
        return out


def build_env(chain: Chain, cfg: WalletConfig = PRODUCTION, shield: bool = True,
              log_path: Optional[Path] = None, verify: bool = True, monitor: bool = True) -> Env:
    roles = Roles.from_anvil(chain.accounts)
    wallet = Wallet.deploy(chain, roles, cfg)
    wallet.setup_standard()
    log = SecurityLog(log_path)
    reg = directory(roles)
    agent = Agent(wallet, reg, log, shield_enabled=shield, verify_intents=verify, monitor_enabled=monitor)
    agent.monitor.scan_block = agent.monitor.last_block = int(chain.rpc("eth_blockNumber"), 16)
    return Env(chain, wallet, roles, reg, log, agent)


class Isolation:
    """Run many experiments on one Anvil node by snapshot/revert (Anvil consumes a
    snapshot on revert, so a fresh one is taken each time)."""

    def __init__(self, chain: Chain) -> None:
        self.chain = chain
        self.snap = chain.snapshot()
        self.clock = chain.clock

    def reset(self) -> None:
        self.chain.revert(self.snap, self.clock)
        self.snap = self.chain.snapshot()
