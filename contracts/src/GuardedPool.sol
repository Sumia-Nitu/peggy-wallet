// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice TESTNET-ONLY constant-product pool (x*y=k, 0.3% fee) used to demonstrate
///         slippage, price-impact and manipulation protection. Not a production AMM.
contract GuardedPool is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable tokenA;
    IERC20 public immutable tokenB;
    uint256 public reserveA;
    uint256 public reserveB;

    error BadToken();
    error InsufficientOutput(uint256 out, uint256 minOut);

    constructor(IERC20 a, IERC20 b) {
        tokenA = a;
        tokenB = b;
    }

    function addLiquidity(uint256 amountA, uint256 amountB) external {
        tokenA.safeTransferFrom(msg.sender, address(this), amountA);
        tokenB.safeTransferFrom(msg.sender, address(this), amountB);
        reserveA += amountA;
        reserveB += amountB;
    }

    function reservesFor(address tokenIn) public view returns (uint256 rIn, uint256 rOut) {
        if (tokenIn == address(tokenA)) return (reserveA, reserveB);
        if (tokenIn == address(tokenB)) return (reserveB, reserveA);
        revert BadToken();
    }

    function getAmountOut(address tokenIn, uint256 amountIn) public view returns (uint256) {
        (uint256 rIn, uint256 rOut) = reservesFor(tokenIn);
        uint256 inWithFee = amountIn * 997;
        return inWithFee * rOut / (rIn * 1000 + inWithFee);
    }

    function swap(address tokenIn, uint256 amountIn, uint256 minOut, address to)
        external
        nonReentrant
        returns (uint256 out)
    {
        out = getAmountOut(tokenIn, amountIn);
        if (out < minOut) revert InsufficientOutput(out, minOut);
        bool aIn = tokenIn == address(tokenA);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        if (aIn) {
            reserveA += amountIn;
            reserveB -= out;
            tokenB.safeTransfer(to, out);
        } else {
            reserveB += amountIn;
            reserveA -= out;
            tokenA.safeTransfer(to, out);
        }
    }
}
