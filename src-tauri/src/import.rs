//! Parses `otpauth://` links, Google Authenticator exports, and QR images.

use data_encoding::{BASE64, BASE64_NOPAD};
use image::{DynamicImage, GrayImage};
use percent_encoding::percent_decode_str;
use url::Url;
use zeroize::Zeroizing;

use crate::{
    error::{Error, Result},
    otp::{Account, Algorithm, Secret},
    vault::Folder,
};

#[derive(Default, Debug)]
pub struct Imported {
    pub accounts: Vec<Account>,
    /// Only a backup has these.
    pub folders: Vec<Folder>,
    pub notes: Vec<String>,
}

pub fn is_otp_uri(text: &str) -> bool {
    let text = text.trim_start();
    let starts = |p: &str| text.get(..p.len()).is_some_and(|s| s.eq_ignore_ascii_case(p));
    starts("otpauth://") || starts("otpauth-migration://")
}

pub fn parse_uri(text: &str) -> Result<Imported> {
    let url = Url::parse(text.trim()).map_err(|_| Error::invalid("That setup link is not valid."))?;
    match url.scheme() {
        "otpauth" => parse_otpauth(&url).map(|a| Imported { accounts: vec![a], ..Default::default() }),
        "otpauth-migration" => parse_migration(&url),
        _ => Err(Error::invalid("That is not a 2FA setup code.")),
    }
}

fn parse_otpauth(url: &Url) -> Result<Account> {
    match url.host_str().map(str::to_ascii_lowercase).as_deref() {
        Some("totp") => {}
        Some("hotp") => return Err(Error::invalid("Counter-based (HOTP) codes are not supported.")),
        _ => return Err(Error::invalid("That type of 2FA code is not supported.")),
    }
    let mut secret = None;
    let mut issuer = String::new();
    let mut algorithm = Algorithm::Sha1;
    let mut digits = 6;
    let mut period = 30;
    for (key, value) in url.query_pairs() {
        match key.to_ascii_lowercase().as_str() {
            "secret" => secret = Some(Secret::from_base32(&Zeroizing::new(value.into_owned()))?),
            "issuer" => issuer = value.into_owned(),
            "algorithm" => {
                algorithm = match value.to_ascii_uppercase().replace('-', "").as_str() {
                    "SHA1" => Algorithm::Sha1,
                    "SHA256" => Algorithm::Sha256,
                    "SHA512" => Algorithm::Sha512,
                    _ => return Err(Error::invalid("This account uses an unsupported algorithm.")),
                }
            }
            "digits" => digits = value.parse().map_err(|_| Error::invalid("The digit count is not valid."))?,
            "period" => period = value.parse().map_err(|_| Error::invalid("The period is not valid."))?,
            _ => {}
        }
    }
    let path = percent_decode_str(url.path().trim_start_matches('/')).decode_utf8_lossy().into_owned();
    let (prefix, label) = split_label(&path);
    let issuer = if issuer.trim().is_empty() { prefix } else { &issuer };
    let secret = secret.ok_or_else(|| Error::invalid("The setup link has no secret key."))?;
    Account::new(issuer, label, secret, algorithm, digits, period)
}

fn split_label(text: &str) -> (&str, &str) {
    text.split_once(':').unwrap_or(("", text))
}

fn parse_migration(url: &Url) -> Result<Imported> {
    let bad = || Error::invalid("That Google Authenticator export could not be read.");
    let data = url.query_pairs().find(|(k, _)| k == "data").ok_or_else(bad)?.1;
    // An unescaped '+' in a query string decodes as a space.
    let data = Zeroizing::new(data.replace(' ', "+"));
    let bytes = BASE64
        .decode(data.as_bytes())
        .or_else(|_| BASE64_NOPAD.decode(data.trim_end_matches('=').as_bytes()))
        .map(Zeroizing::new)
        .map_err(|_| bad())?;

    let mut out = Imported::default();
    let (mut batch_size, mut batch_index, mut skipped) = (1, 0u64, 0);
    let mut reader = Proto(&bytes);
    while let Some((field, value)) = reader.next().map_err(|_| bad())? {
        match (field, value) {
            (1, Value::Bytes(entry)) => match parse_migration_entry(entry) {
                Ok(account) => out.accounts.push(account),
                Err(_) => skipped += 1,
            },
            (3, Value::Int(n)) => batch_size = n,
            (4, Value::Int(n)) => batch_index = n,
            _ => {}
        }
    }
    if batch_size > 1 {
        let number = batch_index.saturating_add(1);
        out.notes.push(format!("This is QR code {number} of {batch_size}. Scan the others too."));
    }
    if skipped > 0 {
        out.notes.push(format!("{skipped} unsupported account(s) were skipped."));
    }
    if out.accounts.is_empty() {
        return Err(Error::invalid("That export contains no accounts this app supports."));
    }
    Ok(out)
}

fn parse_migration_entry(bytes: &[u8]) -> Result<Account> {
    let unsupported = || Error::invalid("Unsupported account.");
    let (mut secret, mut name, mut issuer) = (None, String::new(), String::new());
    let (mut algorithm, mut digits, mut kind) = (1, 1, 2);
    let mut reader = Proto(bytes);
    while let Some((field, value)) = reader.next().map_err(|_| unsupported())? {
        match (field, value) {
            (1, Value::Bytes(b)) => secret = Some(Secret::from_bytes(b.to_vec())?),
            (2, Value::Bytes(b)) => name = String::from_utf8_lossy(b).into_owned(),
            (3, Value::Bytes(b)) => issuer = String::from_utf8_lossy(b).into_owned(),
            (4, Value::Int(n)) => algorithm = n,
            (5, Value::Int(n)) => digits = n,
            (6, Value::Int(n)) => kind = n,
            _ => {}
        }
    }
    let algorithm = match algorithm {
        0 | 1 => Algorithm::Sha1,
        2 => Algorithm::Sha256,
        3 => Algorithm::Sha512,
        _ => return Err(unsupported()),
    };
    let digits = match digits {
        0 | 1 => 6,
        2 => 8,
        _ => return Err(unsupported()),
    };
    if kind != 2 {
        return Err(unsupported());
    }
    let (prefix, label) = split_label(&name);
    let issuer = if issuer.trim().is_empty() { prefix } else { &issuer };
    Account::new(issuer, label, secret.ok_or_else(unsupported)?, algorithm, digits, 30)
}

/// Just enough protobuf to read the export format.
struct Proto<'a>(&'a [u8]);

enum Value<'a> {
    Int(u64),
    Bytes(&'a [u8]),
    Other,
}

struct Malformed;

impl<'a> Proto<'a> {
    fn varint(&mut self) -> std::result::Result<u64, Malformed> {
        let mut value = 0u64;
        for shift in (0..64).step_by(7) {
            let (&byte, rest) = self.0.split_first().ok_or(Malformed)?;
            self.0 = rest;
            value |= u64::from(byte & 0x7f) << shift;
            if byte & 0x80 == 0 {
                return Ok(value);
            }
        }
        Err(Malformed)
    }

    fn take(&mut self, len: u64) -> std::result::Result<&'a [u8], Malformed> {
        let len = usize::try_from(len).map_err(|_| Malformed)?;
        let (head, rest) = self.0.split_at_checked(len).ok_or(Malformed)?;
        self.0 = rest;
        Ok(head)
    }

    fn next(&mut self) -> std::result::Result<Option<(u64, Value<'a>)>, Malformed> {
        if self.0.is_empty() {
            return Ok(None);
        }
        let tag = self.varint()?;
        let value = match tag & 7 {
            0 => Value::Int(self.varint()?),
            1 => self.take(8).map(|_| Value::Other)?,
            2 => {
                let len = self.varint()?;
                Value::Bytes(self.take(len)?)
            }
            5 => self.take(4).map(|_| Value::Other)?,
            _ => return Err(Malformed),
        };
        Ok(Some((tag >> 3, value)))
    }
}

/// Reads an image the user picked, with limits against decompression bombs.
pub fn load_image(bytes: &[u8]) -> Result<DynamicImage> {
    let bad = || Error::invalid("That image could not be read. Use PNG, JPEG, BMP or WebP.");
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().map_err(|_| bad())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16_384);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(512 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().map_err(|_| bad())
}

/// Text of every QR code found. Retries inverted (dark mode), then enlarged.
pub fn find_qr_codes(gray: &GrayImage) -> Vec<Zeroizing<String>> {
    let found = decode(gray);
    if !found.is_empty() {
        return found;
    }
    let mut inverted = gray.clone();
    image::imageops::invert(&mut inverted);
    let found = decode(&inverted);
    if !found.is_empty() || gray.width().max(gray.height()) > 4096 {
        return found;
    }
    let (w, h) = (gray.width() * 2, gray.height() * 2);
    decode(&image::imageops::resize(gray, w, h, image::imageops::FilterType::Triangle))
}

fn decode(gray: &GrayImage) -> Vec<Zeroizing<String>> {
    let (w, h) = gray.dimensions();
    if w == 0 || h == 0 {
        return vec![];
    }
    rqrr::PreparedImage::prepare_from_greyscale(w as usize, h as usize, |x, y| {
        gray.get_pixel(x as u32, y as u32).0[0]
    })
    .detect_grids()
    .into_iter()
    .filter_map(|grid| grid.decode().ok().map(|(_, text)| Zeroizing::new(text)))
    .collect()
}

/// Turns decoded QR texts into accounts, ignoring unrelated codes on screen.
pub fn accounts_from_codes(codes: &[Zeroizing<String>]) -> Result<Imported> {
    if codes.is_empty() {
        return Err(Error::invalid("No QR code was found. Make sure all of it is visible, or zoom in."));
    }
    let mut out = Imported::default();
    let mut first_error = None;
    for code in codes.iter().filter(|c| is_otp_uri(c)) {
        match parse_uri(code) {
            Ok(found) => {
                out.accounts.extend(found.accounts);
                out.notes.extend(found.notes);
            }
            Err(e) => first_error = first_error.or(Some(e)),
        }
    }
    if out.accounts.is_empty() {
        return Err(first_error.unwrap_or_else(|| Error::invalid("The QR code found is not a 2FA setup code.")));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_full_link() {
        let uri = "otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co&algorithm=SHA256&digits=8&period=60";
        let a = parse_uri(uri).unwrap().accounts.remove(0);
        assert_eq!((a.issuer.as_str(), a.label.as_str()), ("ACME Co", "john@example.com"));
        assert_eq!((a.algorithm, a.digits, a.period), (Algorithm::Sha256, 8, 60));
    }

    #[test]
    fn defaults_and_issuer_prefix() {
        let a = parse_uri("otpauth://totp/GitHub%3Ame?secret=jbswy3dpehpk3pxp").unwrap().accounts.remove(0);
        assert_eq!((a.issuer.as_str(), a.label.as_str()), ("GitHub", "me"));
        assert_eq!((a.algorithm, a.digits, a.period), (Algorithm::Sha1, 6, 30));
    }

    #[test]
    fn rejects_bad_links() {
        for uri in [
            "https://example.com",
            "otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1",
            "otpauth://totp/x",
            "otpauth://totp/x?secret=!!!",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=40",
            "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0",
            "otpauth-migration://offline?data=AAAA",
            "otpauth-migration://offline?data=%%%",
        ] {
            assert!(parse_uri(uri).is_err(), "{uri}");
        }
    }

    fn field(out: &mut Vec<u8>, number: u8, bytes: &[u8]) {
        out.extend([number << 3 | 2, bytes.len() as u8]);
        out.extend(bytes);
    }

    fn entry(name: &str, issuer: &str, kind: u8) -> Vec<u8> {
        let mut e = vec![];
        field(&mut e, 1, b"Hello!\xde\xad\xbe\xef");
        field(&mut e, 2, name.as_bytes());
        field(&mut e, 3, issuer.as_bytes());
        e.extend([4 << 3, 1, 5 << 3, 1, 6 << 3, kind]);
        e
    }

    fn migration_link(payload: &[u8]) -> String {
        let mut url = Url::parse("otpauth-migration://offline").unwrap();
        url.query_pairs_mut().append_pair("data", &BASE64.encode(payload));
        url.into()
    }

    #[test]
    fn parses_google_export() {
        let mut payload = vec![];
        field(&mut payload, 1, &entry("me@example.com", "Example", 2));
        field(&mut payload, 1, &entry("Other:you", "", 2));
        field(&mut payload, 1, &entry("counter", "Hotp", 1));
        payload.extend([2 << 3, 1, 3 << 3, 2, 4 << 3, 0]);
        let got = parse_uri(&migration_link(&payload)).unwrap();
        assert_eq!(got.accounts.len(), 2);
        assert_eq!(got.accounts[0].issuer, "Example");
        assert_eq!((got.accounts[1].issuer.as_str(), got.accounts[1].label.as_str()), ("Other", "you"));
        assert_eq!(got.accounts[0].secret, Secret::from_base32("JBSWY3DPEHPK3PXP").unwrap());
        assert_eq!(got.notes.len(), 2);
        // Truncated payloads may fail or parse partially, but must never panic.
        for len in 0..payload.len() {
            let _ = parse_uri(&migration_link(&payload[..len]));
        }
    }

    fn qr(text: &str, scale: u32, invert: bool) -> GrayImage {
        let code = qrcode::QrCode::new(text).unwrap();
        let width = code.width() as u32;
        let colors = code.to_colors();
        let size = (width + 8) * scale;
        GrayImage::from_fn(size + 300, size + 200, |x, y| {
            let (mx, my) = (x.wrapping_sub(150) / scale, y.wrapping_sub(100) / scale);
            let inside = x >= 150 && y >= 100 && (4..width + 4).contains(&mx) && (4..width + 4).contains(&my);
            let dark = inside && colors[((my - 4) * width + mx - 4) as usize] == qrcode::Color::Dark;
            image::Luma([if dark != invert { 0 } else { 255 }])
        })
    }

    #[test]
    fn reads_normal_and_dark_mode_qr_codes() {
        let uri = "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub";
        for (scale, invert) in [(5, false), (5, true), (3, false)] {
            let got = accounts_from_codes(&find_qr_codes(&qr(uri, scale, invert))).unwrap();
            assert_eq!(got.accounts[0].issuer, "GitHub", "scale {scale} invert {invert}");
        }
    }

    #[test]
    fn unrelated_or_missing_qr_codes_are_errors() {
        assert!(accounts_from_codes(&find_qr_codes(&qr("https://example.com", 5, false))).is_err());
        assert!(accounts_from_codes(&find_qr_codes(&GrayImage::new(200, 200))).is_err());
    }
}
