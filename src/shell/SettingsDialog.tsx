import { useEffect, useState } from "react";
import { X, Plus, Keyboard, RotateCcw, FolderOpen } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useStore } from "../store";
import type { Settings } from "../types";
import { errorMessage } from "./utils";

const DEFAULTS: Settings = {
  hotkeyFullscreen: ["PrintScreen"],
  hotkeyRegion: ["Control+Shift+4"],
  saveDir: "",
};

/** Convert a keydown event into a global-shortcut hotkey string, or null if
 *  only modifiers are held so far. */
function hotkeyFromEvent(e: React.KeyboardEvent): string | null {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Control");
  if (e.shiftKey) mods.push("Shift");
  if (e.altKey) mods.push("Alt");
  if (e.metaKey) mods.push("Super");

  const code = e.code;
  if (
    code.startsWith("Control") ||
    code.startsWith("Shift") ||
    code.startsWith("Alt") ||
    code.startsWith("Meta")
  ) {
    return null; // modifier only — keep recording
  }

  // Friendly names: "Digit4" -> "4", "KeyA" -> "A"; others pass through
  // (PrintScreen, F1..F24, Space, Escape, ...).
  let key = code;
  if (code.startsWith("Digit")) key = code.slice(5);
  else if (code.startsWith("Key")) key = code.slice(3);

  return [...mods, key].join("+");
}

/** "Control+Shift+4" -> "Ctrl+Shift+4" for compact chip display. */
function prettyHotkey(hk: string): string {
  return hk
    .replace(/Control/g, "Ctrl")
    .replace(/Digit(\d)/g, "$1")
    .replace(/Key([A-Z])/g, "$1");
}

interface HotkeyListProps {
  label: string;
  hint: string;
  values: string[];
  /** Hotkeys already bound elsewhere (the other action's list). */
  taken: string[];
  onChange: (values: string[]) => void;
  onConflict: (msg: string) => void;
}

/** A list of removable hotkey chips plus an "add" recorder button, so each
 *  action can be triggered by any number of key combinations. */
function HotkeyList({ label, hint, values, taken, onChange, onConflict }: HotkeyListProps) {
  const [recording, setRecording] = useState(false);

  return (
    <div className="settings__row">
      <div className="settings__row-text">
        <div className="settings__row-label">{label}</div>
        <div className="settings__row-hint">{hint}</div>
      </div>
      <div className="hotkey-list">
        {values.length === 0 && <span className="hotkey-list__empty">No hotkey</span>}
        {values.map((hk) => (
          <span className="hotkey-chip" key={hk} title={hk}>
            <span>{prettyHotkey(hk)}</span>
            <button
              type="button"
              className="hotkey-chip__remove"
              title="Remove hotkey"
              onClick={() => onChange(values.filter((v) => v !== hk))}
            >
              <X size={12} />
            </button>
          </span>
        ))}
        <button
          type="button"
          className={"hotkey-input hotkey-add" + (recording ? " is-recording" : "")}
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Escape") {
              setRecording(false);
              return;
            }
            const hk = hotkeyFromEvent(e);
            if (!hk) return;
            setRecording(false);
            if (values.includes(hk)) return; // already in this list — no-op
            if (taken.includes(hk)) {
              onConflict(`${prettyHotkey(hk)} is already used by the other action`);
              return;
            }
            onChange([...values, hk]);
          }}
        >
          {recording ? (
            <>
              <Keyboard size={13} />
              <span>Press keys…</span>
            </>
          ) : (
            <>
              <Plus size={13} />
              <span>Add</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export default function SettingsDialog() {
  const settings = useStore((s) => s.settings);
  const saveSettings = useStore((s) => s.saveSettings);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const showToast = useStore((s) => s.showToast);

  const [draft, setDraft] = useState<Settings>(settings ?? DEFAULTS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) setDraft(settings);
  }, [settings]);

  const close = () => setSettingsOpen(false);

  async function save() {
    setSaving(true);
    try {
      await saveSettings(draft);
      showToast("Settings saved — hotkeys updated");
      close();
    } catch (err) {
      showToast(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings__backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="settings__dialog" role="dialog" aria-label="Settings">
        <div className="settings__header">
          <h2 className="settings__title">Settings</h2>
          <button className="icon-btn" onClick={close} title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="settings__section-label">Hotkeys</div>

        <HotkeyList
          label="Capture region"
          hint="Opens the area-selection overlay"
          values={draft.hotkeyRegion}
          taken={draft.hotkeyFullscreen}
          onChange={(v) => setDraft((d) => ({ ...d, hotkeyRegion: v }))}
          onConflict={showToast}
        />
        <HotkeyList
          label="Capture fullscreen"
          hint="Captures the entire screen instantly"
          values={draft.hotkeyFullscreen}
          taken={draft.hotkeyRegion}
          onChange={(v) => setDraft((d) => ({ ...d, hotkeyFullscreen: v }))}
          onConflict={showToast}
        />

        <div className="settings__section-label settings__section-gap">Storage</div>

        <div className="settings__row">
          <div className="settings__row-text">
            <div className="settings__row-label">Save screenshots to</div>
            <div className="settings__row-hint">
              {draft.saveDir.trim() ? draft.saveDir : "Default (app data folder)"}
            </div>
          </div>
          <div className="settings__row-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                void (async () => {
                  const dir = await openDialog({
                    directory: true,
                    title: "Choose screenshots folder",
                  });
                  if (typeof dir === "string" && dir) {
                    setDraft((d) => ({ ...d, saveDir: dir }));
                  }
                })()
              }
            >
              <FolderOpen size={14} />
              <span>Browse…</span>
            </button>
            {draft.saveDir.trim() !== "" && (
              <button
                type="button"
                className="btn"
                onClick={() => setDraft((d) => ({ ...d, saveDir: "" }))}
                title="Use the default folder"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="settings__footer">
          <button
            className="btn"
            onClick={() => setDraft(DEFAULTS)}
            title="Restore default hotkeys"
          >
            <RotateCcw size={14} />
            <span>Defaults</span>
          </button>
          <div className="settings__footer-spacer" />
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn btn--accent" onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
