// --- history --- Inline comments in the editor: highlights of the anchored
// passages (decorations only, the document is never changed), ⌘⌥M to
// comment on the selection, click on a highlight to open its thread.
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { locate, makeAnchor, type Anchor } from "./anchor";
import { useComments } from "./store";
import { usePanel } from "../notepanel/store";

import "./comments.css";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const key = new PluginKey<DecorationSet>("us-comments");
const REFRESH = "us-comments-refresh";

/** The editor's plain text with the document position of every character. */
export function docText(doc: PMNode): { text: string; pos: number[] } {
  let text = "";
  const pos: number[] = [];
  doc.descendants((node, at) => {
    if (node.isText) {
      const t = node.text ?? "";
      for (let i = 0; i < t.length; i++) pos.push(at + i);
      text += t;
    } else if (node.type.name === "hardBreak") {
      text += "\n";
      pos.push(at);
    } else if (node.isBlock && text.length && !text.endsWith("\n")) {
      text += "\n";
      pos.push(at);
    }
    return true;
  });
  return { text, pos };
}

function lowerBound(arr: number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Anchor for the editor's current selection (null when empty). */
export function selectionAnchor(editor: Editor): Anchor | null {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  const { text, pos } = docText(editor.state.doc);
  const s = lowerBound(pos, from);
  const e = lowerBound(pos, to);
  if (e <= s) return null;
  const a = makeAnchor(text, s, e);
  return a.quote.trim() ? a : null;
}

function build(doc: PMNode): DecorationSet {
  const { located, active, showResolved } = useComments.getState();
  const threads = located.map((l) => l.thread).filter((t) => showResolved || t.status !== "resolved");
  if (!threads.length) return DecorationSet.empty;
  const { text, pos } = docText(doc);
  const decos: Decoration[] = [];
  for (const t of threads) {
    const m = locate(text, t.anchor);
    if (!m || m.end <= m.start) continue;
    const from = pos[m.start];
    const to = pos[m.end - 1] + 1;
    if (from === undefined || to === undefined || to <= from) continue;
    const cls = `us-comment${t.id === active ? " us-comment-active" : ""}${t.status === "resolved" ? " us-comment-resolved" : ""}`;
    decos.push(Decoration.inline(from, to, { class: cls, "data-thread": t.id }));
  }
  return DecorationSet.create(doc, decos);
}

let current: Editor | null = null;
/** The editor of the open note (for the panel's "Comment" action and scrolling). */
export const commentsEditor = () => current;

/** Scroll the editor to a thread's highlight. */
export function revealThread(id: string) {
  const el = current?.view.dom.querySelector(`[data-thread="${CSS.escape(id)}"]`);
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Start a comment on the current selection; false when nothing is selected. */
export function commentOnSelection(editor: Editor | null = current): boolean {
  if (!editor) return false;
  const anchor = selectionAnchor(editor);
  if (!anchor) return false;
  useComments.getState().startDraft(anchor);
  usePanel.getState().setPanel("comments");
  return true;
}

export const InlineComments = Extension.create({
  name: "inlineComments",
  addKeyboardShortcuts() {
    return {
      "Mod-Alt-m": () => {
        if (!commentOnSelection(this.editor)) window.dispatchEvent(new CustomEvent("us:notice", { detail: kbd("Select the text to comment on, then ⌘⌥M.") }));
        return true;
      },
    };
  },
  onCreate() {
    current = this.editor;
  },
  onDestroy() {
    if (current === this.editor) current = null;
  },
  addProseMirrorPlugins() {
    let timer: number | undefined;
    let unsub: (() => void) | undefined;
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => build(state.doc),
          apply: (tr, old, _o, state) => {
            if (tr.getMeta(REFRESH)) return build(state.doc);
            return tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
          },
        },
        props: {
          decorations: (state) => key.getState(state),
          handleClick: (_view, _pos, event) => {
            const el = (event.target as HTMLElement | null)?.closest?.("[data-thread]");
            if (!el) return false;
            useComments.getState().setActive(el.getAttribute("data-thread"));
            usePanel.getState().setPanel("comments");
            return false;
          },
        },
        view: (view) => {
          const refresh = () => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(REFRESH, true).setMeta("addToHistory", false));
          };
          unsub = useComments.subscribe((s, prev) => {
            if (s.located !== prev.located || s.active !== prev.active || s.showResolved !== prev.showResolved) refresh();
          });
          return {
            update: (v, prevState) => {
              // Re-anchor from the text after typing pauses (mapping covers the meantime).
              if (v.state.doc !== prevState.doc && useComments.getState().located.length) {
                window.clearTimeout(timer);
                timer = window.setTimeout(refresh, 400);
              }
            },
            destroy: () => {
              window.clearTimeout(timer);
              unsub?.();
            },
          };
        },
      }),
    ];
  },
});
