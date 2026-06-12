// SXshot Tauri backend entry point: wires plugins, managed state, the setup
// hook (storage init + global hotkeys), and registers all commands.

mod capture;
mod clipboard;
mod commands;
mod storage;

use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Builder as ShortcutBuilder, ShortcutState};

use commands::AppState;
use storage::Storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(
            ShortcutBuilder::new()
                .with_handler(move |app, shortcut, event| {
                    // Fire on key-press only, so each hotkey triggers once.
                    if event.state != ShortcutState::Pressed {
                        return;
                    }

                    // Match against the currently configured bindings (each
                    // action may have several; any of them triggers it).
                    let state = app.state::<AppState>();
                    let (is_fullscreen, is_region) = match state.hotkeys.lock() {
                        Ok(b) => (
                            b.fullscreen.contains(shortcut),
                            b.region.contains(shortcut),
                        ),
                        Err(_) => (false, false),
                    };

                    if is_fullscreen {
                        // Notify the main window; it drives the capture flow.
                        if let Err(e) = app.emit("hotkey-capture", "fullscreen") {
                            eprintln!("[sxshot] failed to emit hotkey-capture: {}", e);
                        }
                    } else if is_region {
                        if let Err(e) = commands::open_overlay(app) {
                            eprintln!("[sxshot] failed to open region overlay: {}", e);
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            // Resolve + create the storage directories and register managed state.
            let storage = Storage::resolve().map_err(Box::<dyn std::error::Error>::from)?;
            storage
                .ensure_dirs()
                .map_err(Box::<dyn std::error::Error>::from)?;
            let settings = storage.load_settings();
            app.manage(AppState::new(storage));

            // Register the configured global hotkeys. Failures (e.g. a key
            // already taken by another app) are logged, not fatal.
            if let Err(e) = commands::apply_hotkeys(app.handle(), &settings) {
                eprintln!("[sxshot] could not register hotkeys: {}", e);
            }

            // Pre-warm the overlay + preview windows (hidden) so the first
            // capture shows them instantly instead of paying webview startup.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = commands::ensure_overlay_window(&handle) {
                    eprintln!("[sxshot] overlay pre-warm failed: {}", e);
                }
                if let Err(e) = commands::ensure_preview_window(&handle) {
                    eprintln!("[sxshot] preview pre-warm failed: {}", e);
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_shots,
            commands::capture_screenshot,
            commands::delete_shot,
            commands::read_shot_base64,
            commands::save_edited_image,
            commands::copy_shot_to_clipboard,
            commands::copy_base64_to_clipboard,
            commands::export_shot,
            commands::list_monitors,
            commands::open_region_overlay,
            commands::submit_region,
            commands::reveal_in_explorer,
            commands::rename_shot,
            commands::get_settings,
            commands::set_settings,
            commands::get_overlay_request,
            commands::show_overlay,
            commands::get_pending_preview,
            commands::close_preview,
            commands::focus_main_editor,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
