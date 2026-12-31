//! What has to be known while the vault is still locked, kept in a small plain
//! file beside it: the theme, as the lock screen is drawn before any password
//! is entered, and the count of wrong passwords, with the wait that follows
//! too many of them.
//!
//! Nothing here is secret, and a missing or damaged file means the defaults.
//!
//! The wait slows down someone guessing at the keyboard, and closing the app
//! does not end it. It is no defence against someone who can change files on
//! this PC: they could empty this file, and could as well copy the vault and
//! guess elsewhere. Against that, only the strength of the password counts.

use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};
use tauri::{window::Color, WebviewWindow};

use crate::{
    error::{Error, Result},
    vault,
};

const MAX_FILE_LEN: u64 = 4096;
/// The choices offered for how many wrong passwords in a row are let through before a wait.
/// 0 means there is never a wait.
pub const WRONG_PASSWORD_LIMITS: [u32; 4] = [0, 3, 5, 10];
const DEFAULT_WRONG_PASSWORD_LIMIT: u32 = 5;
/// The wait when the limit is reached. Each wrong password after that doubles it.
const FIRST_WAIT_SECS: u64 = 30;
const LONGEST_WAIT_SECS: u64 = 15 * 60;
/// The page backgrounds in `styles.css`, shown before the page has loaded.
const DARK_BACKGROUND: Color = Color(0x0a, 0x0b, 0x0d, 0xff);
const LIGHT_BACKGROUND: Color = Color(0xf2, 0xf3, 0xf5, 0xff);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    /// Follows Windows.
    System,
    Light,
    /// The app was dark only before themes existed, so that is what it stays without a choice.
    #[default]
    Dark,
}

impl Theme {
    /// What to ask the window for. `None` lets it follow Windows.
    pub fn for_window(self) -> Option<tauri::Theme> {
        match self {
            Theme::System => None,
            Theme::Light => Some(tauri::Theme::Light),
            Theme::Dark => Some(tauri::Theme::Dark),
        }
    }

    /// A script for the page to run before it draws anything, so it starts in this theme.
    ///
    /// The page cannot be left to find out from the window. A web view that keeps nothing on
    /// disk, as this one is set to, ignores the theme it is given and follows Windows: right for
    /// `System`, which needs no script, and wrong for the other two. Asking over the bridge
    /// would come too late, after a first flash of the wrong colors.
    pub fn page_script(self) -> Option<String> {
        let name = match self {
            Theme::System => return None,
            Theme::Light => "light",
            Theme::Dark => "dark",
        };
        // The script can run before the page has its root element, so it may have to wait for it.
        Some(format!(
            r#"(() => {{
  const set = () => {{ document.documentElement.dataset.theme = "{name}"; }};
  if (document.documentElement) return set();
  new MutationObserver((_, watching) => {{
    if (!document.documentElement) return;
    watching.disconnect();
    set();
  }}).observe(document, {{ childList: true }});
}})();"#
        ))
    }
}

fn default_wrong_password_limit() -> u32 {
    DEFAULT_WRONG_PASSWORD_LIMIT
}

fn is_zero<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    #[serde(default)]
    theme: Theme,
    /// One of `WRONG_PASSWORD_LIMITS`.
    #[serde(default = "default_wrong_password_limit")]
    wrong_password_limit: u32,
    /// Wrong passwords in a row, up to now. A right one sets it back to none.
    #[serde(default, skip_serializing_if = "is_zero")]
    wrong_passwords: u32,
    /// When the latest of them was entered, in Unix seconds.
    #[serde(default, skip_serializing_if = "is_zero")]
    last_wrong_at: u64,
}

impl Default for Saved {
    fn default() -> Self {
        Self { theme: Theme::default(), wrong_password_limit: DEFAULT_WRONG_PASSWORD_LIMIT, wrong_passwords: 0, last_wrong_at: 0 }
    }
}

impl Saved {
    /// How long the wait after the latest wrong password is, in seconds.
    fn wait(&self) -> u64 {
        if self.wrong_password_limit == 0 || self.wrong_passwords < self.wrong_password_limit {
            return 0;
        }
        let doublings = (self.wrong_passwords - self.wrong_password_limit).min(16);
        (FIRST_WAIT_SECS << doublings).min(LONGEST_WAIT_SECS)
    }

    /// How much of that wait is left at `now`. A clock that was set back cannot make it longer
    /// than the whole wait.
    fn wait_left(&self, now: u64) -> u64 {
        let wait = self.wait();
        self.last_wrong_at.saturating_add(wait).saturating_sub(now).min(wait)
    }
}

pub struct Prefs {
    path: PathBuf,
    saved: Mutex<Saved>,
}

impl Prefs {
    pub fn load(path: PathBuf) -> Self {
        let small = fs::metadata(&path).is_ok_and(|file| file.len() <= MAX_FILE_LEN);
        let saved = small.then(|| fs::read(&path).ok()).flatten().and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok());
        let saved = saved.filter(|saved| WRONG_PASSWORD_LIMITS.contains(&saved.wrong_password_limit)).unwrap_or_default();
        Self { path, saved: Mutex::new(saved) }
    }

    fn current(&self) -> MutexGuard<'_, Saved> {
        self.saved.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self, saved: &Saved) -> Result<()> {
        let bytes = serde_json::to_vec(saved).map_err(|_| Error::Platform("The choice could not be saved.".into()))?;
        vault::write_atomic(&self.path, &bytes)
    }

    /// Saved before it is kept, so memory and disk cannot disagree.
    fn change(&self, edit: impl FnOnce(&mut Saved)) -> Result<()> {
        let mut current = self.current();
        let mut next = *current;
        edit(&mut next);
        self.write(&next)?;
        *current = next;
        Ok(())
    }

    pub fn theme(&self) -> Theme {
        self.current().theme
    }

    pub fn set_theme(&self, theme: Theme) -> Result<()> {
        self.change(|saved| saved.theme = theme)
    }

    pub fn wrong_password_limit(&self) -> u32 {
        self.current().wrong_password_limit
    }

    pub fn set_wrong_password_limit(&self, limit: u32) -> Result<()> {
        if !WRONG_PASSWORD_LIMITS.contains(&limit) {
            return Err(Error::invalid("That is not one of the choices."));
        }
        self.change(|saved| saved.wrong_password_limit = limit)
    }

    /// Seconds until a password may be tried again. 0 when one may be tried now.
    pub fn unlock_wait(&self, now: u64) -> u64 {
        self.current().wait_left(now)
    }

    /// Makes one try at the password, unless a wait is on. A wrong password is counted and a
    /// right one clears the count. Tries are taken one at a time, so that many made at once
    /// cannot all slip in before the first of them has been counted.
    pub fn try_unlock(&self, now: u64, attempt: impl FnOnce() -> Result<()>) -> Result<()> {
        let mut current = self.current();
        let left = current.wait_left(now);
        if left > 0 {
            return Err(Error::Wait(left));
        }
        let outcome = attempt();
        let mut next = *current;
        match &outcome {
            Ok(()) => (next.wrong_passwords, next.last_wrong_at) = (0, 0),
            // Counted only when it can lead to a wait, so that the file stays as it is otherwise.
            Err(Error::Decrypt) if next.wrong_password_limit > 0 => {
                (next.wrong_passwords, next.last_wrong_at) = (next.wrong_passwords.saturating_add(1), now);
            }
            Err(_) => {}
        }
        if next != *current {
            *current = next;
            // Kept in memory even if the file cannot be written, so the wait holds while the app runs.
            let _ = self.write(&next);
        }
        outcome
    }
}

/// Changes the theme of a window that is already open: the line Windows draws around it and the
/// color behind the page. The page changes its own colors, its frame included.
pub fn apply(window: &WebviewWindow, theme: Theme) -> Result<()> {
    window.set_theme(theme.for_window()).map_err(|_| Error::Platform("The theme could not be applied.".into()))?;
    paint_background(window);
    Ok(())
}

/// Makes the window itself the color of the page, for the moment before the page is drawn.
pub fn paint_background(window: &WebviewWindow) {
    let light = matches!(window.theme(), Ok(tauri::Theme::Light));
    let _ = window.set_background_color(Some(if light { LIGHT_BACKGROUND } else { DARK_BACKGROUND }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_theme_is_dark_until_one_is_chosen() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(Prefs::load(dir.path().join("prefs.json")).theme(), Theme::Dark);
    }

    #[test]
    fn only_a_fixed_theme_is_told_to_the_page() {
        assert_eq!(Theme::System.page_script(), None);
        assert!(Theme::Light.page_script().unwrap().contains(r#"dataset.theme = "light""#));
        assert!(Theme::Dark.page_script().unwrap().contains(r#"dataset.theme = "dark""#));
    }

    #[test]
    fn a_chosen_theme_is_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("prefs.json");
        for theme in [Theme::Light, Theme::System, Theme::Dark] {
            Prefs::load(path.clone()).set_theme(theme).unwrap();
            assert_eq!(Prefs::load(path.clone()).theme(), theme);
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"theme":"dark","wrongPasswordLimit":5}"#);
    }

    #[test]
    fn a_damaged_or_oversized_file_means_the_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("prefs.json");
        for contents in ["", "not json", r#"{"theme":"purple"}"#, r#"{"theme":7}"#] {
            fs::write(&path, contents).unwrap();
            assert_eq!(Prefs::load(path.clone()).theme(), Theme::Dark, "{contents}");
        }
        fs::write(&path, format!(r#"{{"theme":"light","pad":"{}"}}"#, "x".repeat(5000))).unwrap();
        assert_eq!(Prefs::load(path.clone()).theme(), Theme::Dark);
        fs::write(&path, r#"{"theme":"light","later":"additions are ignored"}"#).unwrap();
        assert_eq!(Prefs::load(path).theme(), Theme::Light);
    }

    fn prefs(dir: &tempfile::TempDir) -> Prefs {
        Prefs::load(dir.path().join("prefs.json"))
    }

    fn wrong() -> Result<()> {
        Err(Error::Decrypt)
    }

    #[test]
    fn a_wait_follows_too_many_wrong_passwords_and_grows() {
        let dir = tempfile::tempdir().unwrap();
        let prefs = prefs(&dir);
        assert_eq!(prefs.wrong_password_limit(), 5);
        let mut now = 1_000_000;
        // Four wrong ones cost nothing.
        for _ in 0..4 {
            assert!(matches!(prefs.try_unlock(now, wrong), Err(Error::Decrypt)));
            assert_eq!(prefs.unlock_wait(now), 0);
        }
        // From the fifth on there is a wait, twice as long each time, up to a quarter of an hour.
        for wait in [30, 60, 120, 240, 480, 900, 900, 900] {
            assert!(matches!(prefs.try_unlock(now, wrong), Err(Error::Decrypt)));
            assert_eq!(prefs.unlock_wait(now), wait);
            assert_eq!(prefs.unlock_wait(now + wait - 1), 1);
            assert_eq!(prefs.unlock_wait(now + wait), 0);
            now += wait;
        }
    }

    #[test]
    fn nothing_is_tried_during_a_wait() {
        let dir = tempfile::tempdir().unwrap();
        let prefs = prefs(&dir);
        prefs.set_wrong_password_limit(3).unwrap();
        for _ in 0..3 {
            let _ = prefs.try_unlock(500, wrong);
        }
        // Not even the right password is looked at, and the wait does not grow.
        let tried = std::cell::Cell::new(false);
        let refused = prefs.try_unlock(510, || {
            tried.set(true);
            Ok(())
        });
        assert!(matches!(refused, Err(Error::Wait(20))));
        assert!(!tried.get());
        assert_eq!(prefs.unlock_wait(529), 1);
        // Once it is over, the right password is taken and the count starts again.
        prefs.try_unlock(530, || Ok(())).unwrap();
        for _ in 0..2 {
            let _ = prefs.try_unlock(531, wrong);
        }
        assert_eq!(prefs.unlock_wait(531), 0);
    }

    #[test]
    fn closing_the_app_does_not_end_a_wait() {
        let dir = tempfile::tempdir().unwrap();
        for _ in 0..5 {
            let _ = prefs(&dir).try_unlock(2_000, wrong);
        }
        assert_eq!(prefs(&dir).unlock_wait(2_010), 20);
        assert!(matches!(prefs(&dir).try_unlock(2_010, || Ok(())), Err(Error::Wait(20))));
        // A right password afterwards leaves no trace in the file.
        prefs(&dir).try_unlock(2_030, || Ok(())).unwrap();
        assert_eq!(fs::read_to_string(dir.path().join("prefs.json")).unwrap(), r#"{"theme":"dark","wrongPasswordLimit":5}"#);
    }

    #[test]
    fn a_clock_set_back_does_not_lengthen_a_wait() {
        let dir = tempfile::tempdir().unwrap();
        let prefs = prefs(&dir);
        for _ in 0..5 {
            let _ = prefs.try_unlock(1_000_000, wrong);
        }
        assert_eq!(prefs.unlock_wait(500), 30);
        assert_eq!(prefs.unlock_wait(0), 30);
    }

    #[test]
    fn only_wrong_passwords_are_counted() {
        let dir = tempfile::tempdir().unwrap();
        let prefs = prefs(&dir);
        prefs.set_wrong_password_limit(3).unwrap();
        for _ in 0..10 {
            assert!(matches!(prefs.try_unlock(7, || Err(Error::NoVault)), Err(Error::NoVault)));
        }
        assert_eq!(prefs.unlock_wait(7), 0);
    }

    #[test]
    fn the_wait_can_be_turned_off_and_only_offered_limits_are_taken() {
        let dir = tempfile::tempdir().unwrap();
        let prefs = prefs(&dir);
        assert!(prefs.set_wrong_password_limit(4).is_err());
        assert!(prefs.set_wrong_password_limit(u32::MAX).is_err());
        assert_eq!(prefs.wrong_password_limit(), 5);
        prefs.set_wrong_password_limit(0).unwrap();
        for _ in 0..50 {
            let _ = prefs.try_unlock(9, wrong);
        }
        assert_eq!(prefs.unlock_wait(9), 0);
        assert_eq!(fs::read_to_string(dir.path().join("prefs.json")).unwrap(), r#"{"theme":"dark","wrongPasswordLimit":0}"#);
        // The theme and the limit are kept side by side.
        prefs.set_theme(Theme::Light).unwrap();
        prefs.set_wrong_password_limit(10).unwrap();
        let again = Prefs::load(dir.path().join("prefs.json"));
        assert_eq!((again.theme(), again.wrong_password_limit()), (Theme::Light, 10));
    }

    #[test]
    fn a_file_from_before_the_wait_existed_keeps_its_theme() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("prefs.json"), r#"{"theme":"light"}"#).unwrap();
        let prefs = prefs(&dir);
        assert_eq!((prefs.theme(), prefs.wrong_password_limit()), (Theme::Light, 5));
        // A limit that was never offered means the defaults, as any damage does.
        fs::write(dir.path().join("prefs.json"), r#"{"theme":"light","wrongPasswordLimit":1000000}"#).unwrap();
        assert_eq!(Prefs::load(dir.path().join("prefs.json")).wrong_password_limit(), 5);
    }

    #[test]
    fn each_theme_asks_the_window_for_the_right_thing() {
        assert_eq!(Theme::System.for_window(), None);
        assert_eq!(Theme::Light.for_window(), Some(tauri::Theme::Light));
        assert_eq!(Theme::Dark.for_window(), Some(tauri::Theme::Dark));
    }
}
