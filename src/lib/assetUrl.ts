import { convertFileSrc } from "@tauri-apps/api/core";

/** Convert an absolute disk path into a URL the webview can load. */
export function assetUrl(path: string): string {
  return convertFileSrc(path);
}
