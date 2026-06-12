// Clipboard helpers: place a PNG image onto the system clipboard via arboard.
// arboard expects raw RGBA8 bytes, so we decode the PNG with the `image` crate.

use std::borrow::Cow;

use arboard::{Clipboard, ImageData};

/// Put PNG-encoded bytes onto the system clipboard as an image.
pub fn copy_png_bytes(png_bytes: &[u8]) -> Result<(), String> {
    let dynimg = image::load_from_memory(png_bytes).map_err(|e| e.to_string())?;
    let rgba = dynimg.to_rgba8();
    let (width, height) = (rgba.width() as usize, rgba.height() as usize);
    let raw = rgba.into_raw();

    let mut clipboard = Clipboard::new().map_err(|e| e.to_string())?;
    clipboard
        .set_image(ImageData {
            width,
            height,
            bytes: Cow::from(raw),
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}
