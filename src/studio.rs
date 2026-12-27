use crate::{
    CHAIN, Client, Error, OFFLINE, StatusCode, address, format_eth, hex_data, history, quantity,
    read, session,
    transfer::{address_word, parse_eth},
};
use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use ethers_core::{
    abi::{ParamType, Token, decode, encode},
    types::{Address, Bytes, TransactionRequest, transaction::eip2718::TypedTransaction},
    utils::{hex, keccak256},
};
use ethers_signers::{LocalWallet, Signer};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::LazyLock;

static NETWORK: LazyLock<Value> = LazyLock::new(|| {
    #[cfg(test)]
    if let Ok(text) = std::fs::read_to_string("target/local-suite.json") {
        return serde_json::from_str(&text).unwrap();
    }
    serde_json::from_str(include_str!("../contracts/network.json")).unwrap()
});
static CODE: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../contracts/MoonSuite.json")).unwrap());
static POOL: LazyLock<Value> =
    LazyLock::new(|| serde_json::from_str(include_str!("../contracts/Moonpool.json")).unwrap());
static TOPIC: LazyLock<String> = LazyLock::new(|| {
    format!(
        "0x{}",
        hex::encode(keccak256("Action(address,string,uint256,uint256)"))
    )
});
const BAD: Error = (
    StatusCode::BAD_REQUEST,
    "Invalid request. Check the account and amounts.",
);
const WAIT: Error = (
    StatusCode::CONFLICT,
    "Sponsor unavailable or action not ready. Refresh before trying again.",
);
fn hub() -> &'static str {
    NETWORK["hub"].as_str().unwrap()
}
fn selector(name: &str) -> &'static str {
    CODE[name].as_str().unwrap()
}
fn signer() -> Option<LocalWallet> {
    let key = std::env::var("MOON_SPONSOR")
        .ok()?
        .trim()
        .parse::<LocalWallet>()
        .ok()?;
    (key.address() == NETWORK["sponsor"].as_str()?.parse::<Address>().ok()?)
        .then(|| key.with_chain_id(84532u64))
}
pub async fn config() -> Json<Value> {
    Json(json!({"network":*NETWORK,"abi":CODE["abi"],"sponsored":signer().is_some()}))
}
async fn verify(c: &Client) -> Result<(), Error> {
    if read(c, "eth_getCode", json!([hub(), "latest"])).await? != CODE["runtime"] {
        return Err(OFFLINE);
    }
    Ok(())
}
pub async fn snapshot(
    State(c): State<Client>,
    Path((owner, grant, drop_id, race)): Path<(String, u64, u64, u64)>,
) -> Result<Json<Value>, Error> {
    let data = format!(
        "{}{}{grant:064x}{drop_id:064x}{race:064x}",
        selector("snapshot"),
        address_word(&owner)?
    );
    let (_, state) = tokio::try_join!(
        verify(&c),
        read(&c, "eth_call", json!([{"to":hub(),"data":data},"latest"]))
    )?;
    Ok(Json(state))
}

fn action(log: &Value, contract: &str) -> Option<Value> {
    let hash = log["transaction_hash"].as_str()?;
    let user = log["topics"][1].as_str()?;
    if !hex_data(hash, 32)
        || log["topics"][0] != *TOPIC
        || !hex_data(user, 32)
        || !log["address"]["hash"]
            .as_str()?
            .eq_ignore_ascii_case(contract)
    {
        return None;
    }
    let bytes = hex::decode(log["data"].as_str()?.strip_prefix("0x")?).ok()?;
    let fields = decode(
        &[
            ParamType::String,
            ParamType::Uint(256),
            ParamType::Uint(256),
        ],
        &bytes,
    )
    .ok()?;
    let [Token::String(kind), Token::Uint(id), Token::Uint(amount)] = fields.as_slice() else {
        return None;
    };
    Some(
        json!({"hash":hash,"kind":"suite","title":kind,"id":id.to_string(),"from":format!("0x{}",&user[26..]),"to":contract,
        "amount":format_eth(amount.to_string().parse().ok()?),"time":log["block_timestamp"].as_str()?,"status":"Confirmed"}),
    )
}
pub async fn events(State(c): State<Client>) -> Result<Json<Vec<Value>>, Error> {
    history::logs(&c, hub(), &TOPIC, action).await
}

// One-step least-squares forecast, x = -2..2, in wei. Keep floats out of transaction bounds.
fn predict(y: [u128; 5]) -> u128 {
    let [a, b, c, d, e] = y.map(|x| x.min(u128::from(u64::MAX)) as i128);
    ((-4 * a - b + 2 * c + 5 * d + 8 * e) / 10).max(0) as u128
}
struct Signal {
    spot: u128,
    estimate: u128,
    floor: u128,
    slice: u128,
}
impl Signal {
    fn sell(&self) -> bool {
        self.spot >= self.floor && self.spot > 0 && self.estimate <= self.spot
    }
}
async fn signal(c: &Client, owner: &str) -> Result<Signal, Error> {
    let data = format!("{}{}", selector("plans"), address_word(owner)?);
    let block = quantity(&read(c, "eth_blockNumber", json!([])).await?)?;
    let plan = read(
        c,
        "eth_call",
        json!([{"to":hub(),"data":data},format!("0x{block:x}")]),
    )
    .await?;
    let raw = plan.as_str().filter(|s| hex_data(s, 160)).ok_or(OFFLINE)?;
    let word =
        |i: usize| u128::from_str_radix(&raw[2 + i * 64..66 + i * 64], 16).map_err(|_| OFFLINE);
    let slice = if word(0)? == 0 {
        1_000_000_000_000_000_000
    } else {
        word(1)?
    };
    let data = format!("{}{:064x}{slice:064x}", POOL["quote"].as_str().unwrap(), 0);
    let data = &data;
    let quote = |lag: u128| async move {
        let at = block.saturating_sub(lag);
        quantity(
            &read(
                c,
                "eth_call",
                json!([{"to":NETWORK["pool"],"data":data},format!("0x{at:x}")]),
            )
            .await?,
        )
    };
    let (a, b, d, e, spot) = tokio::try_join!(quote(4), quote(3), quote(2), quote(1), quote(0))?;
    Ok(Signal {
        spot,
        estimate: predict([a, b, d, e, spot]),
        slice,
        floor: word(2)?,
    })
}
pub async fn forecast(
    State(c): State<Client>,
    Path(owner): Path<String>,
) -> Result<Json<Value>, Error> {
    let s = signal(&c, &owner).await?;
    Ok(Json(
        json!({"spot":format_eth(s.spot),"prediction":format_eth(s.estimate),"slice":format_eth(s.slice),"sell":s.sell()}),
    ))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Relay {
    Payment {
        recipient: String,
        amount: String,
        deadline: u64,
        signature: String,
    },
    Settle {
        id: u64,
        round: u64,
    },
    Pilot {
        account: String,
    },
}
fn uint(n: u128) -> Token {
    Token::Uint(n.into())
}
fn addr(s: &str) -> Result<Token, Error> {
    if !address(s) {
        return Err(BAD);
    }
    Ok(Token::Address(s.parse().map_err(|_| BAD)?))
}
async fn calldata(c: &Client, h: &HeaderMap, input: Relay) -> Result<Vec<u8>, Error> {
    let now = time::OffsetDateTime::now_utc().unix_timestamp() as u64;
    let (method, args) = match input {
        Relay::Payment {
            recipient,
            amount,
            deadline,
            signature,
        } => {
            let user = session::user(h)?;
            let amount = parse_eth(&amount).filter(|x| *x > 0).ok_or(BAD)?;
            if !hex_data(&signature, 65) || deadline < now || deadline > now + 600 {
                return Err(BAD);
            }
            (
                "sponsorPayment",
                vec![
                    addr(&user)?,
                    addr(&recipient)?,
                    uint(amount),
                    uint(deadline.into()),
                    Token::Bytes(hex::decode(&signature[2..]).map_err(|_| BAD)?),
                ],
            )
        }
        Relay::Settle { id, round } => {
            if !(1..=6).contains(&id) || round == 0 {
                return Err(BAD);
            }
            ("settle", vec![uint(id.into()), uint(round.into())])
        }
        Relay::Pilot { account } => {
            if !session::user(h)?.eq_ignore_ascii_case(&account) {
                return Err(BAD);
            }
            let s = signal(c, &account).await?;
            if !s.sell() {
                return Err(WAIT);
            }
            (
                "trade",
                vec![
                    addr(&account)?,
                    uint(s.floor.max(s.spot.saturating_mul(995) / 1000)),
                    uint((now + 90).into()),
                ],
            )
        }
    };
    let mut data = hex::decode(&selector(method)[2..]).map_err(|_| OFFLINE)?;
    data.extend(encode(&args));
    Ok(data)
}
pub async fn relay(
    State(c): State<Client>,
    headers: HeaderMap,
    Json(input): Json<Relay>,
) -> Result<Json<Value>, Error> {
    let wallet = signer().ok_or(WAIT)?;
    let data = calldata(&c, &headers, input).await?;
    let from = wallet.address();
    let to: Address = hub().parse().map_err(|_| OFFLINE)?;
    let (_, chain, gas, price, nonce, latest) = tokio::try_join!(
        verify(&c),
        read(&c, "eth_chainId", json!([])),
        read(
            &c,
            "eth_estimateGas",
            json!([{"from":from,"to":to,"data":format!("0x{}",hex::encode(&data))}])
        ),
        read(&c, "eth_gasPrice", json!([])),
        read(&c, "eth_getTransactionCount", json!([from, "pending"])),
        read(&c, "eth_getTransactionCount", json!([from, "latest"]))
    )
    .map_err(|_| WAIT)?;
    let gas = quantity(&gas)?.saturating_mul(12) / 10;
    let price = quantity(&price)?.saturating_mul(125) / 100;
    if chain != CHAIN
        || nonce != latest
        || gas > 300_000
        || gas.saturating_mul(price) > 3_000_000_000_000
    {
        return Err(WAIT);
    }
    let tx: TypedTransaction = TransactionRequest::new()
        .from(from)
        .to(to)
        .chain_id(84532u64)
        .gas_price(price)
        .gas(gas)
        .nonce(quantity(&nonce)?)
        .data(Bytes::from(data))
        .into();
    let sig = wallet.sign_transaction(&tx).await.map_err(|_| WAIT)?;
    let hash = read(
        &c,
        "eth_sendRawTransaction",
        json!([format!("0x{}", hex::encode(tx.rlp_signed(&sig)))]),
    )
    .await?;
    Ok(Json(json!({"hash":hash})))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forecast_tracks_linear_trends() {
        assert_eq!(predict([7; 5]), 7);
        assert_eq!(predict([2, 4, 6, 8, 10]), 12);
        assert_eq!(predict([10, 9, 8, 7, 6]), 5);
        assert_eq!(predict([100, 10, 0, 0, 0]), 0);
    }
    #[tokio::test]
    async fn confines_sponsor() {
        assert!(
            serde_json::from_value::<Relay>(
                json!({"action":"settle","id":1,"round":2,"to":"arbitrary"})
            )
            .is_err()
        );
        let client = Client::new();
        let h = HeaderMap::new();
        assert!(
            calldata(&client, &h, Relay::Settle { id: 7, round: 1 })
                .await
                .is_err()
        );
        assert!(
            calldata(
                &client,
                &h,
                Relay::Pilot {
                    account: String::new()
                }
            )
            .await
            .is_err()
        );
        let tx = calldata(&client, &h, Relay::Settle { id: 6, round: 3 })
            .await
            .unwrap();
        assert_eq!(&tx[..4], &keccak256("settle(uint256,uint256)")[..4]);
        assert_eq!(tx.len(), 68);
    }
}
