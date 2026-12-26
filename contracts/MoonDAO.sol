// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Advisory polls on Base Sepolia. MBYT stays locked until the deadline.
contract MoonDAO is ReentrancyGuard {
    IERC20 public token;
    uint256 public total;

    struct Ballot {
        uint256 amount;
        bool support;
        bool claimed;
    }
    struct Proposal {
        address author;
        string title;
        uint256 end;
        uint256 yes;
        uint256 no;
        mapping(address => Ballot) votes;
    }
    mapping(uint256 => Proposal) private polls;

    // 0 = proposed, 1 = voted for, 2 = voted against, 3 = reclaimed.
    event Participation(address indexed account, uint256 id, uint8 action, uint256 amount);

    constructor(address currency) {
        require(block.chainid == 84532 && currency.code.length != 0, "Base Sepolia token required");
        token = IERC20(currency);
    }

    function propose(string calldata title, uint256 duration) external {
        require(token.balanceOf(msg.sender) >= 1 ether, "Hold 1 MBYT to propose");
        require(bytes(title).length > 0 && bytes(title).length <= 96, "Invalid title");
        require(duration == 5 minutes || duration == 1 hours || duration == 1 days, "Invalid duration");
        Proposal storage p = polls[++total];
        p.author = msg.sender;
        p.title = title;
        p.end = block.timestamp + duration;
        emit Participation(msg.sender, total, 0, 0);
    }

    function vote(uint256 id, bool support, uint256 amount) external nonReentrant {
        Proposal storage p = polls[id];
        require(block.timestamp < p.end, "Poll closed");
        require(amount > 0 && p.votes[msg.sender].amount == 0, "Invalid or duplicate vote");
        p.votes[msg.sender] = Ballot(amount, support, false);
        if (support) p.yes += amount;
        else p.no += amount;
        require(token.transferFrom(msg.sender, address(this), amount), "Lock failed");
        emit Participation(msg.sender, id, support ? 1 : 2, amount);
    }

    function reclaim(uint256 id) external nonReentrant {
        Proposal storage p = polls[id];
        Ballot storage b = p.votes[msg.sender];
        require(block.timestamp >= p.end && b.amount > 0 && !b.claimed, "No claim available");
        b.claimed = true;
        require(token.transfer(msg.sender, b.amount), "Reclaim failed");
        emit Participation(msg.sender, id, 3, b.amount);
    }

    struct View {
        address currency;
        uint256 count;
        uint256 timestamp;
        uint256 balance;
        uint256 allowance;
        address author;
        uint256 end;
        uint256 yes;
        uint256 no;
        Ballot ballot;
    }

    // Zero selects the latest proposal, including the initial empty state.
    function inspect(address account, uint256 id) external view returns (View memory state, string memory title) {
        Proposal storage p = polls[id == 0 ? total : id];
        state = View(address(token), total, block.timestamp, token.balanceOf(account),
            token.allowance(account, address(this)), p.author, p.end, p.yes, p.no, p.votes[account]);
        return (state, p.title);
    }
}
