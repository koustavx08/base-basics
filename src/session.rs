//! Short-lived, same-origin wallet sessions. Only the exact server challenge is accepted.
use crate::{Error, StatusCode, address};
use axum::{
    Json,
    http::{
        HeaderMap,
        header::{COOKIE, ORIGIN, SET_COOKIE},
    },
    response::{IntoResponse, Response},
};
use ethers_core::{
    types::{Address, Signature},
    utils::{hex, to_checksum},
};
use hmac::{Hmac, Mac};
use rand::{RngCore, rngs::OsRng};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Sha256;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

type Mac256 = Hmac<Sha256>;
const DENIED: Error = (StatusCode::UNAUTHORIZED, "Sign in again with this wallet.");
const INVALID: Error = (
    StatusCode::BAD_REQUEST,
    "Check the wallet and profile name.",
);
static SECRET: LazyLock<Vec<u8>> = LazyLock::new(|| {
    std::env::var("MOON_SESSION")
        .ok()
        .filter(|s| s.trim().len() >= 32)
        .map(|s| s.into_bytes())
        .unwrap_or_else(|| random().into_bytes())
});
static USED: LazyLock<Mutex<HashMap<String, i64>>> = LazyLock::new(Default::default);
fn random() -> String {
    let mut bytes = [0u8; 24];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}
fn now() -> i64 {
    OffsetDateTime::now_utc().unix_timestamp()
}
fn origin(headers: &HeaderMap) -> Result<&str, Error> {
    let s = headers
        .get(ORIGIN)
        .and_then(|s| s.to_str().ok())
        .ok_or(DENIED)?;
    match s {
        "https://base-basics.vercel.app"
        | "http://127.0.0.1:3000"
        | "http://127.0.0.1:13000"
        | "http://localhost:3000" => Ok(s),
        _ => Err(DENIED),
    }
}

#[derive(Serialize, Deserialize, Default)]
struct Ticket {
    address: String,
    name: String,
    nonce: String,
    origin: String,
    issued: i64,
    expires: i64,
}
fn mac(value: &str) -> Mac256 {
    let mut mac = Mac256::new_from_slice(&SECRET).expect("HMAC key");
    mac.update(value.as_bytes());
    mac
}
fn signed(ticket: &Ticket) -> String {
    let raw = hex::encode(serde_json::to_vec(ticket).expect("ticket"));
    format!("{}.{}", raw, hex::encode(mac(&raw).finalize().into_bytes()))
}
fn ticket(headers: &HeaderMap, challenge: bool) -> Result<Ticket, Error> {
    let host = origin(headers)?;
    let (raw, tag) = headers
        .get(COOKIE)
        .and_then(|h| h.to_str().ok())
        .and_then(|cookies| {
            cookies
                .split(';')
                .find_map(|c| c.trim().strip_prefix("moon_session="))
        })
        .and_then(|c| c.split_once('.'))
        .ok_or(DENIED)?;
    mac(raw)
        .verify_slice(&hex::decode(tag).map_err(|_| DENIED)?)
        .map_err(|_| DENIED)?;
    let t: Ticket =
        serde_json::from_slice(&hex::decode(raw).map_err(|_| DENIED)?).map_err(|_| DENIED)?;
    if t.origin != host || t.expires <= now() || t.nonce.is_empty() == challenge {
        return Err(DENIED);
    }
    Ok(t)
}
pub fn user(headers: &HeaderMap) -> Result<String, Error> {
    Ok(ticket(headers, false)?.address)
}
fn message(t: &Ticket) -> Result<String, Error> {
    let iso = |s| {
        OffsetDateTime::from_unix_timestamp(s)
            .map_err(|_| INVALID)?
            .format(&Rfc3339)
            .map_err(|_| INVALID)
    };
    let host = t.origin.split_once("://").ok_or(INVALID)?.1;
    Ok(format!(
        "{host} wants you to sign in with your Ethereum account:\n{}\n\nSign in to Base Basics. No spending permission is granted.\n\nURI: {}\nVersion: 1\nChain ID: 84532\nNonce: {}\nIssued At: {}\nExpiration Time: {}",
        t.address,
        t.origin,
        t.nonce,
        iso(t.issued)?,
        iso(t.expires)?
    ))
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    Challenge { account: String },
    Login { signature: String },
    Profile { name: String },
    Logout,
    Status,
}
pub async fn session(headers: HeaderMap, Json(body): Json<Request>) -> Result<Response, Error> {
    let host = origin(&headers)?;
    let time = now();
    let mut t = Ticket {
        issued: time,
        origin: host.to_owned(),
        ..Default::default()
    };
    let mut question = None;
    match body {
        Request::Challenge { account } => {
            if !address(&account) {
                return Err(INVALID);
            }
            t.address = to_checksum(&account.parse::<Address>().map_err(|_| INVALID)?, None);
            t.nonce = random();
            t.expires = time + 300;
            question = Some(message(&t)?);
        }
        Request::Login { signature } => {
            t = ticket(&headers, true)?;
            let signer = signature
                .parse::<Signature>()
                .map_err(|_| DENIED)?
                .recover(message(&t)?.as_bytes())
                .map_err(|_| DENIED)?;
            if to_checksum(&signer, None) != t.address {
                return Err(DENIED);
            }
            let mut used = USED.lock().map_err(|_| DENIED)?;
            used.retain(|_, expiry| *expiry > time);
            if used.insert(t.nonce.clone(), t.expires).is_some() {
                return Err(DENIED);
            }
            t.nonce.clear();
            t.expires = time + 3600;
        }
        Request::Profile { name } => {
            t = ticket(&headers, false)?;
            if name.len() > 32 || name.chars().any(char::is_control) {
                return Err(INVALID);
            }
            t.name = name.trim().to_owned();
        }
        Request::Logout => {}
        Request::Status => {
            return Ok(Json(match ticket(&headers, false) {
                Ok(s) => json!({"account":s.address,"name":s.name,"expires":s.expires}),
                Err(_) => json!({}),
            })
            .into_response());
        }
    }
    let flags = if host.starts_with("https") {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "moon_session={}; HttpOnly; SameSite=Strict; Path=/api; Max-Age={}{}",
        signed(&t),
        (t.expires - time).max(0),
        flags
    );
    Ok((
        [(SET_COOKIE, cookie)],
        Json(json!({"account":t.address,"name":t.name,"message":question,"expires":t.expires})),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn challenge_cannot_authorize_a_session() {
        let mut h = HeaderMap::new();
        h.insert(ORIGIN, "http://127.0.0.1:3000".parse().unwrap());
        let t = Ticket {
            nonce: random(),
            origin: origin(&h).unwrap().into(),
            expires: now() + 60,
            ..Default::default()
        };
        h.insert(
            COOKIE,
            format!("moon_session={}", signed(&t)).parse().unwrap(),
        );
        assert!(ticket(&h, true).is_ok());
        assert!(user(&h).is_err());
        h.insert(ORIGIN, "https://other.invalid".parse().unwrap());
        assert!(ticket(&h, true).is_err());
    }
}
