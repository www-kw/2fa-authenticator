//! The only functions the interface can call. Each is also listed in build.rs
//! and granted in capabilities/main.json.
//!
//! Never hold the session lock while showing a dialog or capturing the screen:
//! the main thread takes the same lock when Windows is locked.

use std::{path::PathBuf, time::Duration};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use zeroize::Zeroizing;

use crate::{
    backup_codes::{self, BackupCode},
    clipboard::CodeClipboard,
    error::{Error, Result},
    import::{self, Imported},
    logo::Logo,
    otp::{unix_now, Account, Algorithm, Secret},
    prefs::{self, Prefs, Theme},
    qr::{self, QrView},
    screen_pick::{self, Picked, Picker},
    session::{ImportResult, ImportView, Layout, LogoTarget, VaultView},
    update::{self, UpdateView},
    vault::{self, Settings},
    AppState,
};

type Password = Zeroizing<String>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    exists: bool,
    unlocked: bool,
    /// Seconds until a password may be tried, after too many wrong ones. 0 when one may be tried now.
    wait_seconds: u64,
}

#[tauri::command(async)]
pub fn status(state: State<'_, AppState>, prefs: State<'_, Prefs>) -> Status {
    let wait_seconds = prefs.unlock_wait(unix_now());
    let session = state.session();
    Status { exists: session.vault_exists(), unlocked: session.is_unlocked(), wait_seconds }
}

#[tauri::command(async)]
pub fn create_vault(state: State<'_, AppState>, password: Password) -> Result<()> {
    state.session().create(&password)
}

#[tauri::command(async)]
pub fn unlock(state: State<'_, AppState>, prefs: State<'_, Prefs>, password: Password) -> Result<()> {
    // The wait after too many wrong passwords is kept here, where the interface cannot skip it.
    prefs.try_unlock(unix_now(), || state.session().unlock(&password))
}

#[tauri::command(async)]
pub fn lock(window: WebviewWindow) {
    crate::lock_now(window.app_handle());
}

// The window has no frame from Windows, so the interface draws one. These three are what its
// frame can do, and all the interface may do to the window.

/// Lets the user move the window. It does nothing unless the mouse button is down, and ends
/// when the button is let go.
#[tauri::command(async)]
pub fn window_drag(window: WebviewWindow) {
    let moved = window.clone();
    let _ = window.run_on_main_thread(move || crate::window_frame::start_move(&moved));
}

#[tauri::command(async)]
pub fn window_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

/// As the close button of a frame from Windows: the app ends, which locks the vault.
#[tauri::command(async)]
pub fn window_close(window: WebviewWindow) {
    let _ = window.close();
}

#[tauri::command(async)]
pub fn touch(state: State<'_, AppState>) -> Result<()> {
    state.session().touch()
}

#[tauri::command(async)]
pub fn list_codes(state: State<'_, AppState>) -> Result<VaultView> {
    state.session().view(unix_now())
}

/// Returns how many seconds until the clipboard is cleared.
#[tauri::command(async)]
pub fn copy_code(state: State<'_, AppState>, clipboard: State<'_, CodeClipboard>, id: String) -> Result<u32> {
    let (code, seconds) = {
        let mut session = state.session();
        (session.code(&id, unix_now())?, session.settings()?.clipboard_seconds)
    };
    clipboard.copy(Zeroizing::new(code), Duration::from_secs(seconds.into()))?;
    Ok(seconds)
}

#[derive(Deserialize)]
pub struct NewAccount {
    issuer: String,
    label: String,
    secret: Zeroizing<String>,
    algorithm: Algorithm,
    digits: u32,
    period: u64,
}

/// A pasted `otpauth://` link is staged for review; a plain key is saved at once.
#[tauri::command(async)]
pub fn add_account(state: State<'_, AppState>, account: NewAccount) -> Result<Option<ImportView>> {
    if import::is_otp_uri(&account.secret) {
        let found = import::parse_uri(&account.secret)?;
        return state.session().stage(found).map(Some);
    }
    let secret = Secret::from_base32(&account.secret)?;
    let account =
        Account::new(&account.issuer, &account.label, secret, account.algorithm, account.digits, account.period)?;
    state.session().add(account).map(|_| None)
}

#[tauri::command(async)]
pub fn rename_account(state: State<'_, AppState>, id: String, issuer: String, label: String) -> Result<()> {
    state.session().rename(&id, &issuer, &label)
}

#[tauri::command(async)]
pub fn delete_account(state: State<'_, AppState>, id: String) -> Result<()> {
    state.session().delete(&id)
}

/// Copies the setup key without ever sending it to the interface.
#[tauri::command(async)]
pub fn copy_secret(state: State<'_, AppState>, clipboard: State<'_, CodeClipboard>, id: String) -> Result<u32> {
    let (secret, seconds) = {
        let mut session = state.session();
        (session.secret(&id)?, session.settings()?.clipboard_seconds)
    };
    clipboard.copy(secret, Duration::from_secs(seconds.into()))?;
    Ok(seconds)
}

/// Returns the setup key as a QR code, for the window that shows it so that
/// another authenticator app can scan it.
#[tauri::command(async)]
pub fn account_qr(state: State<'_, AppState>, id: String) -> Result<QrView> {
    let link = state.session().setup_link(&id)?;
    qr::draw(&link)
}

/// The accounts named are moved into the new folder. It can start with a logo: the name of one
/// of the interface's own, or a picture that `pick_logo_image` returned.
#[tauri::command(async)]
pub fn create_folder(state: State<'_, AppState>, name: String, accounts: Vec<String>, logo: Option<Logo>) -> Result<()> {
    let logo = logo.map(Logo::checked).transpose()?;
    state.session().create_folder(&name, &accounts, logo)
}

/// Sets one of the interface's own logos by name, or the automatic one with `None`.
#[tauri::command(async)]
pub fn set_logo(state: State<'_, AppState>, target: LogoTarget, name: Option<String>) -> Result<()> {
    let logo = name.as_deref().map(Logo::builtin).transpose()?;
    state.session().set_logo(&target, logo)
}

/// Lets the user pick a picture as the logo. Returns false if they closed the file dialog.
#[tauri::command(async)]
pub fn choose_logo_image(window: WebviewWindow, state: State<'_, AppState>, target: LogoTarget) -> Result<bool> {
    state.session().touch()?;
    let Some(path) = pick_file(&window, "Choose a logo", "Images", IMAGE_TYPES)? else {
        return Ok(false);
    };
    let logo = Logo::from_image(&vault::read(&path)?)?;
    state.session().set_logo(&target, Some(logo))?;
    Ok(true)
}

#[tauri::command(async)]
pub fn rename_folder(state: State<'_, AppState>, id: String, name: String) -> Result<()> {
    state.session().rename_folder(&id, &name)
}

#[tauri::command(async)]
pub fn set_favourite(state: State<'_, AppState>, id: String, favourite: bool) -> Result<()> {
    state.session().set_favourite(&id, favourite)
}

#[tauri::command(async)]
pub fn set_folder_collapsed(state: State<'_, AppState>, id: String, collapsed: bool) -> Result<()> {
    state.session().set_folder_collapsed(&id, collapsed)
}

#[tauri::command(async)]
pub fn delete_folder(state: State<'_, AppState>, id: String) -> Result<()> {
    state.session().delete_folder(&id)
}

#[tauri::command(async)]
pub fn arrange(state: State<'_, AppState>, layout: Layout) -> Result<()> {
    state.session().arrange(&layout)
}

/// Returns stored secrets, for the window that shows them.
#[tauri::command(async)]
pub fn get_backup_codes(state: State<'_, AppState>, id: String) -> Result<Vec<BackupCode>> {
    state.session().backup_codes(&id)
}

#[tauri::command(async)]
pub fn add_backup_codes(
    state: State<'_, AppState>,
    id: String,
    text: Zeroizing<String>,
    replace: bool,
) -> Result<()> {
    let codes = backup_codes::parse(&text)?;
    state.session().add_backup_codes(&id, &codes, replace)
}

#[tauri::command(async)]
pub fn set_backup_code_used(
    state: State<'_, AppState>,
    id: String,
    code: Zeroizing<String>,
    used: bool,
) -> Result<()> {
    state.session().set_backup_code_used(&id, &code, used)
}

#[tauri::command(async)]
pub fn delete_backup_code(state: State<'_, AppState>, id: String, code: Zeroizing<String>) -> Result<()> {
    state.session().delete_backup_code(&id, &code)
}

/// Returns how many seconds until the clipboard is cleared.
#[tauri::command(async)]
pub fn copy_backup_code(
    state: State<'_, AppState>,
    clipboard: State<'_, CodeClipboard>,
    id: String,
    code: Zeroizing<String>,
) -> Result<u32> {
    let seconds = {
        let mut session = state.session();
        // Only copies codes that are really stored, so this is no general clipboard access.
        if !session.backup_codes(&id)?.iter().any(|c| c.code == code) {
            return Err(Error::NoBackupCode);
        }
        session.settings()?.clipboard_seconds
    };
    clipboard.copy(code, Duration::from_secs(seconds.into()))?;
    Ok(seconds)
}

#[tauri::command(async)]
pub fn scan_screen(state: State<'_, AppState>) -> Result<ImportView> {
    state.session().touch()?;
    let failed = || Error::Platform("The screen could not be captured.".into());
    let monitors = xcap::Monitor::all().map_err(|_| failed())?;
    let shots: Vec<_> =
        monitors.iter().filter_map(|monitor| monitor.capture_image().ok()).map(|shot| image::imageops::grayscale(&shot)).collect();
    if shots.is_empty() {
        return Err(failed());
    }
    let found = import::accounts_from_codes(&import::find_qr_codes_in(&shots))?;
    state.session().stage(found)
}

/// Lets the user draw a box on the screen and reads the code inside it. `None` means the
/// user gave up. The box is drawn in windows of its own: see `screen_pick`.
#[tauri::command(async)]
pub fn scan_area(app: AppHandle, state: State<'_, AppState>) -> Result<Option<ImportView>> {
    state.session().touch()?;
    let unlocked = || app.state::<AppState>().session().is_unlocked();
    let Some(picture) = screen_pick::pick(&app, unlocked)? else {
        return Ok(None);
    };
    // Selecting took the user's attention, and should not count as leaving the app unused.
    state.session().touch()?;
    let found = import::accounts_from_codes(&import::find_qr_codes(&picture))?;
    state.session().stage(found).map(Some)
}

/// From a window that covers the screen for `scan_area`, and from no other.
#[tauri::command(async)]
pub fn area_picked(window: WebviewWindow, picker: State<'_, Picker>, x: f64, y: f64, width: f64, height: f64) {
    if screen_pick::is_pick_window(&window) {
        picker.report(Picked::Area { window: window.label().to_owned(), x, y, width, height });
    }
}

#[tauri::command(async)]
pub fn area_cancelled(window: WebviewWindow, picker: State<'_, Picker>) {
    if screen_pick::is_pick_window(&window) {
        picker.report(Picked::Cancelled);
    }
}

const IMAGE_TYPES: &[&str] = &["png", "jpg", "jpeg", "bmp", "webp"];

fn pick_file(window: &WebviewWindow, title: &str, filter: &str, extensions: &[&str]) -> Result<Option<PathBuf>> {
    let picked =
        window.dialog().file().set_parent(window).set_title(title).add_filter(filter, extensions).blocking_pick_file();
    picked.map(|p| p.into_path().map_err(|_| Error::invalid("That file cannot be used."))).transpose()
}

/// Lets the user pick a picture for something that is not saved yet, such as a folder that is
/// still being made. Nothing is saved: the small copy drawn from the picture is returned, to
/// be shown and handed back. `None` means the user closed the file dialog.
#[tauri::command(async)]
pub fn pick_logo_image(window: WebviewWindow, state: State<'_, AppState>) -> Result<Option<Logo>> {
    state.session().touch()?;
    let Some(path) = pick_file(&window, "Choose a logo", "Images", IMAGE_TYPES)? else {
        return Ok(None);
    };
    Logo::from_image(&vault::read(&path)?).map(Some)
}

/// `None` means the user closed the file dialog.
#[tauri::command(async)]
pub fn scan_image(window: WebviewWindow, state: State<'_, AppState>) -> Result<Option<ImportView>> {
    state.session().touch()?;
    let Some(path) = pick_file(&window, "Choose a QR code image", "Images", IMAGE_TYPES)? else {
        return Ok(None);
    };
    let image = import::load_image(&vault::read(&path)?)?;
    let found = import::accounts_from_codes(&import::find_qr_codes(&image.to_luma8()))?;
    state.session().stage(found).map(Some)
}

#[tauri::command(async)]
pub fn confirm_import(state: State<'_, AppState>, selected: Vec<usize>) -> Result<ImportResult> {
    state.session().confirm_import(&selected)
}

#[tauri::command(async)]
pub fn cancel_import(state: State<'_, AppState>) {
    state.session().cancel_import();
}

/// Works while locked, because the lock screen has a theme too.
#[tauri::command(async)]
pub fn get_theme(prefs: State<'_, Prefs>) -> Theme {
    prefs.theme()
}

/// Changes the window as well as the page, so that what Windows draws for it matches.
#[tauri::command(async)]
pub fn set_theme(window: WebviewWindow, state: State<'_, AppState>, prefs: State<'_, Prefs>, theme: Theme) -> Result<()> {
    state.session().touch()?;
    prefs.set_theme(theme)?;
    prefs::apply(&window, theme)
}

/// How many wrong passwords in a row are let through before a wait. 0 means there is no wait.
#[tauri::command(async)]
pub fn get_wrong_password_limit(prefs: State<'_, Prefs>) -> u32 {
    prefs.wrong_password_limit()
}

/// Only with the vault open, or the lock screen could switch its own wait off.
#[tauri::command(async)]
pub fn set_wrong_password_limit(state: State<'_, AppState>, prefs: State<'_, Prefs>, limit: u32) -> Result<()> {
    state.session().touch()?;
    prefs.set_wrong_password_limit(limit)
}

#[tauri::command(async)]
pub fn get_settings(state: State<'_, AppState>) -> Result<Settings> {
    state.session().settings()
}

#[tauri::command(async)]
pub fn set_settings(state: State<'_, AppState>, settings: Settings) -> Result<()> {
    state.session().set_settings(settings)
}

#[tauri::command(async)]
pub fn change_password(state: State<'_, AppState>, current: Password, new: Password) -> Result<()> {
    state.session().change_password(&current, &new)
}

/// Returns false if the user closed the save dialog.
#[tauri::command(async)]
pub fn export_backup(window: WebviewWindow, state: State<'_, AppState>, password: Password) -> Result<bool> {
    let bytes = state.session().export(&password)?;
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Save encrypted backup")
        .set_file_name("authenticator.2fabackup")
        .add_filter("2FA backup", &["2fabackup"])
        .blocking_save_file();
    let Some(picked) = picked else { return Ok(false) };
    let path = picked.into_path().map_err(|_| Error::invalid("That location cannot be used."))?;
    if state.session().is_vault_path(&path) {
        return Err(Error::invalid("Choose another location: that is the app's own vault file."));
    }
    vault::write_atomic(&path, &bytes)?;
    Ok(true)
}

#[tauri::command(async)]
pub fn import_backup(window: WebviewWindow, state: State<'_, AppState>, password: Password) -> Result<Option<ImportView>> {
    state.session().touch()?;
    let Some(path) = pick_file(&window, "Choose a backup", "2FA backup", &["2fabackup", "2fa"])? else {
        return Ok(None);
    };
    let (_, data) = vault::open(&vault::read(&path)?, &password)?;
    if data.accounts.is_empty() {
        return Err(Error::invalid("That backup contains no accounts."));
    }
    let found = Imported { accounts: data.accounts, folders: data.folders, notes: vec![] };
    state.session().stage(found).map(Some)
}

/// Made after unlocking, and with `fresh` each time Settings opens. The user
/// can turn both off. Nothing is sent then.
#[tauri::command]
pub async fn check_update(app: AppHandle, state: State<'_, AppState>, fresh: bool) -> Result<Option<UpdateView>> {
    if !state.session().settings()?.check_updates {
        return Ok(None);
    }
    update::check(&app, fresh).await
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<()> {
    update::install(&app).await
}
