// --- history --- Which panel the right column of a note shows: Links (the
// existing rail), History, Comments or Tools (extensions). Per viewer.
import { create } from "zustand";

export type Panel = "links" | "outline" | "history" | "comments" | "tools"; // --- editor --- outline
const KEY = "us-note-panel";

function load(): Panel {
  try {
    const v = localStorage.getItem(KEY);
    return v === "history" || v === "comments" || v === "tools" || v === "outline" ? v : "links"; // --- editor ---
  } catch {
    return "links";
  }
}

interface PanelState {
  panel: Panel;
  setPanel: (p: Panel) => void;
  /** Open `p`, or go back to Links when it is open already. */
  toggle: (p: Panel) => void;
}

export const usePanel = create<PanelState>((set, get) => ({
  panel: load(),
  setPanel: (panel) => {
    try {
      localStorage.setItem(KEY, panel);
    } catch {
      /* per-viewer convenience only */
    }
    set({ panel });
  },
  toggle: (p) => get().setPanel(get().panel === p ? "links" : p),
}));
