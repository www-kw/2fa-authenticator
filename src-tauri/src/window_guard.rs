//! Locks the vault when Windows is locked, the user switches away, or the PC
//! sleeps, and keeps the window hidden from screen capture.

use std::sync::{
    atomic::{AtomicIsize, Ordering},
    OnceLock,
};

use tauri::{AppHandle, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::RemoteDesktop::{WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION},
    UI::{
        Shell::{DefSubclassProc, SetWindowSubclass},
        WindowsAndMessaging::{
            GetWindowDisplayAffinity, SetWindowDisplayAffinity, PBT_APMSUSPEND, WDA_EXCLUDEFROMCAPTURE, WM_ACTIVATE,
            WM_POWERBROADCAST, WM_SHOWWINDOW, WM_WINDOWPOSCHANGED, WM_WTSSESSION_CHANGE, WTS_CONSOLE_DISCONNECT,
            WTS_REMOTE_DISCONNECT, WTS_SESSION_LOCK,
        },
    },
};

static APP: OnceLock<AppHandle> = OnceLock::new();
static MAIN_WINDOW: AtomicIsize = AtomicIsize::new(0);

/// Must be called on the thread that owns the window.
pub fn watch(app: &AppHandle, window: &WebviewWindow) -> std::result::Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    let _ = APP.set(app.clone());
    MAIN_WINDOW.store(hwnd as isize, Ordering::Relaxed);
    // SAFETY: hwnd is our live window, and the callback is a static function.
    let ok = unsafe {
        SetWindowSubclass(hwnd, Some(on_message), 1, 0) != 0
            && WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) != 0
    };
    ok.then_some(()).ok_or_else(|| "could not watch for Windows lock events".into())
}

/// Tauri's `contentProtected` sets this once, but on some launches it is reset
/// within the first second, so it has to be checked and restored.
pub fn keep_hidden_from_capture() {
    let hwnd = MAIN_WINDOW.load(Ordering::Relaxed) as HWND;
    let mut affinity = 0;
    // SAFETY: both calls only take a window handle, and fail cleanly if it is stale.
    unsafe {
        if GetWindowDisplayAffinity(hwnd, &mut affinity) != 0 && affinity != WDA_EXCLUDEFROMCAPTURE {
            SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
        }
    }
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if matches!(message, WM_SHOWWINDOW | WM_ACTIVATE | WM_WINDOWPOSCHANGED) {
        keep_hidden_from_capture();
    }
    let event = wparam as u32;
    let should_lock = match message {
        WM_WTSSESSION_CHANGE => matches!(event, WTS_SESSION_LOCK | WTS_CONSOLE_DISCONNECT | WTS_REMOTE_DISCONNECT),
        WM_POWERBROADCAST => event == PBT_APMSUSPEND,
        _ => false,
    };
    if should_lock {
        if let Some(app) = APP.get() {
            crate::lock_now(app);
        }
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}
