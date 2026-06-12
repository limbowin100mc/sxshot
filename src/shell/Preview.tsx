import { useEffect, useRef, useState } from "react";
import {
  Pencil,
  Copy,
  Download,
  Trash2,
  Check,
  X,
  ImageIcon,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { useStore } from "../store";
import * as ipc from "../lib/ipc";
import { assetUrl } from "../lib/assetUrl";
import type { Shot } from "../types";
import { formatTimestamp, formatBytes, errorMessage } from "./utils";

export default function Preview() {
  const shots = useStore((s) => s.shots);
  const selectedId = useStore((s) => s.selectedId);
  const openEditor = useStore((s) => s.openEditor);
  const upsertShot = useStore((s) => s.upsertShot);
  const showToast = useStore((s) => s.showToast);

  const shot = shots.find((s) => s.id === selectedId) ?? null;

  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Reset rename state whenever the selection changes.
  useEffect(() => {
    setRenaming(false);
    setDraftName(shot?.name ?? "");
  }, [shot?.id, shot?.name]);

  useEffect(() => {
    if (renaming) inputRef.current?.select();
  }, [renaming]);

  if (!shot) {
    return (
      <section className="preview preview--empty">
        <div className="preview__placeholder">
          <ImageIcon size={40} className="preview__placeholder-icon" />
          <p className="preview__placeholder-title">No screenshot selected</p>
          <p className="preview__placeholder-sub">
            Select a screenshot from the library, or capture a new one.
          </p>
        </div>
      </section>
    );
  }

  async function commitRename(target: Shot) {
    const next = draftName.trim();
    if (!next || next === target.name) {
      setRenaming(false);
      setDraftName(target.name);
      return;
    }
    try {
      const updated = await ipc.renameShot(target.id, next);
      upsertShot(updated);
      showToast("Renamed");
    } catch (err) {
      showToast(errorMessage(err));
      setDraftName(target.name);
    } finally {
      setRenaming(false);
    }
  }

  async function onCopy(target: Shot) {
    try {
      await ipc.copyShotToClipboard(target.id);
      showToast("Copied to clipboard");
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  async function onExport(target: Shot) {
    try {
      const path = await save({
        defaultPath: target.name + ".png",
        filters: [{ name: "Image", extensions: ["png", "jpg"] }],
      });
      if (!path) return;
      await ipc.exportShot(target.id, path);
      showToast("Exported");
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  async function onDelete(target: Shot) {
    try {
      await ipc.deleteShot(target.id);
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  return (
    <section className="preview">
      <header className="preview__header">
        <div className="preview__title-block">
          {renaming ? (
            <div className="preview__rename">
              <input
                ref={inputRef}
                className="preview__rename-input"
                value={draftName}
                onChange={(e) => setDraftName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename(shot);
                  if (e.key === "Escape") {
                    setRenaming(false);
                    setDraftName(shot.name);
                  }
                }}
                spellCheck={false}
              />
              <button
                className="icon-btn"
                title="Save name"
                onClick={() => commitRename(shot)}
              >
                <Check size={15} />
              </button>
              <button
                className="icon-btn"
                title="Cancel"
                onClick={() => {
                  setRenaming(false);
                  setDraftName(shot.name);
                }}
              >
                <X size={15} />
              </button>
            </div>
          ) : (
            <h2
              className="preview__name"
              title="Double-click to rename"
              onDoubleClick={() => setRenaming(true)}
            >
              {shot.name}
              <button
                className="icon-btn preview__rename-btn"
                title="Rename"
                onClick={() => setRenaming(true)}
              >
                <Pencil size={13} />
              </button>
            </h2>
          )}
          <p className="preview__subtitle">
            {shot.width}×{shot.height} · {formatBytes(shot.sizeBytes)} ·{" "}
            {formatTimestamp(shot.createdAt)}
          </p>
        </div>

        <div className="preview__actions">
          <button
            className="btn btn--accent"
            onClick={() => openEditor(shot.id)}
            title="Edit & annotate"
          >
            <Pencil size={15} />
            <span>Edit</span>
          </button>
          <button className="btn" onClick={() => onCopy(shot)} title="Copy">
            <Copy size={15} />
            <span>Copy</span>
          </button>
          <button className="btn" onClick={() => onExport(shot)} title="Export">
            <Download size={15} />
            <span>Export</span>
          </button>
          <button
            className="btn btn--danger-ghost"
            onClick={() => onDelete(shot)}
            title="Delete"
          >
            <Trash2 size={15} />
          </button>
        </div>
      </header>

      <div className="preview__stage">
        <div className="preview__canvas">
          <img
            key={shot.id}
            className="preview__image"
            src={assetUrl(shot.path)}
            alt={shot.name}
            draggable={false}
          />
        </div>
      </div>
    </section>
  );
}
