// Board v4 settings stored with the vault (`.unboundslate/work-board.json`
// through core/work_board.rs) and saved views (`.unboundslate/views/*.json`).
// They are loaded once per vault and saved shortly after a change.
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { DEFAULT_WIP } from "./model";
import { EMPTY_BOARD_FILTER, type BoardFilter, type LaneBy } from "./boardModel";
import type { BoardConfig } from "./columns";

export type Density = "comfortable" | "compact";

export interface BoardPrefs {
  density: Density;
  /** Collapsed column keys. */
  collapsed: string[];
  /** Colour mark per column key (JSON Canvas preset "1"–"6"). */
  colors: Record<string, string>;
  /** WIP limit per status column. */
  wip: Record<string, number>;
  lanes: LaneBy;
  collapsedLanes: string[];
  /** Where "+ Add card" writes: a task note, or a `- [ ]` line in an inbox note. */
  capture: { mode: "task" | "checkbox"; inbox: string };
  /** Who "only mine" means (empty: the display name of this Mac). */
  me: string;
}

export const DEFAULT_PREFS: BoardPrefs = {
  density: "comfortable",
  collapsed: [],
  colors: {},
  wip: DEFAULT_WIP,
  lanes: "none",
  collapsedLanes: [],
  capture: { mode: "task", inbox: "Inbox.md" },
  me: "",
};

export interface SavedViewBody {
  filter: BoardFilter;
  groupBy?: BoardConfig["groupBy"];
  field?: string;
  lanes?: LaneBy;
}

export interface SavedView {
  name: string;
  slug: string;
  view: SavedViewBody;
}

export const boardApi = {
  prefs: () => invoke<Partial<BoardPrefs>>("work_board_prefs"),
  savePrefs: (prefs: BoardPrefs) => invoke<BoardPrefs>("save_work_board_prefs", { prefs }),
  views: () => invoke<SavedView[]>("work_views"),
  saveView: (name: string, view: SavedViewBody) => invoke<SavedView>("save_work_view", { name, view }),
  deleteView: (slug: string) => invoke<void>("delete_work_view", { slug }),
};

/** Fill gaps and drop wrong types (a hand-edited file never breaks the board). */
export function normalizePrefs(raw: unknown): BoardPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const rec = <T,>(v: unknown, ok: (x: unknown) => x is T) =>
    v && typeof v === "object" && !Array.isArray(v) ? (Object.fromEntries(Object.entries(v).filter(([, x]) => ok(x))) as Record<string, T>) : {};
  const cap = (r.capture ?? {}) as Record<string, unknown>;
  return {
    density: r.density === "compact" ? "compact" : "comfortable",
    collapsed: strs(r.collapsed),
    colors: rec(r.colors, (x): x is string => typeof x === "string"),
    wip: r.wip ? rec(r.wip, (x): x is number => typeof x === "number" && x > 0) : DEFAULT_WIP,
    lanes: (["none", "client", "assignee", "parent", "priority"] as const).find((l) => l === r.lanes) ?? "none",
    collapsedLanes: strs(r.collapsedLanes),
    capture: { mode: cap.mode === "checkbox" ? "checkbox" : "task", inbox: typeof cap.inbox === "string" && cap.inbox.trim() ? cap.inbox : "Inbox.md" },
    me: typeof r.me === "string" ? r.me : "",
  };
}

interface PrefsState {
  vault: string | null;
  prefs: BoardPrefs;
  views: SavedView[];
  load: (vault: string) => Promise<void>;
  set: (patch: Partial<BoardPrefs>) => void;
  saveView: (name: string, view: SavedViewBody) => Promise<void>;
  deleteView: (slug: string) => Promise<void>;
}

let saveTimer: number | undefined;

export const useBoardPrefs = create<PrefsState>((set, get) => ({
  vault: null,
  prefs: DEFAULT_PREFS,
  views: [],
  load: async (vault) => {
    if (get().vault === vault) return;
    set({ vault });
    try {
      const [prefs, views] = await Promise.all([boardApi.prefs(), boardApi.views()]);
      set({ prefs: normalizePrefs(prefs), views: views.map((v) => ({ ...v, view: { ...v.view, filter: { ...EMPTY_BOARD_FILTER, ...(v.view?.filter ?? {}) } } })) });
    } catch {
      set({ prefs: DEFAULT_PREFS, views: [] });
    }
  },
  set: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void boardApi.savePrefs(prefs).catch(() => {}), 300);
  },
  saveView: async (name, view) => {
    const saved = await boardApi.saveView(name, view);
    set({ views: [...get().views.filter((v) => v.slug !== saved.slug), saved].sort((a, b) => a.name.localeCompare(b.name)) });
  },
  deleteView: async (slug) => {
    await boardApi.deleteView(slug);
    set({ views: get().views.filter((v) => v.slug !== slug) });
  },
}));
