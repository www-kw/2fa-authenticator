//! Choices that have to be known while the vault is still locked, kept in a
//! small plain file beside it. Only the theme so far: the lock screen is drawn
//! before any password is entered, so the theme cannot live inside the vault.
//!
//! Nothing here is secret, and a missing or damaged file means the defaults.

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

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    #[serde(default)]
    theme: Theme,
}

pub struct Prefs {
    path: PathBuf,
    theme: Mutex<Theme>,
}

impl Prefs {
    pub fn load(path: PathBuf) -> Self {
        let small = fs::metadata(&path).is_ok_and(|file| file.len() <= MAX_FILE_LEN);
        let saved = small.then(|| fs::read(&path).ok()).flatten().and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok());
        Self { path, theme: Mutex::new(saved.unwrap_or_default().theme) }
    }

    fn current(&self) -> MutexGuard<'_, Theme> {
        self.theme.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn theme(&self) -> Theme {
        *self.current()
    }

    /// Saved before it is kept, so memory and disk cannot disagree.
    pub fn set_theme(&self, theme: Theme) -> Result<()> {
        let mut current = self.current();
        let bytes = serde_json::to_vec(&Saved { theme }).map_err(|_| Error::Platform("The theme could not be saved.".into()))?;
        vault::write_atomic(&self.path, &bytes)?;
        *current = theme;
        Ok(())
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
        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"theme":"dark"}"#);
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

    #[test]
    fn each_theme_asks_the_window_for_the_right_thing() {
        assert_eq!(Theme::System.for_window(), None);
        assert_eq!(Theme::Light.for_window(), Some(tauri::Theme::Light));
        assert_eq!(Theme::Dark.for_window(), Some(tauri::Theme::Dark));
    }
}
