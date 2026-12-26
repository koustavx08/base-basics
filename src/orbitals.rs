use crate::{CHAIN, Client, Error, OFFLINE, StatusCode, address, hex_data, read};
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
    owners: String,
    mint: String,
    #[serde(rename = "safeTransferWithData")]
    pub safe_transfer_with_data: String,
    #[serde(rename = "tokenURI")]
    token_uri: String,
}

pub static CODE: LazyLock<Artifact> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../contracts/Orbitals.json")).expect("compiled Orbitals")
});

const SIZE: usize = 6;
const BAD_ID: Error = (StatusCode::BAD_REQUEST, "Choose a planet from 1 to 6.");

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Deploy {
        from: String,
    },
    Mint {
        from: String,
        contract: String,
        id: usize,
    },
}

pub async fn verify(client: &Client, contract: &str) -> Result<(), Error> {
    if !address(contract)
        || read(client, "eth_getCode", json!([contract, "latest"])).await? != CODE.runtime
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "No matching Orbitals collection at that address on Base Sepolia.",
        ));
    }
    Ok(())
}

async fn call(client: &Client, contract: &str, data: &str) -> Result<String, Error> {
    let result = read(
        client,
        "eth_call",
        json!([{"to":contract,"data":data},"latest"]),
    )
    .await?;
    result.as_str().map(str::to_owned).ok_or(OFFLINE)
}

// The fixed-size array is six ABI words. The zero address means unminted.
fn decode_owners(data: &str) -> Result<Vec<Option<String>>, Error> {
    if !hex_data(data, SIZE * 32) {
        return Err(OFFLINE);
    }
    (0..SIZE)
        .map(|i| {
            let start = 2 + 64 * i;
            let raw = data[start..start + 64]
                .strip_prefix("000000000000000000000000")
                .ok_or(OFFLINE)?;
            Ok(raw.bytes().any(|c| c != b'0').then(|| format!("0x{raw}")))
        })
        .collect()
}

async fn owners(client: &Client, contract: &str) -> Result<Vec<Option<String>>, Error> {
    verify(client, contract).await?;
    decode_owners(&call(client, contract, &CODE.owners).await?)
}

pub async fn collection(
    State(client): State<Client>,
    Path(contract): Path<String>,
) -> Result<Json<Vec<Option<String>>>, Error> {
    Ok(Json(owners(&client, &contract).await?))
}

fn encode(selector: &str, id: usize) -> Result<String, Error> {
    if !(1..=SIZE).contains(&id) {
        return Err(BAD_ID);
    }
    Ok(format!("{selector}{id:064x}"))
}

pub async fn prepare(
    State(client): State<Client>,
    Json(request): Json<Request>,
) -> Result<Json<Value>, Error> {
    let from = match &request {
        Request::Deploy { from } | Request::Mint { from, .. } => from,
    };
    if !address(from) {
        return Err((StatusCode::BAD_REQUEST, "Invalid wallet address."));
    }
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    let mut tx = json!({"from":from,"chainId":CHAIN,"value":"0x0"});
    match request {
        Request::Deploy { .. } => tx["data"] = json!(CODE.creation),
        Request::Mint { contract, id, .. } => {
            tx["data"] = json!(encode(&CODE.mint, id)?);
            if owners(&client, &contract).await?[id - 1].is_some() {
                return Err((
                    StatusCode::CONFLICT,
                    "Already minted. Refresh the collection and choose another planet.",
                ));
            }
            tx["to"] = json!(contract);
        }
    }
    Ok(Json(tx))
}

// Decode the dynamic ABI string returned by tokenURI.
fn decode_uri(value: &str) -> Result<String, Error> {
    let raw = value.strip_prefix("0x").ok_or(OFFLINE)?;
    if raw.len() < 128
        || !raw.bytes().all(|b| b.is_ascii_hexdigit())
        || usize::from_str_radix(&raw[..64], 16) != Ok(32)
    {
        return Err(OFFLINE);
    }
    let size = usize::from_str_radix(&raw[64..128], 16).map_err(|_| OFFLINE)?;
    if size > (raw.len() - 128) / 2 {
        return Err(OFFLINE);
    }
    let bytes = (128..128 + size * 2)
        .step_by(2)
        .map(|i| u8::from_str_radix(&raw[i..i + 2], 16).map_err(|_| OFFLINE))
        .collect::<Result<Vec<u8>, _>>()?;
    let uri = String::from_utf8(bytes).map_err(|_| OFFLINE)?;
    if !uri.starts_with("data:application/json;base64,") {
        return Err(OFFLINE);
    }
    Ok(uri)
}

pub async fn metadata(
    State(client): State<Client>,
    Path((contract, id)): Path<(String, usize)>,
) -> Result<Json<String>, Error> {
    let data = encode(&CODE.token_uri, id)?;
    verify(&client, &contract).await?;
    let value = call(&client, &contract, &data).await?;
    Ok(Json(decode_uri(&value)?))
}
