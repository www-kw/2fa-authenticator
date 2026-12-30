//! The window has no frame from Windows: the interface draws its own. This is
//! the one thing that frame needs which the page cannot do, moving the window.

use tauri::WebviewWindow;
use windows_sys::Win32::{
    Foundation::{HWND, POINT},
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, ReleaseCapture, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{
            GetCursorPos, GetSystemMetrics, PostMessageW, HTCAPTION, SM_SWAPBUTTON, WM_NCLBUTTONDOWN,
        },
    },
};

/// Hands the mouse to Windows, as if it had been pressed on a title bar, so
/// that Windows moves the window until the button is let go.
///
/// Tauri's `start_dragging` is not used: it remembers that a move began and
/// forgets it only when a move ends, so that after one press without a move
/// it would never start another (tao 0.38).
///
/// Must be called on the thread that owns the window.
pub fn start_move(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as HWND;
    // SAFETY: these calls take a live window handle or nothing, and a pointer to a local.
    unsafe {
        // Windows would wait for a button that is already up, and take the next press for itself.
        if !primary_button_is_down() {
            return;
        }
        let mut at = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut at) == 0 {
            return;
        }
        ReleaseCapture();
        // Screen coordinates, each in 16 bits, x in the low half.
        let position = ((at.y as u16 as isize) << 16) | (at.x as u16 as isize);
        PostMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION as usize, position);
    }
}

/// The left button, or the right one when the user has swapped them.
unsafe fn primary_button_is_down() -> bool {
    let button = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
    // The top bit is set while the button is held.
    GetAsyncKeyState(button as i32) < 0
}
