// Capture layer: enumerate monitors and grab the screen via xcap, then persist
// the original PNG + a thumbnail and return a fully-built `Shot`.
//
// These functions write files but do NOT touch the index mutex or emit Tauri
// events — that is the command layer's responsibility.

use image::{DynamicImage, RgbaImage};
use xcap::Monitor;

use crate::storage::{self, CaptureRegion, MonitorInfo, Shot, Storage};

/// List all connected monitors as `MonitorInfo`.
pub fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    let monitors = Monitor::all().map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(monitors.len());
    for m in &monitors {
        out.push(monitor_info(m)?);
    }
    Ok(out)
}

/// Convert an xcap `Monitor` into our serializable `MonitorInfo`.
fn monitor_info(m: &Monitor) -> Result<MonitorInfo, String> {
    Ok(MonitorInfo {
        id: m.id().map_err(|e| e.to_string())?,
        name: m.name().map_err(|e| e.to_string())?,
        x: m.x().map_err(|e| e.to_string())?,
        y: m.y().map_err(|e| e.to_string())?,
        width: m.width().map_err(|e| e.to_string())?,
        height: m.height().map_err(|e| e.to_string())?,
        is_primary: m.is_primary().map_err(|e| e.to_string())?,
        scale_factor: m.scale_factor().map_err(|e| e.to_string())? as f64,
    })
}

/// Pick the monitor matching `monitor_id`, else the primary, else the first.
fn pick_monitor(monitor_id: Option<u32>) -> Result<Monitor, String> {
    let monitors = Monitor::all().map_err(|e| e.to_string())?;
    if monitors.is_empty() {
        return Err("no monitors found".to_string());
    }

    if let Some(want) = monitor_id {
        for m in &monitors {
            if m.id().map_err(|e| e.to_string())? == want {
                return Ok(m.clone());
            }
        }
    }

    for m in &monitors {
        if m.is_primary().map_err(|e| e.to_string())? {
            return Ok(m.clone());
        }
    }

    // Fallback: first monitor.
    Ok(monitors.into_iter().next().expect("checked non-empty above"))
}

/// Capture a full monitor (primary, or the one matching `monitor_id`).
pub fn capture_fullscreen(monitor_id: Option<u32>) -> Result<RgbaImage, String> {
    let monitor = pick_monitor(monitor_id)?;
    monitor.capture_image().map_err(|e| e.to_string())
}

/// A capture of the ENTIRE virtual desktop (all monitors composited into one
/// image), plus the desktop-space origin of its top-left corner — needed to
/// position a window covering it, since the virtual origin can be negative
/// (e.g. a monitor placed left of the primary).
pub struct VirtualFrame {
    pub image: RgbaImage,
    pub origin_x: i32,
    pub origin_y: i32,
}

/// Capture every monitor and composite them at their desktop coordinates.
/// Gaps in the virtual desktop (uneven monitor sizes) stay black.
pub fn capture_virtual_desktop() -> Result<VirtualFrame, String> {
    let monitors = Monitor::all().map_err(|e| e.to_string())?;
    if monitors.is_empty() {
        return Err("no monitors found".to_string());
    }

    let mut grabs: Vec<(i32, i32, RgbaImage)> = Vec::with_capacity(monitors.len());
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);

    for m in &monitors {
        let x = m.x().map_err(|e| e.to_string())?;
        let y = m.y().map_err(|e| e.to_string())?;
        let img = m.capture_image().map_err(|e| e.to_string())?;
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + img.width() as i32);
        max_y = max_y.max(y + img.height() as i32);
        grabs.push((x, y, img));
    }

    let w = (max_x - min_x) as u32;
    let h = (max_y - min_y) as u32;
    let mut canvas = RgbaImage::from_pixel(w, h, image::Rgba([0, 0, 0, 255]));
    for (x, y, img) in grabs {
        image::imageops::overlay(&mut canvas, &img, (x - min_x) as i64, (y - min_y) as i64);
    }

    Ok(VirtualFrame {
        image: canvas,
        origin_x: min_x,
        origin_y: min_y,
    })
}

/// Capture the primary monitor then crop to `region` (region coords are physical
/// pixels in the primary monitor's coordinate space).
pub fn capture_region(region: &CaptureRegion) -> Result<RgbaImage, String> {
    let full = capture_fullscreen(None)?;
    crop_region(&full, region)
}

/// Crop an RGBA image to `region`, clamping to the image bounds so that a region
/// partially outside the captured area still yields a valid (smaller) image.
pub fn crop_region(full: &RgbaImage, region: &CaptureRegion) -> Result<RgbaImage, String> {
    let (img_w, img_h) = full.dimensions();

    // Clamp the origin into the image.
    let x = region.x.max(0) as u32;
    let y = region.y.max(0) as u32;
    if x >= img_w || y >= img_h {
        return Err("region origin is outside the captured screen".to_string());
    }

    // Clamp the extent so x + w / y + h never exceed the source dimensions.
    let w = region.width.min(img_w - x);
    let h = region.height.min(img_h - y);
    if w == 0 || h == 0 {
        return Err("region has zero area".to_string());
    }

    let dynimg = DynamicImage::ImageRgba8(full.clone());
    let cropped = image::imageops::crop_imm(&dynimg, x, y, w, h).to_image();
    Ok(cropped)
}

/// Persist an already-captured RGBA image as a new shot: write the original PNG,
/// a thumbnail, and return the built `Shot`. Does not touch the index or events.
/// The on-disk file is named after `name` ("sxshot-7.png"); `id` stays the
/// stable internal identifier (thumbnails, IPC).
pub fn persist_capture(
    storage: &Storage,
    image: RgbaImage,
    id: String,
    name: String,
) -> Result<Shot, String> {
    let width = image.width();
    let height = image.height();

    let dynimg = DynamicImage::ImageRgba8(image);

    let shot_path = storage.shot_path(&name);
    if let Some(parent) = shot_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    storage::save_png_fast(&dynimg, &shot_path)?;

    let thumb_path = storage.thumb_path(&id);
    storage::write_thumbnail(&dynimg, &thumb_path)?;

    let size_bytes = std::fs::metadata(&shot_path)
        .map_err(|e| e.to_string())?
        .len();

    let created_at = chrono::Local::now().timestamp_millis();

    Ok(Shot {
        id,
        path: shot_path.to_string_lossy().to_string(),
        thumb_path: thumb_path.to_string_lossy().to_string(),
        name,
        width,
        height,
        created_at,
        size_bytes,
    })
}
