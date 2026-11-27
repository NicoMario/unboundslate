// Toggle headings (Notion) = folding a heading's section (Obsidian): the
// chevron left of a heading, or ⌘. with the caret in it, hides everything
// up to the next heading of the same or a higher level. Like folded list
// items (outline.ts) this is view state: the Markdown keeps every line and
// the fold keys (`§ Heading text`, `#n` for repeats) are stored per note in
// .unboundslate/folds.json next to the list folds.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

export const HEADING_KEY_PREFIX = "§ ";

export interface HeadingSection {
  /** Position before the heading (a top-level node). */
  pos: number;
  /** End of the section: before the next heading of the same or a higher level, or the end of the document. */
  end: number;
  level: number;
  key: string;
}

/** Top-level headings with their sections and fold keys, in document order. */
export function headingSections(doc: PMNode): HeadingSection[] {
  const seen = new Map<string, number>();
  const out: HeadingSection[] = [];
  const open: HeadingSection[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "heading") return;
    const level = Number(node.attrs.level) || 1;
    // One pass: this heading ends every open section of the same or a deeper level.
    while (open.length && open[open.length - 1].level >= level) open.pop()!.end = pos;
    const text = node.textContent.trim();
    const n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    const sec = { pos, end: doc.content.size, level, key: `${HEADING_KEY_PREFIX}${text}${n > 1 ? `#${n}` : ""}` };
    out.push(sec);
    open.push(sec);
  });
  return out;
}

interface FoldState {
  keys: string[];
  /** The last change came from loading stored folds (not saved back). */
  loaded: boolean;
  /** Decorations, rebuilt only when the document or the folds change. */
  decos?: DecorationSet;
}

type Meta = { set: string[] } | { toggle: string };

export const headingFoldKey = new PluginKey<FoldState>("headingFold");

function apply(tr: Transaction, old: FoldState): FoldState {
  const next = applyKeys(tr, old);
  if (next === old && !tr.docChanged && old.decos) return old;
  return { ...next, decos: decorate(tr.doc, next.keys) };
}

function applyKeys(tr: Transaction, old: FoldState): FoldState {
  const meta = tr.getMeta(headingFoldKey) as Meta | undefined;
  if (meta && "set" in meta) return { keys: meta.set.filter((k) => k.startsWith(HEADING_KEY_PREFIX)), loaded: true };
  if (meta && "toggle" in meta) {
    const keys = old.keys.includes(meta.toggle) ? old.keys.filter((k) => k !== meta.toggle) : [...old.keys, meta.toggle];
    return { keys, loaded: false };
  }
  if (!tr.docChanged || !old.keys.length) return old;
  // A renamed heading unfolds (nothing is ever lost); keep keys that still exist.
  const live = new Set(headingSections(tr.doc).map((s) => s.key));
  const keys = old.keys.filter((k) => live.has(k));
  return keys.length === old.keys.length ? old : { keys, loaded: false };
}

/** Fold or unfold the section of the heading at `pos`; a caret inside the hidden part moves to the heading. */
export function toggleHeading(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, pos: number): boolean {
  const section = headingSections(state.doc).find((s) => s.pos === pos);
  if (!section) return false;
  if (!dispatch) return true;
  const tr = state.tr.setMeta(headingFoldKey, { toggle: section.key } satisfies Meta);
  const folding = !(headingFoldKey.getState(state)?.keys ?? []).includes(section.key);
  const heading = state.doc.nodeAt(pos)!;
  const sel = state.selection.from;
  if (folding && sel > pos + heading.nodeSize && sel < section.end) tr.setSelection(TextSelection.create(tr.doc, pos + heading.nodeSize - 1));
  dispatch(tr);
  return true;
}

function chevron(folded: boolean, onToggle: () => void): HTMLElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `heading-fold${folded ? " is-folded" : ""}`;
  b.contentEditable = "false";
  b.setAttribute("aria-label", folded ? "Expand section" : "Collapse section");
  b.setAttribute("aria-expanded", String(!folded));
  b.title = folded ? kbd("Expand (⌘.)") : kbd("Collapse (⌘.)");
  b.textContent = folded ? "▸" : "▾";
  b.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  });
  return b;
}

function decorate(doc: PMNode, keys: string[]): DecorationSet {
  const sections = headingSections(doc);
  if (!sections.length) return DecorationSet.empty;
  const folded = new Set(keys);
  const decos: Decoration[] = [];
  const hidden: [number, number][] = [];
  for (const sec of sections) {
    const isFolded = folded.has(sec.key);
    const heading = doc.nodeAt(sec.pos)!;
    decos.push(
      Decoration.widget(sec.pos + 1, (view) => chevron(isFolded, () => toggleHeading(view.state, view.dispatch, sec.pos)), {
        side: -1,
        key: `hfold-${sec.key}-${isFolded}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    if (isFolded) {
      decos.push(Decoration.node(sec.pos, sec.pos + heading.nodeSize, { class: "is-section-folded" }));
      hidden.push([sec.pos + heading.nodeSize, sec.end]);
    }
  }
  // Hide every top-level block inside a folded section.
  if (hidden.length)
    doc.forEach((node, offset) => {
      if (hidden.some(([a, b]) => offset >= a && offset < b)) decos.push(Decoration.node(offset, offset + node.nodeSize, { class: "is-fold-hidden" }));
    });
  return DecorationSet.create(doc, decos);
}

export const HeadingFold = Extension.create<{ onChange: (keys: string[]) => void }>({
  name: "headingFold",
  addOptions() {
    return { onChange: () => {} };
  },
  addKeyboardShortcuts() {
    return {
      // After list folding (outline.ts), which handles ⌘. inside list items.
      "Mod-.": ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.depth !== 1 || $from.parent.type.name !== "heading") return false;
        return toggleHeading(editor.state, editor.view.dispatch, $from.before(1));
      },
    };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<FoldState>({
        key: headingFoldKey,
        state: { init: (_, st) => ({ keys: [], loaded: true, decos: decorate(st.doc, []) }), apply },
        view: () => {
          let last = "[]";
          return {
            update: (view) => {
              const s = headingFoldKey.getState(view.state);
              if (!s) return;
              const now = JSON.stringify(s.keys);
              if (now === last) return;
              last = now;
              if (!s.loaded) options.onChange(s.keys);
            },
          };
        },
        props: {
          decorations: (state) => headingFoldKey.getState(state)?.decos ?? null,
        },
      }),
    ];
  },
});
