// --- history --- Running extensions (owner handles), their command results
// and edit proposals.
import { create } from "zustand";
import { api, errorMessage } from "../lib/api";
import { useSlate } from "../lib/store";
import { extensionsApi, type ApplyResult, type ExtensionInfo } from "../history/api";
import { ExtensionFrame, type CommandResult, type NoteContext, type Proposal } from "./host";

/** The open note as extensions see it. */
export function openNote(): NoteContext | null {
  const doc = useSlate.getState().doc;
  if (!doc || doc.raw === null || doc.context.node.kind !== "markdown") return null;
  const raw = doc.raw;
  const m = /^(﻿?---\r?\n[\s\S]*?\r?\n(---|\.\.\.)[ \t]*(\r?\n|$))/.exec(raw);
  return { path: doc.context.node.path, title: doc.context.node.title, body: m ? raw.slice(m[1].length) : raw, frontmatter: doc.context.frontmatter, raw };
}

interface ExtState {
  list: ExtensionInfo[];
  loaded: boolean;
  frames: Map<string, ExtensionFrame>;
  running: string | null;
  result: { extension: string; command: string; value: CommandResult | null; error?: string } | null;
  proposal: Proposal | null;
  dry: ApplyResult | null;
  load: () => Promise<void>;
  run: (id: string, command: string) => Promise<void>;
  setEnabled: (id: string, on: boolean) => Promise<void>;
  approve: (id: string, hash: string) => Promise<void>;
  apply: () => Promise<void>;
  discard: () => void;
  /** Remove every frame (vault switch, tests). */
  disposeAll: () => void;
}

export const useExtensions = create<ExtState>((set, get) => {
  const drop = (id: string) => {
    get().frames.get(id)?.dispose();
    get().frames.delete(id);
    const s = get();
    set({ result: s.result?.extension === id ? null : s.result, proposal: s.proposal?.extension === id ? null : s.proposal, dry: s.proposal?.extension === id ? null : s.dry });
  };
  const propose = async (p: Proposal) => {
    try {
      // The core checks note.write again and computes the dry run.
      const dry = await extensionsApi.applyEdit(p.extension, p.path, p.body, p.base, true);
      set({ proposal: p, dry });
    } catch (e) {
      set({ proposal: null, dry: null });
      useSlate.getState().setError(errorMessage(e));
    }
  };
  return {
    list: [],
    loaded: false,
    frames: new Map(),
    running: null,
    result: null,
    proposal: null,
    dry: null,
    load: async () => {
      try {
        const list = await extensionsApi.list();
        // Frames of extensions that are no longer enabled (or changed) go away.
        for (const [id, f] of get().frames) {
          const now = list.find((e) => e.id === id);
          if (!now || now.state !== "enabled" || now.hash !== f.session.info.hash) drop(id);
        }
        set({ list, loaded: true });
      } catch (e) {
        set({ loaded: true });
        useSlate.getState().setError(errorMessage(e));
      }
    },
    run: async (id, command) => {
      const ext = get().list.find((e) => e.id === id);
      if (!ext || ext.state !== "enabled") return;
      let frame = get().frames.get(id);
      if (!frame) {
        frame = new ExtensionFrame(ext, { note: openNote, propose: (p) => void propose(p) });
        get().frames.set(id, frame);
      }
      set({ running: `${id}:${command}`, result: null, proposal: null, dry: null });
      try {
        const value = await frame.session.run(command);
        set({ result: { extension: id, command, value } });
      } catch (e) {
        set({ result: { extension: id, command, value: null, error: errorMessage(e) } });
      } finally {
        set({ running: null });
      }
    },
    setEnabled: async (id, on) => {
      if (!on) drop(id);
      await extensionsApi.setEnabled(id, on);
      await get().load();
    },
    approve: async (id, hash) => {
      drop(id);
      await extensionsApi.approve(id, hash);
      await get().load();
    },
    apply: async () => {
      const p = get().proposal;
      if (!p) return;
      const slate = useSlate.getState();
      try {
        const r = await extensionsApi.applyEdit(p.extension, p.path, p.body, p.base, false);
        set({ proposal: null, dry: null });
        const id = r.logged?.id;
        if (id)
          slate.pushUndo(
            {
              label: `${p.name} on ${p.title}`,
              undo: async () => {
                await api.undoAgentAction(id);
                const doc = useSlate.getState().doc;
                if (doc) await useSlate.getState().openDoc(doc.context.node.id);
              },
            },
            `${p.name}: ${p.summary} · logged, Undo`,
          );
        const doc = useSlate.getState().doc;
        if (doc) await slate.openDoc(doc.context.node.id);
      } catch (e) {
        slate.setError(errorMessage(e));
      }
    },
    discard: () => set({ proposal: null, dry: null }),
    disposeAll: () => {
      for (const id of [...get().frames.keys()]) drop(id);
    },
  };
});
