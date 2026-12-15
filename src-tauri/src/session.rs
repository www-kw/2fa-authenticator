//! Locked/unlocked state and every operation on the vault. No Tauri types here,
//! so all of it can be tested directly.

use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

use crate::{
    backup_codes::{self, BackupCode},
    error::{Error, Result},
    import::Imported,
    otp::{clean_name, random_id, Account},
    vault::{self, KdfCost, Settings, VaultData, VaultKey},
};

pub const MIN_PASSWORD_CHARS: usize = 12;

struct Unlocked {
    key: VaultKey,
    data: VaultData,
    /// Scanned accounts waiting for the user to confirm them.
    pending: Vec<Account>,
    last_activity: Instant,
}

pub struct Session {
    path: PathBuf,
    cost: KdfCost,
    unlocked: Option<Unlocked>,
}

/// What the interface sees. Deliberately has no secret key or backup code.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeView {
    id: String,
    issuer: String,
    label: String,
    code: String,
    period: u64,
    expires_at: u64,
    backup_codes: usize,
    backup_codes_unused: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingView {
    index: usize,
    issuer: String,
    label: String,
    duplicate: bool,
    /// Backup codes that confirming would add.
    new_backup_codes: usize,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct ImportResult {
    /// New accounts.
    pub added: usize,
    /// Existing accounts that gained backup codes.
    pub updated: usize,
}

#[derive(Serialize)]
pub struct ImportView {
    accounts: Vec<PendingView>,
    notes: Vec<String>,
}

pub fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn check_password(password: &str) -> Result<()> {
    if password.chars().count() < MIN_PASSWORD_CHARS {
        return Err(Error::WeakPassword(MIN_PASSWORD_CHARS));
    }
    Ok(())
}

impl Session {
    pub fn new(path: PathBuf) -> Self {
        Self { path, cost: KdfCost::DEFAULT, unlocked: None }
    }

    pub fn vault_exists(&self) -> bool {
        // If we cannot tell, say yes: offering to create a vault would be worse.
        self.path.try_exists().unwrap_or(true)
    }

    pub fn is_unlocked(&self) -> bool {
        self.unlocked.is_some()
    }

    fn unlocked(&self) -> Result<&Unlocked> {
        self.unlocked.as_ref().ok_or(Error::Locked)
    }

    /// For actions the user takes, so it also resets the auto-lock timer.
    fn unlocked_mut(&mut self) -> Result<&mut Unlocked> {
        let state = self.unlocked.as_mut().ok_or(Error::Locked)?;
        state.last_activity = Instant::now();
        Ok(state)
    }

    pub fn create(&mut self, password: &str) -> Result<()> {
        if self.vault_exists() {
            return Err(Error::VaultExists);
        }
        check_password(password)?;
        let key = VaultKey::create(password, self.cost)?;
        let data = VaultData::default();
        vault::write_atomic(&self.path, &key.seal(&data)?)?;
        self.set_unlocked(key, data);
        Ok(())
    }

    pub fn unlock(&mut self, password: &str) -> Result<()> {
        if !self.vault_exists() {
            return Err(Error::NoVault);
        }
        let (key, data) = vault::open(&vault::read(&self.path)?, password)?;
        self.set_unlocked(key, data);
        Ok(())
    }

    fn set_unlocked(&mut self, key: VaultKey, data: VaultData) {
        self.unlocked = Some(Unlocked { key, data, pending: vec![], last_activity: Instant::now() });
    }

    /// Returns whether anything was actually locked. Dropping the state wipes it.
    pub fn lock(&mut self) -> bool {
        self.unlocked.take().is_some()
    }

    pub fn touch(&mut self) -> Result<()> {
        self.unlocked_mut().map(|_| ())
    }

    pub fn lock_if_idle(&mut self, now: Instant) -> bool {
        let idle = self.unlocked.as_ref().is_some_and(|s| {
            let limit = Duration::from_secs(u64::from(s.data.settings.auto_lock_minutes) * 60);
            now.saturating_duration_since(s.last_activity) >= limit
        });
        idle && self.lock()
    }

    /// Applies a change to a copy and saves it before keeping it, so memory and
    /// disk cannot disagree if the save fails.
    fn change<T>(&mut self, edit: impl FnOnce(&mut VaultData) -> Result<T>) -> Result<T> {
        let path = self.path.clone();
        let state = self.unlocked_mut()?;
        let mut data = state.data.clone();
        let out = edit(&mut data)?;
        data.accounts.sort_by_cached_key(|a| (a.issuer.to_lowercase(), a.label.to_lowercase()));
        vault::write_atomic(&path, &state.key.seal(&data)?)?;
        state.data = data;
        Ok(out)
    }

    pub fn codes(&self, now: u64) -> Result<Vec<CodeView>> {
        let view = |a: &Account| CodeView {
            id: a.id.clone(),
            issuer: a.issuer.clone(),
            label: a.label.clone(),
            code: a.code_at(now),
            period: a.period,
            expires_at: a.expires_at(now),
            backup_codes: a.backup_codes.len(),
            backup_codes_unused: a.backup_codes.iter().filter(|c| !c.used).count(),
        };
        Ok(self.unlocked()?.data.accounts.iter().map(view).collect())
    }

    pub fn code(&mut self, id: &str, now: u64) -> Result<String> {
        let state = self.unlocked_mut()?;
        state.data.accounts.iter().find(|a| a.id == id).map(|a| a.code_at(now)).ok_or(Error::NotFound)
    }

    pub fn add(&mut self, account: Account) -> Result<()> {
        self.change(|data| {
            if let Some(old) = data.accounts.iter().find(|a| a.same_codes_as(&account)) {
                let name = if old.issuer.is_empty() { &old.label } else { &old.issuer };
                return Err(Error::invalid(format!("That key is already saved as \"{name}\".")));
            }
            data.accounts.push(account);
            Ok(())
        })
    }

    pub fn rename(&mut self, id: &str, issuer: &str, label: &str) -> Result<()> {
        let (issuer, label) = (clean_name(issuer), clean_name(label));
        if issuer.is_empty() && label.is_empty() {
            return Err(Error::invalid("Enter a service or account name."));
        }
        self.change(|data| {
            let account = data.accounts.iter_mut().find(|a| a.id == id).ok_or(Error::NotFound)?;
            account.issuer = issuer;
            account.label = label;
            Ok(())
        })
    }

    pub fn delete(&mut self, id: &str) -> Result<()> {
        self.change(|data| {
            let before = data.accounts.len();
            data.accounts.retain(|a| a.id != id);
            if data.accounts.len() == before {
                return Err(Error::NotFound);
            }
            Ok(())
        })
    }

    pub fn backup_codes(&mut self, id: &str) -> Result<Vec<BackupCode>> {
        let state = self.unlocked_mut()?;
        state.data.accounts.iter().find(|a| a.id == id).map(|a| a.backup_codes.clone()).ok_or(Error::NotFound)
    }

    fn change_backup_codes<T>(&mut self, id: &str, edit: impl FnOnce(&mut Vec<BackupCode>) -> Result<T>) -> Result<T> {
        self.change(|data| {
            let account = data.accounts.iter_mut().find(|a| a.id == id).ok_or(Error::NotFound)?;
            edit(&mut account.backup_codes)
        })
    }

    /// With `replace`, the old codes are dropped, for when a service issues a new set.
    pub fn add_backup_codes(&mut self, id: &str, codes: &[BackupCode], replace: bool) -> Result<()> {
        self.change_backup_codes(id, |saved| {
            if replace {
                saved.clear();
            }
            if backup_codes::merge(saved, codes)? == 0 {
                return Err(Error::invalid("Those codes are already saved."));
            }
            Ok(())
        })
    }

    pub fn set_backup_code_used(&mut self, id: &str, code: &str, used: bool) -> Result<()> {
        self.change_backup_codes(id, |saved| {
            saved.iter_mut().find(|c| c.code.as_str() == code).ok_or(Error::NoBackupCode)?.used = used;
            Ok(())
        })
    }

    pub fn delete_backup_code(&mut self, id: &str, code: &str) -> Result<()> {
        self.change_backup_codes(id, |saved| {
            let at = saved.iter().position(|c| c.code.as_str() == code).ok_or(Error::NoBackupCode)?;
            saved.remove(at);
            Ok(())
        })
    }

    /// Holds accounts here and returns only their names for review.
    pub fn stage(&mut self, imported: Imported) -> Result<ImportView> {
        let state = self.unlocked_mut()?;
        let mut pending: Vec<Account> = vec![];
        for account in imported.accounts {
            if !pending.iter().any(|p| p.same_codes_as(&account)) {
                pending.push(account);
            }
        }
        let accounts = pending
            .iter()
            .enumerate()
            .map(|(index, a)| {
                let saved = state.data.accounts.iter().find(|b| b.same_codes_as(a));
                let saved_codes = saved.map_or(&[][..], |b| &b.backup_codes);
                PendingView {
                    index,
                    issuer: a.issuer.clone(),
                    label: a.label.clone(),
                    duplicate: saved.is_some(),
                    new_backup_codes: backup_codes::missing(saved_codes, &a.backup_codes).count(),
                }
            })
            .collect();
        state.pending = pending;
        Ok(ImportView { accounts, notes: imported.notes })
    }

    pub fn confirm_import(&mut self, selected: &[usize]) -> Result<ImportResult> {
        let state = self.unlocked_mut()?;
        let chosen: Vec<Account> =
            state.pending.iter().enumerate().filter(|(i, _)| selected.contains(i)).map(|(_, a)| a.clone()).collect();
        let result = self.change(|data| {
            let mut result = ImportResult { added: 0, updated: 0 };
            for mut account in chosen {
                if let Some(saved) = data.accounts.iter_mut().find(|a| a.same_codes_as(&account)) {
                    if backup_codes::merge(&mut saved.backup_codes, &account.backup_codes)? > 0 {
                        result.updated += 1;
                    }
                    continue;
                }
                // A restored backup can carry an id that is already in use.
                account.id = random_id()?;
                data.accounts.push(account);
                result.added += 1;
            }
            Ok(result)
        })?;
        self.cancel_import();
        Ok(result)
    }

    pub fn cancel_import(&mut self) {
        if let Some(state) = self.unlocked.as_mut() {
            state.pending.clear();
        }
    }

    pub fn settings(&self) -> Result<Settings> {
        Ok(self.unlocked()?.data.settings)
    }

    pub fn set_settings(&mut self, settings: Settings) -> Result<()> {
        let settings = settings.check()?;
        self.change(|data| {
            data.settings = settings;
            Ok(())
        })
    }

    pub fn change_password(&mut self, current: &str, new: &str) -> Result<()> {
        self.unlocked()?;
        check_password(new)?;
        // Checked against the file, so an unattended unlocked app is not enough.
        vault::open(&vault::read(&self.path)?, current).map_err(|e| match e {
            Error::Decrypt => Error::invalid("The current password is wrong."),
            other => other,
        })?;
        let key = VaultKey::create(new, self.cost)?;
        let path = self.path.clone();
        let state = self.unlocked_mut()?;
        vault::write_atomic(&path, &key.seal(&state.data)?)?;
        state.key = key;
        Ok(())
    }

    /// Encrypts a backup under its own password and salt.
    pub fn export(&mut self, password: &str) -> Result<Vec<u8>> {
        let cost = self.cost;
        let state = self.unlocked_mut()?;
        check_password(password)?;
        VaultKey::create(password, cost)?.seal(&state.data)
    }

    /// Guards against saving a backup on top of the live vault.
    pub fn is_vault_path(&self, other: &Path) -> bool {
        match (self.path.canonicalize(), other.canonicalize()) {
            (Ok(a), Ok(b)) => a == b,
            _ => self.path == other,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        import::parse_uri,
        otp::{Algorithm, Secret},
    };

    const PW: &str = "a long test password";

    fn session(dir: &tempfile::TempDir) -> Session {
        let mut s = Session::new(dir.path().join("vault.2fa"));
        s.cost = KdfCost { memory_kib: 64, passes: 1, lanes: 1 };
        s
    }

    fn account(issuer: &str, key: &[u8]) -> Account {
        Account::new(issuer, "me", Secret::from_bytes(key.to_vec()).unwrap(), Algorithm::Sha1, 6, 30).unwrap()
    }

    #[test]
    fn accounts_survive_lock_and_unlock() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.add(account("Zed", b"key-one")).unwrap();
        s.add(account("alpha", b"key-two")).unwrap();
        assert!(s.lock());
        assert!(matches!(s.codes(0), Err(Error::Locked)));
        assert!(matches!(s.unlock("not the password"), Err(Error::Decrypt)));
        assert!(!s.is_unlocked());
        let mut s = session(&dir);
        s.unlock(PW).unwrap();
        let names: Vec<_> = s.codes(0).unwrap().into_iter().map(|c| c.issuer).collect();
        assert_eq!(names, ["alpha", "Zed"]);
    }

    #[test]
    fn an_existing_vault_is_never_replaced() {
        let dir = tempfile::tempdir().unwrap();
        session(&dir).create(PW).unwrap();
        assert!(matches!(session(&dir).create(PW), Err(Error::VaultExists)));
    }

    #[test]
    fn short_passwords_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(session(&dir).create("short"), Err(Error::WeakPassword(_))));
    }

    #[test]
    fn everything_needs_an_unlocked_vault() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.lock();
        assert!(matches!(s.code("x", 0), Err(Error::Locked)));
        assert!(matches!(s.add(account("a", b"k")), Err(Error::Locked)));
        assert!(matches!(s.delete("x"), Err(Error::Locked)));
        assert!(matches!(s.export(PW), Err(Error::Locked)));
        assert!(matches!(s.change_password(PW, PW), Err(Error::Locked)));
        assert!(matches!(s.confirm_import(&[0]), Err(Error::Locked)));
    }

    #[test]
    fn locks_only_after_the_idle_limit() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        let now = Instant::now();
        assert!(!s.lock_if_idle(now + Duration::from_secs(290)));
        assert!(s.lock_if_idle(now + Duration::from_secs(301)));
        assert!(!s.is_unlocked());
    }

    #[test]
    fn password_change_retires_the_old_one() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.add(account("a", b"k")).unwrap();
        assert!(s.change_password("wrong password!", "another password").is_err());
        s.change_password(PW, "another password").unwrap();
        s.lock();
        assert!(s.unlock(PW).is_err());
        s.unlock("another password").unwrap();
        assert_eq!(s.codes(0).unwrap().len(), 1);
    }

    #[test]
    fn backup_restores_into_another_vault_without_duplicates() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut a = session(&one);
        a.create(PW).unwrap();
        a.add(account("shared", b"k1")).unwrap();
        a.add(account("extra", b"k2")).unwrap();
        let backup = a.export("the backup password").unwrap();
        assert!(vault::open(&backup, PW).is_err());

        let mut b = session(&two);
        b.create("a different password").unwrap();
        b.add(account("shared", b"k1")).unwrap();
        let (_, data) = vault::open(&backup, "the backup password").unwrap();
        let view = b.stage(Imported { accounts: data.accounts, notes: vec![] }).unwrap();
        assert_eq!(view.accounts.iter().filter(|p| p.duplicate).count(), 1);
        assert_eq!(b.confirm_import(&[0, 1]).unwrap(), ImportResult { added: 1, updated: 0 });
        assert_eq!(b.codes(59).unwrap().len(), 2);
    }

    #[test]
    fn views_never_contain_the_secret() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        let uri = "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP";
        let staged = serde_json::to_string(&s.stage(parse_uri(uri).unwrap()).unwrap()).unwrap();
        s.confirm_import(&[0]).unwrap();
        let id = s.codes(0).unwrap()[0].id.clone();
        s.add_backup_codes(&id, &backup_codes::parse("rescue-1234").unwrap(), false).unwrap();
        let codes = serde_json::to_string(&s.codes(0).unwrap()).unwrap();
        assert!(codes.contains("\"backupCodes\":1"));
        for json in [staged, codes] {
            assert!(json.contains("GitHub") && !json.contains("JBSWY3DP") && !json.contains("secret"));
            assert!(!json.contains("rescue"));
        }
    }

    #[test]
    fn backup_codes_are_saved_marked_replaced_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.add(account("a", b"k")).unwrap();
        let id = s.codes(0).unwrap()[0].id.clone();
        s.add_backup_codes(&id, &backup_codes::parse("one\ntwo").unwrap(), false).unwrap();
        s.set_backup_code_used(&id, "one", true).unwrap();
        s.lock();
        assert!(matches!(s.backup_codes(&id), Err(Error::Locked)));
        s.unlock(PW).unwrap();

        let saved = s.backup_codes(&id).unwrap();
        assert!(saved.len() == 2 && saved[0].used && !saved[1].used);
        let view = &s.codes(0).unwrap()[0];
        assert_eq!((view.backup_codes, view.backup_codes_unused), (2, 1));
        assert!(s.add_backup_codes(&id, &backup_codes::parse("two").unwrap(), false).is_err());
        assert!(s.delete_backup_code(&id, "missing").is_err());
        assert!(s.backup_codes("wrong id").is_err());

        s.delete_backup_code(&id, "two").unwrap();
        s.add_backup_codes(&id, &backup_codes::parse("new").unwrap(), true).unwrap();
        let saved = s.backup_codes(&id).unwrap();
        assert!(saved.len() == 1 && saved[0].code.as_str() == "new");
    }

    /// Restoring must not quietly skip backup codes for an account already here.
    #[test]
    fn restore_offers_backup_codes_missing_from_an_existing_account() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut a = session(&one);
        a.create(PW).unwrap();
        a.add(account("shared", b"k1")).unwrap();
        let id = a.codes(0).unwrap()[0].id.clone();
        a.add_backup_codes(&id, &backup_codes::parse("x1\nx2").unwrap(), false).unwrap();
        let (_, data) = vault::open(&a.export("the backup password").unwrap(), "the backup password").unwrap();

        let mut b = session(&two);
        b.create(PW).unwrap();
        b.add(account("shared", b"k1")).unwrap();
        let id = b.codes(0).unwrap()[0].id.clone();
        b.add_backup_codes(&id, &backup_codes::parse("x1").unwrap(), false).unwrap();
        b.set_backup_code_used(&id, "x1", true).unwrap();

        let view = b.stage(Imported { accounts: data.accounts.clone(), notes: vec![] }).unwrap();
        assert!(view.accounts[0].duplicate && view.accounts[0].new_backup_codes == 1);
        assert_eq!(b.confirm_import(&[0]).unwrap(), ImportResult { added: 0, updated: 1 });
        let saved = b.backup_codes(&id).unwrap();
        assert!(saved.len() == 2 && saved[0].used && !saved[1].used);
        let view = b.stage(Imported { accounts: data.accounts, notes: vec![] }).unwrap();
        assert_eq!(view.accounts[0].new_backup_codes, 0);
    }

    #[test]
    fn failed_save_leaves_state_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        // A non-empty directory in the way makes the final rename fail.
        std::fs::remove_file(&s.path).unwrap();
        std::fs::create_dir(&s.path).unwrap();
        std::fs::write(s.path.join("x"), b"x").unwrap();
        assert!(s.add(account("a", b"k")).is_err());
        assert_eq!(s.codes(0).unwrap().len(), 0);
    }
}
