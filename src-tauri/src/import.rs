//! Parses `otpauth://` links, Google Authenticator exports, and QR images, and
//! writes the link for one account.

use data_encoding::{BASE64, BASE64_NOPAD};
use image::{DynamicImage, GrayImage};
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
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

/// Everything is escaped in a name except letters, digits and `-._~`.
const ESCAPED: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_').remove(b'~');

/// The setup link for an account, which other authenticator apps read from a
/// QR code. It holds the secret key.
pub fn otp_uri(account: &Account) -> Zeroizing<String> {
    let encode = |text: &str| utf8_percent_encode(text, ESCAPED).to_string();
    let (issuer, label) = (encode(&account.issuer), encode(&account.label));
    let secret = account.secret.to_base32();
    let algorithm = match account.algorithm {
        Algorithm::Sha1 => "SHA1",
        Algorithm::Sha256 => "SHA256",
        Algorithm::Sha512 => "SHA512",
    };
    // Sized up front so growing does not leave copies of the key behind.
    let mut uri = Zeroizing::new(String::with_capacity(128 + 2 * issuer.len() + label.len() + secret.len()));
    uri.push_str("otpauth://totp/");
    // Apps expect a name here, so the service stands in for a missing one.
    match (issuer.is_empty(), label.is_empty()) {
        (false, false) => uri.extend([issuer.as_str(), ":", label.as_str()]),
        (false, true) => uri.push_str(&issuer),
        (true, _) => uri.push_str(&label),
    }
    uri.extend(["?secret=", secret.as_str()]);
    if !issuer.is_empty() {
        uri.extend(["&issuer=", issuer.as_str()]);
    }
    uri.extend(["&algorithm=", algorithm, "&digits=", &account.digits.to_string(), "&period=", &account.period.to_string()]);
    uri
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

/// Brightness below which a pixel counts as black, in the order tried.
const CUT_OFFS: [u8; 3] = [128, 80, 176];
/// Larger images are not enlarged, which would take too much memory and time.
const MAX_ENLARGED_SIDE: u32 = 2560;

/// Text of the QR codes found in a picture. Tries harder until one of them is a 2FA code.
pub fn find_qr_codes(gray: &GrayImage) -> Vec<Zeroizing<String>> {
    find_qr_codes_in(std::slice::from_ref(gray))
}

/// The same for several pictures, such as one of each monitor. The quick ways are tried on all
/// of them before the slow ways on any, so that a code on one monitor does not wait for a long
/// search of another that shows none.
pub fn find_qr_codes_in(pictures: &[GrayImage]) -> Vec<Zeroizing<String>> {
    let has_setup_code = |found: &[Zeroizing<String>]| found.iter().any(|text| is_otp_uri(text));
    let mut found: Vec<_> = pictures.iter().flat_map(search_quickly).collect();
    if !has_setup_code(&found) {
        found.extend(pictures.iter().flat_map(search_enlarged));
    }
    found
}

/// Both readers on the picture as it is, the likeliest ways first.
fn search_quickly(gray: &GrayImage) -> Vec<Zeroizing<String>> {
    let mut inverted = None;
    // Inverted codes are common on dark pages.
    let mut negative = || inverted.get_or_insert_with(|| {
        let mut copy = gray.clone();
        image::imageops::invert(&mut copy);
        copy
    }).clone();
    let mut ways: Vec<Box<dyn FnMut() -> Vec<Zeroizing<String>> + '_>> = vec![
        Box::new(|| decode(gray, Some((CUT_OFFS[0], false)))),
        Box::new(|| read_styled(gray)),
        Box::new(|| decode(gray, Some((CUT_OFFS[0], true)))),
        Box::new(|| read_styled(&negative())),
    ];
    for cut_off in &CUT_OFFS[1..] {
        ways.push(Box::new(|| decode(gray, Some((*cut_off, false)))));
        ways.push(Box::new(|| decode(gray, Some((*cut_off, true)))));
    }
    ways.push(Box::new(|| decode(gray, None)));
    let mut unrelated = vec![];
    for way in &mut ways {
        let found = way();
        if found.iter().any(|text| is_otp_uri(text)) {
            return found;
        }
        unrelated.extend(found);
    }
    unrelated
}

/// The first reader on a copy twice the size, which is what a small or blurred code needs.
/// It is the slow part: four times the pixels, six times over.
fn search_enlarged(gray: &GrayImage) -> Vec<Zeroizing<String>> {
    if gray.width().max(gray.height()) > MAX_ENLARGED_SIDE {
        return vec![];
    }
    let enlarged = twice_the_size(gray);
    let mut unrelated = vec![];
    for cut_off in CUT_OFFS {
        for inverted in [false, true] {
            let found = decode(&enlarged, Some((cut_off, inverted)));
            if found.iter().any(|text| is_otp_uri(text)) {
                return found;
            }
            unrelated.extend(found);
        }
    }
    unrelated
}

/// Each pixel becomes four, blended with its neighbors: three parts of itself to one of the
/// neighbor on that side. The image library gives the same picture many times more slowly.
fn twice_the_size(gray: &GrayImage) -> GrayImage {
    let (w, h) = (gray.width() as usize, gray.height() as usize);
    if w == 0 || h == 0 {
        return gray.clone();
    }
    let from = gray.as_raw();
    // Across first, then down, in whole numbers.
    let mut wide = vec![0u16; w * 2 * h];
    for y in 0..h {
        let row = &from[y * w..(y + 1) * w];
        for x in 0..w {
            let (here, left, right) = (u16::from(row[x]), u16::from(row[x.saturating_sub(1)]), u16::from(row[(x + 1).min(w - 1)]));
            wide[y * w * 2 + x * 2] = here * 3 + left;
            wide[y * w * 2 + x * 2 + 1] = here * 3 + right;
        }
    }
    let mut out = vec![0u8; w * 2 * h * 2];
    for y in 0..h {
        let (above, below) = (y.saturating_sub(1), (y + 1).min(h - 1));
        for x in 0..w * 2 {
            let here = wide[y * w * 2 + x] * 3;
            out[y * 2 * w * 2 + x] = ((here + wide[above * w * 2 + x] + 8) / 16) as u8;
            out[(y * 2 + 1) * w * 2 + x] = ((here + wide[below * w * 2 + x] + 8) / 16) as u8;
        }
    }
    GrayImage::from_raw(w as u32 * 2, h as u32 * 2, out).unwrap_or_else(|| gray.clone())
}

/// Without a cut-off, the decoder tells black from white itself. That copes with
/// uneven light in photos, but often fails on small or dense codes, because it
/// depends on how wide the whole image is.
fn decode(gray: &GrayImage, cut_off: Option<(u8, bool)>) -> Vec<Zeroizing<String>> {
    let (w, h) = (gray.width() as usize, gray.height() as usize);
    if w == 0 || h == 0 {
        return vec![];
    }
    let pixel = |x, y| gray.as_raw()[y * w + x];
    let mut image = match cut_off {
        Some((level, inverted)) => {
            rqrr::PreparedImage::prepare_from_bitmap(w, h, |x, y| (pixel(x, y) < level) != inverted)
        }
        None => rqrr::PreparedImage::prepare_from_greyscale(w, h, pixel),
    };
    let grids = image.detect_grids();
    grids.into_iter().filter_map(|grid| grid.decode().ok().map(|(_, text)| Zeroizing::new(text))).collect()
}

/// A second reader, for codes that are drawn for their looks: dots in place of
/// squares, round corners on the three big squares, a logo over the middle. The
/// first reader finds such a code and then misreads too much of it, because it
/// places the code by the corners of the big squares, and rounding moves those.
/// This one goes by their centers.
fn read_styled(gray: &GrayImage) -> Vec<Zeroizing<String>> {
    use rxing::{
        common::HybridBinarizer,
        multi::{qrcode::QRCodeMultiReader, MultipleBarcodeReader},
        BinaryBitmap, DecodeHints, Luma8Source,
    };
    let read = || {
        let source = Luma8Source::new_with_slice(gray.as_raw(), gray.width(), gray.height()).ok()?;
        let hints = DecodeHints { TryHarder: Some(true), ..Default::default() };
        QRCodeMultiReader::default().decode_multiple_with_hints(&mut BinaryBitmap::new(HybridBinarizer::new(source)), &hints).ok()
    };
    // The picture can come from anywhere, so a fault in the reader must cost no more than this scan.
    let results = std::panic::catch_unwind(std::panic::AssertUnwindSafe(read)).ok().flatten().unwrap_or_default();
    results.iter().map(|result| Zeroizing::new(result.getText().to_owned())).collect()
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
    fn a_written_link_reads_back_as_the_same_account() {
        let secret = || Secret::from_base32("JBSWY3DPEHPK3PXP").unwrap();
        for (issuer, label, algorithm, digits, period) in [
            ("GitHub", "me@example.com", Algorithm::Sha1, 6, 30),
            ("ACME & Co / Österreich", "jöhn doe+tag?x=1#y", Algorithm::Sha256, 8, 60),
            ("", "only a name", Algorithm::Sha512, 7, 45),
        ] {
            let account = Account::new(issuer, label, secret(), algorithm, digits, period).unwrap();
            let uri = otp_uri(&account);
            assert!(uri.is_ascii() && !uri.contains(' ') && !uri.contains('+'), "{issuer}");
            let back = parse_uri(&uri).unwrap().accounts.remove(0);
            assert_eq!((back.issuer.as_str(), back.label.as_str()), (issuer, label));
            assert!(back.same_codes_as(&account));
        }
        let uri = otp_uri(&Account::new("GitHub", "me", secret(), Algorithm::Sha1, 6, 30).unwrap());
        assert_eq!(uri.as_str(), "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30");
        // With no account name, the service is used for both.
        let nameless = otp_uri(&Account::new("GitHub", "", secret(), Algorithm::Sha1, 6, 30).unwrap());
        assert!(nameless.starts_with("otpauth://totp/GitHub?secret="));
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

    /// A code as many sites now draw them: dots for squares, big squares with round
    /// corners, and a logo over the middle, with soft edges.
    fn styled_qr(text: &str, scale: u32, invert: bool) -> GrayImage {
        let code = qrcode::QrCode::with_error_correction_level(text, qrcode::EcLevel::H).unwrap();
        let n = code.width() as f32;
        let colors = code.to_colors();
        let round = |u: f32, v: f32, from: f32, to: f32, radius: f32| {
            let (mid, half) = ((from + to) / 2.0, (to - from) / 2.0 - radius);
            let (dx, dy) = (((u - mid).abs() - half).max(0.0), ((v - mid).abs() - half).max(0.0));
            dx * dx + dy * dy <= radius * radius
        };
        let dark_at = |u: f32, v: f32| {
            if !(0.0..n).contains(&u) || !(0.0..n).contains(&v) {
                return false;
            }
            // The three big squares, each measured from its own corner.
            let (a, b) = (if u >= n - 7.0 { u - (n - 7.0) } else { u }, if v >= n - 7.0 { v - (n - 7.0) } else { v });
            if a < 7.0 && b < 7.0 && !(u >= n - 7.0 && v >= n - 7.0) {
                return (round(a, b, 0.0, 7.0, 2.2) && !round(a, b, 1.0, 6.0, 1.4)) || round(a, b, 2.0, 5.0, 1.0);
            }
            let (cu, cv, logo) = (u - n / 2.0, v - n / 2.0, n * 0.11);
            if cu.abs() < logo && cv.abs() < logo {
                return cu * cu + cv * cv < logo * logo * 0.4;
            }
            let dark = colors[v as usize * n as usize + u as usize] == qrcode::Color::Dark;
            dark && (u.fract() - 0.5).powi(2) + (v.fract() - 0.5).powi(2) < 0.43 * 0.43
        };
        let size = (n as u32 + 8) * scale;
        GrayImage::from_fn(size, size, |x, y| {
            // Nine samples a pixel give the soft edges of a real picture.
            let mut dark = 0;
            for (i, j) in (0..3).flat_map(|i| (0..3).map(move |j| (i, j))) {
                let at = |p: u32, k: u32| (p as f32 + (k as f32 + 0.5) / 3.0) / scale as f32 - 4.0;
                dark += u32::from(dark_at(at(x, i), at(y, j)));
            }
            let level = (255 - dark * 255 / 9) as u8;
            image::Luma([if invert { 255 - level } else { level }])
        })
    }

    #[test]
    fn reads_codes_drawn_with_dots_round_corners_and_a_logo() {
        let uri = "otpauth://totp/Cloud:me@example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Cloud";
        for (scale, invert) in [(4, false), (5, false), (5, true), (9, false)] {
            let got = accounts_from_codes(&find_qr_codes(&styled_qr(uri, scale, invert)));
            assert_eq!(got.map(|found| found.accounts[0].issuer.clone()).ok().as_deref(), Some("Cloud"), "scale {scale} invert {invert}");
        }
    }

    /// The second reader is the last thing tried, on a whole screen at times.
    #[test]
    fn a_styled_code_is_found_on_a_large_screen() {
        let uri = "otpauth://totp/Cloud:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Cloud";
        let mut screen = GrayImage::from_fn(2560, 1440, |x, y| image::Luma([if (x / 9 + y / 14) % 7 == 0 { 40 } else { 235 }]));
        image::imageops::replace(&mut screen, &styled_qr(uri, 5, false), 1700, 600);
        assert_eq!(accounts_from_codes(&find_qr_codes(&screen)).unwrap().accounts[0].issuer, "Cloud");
    }

    /// A code on one monitor is found by the quick ways, whatever the other monitor shows.
    #[test]
    fn several_pictures_are_searched_together() {
        let uri = "otpauth://totp/Cloud:me?secret=JBSWY3DPEHPK3PXP&issuer=Cloud";
        let empty = GrayImage::from_pixel(640, 480, image::Luma([255]));
        let other = qr("https://example.com", 5, false);
        for with_code in [qr(uri, 5, false), styled_qr(uri, 5, true)] {
            let found = find_qr_codes_in(&[empty.clone(), other.clone(), with_code]);
            assert_eq!(accounts_from_codes(&found).unwrap().accounts.len(), 1);
        }
        assert!(find_qr_codes_in(&[]).is_empty());
        assert!(accounts_from_codes(&find_qr_codes_in(&[empty, other])).is_err());
    }

    #[test]
    fn a_picture_twice_the_size_keeps_its_levels() {
        let flat = twice_the_size(&GrayImage::from_pixel(3, 2, image::Luma([200])));
        assert_eq!((flat.width(), flat.height()), (6, 4));
        assert!(flat.pixels().all(|p| p.0[0] == 200));
        let edge = twice_the_size(&GrayImage::from_fn(2, 1, |x, _| image::Luma([if x == 0 { 0 } else { 255 }])));
        assert_eq!(edge.as_raw()[..4], [0, 64, 191, 255]);
        assert_eq!(twice_the_size(&GrayImage::new(0, 0)).len(), 0);
    }

    #[test]
    fn reads_normal_and_dark_mode_qr_codes() {
        let uri = "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub";
        for (scale, invert) in [(5, false), (5, true), (3, false)] {
            let got = accounts_from_codes(&find_qr_codes(&qr(uri, scale, invert))).unwrap();
            assert_eq!(got.accounts[0].issuer, "GitHub", "scale {scale} invert {invert}");
        }
    }

    /// Like a cropped screenshot: a long link, 3 to 4 pixels per square, soft edges.
    #[test]
    fn reads_small_blurry_codes_that_fill_the_image() {
        let secret = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".repeat(2);
        let sharp = qr(&format!("otpauth://totp/GitHub:me@example.com?secret={secret}&issuer=GitHub"), 8, false);
        let (w, h) = (sharp.width() - 300, sharp.height() - 200);
        let sharp = image::imageops::crop_imm(&sharp, 150, 100, w, h).to_image();
        for tenths in [25, 28, 33, 36, 40, 45, 50] {
            let size = w * tenths / 80;
            let mut small = image::imageops::resize(&sharp, size, size, image::imageops::FilterType::Triangle);
            let got = accounts_from_codes(&find_qr_codes(&small));
            assert!(got.is_ok(), "{tenths} tenths of a pixel per square");
            image::imageops::invert(&mut small);
            assert!(accounts_from_codes(&find_qr_codes(&small)).is_ok(), "{tenths} tenths, inverted");
        }
    }

    /// A 2FA code must be found even when another code on screen is easier to read.
    #[test]
    fn unrelated_codes_do_not_hide_a_setup_code() {
        let mut screen = qr("https://example.com", 5, false);
        let mut faint = qr("otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP", 5, false);
        // Too light for the first cut-off.
        faint.pixels_mut().for_each(|p| p.0[0] = if p.0[0] == 0 { 150 } else { 255 });
        let mut both = GrayImage::from_pixel(screen.width() + faint.width(), faint.height(), image::Luma([255]));
        image::imageops::replace(&mut both, &screen, 0, 0);
        image::imageops::replace(&mut both, &faint, screen.width().into(), 0);
        assert_eq!(accounts_from_codes(&find_qr_codes(&both)).unwrap().accounts[0].issuer, "GitHub");
        screen.pixels_mut().for_each(|p| p.0[0] = 255);
        assert!(find_qr_codes(&screen).is_empty());
    }

    #[test]
    fn unrelated_or_missing_qr_codes_are_errors() {
        assert!(accounts_from_codes(&find_qr_codes(&qr("https://example.com", 5, false))).is_err());
        assert!(accounts_from_codes(&find_qr_codes(&GrayImage::new(200, 200))).is_err());
    }
}
