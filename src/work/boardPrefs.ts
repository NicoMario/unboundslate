// Board v4 settings stored with the vault (`.unboundslate/work-board.json`
// through core/work_board.rs) and saved views (`.unboundslate/views/*.json`).
// They are loaded once per vault and saved shortly after a change.
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { DEFAULT_WIP } from "./model";
import { EMPTY_BOARD_FILTER, type BoardFilter, type LaneBy } from "./boardModel";
import { normalizeColumns, type BoardConfig } from "./columns";
import { errorMessage } from "../lib/api";

export type Density = "comfortable" | "compact";

export interface BoardPrefs {
  config?: BoardConfig;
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
  patchPrefs: (vault: string, patch: Partial<BoardPrefs>) => invoke<BoardPrefs>("patch_work_board_prefs", { vault, patch }),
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
    ...(r.config ? { config: normalizeColumns(r.config) } : {}),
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
  error: string | null;
  load: (vault: string, refresh?: boolean) => Promise<void>;
  set: (patch: Partial<BoardPrefs>) => void;
  saveView: (name: string, view: SavedViewBody) => Promise<void>;
  deleteView: (slug: string) => Promise<void>;
}

let revision = 0;
let saves: Promise<void> = Promise.resolve();

export const useBoardPrefs = create<PrefsState>((set, get) => ({
  vault: null,
  prefs: DEFAULT_PREFS,
  views: [],
  error: null,
  load: async (vault, refresh = false) => {
    if (get().vault === vault && !refresh) return;
    if (get().vault !== vault) set({ vault, prefs: DEFAULT_PREFS, views: [], error: null });
    const sequence = ++revision;
    await saves;
    if (get().vault !== vault || sequence !== revision) return;
    try {
      const [prefs, views] = await Promise.all([boardApi.prefs(), boardApi.views()]);
      if (get().vault !== vault || sequence !== revision) return;
      set({ prefs: normalizePrefs(prefs), views: views.map((v) => ({ ...v, view: { ...v.view, filter: { ...EMPTY_BOARD_FILTER, ...(v.view?.filter ?? {}) } } })) });
    } catch (e) {
      if (get().vault === vault && sequence === revision) set({ error: errorMessage(e) });
    }
  },
  set: (patch) => {
    const vault = get().vault;
    if (!vault) return;
    const prefs = { ...get().prefs, ...patch };
    revision++;
    set({ prefs, error: null });
    saves = saves.then(async () => {
      await boardApi.patchPrefs(vault, patch);
    }).catch(e => {
      if (get().vault === vault) {
        set({ error: errorMessage(e) });
        if (get().prefs === prefs) void boardApi.prefs().then(raw => {
          if (get().vault === vault && get().prefs === prefs) set({ prefs: normalizePrefs(raw) });
        }).catch(() => {});
      }
    });
  },
  saveView: async (name, view) => {
    const vault = get().vault;
    const saved = await boardApi.saveView(name, view);
    if (get().vault !== vault) return;
    set({ views: [...get().views.filter((v) => v.slug !== saved.slug), saved].sort((a, b) => a.name.localeCompare(b.name)) });
  },
  deleteView: async (slug) => {
    const vault = get().vault;
    await boardApi.deleteView(slug);
    if (get().vault !== vault) return;
    set({ views: get().views.filter((v) => v.slug !== slug) });
  },
}));
