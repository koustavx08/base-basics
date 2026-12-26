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
