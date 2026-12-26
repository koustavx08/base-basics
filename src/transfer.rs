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

#[cfg(test)]
mod tests {
    use super::*;
    const ACCOUNT: &str = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

    #[test]
    fn exact_amounts() {
        assert_eq!(parse_eth(".000000000000000001"), Some(1));
        assert_eq!(parse_eth("1.2"), Some(1_200_000_000_000_000_000));
        for wei in [1, WEI, WEI + 1, u128::MAX] {
            assert_eq!(parse_eth(&format_eth(wei)), Some(wei));
        }
        assert_eq!(format_eth(0), "0");
    }

    #[test]
    fn invalid_amounts() {
        for input in [
            "",
            ".",
            "0",
            "0.0",
            "1.2.3",
            "-1",
            "+5",
            "1e-3",
            "0.0000000000000000001",
            "999999999999999999999",
        ] {
            assert_eq!(parse_eth(input), None);
        }
    }

    #[test]
    fn checksum_and_length() {
        assert!(address(ACCOUNT));
        assert!(address(&ACCOUNT.to_ascii_lowercase()));
        assert!(!address(&ACCOUNT.replace("5aA", "5AA")));
        assert!(!address("0x1234"));
        assert!(!address(&ACCOUNT.replace('5', "x")));
    }

    #[test]
    fn pin_network_and_reject_burn() {
        let mut transfer = Transfer {
            from: ACCOUNT.into(),
            to: ACCOUNT.into(),
            amount: "0.01".into(),
        };
        assert_eq!(
            transfer.unsigned().unwrap(),
            json!({
                "from": ACCOUNT, "to": ACCOUNT, "chainId": "0x14a34", "value": "0x2386f26fc10000"
            })
        );
        transfer.to = format!("0x{:040}", 0);
        assert!(transfer.unsigned().is_err());
    }
}
