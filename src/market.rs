use crate::{
    CHAIN, Client, Error, OFFLINE, StatusCode, address, format_eth, hex_data, moonbyte, orbitals,
    read,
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
    buy: String,
    cancel: String,
}
pub static CODE: LazyLock<Artifact> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../contracts/OrbitalMarket.json")).expect("compiled market")
});

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Deploy {
        from: String,
        collection: String,
        token: String,
    },
    List {
        from: String,
        market: String,
        id: usize,
        price: String,
    },
    Cancel {
        from: String,
        market: String,
        id: usize,
    },
    Buy {
        from: String,
        market: String,
        id: usize,
        price: String,
        seller: String,
    },
    Revoke {
        from: String,
        market: String,
    },
}

const CHANGED: Error = (
    StatusCode::CONFLICT,
    "Listing changed. Refresh the market and review again.",
);
const INVALID: Error = (StatusCode::BAD_REQUEST, "Choose a planet from 1 to 6.");
const ZERO: &str = "0x0000000000000000000000000000000000000000";

struct Planet {
    owner: String,
    seller: String,
    price: u128,
}
struct Market {
    collection: String,
    token: String,
    balance: u128,
    allowance: u128,
    planets: Vec<Planet>,
}

// Four scalar words followed by three fixed arrays of six ABI words.
fn decode(data: &str) -> Result<Market, Error> {
    if !hex_data(data, 22 * 32) {
        return Err(OFFLINE);
    }
    let word = |i: usize| &data[2 + 64 * i..66 + 64 * i];
    let addr = |i| {
        word(i)
            .strip_prefix("000000000000000000000000")
            .map(|raw| format!("0x{raw}"))
            .ok_or(OFFLINE)
    };
    let number = |i| u128::from_str_radix(word(i), 16).map_err(|_| OFFLINE);
    let planets = (0..6)
        .map(|i| {
            Ok(Planet {
                owner: addr(4 + i)?,
                seller: addr(10 + i)?,
                price: number(16 + i)?,
            })
        })
        .collect::<Result<_, Error>>()?;
    Ok(Market {
        collection: addr(0)?,
        token: addr(1)?,
        balance: number(2)?,
        allowance: number(3).unwrap_or(u128::MAX),
        planets,
    })
}

pub async fn verify(client: &Client, market: &str) -> Result<(), Error> {
    if !address(market)
        || read(client, "eth_getCode", json!([market, "latest"])).await? != CODE.runtime
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "No matching Orbital Market on Base Sepolia.",
        ));
    }
    Ok(())
}

async fn inspect(client: &Client, market: &str, from: &str) -> Result<Market, Error> {
    let data = format!("{}{}", CODE.inspect, address_word(from)?);
    verify(client, market).await?;
    let result = read(
        client,
        "eth_call",
        json!([{"to":market,"data":data},"latest"]),
    )
    .await?;
    let state = decode(result.as_str().ok_or(OFFLINE)?)?;
    orbitals::verify(client, &state.collection).await?;
    moonbyte::verify(client, &state.token).await?;
    Ok(state)
}

pub async fn snapshot(
    State(client): State<Client>,
    Path((market, account)): Path<(String, String)>,
) -> Result<Json<Value>, Error> {
    let s = inspect(&client, &market, &account).await?;
    let planets=s.planets.iter().map(|p|json!({
        "owner":(p.owner!=ZERO).then_some(&p.owner),"seller":(p.seller!=ZERO).then_some(&p.seller),
        "price":format_eth(p.price)
    })).collect::<Vec<_>>();
    Ok(Json(
        json!({"collection":s.collection,"token":s.token,"balance":format_eth(s.balance),
       "approved":s.allowance>0,"planets":planets}),
    ))
}

fn listing(from: &str, market: &str, id: usize, price: u128) -> Result<String, Error> {
    // safeTransferFrom(owner, market, id, abi.encode(price)).
    Ok(format!(
        "{}{}{}{id:064x}{:064x}{:064x}{price:064x}",
        orbitals::CODE.safe_transfer_with_data,
        address_word(from)?,
        address_word(market)?,
        128,
        32
    ))
}

pub async fn prepare(
    State(client): State<Client>,
    Json(req): Json<Request>,
) -> Result<Json<Value>, Error> {
    let (from, market, id) = match &req {
        Request::Deploy { from, .. } => (from, "", 1),
        Request::Revoke { from, market } => (from, market.as_str(), 1),
        Request::List {
            from, market, id, ..
        }
        | Request::Buy {
            from, market, id, ..
        }
        | Request::Cancel { from, market, id } => (from, market.as_str(), *id),
    };
    if !(1..=6).contains(&id) {
        return Err(INVALID);
    }
    address_word(from)?;
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    let mut tx = json!({"from":from,"value":"0x0","chainId":CHAIN});
    if let Request::Deploy {
        collection, token, ..
    } = &req
    {
        orbitals::verify(&client, collection).await?;
        moonbyte::verify(&client, token).await?;
        tx["data"] = json!(format!(
            "{}{}{}",
            CODE.creation,
            address_word(collection)?,
            address_word(token)?
        ));
        return Ok(Json(
            json!({"tx":tx,"collection":collection,"token":token,"action":"deploy"}),
        ));
    }
    let s = inspect(&client, market, from).await?;
    let p = &s.planets[id - 1];
    let mut price = p.price;
    let (action, to, data) = match &req {
        Request::List { price: input, .. } => {
            if !p.owner.eq_ignore_ascii_case(from) || p.price != 0 || p.owner == ZERO {
                return Err((
                    StatusCode::FORBIDDEN,
                    "Only the current owner can list this NFT.",
                ));
            }
            price = parse_eth(input).ok_or((
                StatusCode::BAD_REQUEST,
                "Enter a positive MBYT price with up to 18 decimals.",
            ))?;
            (
                "list",
                s.collection.as_str(),
                listing(from, market, id, price)?,
            )
        }
        Request::Cancel { .. } => {
            if !p.seller.eq_ignore_ascii_case(from) || price == 0 {
                return Err(CHANGED);
            }
            ("cancel", market, format!("{}{id:064x}", CODE.cancel))
        }
        Request::Buy {
            price: input,
            seller,
            ..
        } => {
            if price == 0
                || parse_eth(input) != Some(price)
                || !p.seller.eq_ignore_ascii_case(seller)
            {
                return Err(CHANGED);
            }
            if p.seller.eq_ignore_ascii_case(from) {
                return Err((StatusCode::FORBIDDEN, "You cannot buy your own listing."));
            }
            if price > s.balance {
                return Err((
                    StatusCode::BAD_REQUEST,
                    "Insufficient MBYT. Mint or receive Moonbyte first.",
                ));
            }
            if s.allowance == price {
                (
                    "buy",
                    market,
                    format!("{}{id:064x}{}{price:064x}", CODE.buy, address_word(seller)?),
                )
            } else if s.allowance == 0 {
                (
                    "approve",
                    s.token.as_str(),
                    moonbyte::approval(market, price)?,
                )
            } else {
                ("revoke", s.token.as_str(), moonbyte::approval(market, 0)?)
            }
        }
        Request::Revoke { .. } => ("revoke", s.token.as_str(), moonbyte::approval(market, 0)?),
        Request::Deploy { .. } => unreachable!(),
    };
    tx["to"] = json!(to);
    tx["data"] = json!(data);
    Ok(Json(
        json!({"tx":tx,"action":action,"collection":s.collection,"token":s.token,"price":format_eth(price),"seller":p.seller}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encodes_escrow_price_as_bytes() {
        let data = listing(&format!("0x{:040x}", 1), &format!("0x{:040x}", 2), 6, 13).unwrap();
        assert_eq!(
            data,
            format!(
                "0xb88d4fde{:064x}{:064x}{:064x}{:064x}{:064x}{:064x}",
                1, 2, 6, 128, 32, 13
            )
        );
    }
    #[test]
    fn decodes_last_planet() {
        let raw = format!(
            "0x{}",
            (1..=22).map(|i| format!("{i:064x}")).collect::<String>()
        );
        let state = decode(&raw).unwrap();
        assert_eq!(state.planets[5].price, 22);
        assert_eq!(state.planets[5].seller, format!("0x{:040x}", 16));
        assert!(decode(&raw[0..100]).is_err());
    }
}
