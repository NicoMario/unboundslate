// Every Board v4 action with its shortcut, in one list: the board's keyboard
// handler, the ⌘K command line (Work screen) and docs/work.md use it.
// The board registers the runner for each action while it is mounted.
import { create } from "zustand";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

export interface WorkAction {
  id: string;
  label: string;
  /** Shortcut as shown (keys separated by spaces). */
  keys: string;
}

export const WORK_ACTIONS: WorkAction[] = [
  { id: "down", label: "Focus next card", keys: "j ↓" },
  { id: "up", label: "Focus previous card", keys: "k ↑" },
  { id: "left", label: "Focus column on the left", keys: "←" },
  { id: "right", label: "Focus column on the right", keys: "→" },
  { id: "open", label: "Open card details", keys: "⏎" },
  { id: "edit", label: "Edit title in place", keys: "e F2" },
  { id: "complete", label: "Complete or reopen card", keys: "Space" },
  { id: "select", label: "Select card (multi-select)", keys: "x" },
  { id: "extend", label: "Extend selection", keys: kbd("⇧j ⇧k") },
  { id: "all", label: "Select all visible cards", keys: kbd("⌘A") },
  { id: "status", label: "Set status", keys: "s" },
  { id: "assignee", label: "Set assignee", keys: "a" },
  { id: "priority", label: "Set priority", keys: "p" },
  { id: "label", label: "Add or remove label", keys: "l" },
  { id: "due", label: "Set due date", keys: "d" },
  { id: "move", label: "Move selection to position", keys: "m" },
  { id: "prev-col", label: "Move card to previous column", keys: "," },
  { id: "next-col", label: "Move card to next column", keys: "." },
  { id: "new", label: "Insert card below focus", keys: "c n" },
  { id: "cycle", label: "Add to or remove from the current cycle", keys: "y" },
  { id: "filter", label: "Filter cards", keys: "f /" },
  { id: "mine", label: "Only my cards", keys: "q" },
  { id: "clear-filter", label: "Clear filter (in the filter field)", keys: "x" },
  { id: "collapse", label: "Collapse or expand column", keys: "z" },
  { id: "density", label: "Toggle compact density", keys: kbd("⇧D") },
  { id: "escape", label: "Clear selection, close picker, cancel drag", keys: "Esc" },
  { id: "undo", label: "Undo last board change", keys: kbd("⌘Z") },
];

interface Registry {
  run: ((id: string) => void) | null;
  set: (run: ((id: string) => void) | null) => void;
}

export const useWorkActions = create<Registry>((set) => ({ run: null, set: (run) => set({ run }) }));

/** Actions matching a query (all of them for an empty query). */
export function matchActions(q: string): WorkAction[] {
  const words = q.trim().toLowerCase().replace(/^>\s*/, "").split(/\s+/).filter(Boolean);
  return WORK_ACTIONS.filter((a) => words.every((w) => a.label.toLowerCase().includes(w)));
}
