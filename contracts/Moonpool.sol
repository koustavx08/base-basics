// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Base Sepolia demo. A single provider supplies both reserves. Anyone may swap.
contract Moonpool is ReentrancyGuard {
    IERC20 public token;
    address public provider;
    uint256 public ethReserve;
    uint256 public tokenReserve;

    // 0 = fund, 1 = ETH to MBYT, 2 = MBYT to ETH, 3 = withdraw.
    event Trade(address indexed account, uint8 action, uint256 ethAmount, uint256 tokenAmount);

    constructor(address asset) {
        require(block.chainid == 84532 && asset.code.length != 0, "Base Sepolia token required");
        token = IERC20(asset);
        provider = msg.sender;
    }

    function inspect(address account) external view returns (
        address, address, uint256, uint256, uint256, uint256, uint256
    ) {
        return (address(token), provider, ethReserve, tokenReserve, token.balanceOf(account),
            token.allowance(account, address(this)), block.timestamp);
    }

    function fund(uint256 tokens) external payable nonReentrant {
        require(msg.sender == provider && ethReserve == 0, "Only provider, empty pool");
        require(msg.value > 0 && tokens > 0, "Empty deposit");
        ethReserve = msg.value;
        tokenReserve = tokens;
        require(token.transferFrom(msg.sender, address(this), tokens), "Deposit failed");
        emit Trade(msg.sender, 0, msg.value, tokens);
    }

    // The 0.30% trading fee remains in the pool.
    function quote(bool buy, uint256 amount) public view returns (uint256) {
        if (ethReserve == 0 || amount == 0) return 0;
        (uint256 x, uint256 y) = buy ? (ethReserve, tokenReserve) : (tokenReserve, ethReserve);
        uint256 net = amount * 997;
        return net * y / (x * 1000 + net);
    }

    function swap(bool buy, uint256 amount, uint256 minOut, uint256 deadline) external payable nonReentrant {
        require(block.timestamp <= deadline, "Quote expired");
        require(msg.value == (buy ? amount : 0), "Wrong ETH amount");
        uint256 out = quote(buy, amount);
        require(minOut > 0 && out >= minOut, "Insufficient output");
        if (buy) {
            ethReserve += amount;
            tokenReserve -= out;
            require(token.transfer(msg.sender, out), "Token payout failed");
            emit Trade(msg.sender, 1, amount, out);
        } else {
            tokenReserve += amount;
            ethReserve -= out;
            require(token.transferFrom(msg.sender, address(this), amount), "Token input failed");
            pay(out);
            emit Trade(msg.sender, 2, out, amount);
        }
    }

    // Require the exact reserves reviewed by the provider. Requote if a swap intervenes.
    function withdraw(uint256 ethAmount, uint256 tokens) external nonReentrant {
        require(msg.sender == provider, "Only provider");
        require(ethAmount > 0 && ethAmount == ethReserve && tokens == tokenReserve, "Reserves changed");
        ethReserve = 0;
        tokenReserve = 0;
        require(token.transfer(provider, tokens), "Token payout failed");
        pay(ethAmount);
        emit Trade(msg.sender, 3, ethAmount, tokens);
    }

    function pay(uint256 amount) private {
        (bool sent,) = payable(msg.sender).call{value:amount}("");
        require(sent, "ETH payout failed");
    }
}
