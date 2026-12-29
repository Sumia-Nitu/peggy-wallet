"""Deployment and a thin typed wrapper around the GuardianWallet contract."""
from __future__ import annotations

from dataclasses import dataclass, replace

from .chain import Chain, TxResult

USD = 10 ** 6            # tUSD and tBDT have 6 decimals
DAY = 86_400
MAX128 = 2 ** 128 - 1
GWEI = 10 ** 9
POOL_BDT, POOL_USD = 1_220_000_000 * USD, 10_000_000 * USD     # ~0.0082 USD per BDT
REF_PRICE_E18 = POOL_USD * 10 ** 18 // POOL_BDT


@dataclass(frozen=True)
class WalletConfig:
    """On-chain policy. Production values are the defaults; ablations switch pieces off."""
    per_tx_cap: int = 1_500 * USD
    daily_cap: int = 2_000 * USD
    large_threshold: int = 1_000 * USD
    payee_activation_delay: int = DAY
    large_timelock: int = 12 * 3600
    threshold: int = 2
    enforce_allowlist: bool = True
    enforce_replay_guard: bool = True
    agent_session_days: int = 90
    admin_delay: int = DAY
    gas_cap_gwei: int = 50                 # 0 disables the on-chain gas-price cap
    use_sentinel: bool = True              # monitor bot that can pause / revoke only
    max_swap_in: int = 2_000_000 * USD     # tBDT per agent swap
    max_slippage_bps: int = 50
    max_impact_bps: int = 100
    max_deviation_bps: int = 200

    def limits_tuple(self):
        return (self.per_tx_cap, self.daily_cap, self.large_threshold,
                self.payee_activation_delay, self.large_timelock)

    def is_production_safe(self) -> list[str]:
        """Deploy-time guard: production deployments must not use ablated settings."""
        issues = []
        if not self.enforce_allowlist:
            issues.append("allowlist disabled")
        if not self.enforce_replay_guard:
            issues.append("replay guard disabled")
        if self.threshold < 2:
            issues.append("single-guardian threshold")
        if self.daily_cap >= MAX128 or self.per_tx_cap >= MAX128:
            issues.append("uncapped spending")
        if self.payee_activation_delay < 3600:
            issues.append("payee activation delay under 1 hour")
        if self.admin_delay < 3600:
            issues.append("admin timelock under 1 hour")
        if self.gas_cap_gwei == 0:
            issues.append("no gas-price cap")
        if self.max_slippage_bps > 300 or self.max_deviation_bps > 500:
            issues.append("loose swap protection")
        return issues


PRODUCTION = WalletConfig()
TESTNET_FAST = replace(PRODUCTION, payee_activation_delay=120, large_timelock=60, admin_delay=90)


@dataclass
class Roles:
    deployer: str
    parent: str
    student: str
    agent: str
    university: str
    hostel: str
    landlord: str
    attacker: str
    attacker2: str
    aunt: str
    sentinel: str
    lp: str

    @staticmethod
    def from_anvil(accounts: list[str]) -> "Roles":
        return Roles(*accounts[:12])


class Wallet:
    def __init__(self, chain: Chain, address: str, token: str, roles: Roles, cfg: WalletConfig,
                 bdt: str = "", pool: str = "") -> None:
        self.chain, self.address, self.token, self.roles, self.cfg = chain, address, token, roles, cfg
        self.bdt, self.pool = bdt, pool
        self.abi, self.tabi = chain.wallet_abi, chain.token_abi
        from .abi import Contract
        self.babi, self.pabi = Contract("TestBDT"), Contract("GuardedPool")

    # ---------------------------------------------------------------- deploy
    @staticmethod
    def deploy(chain: Chain, roles: Roles, cfg: WalletConfig = PRODUCTION, fund_usd: int = 50_000,
               fund_bdt: int = 5_000_000, allow_unsafe: bool = True) -> "Wallet":
        issues = cfg.is_production_safe()
        if issues and not allow_unsafe:
            raise ValueError("Unsafe configuration for production: " + ", ".join(issues))
        from .abi import Contract
        babi, pabi = Contract("TestBDT"), Contract("GuardedPool")
        t = chain.send(roles.deployer, None, chain.token_abi.deploy_data(), chain.token_abi, gas=3_000_000)
        b = chain.send(roles.deployer, None, babi.deploy_data(), babi, gas=3_000_000)
        token, bdt = t.contract_address, b.contract_address
        p = chain.send(roles.deployer, None, pabi.deploy_data(bdt, token), pabi, gas=3_000_000)
        pool = p.contract_address
        lp = roles.deployer
        chain.send(lp, bdt, babi.calldata("faucet", lp, POOL_BDT), babi)
        chain.send(lp, token, chain.token_abi.calldata("faucet", lp, POOL_USD), chain.token_abi)
        chain.send(lp, bdt, babi.calldata("approve", pool, POOL_BDT), babi)
        chain.send(lp, token, chain.token_abi.calldata("approve", pool, POOL_USD), chain.token_abi)
        chain.send(lp, pool, pabi.calldata("addLiquidity", POOL_BDT, POOL_USD), pabi)
        guardians = [roles.parent, roles.student]
        expiry = chain.clock + cfg.agent_session_days * DAY
        d = chain.send(roles.deployer, None, chain.wallet_abi.deploy_data(
            token, guardians, cfg.threshold, roles.agent, expiry, cfg.limits_tuple(),
            cfg.enforce_allowlist, cfg.enforce_replay_guard, cfg.admin_delay), gas=8_000_000)
        if not d.ok:
            raise RuntimeError(f"wallet deploy failed: {d.error}")
        w = Wallet(chain, d.contract_address, token, roles, cfg, bdt, pool)
        w.deploy_txs = [t.tx_hash, b.tx_hash, p.tx_hash, d.tx_hash]
        w.fund(fund_usd * USD)
        chain.send(lp, bdt, babi.calldata("faucet", w.address, fund_bdt * USD), babi)
        return w

    # ---------------------------------------------------------------- tx helpers
    def tx(self, sender: str, fn: str, *args, gas_price: int | None = None) -> TxResult:
        if gas_price:
            return self.chain.send(sender, self.address, self.abi.calldata(fn, *args), gas_price=gas_price)
        return self.chain.send(sender, self.address, self.abi.calldata(fn, *args))

    def view(self, fn: str, *args):
        return self.abi.decode_output(fn, self.chain.call(self.address, self.abi.calldata(fn, *args)))

    def fund(self, amount: int) -> TxResult:
        return self.chain.send(self.roles.deployer, self.token,
                               self.tabi.calldata("faucet", self.address, amount), self.tabi)

    def balance(self, who: str) -> int:
        return self.tabi.decode_output("balanceOf", self.chain.call(self.token, self.tabi.calldata("balanceOf", who)))

    def bdt_balance(self, who: str) -> int:
        return self.babi.decode_output("balanceOf", self.chain.call(self.bdt, self.babi.calldata("balanceOf", who)))

    def quote(self, amount_in: int) -> int:
        return self.pabi.decode_output("getAmountOut", self.chain.call(self.pool, self.pabi.calldata(
            "getAmountOut", self.bdt, amount_in)))

    # ---------------------------------------------------------------- role actions
    def agent_pay(self, payee, amount, invoice_hash, decision_hash, sender=None):
        return self.tx(sender or self.roles.agent, "agentPay", payee, amount, invoice_hash, decision_hash)

    def agent_propose(self, payee, amount, invoice_hash, decision_hash, sender=None):
        return self.tx(sender or self.roles.agent, "agentPropose", payee, amount, invoice_hash, decision_hash)

    def proposal_id(self, res: TxResult):
        return self._event_arg(res, "PaymentProposed", "id")

    def admin_id(self, res: TxResult):
        return self._event_arg(res, "AdminSubmitted", "id")

    def _event_arg(self, res, name, arg):
        for lg in res.logs:
            d = self.abi.decode_log(lg)
            if d and d[0] == name:
                return d[1][arg]
        return None

    def add_payee(self, guardian, payee, cap):
        return self.tx(guardian, "addPayee", payee, cap)

    def admin_batch(self, calls: list[tuple], wait: bool = True) -> list[TxResult]:
        """M-of-N admin: parent submits, student approves, (timelock), parent executes."""
        r, out, ids = self.roles, [], []
        for fn, args in calls:
            sub = self.tx(r.parent, "submitAdmin", bytes.fromhex(self.abi.calldata(fn, *args)[2:]))
            out.append(sub)
            ids.append(self.admin_id(sub))
            out.append(self.tx(r.student, "approveAdmin", ids[-1]))
        if wait:
            etas = [self.view("adminOp", i)[1] for i in ids]
            if max(etas) > self.chain.clock:
                self.chain.advance(max(etas) - self.chain.clock)
        for i in ids:
            out.append(self.tx(r.parent, "executeAdmin", i))
        return out

    def admin(self, fn: str, *args, wait: bool = True) -> list[TxResult]:
        return self.admin_batch([(fn, args)], wait)

    def swap_config(self) -> tuple:
        c = self.cfg
        return (self.pool, self.bdt, c.max_swap_in, c.max_slippage_bps, c.max_impact_bps,
                c.max_deviation_bps, REF_PRICE_E18)

    def setup_standard(self) -> None:
        """Payees, sentinel, swap protection and gas cap, as a family would configure it."""
        r, c = self.roles, self.cfg
        self.add_payee(r.parent, r.university, 20_000 * USD)
        self.add_payee(r.parent, r.hostel, 900 * USD)
        self.add_payee(r.student, r.landlord, 1_200 * USD)
        calls = [("setSwapConfig", (self.swap_config(),))]
        if c.use_sentinel:
            calls.append(("setSentinel", (r.sentinel,)))
        if c.gas_cap_gwei != 50:
            calls.append(("setMaxAgentGasPrice", (c.gas_cap_gwei * GWEI,)))
        self.admin_batch(calls)
        wait = c.payee_activation_delay - c.admin_delay
        if wait > 0:
            self.chain.advance(wait + 1)

    setup_standard_payees = setup_standard
