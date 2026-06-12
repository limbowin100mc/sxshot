import { useCallback, useEffect, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import * as ipc from "../lib/ipc";
import { assetUrl } from "../lib/assetUrl";
import type { CaptureRegion } from "../types";

interface Point {
  x: number;
  y: number;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Minimum selection size in CSS px before we treat it as a real region. */
const MIN_SIZE = 4;

function rectFromPoints(a: Point, b: Point): Rect {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  return { left, top, width, height };
}

/**
 * Region selector. The window is persistent: the backend parks a request
 * (frozen-frame path) and emits `overlay-reset`; we load the backdrop, then
 * call `show_overlay` so the window appears only when fully rendered.
 */
export default function RegionOverlay() {
  const [start, setStart] = useState<Point | null>(null);
  const [current, setCurrent] = useState<Point | null>(null);
  const [dragging, setDragging] = useState(false);
  const [frozenUrl, setFrozenUrl] = useState<string | null>(null);
  // Natural pixel size of the frozen frame == the window's physical size.
  const frameSizeRef = useRef<{ w: number; h: number } | null>(null);
  // Guard so we never submit twice per session (mouseup + a stray key).
  const submittedRef = useRef(false);

  const beginSession = useCallback((frozenPath: string) => {
    submittedRef.current = false;
    setStart(null);
    setCurrent(null);
    setDragging(false);

    // Cache-bust: the file path is identical every time, but its content is
    // new for each capture.
    const url = `${assetUrl(frozenPath)}?t=${Date.now()}`;
    const img = new Image();
    const reveal = () => {
      frameSizeRef.current = { w: img.naturalWidth, h: img.naturalHeight };
      setFrozenUrl(url);
      // Two RAFs: ensure the <img> has actually painted before showing.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          void invoke("show_overlay");
        }),
      );
    };
    img.onload = reveal;
    img.onerror = () => {
      // Backdrop failed — still show the overlay (transparent fallback).
      frameSizeRef.current = null;
      setFrozenUrl(null);
      void invoke("show_overlay");
    };
    img.src = url;
  }, []);

  /** CSS px -> frozen-frame physical px. The backdrop fills the window, so the
   *  ratio of its natural size to the viewport is the exact scale — robust
   *  even when the window spans monitors with different DPI. */
  const cssToPhysical = useCallback((): number => {
    const fs = frameSizeRef.current;
    if (fs && window.innerWidth > 0) return fs.w / window.innerWidth;
    return window.devicePixelRatio || 1;
  }, []);

  // Mount: check for a pending request (covers the race where the backend
  // parked one before this page finished loading), then listen for resets.
  useEffect(() => {
    let un: UnlistenFn | null = null;
    let cancelled = false;

    void invoke<string | null>("get_overlay_request")
      .then((path) => {
        if (!cancelled && path) beginSession(path);
      })
      .catch(() => {});

    void listen<string>("overlay-reset", (e) => {
      beginSession(e.payload);
    }).then((u) => {
      if (cancelled) u();
      else un = u;
    });

    return () => {
      cancelled = true;
      if (un) un();
    };
  }, [beginSession]);

  const submit = useCallback(async (region: CaptureRegion | null) => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    try {
      await ipc.submitRegion(region);
    } catch {
      // Backend hides the window; nothing else to do.
    }
  }, []);

  const cancel = useCallback(() => {
    void submit(null);
  }, [submit]);

  // Keyboard: Esc cancels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancel]);

  const onMouseDown = (e: React.MouseEvent) => {
    // Right-click cancels.
    if (e.button === 2) {
      cancel();
      return;
    }
    if (e.button !== 0) return;
    const p = { x: e.clientX, y: e.clientY };
    setStart(p);
    setCurrent(p);
    setDragging(true);
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    setCurrent({ x: e.clientX, y: e.clientY });
  };

  const onMouseUp = (e: React.MouseEvent) => {
    if (!dragging || !start) return;
    setDragging(false);
    const end = { x: e.clientX, y: e.clientY };
    const rect = rectFromPoints(start, end);

    if (rect.width < MIN_SIZE || rect.height < MIN_SIZE) {
      // Treat a click / tiny drag as a cancel.
      cancel();
      return;
    }

    // Convert CSS coords to offsets into the frozen virtual-desktop frame
    // (physical pixels), which is what the backend crops.
    const scale = cssToPhysical();
    const region: CaptureRegion = {
      x: Math.round(rect.left * scale),
      y: Math.round(rect.top * scale),
      width: Math.round(rect.width * scale),
      height: Math.round(rect.height * scale),
    };
    void submit(region);
  };

  const sel = start && current ? rectFromPoints(start, current) : null;
  const hasSelection = !!sel && (sel.width >= MIN_SIZE || sel.height >= MIN_SIZE);

  const dpr = cssToPhysical();

  // Position the dimension label near the selection, clamped on-screen.
  const labelPos = sel
    ? {
        left: Math.min(sel.left, window.innerWidth - 110),
        top: sel.top > 28 ? sel.top - 26 : sel.top + sel.height + 8,
      }
    : null;

  return (
    <div
      className="sx-overlay"
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Frozen screen frame as the backdrop. */}
      {frozenUrl && (
        <img className="sx-overlay__frozen" src={frozenUrl} alt="" draggable={false} />
      )}

      {/* Dim mask with a transparent "hole" cut out for the selection. */}
      <svg className="sx-overlay__mask" width="100%" height="100%">
        <defs>
          <mask id="region-hole">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {hasSelection && sel && (
              <rect
                x={sel.left}
                y={sel.top}
                width={sel.width}
                height={sel.height}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(0,0,0,0.35)"
          mask="url(#region-hole)"
        />
      </svg>

      {/* Selection border + corner handles. */}
      {hasSelection && sel && (
        <div
          className="sx-overlay__selection"
          style={{
            left: sel.left,
            top: sel.top,
            width: sel.width,
            height: sel.height,
          }}
        >
          <span className="sx-overlay__corner tl" />
          <span className="sx-overlay__corner tr" />
          <span className="sx-overlay__corner bl" />
          <span className="sx-overlay__corner br" />
        </div>
      )}

      {/* Live dimension label (physical pixels). */}
      {hasSelection && sel && labelPos && (
        <div
          className="sx-overlay__dims"
          style={{ left: labelPos.left, top: labelPos.top }}
        >
          {Math.round(sel.width * dpr)} × {Math.round(sel.height * dpr)}
        </div>
      )}

      {/* Instruction hint before the user starts dragging. */}
      {!hasSelection && (
        <div className="sx-overlay__hint">
          <span className="sx-overlay__hint-pill">
            Drag to select an area&nbsp;&nbsp;•&nbsp;&nbsp;Esc to cancel
          </span>
        </div>
      )}
    </div>
  );
}
