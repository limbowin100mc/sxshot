import { useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { Pencil, X } from "lucide-react";
import * as ipc from "../lib/ipc";
import { assetUrl } from "../lib/assetUrl";
import type { Shot } from "../types";

/** Auto-hide the popup after this long with no interaction. */
const AUTO_HIDE_MS = 9000;

export default function PreviewPopup() {
  const [shot, setShot] = useState<Shot | null>(null);
  const [dragging, setDragging] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const hovered = useRef(false);

  const armAutoHide = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!hovered.current && !dragging) void ipc.closePreview();
      else armAutoHide(); // user is interacting — check again later
    }, AUTO_HIDE_MS);
  };

  useEffect(() => {
    let un: UnlistenFn | null = null;
    let cancelled = false;

    // Initial shot (set before the window was created)...
    void ipc
      .getPendingPreview()
      .then((s) => {
        if (!cancelled && s) setShot(s);
      })
      .catch(() => {});

    // ...and refreshes when a new capture replaces it.
    void listen<Shot>("preview-shot", (e) => {
      setShot(e.payload);
      armAutoHide();
    }).then((u) => {
      if (cancelled) u();
      else un = u;
    });

    armAutoHide();
    return () => {
      cancelled = true;
      if (un) un();
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cache-bust per shot object: after an edit the thumb path is unchanged but
  // its pixels are new, so a plain URL would show the stale cached image.
  const imgUrl = useMemo(
    () => (shot ? `${assetUrl(shot.thumbPath)}?t=${Date.now()}` : ""),
    [shot],
  );

  if (!shot) return null;

  async function onEdit(target: Shot) {
    try {
      await ipc.focusMainEditor(target.id);
      await ipc.closePreview();
    } catch {
      // Main window unavailable — leave the popup as-is.
    }
  }

  async function onDragStart(e: React.MouseEvent) {
    if (!shot || e.button !== 0) return;
    e.preventDefault();
    setDragging(true);
    try {
      // Native OS drag: dropping on a terminal pastes the file path; dropping
      // on Explorer/apps copies/opens the actual PNG.
      await startDrag({ item: [shot.path], icon: shot.thumbPath });
    } catch {
      // Drag cancelled or unsupported — non-fatal.
    } finally {
      setDragging(false);
      armAutoHide();
    }
  }

  return (
    <div
      className={"sx-preview-pop" + (dragging ? " is-dragging" : "")}
      onMouseEnter={() => {
        hovered.current = true;
      }}
      onMouseLeave={() => {
        hovered.current = false;
        armAutoHide();
      }}
      onMouseDown={(e) => void onDragStart(e)}
    >
      <img
        className="sx-preview-pop__img"
        src={imgUrl}
        alt=""
        draggable={false}
      />
      <button
        className="sx-preview-pop__edit"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => void onEdit(shot)}
        title="Open in editor"
      >
        <Pencil size={13} />
        <span>Edit</span>
      </button>
      <button
        className="sx-preview-pop__close"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => void ipc.closePreview()}
        title="Dismiss"
      >
        <X size={13} />
      </button>
    </div>
  );
}
