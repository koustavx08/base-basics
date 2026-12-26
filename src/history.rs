use crate::{Client, Error, StatusCode, address, counter::CODE, format_eth, hex_data};
use axum::{
    Json,
    extract::{Path, State},
};
use serde_json::{Value, json};
use sha3::{Digest, Keccak256};
use std::sync::LazyLock;

const INDEX: &str = "https://base-sepolia.blockscout.com/api/v2/addresses";
static ORDER: LazyLock<String> = LazyLock::new(|| {
    format!(
        "0x{:x}",
        Keccak256::digest(b"Order(address,address,uint8,uint256,uint128)")
    )
});
static TRADE: LazyLock<String> = LazyLock::new(|| {
    format!(
        "0x{:x}",
        Keccak256::digest(b"Trade(address,uint8,uint256,uint256)")
    )
});
static INCREMENTED: LazyLock<String> =
    LazyLock::new(|| format!("0x{:x}", Keccak256::digest(b"Incremented(address,uint256)")));
static TRANSFER: LazyLock<String> = LazyLock::new(|| {
    format!(
        "0x{:x}",
        Keccak256::digest(b"Transfer(address,address,uint256)")
    )
});
const UNAVAILABLE: Error = (
    StatusCode::BAD_GATEWAY,
    "History is unavailable. Retry or check BaseScan.",
);

// A relayer may send the outer transaction. The contract logs msg.sender
// in the indexed address topic, with the new count in the data word.
fn increment(log: &Value, contract: &str) -> Option<Value> {
    let emitter = log["address"]["hash"].as_str()?;
    let hash = log["transaction_hash"].as_str()?;
    let caller = log["topics"][1].as_str()?;
    let word = log["data"].as_str()?;
    if !emitter.eq_ignore_ascii_case(contract)
        || log["topics"][0] != *INCREMENTED
        || !hex_data(hash, 32)
        || !hex_data(caller, 32)
        || !caller.starts_with("0x000000000000000000000000")
        || !hex_data(word, 32)
    {
        return None;
    }
    let count = crate::quantity(&log["data"]).ok()?;
    let from = format!("0x{}", &caller[26..]);
    Some(json!({
        "hash": hash, "from": from, "to": emitter,
        "kind": "increment", "status": "Confirmed",
        "count": count.to_string(), "time": log["block_timestamp"].as_str()?,
        "block": log["block_number"].as_u64()?,
    }))
}

pub async fn events(
    State(client): State<Client>,
    Path(contract): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    crate::counter::verify(&client, &contract).await?;
    logs(&client, &contract, &INCREMENTED, increment).await
}

fn token_transfer(log: &Value, contract: &str) -> Option<Value> {
    asset_event(log, contract, false)
}

fn orbital_transfer(log: &Value, contract: &str) -> Option<Value> {
    asset_event(log, contract, true)
}

fn asset_event(log: &Value, contract: &str, nft: bool) -> Option<Value> {
    let hash = log["transaction_hash"].as_str()?;
    // ERC-721 indexes the token ID. ERC-20 puts the amount in the data field.
    let value = if nft { &log["topics"][3] } else { &log["data"] };
    if !log["address"]["hash"]
        .as_str()?
        .eq_ignore_ascii_case(contract)
        || log["topics"][0] != *TRANSFER
        || !hex_data(hash, 32)
        || !hex_data(value.as_str()?, 32)
    {
        return None;
    }
    let account = |index: usize| {
        let word = log["topics"][index].as_str()?;
        let raw = word.strip_prefix("0x000000000000000000000000")?;
        hex_data(word, 32).then(|| format!("0x{raw}"))
    };
    let from = account(1)?;
    let to = account(2)?;
    let mint = from == "0x0000000000000000000000000000000000000000";
    let amount = crate::quantity(value).ok()?;
    if nft && !(1..=6).contains(&amount) {
        return None;
    }
    Some(json!({
        "hash":hash, "from":if mint { &to } else { &from }, "to":to, "token":contract,
        "kind":if mint {"mint"} else {"tokenTransfer"}, "status":"Confirmed",
        "amount":if nft {amount.to_string()} else {format_eth(amount)},
        "nft":nft,
        "time":log["block_timestamp"].as_str()?
    }))
}

pub async fn orbital_events(
    State(client): State<Client>,
    Path(contract): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    crate::orbitals::verify(&client, &contract).await?;
    logs(&client, &contract, &TRANSFER, orbital_transfer).await
}

pub async fn token_events(
    State(client): State<Client>,
    Path(contract): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    crate::moonbyte::verify(&client, &contract).await?;
    logs(&client, &contract, &TRANSFER, token_transfer).await
}

fn order(log: &Value, market: &str) -> Option<Value> {
    let hash = log["transaction_hash"].as_str()?;
    let data = log["data"].as_str()?;
    if !log["address"]["hash"]
        .as_str()?
        .eq_ignore_ascii_case(market)
        || log["topics"][0] != *ORDER
        || !hex_data(hash, 32)
        || !hex_data(data, 96)
    {
        return None;
    }
    let account = |index: usize| {
        let word = log["topics"][index].as_str()?;
        let raw = word.strip_prefix("0x000000000000000000000000")?;
        hex_data(word, 32).then(|| format!("0x{raw}"))
    };
    let word = |i: usize| u128::from_str_radix(&data[2 + i * 64..66 + i * 64], 16).ok();
    let seller = account(1)?;
    let buyer = account(2)?;
    let id = word(1)?;
    if !(1..=6).contains(&id) {
        return None;
    }
    let (kind, from, to) = match word(0)? {
        0 => ("marketList", seller.as_str(), market),
        1 => ("marketCancel", seller.as_str(), market),
        2 => ("marketBuy", buyer.as_str(), seller.as_str()),
        _ => return None,
    };
    Some(
        json!({"hash":hash,"kind":kind,"from":from,"to":to,"id":id,"price":format_eth(word(2)?),
        "time":log["block_timestamp"].as_str()?,"status":"Confirmed"}),
    )
}

pub async fn market_events(
    State(client): State<Client>,
    Path(market): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    crate::market::verify(&client, &market).await?;
    logs(&client, &market, &ORDER, order).await
}

fn trade(log: &Value, pool: &str) -> Option<Value> {
    let hash = log["transaction_hash"].as_str()?;
    if !log["address"]["hash"].as_str()?.eq_ignore_ascii_case(pool) || !hex_data(hash, 32) {
        return None;
    }
    let mut entry = trade_data(log, pool)?;
    entry["hash"] = json!(hash);
    entry["time"] = json!(log["block_timestamp"].as_str()?);
    Some(entry)
}

pub fn receipt_trade(receipt: &Value) -> Option<Value> {
    receipt["logs"]
        .as_array()?
        .iter()
        .find_map(|log| trade_data(log, log["address"].as_str()?))
}

fn trade_data(log: &Value, pool: &str) -> Option<Value> {
    let caller = log["topics"][1].as_str()?;
    let data = log["data"].as_str()?;
    if !hex_data(pool, 20)
        || log["topics"][0] != *TRADE
        || !hex_data(caller, 32)
        || !hex_data(data, 96)
    {
        return None;
    }
    let word = |i: usize| u128::from_str_radix(&data[2 + i * 64..66 + i * 64], 16).ok();
    let kind = match word(0)? {
        0 => "fund",
        1 => "buy",
        2 => "sell",
        3 => "withdraw",
        _ => return None,
    };
    Some(
        json!({"from":format!("0x{}",&caller[26..]),"to":pool,"kind":kind,
        "eth":format_eth(word(1)?),"tokens":format_eth(word(2)?),"status":"Confirmed"}),
    )
}

pub async fn pool_events(
    State(client): State<Client>,
    Path(pool): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    crate::pool::verify(&client, &pool).await?;
    logs(&client, &pool, &TRADE, trade).await
}

async fn logs(
    client: &Client,
    contract: &str,
    topic: &str,
    decode: fn(&Value, &str) -> Option<Value>,
) -> Result<Json<Vec<Value>>, Error> {
    let result = client
        .get(format!("{INDEX}/{contract}/logs"))
        .query(&[("topic", topic)])
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?
        .error_for_status()
        .map_err(|_| UNAVAILABLE)?
        .json::<Value>()
        .await
        .map_err(|_| UNAVAILABLE)?;
    let logs = result["items"].as_array().ok_or(UNAVAILABLE)?;
    Ok(Json(
        logs.iter()
            .filter_map(|log| decode(log, contract))
            .collect(),
    ))
}

// The node can look up a transaction by hash, but discovering incoming
// transfers for an address requires an index. Only expose the fields we use.
fn transfer(item: &Value, owner: &str) -> Option<Value> {
    let hash = item["hash"].as_str()?;
    let from = item["from"]["hash"].as_str()?;
    let wei = item["value"].as_str()?.parse::<u128>().ok()?;
    let input = item["raw_input"].as_str().unwrap_or("");
    let (kind, to) = if wei > 0 {
        ("transfer", item["to"]["hash"].as_str()?)
    } else if item["to"].is_null()
        && input
            .strip_prefix(&crate::market::CODE.creation)
            .is_some_and(|args| args.len() == 128)
    {
        ("marketDeploy", item["created_contract"]["hash"].as_str()?)
    } else if item["to"].is_null()
        && input
            .strip_prefix(&crate::pool::CODE.creation)
            .is_some_and(|tail| tail.len() == 64)
    {
        ("poolDeploy", item["created_contract"]["hash"].as_str()?)
    } else if input == CODE.creation && item["to"].is_null() {
        ("deploy", item["created_contract"]["hash"].as_str()?)
    } else if input == crate::moonbyte::CODE.creation && item["to"].is_null() {
        ("tokenDeploy", item["created_contract"]["hash"].as_str()?)
    } else if input == crate::orbitals::CODE.creation && item["to"].is_null() {
        ("nftDeploy", item["created_contract"]["hash"].as_str()?)
    } else if input == CODE.increment {
        ("increment", item["to"]["hash"].as_str()?)
    } else {
        return None;
    };
    if !hex_data(hash, 32)
        || !hex_data(from, 20)
        || !hex_data(to, 20)
        || !(owner.eq_ignore_ascii_case(from) || owner.eq_ignore_ascii_case(to))
    {
        return None;
    }
    let status = match item["status"].as_str() {
        Some("ok") => "Confirmed",
        Some("error") => "Failed",
        _ => "Pending",
    };
    Some(json!({
        "hash":hash, "from":from, "to":to, "amount":format_eth(wei),
        "kind":kind, "status":status, "time":item["timestamp"].as_str()
    }))
}

pub async fn recent(
    State(client): State<Client>,
    Path(owner): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    if !address(&owner) {
        return Err((
            StatusCode::BAD_REQUEST,
            "Check the address length and capitalization.",
        ));
    }
    let result = client
        .get(format!("{INDEX}/{owner}/transactions"))
        .send()
        .await
        .map_err(|_| UNAVAILABLE)?
        .error_for_status()
        .map_err(|_| UNAVAILABLE)?
        .json::<Value>()
        .await
        .map_err(|_| UNAVAILABLE)?;
    let items = result["items"].as_array().ok_or(UNAVAILABLE)?;
    Ok(Json(
        items
            .iter()
            .filter_map(|item| transfer(item, &owner))
            .collect(),
    ))
}
