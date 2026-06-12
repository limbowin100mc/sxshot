// Tauri command layer. Every command returns `Result<T, String>` so the
// frontend receives rejections as plain strings.
//
// IMPORTANT: in Tauri 2, synchronous commands run on the MAIN thread. Anything
// that captures the screen, encodes an image, or touches the disk is marked
// `#[tauri::command(async)]` so it runs on a worker and never freezes the UI.

use std::io::Cursor;
use std::sync::Mutex;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::json;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::Shortcut;

use crate::capture;
use crate::clipboard;
use crate::storage::{self, CaptureRegion, MonitorInfo, SaveEditedRequest, Settings, Shot, Storage};

/// Currently registered hotkeys (parsed), so the handler can match events and
/// re-registration can unregister the old bindings. Each action may have
/// several bindings; any of them triggers it.
#[derive(Default)]
pub struct HotkeyBindings {
    pub fullscreen: Vec<Shortcut>,
    pub region: Vec<Shortcut>,
}

/// App-wide managed state: resolved storage paths + a lock guarding the index.
pub struct AppState {
    pub storage: Storage,
    pub index_lock: Mutex<()>,
    pub hotkeys: Mutex<HotkeyBindings>,
    /// Screen frame captured at the moment the region overlay was opened. The
    /// overlay displays it ("frozen screen") and the final crop samples it.
    pub frozen: Mutex<Option<image::RgbaImage>>,
    /// True if we hid the main window when opening the overlay and should
    /// restore it after the region flow finishes.
    pub restore_main: Mutex<bool>,
    /// Shot waiting to be displayed by the preview popup once it loads.
    pub pending_preview: Mutex<Option<Shot>>,
    /// Path to the frozen-frame image while an overlay request is in flight.
    /// The overlay page polls this on mount / reset so no event is ever missed.
    pub overlay_pending: Mutex<Option<String>>,
}

impl AppState {
    pub fn new(storage: Storage) -> Self {
        AppState {
            storage,
            index_lock: Mutex::new(()),
            hotkeys: Mutex::new(HotkeyBindings::default()),
            frozen: Mutex::new(None),
            restore_main: Mutex::new(false),
            pending_preview: Mutex::new(None),
            overlay_pending: Mutex::new(None),
        }
    }

    /// Replace the index entry whose id matches `shot.id`. Errors if not found.
    fn update_shot(&self, shot: &Shot) -> Result<(), String> {
        let _guard = self.index_lock.lock().map_err(|e| e.to_string())?;
        let mut shots = self.storage.load_index()?;
        let mut found = false;
        for existing in shots.iter_mut() {
            if existing.id == shot.id {
                *existing = shot.clone();
                found = true;
                break;
            }
        }
        if !found {
            return Err(format!("shot not found: {}", shot.id));
        }
        self.storage.save_index(&shots)
    }

    /// Remove the index entry with `id`, returning the removed shot.
    fn remove_shot(&self, id: &str) -> Result<Shot, String> {
        let _guard = self.index_lock.lock().map_err(|e| e.to_string())?;
        let mut shots = self.storage.load_index()?;
        let pos = shots
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| format!("shot not found: {}", id))?;
        let removed = shots.remove(pos);
        self.storage.save_index(&shots)?;
        Ok(removed)
    }

    /// Look up a shot by id (read-only).
    fn get_shot(&self, id: &str) -> Result<Shot, String> {
        let _guard = self.index_lock.lock().map_err(|e| e.to_string())?;
        let shots = self.storage.load_index()?;
        shots
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| format!("shot not found: {}", id))
    }
}

/// Persist an in-memory capture as a new shot and add it to the index. Holds
/// the index lock across name generation + write so concurrent captures can
/// never claim the same "sxshot-N".
fn persist_rgba(state: &AppState, rgba: image::RgbaImage) -> Result<Shot, String> {
    let _guard = state.index_lock.lock().map_err(|e| e.to_string())?;
    let mut shots = state.storage.load_index()?;

    let id = uuid::Uuid::new_v4().to_string();
    let name = storage::next_shot_name(&state.storage, &shots);
    let shot = capture::persist_capture(&state.storage, rgba, id, name)?;

    shots.push(shot.clone());
    state.storage.save_index(&shots)?;
    Ok(shot)
}

/// Hide the main window (if visible) so it never photobombs a capture.
/// Returns true if it was hidden and should be restored afterwards.
fn hide_main_for_capture(app: &AppHandle) -> bool {
    if let Some(main) = app.get_webview_window("main") {
        if main.is_visible().unwrap_or(false) && !main.is_minimized().unwrap_or(false) {
            let _ = main.hide();
            // Give the compositor a moment to remove the window. We are on a
            // worker thread, so this does not block the UI.
            std::thread::sleep(std::time::Duration::from_millis(160));
            return true;
        }
    }
    false
}

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// Restore the main window if `open_overlay` hid it.
fn restore_main_window(app: &AppHandle, state: &AppState) {
    let should = state
        .restore_main
        .lock()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or(false);
    if should {
        show_main(app);
    }
}

fn primary_monitor() -> Result<MonitorInfo, String> {
    let monitors = capture::list_monitors()?;
    monitors
        .iter()
        .find(|m| m.is_primary)
        .or_else(|| monitors.first())
        .cloned()
        .ok_or_else(|| "no monitors found".to_string())
}

// ---------------------------------------------------------------------------
// Hotkeys
// ---------------------------------------------------------------------------

/// Parse a hotkey string like "Control+Shift+Digit4" or "PrintScreen" into a
/// `Shortcut`. Accepts friendly aliases ("ctrl", bare digits/letters).
pub fn parse_hotkey(s: &str) -> Result<Shortcut, String> {
    use std::str::FromStr;
    use tauri_plugin_global_shortcut::{Code, Modifiers};

    let mut mods = Modifiers::empty();
    let mut code: Option<Code> = None;

    for raw in s.split('+') {
        let token = raw.trim();
        if token.is_empty() {
            continue;
        }
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods |= Modifiers::CONTROL,
            "shift" => mods |= Modifiers::SHIFT,
            "alt" | "option" => mods |= Modifiers::ALT,
            "super" | "win" | "cmd" | "command" | "meta" => mods |= Modifiers::SUPER,
            _ => {
                let norm = normalize_key(token);
                code = Some(
                    Code::from_str(&norm).map_err(|_| format!("unknown key: {}", token))?,
                );
            }
        }
    }

    let code = code.ok_or_else(|| format!("hotkey '{}' has no key", s))?;
    let mods = if mods.is_empty() { None } else { Some(mods) };
    Ok(Shortcut::new(mods, code))
}

/// Map friendly key names onto W3C `Code` variant names ("4" -> "Digit4").
fn normalize_key(t: &str) -> String {
    if t.len() == 1 {
        let c = t.chars().next().unwrap();
        if c.is_ascii_digit() {
            return format!("Digit{}", c);
        }
        if c.is_ascii_alphabetic() {
            return format!("Key{}", c.to_ascii_uppercase());
        }
    }
    let lower = t.to_ascii_lowercase();
    match lower.as_str() {
        "printscreen" | "prtsc" | "prtscn" | "print" => "PrintScreen".to_string(),
        "esc" | "escape" => "Escape".to_string(),
        "space" | "spacebar" => "Space".to_string(),
        _ => {
            // f1..f24 -> F1..F24
            if lower.starts_with('f') && lower[1..].chars().all(|c| c.is_ascii_digit()) {
                return lower.to_ascii_uppercase();
            }
            t.to_string()
        }
    }
}

/// Parse one action's hotkey list, skipping blanks and exact duplicates.
/// Returns (original string, parsed shortcut) pairs so error messages and
/// duplicate reports can show the user's own notation.
fn parse_bindings(list: &[String], what: &str) -> Result<Vec<(String, Shortcut)>, String> {
    let mut out: Vec<(String, Shortcut)> = Vec::new();
    for raw in list {
        let s = raw.trim();
        if s.is_empty() {
            continue;
        }
        let sc = parse_hotkey(s).map_err(|e| format!("{} hotkey '{}': {}", what, s, e))?;
        if out.iter().any(|(_, existing)| *existing == sc) {
            continue;
        }
        out.push((s.to_string(), sc));
    }
    Ok(out)
}

/// Parse + register every hotkey from `settings`, replacing any previously
/// registered bindings. All-or-nothing: one unregistrable key (e.g. taken by
/// another app) rolls the whole set back.
pub fn apply_hotkeys(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;

    let fs = parse_bindings(&settings.hotkey_fullscreen, "fullscreen")?;
    let rg = parse_bindings(&settings.hotkey_region, "region")?;

    if let Some((s, _)) = rg.iter().find(|(_, sc)| fs.iter().any(|(_, f)| f == sc)) {
        return Err(format!(
            "hotkey '{}' is assigned to both fullscreen and region",
            s
        ));
    }

    let state = app.state::<AppState>();
    let gs = app.global_shortcut();
    let mut bindings = state.hotkeys.lock().map_err(|e| e.to_string())?;

    // Drop every currently registered binding before claiming the new set.
    for old in bindings.fullscreen.drain(..) {
        let _ = gs.unregister(old);
    }
    for old in bindings.region.drain(..) {
        let _ = gs.unregister(old);
    }

    let mut claimed: Vec<Shortcut> = Vec::new();
    for (raw, sc) in fs.iter().chain(rg.iter()) {
        if let Err(e) = gs.register(*sc) {
            for done in claimed {
                let _ = gs.unregister(done);
            }
            return Err(format!("hotkey '{}': {}", raw, e));
        }
        claimed.push(*sc);
    }

    bindings.fullscreen = fs.into_iter().map(|(_, sc)| sc).collect();
    bindings.region = rg.into_iter().map(|(_, sc)| sc).collect();
    Ok(())
}

// ---------------------------------------------------------------------------
// Pre-warmed helper windows (overlay + preview). Created hidden at startup so
// showing them later is instant; afterwards they are hidden, never destroyed.
// ---------------------------------------------------------------------------

pub fn ensure_overlay_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window("overlay") {
        return Ok(win);
    }
    WebviewWindowBuilder::new(
        app,
        "overlay",
        WebviewUrl::App("index.html#/overlay".into()),
    )
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .focused(false)
    .build()
    .map_err(|e| e.to_string())
}

pub fn ensure_preview_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window("preview") {
        return Ok(win);
    }
    WebviewWindowBuilder::new(
        app,
        "preview",
        WebviewUrl::App("index.html#/preview".into()),
    )
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .focused(false)
    .build()
    .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Region overlay flow
// ---------------------------------------------------------------------------

/// Open the region-select overlay. The screen is captured FIRST ("frozen"), so
/// the overlay shows that still frame and the final crop samples it — the
/// overlay window can never contaminate the screenshot.
///
/// Handshake: we park the frozen-frame path in `overlay_pending` and emit
/// `overlay-reset`. The overlay page (whenever it is ready) pulls the request,
/// preloads the image, then calls `show_overlay` — so the window only becomes
/// visible once the backdrop is actually rendered.
pub fn open_overlay(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();

    let hid_main = hide_main_for_capture(app);
    *state.restore_main.lock().map_err(|e| e.to_string())? = hid_main;

    // Freeze the ENTIRE virtual desktop (all monitors composited) so the
    // selection overlay spans every screen, not just the primary.
    let frame = capture::capture_virtual_desktop()?;
    let (frame_w, frame_h) = frame.image.dimensions();

    // Write the frame as BMP (fast, no compression) for the overlay backdrop.
    // It is served via the asset protocol — far faster than base64 IPC.
    let frozen_path = state.storage.root.join("frozen.bmp");
    image::DynamicImage::ImageRgba8(frame.image.clone())
        .save_with_format(&frozen_path, image::ImageFormat::Bmp)
        .map_err(|e| e.to_string())?;
    *state.frozen.lock().map_err(|e| e.to_string())? = Some(frame.image);

    let win = ensure_overlay_window(app)?;
    win.set_position(PhysicalPosition::new(frame.origin_x, frame.origin_y))
        .map_err(|e| e.to_string())?;
    win.set_size(PhysicalSize::new(frame_w, frame_h))
        .map_err(|e| e.to_string())?;

    let path_str = frozen_path.to_string_lossy().to_string();
    *state.overlay_pending.lock().map_err(|e| e.to_string())? = Some(path_str.clone());
    let _ = win.emit("overlay-reset", path_str);
    Ok(())
}

/// The overlay page polls this on mount and on `overlay-reset`; a Some return
/// means "a selection was requested — here is the frozen frame to display".
#[tauri::command]
pub fn get_overlay_request(state: tauri::State<'_, AppState>) -> Result<Option<String>, String> {
    Ok(state.overlay_pending.lock().map_err(|e| e.to_string())?.clone())
}

/// Called by the overlay page once its backdrop has rendered.
#[tauri::command(async)]
pub fn show_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("overlay") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn open_region_overlay(app: AppHandle) -> Result<(), String> {
    open_overlay(&app)
}

#[tauri::command(async)]
pub fn submit_region(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    region: Option<CaptureRegion>,
) -> Result<(), String> {
    // Hide the overlay and bring the app back IMMEDIATELY — the actual pixels
    // are already frozen, so all the slow work can happen afterwards.
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.hide();
    }
    *state.overlay_pending.lock().map_err(|e| e.to_string())? = None;
    restore_main_window(&app, state.inner());

    let frozen = state.frozen.lock().map_err(|e| e.to_string())?.take();

    let result: Result<(), String> = (|| {
        if let Some(region) = region {
            // Region coords are offsets into the frozen virtual-desktop frame.
            let rgba = match frozen {
                Some(frame) => capture::crop_region(&frame, &region)?,
                None => capture::crop_region(&capture::capture_virtual_desktop()?.image, &region)?,
            };
            let shot = persist_rgba(state.inner(), rgba)?;
            app.emit("shot-captured", json!({ "shot": shot.clone() }))
                .map_err(|e| e.to_string())?;
            show_preview_popup(&app, &shot);
        }
        Ok(())
    })();

    let region_value = match region {
        Some(r) => serde_json::to_value(r).map_err(|e| e.to_string())?,
        None => serde_json::Value::Null,
    };
    app.emit("region-selected", json!({ "region": region_value }))
        .map_err(|e| e.to_string())?;

    result
}

// ---------------------------------------------------------------------------
// Quick-preview popup (bottom-right corner after each capture)
// ---------------------------------------------------------------------------

const PREVIEW_W: f64 = 300.0;
const PREVIEW_H: f64 = 230.0;
const PREVIEW_MARGIN: f64 = 16.0;

pub fn show_preview_popup(app: &AppHandle, shot: &Shot) {
    if let Err(e) = show_preview_popup_inner(app, shot) {
        eprintln!("[sxshot] preview popup failed: {}", e);
    }
}

fn show_preview_popup_inner(app: &AppHandle, shot: &Shot) -> Result<(), String> {
    let state = app.state::<AppState>();
    // Park the shot BEFORE any window work so the page can never miss it.
    *state.pending_preview.lock().map_err(|e| e.to_string())? = Some(shot.clone());

    let win = ensure_preview_window(app)?;

    let primary = primary_monitor()?;
    let scale = primary.scale_factor.max(0.5);

    // Size the window to the screenshot's aspect ratio (within a max box) so
    // the image fills it exactly — no letterboxing, no visible window frame.
    let ratio = shot.width.max(1) as f64 / shot.height.max(1) as f64;
    let mut wl = PREVIEW_W;
    let mut hl = wl / ratio;
    if hl > PREVIEW_H {
        hl = PREVIEW_H;
        wl = hl * ratio;
    }
    wl = wl.max(90.0);
    hl = hl.max(60.0);

    let w = (wl * scale) as u32;
    let h = (hl * scale) as u32;
    let margin = (PREVIEW_MARGIN * scale) as i32;
    let taskbar = (48.0 * scale) as i32;
    let x = primary.x + primary.width as i32 - w as i32 - margin;
    let y = primary.y + primary.height as i32 - h as i32 - margin - taskbar;

    win.set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    win.set_size(PhysicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    let _ = win.emit("preview-shot", shot);
    win.show().map_err(|e| e.to_string())?;
    Ok(())
}

/// The preview page calls this on mount to get the shot it should display.
#[tauri::command]
pub fn get_pending_preview(state: tauri::State<'_, AppState>) -> Result<Option<Shot>, String> {
    Ok(state.pending_preview.lock().map_err(|e| e.to_string())?.clone())
}

/// Hide the preview popup (Close button / auto-hide timer). The window is
/// kept alive so the next capture can show it instantly.
#[tauri::command]
pub fn close_preview(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("preview") {
        let _ = win.hide();
    }
    Ok(())
}

/// Focus the main window and open the editor for a shot (preview "Edit" button).
#[tauri::command]
pub fn focus_main_editor(app: AppHandle, id: String) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
    app.emit_to("main", "open-editor", id).map_err(|e| e.to_string())?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Library commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_shots(state: tauri::State<'_, AppState>) -> Result<Vec<Shot>, String> {
    let _guard = state.index_lock.lock().map_err(|e| e.to_string())?;
    let mut shots = state.storage.load_index()?;
    shots.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(shots)
}

#[tauri::command(async)]
pub fn capture_screenshot(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    kind: String,
    region: Option<CaptureRegion>,
    monitor_id: Option<u32>,
) -> Result<Shot, String> {
    let hid_main = hide_main_for_capture(&app);

    let captured: Result<image::RgbaImage, String> = match kind.as_str() {
        "region" => {
            let r = region.ok_or_else(|| "region capture requires a region".to_string())?;
            capture::capture_region(&r)
        }
        // "fullscreen" and "window" both fall back to a full monitor capture.
        _ => capture::capture_fullscreen(monitor_id),
    };

    // Bring the app back before the (slower) encode + disk work.
    if hid_main {
        show_main(&app);
    }

    let shot = persist_rgba(state.inner(), captured?)?;
    app.emit("shot-captured", json!({ "shot": shot.clone() }))
        .map_err(|e| e.to_string())?;
    show_preview_popup(&app, &shot);
    Ok(shot)
}

#[tauri::command(async)]
pub fn delete_shot(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let removed = state.remove_shot(&id)?;

    // Best-effort file removal; missing files should not fail the delete.
    let _ = std::fs::remove_file(&removed.path);
    let _ = std::fs::remove_file(&removed.thumb_path);

    app.emit("shot-deleted", id).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn read_shot_base64(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<String, String> {
    let shot = state.get_shot(&id)?;
    let bytes = std::fs::read(&shot.path).map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command(async)]
pub fn save_edited_image(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    req: SaveEditedRequest,
) -> Result<Shot, String> {
    let bytes = STANDARD.decode(req.base64_data.as_bytes()).map_err(|e| e.to_string())?;
    let dynimg = image::load_from_memory(&bytes).map_err(|e| e.to_string())?;
    let width = dynimg.width();
    let height = dynimg.height();

    if req.overwrite {
        let mut shot = state.get_shot(&req.shot_id)?;

        // Replace the original file in place.
        storage::save_png_fast(&dynimg, std::path::Path::new(&shot.path))?;
        storage::write_thumbnail(&dynimg, std::path::Path::new(&shot.thumb_path))?;

        shot.width = width;
        shot.height = height;
        shot.size_bytes = std::fs::metadata(&shot.path)
            .map_err(|e| e.to_string())?
            .len();

        state.update_shot(&shot)?;
        app.emit("shot-updated", shot.clone())
            .map_err(|e| e.to_string())?;
        // Re-show the corner popup with the edited pixels so the result can be
        // dragged out right away.
        show_preview_popup(&app, &shot);
        Ok(shot)
    } else {
        // Create a brand-new shot with the next sequential name.
        let rgba = dynimg.to_rgba8();
        let shot = persist_rgba(state.inner(), rgba)?;

        app.emit("shot-captured", json!({ "shot": shot.clone() }))
            .map_err(|e| e.to_string())?;
        show_preview_popup(&app, &shot);
        Ok(shot)
    }
}

#[tauri::command(async)]
pub fn copy_shot_to_clipboard(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let shot = state.get_shot(&id)?;
    let bytes = std::fs::read(&shot.path).map_err(|e| e.to_string())?;
    clipboard::copy_png_bytes(&bytes)
}

#[tauri::command(async)]
pub fn copy_base64_to_clipboard(base64_data: String) -> Result<(), String> {
    let bytes = STANDARD.decode(base64_data.as_bytes()).map_err(|e| e.to_string())?;
    clipboard::copy_png_bytes(&bytes)
}

#[tauri::command(async)]
pub fn export_shot(
    state: tauri::State<'_, AppState>,
    id: String,
    dest_path: String,
) -> Result<(), String> {
    let shot = state.get_shot(&id)?;
    let lower = dest_path.to_lowercase();
    let as_jpeg = lower.ends_with(".jpg") || lower.ends_with(".jpeg");

    if as_jpeg {
        let bytes = std::fs::read(&shot.path).map_err(|e| e.to_string())?;
        let dynimg = image::load_from_memory(&bytes).map_err(|e| e.to_string())?;
        // JPEG has no alpha channel; flatten to RGB8 before encoding.
        let rgb = image::DynamicImage::ImageRgb8(dynimg.to_rgb8());
        let mut buf = Cursor::new(Vec::new());
        rgb.write_to(&mut buf, image::ImageFormat::Jpeg)
            .map_err(|e| e.to_string())?;
        std::fs::write(&dest_path, buf.into_inner()).map_err(|e| e.to_string())?;
    } else {
        // PNG: a straight file copy preserves the original bytes exactly.
        std::fs::copy(&shot.path, &dest_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    capture::list_monitors()
}

#[tauri::command(async)]
pub fn reveal_in_explorer(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let shot = state.get_shot(&id)?;
    // explorer.exe /select,<path> opens the folder with the file highlighted.
    std::process::Command::new("explorer")
        .arg(format!("/select,{}", shot.path))
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn rename_shot(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    new_name: String,
) -> Result<Shot, String> {
    let new_name = new_name.trim().to_string();
    if new_name.is_empty() {
        return Err("name cannot be empty".to_string());
    }
    if new_name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("name contains invalid characters".to_string());
    }

    let mut shot = state.get_shot(&id)?;

    // Rename the file on disk to match (same folder, new stem).
    let old_path = std::path::PathBuf::from(&shot.path);
    if let Some(dir) = old_path.parent() {
        let new_path = dir.join(format!("{}.png", new_name));
        if new_path != old_path {
            if new_path.exists() {
                return Err(format!("a file named {}.png already exists", new_name));
            }
            std::fs::rename(&old_path, &new_path).map_err(|e| e.to_string())?;
            shot.path = new_path.to_string_lossy().to_string();
        }
    }

    shot.name = new_name;
    state.update_shot(&shot)?;
    app.emit("shot-updated", shot.clone())
        .map_err(|e| e.to_string())?;
    Ok(shot)
}

#[tauri::command]
pub fn get_settings(state: tauri::State<'_, AppState>) -> Result<Settings, String> {
    Ok(state.storage.load_settings())
}

#[tauri::command]
pub fn set_settings(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    // Validate the custom save folder (empty = default app-data location).
    let dir = settings.save_dir.trim();
    if !dir.is_empty() {
        let path = std::path::Path::new(dir);
        if !path.is_absolute() {
            return Err("Save folder must be an absolute path".to_string());
        }
        std::fs::create_dir_all(path)
            .map_err(|e| format!("Cannot use save folder: {}", e))?;
    }

    apply_hotkeys(&app, &settings)?;
    state.storage.save_settings(&settings)?;
    Ok(settings)
}
