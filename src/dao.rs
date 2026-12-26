use crate::{
    CHAIN, Client, Error, OFFLINE, StatusCode, address, format_eth, moonbyte, read,
    transfer::{address_word, parse_eth},
};
use axum::{
    Json,
    extract::{Path, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{fmt::Write, sync::LazyLock};

#[derive(Deserialize)]
pub struct Artifact {
    pub creation: String,
    runtime: String,
    inspect: String,
    propose: String,
    vote: String,
    reclaim: String,
}
pub static CODE: LazyLock<Artifact> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../contracts/MoonDAO.json")).expect("compiled MoonDAO")
});

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Deploy {
        from: String,
        token: String,
    },
    Propose {
        from: String,
        dao: String,
        title: String,
        duration: u64,
    },
    Vote {
        from: String,
        dao: String,
        id: u64,
        support: bool,
        amount: String,
    },
    Reclaim {
        from: String,
        dao: String,
        id: u64,
    },
    Revoke {
        from: String,
        dao: String,
    },
}

const UNKNOWN: Error = (
    StatusCode::NOT_FOUND,
    "Unknown proposal. Open the latest proposal and refresh.",
);
const UNAVAILABLE: Error = (
    StatusCode::CONFLICT,
    "No locked vote to reclaim for this proposal.",
);

pub async fn verify(client: &Client, dao: &str) -> Result<(), Error> {
    if !address(dao) || read(client, "eth_getCode", json!([dao, "latest"])).await? != CODE.runtime {
        return Err((
            StatusCode::BAD_REQUEST,
            "No matching MoonDAO on Base Sepolia.",
        ));
    }
    Ok(())
}

struct View {
    token: String,
    count: u64,
    id: u64,
    now: u64,
    balance: u128,
    allowance: u128,
    author: String,
    end: u64,
    yes: u128,
    no: u128,
    amount: u128,
    support: bool,
    claimed: bool,
    title: String,
}

// inspect returns twelve static words and the offset of the UTF-8 proposal title.
fn decode(data: &str, id: u64) -> Result<View, Error> {
    let raw = data.strip_prefix("0x").ok_or(OFFLINE)?;
    if !(14 * 64..=17 * 64).contains(&raw.len()) || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(OFFLINE);
    }
    let word = |i: usize| &raw[i * 64..i * 64 + 64];
    let num = |i| u128::from_str_radix(word(i), 16).map_err(|_| OFFLINE);
    let small = |i| u64::from_str_radix(word(i), 16).map_err(|_| OFFLINE);
    let addr = |i| {
        word(i)
            .strip_prefix("000000000000000000000000")
            .map(|s| format!("0x{s}"))
            .ok_or(OFFLINE)
    };
    let count = small(1)?;
    if id > count {
        return Err(UNKNOWN);
    }
    let len = small(13)?;
    if num(12)? != 13 * 32 || len > 96 || raw.len() != 14 * 64 + (len as usize).div_ceil(32) * 64 {
        return Err(OFFLINE);
    }
    let bytes = (14 * 64..14 * 64 + len as usize * 2)
        .step_by(2)
        .map(|i| u8::from_str_radix(&raw[i..i + 2], 16).map_err(|_| OFFLINE))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(View {
        token: addr(0)?,
        count,
        id: if id == 0 { count } else { id },
        now: small(2)?,
        balance: num(3)?,
        allowance: num(4).unwrap_or(u128::MAX),
        author: addr(5)?,
        end: small(6)?,
        yes: num(7)?,
        no: num(8)?,
        amount: num(9)?,
        support: num(10)? == 1,
        claimed: num(11)? == 1,
        title: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

async fn inspect(client: &Client, dao: &str, from: &str, id: u64) -> Result<View, Error> {
    let data = format!("{}{}{id:064x}", CODE.inspect, address_word(from)?);
    verify(client, dao).await?;
    let raw = read(client, "eth_call", json!([{"to":dao,"data":data},"latest"])).await?;
    let view = decode(raw.as_str().ok_or(OFFLINE)?, id)?;
    moonbyte::verify(client, &view.token).await?;
    Ok(view)
}

pub async fn snapshot(
    State(client): State<Client>,
    Path((dao, account, id)): Path<(String, String, u64)>,
) -> Result<Json<Value>, Error> {
    let s = inspect(&client, &dao, &account, id).await?;
    Ok(Json(
        json!({"token":s.token,"count":s.count,"id":s.id,"now":s.now,"balance":format_eth(s.balance),
        "approved":s.allowance>0,"author":s.author,"end":s.end,"yes":format_eth(s.yes),"no":format_eth(s.no),
        "amount":format_eth(s.amount),"support":s.support,"claimed":s.claimed,"title":s.title}),
    ))
}

fn proposal(title: &str, duration: u64) -> Result<String, Error> {
    if title.trim().is_empty() || title.len() > 96 || title.chars().any(char::is_control) {
        return Err((
            StatusCode::BAD_REQUEST,
            "Use a single-line question of up to 96 UTF-8 bytes.",
        ));
    }
    if !matches!(duration, 300 | 3600 | 86400) {
        return Err((
            StatusCode::BAD_REQUEST,
            "Choose 5 minutes, 1 hour or 1 day.",
        ));
    }
    let mut data = format!(
        "{}{:064x}{duration:064x}{:064x}",
        CODE.propose,
        64,
        title.len()
    );
    for byte in title.bytes() {
        write!(data, "{byte:02x}").unwrap();
    }
    data.push_str(&"00".repeat((32 - title.len() % 32) % 32));
    Ok(data)
}

pub async fn prepare(
    State(client): State<Client>,
    Json(req): Json<Request>,
) -> Result<Json<Value>, Error> {
    let (from, dao, id) = match &req {
        Request::Deploy { from, .. } => (from, "", 0),
        Request::Propose { from, dao, .. } | Request::Revoke { from, dao } => {
            (from, dao.as_str(), 0)
        }
        Request::Vote { from, dao, id, .. } | Request::Reclaim { from, dao, id } => {
            if *id == 0 {
                return Err(UNKNOWN);
            }
            (from, dao.as_str(), *id)
        }
    };
    address_word(from)?;
    if read(&client, "eth_chainId", json!([])).await? != CHAIN {
        return Err(OFFLINE);
    }
    let mut tx = json!({"from":from,"chainId":CHAIN,"value":"0x0"});
    if let Request::Deploy { token, .. } = &req {
        moonbyte::verify(&client, token).await?;
        tx["data"] = json!(format!("{}{}", CODE.creation, address_word(token)?));
        return Ok(Json(json!({"tx":tx,"action":"deploy","token":token})));
    }
    let s = inspect(&client, dao, from, id).await?;
    let mut amount = 0;
    let (action, to, data) = match &req {
        Request::Propose {
            title, duration, ..
        } => {
            if s.balance < 10u128.pow(18) {
                return Err((
                    StatusCode::FORBIDDEN,
                    "You need at least 1 unlocked MBYT to propose.",
                ));
            }
            ("propose", dao, proposal(title, *duration)?)
        }
        Request::Vote {
            support,
            amount: input,
            ..
        } => {
            if s.now >= s.end {
                return Err((StatusCode::CONFLICT, "Voting has closed."));
            }
            if s.amount > 0 {
                return Err((StatusCode::CONFLICT, "This wallet already voted."));
            }
            amount = parse_eth(input).ok_or((
                StatusCode::BAD_REQUEST,
                "Enter a positive vote amount with up to 18 decimals.",
            ))?;
            if amount > s.balance {
                return Err((StatusCode::BAD_REQUEST, "Insufficient unlocked MBYT."));
            }
            if s.allowance == amount {
                (
                    "vote",
                    dao,
                    format!(
                        "{}{id:064x}{:064x}{amount:064x}",
                        CODE.vote,
                        u8::from(*support)
                    ),
                )
            } else if s.allowance == 0 {
                (
                    "approve",
                    s.token.as_str(),
                    moonbyte::approval(dao, amount)?,
                )
            } else {
                amount = 0;
                ("revoke", s.token.as_str(), moonbyte::approval(dao, 0)?)
            }
        }
        Request::Reclaim { .. } => {
            if s.now < s.end || s.claimed || s.amount == 0 {
                return Err(UNAVAILABLE);
            }
            amount = s.amount;
            ("reclaim", dao, format!("{}{id:064x}", CODE.reclaim))
        }
        Request::Revoke { .. } => ("revoke", s.token.as_str(), moonbyte::approval(dao, 0)?),
        Request::Deploy { .. } => unreachable!(),
    };
    tx["to"] = json!(to);
    tx["data"] = json!(data);
    Ok(Json(
        json!({"tx":tx,"token":s.token,"action":action,"amount":format_eth(amount),"end":s.end,"title":s.title}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn proposal_bytes_and_limits() {
        let encoded = proposal("Vote 🪐", 300).unwrap();
        assert_eq!(encoded.len(), 10 + 4 * 64);
        assert!(encoded.contains("566f746520f09faa90"));
        assert!(proposal(&"a".repeat(96), 86400).is_ok());
        assert!(proposal(&"🪐".repeat(25), 300).is_err());
        assert!(proposal("test", 301).is_err());
        assert!(proposal(" ", 300).is_err());
    }
    #[test]
    fn title_offset_and_proposal_bounds() {
        let data = format!("0x{}{:064x}{:064x}{:064x}", "0".repeat(12 * 64), 416, 0, 0);
        assert!(decode(&data, 0).is_err());
        let empty = &data[..data.len() - 64];
        assert_eq!(decode(empty, 0).unwrap().count, 0);
        assert!(decode(empty, 1).is_err());
        assert!(decode(&empty[..empty.len() - 1], 0).is_err());
    }
}
