import {
  MousePointer2,
  Square,
  Circle,
  ArrowUpRight,
  Minus,
  Pencil,
  Type,
  Highlighter,
  Droplet,
  Crop,
  Hash,
  Undo2,
  Redo2,
  Copy,
  Save,
  Download,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize,
  X,
  Eraser,
  type LucideIcon,
} from "lucide-react";
import { type Tool, type WidthPreset, PALETTE, WIDTH_VALUES } from "./types.ts";

interface ToolDef {
  tool: Tool;
  icon: LucideIcon;
  label: string;
  shortcut: string;
}

const TOOLS: ToolDef[] = [
  { tool: "select", icon: MousePointer2, label: "Select", shortcut: "V" },
  { tool: "rect", icon: Square, label: "Rectangle", shortcut: "R" },
  { tool: "ellipse", icon: Circle, label: "Ellipse", shortcut: "O" },
  { tool: "arrow", icon: ArrowUpRight, label: "Arrow", shortcut: "A" },
  { tool: "line", icon: Minus, label: "Line", shortcut: "L" },
  { tool: "pen", icon: Pencil, label: "Pen", shortcut: "P" },
  { tool: "text", icon: Type, label: "Text", shortcut: "T" },
  { tool: "highlight", icon: Highlighter, label: "Highlight", shortcut: "H" },
  { tool: "blur", icon: Droplet, label: "Blur", shortcut: "B" },
  { tool: "counter", icon: Hash, label: "Counter", shortcut: "N" },
  { tool: "crop", icon: Crop, label: "Crop", shortcut: "C" },
];

const WIDTHS: { preset: WidthPreset; label: string }[] = [
  { preset: "s", label: "S" },
  { preset: "m", label: "M" },
  { preset: "l", label: "L" },
];

export interface ToolbarProps {
  tool: Tool;
  color: string;
  width: number;
  zoomPct: number;
  canUndo: boolean;
  canRedo: boolean;
  cropping: boolean;
  busy: boolean;
  onSelectTool: (t: Tool) => void;
  onSelectColor: (c: string) => void;
  onSelectWidth: (w: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onCopy: () => void;
  onSave: () => void;
  onSaveCopy: () => void;
  onExport: () => void;
  onClose: () => void;
  onConfirmCrop: () => void;
  onCancelCrop: () => void;
}

export default function Toolbar(props: ToolbarProps) {
  const {
    tool,
    color,
    width,
    zoomPct,
    canUndo,
    canRedo,
    cropping,
    busy,
  } = props;

  return (
    <div className="sx-toolbar" role="toolbar" aria-label="Editor tools">
      <div className="sx-tools">
        {TOOLS.map((t) => {
          const Icon = t.icon;
          const active = tool === t.tool;
          return (
            <button
              key={t.tool}
              type="button"
              className={"sx-tool" + (active ? " is-active" : "")}
              title={`${t.label} (${t.shortcut})`}
              aria-pressed={active}
              onClick={() => props.onSelectTool(t.tool)}
            >
              <Icon size={18} />
            </button>
          );
        })}
      </div>

      <div className="sx-sep" />

      <div className="sx-colors">
        {PALETTE.map((c) => (
          <button
            key={c}
            type="button"
            className={"sx-swatch" + (c === color ? " is-active" : "")}
            style={{ background: c }}
            title={c}
            aria-label={`Color ${c}`}
            onClick={() => props.onSelectColor(c)}
          />
        ))}
        <label className="sx-swatch sx-swatch-custom" title="Custom color">
          <input
            type="color"
            value={isHex(color) ? color : "#FF3B30"}
            onChange={(e) => props.onSelectColor(e.currentTarget.value)}
          />
        </label>
      </div>

      <div className="sx-sep" />

      <div className="sx-widths">
        {WIDTHS.map((w) => (
          <button
            key={w.preset}
            type="button"
            className={
              "sx-width" + (width === WIDTH_VALUES[w.preset] ? " is-active" : "")
            }
            title={`Width ${w.label}`}
            onClick={() => props.onSelectWidth(WIDTH_VALUES[w.preset])}
          >
            {w.label}
          </button>
        ))}
      </div>

      <div className="sx-sep" />

      <div className="sx-history">
        <button
          type="button"
          className="sx-tool"
          title="Undo (Ctrl+Z)"
          disabled={!canUndo}
          onClick={props.onUndo}
        >
          <Undo2 size={18} />
        </button>
        <button
          type="button"
          className="sx-tool"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!canRedo}
          onClick={props.onRedo}
        >
          <Redo2 size={18} />
        </button>
        <button
          type="button"
          className="sx-tool"
          title="Delete selected (Del)"
          onClick={props.onDeleteSelected}
        >
          <Trash2 size={18} />
        </button>
        <button
          type="button"
          className="sx-tool"
          title="Clear all annotations"
          onClick={props.onClearAll}
        >
          <Eraser size={18} />
        </button>
      </div>

      <div className="sx-spacer" />

      <div className="sx-zoom">
        <button type="button" className="sx-tool" title="Zoom out" onClick={props.onZoomOut}>
          <ZoomOut size={18} />
        </button>
        <button
          type="button"
          className="sx-zoom-pct"
          title="Fit to window"
          onClick={props.onZoomFit}
        >
          {zoomPct}%
        </button>
        <button type="button" className="sx-tool" title="Zoom in" onClick={props.onZoomIn}>
          <ZoomIn size={18} />
        </button>
        <button type="button" className="sx-tool" title="Fit" onClick={props.onZoomFit}>
          <Maximize size={18} />
        </button>
      </div>

      <div className="sx-sep" />

      <div className="sx-actions">
        {cropping ? (
          <>
            <button
              type="button"
              className="sx-btn sx-btn-primary"
              onClick={props.onConfirmCrop}
            >
              Apply crop
            </button>
            <button type="button" className="sx-btn" onClick={props.onCancelCrop}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="sx-btn"
              title="Copy to clipboard (Ctrl+C)"
              disabled={busy}
              onClick={props.onCopy}
            >
              <Copy size={16} />
              <span>Copy</span>
            </button>
            <button
              type="button"
              className="sx-btn sx-btn-primary"
              title="Save (Ctrl+S)"
              disabled={busy}
              onClick={props.onSave}
            >
              <Save size={16} />
              <span>Save</span>
            </button>
            <button
              type="button"
              className="sx-btn"
              title="Save as copy"
              disabled={busy}
              onClick={props.onSaveCopy}
            >
              <span>Save copy</span>
            </button>
            <button
              type="button"
              className="sx-btn"
              title="Export to file"
              disabled={busy}
              onClick={props.onExport}
            >
              <Download size={16} />
              <span>Export</span>
            </button>
          </>
        )}
        <button type="button" className="sx-tool sx-close" title="Close" onClick={props.onClose}>
          <X size={18} />
        </button>
      </div>
    </div>
  );
}

function isHex(c: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(c);
}
