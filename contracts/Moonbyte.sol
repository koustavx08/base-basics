// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice A practice token for Base Sepolia. There is no privileged minter.
contract Moonbyte is ERC20 {
    mapping(address => bool) public claimed;

    error AlreadyClaimed();
    error WrongNetwork();

    constructor() ERC20("Moonbyte", "MBYT") {
        if (block.chainid != 84532) revert WrongNetwork();
    }

    function mint() external {
        if (claimed[msg.sender]) revert AlreadyClaimed();
        claimed[msg.sender] = true;
        _mint(msg.sender, 100 ether); // 100 MBYT with 18 decimals
    }

    function snapshot(address holder) external view returns (uint256, uint256, bool) {
        return (balanceOf(holder), totalSupply(), claimed[holder]);
    }
}
