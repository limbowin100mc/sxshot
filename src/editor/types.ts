// Editor-local types. The shared app contract lives in ../types.ts and is not
// duplicated here — we only model state internal to the annotation editor.

/** The active drawing/selection tool. */
export type Tool =
  | "select"
  | "rect"
  | "ellipse"
  | "arrow"
  | "line"
  | "pen"
  | "text"
  | "highlight"
  | "blur"
  | "crop"
  | "counter";

/** A named stroke/brush width preset. */
export type WidthPreset = "s" | "m" | "l";

export const WIDTH_VALUES: Record<WidthPreset, number> = {
  s: 2,
  m: 4,
  l: 8,
};

/** Default annotation color (CleanShot-style red). */
export const DEFAULT_COLOR = "#FF3B30";

/** Highlighter fill. */
export const HIGHLIGHT_FILL = "rgba(255,235,59,0.4)";

/** The fixed palette shown in the toolbar. */
export const PALETTE: readonly string[] = [
  "#FF3B30", // red
  "#FF9500", // orange
  "#FFCC00", // yellow
  "#34C759", // green
  "#007AFF", // blue
  "#AF52DE", // purple
  "#FFFFFF", // white
  "#000000", // black
];

/** Keys we tag onto fabric objects so we can recognise them later. */
export type SxKind =
  | "rect"
  | "ellipse"
  | "arrow"
  | "line"
  | "pen"
  | "text"
  | "highlight"
  | "blur"
  | "counter";

/** Extra props we persist through canvas.toJSON so undo/redo keeps our metadata. */
export const SX_EXTRA_PROPS: readonly string[] = ["sxKind", "selectable", "evented"];
