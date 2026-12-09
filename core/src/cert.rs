//! Self-signed certificate generation (14-day max for WebTransport) and local IP selection.

use crate::protocol::PairingTarget;
use anyhow::Result;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use std::net::IpAddr;
use wtransport::Identity;

pub fn is_tailscale(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            o[0] == 100 && (64..128).contains(&o[1])
        }
        IpAddr::V6(v6) => v6.segments()[0] == 0xfd7a && v6.segments()[1] == 0x115c,
    }
}

/// Non-loopback, non-link-local interface IPs ordered Tailscale first, then IPv4 LAN, then IPv6.
pub fn local_ips() -> Vec<IpAddr> {
    let mut ips: Vec<IpAddr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .map(|i| i.ip())
        .filter(|ip| {
            !ip.is_loopback()
                && !matches!(ip, IpAddr::V6(v6) if (v6.segments()[0] & 0xffc0) == 0xfe80)
        })
        .collect();
    ips.sort_by_key(|ip| (!is_tailscale(ip), !ip.is_ipv4()));
    ips.dedup();
    ips
}

pub fn format_host_port(ip: &IpAddr, port: u16) -> String {
    match ip {
        IpAddr::V4(v4) => format!("{v4}:{port}"),
        IpAddr::V6(v6) => format!("[{v6}]:{port}"),
    }
}

pub fn random_token_b64url() -> String {
    B64.encode(rand::random::<[u8; 16]>())
}

pub struct GeneratedIdentity {
    pub identity: Identity,
    pub cert_hash: [u8; 32],
    pub cert_hash_b64url: String,
    pub ips: Vec<IpAddr>,
}

/// Generates a 14-day self-signed ECDSA P-256 certificate covering localhost and all local IPs.
pub fn generate_self_signed() -> Result<GeneratedIdentity> {
    let ips = local_ips();
    let mut sans: Vec<String> = vec!["localhost".into(), "127.0.0.1".into(), "::1".into()];
    sans.extend(ips.iter().map(|ip| ip.to_string()));
    let identity = Identity::self_signed(&sans)?;
    let cert_hash = *identity.certificate_chain().as_slice()[0].hash().as_ref();
    let cert_hash_b64url = B64.encode(cert_hash);
    Ok(GeneratedIdentity { identity, cert_hash, cert_hash_b64url, ips })
}

pub fn build_pairing_url(
    base: &str,
    ip: &IpAddr,
    port: u16,
    token: &str,
    cert_hash: [u8; 32],
    receiver_name: Option<&str>,
) -> String {
    PairingTarget {
        addr: format_host_port(ip, port),
        token: token.to_string(),
        cert_hash: Some(cert_hash),
        name: receiver_name.map(|s| s.to_string()),
    }
    .to_url(base)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn self_signed_certificate_validity_window() {
        let identity = Identity::self_signed(["localhost"]).unwrap();
        let cert_der = identity.certificate_chain().as_slice()[0].der();
        let (_, cert) = x509_parser::parse_x509_certificate(cert_der).unwrap();
        let not_before = cert.validity().not_before.to_datetime();
        let not_after = cert.validity().not_after.to_datetime();

        println!("Identity::self_signed validity: notBefore={not_before}, notAfter={not_after}");
        assert_eq!(
            not_after.unix_timestamp() - not_before.unix_timestamp(),
            14 * 24 * 60 * 60
        );
    }
}
