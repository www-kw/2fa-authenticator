//! Lets the user draw a box on the screen, as a screen capture tool does, and
//! returns a picture of what is inside it.
//!
//! A see-through window covers each monitor. Its page draws the box and says
//! where it is. Nothing is given to that page: a picture of the screen can hold
//! a setup key, so it is taken here, after the windows are gone.

use std::{
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};

use image::GrayImage;
use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use crate::error::{Error, Result};

/// The windows are named with this and the number of their monitor. `capabilities/pick.json`
/// grants windows with such names the two commands that report a box, and nothing else.
const LABEL: &str = "pick-";
/// A forgotten overlay would keep the screen covered.
const GIVES_UP_AFTER: Duration = Duration::from_secs(120);
/// A box smaller than this, in pixels of the screen, is a slip of the hand.
const SMALLEST_SIDE: u32 = 24;
/// Taken around the box as well: a code needs the empty margin around it to be read,
/// and a box drawn closely leaves it out.
const MARGIN: u32 = 16;
/// For the windows to be gone from the screen before its picture is taken.
const WINDOWS_CLOSE_IN: Duration = Duration::from_millis(200);

/// What a window's page reports: a box in the page's own units, or that the user gave up.
pub enum Picked {
    Area { window: String, x: f64, y: f64, width: f64, height: f64 },
    Cancelled,
}

/// Where reports go while a box is being drawn. Empty at other times, so a report then does nothing.
#[derive(Default)]
pub struct Picker(Mutex<Option<mpsc::Sender<Picked>>>);

impl Picker {
    fn slot(&self) -> std::sync::MutexGuard<'_, Option<mpsc::Sender<Picked>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// From a command, which must have checked `is_pick_window` first.
    pub fn report(&self, picked: Picked) {
        if let Some(waiting) = self.slot().as_ref() {
            let _ = waiting.send(picked);
        }
    }
}

pub fn is_pick_window(window: &WebviewWindow) -> bool {
    window.label().starts_with(LABEL)
}

/// One monitor and the window that covers it, in pixels of the screen.
struct Cover {
    label: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    /// Pixels of the screen for one unit of the page.
    scale: f64,
}

/// Shows the overlay and waits for a box. `None` when the user gave up, when
/// `keep_waiting` says no (the vault locked), or after two minutes.
pub fn pick(app: &AppHandle, keep_waiting: impl Fn() -> bool) -> Result<Option<GrayImage>> {
    let failed = || Error::Platform("The screen could not be shown for selecting.".into());
    let (reports, waiting) = mpsc::channel();
    let picker = app.state::<Picker>();
    {
        let mut slot = picker.slot();
        if slot.is_some() {
            return Err(Error::invalid("An area is already being selected."));
        }
        *slot = Some(reports.clone());
    }
    let main = app.get_webview_window("main");
    let covers = cover_monitors(app, &reports);
    let picked = match &covers {
        Ok(covers) if !covers.is_empty() => {
            // It would be in the way of what the user wants to select.
            if let Some(main) = &main {
                let _ = main.hide();
            }
            let started = Instant::now();
            loop {
                match waiting.recv_timeout(Duration::from_millis(250)) {
                    Ok(picked) => break picked,
                    Err(mpsc::RecvTimeoutError::Timeout) if keep_waiting() && started.elapsed() < GIVES_UP_AFTER => {}
                    Err(_) => break Picked::Cancelled,
                }
            }
        }
        _ => Picked::Cancelled,
    };

    *picker.slot() = None;
    for window in app.webview_windows().into_values().filter(is_pick_window) {
        let _ = window.destroy();
    }
    let outcome = match (covers, picked) {
        (Err(_), _) => Err(failed()),
        (Ok(covers), Picked::Area { window, x, y, width, height }) => {
            let cover = covers.iter().find(|cover| cover.label == window).ok_or_else(failed)?;
            thread::sleep(WINDOWS_CLOSE_IN);
            capture(cover, (x, y, width, height)).map(Some)
        }
        (Ok(covers), Picked::Cancelled) if covers.is_empty() => Err(failed()),
        (Ok(_), Picked::Cancelled) => Ok(None),
    };
    if let Some(main) = &main {
        let _ = main.show();
        let _ = main.set_focus();
    }
    outcome
}

fn cover_monitors(app: &AppHandle, reports: &mpsc::Sender<Picked>) -> tauri::Result<Vec<Cover>> {
    // WebView2 refuses a second window whose browser arguments differ from the first one's.
    let browser_arguments = app.config().app.windows.first().and_then(|main| main.additional_browser_args.clone());
    let pointer = app.cursor_position().ok();
    let mut covers = vec![];
    for (number, monitor) in app.available_monitors()?.into_iter().enumerate() {
        let (at, size) = (*monitor.position(), *monitor.size());
        let label = format!("{LABEL}{number}");
        let mut window = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("pick.html".into()))
            .title("Select the QR code")
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            // Whatever is drawn over the screen stays out of pictures of it.
            .content_protected(true)
            .incognito(true)
            .on_navigation(crate::is_own_page)
            .on_new_window(|_, _| NewWindowResponse::Deny);
        if let Some(arguments) = &browser_arguments {
            window = window.additional_browser_args(arguments);
        }
        let window = window.build()?;
        window.set_position(PhysicalPosition::new(at.x, at.y))?;
        window.set_size(PhysicalSize::new(size.width, size.height))?;
        // Closing one of them some other way, such as with Alt+F4, gives up for all.
        let gone = reports.clone();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
                let _ = gone.send(Picked::Cancelled);
            }
        });
        window.show()?;
        let under_pointer = pointer.is_some_and(|p| {
            let (x, y) = (p.x as i32, p.y as i32);
            x >= at.x && y >= at.y && x < at.x + size.width as i32 && y < at.y + size.height as i32
        });
        // The keyboard goes to the window the user is looking at, for the Escape key.
        if under_pointer || (pointer.is_none() && number == 0) {
            let _ = window.set_focus();
        }
        covers.push(Cover { label, x: at.x, y: at.y, width: size.width, height: size.height, scale: monitor.scale_factor() });
    }
    Ok(covers)
}

fn capture(cover: &Cover, area: (f64, f64, f64, f64)) -> Result<GrayImage> {
    let failed = || Error::Platform("The screen could not be captured.".into());
    let (left, top, width, height) = to_pixels(cover.scale, area, (cover.width, cover.height))
        .ok_or_else(|| Error::invalid("That area is too small. Draw the box around the whole QR code."))?;
    let monitors = xcap::Monitor::all().map_err(|_| failed())?;
    let monitor = monitors
        .iter()
        .find(|m| m.x().ok() == Some(cover.x) && m.y().ok() == Some(cover.y))
        .ok_or_else(failed)?;
    let shot = image::imageops::grayscale(&monitor.capture_image().map_err(|_| failed())?);
    // The picture and the window were measured apart, so the box is fitted to the picture once more.
    let (left, top) = (left.min(shot.width()), top.min(shot.height()));
    let (width, height) = (width.min(shot.width() - left), height.min(shot.height() - top));
    Ok(image::imageops::crop_imm(&shot, left, top, width, height).to_image())
}

/// A box in units of the page becomes one in pixels of the screen: with its margin,
/// kept inside the screen, and `None` if it is too small or makes no sense. The
/// numbers come from a page, so nothing about them is taken for granted.
fn to_pixels(scale: f64, (x, y, width, height): (f64, f64, f64, f64), (across, down): (u32, u32)) -> Option<(u32, u32, u32, u32)> {
    let sound = [scale, x, y, width, height].iter().all(|n| n.is_finite()) && scale > 0.0 && width > 0.0 && height > 0.0;
    if !sound {
        return None;
    }
    let edge = |at: f64, limit: u32| (at * scale).round().clamp(0.0, f64::from(limit)) as u32;
    let (left, top, right, bottom) = (edge(x, across), edge(y, down), edge(x + width, across), edge(y + height, down));
    if right.saturating_sub(left) < SMALLEST_SIDE || bottom.saturating_sub(top) < SMALLEST_SIDE {
        return None;
    }
    let (left, top) = (left.saturating_sub(MARGIN), top.saturating_sub(MARGIN));
    let (right, bottom) = ((right + MARGIN).min(across), (bottom + MARGIN).min(down));
    Some((left, top, right - left, bottom - top))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_box_is_scaled_and_given_a_margin() {
        assert_eq!(to_pixels(1.0, (100.0, 200.0, 300.0, 250.0), (1920, 1080)), Some((84, 184, 332, 282)));
        // One and a half pixels of the screen to a unit of the page.
        assert_eq!(to_pixels(1.5, (100.0, 200.0, 300.0, 250.0), (2880, 1620)), Some((134, 284, 482, 407)));
    }

    #[test]
    fn a_box_is_kept_inside_the_screen() {
        assert_eq!(to_pixels(1.0, (-50.0, -50.0, 200.0, 200.0), (1920, 1080)), Some((0, 0, 166, 166)));
        assert_eq!(to_pixels(1.0, (1800.0, 1000.0, 500.0, 500.0), (1920, 1080)), Some((1784, 984, 136, 96)));
        assert_eq!(to_pixels(1.0, (5000.0, 5000.0, 100.0, 100.0), (1920, 1080)), None);
    }

    #[test]
    fn a_box_that_is_too_small_or_makes_no_sense_is_refused() {
        assert_eq!(to_pixels(1.0, (10.0, 10.0, 23.0, 300.0), (1920, 1080)), None);
        assert_eq!(to_pixels(1.0, (10.0, 10.0, 300.0, -5.0), (1920, 1080)), None);
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(to_pixels(1.0, (bad, 10.0, 300.0, 300.0), (1920, 1080)), None);
            assert_eq!(to_pixels(1.0, (10.0, 10.0, bad, 300.0), (1920, 1080)), None);
            assert_eq!(to_pixels(bad, (10.0, 10.0, 300.0, 300.0), (1920, 1080)), None);
        }
        assert_eq!(to_pixels(0.0, (10.0, 10.0, 300.0, 300.0), (1920, 1080)), None);
        assert_eq!(to_pixels(1.0, (1e300, 10.0, 1e300, 300.0), (1920, 1080)), None);
    }
}
