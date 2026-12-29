// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice TESTNET-ONLY stablecoin stand-in (6 decimals, open faucet). Never deploy to mainnet.
contract TestUSD is ERC20 {
    constructor() ERC20("Test USD (GuardianWallet demo)", "tUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function faucet(address to, uint256 amount) external {
        require(amount <= 10_000_000e6, "faucet limit");
        _mint(to, amount);
    }
}

/// @notice TESTNET-ONLY local-currency stablecoin stand-in (taka), 6 decimals, open faucet.
contract TestBDT is ERC20 {
    constructor() ERC20("Test Taka (GuardianWallet demo)", "tBDT") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function faucet(address to, uint256 amount) external {
        require(amount <= 2_000_000_000e6, "faucet limit");
        _mint(to, amount);
    }
}
