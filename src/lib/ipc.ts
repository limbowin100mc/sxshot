// Typed wrappers around Tauri commands. Frontend code calls these — never
// invoke() directly — so command names & argument shapes stay in one place.
import { invoke } from "@tauri-apps/api/core";
import {
  CMD,
  type Shot,
  type CaptureKind,
  type CaptureRegion,
  type MonitorInfo,
  type SaveEditedRequest,
  type Settings,
} from "../types";

export async function listShots(): Promise<Shot[]> {
  return invoke<Shot[]>(CMD.LIST_SHOTS);
}

export async function captureScreenshot(
  kind: CaptureKind,
  region?: CaptureRegion,
  monitorId?: number,
): Promise<Shot> {
  return invoke<Shot>(CMD.CAPTURE, { kind, region: region ?? null, monitorId: monitorId ?? null });
}

export async function deleteShot(id: string): Promise<void> {
  await invoke(CMD.DELETE_SHOT, { id });
}

export async function readShotBase64(id: string): Promise<string> {
  return invoke<string>(CMD.READ_SHOT_BASE64, { id });
}

export async function saveEditedImage(req: SaveEditedRequest): Promise<Shot> {
  return invoke<Shot>(CMD.SAVE_EDITED, { req });
}

export async function copyShotToClipboard(id: string): Promise<void> {
  await invoke(CMD.COPY_SHOT_TO_CLIPBOARD, { id });
}

export async function copyBase64ToClipboard(base64Data: string): Promise<void> {
  await invoke(CMD.COPY_BASE64_TO_CLIPBOARD, { base64Data });
}

export async function exportShot(id: string, destPath: string): Promise<void> {
  await invoke(CMD.EXPORT_SHOT, { id, destPath });
}

export async function listMonitors(): Promise<MonitorInfo[]> {
  return invoke<MonitorInfo[]>(CMD.LIST_MONITORS);
}

export async function openRegionOverlay(): Promise<void> {
  await invoke(CMD.OPEN_REGION_OVERLAY);
}

export async function submitRegion(region: CaptureRegion | null): Promise<void> {
  await invoke(CMD.SUBMIT_REGION, { region });
}

export async function revealInExplorer(id: string): Promise<void> {
  await invoke(CMD.REVEAL_IN_EXPLORER, { id });
}

export async function renameShot(id: string, newName: string): Promise<Shot> {
  return invoke<Shot>(CMD.RENAME_SHOT, { id, newName });
}

export async function getSettings(): Promise<Settings> {
  return invoke<Settings>(CMD.GET_SETTINGS);
}

export async function setSettings(settings: Settings): Promise<Settings> {
  return invoke<Settings>(CMD.SET_SETTINGS, { settings });
}

export async function getPendingPreview(): Promise<Shot | null> {
  return invoke<Shot | null>("get_pending_preview");
}

export async function closePreview(): Promise<void> {
  await invoke("close_preview");
}

export async function focusMainEditor(id: string): Promise<void> {
  await invoke("focus_main_editor", { id });
}
