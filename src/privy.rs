use axum::{
    http::{
        StatusCode,
        header::{CONTENT_SECURITY_POLICY, CONTENT_TYPE},
    },
    response::{Html, IntoResponse},
};

const DEFAULT_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const PRIVY_POLICY: &str = concat!(
    "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; ",
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; ",
    "frame-src https://auth.privy.io https://challenges.cloudflare.com; ",
    "connect-src 'self' https://auth.privy.io https://*.rpc.privy.systems https://explorer-api.walletconnect.com ",
    "https://sepolia.base.org https://rpc.sepolia.org https://ethereum-sepolia-rpc.publicnode.com; ",
    "worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
);

fn public_id(value: &str) -> bool {
    (12..=64).contains(&value.len())
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn page(app: &str, client: &str) -> (&'static str, String) {
    let html = include_str!("../web/index.html");
    if !public_id(app) || (!client.is_empty() && !public_id(client)) {
        return (DEFAULT_POLICY, html.to_owned());
    }
    (
        PRIVY_POLICY,
        html.replacen(
            "<html lang=\"en\">",
            &format!("<html lang=\"en\" data-privy-app=\"{app}\" data-privy-client=\"{client}\">"),
            1,
        ),
    )
}

pub async fn index() -> impl IntoResponse {
    let app = std::env::var("PRIVY_APP_ID").unwrap_or_default();
    let client = std::env::var("PRIVY_CLIENT_ID").unwrap_or_default();
    let (policy, body) = page(app.trim(), client.trim());
    ([(CONTENT_SECURITY_POLICY, policy)], Html(body))
}

// Vercel serves public/ as static assets. A local cargo run serves the same build.
pub async fn sdk() -> Result<impl IntoResponse, StatusCode> {
    let bytes = std::fs::read("public/privy.js").map_err(|_| StatusCode::NOT_FOUND)?;
    Ok(([(CONTENT_TYPE, "text/javascript")], bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_valid_public_identifiers_enable_privy() {
        let id = "cmexample0000000000000001";
        for (app, client) in [("", ""), (id, "bad\"client-value"), ("<invalid-id>", "")] {
            let (policy, html) = page(app, client);
            assert_eq!(policy, DEFAULT_POLICY);
            assert!(!html.contains("data-privy-app="));
        }
        let (policy, html) = page(id, "");
        assert_eq!(policy, PRIVY_POLICY);
        assert!(html.contains(&format!("data-privy-app=\"{id}\"")));
        assert!(!policy.contains("unsafe-eval"));
    }
}
