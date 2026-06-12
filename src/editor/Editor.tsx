import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import * as fabric from "fabric";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import type { Shot } from "../types.ts";
import { saveEditedImage, copyBase64ToClipboard } from "../lib/ipc.ts";
import { useFabricCanvas } from "./useFabricCanvas.ts";
import { ToolController } from "./tools.ts";
import { HistoryManager } from "./history.ts";
import Toolbar from "./Toolbar.tsx";
import { type Tool, DEFAULT_COLOR, WIDTH_VALUES } from "./types.ts";
import "./editor.css";

export interface EditorProps {
  shotId: string;
  onClose: () => void;
  onSaved: (shot: Shot) => void;
}

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
const ZOOM_STEP = 1.2;

export default function Editor(props: EditorProps): JSX.Element {
  const { shotId, onClose, onSaved } = props;

  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const { canvas, originalImage, size, ready, error } = useFabricCanvas(
    canvasEl,
    shotId,
  );

  const [tool, setToolState] = useState<Tool>("select");
  const [color, setColor] = useState<string>(DEFAULT_COLOR);
  const [width, setWidth] = useState<number>(WIDTH_VALUES.m);
  const [zoom, setZoom] = useState<number>(1);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );

  const controllerRef = useRef<ToolController | null>(null);
  const historyRef = useRef<HistoryManager | null>(null);
  const originalImageRef = useRef<HTMLImageElement | null>(null);
  originalImageRef.current = originalImage;

  // Live drawing size (natural pixels). Mirrors the loaded image but is updated
  // in place after a crop so zoom/export math stays correct.
  const sizeRef = useRef<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (size) sizeRef.current = { width: size.width, height: size.height };
  }, [size]);

  // ---- history wiring ---------------------------------------------------

  const refreshHistoryFlags = useCallback(() => {
    const h = historyRef.current;
    setCanUndo(h?.canUndo() ?? false);
    setCanRedo(h?.canRedo() ?? false);
  }, []);

  // ---- tool controller + history setup ----------------------------------

  useEffect(() => {
    if (!canvas || !ready) return;

    const history = new HistoryManager(canvas, 50, refreshHistoryFlags);
    historyRef.current = history;
    history.reset();

    const controller = new ToolController({
      canvas,
      getOriginalImage: () => originalImageRef.current,
      onCommit: () => history.record(),
      onCropRectReady: (rect) => setCropRect(rect),
    });
    controllerRef.current = controller;
    controller.setTool("select");
    controller.setColor(DEFAULT_COLOR);
    controller.setWidth(WIDTH_VALUES.m);

    // Record on user-driven transforms (move/resize/rotate) and finished pen
    // strokes. Adds & deletes are recorded explicitly by their handlers so we
    // get exactly one history entry per logical action.
    const record = () => history.record();
    const onPathCreated = (e: { path: fabric.Path }) => {
      (e.path as fabric.Path & { sxKind?: string }).sxKind = "pen";
      history.record();
    };

    canvas.on("object:modified", record);
    canvas.on("path:created", onPathCreated);

    return () => {
      canvas.off("object:modified", record);
      canvas.off("path:created", onPathCreated);
      controller.dispose();
      controllerRef.current = null;
      historyRef.current = null;
    };
  }, [canvas, ready, refreshHistoryFlags]);

  // ---- fit to window on load -------------------------------------------

  const applyZoom = useCallback(
    (z: number) => {
      const sz = sizeRef.current;
      if (!canvas || !sz) return;
      const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
      canvas.setZoom(clamped);
      // Resize the visible canvas element to the zoomed dimensions while the
      // internal coordinate space stays at natural size.
      canvas.setDimensions(
        { width: sz.width * clamped, height: sz.height * clamped },
        { cssOnly: false },
      );
      canvas.requestRenderAll();
      setZoom(clamped);
    },
    [canvas],
  );

  const fitToWindow = useCallback(() => {
    const sz = sizeRef.current;
    const wrap = wrapRef.current;
    if (!sz || !wrap) return;
    // Layout not settled yet — retry on the next frame.
    if (wrap.clientWidth < 50 || wrap.clientHeight < 50) {
      requestAnimationFrame(() => fitToWindow());
      return;
    }
    const pad = 48;
    const availW = wrap.clientWidth - pad;
    const availH = wrap.clientHeight - pad;
    const z = Math.min(availW / sz.width, availH / sz.height, 1);
    applyZoom(z > 0 ? z : 1);
  }, [applyZoom]);

  // Fit on load and whenever the stage area changes size.
  useEffect(() => {
    if (!ready || !size) return;
    fitToWindow();
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => fitToWindow());
    ro.observe(wrap);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, size]);

  // ---- tool/color/width setters ----------------------------------------

  const selectTool = useCallback(
    (t: Tool) => {
      // Leaving crop without applying cancels the pending rect.
      if (tool === "crop" && t !== "crop") {
        controllerRef.current?.cancelCropPreview();
        setCropRect(null);
      }
      if (t === "counter") controllerRef.current?.resetCounter();
      setToolState(t);
      controllerRef.current?.setTool(t);
    },
    [tool],
  );

  const selectColor = useCallback((c: string) => {
    setColor(c);
    controllerRef.current?.setColor(c);
  }, []);

  const selectWidth = useCallback((w: number) => {
    setWidth(w);
    controllerRef.current?.setWidth(w);
  }, []);

  // ---- undo / redo ------------------------------------------------------

  const undo = useCallback(() => {
    void historyRef.current?.undo();
  }, []);
  const redo = useCallback(() => {
    void historyRef.current?.redo();
  }, []);

  // ---- delete / clear ---------------------------------------------------

  const deleteSelected = useCallback(() => {
    if (!canvas) return;
    const active = canvas.getActiveObjects();
    if (active.length === 0) return;
    active.forEach((o) => canvas.remove(o));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    historyRef.current?.record();
  }, [canvas]);

  const clearAll = useCallback(() => {
    if (!canvas) return;
    canvas.getObjects().forEach((o) => canvas.remove(o));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    historyRef.current?.record();
  }, [canvas]);

  // ---- zoom controls ----------------------------------------------------

  const zoomIn = useCallback(() => applyZoom(zoom * ZOOM_STEP), [applyZoom, zoom]);
  const zoomOut = useCallback(() => applyZoom(zoom / ZOOM_STEP), [applyZoom, zoom]);

  // Ctrl+scroll to zoom.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      applyZoom(zoom * factor);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyZoom, zoom]);

  // ---- export helpers ---------------------------------------------------

  /** Render the full-resolution annotated PNG as base64 (no data: prefix). */
  const renderBase64 = useCallback((): string | null => {
    const sz = sizeRef.current;
    if (!canvas || !sz) return null;
    const prevZoom = canvas.getZoom();
    const prevVt = canvas.viewportTransform
      ? ([...canvas.viewportTransform] as fabric.TMat2D)
      : null;
    const prevW = canvas.getWidth();
    const prevH = canvas.getHeight();
    try {
      // Reset viewport to identity and the element to natural size so the
      // export captures full-resolution pixels regardless of on-screen zoom.
      canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
      canvas.setDimensions(
        { width: sz.width, height: sz.height },
        { cssOnly: false },
      );
      const dataUrl = canvas.toDataURL({ format: "png", multiplier: 1 });
      return dataUrl.split(",")[1] ?? null;
    } catch {
      return null;
    } finally {
      // Restore the on-screen view.
      canvas.setDimensions({ width: prevW, height: prevH }, { cssOnly: false });
      if (prevVt) canvas.setViewportTransform(prevVt);
      canvas.setZoom(prevZoom);
      canvas.requestRenderAll();
    }
  }, [canvas]);

  const flashStatus = useCallback((msg: string) => {
    setStatus(msg);
    window.setTimeout(() => setStatus((s) => (s === msg ? null : s)), 2200);
  }, []);

  const doCopy = useCallback(async () => {
    const b64 = renderBase64();
    if (!b64) {
      flashStatus("Copy failed");
      return;
    }
    setBusy(true);
    try {
      await copyBase64ToClipboard(b64);
      flashStatus("Copied to clipboard");
    } catch {
      flashStatus("Copy failed");
    } finally {
      setBusy(false);
    }
  }, [renderBase64, flashStatus]);

  const doSave = useCallback(
    async (overwrite: boolean) => {
      const b64 = renderBase64();
      if (!b64) {
        flashStatus("Save failed");
        return;
      }
      setBusy(true);
      try {
        const shot = await saveEditedImage({ shotId, base64Data: b64, overwrite });
        flashStatus(overwrite ? "Saved" : "Saved as copy");
        onSaved(shot);
      } catch {
        flashStatus("Save failed");
      } finally {
        setBusy(false);
      }
    },
    [renderBase64, shotId, onSaved, flashStatus],
  );

  const doExport = useCallback(async () => {
    const b64 = renderBase64();
    if (!b64) {
      flashStatus("Export failed");
      return;
    }
    setBusy(true);
    try {
      const path = await save({
        defaultPath: "screenshot.png",
        filters: [{ name: "PNG", extensions: ["png"] }],
      });
      if (!path) return; // user cancelled
      const bytes = base64ToBytes(b64);
      await writeFile(path, bytes);
      flashStatus("Exported");
    } catch {
      flashStatus("Export failed");
    } finally {
      setBusy(false);
    }
  }, [renderBase64, flashStatus]);

  // ---- crop -------------------------------------------------------------

  const confirmCrop = useCallback(async () => {
    if (!canvas || !cropRect || !originalImageRef.current) return;
    const { x, y, w, h } = cropRect;
    const cw = Math.round(w);
    const ch = Math.round(h);
    if (cw < 2 || ch < 2) {
      controllerRef.current?.cancelCropPreview();
      setCropRect(null);
      return;
    }

    controllerRef.current?.cancelCropPreview();

    try {
      // Build a cropped copy of the clean original for the new background.
      const buf = document.createElement("canvas");
      buf.width = cw;
      buf.height = ch;
      const bctx = buf.getContext("2d");
      if (!bctx) throw new Error("no 2d context");
      bctx.drawImage(originalImageRef.current, x, y, cw, ch, 0, 0, cw, ch);
      const croppedUrl = buf.toDataURL("image/png");

      // Offset all annotation objects so they keep their position.
      canvas.getObjects().forEach((o) => {
        o.set({ left: (o.left ?? 0) - x, top: (o.top ?? 0) - y });
        o.setCoords();
      });

      // Resize canvas coordinate space and swap background.
      canvas.setDimensions({ width: cw, height: ch }, { cssOnly: false });
      const bg = await fabric.FabricImage.fromURL(croppedUrl);
      bg.set({ selectable: false, evented: false, left: 0, top: 0 });
      canvas.backgroundImage = bg;

      // Replace the clean original reference with the cropped pixels so future
      // blur/crop operations sample from the new content.
      const newOriginal = new Image();
      await new Promise<void>((resolve) => {
        newOriginal.onload = () => resolve();
        newOriginal.onerror = () => resolve();
        newOriginal.src = croppedUrl;
      });
      originalImageRef.current = newOriginal;

      // Update the cached size used by zoom/export math.
      sizeRef.current = { width: cw, height: ch };

      canvas.requestRenderAll();
      historyRef.current?.record();
      flashStatus("Cropped");
    } catch {
      flashStatus("Crop failed");
    } finally {
      setCropRect(null);
      selectTool("select");
      fitToWindow();
    }
  }, [canvas, cropRect, selectTool, fitToWindow, flashStatus]);

  const cancelCrop = useCallback(() => {
    controllerRef.current?.cancelCropPreview();
    setCropRect(null);
    selectTool("select");
  }, [selectTool]);

  // ---- keyboard shortcuts ----------------------------------------------

  useEffect(() => {
    const isEditingText = (): boolean => {
      const active = canvas?.getActiveObject();
      if (
        active &&
        (active instanceof fabric.Textbox || active instanceof fabric.IText) &&
        active.isEditing
      ) {
        return true;
      }
      const el = document.activeElement;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
    };

    const onKey = (e: KeyboardEvent) => {
      if (isEditingText()) return;
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        void doCopy();
        return;
      }
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void doSave(true);
        return;
      }
      if (mod) return; // don't hijack other ctrl combos

      switch (e.key) {
        case "Delete":
        case "Backspace":
          e.preventDefault();
          deleteSelected();
          break;
        case "Escape":
          if (cropRect) cancelCrop();
          break;
        case "v":
        case "V":
          selectTool("select");
          break;
        case "r":
        case "R":
          selectTool("rect");
          break;
        case "o":
        case "O":
          selectTool("ellipse");
          break;
        case "a":
        case "A":
          selectTool("arrow");
          break;
        case "l":
        case "L":
          selectTool("line");
          break;
        case "p":
        case "P":
          selectTool("pen");
          break;
        case "t":
        case "T":
          selectTool("text");
          break;
        case "h":
        case "H":
          selectTool("highlight");
          break;
        case "b":
        case "B":
          selectTool("blur");
          break;
        case "n":
        case "N":
          selectTool("counter");
          break;
        case "c":
        case "C":
          selectTool("crop");
          break;
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    canvas,
    cropRect,
    undo,
    redo,
    doCopy,
    doSave,
    deleteSelected,
    selectTool,
    cancelCrop,
  ]);

  const zoomPct = useMemo(() => Math.round(zoom * 100), [zoom]);

  return (
    <div className="sx-editor">
      <Toolbar
        tool={tool}
        color={color}
        width={width}
        zoomPct={zoomPct}
        canUndo={canUndo}
        canRedo={canRedo}
        cropping={cropRect !== null}
        busy={busy}
        onSelectTool={selectTool}
        onSelectColor={selectColor}
        onSelectWidth={selectWidth}
        onUndo={undo}
        onRedo={redo}
        onDeleteSelected={deleteSelected}
        onClearAll={clearAll}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onZoomFit={fitToWindow}
        onCopy={() => void doCopy()}
        onSave={() => void doSave(true)}
        onSaveCopy={() => void doSave(false)}
        onExport={() => void doExport()}
        onClose={onClose}
        onConfirmCrop={() => void confirmCrop()}
        onCancelCrop={cancelCrop}
      />

      <div className="sx-stage" ref={wrapRef}>
        {error ? (
          <div className="sx-error">Failed to load image: {error}</div>
        ) : !ready ? (
          <div className="sx-loading">Loading…</div>
        ) : null}
        <div className="sx-canvas-host">
          <canvas ref={setCanvasEl} />
        </div>
      </div>

      {status ? <div className="sx-status">{status}</div> : null}
    </div>
  );
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
