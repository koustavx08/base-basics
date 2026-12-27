use crate::{Client, Error, StatusCode, address, counter::CODE, format_eth, hex_data};
use axum::{
    Json,
    extract::{Path, State},
};
use serde_json::{Value, json};
use sha3::{Digest, Keccak256};
use std::sync::LazyLock;

const INDEX: &str = "https://base-sepolia.blockscout.com/api/v2/addresses";
static PARTICIPATION: LazyLock<String> = LazyLock::new(|| {
    format!(
        "0x{:x}",
        Keccak256::digest(b"Participation(address,uint256,uint8,uint256)")
    )
});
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

fn participation(log: &Value, dao: &str) -> Option<Value> {
    let data = log["data"].as_str()?;
    let account = log["topics"][1].as_str()?;
    if log["topics"][0] != *PARTICIPATION
        || !hex_data(data, 96)
        || !hex_data(account, 32)
        || !hex_data(dao, 20)
    {
        return None;
    }
    let caller = account.strip_prefix("0x000000000000000000000000")?;
    let id = u64::from_str_radix(&data[2..66], 16).ok()?;
    let kind = match u8::from_str_radix(&data[66..130], 16).ok()? {
        0 => "daoPropose",
        1 => "daoFor",
        2 => "daoAgainst",
        3 => "daoReclaim",
        _ => return None,
    };
    let amount = u128::from_str_radix(&data[130..], 16).ok()?;
    Some(
        json!({"id":id,"kind":kind,"from":format!("0x{caller}"),"to":dao,"weight":format_eth(amount),"status":"Confirmed"}),
    )
}

pub fn receipt_participation(receipt: &Value) -> Option<Value> {
    receipt["logs"]
        .as_array()?
        .iter()
        .find_map(|log| participation(log, log["address"].as_str()?))
}

fn ballot(log: &Value, dao: &str) -> Option<Value> {
    let hash = log["transaction_hash"].as_str()?;
    if !hex_data(hash, 32) || !log["address"]["hash"].as_str()?.eq_ignore_ascii_case(dao) {
        return None;
    }
    let mut row = participation(log, dao)?;
    row["hash"] = json!(hash);
    row["time"] = json!(log["block_timestamp"].as_str()?);
    Some(row)
}

pub async fn dao_events(
    State(client): State<Client>,
    Path(dao): Path<String>,
) -> Result<Json<Vec<Value>>, Error> {
    crate::dao::verify(&client, &dao).await?;
    logs(&client, &dao, &PARTICIPATION, ballot).await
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

pub(crate) async fn logs(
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
            .strip_prefix(&crate::dao::CODE.creation)
            .is_some_and(|args| args.len() == 64)
    {
        ("daoDeploy", item["created_contract"]["hash"].as_str()?)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_vote_from_receipt_and_index() {
        let dao = format!("0x{:040x}", 12);
        let mut log = json!({"address":dao,
            "topics":["0x4a4bb650e2d1d75d03da137643f1f159343f45ae1650f3eb599f6a74cca84dce",
                format!("0x{:064x}",3)],
            "data":format!("0x{:064x}{:064x}{:064x}",1,1,0xad78ebc5ac620000_u64)});
        let vote = receipt_participation(&json!({"logs":[log]})).unwrap();
        assert_eq!(vote["kind"], "daoFor");
        assert_eq!(vote["weight"], "12.5");
        log["address"] = json!({"hash":dao});
        log["transaction_hash"] = json!(format!("0x{:064x}", 44));
        log["block_timestamp"] = json!("2026-12-26T00:00:00Z");
        assert_eq!(ballot(&log, &dao).unwrap()["id"], 1);
        log["data"] = json!("0x");
        assert!(ballot(&log, &dao).is_none());
    }

    #[test]
    fn market_order_links_buyer_and_seller() {
        let market = format!("0x{:040x}", 78);
        let mut log = json!({"address":{"hash":market},"transaction_hash":format!("0x{:064x}",44),
            "block_timestamp":"2026-12-26T00:00:00Z",
            "topics":["0xa17c02453b781e35385ddbcee6c9bacb5db1bfe9e7653f335c52653ec1c5dded",
                format!("0x{:064x}",1),format!("0x{:064x}",2)],
            "data":format!("0x{:064x}{:064x}{:064x}",2,6,0x62e115c008a88000_u64)});
        let sale = order(&log, &market).unwrap();
        assert_eq!(sale["from"], format!("0x{:040x}", 2));
        assert_eq!(sale["to"], format!("0x{:040x}", 1));
        assert_eq!(sale["price"], "7.125");
        assert_eq!(sale["id"], 6);
        log["data"] = json!(format!("0x{:064x}{:064x}{:064x}", 2, 7, 1));
        assert!(order(&log, &market).is_none());
    }

    #[test]
    fn trade_amounts_match_the_receipt_and_index() {
        let pool = format!("0x{:040x}", 22);
        let mut log = json!({"address":pool, "topics":[TRADE.as_str(),format!("0x{:064x}",3)],
            "data":format!("0x{:064x}{:064x}{:064x}", 2, 1, 10u128.pow(18))});
        let event = receipt_trade(&json!({"logs":[log]})).unwrap();
        assert_eq!(event["eth"], "0.000000000000000001");
        assert_eq!(event["tokens"], "1");
        assert_eq!(event["kind"], "sell");
        log["address"] = json!({"hash":pool});
        log["block_timestamp"] = json!("2026-12-26T00:00:00Z");
        log["transaction_hash"] = json!(format!("0x{:064x}", 44));
        assert_eq!(trade(&log, &pool).unwrap()["eth"], event["eth"]);
        assert!(trade(&log, &format!("0x{:040x}", 23)).is_none());
        log["data"] = json!("0x");
        assert!(trade(&log, &pool).is_none());
    }

    #[test]
    fn separates_mints_from_transfers() {
        let token = format!("0x{:040x}", 55);
        let mut log = json!({"address":{"hash":token}, "transaction_hash":format!("0x{:064x}",44),
            "block_timestamp":"2026-12-26T00:00:00Z","data":format!("0x{:064x}",100_000_000_000_000_000_000u128),
            "topics":[TRANSFER.as_str(),format!("0x{:064x}",0),format!("0x{:064x}",3)]});
        let mint = token_transfer(&log, &token).unwrap();
        assert_eq!(mint["amount"], "100");
        assert_eq!(mint["kind"], "mint");
        log["topics"][1] = json!(format!("0x{:064x}", 7));
        let tx = token_transfer(&log, &token).unwrap();
        assert_eq!(tx["kind"], "tokenTransfer");
        assert_ne!(tx["from"], tx["to"]);
        log["data"] = json!("0x");
        log["topics"]
            .as_array_mut()
            .unwrap()
            .push(json!(format!("0x{:064x}", 6)));
        assert_eq!(orbital_transfer(&log, &token).unwrap()["amount"], "6");
        assert!(token_transfer(&log, &token).is_none());
    }

    #[test]
    fn decodes_caller_and_count_only_from_the_expected_event() {
        let contract = format!("0x{}", "a".repeat(40));
        let mut log = json!({
            "address":{"hash":contract}, "transaction_hash":format!("0x{}", "f".repeat(64)),
            "topics":[INCREMENTED.as_str(),format!("0x{:064x}", 0x123)],
            "data":format!("0x{:064x}", 42), "block_number":99,
            "block_timestamp":"2026-12-26T00:00:00Z"
        });
        let event = increment(&log, &contract).unwrap();
        assert_eq!(event["from"], format!("0x{:040x}", 0x123));
        assert_eq!(event["count"], "42");
        assert!(increment(&log, &format!("0x{}", "b".repeat(40))).is_none());
        log["topics"][0] = json!("0xdead");
        assert!(increment(&log, &contract).is_none());
        log["topics"][0] = json!(INCREMENTED.as_str());
        log["topics"][1] = json!("0x123");
        assert!(increment(&log, &contract).is_none());
    }

    #[test]
    fn includes_deployment_and_increment_with_zero_value() {
        let owner = format!("0x{}", "a".repeat(40));
        let contract = format!("0x{}", "b".repeat(40));
        let mut tx = json!({"from":{"hash":owner}, "created_contract":{"hash":contract},
          "raw_input": CODE.creation, "hash":format!("0x{}", "f".repeat(64)), "value":"0","status":"ok"});
        assert_eq!(transfer(&tx, &owner).unwrap()["kind"], "deploy");
        tx["to"] = json!({"hash":contract});
        tx["raw_input"] = json!(CODE.increment);
        assert_eq!(transfer(&tx, &owner).unwrap()["kind"], "increment");
    }

    #[test]
    fn selects_native_transfers_in_both_directions() {
        let from = format!("0x{}", "a".repeat(40));
        let to = format!("0x{}", "B".repeat(40));
        let mut tx = json!({
            "from":{"hash":from}, "to":{"hash":to}, "hash":format!("0x{}", "f".repeat(64)),
            "status":"ok", "value":"500000000000000"
        });
        let received = transfer(&tx, &to.to_ascii_lowercase()).unwrap();
        assert_eq!(received["amount"], "0.0005");
        assert_eq!(received["status"], "Confirmed");
        assert!(transfer(&tx, &format!("0x{}", "c".repeat(40))).is_none());
        tx["status"] = json!("error");
        assert_eq!(transfer(&tx, &from).unwrap()["status"], "Failed");
        tx["value"] = json!("0");
        assert!(transfer(&tx, &to).is_none());
        tx["value"] = json!("1");
        tx["to"] = Value::Null;
        assert!(transfer(&tx, &from).is_none());
    }
}
