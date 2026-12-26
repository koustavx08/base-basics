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
