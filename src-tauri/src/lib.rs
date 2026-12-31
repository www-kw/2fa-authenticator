mod backup_codes;
mod clipboard;
mod commands;
mod error;
mod import;
mod logo;
mod otp;
mod prefs;
mod qr;
mod screen_pick;
mod session;
mod update;
mod vault;
mod window_frame;
mod window_guard;

use std::{
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use tauri::{webview::NewWindowResponse, AppHandle, Emitter, Manager, RunEvent, Url, WebviewWindowBuilder};

use clipboard::CodeClipboard;
use session::Session;

pub struct AppState(Mutex<Session>);

impl AppState {
    fn session(&self) -> MutexGuard<'_, Session> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub(crate) fn lock_now(app: &AppHandle) {
    let locked = app.state::<AppState>().session().lock();
    if locked {
        let _ = app.emit("locked", ());
    }
}

/// The interface may only ever show its own bundled pages.
fn is_own_page(url: &Url) -> bool {
    let own = matches!((url.scheme(), url.host_str()), ("http" | "https", Some("tauri.localhost")) | ("tauri", _));
    own || (cfg!(debug_assertions) && url.host_str() == Some("localhost") && url.port() == Some(1420))
}

fn vault_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    // Lets debug builds run against a throwaway vault. Absent from release builds.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("TWOFA_VAULT_DIR") {
        return Ok(PathBuf::from(dir).join("vault.2fa"));
    }
    Ok(app.path().app_local_data_dir()?.join("vault.2fa"))
}

pub fn run() {
    tauri::Builder::default()
        // First, so a second copy exits before it can touch the vault.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        // Used from Rust only. The interface is granted none of its commands.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(CodeClipboard::default())
        .manage(update::Updates::default())
        .manage(screen_pick::Picker::default())
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(AppState(Mutex::new(Session::new(vault_path(&handle)?))));

            // Read before the window exists, so it opens in the chosen theme.
            let prefs = prefs::Prefs::load(vault_path(&handle)?.with_file_name("prefs.json"));
            let theme = prefs.theme();
            app.manage(prefs);

            let config = app.config().app.windows.first().ok_or("missing window config")?.clone();
            let mut window = WebviewWindowBuilder::from_config(&handle, &config)?.theme(theme.for_window());
            if let Some(script) = theme.page_script() {
                window = window.initialization_script(script);
            }
            let window = window
                .on_navigation(is_own_page)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            prefs::paint_background(&window);
            window_guard::watch(&handle, &window)?;

            thread::spawn(move || loop {
                thread::sleep(Duration::from_millis(250));
                window_guard::keep_hidden_from_capture();
                let locked = handle.state::<AppState>().session().lock_if_idle(Instant::now());
                if locked {
                    let _ = handle.emit("locked", ());
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::create_vault,
            commands::unlock,
            commands::lock,
            commands::window_drag,
            commands::window_minimize,
            commands::window_close,
            commands::touch,
            commands::list_codes,
            commands::copy_code,
            commands::add_account,
            commands::rename_account,
            commands::delete_account,
            commands::copy_secret,
            commands::account_qr,
            commands::set_favourite,
            commands::set_logo,
            commands::choose_logo_image,
            commands::pick_logo_image,
            commands::create_folder,
            commands::rename_folder,
            commands::set_folder_collapsed,
            commands::delete_folder,
            commands::arrange,
            commands::get_backup_codes,
            commands::add_backup_codes,
            commands::set_backup_code_used,
            commands::delete_backup_code,
            commands::copy_backup_code,
            commands::scan_screen,
            commands::scan_area,
            commands::area_picked,
            commands::area_cancelled,
            commands::scan_image,
            commands::confirm_import,
            commands::cancel_import,
            commands::get_theme,
            commands::set_theme,
            commands::get_wrong_password_limit,
            commands::set_wrong_password_limit,
            commands::get_settings,
            commands::set_settings,
            commands::change_password,
            commands::export_backup,
            commands::import_backup,
            commands::check_update,
            commands::install_update,
        ])
        .build(tauri::generate_context!())
        .expect("failed to start the app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<CodeClipboard>().clear(None);
                app.state::<AppState>().session().lock();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_is_limited_to_bundled_pages() {
        for (url, allowed) in [
            ("http://tauri.localhost/", true),
            ("https://example.com/?stolen=1", false),
            ("http://tauri.localhost.evil.com/", false),
            ("file:///C:/x.html", false),
            ("data:text/html,x", false),
        ] {
            assert_eq!(is_own_page(&Url::parse(url).unwrap()), allowed, "{url}");
        }
    }
}
