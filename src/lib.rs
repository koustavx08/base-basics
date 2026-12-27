mod counter;
mod dao;
mod history;
mod market;
mod moonbyte;
mod orbitals;
mod pool;
mod privy;
mod session;
mod studio;
mod transfer;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{StatusCode, header::CONTENT_TYPE},
    routing::{get, post},
};
use reqwest::Client;
use serde_json::{Value, json};
use std::time::Duration;
use transfer::{CHAIN, Transfer, address, format_eth, hex_data};

#[cfg(not(test))]
const RPC: &str = "https://sepolia.base.org";
#[cfg(test)]
const RPC: &str = "http://127.0.0.1:18545";
type Error = (StatusCode, &'static str);
const OFFLINE: Error = (
    StatusCode::BAD_GATEWAY,
    "Base Sepolia is unavailable. Try again in a moment.",
);

async fn read(client: &Client, method: &str, params: Value) -> Result<Value, Error> {
    let body = client
        .post(RPC)
        .json(&json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}))
        .send()
        .await
        .map_err(|_| OFFLINE)?
        .error_for_status()
        .map_err(|_| OFFLINE)?
        .json::<Value>()
        .await
        .map_err(|_| OFFLINE)?;
    body.get("result").cloned().ok_or(OFFLINE)
}

fn quantity(value: &Value) -> Result<u128, Error> {
    let hex = value
        .as_str()
        .and_then(|s| s.strip_prefix("0x"))
        .ok_or(OFFLINE)?;
    u128::from_str_radix(hex, 16).map_err(|_| OFFLINE)
}

async fn block(State(client): State<Client>) -> Result<Json<Value>, Error> {
    let height = read(&client, "eth_blockNumber", json!([])).await?;
    Ok(Json(json!({ "number": quantity(&height)? })))
}

async fn balance(
    State(client): State<Client>,
    Path(account): Path<String>,
) -> Result<Json<Value>, Error> {
    if !address(&account) {
        return Err((StatusCode::BAD_REQUEST, "Invalid wallet address."));
    }
    let result = read(&client, "eth_getBalance", json!([account, "latest"])).await?;
    Ok(Json(json!({ "eth": format_eth(quantity(&result)?) })))
}

async fn receipt(
    State(client): State<Client>,
    Path(hash): Path<String>,
) -> Result<Json<Value>, Error> {
    if !hex_data(&hash, 32) {
        return Err((StatusCode::BAD_REQUEST, "Invalid transaction hash."));
    }
    let result = read(&client, "eth_getTransactionReceipt", json!([hash])).await?;
    let status = match result["status"].as_str() {
        Some("0x1") => "Confirmed",
        Some("0x0") => "Failed",
        None if result.is_null() => "Pending",
        _ => return Err(OFFLINE),
    };
    Ok(Json(
        json!({ "status": status, "contract": result["contractAddress"], "trade":history::receipt_trade(&result),
            "participation": history::receipt_participation(&result) }),
    ))
}

async fn prepare(
    State(client): State<Client>,
    Json(input): Json<Transfer>,
) -> Result<Json<Value>, Error> {
    let transaction = input
        .unsigned()
        .map_err(|msg| (StatusCode::BAD_REQUEST, msg))?;
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    Ok(Json(transaction))
}

pub fn router() -> Router {
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .expect("HTTP client");
    Router::new()
        .route("/", get(privy::index))
        .route("/privy.js", get(privy::sdk))
        .route(
            "/embedded.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/embedded.js"),
                )
            }),
        )
        .route(
            "/app.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/app.js"),
                )
            }),
        )
        .route(
            "/style.css",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/css")],
                    include_str!("../web/style.css"),
                )
            }),
        )
        .route(
            "/orbit.svg",
            get(async || {
                (
                    [(CONTENT_TYPE, "image/svg+xml")],
                    include_str!("../web/orbit.svg"),
                )
            }),
        )
        .route(
            "/sky.svg",
            get(async || {
                (
                    [(CONTENT_TYPE, "image/svg+xml")],
                    include_str!("../web/sky.svg"),
                )
            }),
        )
        .route(
            "/geist.woff2",
            get(async || {
                (
                    [(CONTENT_TYPE, "font/woff2")],
                    include_bytes!("../web/geist-latin-wght-normal.woff2").as_slice(),
                )
            }),
        )
        .route("/api/block", get(block))
        .route("/api/session", post(session::session))
        .route("/api/suite", get(studio::config))
        .route("/api/suite/events", get(studio::events))
        .route(
            "/api/suite/{owner}/{grant}/{drop}/{race}",
            get(studio::snapshot),
        )
        .route("/api/forecast/{owner}", get(studio::forecast))
        .route("/api/relay", post(studio::relay))
        .route(
            "/studio.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/studio.js"),
                )
            }),
        )
        .route(
            "/studio.css",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/css")],
                    include_str!("../web/studio.css"),
                )
            }),
        )
        .route(
            "/ethers.min.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/ethers.min.js"),
                )
            }),
        )
        .route(
            "/ethers-LICENSE",
            get(async || include_str!("../web/ethers-LICENSE")),
        )
        .route(
            "/MoonSuite.sol",
            get(async || include_str!("../contracts/MoonSuite.sol")),
        )
        .route("/api/balance/{account}", get(balance))
        .route("/api/history/{account}", get(history::recent))
        .route("/api/dao", post(dao::prepare))
        .route(
            "/dao.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/dao.js"),
                )
            }),
        )
        .route("/api/dao/{dao}/state/{account}/{id}", get(dao::snapshot))
        .route("/api/dao/{dao}/events", get(history::dao_events))
        .route(
            "/MoonDAO.sol",
            get(async || include_str!("../contracts/MoonDAO.sol")),
        )
        .route("/api/market", post(market::prepare))
        .route(
            "/api/market/{market}/state/{account}",
            get(market::snapshot),
        )
        .route("/api/market/{market}/events", get(history::market_events))
        .route(
            "/OrbitalMarket.sol",
            get(async || include_str!("../contracts/OrbitalMarket.sol")),
        )
        .route(
            "/market.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/market.js"),
                )
            }),
        )
        .route("/api/pool", post(pool::prepare))
        .route("/api/pool/{pool}/state/{owner}", get(pool::snapshot))
        .route("/api/pool/{pool}/events", get(history::pool_events))
        .route(
            "/Moonpool.sol",
            get(async || include_str!("../contracts/Moonpool.sol")),
        )
        .route(
            "/pool.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/pool.js"),
                )
            }),
        )
        .route("/api/orbitals", post(orbitals::prepare))
        .route("/api/orbitals/{contract}", get(orbitals::collection))
        .route(
            "/api/orbitals/{contract}/events",
            get(history::orbital_events),
        )
        .route("/api/orbitals/{contract}/{id}", get(orbitals::metadata))
        .route(
            "/api/previews",
            get(async || {
                (
                    [(CONTENT_TYPE, "application/json")],
                    include_str!("../contracts/previews.json"),
                )
            }),
        )
        .route(
            "/Orbitals.sol",
            get(async || include_str!("../contracts/Orbitals.sol")),
        )
        .route(
            "/orbitals.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/orbitals.js"),
                )
            }),
        )
        .route("/api/moonbyte", post(moonbyte::prepare))
        .route(
            "/api/moonbyte/{contract}/events",
            get(history::token_events),
        )
        .route(
            "/api/moonbyte/{contract}/balance/{owner}",
            get(moonbyte::balance),
        )
        .route(
            "/Moonbyte.sol",
            get(async || include_str!("../contracts/Moonbyte.sol")),
        )
        .route(
            "/moonbyte.js",
            get(async || {
                (
                    [(CONTENT_TYPE, "text/javascript")],
                    include_str!("../web/moonbyte.js"),
                )
            }),
        )
        .route("/api/counter", post(counter::prepare))
        .route("/api/counter/{contract}", get(counter::count))
        .route("/api/counter/{contract}/events", get(history::events))
        .route(
            "/Counter.sol",
            get(async || include_str!("../contracts/Counter.sol")),
        )
        .route("/api/receipt/{hash}", get(receipt))
        .route("/api/prepare", post(prepare))
        .with_state(client)
}

pub async fn serve(port: u16) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("Base Basics running at http://{}", listener.local_addr()?);
    axum::serve(listener, router()).await
}

#[cfg(test)]
#[tokio::test]
#[ignore = "Manual Playwright server for tests/local-chain.js with Anvil"]
async fn anvil_server() {
    serve(13000).await.unwrap();
}
