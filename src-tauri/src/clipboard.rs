//! Copies codes without leaving them in clipboard history or cloud sync, and
//! clears them after a delay.

use std::{
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::Duration,
};

use arboard::{Clipboard, SetExtWindows};
use zeroize::Zeroizing;

use crate::error::{Error, Result};

#[derive(Default)]
struct Copied {
    generation: u64,
    text: Option<Zeroizing<String>>,
}

#[derive(Clone, Default)]
pub struct CodeClipboard(Arc<Mutex<Copied>>);

impl CodeClipboard {
    fn state(&self) -> MutexGuard<'_, Copied> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn copy(&self, code: String, clear_after: Duration) -> Result<()> {
        let code = Zeroizing::new(code);
        let mut state = self.state();
        Clipboard::new()
            .and_then(|mut c| {
                c.set().exclude_from_monitoring().exclude_from_cloud().exclude_from_history().text(code.as_str())
            })
            .map_err(|_| Error::Platform("The clipboard is in use by another app. Try again.".into()))?;
        state.generation += 1;
        state.text = Some(code);
        let generation = state.generation;
        drop(state);

        let this = self.clone();
        thread::spawn(move || {
            thread::sleep(clear_after);
            for _ in 0..10 {
                if this.clear(Some(generation)) {
                    break;
                }
                thread::sleep(Duration::from_millis(200));
            }
        });
        Ok(())
    }

    /// Clears the clipboard if it still holds our code. With a generation, does
    /// nothing if a newer copy has replaced it. Returns false to ask for a retry.
    pub fn clear(&self, generation: Option<u64>) -> bool {
        let mut state = self.state();
        if generation.is_some_and(|g| g != state.generation) {
            return true;
        }
        let Some(ours) = state.text.as_ref() else { return true };
        let Ok(mut clipboard) = Clipboard::new() else { return false };
        let done = match clipboard.get_text() {
            Ok(text) if Zeroizing::new(text.clone()).as_str() == ours.as_str() => clipboard.clear().is_ok(),
            Ok(_) | Err(arboard::Error::ContentNotAvailable) => true,
            Err(_) => false,
        };
        if done {
            state.text = None;
        }
        done
    }
}
