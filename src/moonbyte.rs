use crate::{
    CHAIN, Client, Error, OFFLINE, StatusCode, address, format_eth, hex_data, read,
    transfer::parse_eth,
};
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
    snapshot: String,
    mint: String,
    transfer: String,
    approve: String,
}

pub static CODE: LazyLock<Artifact> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../contracts/Moonbyte.json")).expect("compiled Moonbyte")
});

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Deploy {
        from: String,
    },
    Mint {
        from: String,
        contract: String,
    },
    Transfer {
        from: String,
        contract: String,
        to: String,
        amount: String,
    },
}

const INVALID: Error = (
    StatusCode::BAD_REQUEST,
    "Check the address and capitalization.",
);
const ZERO: &str = "0x0000000000000000000000000000000000000000";

pub fn approval(spender: &str, amount: u128) -> Result<String, Error> {
    Ok(format!(
        "{}{}{amount:064x}",
        CODE.approve,
        crate::transfer::address_word(spender)?
    ))
}

pub async fn verify(client: &Client, contract: &str) -> Result<(), Error> {
    if !address(contract) {
        return Err(INVALID);
    }
    if read(client, "eth_getCode", json!([contract, "latest"])).await? != CODE.runtime {
        return Err((
            StatusCode::BAD_REQUEST,
            "This address does not contain Moonbyte on Base Sepolia.",
        ));
    }
    Ok(())
}

struct Snapshot {
    balance: u128,
    supply: u128,
    claimed: bool,
}

fn decode_snapshot(value: &Value) -> Result<Snapshot, Error> {
    let data = value.as_str().filter(|s| hex_data(s, 96)).ok_or(OFFLINE)?;
    let word =
        |offset: usize| u128::from_str_radix(&data[offset..offset + 64], 16).map_err(|_| OFFLINE);
    Ok(Snapshot {
        balance: word(2)?,
        supply: word(66)?,
        claimed: match word(130)? {
            0 => false,
            1 => true,
            _ => return Err(OFFLINE),
        },
    })
}

async fn snapshot(client: &Client, contract: &str, owner: &str) -> Result<Snapshot, Error> {
    if !address(owner) {
        return Err(INVALID);
    }
    verify(client, contract).await?;
    let data = format!("{}{:0>64}", CODE.snapshot, &owner[2..]);
    let result = read(
        client,
        "eth_call",
        json!([{"to":contract, "data":data},"latest"]),
    )
    .await?;
    decode_snapshot(&result)
}

pub async fn balance(
    State(client): State<Client>,
    Path((contract, owner)): Path<(String, String)>,
) -> Result<Json<Value>, Error> {
    let state = snapshot(&client, &contract, &owner).await?;
    Ok(Json(
        json!({"balance":format_eth(state.balance),"supply":format_eth(state.supply),"claimed":state.claimed}),
    ))
}

fn transfer_data(to: &str, amount: &str, available: u128) -> Result<String, Error> {
    if !address(to) || to == ZERO {
        return Err(INVALID);
    }
    let units = parse_eth(amount).ok_or((
        StatusCode::BAD_REQUEST,
        "Enter a positive MBYT amount with up to 18 decimal places.",
    ))?;
    if units > available {
        return Err((StatusCode::BAD_REQUEST, "Amount exceeds your MBYT balance."));
    }
    Ok(format!("{}{:0>64}{units:064x}", CODE.transfer, &to[2..]))
}

pub async fn prepare(
    State(client): State<Client>,
    Json(request): Json<Request>,
) -> Result<Json<Value>, Error> {
    let from = match &request {
        Request::Deploy { from } | Request::Mint { from, .. } | Request::Transfer { from, .. } => {
            from
        }
    };
    if !address(from) || from == ZERO {
        return Err(INVALID);
    }
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    let mut tx = json!({"from":from,"chainId":CHAIN,"value":"0x0"});
    match &request {
        Request::Deploy { .. } => tx["data"] = json!(CODE.creation),
        Request::Mint { contract, .. } => {
            if snapshot(&client, contract, from).await?.claimed {
                return Err((
                    StatusCode::BAD_REQUEST,
                    "This wallet already minted its 100 MBYT.",
                ));
            }
            tx["to"] = json!(contract);
            tx["data"] = json!(CODE.mint);
        }
        Request::Transfer {
            contract,
            to,
            amount,
            ..
        } => {
            if to.eq_ignore_ascii_case(contract) {
                return Err((
                    StatusCode::BAD_REQUEST,
                    "Use a recipient other than the token contract.",
                ));
            }
            let state = snapshot(&client, contract, from).await?;
            tx["to"] = json!(contract);
            tx["data"] = json!(transfer_data(to, amount, state.balance)?);
        }
    }
    Ok(Json(tx))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_transfer_data_and_validation() {
        let to = format!("0x{:040x}", 0xab);
        assert_eq!(
            transfer_data(&to, "0.000000000000000001", 1).unwrap(),
            format!("0xa9059cbb{:064x}{:064x}", 0xab, 1)
        );
        assert!(transfer_data(&to, "1", 1).is_err());
        assert!(transfer_data(ZERO, "1", u128::MAX).is_err());
        assert!(transfer_data(&to, "0", 1).is_err());
        assert!(
            serde_json::from_value::<Request>(json!({"action":"deploy","from":to,"data":"0x00"}))
                .is_err()
        );
    }

    #[test]
    fn reads_three_words_without_rounding() {
        let amount = 100_000_000_000_000_000_000u128;
        let state =
            decode_snapshot(&json!(format!("0x{:064x}{amount:064x}{:064x}", 1, 1))).unwrap();
        assert_eq!(state.balance, 1);
        assert_eq!(format_eth(state.supply), "100");
        assert!(state.claimed);
        assert!(decode_snapshot(&json!("0x00")).is_err());
    }
}
