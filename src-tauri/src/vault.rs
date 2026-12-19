//! Encrypted file format, used for both the vault and backups.
//!
//! ```text
//! magic     8  "2FAVAULT"
//! version   1  5 (1 to 4 are still readable)
//! m_cost    4  Argon2id memory in KiB, little endian
//! t_cost    4  Argon2id passes
//! p_cost    4  Argon2id lanes
//! salt     16
//! nonce    24  fresh random value on every save
//! body      n  XChaCha20-Poly1305(JSON), with every byte above as AAD
//! ```
//!
//! Version 2 added backup codes, version 3 folders and manual order, version 4
//! chosen logos and version 5 favourites. The layout is the same, but older
//! copies of the app would drop what they do not know when saving, so they have
//! to refuse newer files.

use std::{fs, io::Write, path::Path};

use argon2::{Algorithm as ArgonAlgorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, Payload},
    KeyInit, XChaCha20Poly1305, XNonce,
};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::{
    error::{Error, Result},
    logo::Logo,
    otp::{random_bytes, random_id, Account},
};

const MAGIC: &[u8; 8] = b"2FAVAULT";
const VERSION: u8 = 5;
const OLDEST_READABLE_VERSION: u8 = 1;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 24;
const PREFIX_LEN: usize = 8 + 1 + 12 + SALT_LEN;
const HEADER_LEN: usize = PREFIX_LEN + NONCE_LEN;
const MAX_FILE_LEN: u64 = 32 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KdfCost {
    pub memory_kib: u32,
    pub passes: u32,
    pub lanes: u32,
}

impl KdfCost {
    pub const DEFAULT: Self = Self { memory_kib: 128 * 1024, passes: 3, lanes: 1 };

    /// Bounds what an untrusted header can make us allocate or compute.
    fn check(self) -> Result<Self> {
        let ok = (8..=1024 * 1024).contains(&self.memory_kib)
            && (1..=20).contains(&self.passes)
            && (1..=8).contains(&self.lanes);
        ok.then_some(self).ok_or(Error::Format)
    }
}

/// How the interface lays out the accounts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListView {
    #[default]
    Standard,
    Compact,
    Grid,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub auto_lock_minutes: u32,
    pub clipboard_seconds: u32,
    #[serde(default)]
    pub list_view: ListView,
    /// Vaults saved before this existed have it on.
    #[serde(default = "yes")]
    pub check_updates: bool,
    /// Whether the Favourites section on the home page is folded away.
    #[serde(default)]
    pub favourites_collapsed: bool,
}

fn yes() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            auto_lock_minutes: 5,
            clipboard_seconds: 20,
            list_view: ListView::default(),
            check_updates: true,
            favourites_collapsed: false,
        }
    }
}

impl Settings {
    pub fn check(self) -> Result<Self> {
        if !(1..=60).contains(&self.auto_lock_minutes) || !(5..=120).contains(&self.clipboard_seconds) {
            return Err(Error::invalid("That setting is out of range."));
        }
        Ok(self)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub collapsed: bool,
    /// Added in file version 4. Without one, a folder icon is shown.
    #[serde(default)]
    pub logo: Option<Logo>,
}

/// Folders and accounts are kept in the order they are shown.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct VaultData {
    #[serde(default)]
    pub settings: Settings,
    #[serde(default)]
    pub folders: Vec<Folder>,
    pub accounts: Vec<Account>,
}

/// A derived key plus the header fields needed to derive it again.
pub struct VaultKey {
    key: Zeroizing<[u8; 32]>,
    salt: [u8; SALT_LEN],
    cost: KdfCost,
}

impl VaultKey {
    pub fn create(password: &str, cost: KdfCost) -> Result<Self> {
        Self::derive(password, random_bytes()?, cost)
    }

    fn derive(password: &str, salt: [u8; SALT_LEN], cost: KdfCost) -> Result<Self> {
        let params = Params::new(cost.memory_kib, cost.passes, cost.lanes, Some(32)).map_err(|_| Error::Format)?;
        let mut key = Zeroizing::new([0u8; 32]);
        Argon2::new(ArgonAlgorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(password.as_bytes(), &salt, &mut key[..])
            .map_err(|_| Error::Platform("The key could not be derived.".into()))?;
        Ok(Self { key, salt, cost })
    }

    fn cipher(&self) -> XChaCha20Poly1305 {
        XChaCha20Poly1305::new_from_slice(&self.key[..]).expect("key is 32 bytes")
    }

    pub fn seal(&self, data: &VaultData) -> Result<Vec<u8>> {
        // Sized up front so growing the buffer does not leave plaintext copies behind.
        let logo = |logo: &Option<Logo>| logo.as_ref().map_or(0, Logo::stored_len);
        let accounts: usize = data.accounts.iter().map(|a| 4096 + a.backup_codes.len() * 1024 + logo(&a.logo)).sum();
        let folders: usize = data.folders.iter().map(|f| 1024 + logo(&f.logo)).sum();
        let mut plain = Zeroizing::new(Vec::with_capacity(1024 + accounts + folders));
        serde_json::to_writer(&mut *plain, data).map_err(|_| Error::Format)?;

        let nonce: [u8; NONCE_LEN] = random_bytes()?;
        let mut out = Vec::with_capacity(HEADER_LEN + plain.len() + 16);
        out.extend_from_slice(MAGIC);
        out.push(VERSION);
        for value in [self.cost.memory_kib, self.cost.passes, self.cost.lanes] {
            out.extend_from_slice(&value.to_le_bytes());
        }
        out.extend_from_slice(&self.salt);
        out.extend_from_slice(&nonce);
        let body = self
            .cipher()
            .encrypt(&XNonce::from(nonce), Payload { msg: &plain, aad: &out })
            .map_err(|_| Error::Platform("Encryption failed.".into()))?;
        out.extend_from_slice(&body);
        Ok(out)
    }
}

pub fn open(file: &[u8], password: &str) -> Result<(VaultKey, VaultData)> {
    if file.len() < HEADER_LEN || &file[..8] != MAGIC {
        return Err(Error::Format);
    }
    if !(OLDEST_READABLE_VERSION..=VERSION).contains(&file[8]) {
        return Err(Error::Version);
    }
    let word = |at: usize| u32::from_le_bytes(file[at..at + 4].try_into().expect("four bytes"));
    let cost = KdfCost { memory_kib: word(9), passes: word(13), lanes: word(17) }.check()?;
    let salt = file[21..PREFIX_LEN].try_into().expect("salt length");
    let nonce: [u8; NONCE_LEN] = file[PREFIX_LEN..HEADER_LEN].try_into().expect("nonce length");

    let key = VaultKey::derive(password, salt, cost)?;
    let plain = key
        .cipher()
        .decrypt(&XNonce::from(nonce), Payload { msg: &file[HEADER_LEN..], aad: &file[..HEADER_LEN] })
        .map(Zeroizing::new)
        .map_err(|_| Error::Decrypt)?;
    let data = serde_json::from_slice(&plain).map_err(|_| Error::Format)?;
    Ok((key, data))
}

pub fn read(path: &Path) -> Result<Vec<u8>> {
    if fs::metadata(path)?.len() > MAX_FILE_LEN {
        return Err(Error::invalid("That file is too large."));
    }
    Ok(fs::read(path)?)
}

/// Writes to a temporary file, flushes it to disk, then swaps it in, so a crash
/// leaves either the old file or the new one.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or_else(|| Error::invalid("That location cannot be used."))?;
    fs::create_dir_all(dir)?;
    let temp = dir.join(format!(".{}.tmp", random_id()?));
    let result = (|| {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    Ok(result?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::otp::{Algorithm, Secret};

    const FAST: KdfCost = KdfCost { memory_kib: 64, passes: 1, lanes: 1 };

    fn sealed() -> Vec<u8> {
        let secret = Secret::from_base32("JBSWY3DPEHPK3PXP").unwrap();
        let account = Account::new("GitHub", "me", secret, Algorithm::Sha1, 6, 30).unwrap();
        let data = VaultData { accounts: vec![account], ..Default::default() };
        VaultKey::create("correct horse", FAST).unwrap().seal(&data).unwrap()
    }

    #[test]
    fn round_trip() {
        let (_, data) = open(&sealed(), "correct horse").unwrap();
        assert_eq!(data.accounts[0].issuer, "GitHub");
        assert_eq!(data.accounts[0].secret, Secret::from_base32("JBSWY3DPEHPK3PXP").unwrap());
    }

    /// Written by the app before backup codes existed.
    const VERSION_1_FILE: &str = "MkZBVkFVTFQBQAAAAAEAAAABAAAAofKhmSQ5pwi9W3nENOb8CH9BxS9+12EEdeRgsfGkLdPp2FsA4LhgdP5j+AqE229VnU2gl3fOUjfsTWZf2CAtTVHTQRaU1TWG49gRAZkSPYo6wMc5AXQv9y0ZkN77xVr+HoXqh5ue4cDuRgih1o8XUSgKbnXXUdixHq+s0iT7AJPVmJqtILWsLhi2nUrOgCAXHtb+8K4iFJPle92bsaQAPiHeQMRXttfFVHBwoQk9lI2+A/M9ENHtg13V2giUIFWZFAC8XAf0qrPHTMuvlRPEpNaZ3I/qElMrbYHf/vmX+dIu7pJrOb0y1ncL/0uDnZkuCFj8pgvWDiowTrZ6aNFJOImBdFDsmQXFq7TiSA==";

    #[test]
    fn version_1_files_still_open_and_are_upgraded_on_save() {
        let file = data_encoding::BASE64.decode(VERSION_1_FILE.as_bytes()).unwrap();
        assert_eq!(file[8], 1);
        let (key, data) = open(&file, "correct horse").unwrap();
        assert_eq!(data.accounts[0].issuer, "GitHub");
        assert!(data.accounts[0].backup_codes.is_empty() && data.accounts[0].added_at.is_none());
        let saved = key.seal(&data).unwrap();
        assert_eq!(saved[8], VERSION);
        assert_eq!(open(&saved, "correct horse").unwrap().1.accounts.len(), 1);
    }

    /// Written by the app before folders existed.
    const VERSION_2_FILE: &str = "MkZBVkFVTFQCQAAAAAEAAAABAAAANILUMTNNKL4XprSelkSKW/RaSrorRsSao/QMoSTEdi6XkebkNvkY9CB2U7JxhDltpowKicBKCvhACJ2xJxNac5uHUImNWePN3JRKy50/Y+WtC1NSmjieLPKuKWhImz72q/j0X1MleYvB5waJWh6r8aT+hyQ56HOwQ6qOfX6+9tOTy+kaiDdnADddy9V1t2vsTeK5+Qfj+GL1PgBMPJ1HQprNFYPIisY1sdnFwPpgGUkI7+ZY0XphlGsafoR2cjyWY/HtpBQu86XQqGPuUZQl1QqPy/2u0tjuBMwnVc0T7LOtuCKLfw8iQki/fGuBiWrVihdI6DgspfUQaD+fFpZfbRi47zy+QFW5hF2sgmgAdkzg1CADgNh09UfYHYSrxFBKdG3lGwPp7LbRhAYAGU/uCfgpTpgLzsrOK8A3dpE6yr+oCwVAlPNYCfuo/BPlSfixi82MeTzJvcZ8DtLcWm1EHZHpwTNhKy68mVkd";

    #[test]
    fn version_2_files_still_open_with_their_backup_codes() {
        let file = data_encoding::BASE64.decode(VERSION_2_FILE.as_bytes()).unwrap();
        assert_eq!(file[8], 2);
        let (_, data) = open(&file, "correct horse").unwrap();
        let account = &data.accounts[0];
        assert_eq!((account.issuer.as_str(), account.backup_codes.len()), ("GitHub", 2));
        assert!(account.added_at.is_some() && account.folder_id.is_none() && data.folders.is_empty());
    }

    /// Written by the app before logos could be chosen.
    const VERSION_3_FILE: &str = "MkZBVkFVTFQDQAAAAAEAAAABAAAAjvxxuOetAYDnUdbfRsoAToCq/EKKYAtdVq8g8GpBsrfGBqB5efXvTlqsWNNV673KmrB5UpFp0RCJJXamXaXKKMs00pyyFEqP+SUZBb/ueTRu8LLcrR2fUrdPhTS0SXD8gHtbF6TwLqubwdq6r6QbIfxNZi6IoDsRMTuuF6CeMYwzSm61zZiq61gp3bperFv3xWWOBAoHaWsCBZIxjRGWNPbJBEzrkvtjew8+S3zLhuC3cgSeXylhJ/7NGvTC+09HBaEhvQZz++g0hzmH3ydFAKRQS10SVn9IegDDlf347ME3XM/swuz9e8qu1MGmF2AOJijug+yFhp4DQxDfOnwEnRcoOehOMWkYsh7YHJbwuEOEW7UwgyHjZVOiWmzz+Fc4WsjWm2u7xIXTXtwoRyMDzrP7nkm/BacYClmnTjblvx9IW3VoQnMy5MDQkDHf5VV+AIPURZng0HEXLJffS5+12Pm3ApcNwf3R0+LgRFIr58MmjLLrVwrv4Mm2OK+EnCSQA1e8f4zGHcpuKLHtppKJUeuo86ZEnxUuohruLHGNgzY8mLk=";

    #[test]
    fn version_3_files_still_open_with_their_folders_and_settings() {
        let file = data_encoding::BASE64.decode(VERSION_3_FILE.as_bytes()).unwrap();
        assert_eq!(file[8], 3);
        let (key, data) = open(&file, "correct horse").unwrap();
        let (account, folder) = (&data.accounts[0], &data.folders[0]);
        assert_eq!((account.issuer.as_str(), account.folder_id.as_deref()), ("GitHub", Some(folder.id.as_str())));
        assert!(folder.name == "Work" && folder.collapsed && folder.logo.is_none() && account.logo.is_none());
        assert_eq!((data.settings.list_view, data.settings.check_updates), (ListView::Grid, false));
        assert_eq!(key.seal(&data).unwrap()[8], VERSION);
    }

    /// Written by the app before favourites existed.
    const VERSION_4_FILE: &str = "MkZBVkFVTFQEQAAAAAEAAAABAAAAMIiK32CKgDOVurh+GCM6TwoTyA36gSxr2H2Y3KBRloNnoyxWPIR1G8CZ0yAW1rY9miYOhaReKfQvvZ0q4a0ZO4S1ZkHWRo2Z6HJ4tcI/KzSd2x4EuqFErGkAViYhN49GAGhOkpCzKde8n494NDAOmBf5YF9FUeZaCJR7lDYh8iHYwC8euyuV+m11b6weXm/1LSLD7zjrRHW9OM+NlEDGre2BjNApQ7Z3g1Oj8TSCuLvNZKFyKcEMOzt8FZF46/QjT3oPlhf8K0KBb8CH9Vh9M31uoLr9r/bzvE7fGQ4ZOO+vlHLkKYlUW9GTie5Pz3ofL35+gus1zIQrtHLSwl6v60lGzuWGxTgeiPS/C9o9z7M6haW+7obW8SCQ1dl4EHEl3vFVAGP+aM5wk0ilAGBHbaEPeRNGaSmdSSCxFl2wwZKVa7RV6k5g0Rd9myTS6fmTuEtoz5nCAb2/N5HNspCV5I1MMxIncH9fw4pcKZ+QJ9ypQYPZiC4vJV+0+W4LIjrETKn7ByuPhkBb/4hKcRRTXuiqa7RsiCgLZPNfdbp4+/RQvCMmsFNUoyEhcczILWmWw3dNul4CFRaF9ysjzpc3R3v8fgFEBum7ejmgLoLDGbJuXpEt+yFA2a9KJMU712SkoyAS9YYUKmIzauHa3scLHpq+Tx7mXzEY2FXZLw3v";

    #[test]
    fn version_4_files_still_open_with_their_logos() {
        let file = data_encoding::BASE64.decode(VERSION_4_FILE.as_bytes()).unwrap();
        assert_eq!(file[8], 4);
        let (key, data) = open(&file, "correct horse").unwrap();
        let (account, folder) = (&data.accounts[0], &data.folders[0]);
        assert_eq!((account.issuer.as_str(), account.folder_id.as_deref()), ("GitHub", Some(folder.id.as_str())));
        assert_eq!((&account.logo, &folder.logo), (&Some(Logo::Builtin("github".into())), &Some(Logo::Builtin("icon-home".into()))));
        assert!(!account.favourite);
        assert_eq!(key.seal(&data).unwrap()[8], VERSION);
    }

    #[test]
    fn favourites_are_saved() {
        let secret = || Secret::from_base32("JBSWY3DPEHPK3PXP").unwrap();
        let mut starred = Account::new("Example", "me", secret(), Algorithm::Sha1, 6, 30).unwrap();
        starred.favourite = true;
        let plain = Account::new("Other", "me", secret(), Algorithm::Sha1, 6, 30).unwrap();
        let data = VaultData { accounts: vec![starred, plain], ..Default::default() };
        let file = VaultKey::create("correct horse", FAST).unwrap().seal(&data).unwrap();
        let (_, opened) = open(&file, "correct horse").unwrap();
        assert_eq!((opened.accounts[0].favourite, opened.accounts[1].favourite), (true, false));
    }

    #[test]
    fn chosen_logos_are_saved() {
        let secret = Secret::from_base32("JBSWY3DPEHPK3PXP").unwrap();
        let mut account = Account::new("Example", "me", secret, Algorithm::Sha1, 6, 30).unwrap();
        account.logo = Some(Logo::Image("a".repeat(100_000)));
        let folder = Folder { id: "f".into(), name: "Work".into(), collapsed: false, logo: Some(Logo::Builtin("icon-home".into())) };
        let data = VaultData { folders: vec![folder], accounts: vec![account], ..Default::default() };
        let file = VaultKey::create("correct horse", FAST).unwrap().seal(&data).unwrap();
        let (_, opened) = open(&file, "correct horse").unwrap();
        assert_eq!(opened.accounts[0].logo, data.accounts[0].logo);
        assert_eq!(opened.folders[0].logo, Some(Logo::Builtin("icon-home".into())));
    }

    #[test]
    fn settings_saved_by_older_versions_get_the_defaults() {
        let old: Settings = serde_json::from_str(r#"{"autoLockMinutes":10,"clipboardSeconds":30}"#).unwrap();
        assert_eq!((old.auto_lock_minutes, old.list_view, old.check_updates), (10, ListView::Standard, true));
        assert!(!old.favourites_collapsed);
    }

    #[test]
    fn other_versions_are_refused() {
        for version in [0, VERSION + 1, 255] {
            let mut file = sealed();
            file[8] = version;
            assert!(matches!(open(&file, "correct horse"), Err(Error::Version)));
        }
    }

    #[test]
    fn wrong_password_fails() {
        assert!(matches!(open(&sealed(), "wrong horse"), Err(Error::Decrypt)));
    }

    #[test]
    fn any_changed_byte_is_detected() {
        let good = sealed();
        for i in 0..good.len() {
            let mut bad = good.clone();
            bad[i] ^= 1;
            // Flipping a high byte of the memory cost asks for up to 1 GiB; the
            // dedicated cost tests cover those fields.
            if (9..21).contains(&i) {
                continue;
            }
            assert!(open(&bad, "correct horse").is_err(), "byte {i}");
        }
        let mut cheaper = good.clone();
        cheaper[9..13].copy_from_slice(&32u32.to_le_bytes());
        assert!(matches!(open(&cheaper, "correct horse"), Err(Error::Decrypt)));
    }

    #[test]
    fn truncated_files_fail_cleanly() {
        let good = sealed();
        for len in 0..good.len() {
            assert!(open(&good[..len], "correct horse").is_err());
        }
    }

    #[test]
    fn hostile_kdf_costs_are_refused_before_allocating() {
        for at in [9, 13, 17] {
            let mut bad = sealed();
            bad[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
            assert!(matches!(open(&bad, "correct horse"), Err(Error::Format)));
        }
    }

    #[test]
    fn names_and_keys_are_not_visible_in_the_file() {
        let file = sealed();
        for needle in [&b"GitHub"[..], b"JBSWY3DPEHPK3PXP", b"Hello!"] {
            assert!(!file.windows(needle.len()).any(|w| w == needle));
        }
    }

    #[test]
    fn each_save_uses_a_new_nonce() {
        let key = VaultKey::create("correct horse", FAST).unwrap();
        let (a, b) = (key.seal(&VaultData::default()).unwrap(), key.seal(&VaultData::default()).unwrap());
        assert_ne!(a[PREFIX_LEN..HEADER_LEN], b[PREFIX_LEN..HEADER_LEN]);
    }

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("v");
        write_atomic(&path, b"one").unwrap();
        write_atomic(&path, b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }
}
