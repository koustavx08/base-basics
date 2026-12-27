# Base Basics

[Open the hosted app](https://base-basics.vercel.app/) · [Dashboard](https://base-basics.vercel.app/#studio) · [Activity](https://base-basics.vercel.app/#activity)

A Rust dApp for practicing transfers and smart contracts on [Base Sepolia](https://docs.base.org/).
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

## Optional email and Google wallets

Browser wallets work independently of Privy. With a public Privy App ID,
**Connect wallet → Sign in with Privy** offers the methods enabled in your
Privy dashboard. Enable email and Google there. The embedded wallet has
its own address. Select your original browser wallet to access existing
assets. The app requests no credentials and keeps its SIWE session separate
from Privy login. Sign out of Privy through the connected address button.

1. In the [Privy dashboard](https://dashboard.privy.io), create an app, enable email and Google login, and allow the exact app origin. Production uses `https://base-basics.vercel.app`. For development use a test app with `http://127.0.0.1:3000` allowed.
2. Build the optional browser bundle from the project root. Use Node 24 with npm. Rebuild before deploying from a fresh checkout. The generated `public/privy.js` is excluded from Git.

   ```sh
   npm ci --prefix privy --ignore-scripts
   npm run --prefix privy build
   ```

3. Set `PRIVY_APP_ID` to the **public** App ID in your shell before starting Cargo and in Vercel before deploying. Set `PRIVY_CLIENT_ID` only if using a specific web client. Never put an app secret in either setting. Without a valid ID the site keeps the original browser-wallet flow and restrictive content policy.
4. Start `cargo run --locked`. In a separate fresh Playwright CLI session, run `tests/privy.js` to test the chooser and provider adapter with a simulated login and no transactions. Real email and Google login require the configured Privy app.

The [Privy SDK entry](privy/login.jsx) loads only on explicit selection
or the return from a requested OAuth login. It uses the [React SDK](https://docs.privy.io/basics/react/setup)
for Privy's UI. [The adapter](web/embedded.js) limits network switching
to Base Sepolia and Ethereum Sepolia. Existing wallet review steps and
testnet restrictions still apply. Keep wallet warnings enabled.

## Run on Vercel

The [Vercel entry point](api/axum.rs) and the [local server](src/main.rs)
use the same [Axum router](src/lib.rs). The application runs as one Rust
function, including the embedded browser files. Only the contents of
`public/` are available as separate static files. Your wallet signs your
transactions. The optional sponsor uses a separate testnet key to pay gas.

From the project root, run `vercel deploy --prod` with the Vercel CLI.
The [upload exclusions](.vercelignore) keep local signing scripts, test
fixtures, environment files and build artifacts out of the deployment.
Open the assigned HTTPS address to share links outside localhost.
Connect the test wallet on that origin and open any existing contracts
by address. Wallet permissions and saved contracts are specific to each
origin. The examples below use the local server URL.

## Dashboard · stages 9–18

Open **Dashboard** beside the wallet button. Connect to act or look up an
address under Activity and return to Dashboard to explore its holdings.
The dashboard uses [one deployment](contracts/network.json) of
[MoonSuite](contracts/MoonSuite.sol) and a separate practice Moonpool.
The older Token, NFTs and Swap tabs still support custom contracts.

This is an unaudited testnet exercise. MBYT is freely minted per address.
Do not treat rewards, governance votes, pool prices or forecasts as having
real value. Use only disposable accounts and small test amounts.

| Stage | What to try |
| --- | --- |
| 9 · [MoonVault](https://base-basics.vercel.app/#studio/vault) | Stake at least 1 MBYT. A funded reserve pays up to 1% over one hour. Claim without exiting or withdraw principal and accrued rewards together. |
| 10 · [Auctions](https://base-basics.vercel.app/#studio/auctions) | Escrow an Orbital, set a reserve and choose a duration. A seller can cancel before the first bid. Outbid wallets recover funds separately. Anyone can settle after closing. |
| 11 · [Treasury](https://base-basics.vercel.app/#studio/treasury) | Donate, propose a grant, lock one vote per wallet and recover it after five minutes. Approval requires more support than opposition and at least 1 MBYT in support. Payment requires available funds. |
| 12 · [Profile](https://base-basics.vercel.app/#studio/profile) | Sign the five-minute Ethereum challenge for a one-hour session. Save a display name on this device. Sign out to clear the cookie. |
| 13 · [Portfolio](https://base-basics.vercel.app/#studio) | Review ETH, available and staked MBYT, owned Orbitals, transaction counts and reward claims. Recent statistics use the latest page of MoonSuite events from Blockscout. Indexing may lag. |
| 14 · [Pocket](https://base-basics.vercel.app/#studio/pocket) | Deposit MBYT to create a single-purpose smart wallet. Sign in, then sign one five-minute EIP-712 payment. The sponsor pays gas for the payment. Deposits and withdrawals need regular gas. |
| 15 · [Airdrops](https://base-basics.vercel.app/#studio/drops) | Fund a drop for up to 50 addresses. An eligible address can claim its share once. Unclaimed funds remain reserved. |
| 16 · [Pilot](https://base-basics.vercel.app/#studio/pilot) | Set a sale size, 1–10 sales and minimum ETH output per sale. A least-squares model fits the past five block quotes. On a flat or falling prediction the relay attempts a sale with a 0.5% slippage limit and the onchain floor. Sales have a 60-second cooldown and expire after an hour. Stop to recover unsold tokens. |
| 17 · [Bridge](https://base-basics.vercel.app/#studio/bridge) | Deposit Ethereum Sepolia ETH to the same address on Base Sepolia using the [standard bridge](https://sepolia.etherscan.io/address/0xfd0Bf71F60660E2f608ed56e1659C450eB113120). Budget L1 gas. Check the Ethereum Sepolia receipt, then refresh the Base balance after delivery. This route is one-way. |
| 18 · [Star Sprint](https://base-basics.vercel.app/#studio/race) | Host a prize or join with a different Orbital. Alternate 1–3 steps to reach 17. The challenger moves first. Resolve a three-minute timeout for the other player. Unmatched hosts can cancel. NFTs stay in their wallets. |

For MBYT spending, approve the exact amount and repeat the action after
confirmation. Revoke a mismatched allowance before approving a new amount.
Check Activity before retrying any transaction. The bridge keeps its L1
link separately.

### Sponsorship and sessions

The [Rust relay](src/studio.rs) signs only payments, settlements and Pilot
sales for the pinned Base Sepolia hub. It checks the runtime, simulates gas,
caps execution gas and sends zero ETH. Contract checks enforce Pocket signatures,
nonces and sale budgets. The sponsor balance is finite and can be exhausted
by other users. There is no automatic top-up.

Keep a dashboard page visible for automatic auction settlement. Keep Pilot
visible and signed in to run sales. The browser checks every 15 seconds when
idle. Closing the page pauses these checks. An active plan still authorizes
the sponsor within the contract limits until it expires or you stop it.

For a hosted installation configure `MOON_SESSION` with a random secret of
at least 32 bytes and `MOON_SPONSOR` with the dedicated disposable signer
matching the deployed sponsor. Use sensitive production settings. Never
upload a personal wallet key. Local sessions default to a process-specific
secret and sponsorship is disabled without the matching signer. Session
cookies are HttpOnly and SameSite Strict. Used challenge nonces are cached
per process. A multi-instance deployment needs a shared nonce store for
global replay prevention. Update the [origin allowlist](src/session.rs)
when hosting on a new domain.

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

## Run a MoonDAO vote

1. Go to **Token → Governance** or [open MoonDAO](http://127.0.0.1:3000/#dao). Connect your test wallet and confirm the Moonbyte address before deploying. Anyone with the DAO address can read its proposals.
2. Hold at least 1 unlocked MBYT to publish a question. Under **New proposal**, choose 5 minutes, 1 hour or 1 day. Questions are public and permanent. The limit is 96 UTF-8 bytes.
3. Use **Copy link** to share a poll with another app user. Select **For** or **Against** and enter the amount of MBYT to lock. Review the exact allowance first, then review and submit the vote. Approval alone casts no vote. You can revoke unused approval even after voting closes.
4. Use **Refresh proposals** for the latest totals. **Previous** and **Next** navigate between questions. After the deadline, return to each poll you voted on and select **Reclaim MBYT**. Each vote and reclaim costs test ETH for gas.

[MoonDAO](contracts/MoonDAO.sol) records one public, final vote per wallet
per proposal. Its weight equals the MBYT locked. The contract returns the
tokens only after voting closes, without changing the historical totals. Use
the voting form to lock tokens. Sending MBYT directly to the contract gives
no voting rights or refund.

Proposals pass when **For** has more weight than **Against**. Ties and polls
with no votes do not pass. There is no quorum, treasury or automatic execution.
Each fresh address can mint 100 MBYT, so this unaudited testnet exercise cannot
establish one vote per person.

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
3. Use **Copy link** to open the same market in a second browser or share the hosted link with another user. For a second wallet, use the **Moonbyte** link to mint from the correct contract. Both wallets need test ETH for gas.
4. As the buyer, select **Review purchase** and approve the exact MBYT price. After confirmation, review again to buy. If you decide against buying, use **Revoke approval**. A changed allowance must be reset before approving a new price.
5. As the seller, use **Cancel listing** to retrieve an unsold NFT. If a purchase confirms first, the seller receives the full MBYT price and the buyer receives the NFT in one transaction. Check **Activity** for the result.

[OrbitalMarket.sol](contracts/OrbitalMarket.sol) checks the seller and price at purchase.
[The Rust server](src/market.rs) verifies all three contracts before preparing
an order. Activity reads order events from the open market and recent deployments
and combines matching payment and NFT transfers into one sale.

### Local test buyer

The optional Windows scripts in `scripts/` are separate from the Rust server.
The automated Mirage #6 purchase used the Base Sepolia buyer
`0xa6312bd0Af6fA16E8c074332Fa972Dc0dBe4Bc47`. This wallet is local to the
Windows user profile. It is separate from MetaMask. Keep the files under
`%LOCALAPPDATA%\BaseBasics` and the original Windows profile. Windows DPAPI
protects the key at rest. Programs running as that user can use the key.
Keep real funds out of this practice account.

With the server running, these commands inspect the completed purchase.

```sh
npm install --prefix target/buyer --ignore-scripts --no-save ethers@6.16.0
node scripts/buy-mirage.cjs
```

The optional `--buy` flag was used for the original one-time order. The script
pins the buyer, seller, network, contracts, planet, and 10 MBYT price. It keeps a
local transaction journal and checks for an existing purchase before submitting.
It does not schedule purchases or request additional faucet funds.

## View activity without signing

Open **Activity**, enter a public address and select **View**. Bookmark the resulting
`/#activity/0x...` link to reopen it in read-only mode. When connected, Activity
shows the authorized account. Disconnect to look up a different address.

Activity displays nonzero native ETH transfers, matching counter deployments and
calls with the `increment()` selector from the first page of the address's
[Blockscout transactions](https://base-sepolia.blockscout.com/). Other contracts
can use the same selector. Activity also matches the viewed account against
the first page of increment events for up to three counters, starting with
the open counter and then recent deployments. Direct calls with a matching
event appear once. Moonbyte mint and transfer history comes from the first page
of Transfer logs for up to three selected or recently deployed Moonbyte contracts.
When a Moonpool trade is indexed, Activity combines the swap and its underlying
transfers into one row. The same three-contract limit applies to pools.
Approvals are shown in the current session. Check BaseScan for older approvals.
The active tab refreshes every 30 seconds.
New submissions appear immediately and use node receipts while the page stays open.
On reload, recently submitted transfers can take a moment to appear in the index.

## Wallet error 4100

If MetaMask denies `eth_sendTransaction` before showing a confirmation, choose
**Renew wallet access** under the error, or click your connected address and
choose **Renew wallet access**. The app switches to Base Sepolia and calls
[`wallet_requestPermissions`](https://docs.metamask.com/metamask-connect/evm/reference/json-rpc-api/wallet_requestPermissions/)
for account access only. Approve the intended account and check Activity before
starting a fresh transaction. See [MetaMask issue 47773](https://github.com/MetaMask/metamask-extension/issues/47773)
for a reported cause when a network was added after connecting.

The extension denied permission for the method shown in the message. Unlock the
wallet and check site permissions for the exact URL in your address bar.
`localhost` and `127.0.0.1` are different sites. Allow the intended account
and Base Sepolia, then reconnect using the correct extension. If this happened
during a send, check the wallet and explorer before submitting again.
Disconnecting in the app leaves extension permissions unchanged.

## Explore the code

- [src/lib.rs](src/lib.rs) serves the UI, reads the latest block, balance and transaction receipt from `https://sepolia.base.org`, and checks the network before returning an unsigned transfer.
- [src/history.rs](src/history.rs) reads the address index and maps transfers to the Activity list.
- [contracts/Counter.sol](contracts/Counter.sol) defines the public count and emits an event for every increment. [src/counter.rs](src/counter.rs) prepares unsigned transactions and verifies the runtime code before reading or incrementing.
- [src/transfer.rs](src/transfer.rs) validates addresses including [EIP-55](https://eips.ethereum.org/EIPS/eip-55) mixed-case checksums. It parses decimal ETH into integer wei, with 18 digits of fractional precision.
- [web/app.js](web/app.js) calls the Rust endpoints and requests wallet approval. The displayed balance is rounded. Open the account dialog for the exact amount.
- [web/LICENSE](web/LICENSE) covers the bundled Geist font.

The public RPC receives the addresses and hashes you look up. Blockscout receives addresses opened in Activity. Network access is required and public RPC rate limits may apply.

## Rebuild the contracts (optional)

The app embeds [Counter.json](contracts/Counter.json), [Moonbyte.json](contracts/Moonbyte.json)
[Orbitals.json](contracts/Orbitals.json), [Moonpool.json](contracts/Moonpool.json),
[MoonDAO.json](contracts/MoonDAO.json)
[OrbitalMarket.json](contracts/OrbitalMarket.json) and [MoonSuite.json](contracts/MoonSuite.json).
After editing the Solidity source, regenerate the artifacts and restart the
Rust server. The compiler is pinned to Solidity 0.8.30.

```sh
npm install --prefix target/compiler --ignore-scripts --no-save solc@0.8.30 @openzeppelin/contracts@5.6.1
node contracts/compile.cjs
# When changing Orbitals, first start the local Anvil node described below.
node contracts/previews.cjs
cargo run
```

## Verify

```sh
cargo fmt --check
cargo test --locked
cargo clippy --all-targets --locked -- -D warnings
```

For an optional browser test, start the app, then run the following in another terminal with Playwright CLI and Chrome installed.

```sh
playwright-cli -s=basebasics open about:blank --browser=chrome
playwright-cli -s=basebasics run-code --filename=tests/wallet.js
playwright-cli -s=basebasics close
```

The browser test simulates a wallet, balances and receipts. It exercises the Rust transfer endpoint against the live testnet chain ID. An intentional invalid amount produces a 400 response. No transaction is broadcast by that test.

Repeat in a fresh session with `tests/events.js` to check event ordering,
filtering, duplicate removal and read-only counter links using sample data.

To test mined transactions, start a disposable [Anvil](https://getfoundry.sh/anvil/) instance and the ignored Rust test server in separate terminals.

```sh
anvil --host 127.0.0.1 --port 18545 --chain-id 84532 --allow-origin http://127.0.0.1:13000 --silent
cargo test --locked anvil_server -- --ignored --nocapture
```

Repeat the Playwright commands in a fresh browser session with `tests/local-chain.js`.
The test uses port 13000 with a disposable provider and an empty activity index.
Rust sends all RPC reads to Anvil. The test verifies a mined transfer, counter deployment,
increment, storage, receipt status, Moonbyte deployment, one-time minting, exact
token transfers and balances after a reload. It also deploys Orbitals, mints
Ember, checks artwork and ownership, and tests rejection of a duplicate mint.
It deploys Moonpool, checks exact approvals and revocation, funds the pool,
swaps both ways and withdraws. It checks stale quotes, expiry, provider
permissions and the reserve product after each swap.
The UI retains Base Sepolia labels for this test.
Use a fresh browser session with `tests/market.js` on the same local test server
to check two wallets, escrow, cancellation, stale prices, allowance resets,
payment, NFT ownership and both sides of a sale in Activity.
Run `tests/dao.js` in a separate fresh browser session against the local test
server to exercise two voters, closed polls, token recovery, duplicate vote
rejection and proposal navigation. This test advances the local Anvil clock.
Stop both test processes when finished.
Never fund these disposable accounts on public networks.

For the dashboard tests start a fresh local Anvil chain on the same port
and chain ID. Run the first two commands before starting the Rust test
server so it reads the generated local deployment. Use another terminal
for the browser commands.

```sh
npm install --prefix target/buyer --ignore-scripts --no-save ethers@6.16.0
node tests/suite.cjs
cargo test --locked --lib anvil_server -- --ignored --nocapture
playwright-cli -s=studio open about:blank --browser=chrome
playwright-cli -s=studio resize 390 900
playwright-cli -s=studio run-code --filename=tests/studio.js
```

The dashboard loads the bundled [ethers 6.16.0 browser module](web/ethers.min.js)
under its [MIT license](web/ethers-LICENSE).
