use crate::{CHAIN, Client, Error, OFFLINE, StatusCode, address, hex_data, quantity, read};
use axum::{
    Json,
    extract::{Path, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::LazyLock;

#[derive(Deserialize)]
pub struct Artifact {
    pub creation: String,
    runtime: String,
    count: String,
    pub increment: String,
}

pub static CODE: LazyLock<Artifact> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../contracts/Counter.json")).expect("compiled Counter")
});

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    from: String,
    // A deployment has no destination. Only an existing counter can be called.
    contract: Option<String>,
}

pub(crate) async fn verify(client: &Client, contract: &str) -> Result<(), Error> {
    if !address(contract) {
        return Err((
            StatusCode::BAD_REQUEST,
            "Check the contract address and capitalization.",
        ));
    }
    let code = read(client, "eth_getCode", json!([contract, "latest"])).await?;
    if code != CODE.runtime {
        return Err((
            StatusCode::BAD_REQUEST,
            "No matching Base Basics counter at this address on Base Sepolia.",
        ));
    }
    Ok(())
}

pub async fn count(
    State(client): State<Client>,
    Path(contract): Path<String>,
) -> Result<Json<Value>, Error> {
    verify(&client, &contract).await?;
    let word = read(
        &client,
        "eth_call",
        json!([{"to":contract, "data":CODE.count},"latest"]),
    )
    .await?;
    if !word.as_str().is_some_and(|s| hex_data(s, 32)) {
        return Err(OFFLINE);
    }
    Ok(Json(json!({"count": quantity(&word)?.to_string()})))
}

fn unsigned(request: &Request) -> Value {
    let mut tx = json!({"from":request.from, "chainId":CHAIN, "value":"0x0"});
    if let Some(contract) = &request.contract {
        tx["to"] = json!(contract);
        tx["data"] = json!(CODE.increment);
    } else {
        tx["data"] = json!(CODE.creation);
    }
    tx
}

pub async fn prepare(
    State(client): State<Client>,
    Json(request): Json<Request>,
) -> Result<Json<Value>, Error> {
    if !address(&request.from) {
        return Err((StatusCode::BAD_REQUEST, "Invalid wallet address."));
    }
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    if let Some(contract) = &request.contract {
        verify(&client, contract).await?;
    }
    Ok(Json(unsigned(&request)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha3::{Digest, Keccak256};

    #[test]
    fn creation_has_no_destination_or_value() {
        let tx = unsigned(&Request {
            from: format!("0x{:040}", 1),
            contract: None,
        });
        assert!(tx.get("to").is_none());
        assert_eq!(tx["chainId"], "0x14a34");
        assert_eq!(tx["value"], "0x0");
        assert_eq!(tx["data"], CODE.creation);
        assert!(CODE.creation.ends_with(&CODE.runtime[2..]));
    }

    #[test]
    fn only_increment_can_be_prepared() {
        for (method, selector) in [("count()", &CODE.count), ("increment()", &CODE.increment)] {
            let digest = Keccak256::digest(method.as_bytes());
            assert_eq!(&format!("0x{digest:x}")[..10], selector);
        }
        let contract = format!("0x{:040}", 2);
        let tx = unsigned(&Request {
            from: format!("0x{:040}", 1),
            contract: Some(contract.clone()),
        });
        assert_eq!(tx["to"], contract);
        assert_eq!(tx["data"], CODE.increment);
        assert_eq!(tx["value"], "0x0");
        assert!(serde_json::from_value::<Request>(json!({"from":contract,"data":"0xff"})).is_err());
    }
}
