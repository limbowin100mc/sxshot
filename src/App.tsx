import { useEffect, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import Shell from "./shell/Shell";
import RegionOverlay from "./overlay/RegionOverlay";
import PreviewPopup from "./overlay/PreviewPopup";
import Editor from "./editor/Editor";
import { useStore } from "./store";
import * as ipc from "./lib/ipc";
import { EVT, type Shot, type CaptureKind, type ShotCapturedEvent } from "./types";
import { errorMessage } from "./shell/utils";
import "./App.css";

/** Which window mode this webview was opened in. */
type WindowMode = "main" | "overlay" | "preview";

function windowMode(): WindowMode {
  if (window.location.hash.startsWith("#/overlay")) return "overlay";
  if (window.location.hash.startsWith("#/preview")) return "preview";
  return "main";
}

function Toast() {
  const toast = useStore((s) => s.toast);
  const clearToast = useStore((s) => s.clearToast);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => clearToast(), 2500);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast}
    </div>
  );
}

function MainApp() {
  const refreshShots = useStore((s) => s.refreshShots);
  const upsertShot = useStore((s) => s.upsertShot);
  const removeShot = useStore((s) => s.removeShot);
  const showToast = useStore((s) => s.showToast);
  const loadSettings = useStore((s) => s.loadSettings);
  const openEditor = useStore((s) => s.openEditor);
  const view = useStore((s) => s.view);
  const editingId = useStore((s) => s.editingId);
  const closeEditor = useStore((s) => s.closeEditor);

  // Avoid double-registration under StrictMode double-invoke.
  const wiredRef = useRef(false);

  useEffect(() => {
    if (wiredRef.current) return;
    wiredRef.current = true;

    let active = true;
    const unlisteners: UnlistenFn[] = [];

    void refreshShots().catch((err) => showToast(errorMessage(err)));
    void loadSettings().catch(() => {
      // Defaults are shown until settings load; non-fatal.
    });

    async function wire() {
      const subs = await Promise.all([
        listen<ShotCapturedEvent>(EVT.SHOT_CAPTURED, (e) => {
          upsertShot(e.payload.shot);
          showToast("Screenshot captured");
        }),
        listen<Shot>(EVT.SHOT_UPDATED, (e) => {
          upsertShot(e.payload);
        }),
        listen<string>(EVT.SHOT_DELETED, (e) => {
          removeShot(e.payload);
        }),
        listen<string>(EVT.OPEN_EDITOR, (e) => {
          openEditor(e.payload);
        }),
        listen<CaptureKind>(EVT.HOTKEY_CAPTURE, async (e) => {
          try {
            if (e.payload === "region") {
              await ipc.openRegionOverlay();
            } else if (e.payload === "fullscreen") {
              await ipc.captureScreenshot("fullscreen");
            } else if (e.payload === "window") {
              await ipc.captureScreenshot("window");
            }
          } catch (err) {
            showToast(errorMessage(err));
          }
        }),
      ]);

      if (!active) {
        // Unmounted before wiring finished — tear down immediately.
        subs.forEach((un) => un());
        return;
      }
      unlisteners.push(...subs);
    }

    void wire();

    return () => {
      active = false;
      unlisteners.forEach((un) => un());
      wiredRef.current = false;
    };
    // Store actions are stable zustand references; run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (view === "editor" && editingId) {
    return (
      <div className="sx-editor-host">
        <Editor
          shotId={editingId}
          onClose={closeEditor}
          onSaved={(shot: Shot) => {
            upsertShot(shot);
            showToast("Saved");
          }}
        />
      </div>
    );
  }

  return <Shell />;
}

export default function App() {
  // Hash is read once at module entry; secondary windows never re-route.
  const [mode] = useState(windowMode);

  if (mode === "overlay") return <RegionOverlay />;
  if (mode === "preview") return <PreviewPopup />;

  return (
    <>
      <MainApp />
      <Toast />
    </>
  );
}
