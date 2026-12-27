// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

interface IPool {
    function token() external view returns (address);
    function quote(bool buy, uint256 amount) external view returns (uint256);
    function swap(bool buy, uint256 amount, uint256 minimum, uint256 deadline) external payable;
}
interface IPlanets is IERC721 {
    function owners() external view returns (address[6] memory);
}

/// @dev A single-purpose contract wallet. The owner signs each payment, any account can pay gas.
contract Pocket is EIP712 {
    address public immutable owner;
    IERC20 public immutable currency;
    uint256 public nonce;
    bytes32 constant PAYMENT = keccak256("Payment(address recipient,uint256 amount,uint256 nonce,uint256 deadline)");

    constructor(address user, IERC20 token) EIP712("Moon Pocket","1") {
        owner = user;
        currency = token;
    }

    function pay(address recipient, uint256 amount, uint256 deadline, bytes calldata signature) external {
        require(block.timestamp <= deadline && recipient != address(0) && amount != 0);
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(PAYMENT,recipient,amount,nonce++,deadline)));
        require(ECDSA.recover(digest,signature) == owner);
        require(currency.transfer(recipient,amount));
    }

    function withdraw() external {
        require(msg.sender == owner);
        nonce++;
        require(currency.transfer(owner,currency.balanceOf(address(this))));
    }
}

/// @notice Base Sepolia practice only. No admin withdrawals or external calls selected by voters.
contract MoonSuite is IERC721Receiver, ReentrancyGuard {
    IERC20 public token;
    IPlanets public planets;
    IPool public pool;
    address public sponsor;
    event Action(address indexed user, string kind, uint256 id, uint256 amount);
    constructor(IERC20 currency, IPlanets collection, IPool exchange, address keeper) {
        require(block.chainid == 84532 && exchange.token() == address(currency));
        require(address(collection).code.length > 0 && keeper != address(0));
        token = currency;
        planets = collection;
        pool = exchange;
        sponsor = keeper;
    }
    function take(uint256 amount) private {
        require(amount > 0 && token.transferFrom(msg.sender,address(this),amount));
    }
    function give(address recipient, uint256 amount) private {
        require(recipient != address(0) && recipient != address(this) && token.transfer(recipient,amount));
    }

    // Every position reserves its entire one-hour reward up front. Principal never funds rewards.
    struct Stake { uint256 amount; uint256 start; uint256 paid; }
    mapping(address => Stake) public stakes;
    uint256 public reserve;
    uint256 public totalStaked;
    function fund(uint256 amount, bool treasury) external nonReentrant {
        take(amount);
        if (treasury) budget += amount;
        else reserve += amount;
        emit Action(msg.sender,treasury ? "Fund treasury" : "Fund rewards",0,amount);
    }
    function stake(uint256 amount) external nonReentrant {
        require(stakes[msg.sender].amount == 0 && amount >= 1 ether && reserve >= amount/100);
        take(amount);
        reserve -= amount/100;
        totalStaked += amount;
        stakes[msg.sender] = Stake(amount,block.timestamp,0);
        emit Action(msg.sender,"Stake",0,amount);
    }
    function earned(address user) public view returns (uint256) {
        Stake memory s = stakes[user];
        uint256 age = block.timestamp - s.start;
        return (s.amount/100) * (age > 3600 ? 3600 : age) / 3600 - s.paid;
    }
    function harvest(bool exit) external nonReentrant {
        Stake storage s = stakes[msg.sender];
        uint256 reward = earned(msg.sender);
        require(s.amount > 0 && (exit || reward > 0));
        s.paid += reward;
        uint256 principal;
        if (exit) {
            principal = s.amount;
            totalStaked -= principal;
            reserve += principal/100 - s.paid;
            delete stakes[msg.sender];
            emit Action(msg.sender,"Unstake",0,principal);
        }
        if (reward > 0) emit Action(msg.sender,"Claim rewards",0,reward);
        give(msg.sender,principal+reward);
    }

    // A grant can only distribute MBYT donations. Votes stay locked until closing.
    struct Grant { address recipient; uint256 amount; uint256 end; uint256 yes; uint256 no; bool paid; }
    mapping(uint256 => Grant) public grants;
    mapping(uint256 => mapping(address => uint256)) public votes;
    uint256 public grantCount;
    uint256 public budget;
    function propose(address recipient,uint256 amount) external {
        require(token.balanceOf(msg.sender) >= 1 ether && recipient != address(0) && recipient != address(this));
        require(amount > 0 && amount <= budget);
        grants[++grantCount] = Grant(recipient,amount,block.timestamp + 5 minutes,0,0,false);
        emit Action(msg.sender,"Propose grant",grantCount,amount);
    }
    function vote(uint256 id,bool yes,uint256 amount) external nonReentrant {
        Grant storage g = grants[id];
        require(g.end > block.timestamp && votes[id][msg.sender] == 0);
        take(amount);
        votes[id][msg.sender] = amount;
        if (yes) g.yes += amount;
        else g.no += amount;
        emit Action(msg.sender,yes ? "Support grant" : "Oppose grant",id,amount);
    }
    function reclaim(uint256 id) external nonReentrant {
        uint256 amount = votes[id][msg.sender];
        require(amount > 0 && block.timestamp >= grants[id].end);
        delete votes[id][msg.sender];
        give(msg.sender,amount);
        emit Action(msg.sender,"Recover vote",id,amount);
    }
    function execute(uint256 id) external nonReentrant {
        Grant storage g = grants[id];
        require(!g.paid && g.yes > g.no && g.yes >= 1 ether && block.timestamp >= g.end);
        budget -= g.amount;
        g.paid = true;
        give(g.recipient,g.amount);
        emit Action(g.recipient,"Grant paid",id,g.amount);
    }

    // An allowlist is funded atomically. Duplicate entries and repeated claims are rejected.
    mapping(uint256 => mapping(address => uint256)) public gifts;
    uint256 public dropCount;
    function distribute(address[] calldata recipients,uint256 each) external nonReentrant {
        require(recipients.length > 0 && recipients.length <= 50);
        take(recipients.length*each);
        uint256 id = ++dropCount;
        for (uint256 i; i < recipients.length; i++) {
            address user = recipients[i];
            require(user != address(0) && user != address(this) && gifts[id][user] == 0);
            gifts[id][user] = each;
            emit Action(user,"Eligible for drop",id,each);
        }
        emit Action(msg.sender,"Create drop",id,recipients.length*each);
    }
    function claim(uint256 id) external nonReentrant {
        uint256 amount = gifts[id][msg.sender];
        require(amount > 0);
        delete gifts[id][msg.sender];
        give(msg.sender,amount);
        emit Action(msg.sender,"Claim drop",id,amount);
    }

    struct Auction { address seller; address bidder; uint256 price; uint256 end; uint256 round; }
    Auction[6] private sales;
    mapping(address => uint256) public refunds;
    function onERC721Received(address operator,address from,uint256 id,bytes calldata data)
        external nonReentrant returns (bytes4)
    {
        require(msg.sender == address(planets) && operator == from && from != address(0));
        (uint256 price,uint256 duration) = abi.decode(data,(uint256,uint256));
        require(price > 0 && (duration == 300 || duration == 3600 || duration == 86400));
        sales[id-1] = Auction(from,address(0),price,block.timestamp+duration,sales[id-1].round+1);
        emit Action(from,"Open auction",id,price);
        return this.onERC721Received.selector;
    }
    function bid(uint256 id,uint256 round,uint256 amount) external nonReentrant {
        Auction storage a = sales[id-1];
        require(a.round == round && a.end > block.timestamp && msg.sender != a.seller && msg.sender != a.bidder);
        require(a.bidder == address(0) ? amount >= a.price : amount > a.price);
        take(amount);
        if (a.bidder != address(0)) refunds[a.bidder] += a.price;
        a.bidder = msg.sender;
        a.price = amount;
        emit Action(msg.sender,"Bid",id,amount);
    }
    function refund() external nonReentrant {
        uint256 amount = refunds[msg.sender];
        require(amount > 0);
        delete refunds[msg.sender];
        give(msg.sender,amount);
        emit Action(msg.sender,"Recover bid",0,amount);
    }
    function settle(uint256 id,uint256 round) external nonReentrant {
        Auction memory a = sales[id-1];
        require(a.round == round && a.end != 0 && (block.timestamp >= a.end ||
            (msg.sender == a.seller && a.bidder == address(0))));
        delete sales[id-1];
        sales[id-1].round = round;
        bool sold = a.bidder != address(0);
        planets.transferFrom(address(this),sold ? a.bidder : a.seller,id);
        if (sold) {
            give(a.seller,a.price);
            emit Action(a.bidder,"Win auction",id,a.price);
        }
        emit Action(a.seller,sold ? "Auction paid" : "Return NFT",id,sold ? a.price : 0);
    }

    mapping(address => Pocket) public wallets;
    function deposit(uint256 amount) external nonReentrant {
        Pocket wallet = wallets[msg.sender];
        if (address(wallet) == address(0)) {
            wallet = new Pocket(msg.sender,token);
            wallets[msg.sender] = wallet;
        }
        require(amount > 0 && token.transferFrom(msg.sender,address(wallet),amount));
        emit Action(msg.sender,"Fund pocket",0,amount);
    }
    function sponsorPayment(address user,address recipient,uint256 amount,uint256 deadline,bytes calldata sig) external nonReentrant {
        wallets[user].pay(recipient,amount,deadline,sig);
        emit Action(user,"Pocket payment",0,amount);
        emit Action(recipient,"Pocket receipt",0,amount);
    }

    // A time-limited sale mandate. Each slice is identical, and proceeds always go to its owner.
    struct Plan { uint256 remaining; uint256 slice; uint256 floor; uint256 until; uint256 next; }
    mapping(address => Plan) public plans;
    function start(uint256 slice,uint256 count,uint256 floor) external nonReentrant {
        require(plans[msg.sender].remaining == 0 && count > 0 && count <= 10 && floor > 0);
        take(slice*count);
        plans[msg.sender] = Plan(slice*count,slice,floor,block.timestamp+1 hours,0);
        emit Action(msg.sender,"Start pilot",count,slice*count);
    }
    function stop() external nonReentrant {
        uint256 amount = plans[msg.sender].remaining;
        require(amount != 0);
        delete plans[msg.sender];
        give(msg.sender,amount);
        emit Action(msg.sender,"Stop pilot",0,amount);
    }
    function trade(address user,uint256 minimum,uint256 deadline) external nonReentrant {
        Plan storage p = plans[user];
        require(msg.sender == sponsor || msg.sender == user);
        require(p.remaining > 0 && block.timestamp <= p.until && block.timestamp >= p.next);
        require(minimum >= p.floor && deadline <= block.timestamp + 120);
        p.remaining -= p.slice;
        p.next = block.timestamp + 60;
        uint256 beforeETH = address(this).balance;
        require(token.approve(address(pool),p.slice));
        pool.swap(false,p.slice,minimum,deadline);
        uint256 received = address(this).balance-beforeETH;
        require(received >= minimum);
        (bool ok,) = payable(user).call{value:received}("");
        require(ok);
        emit Action(user,"Pilot sale",0,p.slice);
    }
    receive() external payable { require(msg.sender == address(pool)); }

    // Two players race to the final beacon. The host funds the prize. NFTs never leave their wallets.
    struct Race { address host; address rival; address turn; address winner; uint256 left; uint256 deadline; uint256 prize; uint256 first; uint256 second; }
    uint256 public raceCount;
    mapping(uint256 => Race) public races;
    function host(uint256 planet,uint256 prize) external nonReentrant {
        require(planets.ownerOf(planet) == msg.sender);
        take(prize);
        races[++raceCount] = Race(msg.sender,address(0),address(0),address(0),17,block.timestamp+600,prize,planet,0);
        emit Action(msg.sender,"Host race",raceCount,prize);
    }
    function join(uint256 id,uint256 planet) external {
        Race storage r = races[id];
        require(r.host != msg.sender && r.rival == address(0) && r.winner == address(0) && r.deadline > block.timestamp);
        require(planet != r.first && planets.ownerOf(planet) == msg.sender);
        r.rival = msg.sender;
        r.second = planet;
        r.turn = msg.sender;
        r.deadline = block.timestamp + 180;
        emit Action(msg.sender,"Join race",id,0);
    }
    function move(uint256 id,uint256 steps,uint256 expected) external nonReentrant {
        Race storage r = races[id];
        require(r.winner == address(0) && r.host != address(0) && r.left == expected);
        address other = r.turn == r.host ? r.rival : r.host;
        if (steps == 0) {
            require(block.timestamp >= r.deadline || (r.rival == address(0) && msg.sender == r.host));
            r.winner = other;
        } else {
            require(r.turn == msg.sender && block.timestamp < r.deadline && steps <= 3);
            r.left -= steps;
            r.turn = other;
            r.deadline = block.timestamp + 180;
            emit Action(msg.sender,"Advance",id,0);
            if (r.left == 0) r.winner = msg.sender;
        }
        if (r.winner != address(0)) {
            give(r.winner,r.prize);
            emit Action(r.winner,"Race payout",id,r.prize);
        }
    }

    struct Snapshot {
        uint256 nowTime; uint256 balance; uint256 allowance; Stake position; uint256 reward;
        uint256 freeRewards; uint256 staked; uint256 treasury; uint256 grantsTotal; Grant grant;
        uint256 locked; uint256 drops; uint256 gift; Auction[6] auctions; uint256 credit;
        address wallet; uint256 funds; uint256 nonce; Plan plan; uint256 quote;
        uint256 games; Race race; address[6] owners;
    }
    function snapshot(address user,uint256 grantId,uint256 dropId,uint256 raceId) external view returns (Snapshot memory s) {
        s.nowTime = block.timestamp;
        s.balance = token.balanceOf(user);
        s.allowance = token.allowance(user,address(this));
        s.position = stakes[user]; s.reward = earned(user);
        s.freeRewards = reserve; s.staked = totalStaked; s.treasury = budget;
        s.grantsTotal = grantCount;
        if (grantId == 0) grantId = grantCount;
        s.grant = grants[grantId]; s.locked = votes[grantId][user];
        s.drops = dropCount; s.gift = gifts[dropId == 0 ? dropCount : dropId][user];
        s.auctions = sales; s.credit = refunds[user];
        Pocket w = wallets[user]; s.wallet = address(w);
        if (address(w) != address(0)) {s.funds = token.balanceOf(address(w)); s.nonce = w.nonce();}
        s.plan = plans[user];
        s.quote = pool.quote(false,s.plan.slice == 0 ? 1 ether : s.plan.slice);
        s.games = raceCount; s.race = races[raceId == 0 ? raceCount : raceId];
        s.owners = planets.owners();
    }
}
