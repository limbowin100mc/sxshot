import * as fabric from "fabric";
import type { Canvas, TPointerEventInfo, TPointerEvent, FabricObject } from "fabric";
import {
  type Tool,
  DEFAULT_COLOR,
  HIGHLIGHT_FILL,
} from "./types.ts";
import { pixelateRegion } from "./blur.ts";

export interface ToolControllerOptions {
  canvas: Canvas;
  /** Clean original image element for blur sampling. */
  getOriginalImage: () => HTMLImageElement | null;
  /** Called after a finished drawing so the orchestrator can record history. */
  onCommit: () => void;
  /** Called when the user finishes a crop drag and confirms via Editor UI. */
  onCropRectReady: (rect: { x: number; y: number; w: number; h: number } | null) => void;
}

interface DragState {
  startX: number;
  startY: number;
  obj: FabricObject | null;
}

const MIN_SIZE = 3;

/**
 * Owns all pointer-driven drawing. The Editor sets the active tool, color and
 * width; this controller installs/uninstalls fabric event handlers and builds
 * the appropriate object on drag.
 */
export class ToolController {
  private canvas: Canvas;
  private opts: ToolControllerOptions;

  private tool: Tool = "select";
  private color = DEFAULT_COLOR;
  private width = 4;
  private counterValue = 1;

  private drag: DragState | null = null;
  /** Live preview rectangle used by the crop tool. */
  private cropPreview: fabric.Rect | null = null;

  // Bound handlers (stable refs so we can remove them).
  private readonly onDown = (e: TPointerEventInfo<TPointerEvent>) => this.handleDown(e);
  private readonly onMove = (e: TPointerEventInfo<TPointerEvent>) => this.handleMove(e);
  private readonly onUp = () => this.handleUp();

  constructor(opts: ToolControllerOptions) {
    this.canvas = opts.canvas;
    this.opts = opts;
    this.canvas.on("mouse:down", this.onDown);
    this.canvas.on("mouse:move", this.onMove);
    this.canvas.on("mouse:up", this.onUp);
  }

  dispose(): void {
    this.canvas.off("mouse:down", this.onDown);
    this.canvas.off("mouse:move", this.onMove);
    this.canvas.off("mouse:up", this.onUp);
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.cancelCropPreview();
    const isSelect = tool === "select";
    this.canvas.selection = isSelect;
    this.canvas.defaultCursor = isSelect ? "default" : "crosshair";
    this.canvas.isDrawingMode = tool === "pen";

    if (tool === "pen") {
      const brush = new fabric.PencilBrush(this.canvas);
      brush.color = this.color;
      brush.width = this.width;
      this.canvas.freeDrawingBrush = brush;
    }

    // Lock object interactivity outside select mode so drags create shapes
    // instead of moving existing ones.
    this.canvas.forEachObject((o) => {
      o.selectable = isSelect;
      o.evented = isSelect;
    });
    if (!isSelect) this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
  }

  setColor(color: string): void {
    this.color = color;
    if (this.canvas.freeDrawingBrush) this.canvas.freeDrawingBrush.color = color;
    // Apply to active selection too.
    const active = this.canvas.getActiveObject();
    if (active) {
      applyColorToObject(active, color);
      this.canvas.requestRenderAll();
      this.opts.onCommit();
    }
  }

  setWidth(width: number): void {
    this.width = width;
    if (this.canvas.freeDrawingBrush) this.canvas.freeDrawingBrush.width = width;
    const active = this.canvas.getActiveObject();
    if (active && "strokeWidth" in active) {
      active.set("strokeWidth", width);
      this.canvas.requestRenderAll();
      this.opts.onCommit();
    }
  }

  resetCounter(): void {
    this.counterValue = 1;
  }

  // ---- pointer handlers -------------------------------------------------

  private scenePoint(e: TPointerEventInfo<TPointerEvent>): { x: number; y: number } {
    const p = this.canvas.getScenePoint(e.e);
    return { x: p.x, y: p.y };
  }

  private handleDown(e: TPointerEventInfo<TPointerEvent>): void {
    const tool = this.tool;
    if (tool === "select" || tool === "pen") return;

    const { x, y } = this.scenePoint(e);

    if (tool === "text") {
      this.placeText(x, y);
      return;
    }
    if (tool === "counter") {
      this.placeCounter(x, y);
      return;
    }

    // Drag-to-draw tools.
    this.drag = { startX: x, startY: y, obj: null };

    if (tool === "crop") {
      this.cancelCropPreview();
      this.cropPreview = new fabric.Rect({
        left: x,
        top: y,
        width: 1,
        height: 1,
        fill: "rgba(0,122,255,0.15)",
        stroke: "#007AFF",
        strokeWidth: 1,
        strokeDashArray: [6, 4],
        selectable: false,
        evented: false,
      });
      this.canvas.add(this.cropPreview);
    }
  }

  private handleMove(e: TPointerEventInfo<TPointerEvent>): void {
    if (!this.drag) return;
    const { x, y } = this.scenePoint(e);
    const { startX, startY } = this.drag;
    const left = Math.min(startX, x);
    const top = Math.min(startY, y);
    const w = Math.abs(x - startX);
    const h = Math.abs(y - startY);

    if (this.tool === "crop" && this.cropPreview) {
      this.cropPreview.set({ left, top, width: w, height: h });
      this.canvas.requestRenderAll();
      return;
    }

    // Arrow is rebuilt each move (group-local coords make in-place edits fiddly).
    if (this.tool === "arrow") {
      if (this.drag.obj) this.canvas.remove(this.drag.obj);
      const arrow = this.createArrow(startX, startY, x, y);
      this.drag.obj = arrow;
      this.canvas.add(arrow);
      this.canvas.requestRenderAll();
      return;
    }

    // Create the object lazily on first move so a bare click doesn't add one.
    if (!this.drag.obj) {
      this.drag.obj = this.createForTool(startX, startY);
      if (this.drag.obj) this.canvas.add(this.drag.obj);
    }
    const obj = this.drag.obj;
    if (!obj) return;

    switch (this.tool) {
      case "rect":
      case "highlight":
      case "blur":
        obj.set({ left, top, width: w, height: h });
        break;
      case "ellipse":
        (obj as fabric.Ellipse).set({ left, top, rx: w / 2, ry: h / 2 });
        break;
      case "line":
        (obj as fabric.Line).set({ x2: x, y2: y });
        break;
    }
    obj.setCoords();
    this.canvas.requestRenderAll();
  }

  private handleUp(): void {
    if (!this.drag) return;
    const drag = this.drag;
    this.drag = null;

    if (this.tool === "crop") {
      const r = this.cropPreview;
      if (r && (r.width ?? 0) > MIN_SIZE && (r.height ?? 0) > MIN_SIZE) {
        this.opts.onCropRectReady({
          x: r.left ?? 0,
          y: r.top ?? 0,
          w: r.width ?? 0,
          h: r.height ?? 0,
        });
      } else {
        this.cancelCropPreview();
        this.opts.onCropRectReady(null);
      }
      return;
    }

    const obj = drag.obj;
    if (!obj) return;

    // Discard zero-size shapes.
    const tooSmall =
      (obj.width ?? 0) < MIN_SIZE &&
      (obj.height ?? 0) < MIN_SIZE &&
      !(obj instanceof fabric.Line);
    if (tooSmall) {
      this.canvas.remove(obj);
      this.canvas.requestRenderAll();
      return;
    }

    if (this.tool === "blur") {
      this.finalizeBlur(obj as fabric.Rect);
      return;
    }

    obj.setCoords();
    this.canvas.setActiveObject(obj);
    this.canvas.requestRenderAll();
    this.opts.onCommit();
  }

  // ---- object factories -------------------------------------------------

  private createForTool(x: number, y: number): FabricObject | null {
    let obj: FabricObject | null = null;
    switch (this.tool) {
      case "rect":
        obj = new fabric.Rect({
          left: x,
          top: y,
          width: 1,
          height: 1,
          fill: "transparent",
          stroke: this.color,
          strokeWidth: this.width,
          strokeUniform: true,
        });
        tag(obj, "rect");
        break;
      case "ellipse":
        obj = new fabric.Ellipse({
          left: x,
          top: y,
          rx: 1,
          ry: 1,
          fill: "transparent",
          stroke: this.color,
          strokeWidth: this.width,
          strokeUniform: true,
        });
        tag(obj, "ellipse");
        break;
      case "line":
        obj = new fabric.Line([x, y, x, y], {
          stroke: this.color,
          strokeWidth: this.width,
          strokeUniform: true,
        });
        tag(obj, "line");
        break;
      case "highlight":
        obj = new fabric.Rect({
          left: x,
          top: y,
          width: 1,
          height: 1,
          fill: HIGHLIGHT_FILL,
          stroke: "transparent",
          strokeWidth: 0,
        });
        tag(obj, "highlight");
        break;
      case "blur":
        obj = new fabric.Rect({
          left: x,
          top: y,
          width: 1,
          height: 1,
          fill: "rgba(0,0,0,0.25)",
          stroke: "#ffffff",
          strokeWidth: 1,
          strokeDashArray: [4, 3],
        });
        // blur preview gets retagged when finalised
        break;
      default:
        obj = null;
    }
    return obj;
  }

  // ---- arrow ------------------------------------------------------------

  private createArrow(x1: number, y1: number, x2: number, y2: number): fabric.Group {
    const line = new fabric.Line([x1, y1, x2, y2], {
      stroke: this.color,
      strokeWidth: this.width,
      strokeUniform: true,
    });
    const head = new fabric.Triangle({
      left: x2,
      top: y2,
      originX: "center",
      originY: "center",
      width: this.width * 4 + 6,
      height: this.width * 4 + 6,
      fill: this.color,
      angle: angleDeg(x1, y1, x2, y2) + 90,
    });
    const group = new fabric.Group([line, head], {
      subTargetCheck: false,
    });
    tag(group, "arrow");
    return group;
  }

  // ---- text & counter ---------------------------------------------------

  private placeText(x: number, y: number): void {
    const tb = new fabric.Textbox("Text", {
      left: x,
      top: y,
      width: 220,
      fontSize: 28,
      fontWeight: "600",
      fontFamily:
        "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
      fill: this.color,
      editable: true,
    });
    tag(tb, "text");
    this.canvas.add(tb);
    this.canvas.setActiveObject(tb);
    // Enter editing immediately.
    tb.enterEditing();
    tb.selectAll();
    this.canvas.requestRenderAll();
    this.opts.onCommit();
  }

  private placeCounter(x: number, y: number): void {
    const r = 18;
    const circle = new fabric.Circle({
      radius: r,
      fill: this.color,
      originX: "center",
      originY: "center",
      left: 0,
      top: 0,
    });
    const label = new fabric.Textbox(String(this.counterValue), {
      fontSize: 22,
      fontWeight: "700",
      fill: "#ffffff",
      textAlign: "center",
      originX: "center",
      originY: "center",
      left: 0,
      top: 0,
      width: r * 2,
      editable: false,
    });
    const group = new fabric.Group([circle, label], {
      left: x - r,
      top: y - r,
    });
    tag(group, "counter");
    this.counterValue += 1;
    this.canvas.add(group);
    this.canvas.setActiveObject(group);
    this.canvas.requestRenderAll();
    this.opts.onCommit();
  }

  // ---- blur finalize ----------------------------------------------------

  private finalizeBlur(rect: fabric.Rect): void {
    const x = rect.left ?? 0;
    const y = rect.top ?? 0;
    const w = rect.width ?? 0;
    const h = rect.height ?? 0;
    this.canvas.remove(rect);

    const img = this.opts.getOriginalImage();
    const result = img ? pixelateRegion(img, x, y, w, h) : { dataUrl: null };

    if (result.dataUrl) {
      fabric.FabricImage.fromURL(result.dataUrl)
        .then((patch) => {
          patch.set({
            left: x,
            top: y,
            selectable: true,
            evented: true,
          });
          tag(patch, "blur");
          this.canvas.add(patch);
          this.canvas.setActiveObject(patch);
          this.canvas.requestRenderAll();
          this.opts.onCommit();
        })
        .catch(() => this.addBlurFallback(x, y, w, h));
    } else {
      this.addBlurFallback(x, y, w, h);
    }
  }

  private addBlurFallback(x: number, y: number, w: number, h: number): void {
    const cover = new fabric.Rect({
      left: x,
      top: y,
      width: w,
      height: h,
      fill: "rgba(0,0,0,0.85)",
    });
    tag(cover, "blur");
    this.canvas.add(cover);
    this.canvas.setActiveObject(cover);
    this.canvas.requestRenderAll();
    this.opts.onCommit();
  }

  // ---- crop preview lifecycle ------------------------------------------

  cancelCropPreview(): void {
    if (this.cropPreview) {
      this.canvas.remove(this.cropPreview);
      this.cropPreview = null;
      this.canvas.requestRenderAll();
    }
  }
}

// ---- helpers ------------------------------------------------------------

function angleDeg(x1: number, y1: number, x2: number, y2: number): number {
  return (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
}

function tag(obj: FabricObject, kind: string): void {
  (obj as FabricObject & { sxKind?: string }).sxKind = kind;
}

/** Recolor an annotation object based on its kind. */
export function applyColorToObject(obj: FabricObject, color: string): void {
  const kind = (obj as FabricObject & { sxKind?: string }).sxKind;
  if (kind === "highlight" || kind === "blur") return; // fixed styling

  if (obj instanceof fabric.Group) {
    obj.getObjects().forEach((child) => {
      if (child instanceof fabric.Triangle || child instanceof fabric.Circle) {
        child.set("fill", color);
      }
      if (
        typeof child.stroke === "string" &&
        child.stroke &&
        child.stroke !== "transparent"
      ) {
        child.set("stroke", color);
      }
    });
    return;
  }
  if (obj instanceof fabric.Textbox || obj instanceof fabric.IText) {
    obj.set("fill", color);
    return;
  }
  if ("stroke" in obj) {
    obj.set("stroke", color);
  }
}
