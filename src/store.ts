import { create } from "zustand";
import type { Shot, Settings } from "./types";
import * as ipc from "./lib/ipc";

export type View = "library" | "editor";

interface AppState {
  shots: Shot[];
  selectedId: string | null;
  view: View;
  editingId: string | null;
  busy: boolean;
  toast: string | null;
  settings: Settings | null;
  settingsOpen: boolean;

  refreshShots: () => Promise<void>;
  upsertShot: (shot: Shot) => void;
  removeShot: (id: string) => void;
  select: (id: string | null) => void;
  openEditor: (id: string) => void;
  closeEditor: () => void;
  setBusy: (b: boolean) => void;
  showToast: (msg: string) => void;
  clearToast: () => void;
  loadSettings: () => Promise<void>;
  saveSettings: (settings: Settings) => Promise<void>;
  setSettingsOpen: (open: boolean) => void;
}

export const useStore = create<AppState>((set, get) => ({
  shots: [],
  selectedId: null,
  view: "library",
  editingId: null,
  busy: false,
  toast: null,
  settings: null,
  settingsOpen: false,

  refreshShots: async () => {
    const shots = await ipc.listShots();
    set({ shots });
    // Keep a valid selection.
    const { selectedId } = get();
    if (!selectedId && shots.length > 0) set({ selectedId: shots[0].id });
    if (selectedId && !shots.find((s) => s.id === selectedId)) {
      set({ selectedId: shots[0]?.id ?? null });
    }
  },

  upsertShot: (shot) =>
    set((state) => {
      const idx = state.shots.findIndex((s) => s.id === shot.id);
      let shots: Shot[];
      if (idx >= 0) {
        shots = [...state.shots];
        shots[idx] = shot;
      } else {
        shots = [shot, ...state.shots];
      }
      return { shots, selectedId: shot.id };
    }),

  removeShot: (id) =>
    set((state) => {
      const shots = state.shots.filter((s) => s.id !== id);
      const selectedId =
        state.selectedId === id ? (shots[0]?.id ?? null) : state.selectedId;
      return { shots, selectedId };
    }),

  select: (id) => set({ selectedId: id }),
  openEditor: (id) => set({ view: "editor", editingId: id, selectedId: id }),
  closeEditor: () => set({ view: "library", editingId: null }),
  setBusy: (b) => set({ busy: b }),
  showToast: (msg) => set({ toast: msg }),
  clearToast: () => set({ toast: null }),

  loadSettings: async () => {
    const settings = await ipc.getSettings();
    set({ settings });
  },
  saveSettings: async (settings) => {
    const saved = await ipc.setSettings(settings);
    set({ settings: saved });
  },
  setSettingsOpen: (open) => set({ settingsOpen: open }),
}));
