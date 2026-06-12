import { useEffect, useRef, useState } from "react";
import { Crop, Monitor, AppWindow, ChevronDown, Camera, Settings as SettingsIcon } from "lucide-react";
import { useStore } from "../store";
import * as ipc from "../lib/ipc";
import type { MonitorInfo } from "../types";
import { errorMessage } from "./utils";

/** First binding of a hotkey list, compacted for display: "Control+Shift+4"
 *  -> "Ctrl+Shift+4". Empty string when the action has no hotkey. */
function prettyHotkey(hks: string[] | undefined): string {
  const hk = hks?.[0];
  if (!hk) return "";
  const pretty = hk
    .replace(/Control/g, "Ctrl")
    .replace(/Digit(\d)/g, "$1")
    .replace(/Key([A-Z])/g, "$1");
  const extra = (hks?.length ?? 0) - 1;
  return extra > 0 ? `${pretty} +${extra}` : pretty;
}

export default function CaptureBar() {
  const busy = useStore((s) => s.busy);
  const setBusy = useStore((s) => s.setBusy);
  const showToast = useStore((s) => s.showToast);
  const settings = useStore((s) => s.settings);
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);

  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [monitorId, setMonitorId] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .listMonitors()
      .then((list) => {
        if (cancelled) return;
        setMonitors(list);
        const primary = list.find((m) => m.isPrimary) ?? list[0];
        if (primary) setMonitorId(primary.id);
      })
      .catch(() => {
        // Monitor enumeration is best-effort; capture still works without it.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  async function captureRegion() {
    try {
      await ipc.openRegionOverlay();
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  async function captureFullscreen() {
    setBusy(true);
    try {
      await ipc.captureScreenshot("fullscreen", undefined, monitorId ?? undefined);
    } catch (err) {
      showToast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function captureWindow() {
    setBusy(true);
    try {
      await ipc.captureScreenshot("window");
    } catch (err) {
      showToast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const selectedMonitor = monitors.find((m) => m.id === monitorId) ?? null;

  return (
    <div className="capture-bar">
      <div className="capture-bar__brand">
        <Camera size={18} className="capture-bar__logo" />
        <span className="capture-bar__title">SXshot</span>
      </div>

      <div className="capture-bar__actions">
        <button
          className="btn btn--accent"
          onClick={captureRegion}
          disabled={busy}
          title="Capture a selected area"
        >
          <Crop size={16} />
          <span>Region</span>
          {prettyHotkey(settings?.hotkeyRegion) && (
            <kbd className="btn__hint">{prettyHotkey(settings?.hotkeyRegion)}</kbd>
          )}
        </button>

        <div className="capture-bar__split">
          <button
            className="btn"
            onClick={captureFullscreen}
            disabled={busy}
            title="Capture the full screen"
          >
            <Monitor size={16} />
            <span>Fullscreen</span>
            {prettyHotkey(settings?.hotkeyFullscreen) && (
              <kbd className="btn__hint">{prettyHotkey(settings?.hotkeyFullscreen)}</kbd>
            )}
          </button>

          {monitors.length > 1 && (
            <div className="monitor-select" ref={menuRef}>
              <button
                className="btn btn--icon"
                onClick={() => setMenuOpen((o) => !o)}
                disabled={busy}
                title="Choose monitor"
                aria-haspopup="listbox"
                aria-expanded={menuOpen}
              >
                <ChevronDown size={14} />
              </button>
              {menuOpen && (
                <ul className="monitor-select__menu" role="listbox">
                  {monitors.map((m) => (
                    <li key={m.id} role="option" aria-selected={m.id === monitorId}>
                      <button
                        className={
                          "monitor-select__item" +
                          (m.id === monitorId ? " is-active" : "")
                        }
                        onClick={() => {
                          setMonitorId(m.id);
                          setMenuOpen(false);
                        }}
                      >
                        <Monitor size={14} />
                        <span className="monitor-select__name">
                          {m.name || `Display ${m.id}`}
                          {m.isPrimary ? " (Primary)" : ""}
                        </span>
                        <span className="monitor-select__res">
                          {m.width}×{m.height}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <button
          className="btn"
          onClick={captureWindow}
          disabled={busy}
          title="Capture a window"
        >
          <AppWindow size={16} />
          <span>Window</span>
        </button>
      </div>

      <div className="capture-bar__status">
        {busy ? (
          <span className="capture-bar__busy">
            <span className="spinner" /> Capturing…
          </span>
        ) : selectedMonitor && monitors.length > 1 ? (
          <span className="capture-bar__monitor-label">
            {selectedMonitor.name || `Display ${selectedMonitor.id}`}
          </span>
        ) : null}
      </div>

      <button
        className="icon-btn capture-bar__settings"
        onClick={() => setSettingsOpen(true)}
        title="Settings"
      >
        <SettingsIcon size={17} />
      </button>
    </div>
  );
}
