// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IGuardedPool {
    function reservesFor(address tokenIn) external view returns (uint256 reserveIn, uint256 reserveOut);
    function getAmountOut(address tokenIn, uint256 amountIn) external view returns (uint256);
    function swap(address tokenIn, uint256 amountIn, uint256 minOut, address to) external returns (uint256);
}

/// @title GuardianWallet
/// @notice An AI agent wallet whose rules are enforced on-chain. The AI agent holds a
///         limited session key; the contract, not the AI, decides what is allowed.
///
/// Asymmetric authority (the core design rule):
///   - Actions that make the wallet SAFER need ONE guardian (or the sentinel bot):
///     pause, revoke agent; guardians can also remove payees and veto payments or admin ops.
///   - Actions that make the wallet RISKIER need M-of-N guardians via an admin
///     proposal executed by the wallet itself, AFTER an admin timelock (except
///     unpause, so recovery is not slowed down).
///   - Adding a payee needs one guardian but only becomes usable after an
///     activation delay, during which any other guardian can veto it.
///   - Roles are separate addresses: guardians, agent (executor), sentinel (monitor).
contract GuardianWallet is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types
    struct Limits {
        uint128 perTxCap;              // max single agent payment
        uint128 dailyCap;              // max agent spend per 24h window
        uint128 largeThreshold;        // >= this needs M-of-N guardian approval
        uint64 payeeActivationDelay;   // seconds before a new payee is usable
        uint64 largeTimelock;          // seconds a large payment waits (veto window)
    }

    struct SwapConfig {
        address pool;                  // allow-listed pool (fundingToken -> token)
        address fundingToken;          // asset the family deposits (e.g. a local-currency stablecoin)
        uint128 maxSwapIn;             // max input per agent swap
        uint16 maxSlippageBps;         // minOut must be within this of the live quote
        uint16 maxImpactBps;           // max price impact of the swap itself
        uint16 maxDeviationBps;        // max deviation of pool price from the reference price
        uint256 refPriceE18;           // reference price: token out per 1 unit in, 1e18-scaled
    }

    struct Payee {
        bool listed;
        uint64 activeAt;
        uint128 cap;
    }

    struct Payment {
        address payee;
        uint128 amount;
        bytes32 invoiceHash;
        bytes32 decisionHash;
        uint64 eta;
        bool executed;
        bool cancelled;
    }

    struct AdminOp {
        bytes data;
        uint64 eta;
        bool executed;
        bool cancelled;
    }

    // ------------------------------------------------------------------ state
    IERC20 public immutable token;
    bool public immutable ENFORCE_ALLOWLIST;    // ablation switch, must be true in production
    bool public immutable ENFORCE_REPLAY_GUARD; // ablation switch, must be true in production
    uint64 public immutable ADMIN_DELAY;        // timelock on risk-increasing admin actions

    Limits public limits;
    SwapConfig public swapConfig;
    address public agent;
    uint64 public agentExpiry;
    address public sentinel;
    uint256 public maxAgentGasPrice;
    bool public paused;

    mapping(address => bool) public isGuardian;
    address[] internal guardianList;
    uint8 public threshold;

    mapping(address => Payee) public payees;
    mapping(bytes32 => bool) public invoiceUsed;

    uint64 public windowStart;
    uint128 public spentInWindow;

    mapping(uint256 => Payment) public payments;
    mapping(uint256 => mapping(address => bool)) public paymentApprovedBy;
    uint256 public nextPaymentId;

    mapping(uint256 => AdminOp) internal adminOps;
    mapping(uint256 => mapping(address => bool)) public adminApprovedBy;
    uint256 public nextAdminId;

    bytes32 public lastAuditRoot;
    uint256 public lastAuditSeq;

    // ------------------------------------------------------------------ events
    event Paid(uint256 indexed ref, address indexed payee, uint256 amount, bytes32 invoiceHash,
               bytes32 decisionHash, bool guardianApproved);
    event Swapped(uint256 amountIn, uint256 amountOut, uint256 quotedOut, bytes32 decisionHash);
    event PaymentProposed(uint256 indexed id, address indexed payee, uint256 amount, bytes32 invoiceHash,
                          bytes32 decisionHash, uint64 eta);
    event PaymentApproved(uint256 indexed id, address indexed guardian);
    event PaymentCancelled(uint256 indexed id, address indexed guardian);
    event PayeeAdded(address indexed payee, uint128 cap, uint64 activeAt, address indexed by);
    event PayeeRemoved(address indexed payee, address indexed by);
    event AgentSet(address indexed agent, uint64 expiry);
    event AgentRevoked(address indexed by);
    event SentinelSet(address indexed sentinel);
    event GasCapSet(uint256 maxGasPrice);
    event SwapConfigSet(SwapConfig config);
    event Paused(address indexed by);
    event Unpaused();
    event LimitsChanged(Limits limits);
    event GuardianAdded(address indexed guardian);
    event GuardianRemoved(address indexed guardian);
    event ThresholdChanged(uint8 threshold);
    event AdminSubmitted(uint256 indexed id, address indexed by, bytes data, uint64 eta);
    event AdminApproved(uint256 indexed id, address indexed guardian);
    event AdminExecuted(uint256 indexed id);
    event AdminCancelled(uint256 indexed id, address indexed guardian);
    event AuditAnchored(bytes32 indexed root, uint256 seq, address indexed by);

    // ------------------------------------------------------------------ errors
    error NotAgent();
    error AgentExpired();
    error NotGuardian();
    error NotSentinelOrGuardian();
    error NotSelf();
    error WalletPaused();
    error PayeeNotActive(address payee);
    error OverPayeeCap(uint256 amount, uint256 cap);
    error OverPerTxCap(uint256 amount, uint256 cap);
    error NeedsGuardianApproval(uint256 amount, uint256 threshold);
    error OverDailyCap(uint256 wouldSpend, uint256 cap);
    error InvoiceAlreadyUsed(bytes32 invoiceHash);
    error InsufficientApprovals(uint256 have, uint256 need);
    error TimelockActive(uint64 eta);
    error PaymentClosed(uint256 id);
    error AlreadyApproved();
    error AdminCallFailed(bytes reason);
    error InvalidConfig();
    error IncompatiblePayee(address payee);
    error ZeroAmount();
    error GasPriceTooHigh(uint256 gasPrice, uint256 cap);
    error SwapNotConfigured();
    error OverSwapCap(uint256 amountIn, uint256 cap);
    error PriceDeviation(uint256 spotOut, uint256 referenceOut);
    error PriceImpactTooHigh(uint256 impactBps, uint256 maxBps);
    error SlippageTooLoose(uint256 minOut, uint256 floor);

    // ------------------------------------------------------------------ modifiers
    modifier onlyAgent() {
        _onlyAgent();
        _;
    }

    modifier onlyGuardian() {
        if (!isGuardian[msg.sender]) revert NotGuardian();
        _;
    }

    modifier onlySelf() {
        if (msg.sender != address(this)) revert NotSelf();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert WalletPaused();
        _;
    }

    constructor(
        IERC20 token_,
        address[] memory guardians_,
        uint8 threshold_,
        address agent_,
        uint64 agentExpiry_,
        Limits memory limits_,
        bool enforceAllowlist_,
        bool enforceReplayGuard_,
        uint64 adminDelay_
    ) {
        if (guardians_.length == 0 || threshold_ == 0 || threshold_ > guardians_.length) revert InvalidConfig();
        token = token_;
        ENFORCE_ALLOWLIST = enforceAllowlist_;
        ENFORCE_REPLAY_GUARD = enforceReplayGuard_;
        ADMIN_DELAY = adminDelay_;
        for (uint256 i = 0; i < guardians_.length; i++) {
            address g = guardians_[i];
            if (g == address(0) || isGuardian[g] || g == agent_) revert InvalidConfig();
            isGuardian[g] = true;
            guardianList.push(g);
            emit GuardianAdded(g);
        }
        threshold = threshold_;
        agent = agent_;
        agentExpiry = agentExpiry_;
        limits = limits_;
        maxAgentGasPrice = 50 gwei;
        windowStart = uint64(block.timestamp);
        emit AgentSet(agent_, agentExpiry_);
        emit LimitsChanged(limits_);
        emit GasCapSet(50 gwei);
    }

    // ================================================================ agent path
    /// @notice Small payment by the AI agent, fully enforced by on-chain rules.
    function agentPay(address payee, uint128 amount, bytes32 invoiceHash, bytes32 decisionHash)
        external
        onlyAgent
        whenNotPaused
        nonReentrant
    {
        if (amount == 0) revert ZeroAmount();
        _checkPayee(payee, amount);
        Limits memory l = limits;
        if (amount >= l.largeThreshold) revert NeedsGuardianApproval(amount, l.largeThreshold);
        if (amount > l.perTxCap) revert OverPerTxCap(amount, l.perTxCap);
        _rollWindow();
        uint256 would = uint256(spentInWindow) + amount;
        if (would > l.dailyCap) revert OverDailyCap(would, l.dailyCap);
        _useInvoice(invoiceHash);
        // forge-lint: disable-next-line(unsafe-typecast)
        spentInWindow = uint128(would); // safe: would <= dailyCap (uint128)
        token.safeTransfer(payee, amount);
        emit Paid(type(uint256).max, payee, amount, invoiceHash, decisionHash, false);
    }

    /// @notice Large payment: the agent can only PROPOSE; guardians approve, then a timelock runs.
    function agentPropose(address payee, uint128 amount, bytes32 invoiceHash, bytes32 decisionHash)
        external
        onlyAgent
        whenNotPaused
        returns (uint256 id)
    {
        if (amount == 0) revert ZeroAmount();
        _checkPayee(payee, amount);
        if (ENFORCE_REPLAY_GUARD && invoiceUsed[invoiceHash]) revert InvoiceAlreadyUsed(invoiceHash);
        id = nextPaymentId++;
        uint64 eta = uint64(block.timestamp) + limits.largeTimelock;
        payments[id] = Payment({
            payee: payee, amount: amount, invoiceHash: invoiceHash, decisionHash: decisionHash,
            eta: eta, executed: false, cancelled: false
        });
        emit PaymentProposed(id, payee, amount, invoiceHash, decisionHash, eta);
    }

    /// @notice Convert the funding asset into the payment token through the allow-listed pool,
    ///         with on-chain slippage, price-impact and reference-price (manipulation) checks.
    function agentSwap(uint256 amountIn, uint256 minOut, bytes32 decisionHash)
        external
        onlyAgent
        whenNotPaused
        nonReentrant
        returns (uint256 out)
    {
        SwapConfig memory c = swapConfig;
        uint256 quoted = _checkSwap(c, amountIn, minOut);
        IERC20(c.fundingToken).forceApprove(c.pool, amountIn);
        out = IGuardedPool(c.pool).swap(c.fundingToken, amountIn, minOut, address(this));
        IERC20(c.fundingToken).forceApprove(c.pool, 0);
        emit Swapped(amountIn, out, quoted, decisionHash);
    }

    function approvePayment(uint256 id) external onlyGuardian {
        Payment storage p = payments[id];
        if (p.payee == address(0) || p.executed || p.cancelled) revert PaymentClosed(id);
        if (paymentApprovedBy[id][msg.sender]) revert AlreadyApproved();
        paymentApprovedBy[id][msg.sender] = true;
        emit PaymentApproved(id, msg.sender);
    }

    /// @notice Any single guardian can veto a pending payment.
    function cancelPayment(uint256 id) external onlyGuardian {
        Payment storage p = payments[id];
        if (p.payee == address(0) || p.executed || p.cancelled) revert PaymentClosed(id);
        p.cancelled = true;
        emit PaymentCancelled(id, msg.sender);
    }

    function executePayment(uint256 id) external whenNotPaused nonReentrant {
        if (msg.sender == agent) {
            _onlyAgent();
        } else if (!isGuardian[msg.sender]) {
            revert NotGuardian();
        }
        Payment storage p = payments[id];
        if (p.payee == address(0) || p.executed || p.cancelled) revert PaymentClosed(id);
        uint256 have = paymentApprovals(id);
        if (have < threshold) revert InsufficientApprovals(have, threshold);
        if (block.timestamp < p.eta) revert TimelockActive(p.eta);
        _checkPayee(p.payee, p.amount);           // payee may have been removed meanwhile
        _useInvoice(p.invoiceHash);
        p.executed = true;
        token.safeTransfer(p.payee, p.amount);
        emit Paid(id, p.payee, p.amount, p.invoiceHash, p.decisionHash, true);
    }

    function anchorAudit(bytes32 root, uint256 seq) external {
        if (msg.sender != agent && !isGuardian[msg.sender]) revert NotGuardian();
        lastAuditRoot = root;
        lastAuditSeq = seq;
        emit AuditAnchored(root, seq, msg.sender);
    }

    // ================================================================ safety actions (one guardian or sentinel)
    function pause() external {
        _onlyGuardianOrSentinel();
        paused = true;
        emit Paused(msg.sender);
    }

    function revokeAgent() external {
        _onlyGuardianOrSentinel();
        agentExpiry = 0;
        emit AgentRevoked(msg.sender);
    }

    function removePayee(address payee) external onlyGuardian {
        delete payees[payee];
        emit PayeeRemoved(payee, msg.sender);
    }

    /// @notice One guardian may add a payee, but it activates only after the delay,
    ///         giving every other guardian time to veto it with removePayee.
    function addPayee(address payee, uint128 cap) external onlyGuardian {
        if (cap == 0) revert InvalidConfig();
        if (payee == address(0) || payee == address(this) || payee == address(token) || payee == agent
            || payee == sentinel || payee == swapConfig.pool || payee == swapConfig.fundingToken) {
            revert IncompatiblePayee(payee);
        }
        uint64 activeAt = uint64(block.timestamp) + limits.payeeActivationDelay;
        payees[payee] = Payee({listed: true, activeAt: activeAt, cap: cap});
        emit PayeeAdded(payee, cap, activeAt, msg.sender);
    }

    // ================================================================ M-of-N admin (risk-increasing, timelocked)
    function submitAdmin(bytes calldata data) external onlyGuardian returns (uint256 id) {
        if (data.length < 4) revert InvalidConfig();
        id = nextAdminId++;
        uint64 eta = bytes4(data[:4]) == this.unpause.selector ? uint64(block.timestamp)
                                                               : uint64(block.timestamp) + ADMIN_DELAY;
        adminOps[id].data = data;
        adminOps[id].eta = eta;
        adminApprovedBy[id][msg.sender] = true;
        emit AdminSubmitted(id, msg.sender, data, eta);
        emit AdminApproved(id, msg.sender);
    }

    function approveAdmin(uint256 id) external onlyGuardian {
        AdminOp storage op = adminOps[id];
        if (op.data.length == 0 || op.executed || op.cancelled) revert PaymentClosed(id);
        if (adminApprovedBy[id][msg.sender]) revert AlreadyApproved();
        adminApprovedBy[id][msg.sender] = true;
        emit AdminApproved(id, msg.sender);
    }

    function cancelAdmin(uint256 id) external onlyGuardian {
        AdminOp storage op = adminOps[id];
        if (op.data.length == 0 || op.executed || op.cancelled) revert PaymentClosed(id);
        op.cancelled = true;
        emit AdminCancelled(id, msg.sender);
    }

    function executeAdmin(uint256 id) external onlyGuardian nonReentrant {
        AdminOp storage op = adminOps[id];
        if (op.data.length == 0 || op.executed || op.cancelled) revert PaymentClosed(id);
        uint256 have = adminApprovals(id);
        if (have < threshold) revert InsufficientApprovals(have, threshold);
        if (block.timestamp < op.eta) revert TimelockActive(op.eta);
        op.executed = true;
        (bool ok, bytes memory ret) = address(this).call(op.data);
        if (!ok) revert AdminCallFailed(ret);
        emit AdminExecuted(id);
    }

    // targets of admin proposals (callable only by the wallet itself)
    function unpause() external onlySelf {
        paused = false;
        emit Unpaused();
    }

    function setAgent(address agent_, uint64 expiry) external onlySelf {
        if (isGuardian[agent_] || agent_ == sentinel) revert InvalidConfig();
        agent = agent_;
        agentExpiry = expiry;
        emit AgentSet(agent_, expiry);
    }

    function setSentinel(address s) external onlySelf {
        if (isGuardian[s] || s == agent) revert InvalidConfig();
        sentinel = s;
        emit SentinelSet(s);
    }

    function setMaxAgentGasPrice(uint256 g) external onlySelf {
        maxAgentGasPrice = g;
        emit GasCapSet(g);
    }

    function setSwapConfig(SwapConfig calldata c) external onlySelf {
        if (c.pool != address(0) && (c.fundingToken == address(0) || c.fundingToken == address(token)
            || c.refPriceE18 == 0 || c.maxSlippageBps > 1_000 || c.maxDeviationBps > 2_000)) revert InvalidConfig();
        swapConfig = c;
        emit SwapConfigSet(c);
    }

    function setLimits(Limits calldata l) external onlySelf {
        limits = l;
        emit LimitsChanged(l);
    }

    function addGuardian(address g) external onlySelf {
        if (g == address(0) || isGuardian[g] || g == agent || g == sentinel) revert InvalidConfig();
        isGuardian[g] = true;
        guardianList.push(g);
        emit GuardianAdded(g);
    }

    function removeGuardian(address g) external onlySelf {
        if (!isGuardian[g] || guardianList.length - 1 < threshold) revert InvalidConfig();
        isGuardian[g] = false;
        for (uint256 i = 0; i < guardianList.length; i++) {
            if (guardianList[i] == g) {
                guardianList[i] = guardianList[guardianList.length - 1];
                guardianList.pop();
                break;
            }
        }
        emit GuardianRemoved(g);
    }

    function setThreshold(uint8 t) external onlySelf {
        if (t == 0 || t > guardianList.length) revert InvalidConfig();
        threshold = t;
        emit ThresholdChanged(t);
    }

    function guardianTransfer(address to, uint256 amount) external onlySelf {
        token.safeTransfer(to, amount);
    }

    // ================================================================ views
    function guardians() external view returns (address[] memory) {
        return guardianList;
    }

    function adminOp(uint256 id) external view returns (bytes memory data, uint64 eta, bool executed, bool cancelled) {
        AdminOp storage op = adminOps[id];
        return (op.data, op.eta, op.executed, op.cancelled);
    }

    /// @dev Counts only CURRENT guardians, so removing a guardian also removes their approvals.
    function paymentApprovals(uint256 id) public view returns (uint256 n) {
        for (uint256 i = 0; i < guardianList.length; i++) {
            if (paymentApprovedBy[id][guardianList[i]]) n++;
        }
    }

    function adminApprovals(uint256 id) public view returns (uint256 n) {
        for (uint256 i = 0; i < guardianList.length; i++) {
            if (adminApprovedBy[id][guardianList[i]]) n++;
        }
    }

    function payeeActive(address payee) public view returns (bool) {
        Payee memory p = payees[payee];
        return p.listed && block.timestamp >= p.activeAt;
    }

    function remainingToday() external view returns (uint256) {
        if (block.timestamp >= uint256(windowStart) + 1 days) return limits.dailyCap;
        return spentInWindow >= limits.dailyCap ? 0 : limits.dailyCap - spentInWindow;
    }

    // ================================================================ internal
    /// @dev All swap safety checks; returns the live quote.
    function _checkSwap(SwapConfig memory c, uint256 amountIn, uint256 minOut) internal view returns (uint256 quoted) {
        if (c.pool == address(0)) revert SwapNotConfigured();
        if (amountIn == 0) revert ZeroAmount();
        if (amountIn > c.maxSwapIn) revert OverSwapCap(amountIn, c.maxSwapIn);
        (uint256 rIn, uint256 rOut) = IGuardedPool(c.pool).reservesFor(c.fundingToken);
        uint256 spotOut = amountIn * rOut / rIn;
        uint256 refOut = amountIn * c.refPriceE18 / 1e18;
        if (spotOut < refOut * (10_000 - c.maxDeviationBps) / 10_000
            || spotOut > refOut * (10_000 + c.maxDeviationBps) / 10_000) revert PriceDeviation(spotOut, refOut);
        quoted = IGuardedPool(c.pool).getAmountOut(c.fundingToken, amountIn);
        uint256 impact = spotOut > quoted ? (spotOut - quoted) * 10_000 / spotOut : 0;
        if (impact > c.maxImpactBps) revert PriceImpactTooHigh(impact, c.maxImpactBps);
        uint256 floor = quoted * (10_000 - c.maxSlippageBps) / 10_000;
        if (minOut < floor) revert SlippageTooLoose(minOut, floor);
    }

    function _onlyAgent() internal view {
        if (msg.sender != agent) revert NotAgent();
        if (block.timestamp >= agentExpiry) revert AgentExpired();
        if (maxAgentGasPrice != 0 && tx.gasprice > maxAgentGasPrice) revert GasPriceTooHigh(tx.gasprice, maxAgentGasPrice);
    }

    function _onlyGuardianOrSentinel() internal view {
        if (!isGuardian[msg.sender] && (msg.sender != sentinel || sentinel == address(0))) revert NotSentinelOrGuardian();
    }

    function _checkPayee(address payee, uint256 amount) internal view {
        if (!ENFORCE_ALLOWLIST) return;
        Payee memory p = payees[payee];
        if (!p.listed || block.timestamp < p.activeAt) revert PayeeNotActive(payee);
        if (amount > p.cap) revert OverPayeeCap(amount, p.cap);
    }

    function _useInvoice(bytes32 invoiceHash) internal {
        if (!ENFORCE_REPLAY_GUARD) return;
        if (invoiceUsed[invoiceHash]) revert InvoiceAlreadyUsed(invoiceHash);
        invoiceUsed[invoiceHash] = true;
    }

    function _rollWindow() internal {
        if (block.timestamp >= uint256(windowStart) + 1 days) {
            windowStart = uint64(block.timestamp);
            spentInWindow = 0;
        }
    }
}
