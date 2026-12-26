// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IOrbitals is IERC721 {
    function owners() external view returns (address[6] memory);
}

/// @notice Base Sepolia fixed-price escrow for one Orbitals and Moonbyte pair.
contract OrbitalMarket is IERC721Receiver, ReentrancyGuard {
    IOrbitals public collection;
    IERC20 public token;
    address[6] private sellers;
    uint128[6] private prices;

    // 0 = listed, 1 = canceled, 2 = sold.
    event Order(address indexed seller, address indexed buyer, uint8 action, uint256 id, uint128 price);

    constructor(address planets, address currency) {
        require(block.chainid == 84532 && planets.code.length > 0 && currency.code.length > 0);
        collection = IOrbitals(planets);
        token = IERC20(currency);
    }

    function inspect(address account) external view returns (
        address, address, uint256, uint256, address[6] memory, address[6] memory, uint128[6] memory
    ) {
        return (address(collection), address(token), token.balanceOf(account),
            token.allowance(account, address(this)), collection.owners(), sellers, prices);
    }

    // Only a direct safe transfer by the owner with an encoded price can list.
    function onERC721Received(address operator, address from, uint256 id, bytes calldata data)
        external nonReentrant returns (bytes4)
    {
        require(msg.sender == address(collection) && from != address(0) && operator == from, "Owner only");
        require(id >= 1 && id <= 6 && data.length == 32 && prices[id-1] == 0, "Invalid listing");
        uint128 price = abi.decode(data, (uint128));
        require(price > 0, "Zero price");
        sellers[id-1] = from;
        prices[id-1] = price;
        emit Order(from, address(0), 0, id, price);
        return IERC721Receiver.onERC721Received.selector;
    }

    function cancel(uint256 id) external nonReentrant {
        require(msg.sender == sellers[id-1], "Seller only");
        uint128 price = prices[id-1];
        delete sellers[id-1];
        delete prices[id-1];
        collection.transferFrom(address(this), msg.sender, id);
        emit Order(msg.sender, address(0), 1, id, price);
    }

    function buy(uint256 id, address seller, uint128 price) external nonReentrant {
        require(price > 0 && prices[id-1] == price && sellers[id-1] == seller, "Listing changed");
        require(seller != msg.sender, "Self purchase");
        delete sellers[id-1];
        delete prices[id-1];
        require(token.transferFrom(msg.sender, seller, price), "Payment failed");
        collection.safeTransferFrom(address(this), msg.sender, id);
        emit Order(seller, msg.sender, 2, id, price);
    }
}
