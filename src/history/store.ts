// --- history --- Timeline of the open note or board and the selected version.
import { create } from "zustand";
import { historyApi, type VersionInfo } from "./api";

export type Compare = "current" | "previous";
export type DiffMode = "inline" | "split";

interface HistoryState {
  path: string | null;
  versions: VersionInfo[];
  loading: boolean;
  error: string | null;
  selected: string | null;
  compare: Compare;
  mode: DiffMode;
  texts: Map<string, string>;
  load: (path: string | null) => Promise<void>;
  select: (id: string | null) => void;
  setCompare: (c: Compare) => void;
  setMode: (m: DiffMode) => void;
  /** Text of a version (cached). */
  text: (id: string) => Promise<string>;
}

function loadMode(): DiffMode {
  try {
    return localStorage.getItem("us-history-mode") === "split" ? "split" : "inline";
  } catch {
    return "inline";
  }
}

export const useHistory = create<HistoryState>((set, get) => ({
  path: null,
  versions: [],
  loading: false,
  error: null,
  selected: null,
  compare: "current",
  mode: loadMode(),
  texts: new Map(),
  load: async (path) => {
    if (path !== get().path) set({ path, versions: [], selected: null, texts: new Map(), error: null });
    if (!path) return;
    set({ loading: true });
    try {
      const versions = await historyApi.list(path);
      if (get().path !== path) return;
      const keep = versions.some((v) => v.id === get().selected);
      // Open on the newest version that differs from the file now.
      const first = versions.find((v) => !v.current) ?? versions[0];
      set({ versions, loading: false, selected: keep ? get().selected : (first?.id ?? null) });
    } catch (e) {
      if (get().path === path) set({ loading: false, error: String(e) });
    }
  },
  select: (selected) => set({ selected }),
  setCompare: (compare) => set({ compare }),
  setMode: (mode) => {
    try {
      localStorage.setItem("us-history-mode", mode);
    } catch {
      /* per-viewer convenience only */
    }
    set({ mode });
  },
  text: async (id) => {
    const cached = get().texts.get(id);
    if (cached !== undefined) return cached;
    const path = get().path;
    if (!path) return "";
    const t = await historyApi.get(path, id);
    get().texts.set(id, t);
    return t;
  },
}));

/** "Today", "Yesterday", or "Tue 24 Nov". */
export function dayLabel(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date(now)) - start(d)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(diff > 300 ? { year: "numeric" } : {}) });
}

export const timeLabel = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
