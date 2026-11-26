// --- history --- Comment threads of the open note, shared by the comments
// column and the editor highlights.
import { create } from "zustand";
import type { Anchor } from "./anchor";
import { commentsApi, type Located } from "../history/api";

interface CommentsState {
  noteId: string | null;
  located: Located[];
  /** The focused thread (highlighted stronger, scrolled to). */
  active: string | null;
  /** A new thread being written (from ⌘⌥M). */
  draft: Anchor | null;
  showResolved: boolean;
  load: (noteId: string | null) => Promise<void>;
  setActive: (id: string | null) => void;
  startDraft: (anchor: Anchor) => void;
  cancelDraft: () => void;
  setShowResolved: (v: boolean) => void;
}

export const useComments = create<CommentsState>((set, get) => ({
  noteId: null,
  located: [],
  active: null,
  draft: null,
  showResolved: false,
  load: async (noteId) => {
    if (noteId !== get().noteId) set({ noteId, located: [], active: null, draft: null });
    if (!noteId) return;
    try {
      const r = await commentsApi.get(noteId);
      if (get().noteId === noteId) set({ located: r.located });
    } catch {
      if (get().noteId === noteId) set({ located: [] });
    }
  },
  setActive: (active) => set({ active }),
  startDraft: (draft) => set({ draft, active: null }),
  cancelDraft: () => set({ draft: null }),
  setShowResolved: (showResolved) => set({ showResolved }),
}));
