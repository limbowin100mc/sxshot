import type { Canvas } from "fabric";
import { SX_EXTRA_PROPS } from "./types.ts";

/**
 * Undo/redo over fabric canvas JSON snapshots. We keep a bounded stack of
 * serialised states. `restoring` suppresses the change handlers while we
 * reload a snapshot so a restore never records itself as a new step.
 */
export class HistoryManager {
  private canvas: Canvas;
  private stack: string[] = [];
  private index = -1;
  private readonly cap: number;
  /** True while loadFromJSON is in flight — callers should skip recording. */
  public restoring = false;
  private onChange?: () => void;

  constructor(canvas: Canvas, cap = 50, onChange?: () => void) {
    this.canvas = canvas;
    this.cap = cap;
    this.onChange = onChange;
  }

  private snapshot(): string {
    // toObject serialises the canvas (incl. background) with our extra per-object
    // props so undo/redo round-trips the sxKind tags and lock flags.
    return JSON.stringify(this.canvas.toObject(SX_EXTRA_PROPS as string[]));
  }

  /** Capture the current state as the initial baseline (clears history). */
  reset(): void {
    this.stack = [this.snapshot()];
    this.index = 0;
    this.onChange?.();
  }

  /** Record the current canvas state as a new step. */
  record(): void {
    if (this.restoring) return;
    const snap = this.snapshot();
    // Skip no-op records (identical to current head).
    if (this.index >= 0 && this.stack[this.index] === snap) return;
    // Drop any redo branch.
    if (this.index < this.stack.length - 1) {
      this.stack = this.stack.slice(0, this.index + 1);
    }
    this.stack.push(snap);
    if (this.stack.length > this.cap) this.stack.shift();
    this.index = this.stack.length - 1;
    this.onChange?.();
  }

  canUndo(): boolean {
    return this.index > 0;
  }

  canRedo(): boolean {
    return this.index < this.stack.length - 1;
  }

  async undo(): Promise<void> {
    if (!this.canUndo()) return;
    this.index -= 1;
    await this.load(this.stack[this.index]);
  }

  async redo(): Promise<void> {
    if (!this.canRedo()) return;
    this.index += 1;
    await this.load(this.stack[this.index]);
  }

  private async load(json: string): Promise<void> {
    this.restoring = true;
    try {
      await this.canvas.loadFromJSON(JSON.parse(json));
      this.canvas.requestRenderAll();
    } finally {
      this.restoring = false;
      this.onChange?.();
    }
  }
}
