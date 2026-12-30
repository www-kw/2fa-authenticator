//! Locked/unlocked state and every operation on the vault. No Tauri types here,
//! so all of it can be tested directly.

use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::{
    backup_codes::{self, BackupCode},
    error::{Error, Result},
    import::{otp_uri, Imported},
    logo::Logo,
    otp::{clean_name, random_id, Account, Algorithm},
    vault::{self, Folder, KdfCost, ListView, Settings, VaultData, VaultKey},
};

pub const MIN_PASSWORD_CHARS: usize = 12;
const MAX_FOLDERS: usize = 100;

struct Unlocked {
    key: VaultKey,
    data: VaultData,
    /// Scanned accounts waiting for the user to confirm them.
    pending: Imported,
    last_activity: Instant,
}

pub struct Session {
    path: PathBuf,
    cost: KdfCost,
    unlocked: Option<Unlocked>,
}

/// What the interface sees. Deliberately has no secret key or backup code.
/// Those leave only through `backup_codes` and `setup_link`, one account at
/// a time, when the user asks to see them.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeView {
    id: String,
    issuer: String,
    label: String,
    code: String,
    algorithm: Algorithm,
    period: u64,
    expires_at: u64,
    backup_codes: usize,
    backup_codes_unused: usize,
    added_at: Option<u64>,
    folder_id: Option<String>,
    logo: Option<Logo>,
    favourite: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultView {
    list_view: ListView,
    favourites_collapsed: bool,
    folders: Vec<Folder>,
    accounts: Vec<CodeView>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Placement {
    id: String,
    folder_id: Option<String>,
}

/// What a chosen logo belongs to.
#[derive(Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum LogoTarget {
    Account(String),
    Folder(String),
}

/// The complete order of folders and accounts, as shown.
#[derive(Deserialize)]
pub struct Layout {
    folders: Vec<String>,
    accounts: Vec<Placement>,
}

/// Puts `items` in the order of `ids`, which must name each one exactly once.
fn reorder<T>(items: &mut Vec<T>, ids: &[&String], id_of: impl Fn(&T) -> &String) -> Result<()> {
    let stale = || Error::invalid("The list changed while you were moving things. Try again.");
    if items.len() != ids.len() {
        return Err(stale());
    }
    let mut sorted = Vec::with_capacity(items.len());
    for id in ids {
        let at = items.iter().position(|item| id_of(item) == *id).ok_or_else(stale)?;
        sorted.push(items.remove(at));
    }
    *items = sorted;
    Ok(())
}

/// The id of the folder with the same name as `wanted`, which is created if needed.
fn folder_like(folders: &mut Vec<Folder>, wanted: &Folder) -> Result<String> {
    if let Some(found) = folders.iter().find(|f| f.name.to_lowercase() == wanted.name.to_lowercase()) {
        return Ok(found.id.clone());
    }
    let logo = wanted.logo.clone().filter(Logo::is_valid);
    let folder = Folder { id: random_id()?, name: clean_name(&wanted.name), collapsed: false, logo };
    let id = folder.id.clone();
    folders.push(folder);
    Ok(id)
}

fn folder_name(name: &str, others: &[Folder], own_id: Option<&str>) -> Result<String> {
    let name = clean_name(name);
    if name.is_empty() {
        return Err(Error::invalid("Enter a folder name."));
    }
    let taken = |f: &Folder| Some(f.id.as_str()) != own_id && f.name.to_lowercase() == name.to_lowercase();
    if others.iter().any(taken) {
        return Err(Error::invalid("There is already a folder with that name."));
    }
    Ok(name)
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
        self.unlocked = Some(Unlocked { key, data, pending: Imported::default(), last_activity: Instant::now() });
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
        vault::write_atomic(&path, &state.key.seal(&data)?)?;
        state.data = data;
        Ok(out)
    }

    pub fn view(&self, now: u64) -> Result<VaultView> {
        let view = |a: &Account| CodeView {
            id: a.id.clone(),
            issuer: a.issuer.clone(),
            label: a.label.clone(),
            code: a.code_at(now),
            algorithm: a.algorithm,
            period: a.period,
            expires_at: a.expires_at(now),
            backup_codes: a.backup_codes.len(),
            backup_codes_unused: a.backup_codes.iter().filter(|c| !c.used).count(),
            added_at: a.added_at,
            folder_id: a.folder_id.clone(),
            logo: a.logo.clone(),
            favourite: a.favourite,
        };
        let data = &self.unlocked()?.data;
        Ok(VaultView {
            list_view: data.settings.list_view,
            favourites_collapsed: data.settings.favourites_collapsed,
            folders: data.folders.clone(),
            accounts: data.accounts.iter().map(view).collect(),
        })
    }

    /// The accounts named are moved into the new folder. Without a logo it shows a folder icon.
    pub fn create_folder(&mut self, name: &str, accounts: &[String], logo: Option<Logo>) -> Result<()> {
        self.change(|data| {
            if data.folders.len() >= MAX_FOLDERS {
                return Err(Error::invalid(format!("You can have up to {MAX_FOLDERS} folders.")));
            }
            let name = folder_name(name, &data.folders, None)?;
            let id = random_id()?;
            for wanted in accounts {
                let account = data.accounts.iter_mut().find(|a| a.id == *wanted).ok_or(Error::NotFound)?;
                account.folder_id = Some(id.clone());
            }
            data.folders.push(Folder { id, name, collapsed: false, logo });
            Ok(())
        })
    }

    /// `None` goes back to the automatic logo.
    pub fn set_logo(&mut self, target: &LogoTarget, logo: Option<Logo>) -> Result<()> {
        self.change(|data| {
            let slot = match target {
                LogoTarget::Account(id) => &mut data.accounts.iter_mut().find(|a| a.id == *id).ok_or(Error::NotFound)?.logo,
                LogoTarget::Folder(id) => &mut data.folders.iter_mut().find(|f| f.id == *id).ok_or(Error::NoFolder)?.logo,
            };
            *slot = logo;
            Ok(())
        })
    }

    pub fn set_favourite(&mut self, id: &str, favourite: bool) -> Result<()> {
        self.change(|data| {
            data.accounts.iter_mut().find(|a| a.id == id).ok_or(Error::NotFound)?.favourite = favourite;
            Ok(())
        })
    }

    pub fn rename_folder(&mut self, id: &str, name: &str) -> Result<()> {
        self.change(|data| {
            let name = folder_name(name, &data.folders, Some(id))?;
            data.folders.iter_mut().find(|f| f.id == id).ok_or(Error::NoFolder)?.name = name;
            Ok(())
        })
    }

    pub fn set_folder_collapsed(&mut self, id: &str, collapsed: bool) -> Result<()> {
        self.change(|data| {
            data.folders.iter_mut().find(|f| f.id == id).ok_or(Error::NoFolder)?.collapsed = collapsed;
            Ok(())
        })
    }

    /// Removes only the folder. Its accounts stay, outside any folder.
    pub fn delete_folder(&mut self, id: &str) -> Result<()> {
        self.change(|data| {
            let at = data.folders.iter().position(|f| f.id == id).ok_or(Error::NoFolder)?;
            data.folders.remove(at);
            for account in data.accounts.iter_mut().filter(|a| a.folder_id.as_deref() == Some(id)) {
                account.folder_id = None;
            }
            Ok(())
        })
    }

    /// Saves a new order. Refuses anything that is not a rearrangement of what is
    /// there, so a mistake here can never lose an account.
    pub fn arrange(&mut self, layout: &Layout) -> Result<()> {
        self.change(|data| {
            reorder(&mut data.folders, &layout.folders.iter().collect::<Vec<_>>(), |f| &f.id)?;
            reorder(&mut data.accounts, &layout.accounts.iter().map(|p| &p.id).collect::<Vec<_>>(), |a| &a.id)?;
            for (account, placement) in data.accounts.iter_mut().zip(&layout.accounts) {
                if placement.folder_id.as_ref().is_some_and(|id| !data.folders.iter().any(|f| f.id == *id)) {
                    return Err(Error::NoFolder);
                }
                account.folder_id.clone_from(&placement.folder_id);
            }
            Ok(())
        })
    }

    /// The setup key as text, for the clipboard only.
    pub fn secret(&mut self, id: &str) -> Result<Zeroizing<String>> {
        let state = self.unlocked_mut()?;
        state.data.accounts.iter().find(|a| a.id == id).map(|a| a.secret.to_base32()).ok_or(Error::NotFound)
    }

    /// The link another authenticator app needs to add this account. It holds
    /// the secret key, and is only for drawing the QR code the user asked for.
    pub fn setup_link(&mut self, id: &str) -> Result<Zeroizing<String>> {
        let state = self.unlocked_mut()?;
        state.data.accounts.iter().find(|a| a.id == id).map(otp_uri).ok_or(Error::NotFound)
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
        state.pending = Imported { accounts: pending, folders: imported.folders, notes: vec![] };
        Ok(ImportView { accounts, notes: imported.notes })
    }

    pub fn confirm_import(&mut self, selected: &[usize]) -> Result<ImportResult> {
        let state = self.unlocked_mut()?;
        let chosen: Vec<Account> =
            state.pending.accounts.iter().enumerate().filter(|(i, _)| selected.contains(i)).map(|(_, a)| a.clone()).collect();
        let folders = state.pending.folders.clone();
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
                account.logo = account.logo.take().filter(Logo::is_valid);
                // Folder ids differ between vaults, so match on the name.
                account.folder_id = match folders.iter().find(|f| Some(&f.id) == account.folder_id.as_ref()) {
                    Some(wanted) => Some(folder_like(&mut data.folders, wanted)?),
                    None => None,
                };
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
            state.pending = Imported::default();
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
        otp::Secret,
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
        assert!(matches!(s.view(0), Err(Error::Locked)));
        assert!(matches!(s.unlock("not the password"), Err(Error::Decrypt)));
        assert!(!s.is_unlocked());
        let mut s = session(&dir);
        s.unlock(PW).unwrap();
        let names: Vec<_> = s.view(0).unwrap().accounts.into_iter().map(|c| c.issuer).collect();
        assert_eq!(names, ["Zed", "alpha"], "accounts keep the order they were added in");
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
        assert_eq!(s.view(0).unwrap().accounts.len(), 1);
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
        let view = b.stage(Imported { accounts: data.accounts, ..Default::default() }).unwrap();
        assert_eq!(view.accounts.iter().filter(|p| p.duplicate).count(), 1);
        assert_eq!(b.confirm_import(&[0, 1]).unwrap(), ImportResult { added: 1, updated: 0 });
        assert_eq!(b.view(59).unwrap().accounts.len(), 2);
    }

    #[test]
    fn views_never_contain_the_secret() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        let uri = "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP";
        let staged = serde_json::to_string(&s.stage(parse_uri(uri).unwrap()).unwrap()).unwrap();
        s.confirm_import(&[0]).unwrap();
        let id = s.view(0).unwrap().accounts[0].id.clone();
        s.add_backup_codes(&id, &backup_codes::parse("rescue-1234").unwrap(), false).unwrap();
        let codes = serde_json::to_string(&s.view(0).unwrap()).unwrap();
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
        let id = s.view(0).unwrap().accounts[0].id.clone();
        s.add_backup_codes(&id, &backup_codes::parse("one\ntwo").unwrap(), false).unwrap();
        s.set_backup_code_used(&id, "one", true).unwrap();
        s.lock();
        assert!(matches!(s.backup_codes(&id), Err(Error::Locked)));
        s.unlock(PW).unwrap();

        let saved = s.backup_codes(&id).unwrap();
        assert!(saved.len() == 2 && saved[0].used && !saved[1].used);
        let view = &s.view(0).unwrap().accounts[0];
        assert_eq!((view.backup_codes, view.backup_codes_unused), (2, 1));
        assert!(s.add_backup_codes(&id, &backup_codes::parse("two").unwrap(), false).is_err());
        assert!(s.delete_backup_code(&id, "missing").is_err());
        assert!(s.backup_codes("wrong id").is_err());

        s.delete_backup_code(&id, "two").unwrap();
        s.add_backup_codes(&id, &backup_codes::parse("new").unwrap(), true).unwrap();
        let saved = s.backup_codes(&id).unwrap();
        assert!(saved.len() == 1 && saved[0].code.as_str() == "new");
    }

    fn order(s: &Session) -> Vec<(String, Option<String>)> {
        let view = s.view(0).unwrap();
        let name_of = |id: &String| view.folders.iter().find(|f| f.id == *id).unwrap().name.clone();
        view.accounts.iter().map(|a| (a.issuer.clone(), a.folder_id.as_ref().map(name_of))).collect()
    }

    #[test]
    fn a_folder_can_start_with_a_logo() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.create_folder("Plain", &[], None).unwrap();
        s.create_folder("Work", &[], Some(Logo::Builtin("icon-briefcase".into()))).unwrap();
        let folders = s.view(0).unwrap().folders;
        assert_eq!(folders[0].logo, None);
        assert_eq!(folders[1].logo, Some(Logo::Builtin("icon-briefcase".into())));
        // Saved with the folder, not only kept in memory.
        s.lock();
        s.unlock(PW).unwrap();
        assert_eq!(s.view(0).unwrap().folders[1].logo, Some(Logo::Builtin("icon-briefcase".into())));
    }

    #[test]
    fn folders_and_order_are_saved() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        for name in ["a", "b", "c"] {
            s.add(account(name, name.as_bytes())).unwrap();
        }
        s.create_folder("Work", &[], None).unwrap();
        s.create_folder("Home", &[], None).unwrap();
        assert!(s.create_folder(" work ", &[], None).is_err() && s.create_folder("  ", &[], None).is_err());

        let view = s.view(0).unwrap();
        let ids: Vec<_> = view.accounts.iter().map(|a| a.id.clone()).collect();
        let (work, home) = (view.folders[0].id.clone(), view.folders[1].id.clone());
        let place = |at: usize, folder: Option<&String>| Placement { id: ids[at].clone(), folder_id: folder.cloned() };
        let folders = vec![home.clone(), work.clone()];
        s.arrange(&Layout { folders, accounts: vec![place(2, Some(&work)), place(0, None), place(1, Some(&work))] })
            .unwrap();
        s.set_folder_collapsed(&work, true).unwrap();
        s.lock();
        s.unlock(PW).unwrap();

        let pair = |a: &str, f: Option<&str>| (a.to_string(), f.map(String::from));
        assert_eq!(order(&s), [pair("c", Some("Work")), pair("a", None), pair("b", Some("Work"))]);
        let view = s.view(0).unwrap();
        assert_eq!(view.folders.iter().map(|f| (f.name.as_str(), f.collapsed)).collect::<Vec<_>>(), [("Home", false), ("Work", true)]);

        s.rename_folder(&work, "WORK").unwrap();
        assert!(s.rename_folder(&work, "home").is_err());
        s.delete_folder(&work).unwrap();
        assert_eq!(order(&s), [pair("c", None), pair("a", None), pair("b", None)]);
    }

    /// A wrong layout from the interface must never lose or duplicate an account.
    #[test]
    fn bad_layouts_are_refused_and_change_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.add(account("a", b"a")).unwrap();
        s.add(account("b", b"b")).unwrap();
        let ids: Vec<_> = s.view(0).unwrap().accounts.iter().map(|a| a.id.clone()).collect();
        let place = |id: &str, folder: Option<&str>| Placement { id: id.into(), folder_id: folder.map(String::from) };
        for accounts in [
            vec![],
            vec![place(&ids[0], None)],
            vec![place(&ids[0], None), place(&ids[0], None)],
            vec![place(&ids[0], None), place("unknown", None)],
            vec![place(&ids[1], None), place(&ids[0], Some("no such folder"))],
        ] {
            assert!(s.arrange(&Layout { folders: vec![], accounts }).is_err());
        }
        assert!(s.arrange(&Layout { folders: vec!["x".into()], accounts: vec![] }).is_err());
        let after: Vec<_> = s.view(0).unwrap().accounts.iter().map(|a| a.id.clone()).collect();
        assert_eq!(after, ids);
    }

    #[test]
    fn restore_puts_accounts_back_in_folders_by_name() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut a = session(&one);
        a.create(PW).unwrap();
        for name in ["x", "y"] {
            a.add(account(name, name.as_bytes())).unwrap();
        }
        a.create_folder("Work", &[], None).unwrap();
        a.create_folder("New", &[], None).unwrap();
        let view = a.view(0).unwrap();
        let accounts = (0..2)
            .map(|i| Placement { id: view.accounts[i].id.clone(), folder_id: Some(view.folders[i].id.clone()) })
            .collect();
        a.arrange(&Layout { folders: view.folders.iter().map(|f| f.id.clone()).collect(), accounts }).unwrap();
        a.set_logo(&LogoTarget::Folder(view.folders[1].id.clone()), Some(Logo::Builtin("icon-home".into()))).unwrap();
        a.set_logo(&LogoTarget::Account(view.accounts[0].id.clone()), Some(Logo::Builtin("github".into()))).unwrap();
        let (_, mut data) = vault::open(&a.export("the backup password").unwrap(), "the backup password").unwrap();
        // A backup file can come from anywhere, so a logo in it that makes no sense is dropped.
        data.accounts[1].logo = Some(Logo::Builtin("<script>".into()));

        let mut b = session(&two);
        b.create(PW).unwrap();
        b.create_folder("work", &[], None).unwrap();
        b.stage(Imported { accounts: data.accounts, folders: data.folders, ..Default::default() }).unwrap();
        b.confirm_import(&[0, 1]).unwrap();
        assert_eq!(order(&b), [("x".into(), Some("work".into())), ("y".into(), Some("New".into()))]);
        let view = b.view(0).unwrap();
        assert_eq!(view.folders.len(), 2);
        assert_eq!(view.folders[1].logo, Some(Logo::Builtin("icon-home".into())));
        assert_eq!((&view.accounts[0].logo, &view.accounts[1].logo), (&Some(Logo::Builtin("github".into())), &None));
    }

    #[test]
    fn a_new_folder_can_take_accounts_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        for name in ["a", "b", "c"] {
            s.add(account(name, name.as_bytes())).unwrap();
        }
        let ids: Vec<_> = s.view(0).unwrap().accounts.iter().map(|a| a.id.clone()).collect();
        s.create_folder("Old", &ids[..2], None).unwrap();
        s.create_folder("Work", &[ids[2].clone(), ids[0].clone()], None).unwrap();
        let pair = |a: &str, f: &str| (a.to_string(), Some(f.to_string()));
        assert_eq!(order(&s), [pair("a", "Work"), pair("b", "Old"), pair("c", "Work")]);

        // An account that is gone stops the whole thing: no half-made folder.
        assert!(matches!(s.create_folder("Broken", &[ids[1].clone(), "missing".into()], None), Err(Error::NotFound)));
        assert_eq!(s.view(0).unwrap().folders.len(), 2);
        assert_eq!(order(&s)[1], pair("b", "Old"));
    }

    #[test]
    fn favourites_can_be_set_and_come_back_from_a_backup() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut a = session(&one);
        a.create(PW).unwrap();
        for name in ["x", "y"] {
            a.add(account(name, name.as_bytes())).unwrap();
        }
        let ids: Vec<_> = a.view(0).unwrap().accounts.iter().map(|c| c.id.clone()).collect();
        let starred = |s: &Session| s.view(0).unwrap().accounts.iter().map(|c| c.favourite).collect::<Vec<_>>();
        assert_eq!(starred(&a), [false, false]);
        a.set_favourite(&ids[1], true).unwrap();
        assert_eq!(starred(&a), [false, true]);
        assert!(matches!(a.set_favourite("missing", true), Err(Error::NotFound)));
        a.lock();
        assert!(matches!(a.set_favourite(&ids[0], true), Err(Error::Locked)));
        a.unlock(PW).unwrap();
        assert_eq!(starred(&a), [false, true]);

        let (_, data) = vault::open(&a.export("the backup password").unwrap(), "the backup password").unwrap();
        let mut b = session(&two);
        b.create(PW).unwrap();
        b.stage(Imported { accounts: data.accounts, folders: data.folders, ..Default::default() }).unwrap();
        b.confirm_import(&[0, 1]).unwrap();
        assert_eq!(starred(&b), [false, true]);

        a.set_favourite(&ids[1], false).unwrap();
        assert_eq!(starred(&a), [false, false]);
    }

    #[test]
    fn logos_can_be_chosen_and_reset() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.add(account("a", b"k")).unwrap();
        s.create_folder("Work", &[], None).unwrap();
        let view = s.view(0).unwrap();
        let (account, folder) = (LogoTarget::Account(view.accounts[0].id.clone()), LogoTarget::Folder(view.folders[0].id.clone()));
        s.set_logo(&account, Some(Logo::Builtin("github".into()))).unwrap();
        s.set_logo(&folder, Some(Logo::Builtin("icon-home".into()))).unwrap();
        s.lock();
        assert!(matches!(s.set_logo(&account, None), Err(Error::Locked)));
        s.unlock(PW).unwrap();
        let view = s.view(0).unwrap();
        assert_eq!(view.accounts[0].logo, Some(Logo::Builtin("github".into())));
        assert_eq!(view.folders[0].logo, Some(Logo::Builtin("icon-home".into())));
        s.set_logo(&account, None).unwrap();
        assert_eq!(s.view(0).unwrap().accounts[0].logo, None);
        assert!(matches!(s.set_logo(&LogoTarget::Account("x".into()), None), Err(Error::NotFound)));
        assert!(matches!(s.set_logo(&LogoTarget::Folder("x".into()), None), Err(Error::NoFolder)));
    }

    #[test]
    fn the_setup_link_holds_the_key_and_needs_an_unlocked_vault() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.stage(parse_uri("otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&digits=8").unwrap()).unwrap();
        s.confirm_import(&[0]).unwrap();
        let id = s.view(0).unwrap().accounts[0].id.clone();
        let link = s.setup_link(&id).unwrap();
        assert_eq!(link.as_str(), "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=8&period=30");
        assert!(matches!(s.setup_link("wrong id"), Err(Error::NotFound)));
        s.lock();
        assert!(matches!(s.setup_link(&id), Err(Error::Locked)));
    }

    #[test]
    fn secret_can_be_copied_but_only_while_unlocked() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = session(&dir);
        s.create(PW).unwrap();
        s.stage(parse_uri("otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP").unwrap()).unwrap();
        s.confirm_import(&[0]).unwrap();
        let id = s.view(0).unwrap().accounts[0].id.clone();
        assert_eq!(s.secret(&id).unwrap().as_str(), "JBSWY3DPEHPK3PXP");
        s.lock();
        assert!(matches!(s.secret(&id), Err(Error::Locked)));
    }

    /// Restoring must not quietly skip backup codes for an account already here.
    #[test]
    fn restore_offers_backup_codes_missing_from_an_existing_account() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut a = session(&one);
        a.create(PW).unwrap();
        a.add(account("shared", b"k1")).unwrap();
        let id = a.view(0).unwrap().accounts[0].id.clone();
        a.add_backup_codes(&id, &backup_codes::parse("x1\nx2").unwrap(), false).unwrap();
        let (_, data) = vault::open(&a.export("the backup password").unwrap(), "the backup password").unwrap();

        let mut b = session(&two);
        b.create(PW).unwrap();
        b.add(account("shared", b"k1")).unwrap();
        let id = b.view(0).unwrap().accounts[0].id.clone();
        b.add_backup_codes(&id, &backup_codes::parse("x1").unwrap(), false).unwrap();
        b.set_backup_code_used(&id, "x1", true).unwrap();

        let view = b.stage(Imported { accounts: data.accounts.clone(), ..Default::default() }).unwrap();
        assert!(view.accounts[0].duplicate && view.accounts[0].new_backup_codes == 1);
        assert_eq!(b.confirm_import(&[0]).unwrap(), ImportResult { added: 0, updated: 1 });
        let saved = b.backup_codes(&id).unwrap();
        assert!(saved.len() == 2 && saved[0].used && !saved[1].used);
        let view = b.stage(Imported { accounts: data.accounts, ..Default::default() }).unwrap();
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
        assert_eq!(s.view(0).unwrap().accounts.len(), 0);
    }
}
