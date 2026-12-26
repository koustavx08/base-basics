# Base Basics

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Rust with Axum and a browser script to talk to the wallet. Start with `cargo run`.

## Product Purpose

Learn to connect a wallet, send test ETH, deploy a Solidity counter and read or
increment it through the Rust app. Deploy an ERC-20 token, mint and transfer
Moonbyte (MBYT), and review transactions in Activity. Deploy an Orbitals
ERC-721 collection, mint a planet and inspect its artwork and metadata.
Deploy a Moonpool exchange, fund it with test ETH and MBYT, swap in either
direction and withdraw the remaining reserves.
Trade Orbitals for MBYT through a fixed-price marketplace and inspect the
buyer and seller records in Activity.
Use MoonDAO to propose questions, lock Moonbyte voting weight and reclaim
tokens after each advisory poll closes.

## Operating Context

The starter assumes a local development environment and a browser wallet.
It uses Base Sepolia for test ETH. The wallet keeps custody of the keys and
asks for approval before signing.
