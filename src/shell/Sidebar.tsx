import { useMemo, useRef, useState } from "react";
import { Pencil, Copy, Trash2, FolderOpen, Search, ImageOff } from "lucide-react";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { useStore } from "../store";
import * as ipc from "../lib/ipc";
import { assetUrl } from "../lib/assetUrl";
import type { Shot } from "../types";
import { formatRelativeTime, errorMessage } from "./utils";

/** Pointer must travel this far (px) with the button held before a native
 *  drag starts, so plain clicks and double-clicks still work. */
const DRAG_THRESHOLD = 6;

export default function Sidebar() {
  const shots = useStore((s) => s.shots);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const openEditor = useStore((s) => s.openEditor);
  const showToast = useStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  /** Pending press that may become a drag once the pointer moves far enough. */
  const pressRef = useRef<{ id: string; x: number; y: number } | null>(null);

  // Newest first, then apply the name filter.
  const filtered = useMemo(() => {
    const sorted = [...shots].sort((a, b) => b.createdAt - a.createdAt);
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((s) => s.name.toLowerCase().includes(q));
  }, [shots, query]);

  async function onCopy(shot: Shot) {
    try {
      await ipc.copyShotToClipboard(shot.id);
      showToast("Copied to clipboard");
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  async function onDelete(shot: Shot) {
    try {
      await ipc.deleteShot(shot.id);
      // The shot-deleted event removes it from the store.
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  async function onReveal(shot: Shot) {
    try {
      await ipc.revealInExplorer(shot.id);
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  /** Native OS drag: dropping on a terminal pastes the file path; dropping on
   *  Explorer or another app hands over the actual PNG file. */
  async function beginNativeDrag(shot: Shot) {
    setDraggingId(shot.id);
    select(shot.id);
    try {
      await startDrag({ item: [shot.path], icon: shot.thumbPath });
    } catch {
      // Drag cancelled or unsupported — non-fatal.
    } finally {
      setDraggingId(null);
    }
  }

  function onRowMouseDown(e: React.MouseEvent, shot: Shot) {
    if (e.button !== 0) return;
    // Presses on the row's action buttons are clicks, never drags.
    if ((e.target as HTMLElement).closest(".shot-row__actions")) return;
    pressRef.current = { id: shot.id, x: e.clientX, y: e.clientY };
  }

  function onRowMouseMove(e: React.MouseEvent, shot: Shot) {
    const press = pressRef.current;
    if (!press || press.id !== shot.id) return;
    if ((e.buttons & 1) === 0) {
      pressRef.current = null; // button released outside — abandon
      return;
    }
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_THRESHOLD) return;
    pressRef.current = null;
    void beginNativeDrag(shot);
  }

  return (
    <aside className="sidebar">
      <div className="sidebar__search">
        <Search size={15} className="sidebar__search-icon" />
        <input
          type="text"
          placeholder="Search screenshots…"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          spellCheck={false}
        />
      </div>

      <div className="sidebar__list">
        {filtered.length === 0 ? (
          <div className="sidebar__empty">
            {shots.length === 0 ? (
              <>
                <ImageOff size={28} className="sidebar__empty-icon" />
                <p className="sidebar__empty-title">No screenshots yet</p>
                <p className="sidebar__empty-sub">
                  Capture a region or your screen to get started.
                </p>
              </>
            ) : (
              <>
                <Search size={24} className="sidebar__empty-icon" />
                <p className="sidebar__empty-title">No matches</p>
                <p className="sidebar__empty-sub">
                  Nothing matches “{query.trim()}”.
                </p>
              </>
            )}
          </div>
        ) : (
          filtered.map((shot) => (
            <div
              key={shot.id}
              className={
                "shot-row" +
                (shot.id === selectedId ? " is-selected" : "") +
                (shot.id === draggingId ? " is-dragging" : "")
              }
              onClick={() => select(shot.id)}
              onDoubleClick={() => openEditor(shot.id)}
              onMouseDown={(e) => onRowMouseDown(e, shot)}
              onMouseMove={(e) => onRowMouseMove(e, shot)}
              onMouseUp={() => {
                pressRef.current = null;
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter") openEditor(shot.id);
              }}
            >
              <div className="shot-row__thumb">
                <img
                  src={assetUrl(shot.thumbPath)}
                  alt={shot.name}
                  loading="lazy"
                  draggable={false}
                />
              </div>

              <div className="shot-row__meta">
                <span className="shot-row__name" title={shot.name}>
                  {shot.name}
                </span>
                <span className="shot-row__sub">
                  {formatRelativeTime(shot.createdAt)} · {shot.width}×{shot.height}
                </span>
              </div>

              <div className="shot-row__actions">
                <button
                  className="icon-btn"
                  title="Edit"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditor(shot.id);
                  }}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="icon-btn"
                  title="Copy"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopy(shot);
                  }}
                >
                  <Copy size={14} />
                </button>
                <button
                  className="icon-btn"
                  title="Reveal in Explorer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onReveal(shot);
                  }}
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  className="icon-btn icon-btn--danger"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(shot);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="sidebar__footer">
        {shots.length} {shots.length === 1 ? "screenshot" : "screenshots"}
      </div>
    </aside>
  );
}
