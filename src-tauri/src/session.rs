//! Locked/unlocked state and every operation on the vault. No Tauri types here,
//! so all of it can be tested directly.

use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

use crate::{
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

/// What the interface sees. Deliberately has no secret key.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeView {
    id: String,
    issuer: String,
    label: String,
    code: String,
    period: u64,
    expires_at: u64,
}

#[derive(Serialize)]
pub struct PendingView {
    index: usize,
    issuer: String,
    label: String,
    duplicate: bool,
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
            .map(|(index, a)| PendingView {
                index,
                issuer: a.issuer.clone(),
                label: a.label.clone(),
                duplicate: state.data.accounts.iter().any(|b| b.same_codes_as(a)),
            })
            .collect();
        state.pending = pending;
        Ok(ImportView { accounts, notes: imported.notes })
    }

    pub fn confirm_import(&mut self, selected: &[usize]) -> Result<usize> {
        let state = self.unlocked_mut()?;
        let chosen: Vec<Account> =
            state.pending.iter().enumerate().filter(|(i, _)| selected.contains(i)).map(|(_, a)| a.clone()).collect();
        let added = self.change(|data| {
            let before = data.accounts.len();
            for mut account in chosen {
                if data.accounts.iter().any(|a| a.same_codes_as(&account)) {
                    continue;
                }
                // A restored backup can carry an id that is already in use.
                account.id = random_id()?;
                data.accounts.push(account);
            }
            Ok(data.accounts.len() - before)
        })?;
        self.cancel_import();
        Ok(added)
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
        assert_eq!(b.confirm_import(&[0, 1]).unwrap(), 1);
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
        let codes = serde_json::to_string(&s.codes(0).unwrap()).unwrap();
        for json in [staged, codes] {
            assert!(json.contains("GitHub") && !json.contains("JBSWY3DP") && !json.contains("secret"));
        }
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
