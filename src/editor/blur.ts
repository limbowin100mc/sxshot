/**
 * Pixelation helper for the blur tool. We sample the clean original image
 * (never the annotated canvas) over a rectangle, downscale it into a tiny
 * buffer with smoothing off, then upscale it back — producing chunky blocks.
 *
 * Coordinates are in image/canvas pixel space (the fabric canvas is kept at
 * the image's natural size, so object coords map 1:1 onto the source image).
 */

export interface PixelateResult {
  /** PNG data URL of the pixelated patch, or null if it could not be produced. */
  dataUrl: string | null;
}

const BLOCK = 12; // approximate block size in source pixels

/**
 * Produce a pixelated PNG data URL for the given region of `source`.
 * Returns { dataUrl: null } on any failure so callers can fall back safely.
 */
export function pixelateRegion(
  source: CanvasImageSource & { width?: number; height?: number },
  x: number,
  y: number,
  w: number,
  h: number,
): PixelateResult {
  try {
    const width = Math.max(1, Math.round(w));
    const height = Math.max(1, Math.round(h));

    // Tiny buffer: number of blocks across/down (at least 1).
    const smallW = Math.max(1, Math.round(width / BLOCK));
    const smallH = Math.max(1, Math.round(height / BLOCK));

    const small = document.createElement("canvas");
    small.width = smallW;
    small.height = smallH;
    const sctx = small.getContext("2d");
    if (!sctx) return { dataUrl: null };
    // Draw the region downscaled.
    sctx.drawImage(source, x, y, width, height, 0, 0, smallW, smallH);

    const out = document.createElement("canvas");
    out.width = width;
    out.height = height;
    const octx = out.getContext("2d");
    if (!octx) return { dataUrl: null };
    octx.imageSmoothingEnabled = false;
    octx.drawImage(small, 0, 0, smallW, smallH, 0, 0, width, height);

    return { dataUrl: out.toDataURL("image/png") };
  } catch {
    return { dataUrl: null };
  }
}
