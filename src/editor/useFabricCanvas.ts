import { useEffect, useRef, useState } from "react";
import * as fabric from "fabric";
import { readShotBase64 } from "../lib/ipc.ts";

// Fabric v7 changed the default object origin from top-left to center, which
// shifts everything positioned via plain left/top by half its size — the
// background image ends up showing only its bottom-right quadrant. The whole
// editor (image placement, drag-to-draw shapes, blur sampling, crop math) is
// written in top-left coordinates, so restore the v6 defaults app-wide.
// Objects that genuinely need a center origin set it explicitly.
fabric.FabricObject.ownDefaults.originX = "left";
fabric.FabricObject.ownDefaults.originY = "top";

export interface FabricSetup {
  /** The live fabric canvas, or null until initialised. */
  canvas: fabric.Canvas | null;
  /** Clean copy of the original image for sampling (blur tool). */
  originalImage: HTMLImageElement | null;
  /** Natural pixel size of the loaded image. */
  size: { width: number; height: number } | null;
  /** True once the background image has loaded. */
  ready: boolean;
  /** Populated if loading failed. */
  error: string | null;
}

/**
 * Initialise a fabric canvas bound to `canvasEl`, load the shot image as the
 * (non-selectable) background, and keep a clean HTMLImageElement for sampling.
 *
 * Guards against React 19 StrictMode's double effect invocation via a ref flag,
 * and disposes the canvas on unmount.
 */
export function useFabricCanvas(
  canvasEl: HTMLCanvasElement | null,
  shotId: string,
): FabricSetup {
  const canvasRef = useRef<fabric.Canvas | null>(null);
  const initedForEl = useRef<HTMLCanvasElement | null>(null);
  const [canvas, setCanvas] = useState<fabric.Canvas | null>(null);
  const [originalImage, setOriginalImage] = useState<HTMLImageElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canvasEl) return;
    // StrictMode/double-render guard: only init once per DOM element.
    if (initedForEl.current === canvasEl && canvasRef.current) return;

    let disposed = false;

    const c = new fabric.Canvas(canvasEl, {
      backgroundColor: "#1b1b1f",
      preserveObjectStacking: true,
      selection: true,
      // Keep retina scaling off so canvas pixel size == image pixel size.
      enableRetinaScaling: false,
    });
    canvasRef.current = c;
    initedForEl.current = canvasEl;
    setCanvas(c);

    (async () => {
      try {
        const b64 = await readShotBase64(shotId);
        if (disposed) return;
        const dataUrl = "data:image/png;base64," + b64;

        // Clean image element for blur sampling.
        const cleanImg = await loadHtmlImage(dataUrl);
        if (disposed) return;
        setOriginalImage(cleanImg);

        // Fabric background image.
        const fImg = await fabric.FabricImage.fromURL(dataUrl, {
          crossOrigin: "anonymous",
        });
        if (disposed) return;

        const w = fImg.width ?? cleanImg.naturalWidth;
        const h = fImg.height ?? cleanImg.naturalHeight;

        c.setDimensions({ width: w, height: h });
        fImg.set({ selectable: false, evented: false, left: 0, top: 0 });
        c.backgroundImage = fImg;
        c.requestRenderAll();

        setSize({ width: w, height: h });
        setReady(true);
      } catch (e) {
        if (!disposed) setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      disposed = true;
      // Dispose asynchronously-safe: dispose() may return a promise in v7.
      try {
        void canvasRef.current?.dispose();
      } catch {
        /* ignore */
      }
      canvasRef.current = null;
      initedForEl.current = null;
    };
    // shotId change should re-init; canvasEl identity drives binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasEl, shotId]);

  return { canvas, originalImage, size, ready, error };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}
