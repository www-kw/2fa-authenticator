//! One-time codes a service gives out for signing in without the authenticator.

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::{
    error::{Error, Result},
    otp::clean_name,
};

const MAX_CODES: usize = 100;
const MAX_CODE_CHARS: usize = 200;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupCode {
    pub code: Zeroizing<String>,
    #[serde(default)]
    pub used: bool,
}

impl std::fmt::Debug for BackupCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("BackupCode(<redacted>)")
    }
}

/// Splits pasted text into codes: one per line, or separated by commas,
/// semicolons or tabs. Spaces stay, because some services print "1234 5678".
pub fn parse(text: &str) -> Result<Vec<BackupCode>> {
    let mut codes = vec![];
    for part in text.split(['\n', '\r', ',', ';', '\t']) {
        let code = Zeroizing::new(clean_name(strip_list_marker(part.trim())));
        if code.is_empty() {
            continue;
        }
        if part.trim().chars().count() > MAX_CODE_CHARS {
            return Err(Error::invalid("One of those codes is too long. Put each code on its own line."));
        }
        codes.push(BackupCode { code, used: false });
    }
    if codes.is_empty() {
        return Err(Error::invalid("Enter at least one backup code."));
    }
    Ok(codes)
}

/// Removes "1. ", "2) ", "- ", "* " and similar from the start of a line.
fn strip_list_marker(line: &str) -> &str {
    let rest = line.trim_start_matches(|c: char| c.is_ascii_digit());
    let number_len = line.len() - rest.len();
    let after = if (1..=2).contains(&number_len) {
        rest.strip_prefix(['.', ')'])
    } else if number_len == 0 {
        line.strip_prefix(['-', '*', '•'])
    } else {
        None
    };
    match after {
        Some(after) if after.starts_with(char::is_whitespace) => after.trim_start(),
        _ => line,
    }
}

/// Codes in `incoming` that are not in `existing` yet.
pub fn missing<'a>(existing: &'a [BackupCode], incoming: &'a [BackupCode]) -> impl Iterator<Item = &'a BackupCode> {
    incoming.iter().filter(|new| !existing.iter().any(|old| old.code == new.code))
}

/// Adds only codes not already there, keeping which ones are marked as used.
/// Returns how many were added.
pub fn merge(existing: &mut Vec<BackupCode>, incoming: &[BackupCode]) -> Result<usize> {
    let before = existing.len();
    for code in incoming {
        if !existing.iter().any(|old| old.code == code.code) {
            existing.push(code.clone());
        }
    }
    if existing.len() > MAX_CODES {
        return Err(Error::invalid(format!("An account can hold up to {MAX_CODES} backup codes.")));
    }
    Ok(existing.len() - before)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(input: &str) -> Vec<String> {
        parse(input).unwrap().iter().map(|c| c.code.to_string()).collect()
    }

    #[test]
    fn reads_the_layouts_sites_use() {
        assert_eq!(texts("abcde-12345\r\nfghij-67890\r\n\r\n"), ["abcde-12345", "fghij-67890"]);
        assert_eq!(texts("1. 1234 5678\t 6. 8765 4321\n10) 1111 2222"), ["1234 5678", "8765 4321", "1111 2222"]);
        assert_eq!(texts("- aaaa1111\n* bbbb2222\n• cccc3333"), ["aaaa1111", "bbbb2222", "cccc3333"]);
        assert_eq!(texts("11112222, 33334444;55556666"), ["11112222", "33334444", "55556666"]);
    }

    #[test]
    fn does_not_damage_codes_that_look_like_list_markers() {
        for code in ["12 345 678", "12.345", "12345678", "-abc", "123. 456"] {
            assert_eq!(texts(code), [code]);
        }
    }

    #[test]
    fn refuses_empty_and_oversized_input() {
        assert!(parse(" \n ,; ").is_err());
        assert!(parse(&"x".repeat(MAX_CODE_CHARS + 1)).is_err());
    }

    #[test]
    fn merging_keeps_used_marks_and_limits_the_total() {
        let mut codes = parse("a1\nb2").unwrap();
        codes[0].used = true;
        assert_eq!(merge(&mut codes, &parse("a1\nc3\nc3").unwrap()).unwrap(), 1);
        assert_eq!(codes.len(), 3);
        assert!(codes[0].used && !codes[2].used);
        let many = (0..MAX_CODES).map(|n| format!("code{n}\n")).collect::<String>();
        assert!(merge(&mut codes, &parse(&many).unwrap()).is_err());
    }

    #[test]
    fn debug_output_hides_codes() {
        assert!(!format!("{:?}", parse("topsecret").unwrap()).contains("topsecret"));
    }
}
