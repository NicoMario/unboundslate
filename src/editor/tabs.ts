// Tabs and the split view of the Knowledge screen (Obsidian): several notes
// open as tabs over the page, one more note side by side on the right.
// Remembered per vault in local app state (localStorage of the webview,
// keyed by the vault path), never in the vault.
//
//   ⌘T new tab · ⌘W close tab · ⌘⇧[ / ⌘⇧] previous / next tab · ⌘\ split right
//
// The main pane still shows the store's `doc`; a tab is the note id it
// shows, and switching a tab opens that note (openDoc).
import { useSyncExternalStore } from "react";
import { useSlate } from "../lib/store";

export interface TabsState {
  /** Note ids, one per tab. */
  tabs: string[];
  active: number;
  /** Note id shown in the right pane, or null. */
  split: string | null;
  /** Last known titles, for tabs whose notes are outside the client scope. */
  titles: Record<string, string>;
}

const EMPTY: TabsState = { tabs: [], active: 0, split: null, titles: {} };
let vaultKey = "";
let state: TabsState = EMPTY;
const listeners = new Set<() => void>();

function save() {
  if (!vaultKey) return;
  try {
    localStorage.setItem(vaultKey, JSON.stringify(state));
  } catch {
    /* per-viewer convenience only */
  }
}

function set(next: TabsState) {
  state = next;
  save();
  listeners.forEach((l) => l());
}

/** Load the tabs of the vault at `vaultPath` (call when the vault is known or changes). */
export function loadTabs(vaultPath: string) {
  const key = `us-tabs:${vaultPath}`;
  if (key === vaultKey) return;
  vaultKey = key;
  let loaded: TabsState = EMPTY;
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<TabsState> | null;
    if (raw && Array.isArray(raw.tabs))
      loaded = {
        tabs: raw.tabs.filter((t): t is string => typeof t === "string").slice(0, 30),
        active: Math.max(0, Math.min(Number(raw.active) || 0, raw.tabs.length - 1)),
        split: typeof raw.split === "string" ? raw.split : null,
        titles: raw.titles && typeof raw.titles === "object" ? raw.titles : {},
      };
  } catch {
    /* start empty */
  }
  state = loaded;
  listeners.forEach((l) => l());
}

export const tabsStore = {
  get: () => state,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function useTabs(): TabsState {
  return useSyncExternalStore(tabsStore.subscribe, tabsStore.get);
}

// ---------------------------------------------------------------------------
// Pure transitions (tested in tabs.test.ts)

/** The main pane now shows `id`: its tab becomes active, else the active tab shows it. */
export function showing(s: TabsState, id: string, title?: string): TabsState {
  const titles = title && s.titles[id] !== title ? { ...s.titles, [id]: title } : s.titles;
  if (!s.tabs.length) return { ...s, tabs: [id], active: 0, titles };
  if (s.tabs[s.active] === id) return titles === s.titles ? s : { ...s, titles };
  const at = s.tabs.indexOf(id);
  if (at >= 0) return { ...s, active: at, titles };
  const tabs = [...s.tabs];
  tabs[s.active] = id;
  return { ...s, tabs, titles };
}

/** A new tab after the active one, showing `id` (the current note until another is picked). */
export function newTab(s: TabsState, id: string): TabsState {
  const tabs = [...s.tabs];
  tabs.splice(s.active + 1, 0, id);
  return { ...s, tabs, active: s.active + 1 };
}

/** Close tab `i` (default: the active one); the tab to its right takes over (the left one at the end). */
export function closeTab(s: TabsState, i = s.active): TabsState {
  if (s.tabs.length <= 1 || i < 0 || i >= s.tabs.length) return s;
  const tabs = s.tabs.filter((_, j) => j !== i);
  const active = i < s.active ? s.active - 1 : i === s.active ? Math.min(i, tabs.length - 1) : s.active;
  return { ...s, tabs, active };
}

export function cycle(s: TabsState, dir: 1 | -1): TabsState {
  if (s.tabs.length < 2) return s;
  return { ...s, active: (s.active + dir + s.tabs.length) % s.tabs.length };
}

// ---------------------------------------------------------------------------
// Actions on the store

export const tabs = {
  showing: (id: string, title?: string) => {
    const next = showing(state, id, title);
    if (next !== state) set(next);
  },
  newTab: (id: string) => set(newTab(state, id)),
  close: (i?: number) => set(closeTab(state, i)),
  cycle: (dir: 1 | -1) => set(cycle(state, dir)),
  activate: (i: number) => set({ ...state, active: Math.max(0, Math.min(i, state.tabs.length - 1)) }),
  setSplit: (id: string | null, title?: string) => set({ ...state, split: id, titles: id && title ? { ...state.titles, [id]: title } : state.titles }),
};

/** Close tab `i` (default: the active one) and show the tab that takes over. */
export function closeAt(i?: number) {
  const before = state;
  tabs.close(i);
  const id = state.tabs[state.active];
  if (id && id !== before.tabs[before.active]) void useSlate.getState().openDoc(id);
}

/**
 * ⌘W from the app menu (the menu catches it before the page): close the
 * active tab on the Knowledge screen, else close the window as before.
 */
export async function onCloseTabMenu(): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen("close-tab", () => closeTabOrWindow());
}

/** --- windows --- Ctrl+W there has no app menu in front of it: App.tsx calls this. */
export function closeTabOrWindow(): void {
  const s = useSlate.getState();
  if (s.screen === "knowledge" && state.tabs.length > 1) return closeAt();
  void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close());
}
