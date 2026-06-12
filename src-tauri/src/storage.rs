// Storage layer: data types, on-disk paths, the metadata index, and helpers.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// A captured screenshot tracked in the library. Matches the TS `Shot` contract.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub id: String,
    pub path: String,
    pub thumb_path: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub created_at: i64,
    pub size_bytes: u64,
}

/// Info about a connected monitor. Matches the TS `MonitorInfo` contract.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub id: u32,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
    pub scale_factor: f64,
}

/// A rectangular region in physical pixels. Matches the TS `CaptureRegion`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureRegion {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Request to persist an edited image back to a shot. Matches `SaveEditedRequest`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveEditedRequest {
    pub shot_id: String,
    pub base64_data: String,
    pub overwrite: bool,
}

/// User-configurable settings. Each capture action can have MULTIPLE hotkeys;
/// any of them triggers it. Strings use the global-shortcut plugin format,
/// e.g. "PrintScreen", "Shift+Digit9" or "Control+Shift+Digit4".
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    #[serde(deserialize_with = "string_or_vec")]
    pub hotkey_fullscreen: Vec<String>,
    #[serde(deserialize_with = "string_or_vec")]
    pub hotkey_region: Vec<String>,
    /// Custom folder for saved screenshots. Empty = app data default.
    pub save_dir: String,
}

/// Accept both the legacy single-string form ("PrintScreen") and the current
/// list form (["PrintScreen", "Control+9"]) when reading settings.json, so
/// settings saved by older versions keep working.
fn string_or_vec<'de, D>(de: D) -> Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum OneOrMany {
        One(String),
        Many(Vec<String>),
    }
    Ok(match OneOrMany::deserialize(de)? {
        OneOrMany::One(s) => {
            if s.trim().is_empty() {
                Vec::new()
            } else {
                vec![s]
            }
        }
        OneOrMany::Many(v) => v,
    })
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            hotkey_fullscreen: vec!["PrintScreen".to_string()],
            hotkey_region: vec!["Control+Shift+4".to_string()],
            save_dir: String::new(),
        }
    }
}

/// Resolved storage paths for the app's data directory.
#[derive(Debug, Clone)]
pub struct Storage {
    pub root: PathBuf,
    pub shots_dir: PathBuf,
    pub thumbs_dir: PathBuf,
    pub index_path: PathBuf,
    pub settings_path: PathBuf,
}

/// Max dimension (px) for generated thumbnails; aspect ratio is preserved.
const THUMB_MAX: u32 = 360;

impl Storage {
    /// Resolve the storage paths under the OS local-data dir (`.../SXshot`).
    pub fn resolve() -> Result<Self, String> {
        let base = dirs::data_local_dir()
            .ok_or_else(|| "could not resolve OS local data directory".to_string())?;
        let root = base.join("SXshot");
        let shots_dir = root.join("shots");
        let thumbs_dir = root.join("thumbs");
        let index_path = root.join("index.json");
        let settings_path = root.join("settings.json");
        Ok(Storage {
            root,
            shots_dir,
            thumbs_dir,
            index_path,
            settings_path,
        })
    }

    /// Read settings; missing or corrupt file falls back to defaults.
    pub fn load_settings(&self) -> Settings {
        match fs::read(&self.settings_path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(_) => Settings::default(),
        }
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?;
        fs::write(&self.settings_path, json).map_err(|e| e.to_string())
    }

    /// Create the directory tree if it does not yet exist.
    pub fn ensure_dirs(&self) -> Result<(), String> {
        fs::create_dir_all(&self.shots_dir).map_err(|e| e.to_string())?;
        fs::create_dir_all(&self.thumbs_dir).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Directory where new screenshots are written: the user's custom folder
    /// from settings, or the app-data default.
    pub fn effective_shots_dir(&self) -> PathBuf {
        let s = self.load_settings();
        let trimmed = s.save_dir.trim();
        if trimmed.is_empty() {
            self.shots_dir.clone()
        } else {
            PathBuf::from(trimmed)
        }
    }

    /// Absolute path for a NEW shot's original PNG (respects the custom dir).
    /// `stem` is the file name without extension, e.g. "sxshot-7".
    pub fn shot_path(&self, stem: &str) -> PathBuf {
        self.effective_shots_dir().join(format!("{}.png", stem))
    }

    /// Absolute path to the thumbnail PNG for a shot id.
    pub fn thumb_path(&self, id: &str) -> PathBuf {
        self.thumbs_dir.join(format!("{}.png", id))
    }

    /// Read the metadata index. Returns an empty list if the file is missing.
    pub fn load_index(&self) -> Result<Vec<Shot>, String> {
        if !self.index_path.exists() {
            return Ok(Vec::new());
        }
        let bytes = fs::read(&self.index_path).map_err(|e| e.to_string())?;
        if bytes.is_empty() {
            return Ok(Vec::new());
        }
        let shots: Vec<Shot> = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        Ok(shots)
    }

    /// Persist the metadata index, pretty-printed for debuggability.
    pub fn save_index(&self, shots: &[Shot]) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(shots).map_err(|e| e.to_string())?;
        fs::write(&self.index_path, json).map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Next sequential screenshot name: "sxshot-1", "sxshot-2", ... Scans both the
/// index and the destination folder so we never overwrite an existing file
/// (e.g. when the user points save_dir at a folder that already has shots).
pub fn next_shot_name(storage: &Storage, index: &[Shot]) -> String {
    let mut max_n: u64 = 0;

    let mut consider = |stem: &str| {
        if let Some(rest) = stem.strip_prefix("sxshot-") {
            // Accept "sxshot-12" and also "sxshot-12 (edited)" style names.
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if !digits.is_empty() {
                if let Ok(n) = digits.parse::<u64>() {
                    max_n = max_n.max(n);
                }
            }
        }
    };

    for shot in index {
        consider(&shot.name);
    }
    if let Ok(entries) = fs::read_dir(storage.effective_shots_dir()) {
        for entry in entries.flatten() {
            if let Some(stem) = entry.path().file_stem().and_then(|s| s.to_str()) {
                consider(stem);
            }
        }
    }

    format!("sxshot-{}", max_n + 1)
}

/// Save a PNG with fast compression + adaptive filtering. The default `image`
/// encoder settings prioritise size; for screenshots, encode speed matters
/// far more than a few percent of file size.
pub fn save_png_fast(img: &image::DynamicImage, dest: &Path) -> Result<(), String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::ImageEncoder;

    let file = std::fs::File::create(dest).map_err(|e| e.to_string())?;
    let writer = std::io::BufWriter::new(file);
    let encoder = PngEncoder::new_with_quality(writer, CompressionType::Fast, FilterType::Adaptive);
    encoder
        .write_image(
            img.as_bytes(),
            img.width(),
            img.height(),
            img.color().into(),
        )
        .map_err(|e| e.to_string())
}

/// Generate (or regenerate) a thumbnail for `src` at `dest`, max dim `THUMB_MAX`.
pub fn write_thumbnail(
    src: &image::DynamicImage,
    dest: &Path,
) -> Result<(), String> {
    let thumb = src.thumbnail(THUMB_MAX, THUMB_MAX);
    save_png_fast(&thumb, dest)
}

