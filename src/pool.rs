use crate::{
    CHAIN, Client, Error, OFFLINE, StatusCode, address, format_eth, hex_data, moonbyte,
    moonbyte::approval,
    quantity, read,
    transfer::{address_word, parse_eth},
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
    inspect: String,
    fund: String,
    quote: String,
    swap: String,
    withdraw: String,
}

pub static CODE: LazyLock<Artifact> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../contracts/Moonpool.json")).expect("compiled Moonpool")
});

const INVALID: Error = (
    StatusCode::BAD_REQUEST,
    "Invalid address. Check the length and capitalization.",
);
const EMPTY: Error = (
    StatusCode::BAD_REQUEST,
    "The provider must fund the pool first.",
);
const PROVIDER: Error = (
    StatusCode::FORBIDDEN,
    "Only the wallet that deployed the pool can manage liquidity.",
);

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Deploy {
        from: String,
        token: String,
    },
    Fund {
        from: String,
        pool: String,
        eth: String,
        tokens: String,
    },
    Buy {
        from: String,
        pool: String,
        amount: String,
    },
    Sell {
        from: String,
        pool: String,
        amount: String,
    },
    Withdraw {
        from: String,
        pool: String,
    },
    Revoke {
        from: String,
        pool: String,
    },
}

fn units(input: &str) -> Result<u128, Error> {
    parse_eth(input).ok_or((
        StatusCode::BAD_REQUEST,
        "Enter a positive amount with up to 18 decimals.",
    ))
}

pub async fn verify(client: &Client, pool: &str) -> Result<(), Error> {
    if !address(pool) || read(client, "eth_getCode", json!([pool, "latest"])).await? != CODE.runtime
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "No matching Moonpool contract on Base Sepolia.",
        ));
    }
    Ok(())
}

struct Reserves {
    token: String,
    provider: String,
    eth: u128,
    tokens: u128,
    balance: u128,
    allowance: u128,
    timestamp: u128,
}

impl Reserves {
    fn decode(raw: &str) -> Result<Self, Error> {
        if !hex_data(raw, 7 * 32) {
            return Err(OFFLINE);
        }
        let word = |n: usize| &raw[2 + n * 64..66 + n * 64];
        let number = |n| u128::from_str_radix(word(n), 16).map_err(|_| OFFLINE);
        let addr = |n| format!("0x{}", &word(n)[24..]);
        Ok(Self {
            token: addr(0),
            provider: addr(1),
            eth: number(2)?,
            tokens: number(3)?,
            balance: number(4)?,
            // A larger allowance still needs revoking before an exact approval.
            allowance: number(5).unwrap_or(u128::MAX),
            timestamp: number(6)?,
        })
    }
}

async fn inspect(client: &Client, pool: &str, from: &str) -> Result<Reserves, Error> {
    let data = format!("{}{}", CODE.inspect, address_word(from)?);
    verify(client, pool).await?;
    let result = read(
        client,
        "eth_call",
        json!([{"to":pool,"data":data},"latest"]),
    )
    .await?;
    let state = Reserves::decode(result.as_str().ok_or(OFFLINE)?)?;
    moonbyte::verify(client, &state.token).await?;
    Ok(state)
}

pub async fn snapshot(
    State(client): State<Client>,
    Path((pool, from)): Path<(String, String)>,
) -> Result<Json<Value>, Error> {
    let s = inspect(&client, &pool, &from).await?;
    Ok(Json(json!({
        "provider":s.provider,"token":s.token,"eth":format_eth(s.eth),"tokens":format_eth(s.tokens),
        "balance":format_eth(s.balance),"approved":s.allowance>0
    })))
}

// Round the 99.5% floor up so even the smallest swap requires nonzero output.
fn minimum(output: u128) -> u128 {
    output - output / 200
}

pub async fn prepare(
    State(client): State<Client>,
    Json(request): Json<Request>,
) -> Result<Json<Value>, Error> {
    let (from, pool) = match &request {
        Request::Deploy { from, .. } => (from, ""),
        Request::Buy { from, pool, .. }
        | Request::Sell { from, pool, .. }
        | Request::Fund { from, pool, .. }
        | Request::Withdraw { from, pool }
        | Request::Revoke { from, pool } => (from, pool.as_str()),
    };
    if !address(from) {
        return Err(INVALID);
    }
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    let mut tx = json!({"chainId":CHAIN,"from":from,"value":"0x0"});
    if let Request::Deploy { token, .. } = &request {
        moonbyte::verify(&client, token).await?;
        tx["data"] = json!(format!("{}{}", CODE.creation, address_word(token)?));
        return Ok(Json(json!({"tx":tx,"action":"deploy","token":token})));
    }
    let s = inspect(&client, pool, from).await?;
    if matches!(request, Request::Fund { .. } | Request::Withdraw { .. })
        && !s.provider.eq_ignore_ascii_case(from)
    {
        return Err(PROVIDER);
    }
    let needed = match &request {
        Request::Fund { tokens, eth, .. } => {
            if s.eth != 0 {
                return Err((
                    StatusCode::CONFLICT,
                    "Withdraw the current reserves before funding again.",
                ));
            }
            units(eth)?;
            units(tokens)?
        }
        Request::Sell { amount, .. } => {
            if s.eth == 0 {
                return Err(EMPTY);
            }
            units(amount)?
        }
        _ => 0,
    };
    if needed > s.balance {
        return Err((StatusCode::BAD_REQUEST, "Insufficient MBYT balance."));
    }
    // Grant only the reviewed input, never an unlimited allowance. Require a
    // separate reset if a different nonzero allowance was left by a prior action.
    if matches!(request, Request::Revoke { .. }) || (needed > 0 && s.allowance != needed) {
        let amount = if s.allowance == 0 { needed } else { 0 };
        tx["to"] = json!(s.token);
        tx["data"] = json!(approval(pool, amount)?);
        return Ok(Json(
            json!({"tx":tx,"action":if amount==0 {"revoke"}else{"approve"},
            "tokens":format_eth(amount),"token":s.token}),
        ));
    }

    tx["to"] = json!(pool);
    let mut result = json!({"token":s.token});
    match &request {
        Request::Fund { eth, .. } => {
            let value = units(eth)?;
            tx["value"] = json!(format!("0x{value:x}"));
            tx["data"] = json!(format!("{}{needed:064x}", CODE.fund));
            result["action"] = json!("fund");
            result["eth"] = json!(format_eth(value));
            result["tokens"] = json!(format_eth(needed));
        }
        Request::Buy { amount, .. } | Request::Sell { amount, .. } => {
            if s.eth == 0 {
                return Err(EMPTY);
            }
            let input = units(amount)?;
            let buy = matches!(request, Request::Buy { .. });
            let args = format!("{:064x}{input:064x}", u8::from(buy));
            let data = format!("{}{args}", CODE.quote);
            let out = quantity(
                &read(
                    &client,
                    "eth_call",
                    json!([{"to":pool,"data":data},"latest"]),
                )
                .await?,
            )?;
            if out == 0 {
                return Err((StatusCode::BAD_REQUEST, "Amount too small for this pool."));
            }
            let min = minimum(out);
            let deadline = s.timestamp.checked_add(300).ok_or(OFFLINE)?;
            if buy {
                tx["value"] = json!(format!("0x{input:x}"));
            }
            tx["data"] = json!(format!("{}{args}{min:064x}{deadline:064x}", CODE.swap));
            result["action"] = json!(if buy { "buy" } else { "sell" });
            result["input"] = json!(format_eth(input));
            result["output"] = json!(format_eth(out));
            result["minimum"] = json!(format_eth(min));
            result["deadline"] = json!(deadline);
        }
        Request::Withdraw { .. } => {
            if s.eth == 0 {
                return Err(EMPTY);
            }
            tx["data"] = json!(format!("{}{:064x}{:064x}", CODE.withdraw, s.eth, s.tokens));
            result["action"] = json!("withdraw");
            result["eth"] = json!(format_eth(s.eth));
            result["tokens"] = json!(format_eth(s.tokens));
        }
        _ => unreachable!("Deployment and revocation returned above"),
    }
    result["tx"] = tx;
    Ok(Json(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_allowance_and_slippage() {
        let pool = format!("0x{:040x}", 42);
        assert_eq!(
            approval(&pool, 100).unwrap(),
            format!("0x095ea7b3{:064x}{:064x}", 42, 100)
        );
        assert_eq!(minimum(1), 1);
        assert_eq!(minimum(10_000), 9950);
        assert_eq!(minimum(201), 200);
    }
    #[test]
    fn decode_state_and_reject_bad_calldata() {
        let raw = format!(
            "0x{:064x}{:064x}{:064x}{:064x}{:064x}{:064x}{:064x}",
            1, 2, 3, 4, 5, 6, 7
        );
        let state = Reserves::decode(&raw).unwrap();
        assert_eq!(state.eth, 3);
        assert_eq!(state.allowance, 6);
        assert!(Reserves::decode("0x10").is_err());
        assert!(
            serde_json::from_value::<Request>(json!({"action":"approve","pool":"0x","from":"0x"}))
                .is_err()
        );
    }
}
