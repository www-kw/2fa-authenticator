//! Looks for a newer version on GitHub and installs it when the user asks.
//!
//! The interface cannot reach the updater plugin: it has only `check_update`
//! and `install_update` in `commands.rs`. An update is installed only if it was
//! signed with the key whose public half is in `tauri.conf.json`, as the
//! version it claims to be, and that version is newer than this one.

use std::{
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Error as Failure, Update, UpdaterExt};

use crate::{
    clipboard::CodeClipboard,
    error::{Error, Result},
    AppState,
};

const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);
/// Unlocking again within this time reuses the last answer.
const REUSE_FOR: Duration = Duration::from_secs(60 * 60);
/// The notes come from the network, so they are cut to a sensible length.
const MAX_NOTES_CHARS: usize = 3000;

struct Checked {
    at: Instant,
    found: Option<Update>,
}

#[derive(Default)]
pub struct Updates(Mutex<Option<Checked>>);

impl Updates {
    fn last(&self) -> MutexGuard<'_, Option<Checked>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateView {
    version: String,
    notes: String,
    can_install: bool,
}

/// Only a copy that the installer put in place can be replaced by one.
fn is_installed() -> bool {
    let beside_uninstaller = |exe: std::path::PathBuf| Some(exe.parent()?.join("uninstall.exe").exists());
    std::env::current_exe().ok().and_then(beside_uninstaller).unwrap_or(false)
}

fn view(update: &Update) -> UpdateView {
    let notes = update.body.as_deref().unwrap_or_default().trim();
    UpdateView {
        version: update.version.clone(),
        notes: notes.chars().take(MAX_NOTES_CHARS).collect(),
        can_install: is_installed(),
    }
}

/// `fresh` asks GitHub even if it was asked a moment ago.
pub async fn check(app: &AppHandle, fresh: bool) -> Result<Option<UpdateView>> {
    let updates = app.state::<Updates>();
    if !fresh {
        if let Some(checked) = updates.last().as_ref().filter(|c| c.at.elapsed() < REUSE_FOR) {
            return Ok(checked.found.as_ref().map(view));
        }
    }
    let failed = |_reason: Failure| {
        // The person is told one thing; a developer build also says what really happened.
        #[cfg(debug_assertions)]
        eprintln!("update check failed: {_reason:?}");
        Error::Platform("Couldn't check for updates. Check your internet connection and try again.".into())
    };
    // Installing ends the process without the usual exit event, so tidy up here.
    let handle = app.clone();
    let before_exit = move || {
        handle.state::<CodeClipboard>().clear(None);
        handle.state::<AppState>().session().lock();
        handle.cleanup_before_exit();
    };
    let updater = app.updater_builder().timeout(CHECK_TIMEOUT).on_before_exit(before_exit).build().map_err(failed)?;
    let found = updater.check().await.map_err(failed)?;
    let seen = found.as_ref().map(view);
    *updates.last() = Some(Checked { at: Instant::now(), found });
    Ok(seen)
}

/// Downloads the update found by the last check, verifies it and runs it. On
/// success this never returns: the installer takes over and restarts the app.
pub async fn install(app: &AppHandle) -> Result<()> {
    if !is_installed() {
        return Err(Error::invalid("This copy wasn't set up with the installer, so it can't update itself."));
    }
    let found = app.state::<Updates>().last().as_ref().and_then(|c| c.found.clone());
    let mut update = found.ok_or_else(|| Error::invalid("Check for updates first."))?;
    update.timeout = Some(DOWNLOAD_TIMEOUT);
    update.download_and_install(|_, _| {}, || {}).await.map_err(|failure| {
        let message = match failure {
            Failure::Reqwest(_) | Failure::Network(_) => "The update could not be downloaded. Try again later.",
            Failure::Io(_) | Failure::TempDirNotFound => "The update could not be saved or started. Try again.",
            // Everything else means the download is not what was signed.
            _ => "The update's signature is not valid, so it was not installed.",
        };
        Error::Platform(message.into())
    })
}
