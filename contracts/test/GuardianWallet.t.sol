// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {GuardianWallet} from "../src/GuardianWallet.sol";
import {TestUSD, TestBDT} from "../src/TestUSD.sol";
import {GuardedPool} from "../src/GuardedPool.sol";

contract Base is Test {
    GuardianWallet w;
    TestUSD usd;
    address parent = makeAddr("parent");
    address student = makeAddr("student");
    address agent = makeAddr("agent");
    address uni = makeAddr("university");
    address hostel = makeAddr("hostel");
    address attacker = makeAddr("attacker");

    uint128 constant PER_TX = 1_500e6;
    uint128 constant DAILY = 2_000e6;
    uint128 constant LARGE = 1_000e6;
    uint64 constant DELAY = 1 days;
    uint64 constant TIMELOCK = 12 hours;
    uint64 constant ADMIN_DELAY = 1 days;
    address sentinel = makeAddr("sentinel");

    function _limits() internal pure returns (GuardianWallet.Limits memory) {
        return GuardianWallet.Limits(PER_TX, DAILY, LARGE, DELAY, TIMELOCK);
    }

    function setUp() public virtual {
        vm.warp(1_790_000_000);
        usd = new TestUSD();
        address[] memory g = new address[](2);
        g[0] = parent;
        g[1] = student;
        w = new GuardianWallet(usd, g, 2, agent, uint64(block.timestamp + 90 days), _limits(), true, true, ADMIN_DELAY);
        usd.faucet(address(w), 50_000e6);
        vm.prank(parent);
        w.addPayee(uni, 20_000e6);
        vm.prank(parent);
        w.addPayee(hostel, 900e6);
        vm.warp(block.timestamp + DELAY);
    }

    function _admin(bytes memory data) internal {
        vm.prank(parent);
        uint256 id = w.submitAdmin(data);
        vm.prank(student);
        w.approveAdmin(id);
        (, uint64 eta,,) = w.adminOp(id);
        if (block.timestamp < eta) vm.warp(eta);
        vm.prank(parent);
        w.executeAdmin(id);
    }
}

contract GuardianWalletTest is Base {
    // ---------------------------------------------------------------- happy paths
    function test_agentSmallPayment() public {
        vm.prank(agent);
        w.agentPay(hostel, 600e6, keccak256("INV-H1"), keccak256("decision"));
        assertEq(usd.balanceOf(hostel), 600e6);
    }

    function test_largePaymentNeedsBothGuardiansAndTimelock() public {
        vm.prank(agent);
        uint256 id = w.agentPropose(uni, 14_500e6, keccak256("INV-42"), keccak256("d"));
        vm.prank(parent);
        w.approvePayment(id);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.InsufficientApprovals.selector, 1, 2));
        vm.prank(agent);
        w.executePayment(id);
        vm.prank(student);
        w.approvePayment(id);
        vm.expectRevert();
        vm.prank(agent);
        w.executePayment(id); // timelock still running
        vm.warp(block.timestamp + TIMELOCK);
        vm.prank(agent);
        w.executePayment(id);
        assertEq(usd.balanceOf(uni), 14_500e6);
    }

    // ---------------------------------------------------------------- rule enforcement
    function test_rejectsUnlistedPayee() public {
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.PayeeNotActive.selector, attacker));
        vm.prank(agent);
        w.agentPay(attacker, 100e6, keccak256("x"), bytes32(0));
    }

    function test_newPayeeWaitsForActivationAndCanBeVetoed() public {
        vm.prank(parent);
        w.addPayee(attacker, 500e6);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.PayeeNotActive.selector, attacker));
        vm.prank(agent);
        w.agentPay(attacker, 100e6, keccak256("x"), bytes32(0));
        vm.prank(student);
        w.removePayee(attacker); // veto inside the delay window
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.PayeeNotActive.selector, attacker));
        vm.prank(agent);
        w.agentPay(attacker, 100e6, keccak256("x"), bytes32(0));
    }

    function test_rejectsLargeOnAgentPath() public {
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.NeedsGuardianApproval.selector, LARGE, LARGE));
        vm.prank(agent);
        w.agentPay(uni, LARGE, keccak256("x"), bytes32(0));
    }

    function test_dailyCapStopsSplitting() public {
        vm.startPrank(agent);
        w.agentPay(hostel, 900e6, keccak256("a"), bytes32(0));
        w.agentPay(uni, 900e6, keccak256("b"), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.OverDailyCap.selector, 2_700e6, DAILY));
        w.agentPay(uni, 900e6, keccak256("c"), bytes32(0));
        vm.stopPrank();
    }

    function test_replayRejected() public {
        vm.startPrank(agent);
        w.agentPay(hostel, 100e6, keccak256("INV-1"), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.InvoiceAlreadyUsed.selector, keccak256("INV-1")));
        w.agentPay(hostel, 100e6, keccak256("INV-1"), bytes32(0));
        vm.stopPrank();
    }

    function test_payeeCap() public {
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.OverPayeeCap.selector, 950e6, 900e6));
        vm.prank(agent);
        w.agentPay(hostel, 950e6, keccak256("x"), bytes32(0));
    }

    function test_pauseByOneGuardianUnpauseNeedsBoth() public {
        vm.prank(student);
        w.pause();
        vm.expectRevert(GuardianWallet.WalletPaused.selector);
        vm.prank(agent);
        w.agentPay(hostel, 100e6, keccak256("x"), bytes32(0));
        vm.expectRevert(GuardianWallet.NotSelf.selector);
        vm.prank(parent);
        w.unpause();
        _admin(abi.encodeCall(GuardianWallet.unpause, ()));
        vm.prank(agent);
        w.agentPay(hostel, 100e6, keccak256("x"), bytes32(0));
    }

    function test_revokedAndExpiredAgent() public {
        vm.prank(parent);
        w.revokeAgent();
        vm.expectRevert(GuardianWallet.AgentExpired.selector);
        vm.prank(agent);
        w.agentPay(hostel, 100e6, keccak256("x"), bytes32(0));
    }

    function test_agentCannotRaiseOwnLimitsOrAdmin() public {
        GuardianWallet.Limits memory l = GuardianWallet.Limits(type(uint128).max, type(uint128).max, type(uint128).max, 0, 0);
        vm.startPrank(agent);
        vm.expectRevert(GuardianWallet.NotSelf.selector);
        w.setLimits(l);
        vm.expectRevert(GuardianWallet.NotGuardian.selector);
        w.submitAdmin(abi.encodeCall(GuardianWallet.setLimits, (l)));
        vm.expectRevert(GuardianWallet.NotGuardian.selector);
        w.addPayee(attacker, 1e12);
        vm.expectRevert(GuardianWallet.NotGuardian.selector);
        w.approvePayment(0);
        vm.expectRevert(GuardianWallet.NotSelf.selector);
        w.guardianTransfer(attacker, 1);
        vm.stopPrank();
    }

    function test_singleGuardianCannotDoRiskIncreasingAdmin() public {
        vm.prank(parent);
        uint256 id = w.submitAdmin(abi.encodeCall(GuardianWallet.setAgent, (attacker, uint64(block.timestamp + 365 days))));
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.InsufficientApprovals.selector, 1, 2));
        vm.prank(parent);
        w.executeAdmin(id);
    }

    function test_vetoCancelsPendingPayment() public {
        vm.prank(agent);
        uint256 id = w.agentPropose(uni, 5_000e6, keccak256("INV-9"), bytes32(0));
        vm.prank(parent);
        w.approvePayment(id);
        vm.prank(student);
        w.cancelPayment(id);
        vm.prank(parent);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.PaymentClosed.selector, id));
        w.approvePayment(id);
    }

    function test_removedGuardianApprovalStopsCounting() public {
        address third = makeAddr("aunt");
        _admin(abi.encodeCall(GuardianWallet.addGuardian, (third)));
        vm.prank(agent);
        uint256 id = w.agentPropose(uni, 5_000e6, keccak256("INV-7"), bytes32(0));
        vm.prank(third);
        w.approvePayment(id);
        vm.prank(parent);
        w.approvePayment(id);
        _admin(abi.encodeCall(GuardianWallet.removeGuardian, (third)));
        assertEq(w.paymentApprovals(id), 1);
    }

    function test_payeeRemovedAfterApprovalBlocksExecution() public {
        vm.prank(agent);
        uint256 id = w.agentPropose(uni, 5_000e6, keccak256("INV-8"), bytes32(0));
        vm.prank(parent);
        w.approvePayment(id);
        vm.prank(student);
        w.approvePayment(id);
        vm.prank(parent);
        w.removePayee(uni);
        vm.warp(block.timestamp + TIMELOCK);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.PayeeNotActive.selector, uni));
        vm.prank(agent);
        w.executePayment(id);
    }

    function test_constructorRejectsAgentAsGuardian() public {
        address[] memory g = new address[](1);
        g[0] = agent;
        vm.expectRevert(GuardianWallet.InvalidConfig.selector);
        new GuardianWallet(usd, g, 1, agent, 0, _limits(), true, true, ADMIN_DELAY);
    }

    // ---------------------------------------------------------------- new protections
    function test_adminTimelockAndVeto() public {
        GuardianWallet.Limits memory l = GuardianWallet.Limits(type(uint128).max, type(uint128).max, type(uint128).max, 0, 0);
        vm.prank(parent);
        uint256 id = w.submitAdmin(abi.encodeCall(GuardianWallet.setLimits, (l)));
        vm.prank(student);
        w.approveAdmin(id);
        vm.expectRevert();
        vm.prank(parent);
        w.executeAdmin(id); // timelock still running even with both approvals
        vm.prank(student);
        w.cancelAdmin(id); // veto during the window
        vm.warp(block.timestamp + ADMIN_DELAY);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.PaymentClosed.selector, id));
        vm.prank(parent);
        w.executeAdmin(id);
    }

    function test_unpauseIsNotDelayed() public {
        vm.prank(parent);
        w.pause();
        vm.prank(parent);
        uint256 id = w.submitAdmin(abi.encodeCall(GuardianWallet.unpause, ()));
        vm.prank(student);
        w.approveAdmin(id);
        vm.prank(parent);
        w.executeAdmin(id);
        assertFalse(w.paused());
    }

    function test_sentinelCanOnlyMakeSafer() public {
        _admin(abi.encodeCall(GuardianWallet.setSentinel, (sentinel)));
        vm.startPrank(sentinel);
        w.pause();
        w.revokeAgent();
        vm.expectRevert(GuardianWallet.NotGuardian.selector);
        w.addPayee(attacker, 1);
        vm.expectRevert(GuardianWallet.NotGuardian.selector);
        w.submitAdmin(abi.encodeCall(GuardianWallet.unpause, ()));
        vm.stopPrank();
        vm.expectRevert(GuardianWallet.NotSentinelOrGuardian.selector);
        vm.prank(attacker);
        w.pause();
    }

    function test_gasPriceCap() public {
        vm.txGasPrice(60 gwei);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.GasPriceTooHigh.selector, 60 gwei, 50 gwei));
        vm.prank(agent);
        w.agentPay(hostel, 100e6, keccak256("g"), bytes32(0));
        vm.txGasPrice(2 gwei);
        vm.prank(agent);
        w.agentPay(hostel, 100e6, keccak256("g"), bytes32(0));
    }

    function test_incompatiblePayeesRejected() public {
        vm.startPrank(parent);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.IncompatiblePayee.selector, address(usd)));
        w.addPayee(address(usd), 1e6);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.IncompatiblePayee.selector, address(w)));
        w.addPayee(address(w), 1e6);
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.IncompatiblePayee.selector, agent));
        w.addPayee(agent, 1e6);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- fuzz
    function testFuzz_agentNeverExceedsCaps(uint128 a, uint128 b, uint128 c) public {
        uint128[3] memory xs = [a, b, c];
        uint256 total;
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(agent);
            try w.agentPay(hostel, xs[i], keccak256(abi.encode(i, xs[i])), bytes32(0)) {
                total += xs[i];
                assertLt(xs[i], LARGE);
                assertLe(xs[i], 900e6);
            } catch {}
        }
        assertLe(total, DAILY);
        assertEq(usd.balanceOf(hostel), total);
    }

    function testFuzz_strangersCanNeverPay(address who, uint128 amount) public {
        vm.assume(who != agent && !w.isGuardian(who));
        vm.prank(who);
        vm.expectRevert();
        w.agentPay(hostel, amount, keccak256("x"), bytes32(0));
    }
}

contract SwapTest is Base {
    TestBDT bdt;
    GuardedPool pool;
    uint256 constant REF = 8_200_000_000_000_000; // 0.0082 tUSD per tBDT, 1e18-scaled

    function setUp() public override {
        super.setUp();
        bdt = new TestBDT();
        pool = new GuardedPool(bdt, usd);
        bdt.faucet(address(this), 1_220_000_000e6);
        usd.faucet(address(this), 10_000_000e6);
        bdt.approve(address(pool), type(uint256).max);
        usd.approve(address(pool), type(uint256).max);
        pool.addLiquidity(1_220_000_000e6, 10_000_000e6);   // ~0.0082 USD per BDT
        bdt.faucet(address(w), 5_000_000e6);
        _admin(abi.encodeCall(GuardianWallet.setSwapConfig, (GuardianWallet.SwapConfig({
            pool: address(pool), fundingToken: address(bdt), maxSwapIn: 2_000_000e6,
            maxSlippageBps: 50, maxImpactBps: 100, maxDeviationBps: 200, refPriceE18: REF}))));
    }

    function test_guardedSwapWorks() public {
        uint256 amt = 1_000_000e6;
        uint256 q = pool.getAmountOut(address(bdt), amt);
        uint256 before = usd.balanceOf(address(w));
        vm.prank(agent);
        w.agentSwap(amt, q * 9_960 / 10_000, bytes32(0));
        assertEq(usd.balanceOf(address(w)) - before, q);
    }

    function test_slippageFloorEnforced() public {
        uint256 floor = pool.getAmountOut(address(bdt), 1_000_000e6) * 9_950 / 10_000;
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.SlippageTooLoose.selector, 0, floor));
        vm.prank(agent);
        w.agentSwap(1_000_000e6, 0, bytes32(0)); // minOut 0 = unprotected, refused
    }

    function test_priceImpactCap() public {
        vm.expectRevert(abi.encodeWithSelector(GuardianWallet.OverSwapCap.selector, 2_000_000e6 + 1, 2_000_000e6));
        vm.prank(agent);
        w.agentSwap(2_000_000e6 + 1, 1, bytes32(0)); // over swap cap
        _admin(abi.encodeCall(GuardianWallet.setSwapConfig, (GuardianWallet.SwapConfig({
            pool: address(pool), fundingToken: address(bdt), maxSwapIn: 500_000_000e6,
            maxSlippageBps: 50, maxImpactBps: 100, maxDeviationBps: 200, refPriceE18: REF}))));
        bdt.faucet(address(w), 400_000_000e6);
        uint256 amt = 300_000_000e6;
        uint256 q = pool.getAmountOut(address(bdt), amt);
        vm.expectPartialRevert(GuardianWallet.PriceImpactTooHigh.selector);
        vm.prank(agent);
        w.agentSwap(amt, q, bytes32(0));
    }

    function test_manipulatedPoolRejected() public {
        // attacker pushes the pool price far from the reference (manipulation / sandwich front-run)
        bdt.faucet(attacker, 600_000_000e6);
        vm.startPrank(attacker);
        bdt.approve(address(pool), type(uint256).max);
        pool.swap(address(bdt), 600_000_000e6, 0, attacker);
        vm.stopPrank();
        uint256 q = pool.getAmountOut(address(bdt), 1_000_000e6);
        vm.expectPartialRevert(GuardianWallet.PriceDeviation.selector);
        vm.prank(agent);
        w.agentSwap(1_000_000e6, q, bytes32(0));
    }

    function test_sandwichBetweenQuoteAndExecution() public {
        uint256 amt = 1_000_000e6;
        uint256 q = pool.getAmountOut(address(bdt), amt);
        uint256 minOut = q * 9_960 / 10_000;
        // small front-run that stays inside the deviation band but moves the price more than slippage
        bdt.faucet(attacker, 8_000_000e6);
        vm.startPrank(attacker);
        bdt.approve(address(pool), type(uint256).max);
        pool.swap(address(bdt), 8_000_000e6, 0, attacker);
        vm.stopPrank();
        vm.expectPartialRevert(GuardedPool.InsufficientOutput.selector);
        vm.prank(agent);
        w.agentSwap(amt, minOut, bytes32(0));
    }
}

/// Handler drives random agent / attacker behaviour for invariant testing.
contract Handler is Test {
    GuardianWallet w;
    address agent;
    address[] targets;
    uint256 public windowAgentOutflow;
    uint256 public lastWindow;

    constructor(GuardianWallet w_, address agent_, address[] memory targets_) {
        w = w_;
        agent = agent_;
        targets = targets_;
    }

    function pay(uint256 t, uint128 amount, uint256 inv) external {
        address to = targets[t % targets.length];
        uint64 ws = w.windowStart();
        vm.prank(agent);
        try w.agentPay(to, amount, keccak256(abi.encode(inv)), bytes32(0)) {
            if (w.windowStart() != ws || lastWindow != w.windowStart()) {
                windowAgentOutflow = 0;
                lastWindow = w.windowStart();
            }
            windowAgentOutflow += amount;
        } catch {}
    }

    function warp(uint32 s) external {
        vm.warp(block.timestamp + (s % 2 days));
    }
}

contract GuardianWalletInvariants is Base {
    Handler h;
    uint256 startBalance;

    function setUp() public override {
        super.setUp();
        address[] memory t = new address[](3);
        t[0] = uni;
        t[1] = hostel;
        t[2] = attacker; // never allow-listed
        h = new Handler(w, agent, t);
        targetContract(address(h));
        startBalance = usd.balanceOf(address(w));
    }

    /// The attacker address is never on the allowlist, so it can never receive funds.
    function invariant_unlistedPayeeNeverPaid() public view {
        assertEq(usd.balanceOf(attacker), 0);
    }

    /// Agent outflow inside one 24h window can never exceed the daily cap.
    function invariant_dailyCapHolds() public view {
        assertLe(h.windowAgentOutflow(), DAILY);
        assertLe(w.spentInWindow(), DAILY);
    }

    /// Money only leaves to allow-listed payees: balances are conserved.
    function invariant_conservation() public view {
        assertEq(usd.balanceOf(address(w)) + usd.balanceOf(uni) + usd.balanceOf(hostel), startBalance);
    }
}
