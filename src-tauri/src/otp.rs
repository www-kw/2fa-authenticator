//! TOTP (RFC 6238) and the account model.

use std::{
    sync::OnceLock,
    time::{SystemTime, UNIX_EPOCH},
};

use data_encoding::{Encoding, Specification, BASE32_NOPAD};
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use sha1::Sha1;
use sha2::{Sha256, Sha512};
use zeroize::Zeroizing;

use crate::{
    backup_codes::BackupCode,
    error::{Error, Result},
    logo::Logo,
};

/// A shared TOTP key. Wiped on drop, and never printed.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(Zeroizing<Vec<u8>>);

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(<redacted>)")
    }
}

/// Base32 that tolerates non-zero trailing bits, which some sites emit.
fn lenient_base32() -> &'static Encoding {
    static ENCODING: OnceLock<Encoding> = OnceLock::new();
    ENCODING.get_or_init(|| {
        let mut spec = Specification::new();
        spec.symbols.push_str("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567");
        spec.check_trailing_bits = false;
        spec.encoding().expect("static base32 specification is valid")
    })
}

impl Secret {
    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self> {
        let bytes = Zeroizing::new(bytes);
        if bytes.is_empty() || bytes.len() > 256 {
            return Err(Error::invalid("The secret key has an invalid length."));
        }
        Ok(Self(bytes))
    }

    /// Accepts keys the way sites show them: any case, spaces, dashes, padding.
    pub fn from_base32(text: &str) -> Result<Self> {
        let mut clean = Zeroizing::new(String::with_capacity(text.len()));
        clean.extend(
            text.chars()
                .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
                .map(|c| c.to_ascii_uppercase()),
        );
        let bytes = lenient_base32().decode(clean.as_bytes()).map_err(|_| {
            Error::invalid("The secret key is not valid. It should contain only A-Z and 2-7.")
        })?;
        Self::from_bytes(bytes)
    }

    pub fn to_base32(&self) -> Zeroizing<String> {
        Zeroizing::new(BASE32_NOPAD.encode(&self.0))
    }
}

impl Serialize for Secret {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_base32())
    }
}

impl<'de> Deserialize<'de> for Secret {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let text = Zeroizing::<String>::deserialize(d)?;
        Self::from_base32(&text).map_err(serde::de::Error::custom)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Algorithm {
    Sha1,
    Sha256,
    Sha512,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub issuer: String,
    pub label: String,
    pub secret: Secret,
    pub algorithm: Algorithm,
    pub digits: u32,
    pub period: u64,
    /// Added in file version 2.
    #[serde(default)]
    pub backup_codes: Vec<BackupCode>,
    /// Unix seconds. Unknown for accounts saved before this field existed.
    #[serde(default)]
    pub added_at: Option<u64>,
    /// Added in file version 3.
    #[serde(default)]
    pub folder_id: Option<String>,
    /// Added in file version 4. Without one, the logo is picked from the name.
    #[serde(default)]
    pub logo: Option<Logo>,
    /// Added in file version 5. Favourites are also listed at the top.
    #[serde(default)]
    pub favourite: bool,
}

const MAX_NAME_CHARS: usize = 200;

/// Trims a name and drops control and bidi-override characters, which could be
/// used to make one account look like another.
pub fn clean_name(name: &str) -> String {
    let hidden = |c: char| {
        c.is_control()
            || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
    };
    let visible: String = name.chars().filter(|c| !hidden(*c)).collect();
    visible.trim().chars().take(MAX_NAME_CHARS).collect()
}

impl Account {
    pub fn new(
        issuer: &str,
        label: &str,
        secret: Secret,
        algorithm: Algorithm,
        digits: u32,
        period: u64,
    ) -> Result<Self> {
        let (issuer, label) = (clean_name(issuer), clean_name(label));
        if issuer.is_empty() && label.is_empty() {
            return Err(Error::invalid("Enter a service or account name."));
        }
        if !(6..=8).contains(&digits) {
            return Err(Error::invalid("Codes must have 6, 7 or 8 digits."));
        }
        if !(5..=300).contains(&period) {
            return Err(Error::invalid("The period must be between 5 and 300 seconds."));
        }
        Ok(Self {
            id: random_id()?,
            issuer,
            label,
            secret,
            algorithm,
            digits,
            period,
            backup_codes: vec![],
            added_at: Some(unix_now()),
            folder_id: None,
            logo: None,
            favourite: false,
        })
    }

    pub fn code_at(&self, unix_seconds: u64) -> String {
        let counter = (unix_seconds / self.period).to_be_bytes();
        let key = &self.secret.0;
        match self.algorithm {
            Algorithm::Sha1 => {
                let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("HMAC takes any key length");
                mac.update(&counter);
                truncate(&mac.finalize().into_bytes(), self.digits)
            }
            Algorithm::Sha256 => {
                let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes any key length");
                mac.update(&counter);
                truncate(&mac.finalize().into_bytes(), self.digits)
            }
            Algorithm::Sha512 => {
                let mut mac = Hmac::<Sha512>::new_from_slice(key).expect("HMAC takes any key length");
                mac.update(&counter);
                truncate(&mac.finalize().into_bytes(), self.digits)
            }
        }
    }

    pub fn expires_at(&self, unix_seconds: u64) -> u64 {
        (unix_seconds / self.period + 1) * self.period
    }

    /// Same key and settings, so it would produce the same codes.
    pub fn same_codes_as(&self, other: &Self) -> bool {
        self.secret == other.secret
            && self.algorithm == other.algorithm
            && self.digits == other.digits
            && self.period == other.period
    }
}

/// Dynamic truncation, RFC 4226 section 5.3.
fn truncate(mac: &[u8], digits: u32) -> String {
    let offset = (mac[mac.len() - 1] & 0x0f) as usize;
    let word = u32::from_be_bytes([mac[offset], mac[offset + 1], mac[offset + 2], mac[offset + 3]]);
    let code = (word & 0x7fff_ffff) % 10u32.pow(digits);
    format!("{code:0width$}", width = digits as usize)
}

pub fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

pub fn random_bytes<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| Error::Platform("Windows could not provide random data.".into()))?;
    Ok(bytes)
}

pub fn random_id() -> Result<String> {
    Ok(data_encoding::HEXLOWER.encode(&random_bytes::<16>()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(key: &[u8], algorithm: Algorithm) -> Account {
        Account::new("t", "t", Secret::from_bytes(key.to_vec()).unwrap(), algorithm, 8, 30).unwrap()
    }

    /// Every vector in RFC 6238 appendix B.
    #[test]
    fn rfc6238_vectors() {
        let sha1 = account(b"12345678901234567890", Algorithm::Sha1);
        let sha256 = account(b"12345678901234567890123456789012", Algorithm::Sha256);
        let sha512 = account(
            b"1234567890123456789012345678901234567890123456789012345678901234",
            Algorithm::Sha512,
        );
        for (time, a, b, c) in [
            (59, "94287082", "46119246", "90693936"),
            (1111111109, "07081804", "68084774", "25091201"),
            (1111111111, "14050471", "67062674", "99943326"),
            (1234567890, "89005924", "91819424", "93441116"),
            (2000000000, "69279037", "90698825", "38618901"),
            (20000000000, "65353130", "77737706", "47863826"),
        ] {
            assert_eq!(sha1.code_at(time), a);
            assert_eq!(sha256.code_at(time), b);
            assert_eq!(sha512.code_at(time), c);
        }
    }

    #[test]
    fn expiry_is_the_next_boundary() {
        let a = account(b"12345678901234567890", Algorithm::Sha1);
        assert_eq!(a.expires_at(59), 60);
        assert_eq!(a.expires_at(60), 90);
    }

    #[test]
    fn base32_is_forgiving_but_not_wrong() {
        let expected = Secret::from_bytes(b"Hello!\xde\xad\xbe\xef".to_vec()).unwrap();
        for text in ["JBSWY3DPEHPK3PXP", "jbsw y3dp ehpk 3pxp", "JBSW-Y3DP-EHPK-3PXP=="] {
            assert_eq!(Secret::from_base32(text).unwrap(), expected);
        }
        for text in ["", "   ", "JBSWY3DP0189", "not a key!"] {
            assert!(Secret::from_base32(text).is_err(), "{text:?}");
        }
    }

    #[test]
    fn debug_output_hides_the_key() {
        let text = format!("{:?}", account(b"12345678901234567890", Algorithm::Sha1));
        assert!(text.contains("redacted") && !text.contains("GEZDGNBV"));
    }

    #[test]
    fn names_lose_spoofing_characters() {
        assert_eq!(clean_name("  Git\u{202E}Hub\n "), "GitHub");
    }
}
