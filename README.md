# Base Basics

A local Rust dApp for practicing transfers and smart contracts on [Base Sepolia](https://docs.base.org/).
Axum serves the app and talks to the public testnet RPC. A small JavaScript module
connects to your browser wallet. The wallet holds the keys and signs transactions.

## Start

Install stable [Rust](https://rustup.rs/) with Cargo and run this from the project directory.

```sh
cargo run
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) in a browser with an
[injected Ethereum wallet](https://eips.ethereum.org/EIPS/eip-1193) such as MetaMask.
The server embeds the web files at compile time. Restart it after editing.
No Node installation, API key, seed phrase or configuration file is needed to run the app.

## Try a transfer

1. Choose **Connect wallet**. If prompted, choose the correct extension and allow this site to see your test account.
2. Use **Get test ETH** to choose a [testnet faucet](https://docs.base.org/get-started/get-funds). Copy your address by clicking the connected account. Refresh the balance after the faucet pays out.
3. Choose **Use my address** and enter a small amount, for example `0.00001` if you have enough test ETH to cover it and the fee.
4. Choose **Send test ETH**. Review the full address and amount. Approve the switch to Base Sepolia (chain ID 84532) if needed, then verify the network and fee in your wallet before signing.
5. Open **Activity** and follow the status link to BaseScan. A successful transfer to your own regular account costs only the network fee.

## Deploy a shared counter

1. Open [Counter](http://127.0.0.1:3000/#counter) and connect a funded Base Sepolia test account.
2. Select **Deploy counter**, review the transaction and approve the gas fee in your wallet. The transaction creates a new contract with a count of zero.
3. Wait for **Counter deployed**. The contract address opens BaseScan. Save the address to reuse it in another browser.
4. Select **Increment by 1** and approve the second transaction. After confirmation the app reads the updated count from the network.
5. Open **Activity** for the deployment and increment receipts.

Anyone can increment the same counter. There is no owner or reset function.
Both transactions send zero ETH and cost test ETH for gas. Reading the count
requires no wallet or transaction. Use the refresh icon to see other people's increments.
The browser remembers the current contract and any pending counter transaction.
**Change contract** lets you enter another address or start a new deployment.
Only contracts matching the bundled runtime bytecode can be opened.

## Explore counter events

Use **Copy link** to share a counter. The link opens the verified contract in
read-only mode without asking for a connection. The five most recent indexed
increments show the new count, caller, time and a link to each transaction.
The refresh button reads the count from Base Sepolia and fetches the events again.
The count can update before the events appear in Blockscout.

The Rust server checks the emitter, event signature and encoded values before
decoding `Incremented(address,uint256)`. Its indexed caller identifies who
incremented the counter even if a relayer submitted the outer transaction.

## Launch Moonbyte (MBYT)

1. Open [Token](http://127.0.0.1:3000/#moonbyte) with your funded test account.
2. Choose **Deploy Moonbyte** and review the Base Sepolia deployment in your wallet. Each deployment creates a separate ERC-20 contract starting with zero supply.
3. Choose **Mint 100 MBYT** and approve the mint. Each address can mint once per contract. There is no owner or privileged minter.
4. Enter a recipient and an amount in MBYT, then choose **Send MBYT**. Verify the token contract and recipient before signing. Transfers use up to 18 decimal places. The wallet pays gas in test ETH.
5. Share the contract address with another tester. They can paste it under **Open an existing Moonbyte contract** to use the same supply. A link beginning with `http://127.0.0.1:3000` requires a local copy of this app.

The browser remembers the selected token and a pending transaction across reloads.
Rust checks the runtime code and reads the balance, supply and claim status together.
The [Solidity contract](contracts/Moonbyte.sol) uses [OpenZeppelin ERC-20](https://docs.openzeppelin.com/contracts/5.x/erc20)
under the [MIT license](contracts/OpenZeppelin-LICENSE). Standard ERC-20 allowances
are available on the contract. The Token tab sends directly from the connected account
without requesting spending approvals. MBYT is a practice token for Base Sepolia.

## Mint an Orbitals NFT

1. Open [NFTs](http://127.0.0.1:3000/#orbitals) and connect your test wallet.
2. Choose **Deploy Orbitals** for a new six-planet collection, or open a collection by address.
3. Select an available planet and review its name and token ID. Approve the mint on Base Sepolia. There is no mint price. Both transactions cost gas.
4. Select a minted planet to see the owner and download its **Metadata** (JSON) and **SVG**. The owner link opens BaseScan. Share the collection address to let other testers join.

Each design can be minted once per collection. Any wallet can claim any number
of available designs. Refresh ownership before signing if others are minting.
If someone mints a design first, a competing transaction can revert and still cost gas.

[Orbitals.sol](contracts/Orbitals.sol) implements [ERC-721](https://eips.ethereum.org/EIPS/eip-721)
using OpenZeppelin. Its `tokenURI` returns a Base64 JSON data URI with the SVG
embedded in the image field. Both live onchain and require no IPFS gateway.
The browser displays previews generated from the same Solidity renderer and
checks minted artwork against those previews. The app reads the six owners
directly from the contract and uses indexed ERC-721 Transfer events for Activity.

## Swap MBYT and test ETH

[Moonpool](contracts/Moonpool.sol) is an unaudited Base Sepolia exercise. Each
pool has one liquidity provider, the deploying wallet. Anyone can swap. Because
each new address can mint 100 MBYT, traders can take almost all the test ETH
out of a pool. Use small test amounts and keep enough test ETH for gas.

1. Open [Swap](http://127.0.0.1:3000/#swap), connect your wallet and verify your Moonbyte contract. Choose **Deploy Moonpool**. You can also open a pool by address without signing.
2. The initial deposit sets the price. The example uses 10 MBYT and 0.00005 test ETH. Select **Review deposit** and approve the exact MBYT allowance. Once confirmed, select **Review deposit** again and sign the deposit separately.
3. Enter a small amount such as 0.000001 ETH. Check **Review swap** for the current quote, minimum received and expiry. Choose **Reverse pair** to sell MBYT. Selling requires a separate exact approval too. If you change the input after approving, revoke the old allowance first.
4. Check **Activity** for the confirmed amounts. The provider can use **Withdraw all** to retrieve the current reserves and pause swaps until the pool is funded again. Review again if the reserves changed before signing.

The app verifies both contracts against their bundled runtime code. It uses
integer amounts and a constant-product price curve. A 0.30% fee stays in the
pool. The contract enforces the reviewed minimum (at most 0.5% below the quote)
and a five-minute deadline. A large trade can move the price substantially
even if it executes at the quoted rate. Use the app to deposit funds. Direct
token transfers to the pool do not increase its tracked reserves.

## Trade Orbitals for MBYT

Open [Orbital Market](http://127.0.0.1:3000/#market) from **NFTs → Marketplace**.
Each market pairs one Orbitals collection with one Moonbyte contract. This is
an unaudited Base Sepolia exercise. Anyone can mint 100 MBYT from a fresh
address, so list only practice NFTs you are willing to part with.

1. Connect your wallet. Verify the collection and currency addresses and select **Deploy market**, or open an existing market by address. Deployment leaves all NFTs in their wallets. Moonpool funding is optional and independent.
2. Choose a planet you own. Enter a positive price in MBYT and select **Review listing**. Signing moves the selected NFT into escrow using an ERC-721 safe transfer with the price encoded in its data. The listing stays open until sold or canceled. Avoid direct transfers to the market because an ordinary transfer can strand the NFT.
3. Use **Copy link** to open the same market in a second browser or share it with someone running the app locally. For a second wallet, use the **Moonbyte** link to mint from the correct contract. Both wallets need test ETH for gas.
4. As the buyer, select **Review purchase** and approve the exact MBYT price. After confirmation, review again to buy. If you decide against buying, use **Revoke approval**. A changed allowance must be reset before approving a new price.
5. As the seller, use **Cancel listing** to retrieve an unsold NFT. If a purchase confirms first, the seller receives the full MBYT price and the buyer receives the NFT in one transaction. Check **Activity** for the result.

[OrbitalMarket.sol](contracts/OrbitalMarket.sol) checks the seller and price at purchase.
[The Rust server](src/market.rs) verifies all three contracts before preparing
an order. Activity reads order events from the open market and recent deployments
and combines matching payment and NFT transfers into one sale.
