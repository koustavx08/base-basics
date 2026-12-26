use serde::Deserialize;
use serde_json::{Value, json};
use sha3::{Digest, Keccak256};

pub const CHAIN: &str = "0x14a34";
const WEI: u128 = 1_000_000_000_000_000_000;

pub fn hex_data(input: &str, bytes: usize) -> bool {
    input
        .strip_prefix("0x")
        .is_some_and(|s| s.len() == 2 * bytes && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

// Uniform case is accepted by wallets. Mixed case encodes an EIP-55 checksum.
pub fn address(input: &str) -> bool {
    if !hex_data(input, 20) {
        return false;
    }
    let raw = &input[2..];
    let lower = raw.to_ascii_lowercase();
    if raw == lower || raw == raw.to_ascii_uppercase() {
        return true;
    }
    let hash = Keccak256::digest(lower.as_bytes());
    raw.bytes().enumerate().all(|(i, b)| {
        let mask = if i % 2 == 0 { 0x80 } else { 0x08 };
        b.is_ascii_digit() || b.is_ascii_uppercase() == (hash[i / 2] & mask != 0)
    })
}

pub fn address_word(addr: &str) -> Result<String, crate::Error> {
    if !address(addr) {
        return Err((
            crate::StatusCode::BAD_REQUEST,
            "Invalid address. Check the length and capitalization.",
        ));
    }
    Ok(format!("{:0>64}", &addr[2..]))
}

pub fn parse_eth(amount: &str) -> Option<u128> {
    let (whole, fraction) = amount.split_once('.').unwrap_or((amount, ""));
    if fraction.len() > 18
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let units = if whole.is_empty() {
        0
    } else {
        whole.parse::<u128>().ok()?
    };
    let rest = format!("{fraction:0<18}").parse::<u128>().ok()?;
    units.checked_mul(WEI)?.checked_add(rest).filter(|v| *v > 0)
}

pub fn format_eth(wei: u128) -> String {
    format!("{}.{:018}", wei / WEI, wei % WEI)
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_owned()
}

#[derive(Deserialize)]
pub struct Transfer {
    from: String,
    to: String,
    amount: String,
}

impl Transfer {
    pub fn unsigned(&self) -> Result<Value, &'static str> {
        if !address(&self.from) || !address(&self.to) || self.to[2..].bytes().all(|b| b == b'0') {
            return Err(
                "Enter a valid address. Check the capitalization and avoid the zero address.",
            );
        }
        let wei = parse_eth(&self.amount)
            .ok_or("Enter a positive ETH amount with up to 18 decimal places.")?;
        Ok(json!({
            "chainId": CHAIN,
            "from": self.from,
            "to": self.to,
            "value": format!("0x{wei:x}")
        }))
    }
}
