use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::get,
};
use reqwest::Client;
use serde_json::{Value, json};
use std::time::Duration;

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

#[tokio::main]
async fn main() -> std::io::Result<()> {
    serve(3000).await
}

async fn serve(port: u16) -> std::io::Result<()> {
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .expect("HTTP client");
    let app = Router::new()
        .route("/api/block", get(block))
        .with_state(client);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("Base Basics running at http://{}", listener.local_addr()?);
    axum::serve(listener, app).await
}

#[cfg(test)]
#[tokio::test]
#[ignore = "Manual Playwright server for tests/local-chain.js with Anvil"]
async fn anvil_server() {
    serve(13000).await.unwrap();
}
