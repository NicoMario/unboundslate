// Outliner keys for lists (Workflowy / Logseq): fold a list item with
// children (chevron or ⌘.), move an item or block with ⌥↑ / ⌥↓.
// Tab / Shift-Tab indent and outdent come from TipTap's list items.
//
// Folding is view state: the Markdown keeps every item. The folded items
// are identified by fold keys (the item's first line, `#n` for the n-th
// item with the same line), stored per note in .unboundslate/folds.json.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const ITEMS = new Set(["listItem", "taskItem"]);
const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

export interface Foldable {
  /** Position before the item node. */
  pos: number;
  key: string;
}

/** List items that have a nested list, with their fold keys, in document order. */
export function foldables(doc: PMNode): Foldable[] {
  const seen = new Map<string, number>();
  const out: Foldable[] = [];
  doc.descendants((node, pos) => {
    if (!ITEMS.has(node.type.name)) return true;
    let nested = false;
    node.forEach((c) => {
      if (LISTS.has(c.type.name)) nested = true;
    });
    if (nested) {
      const first = (node.firstChild?.textContent ?? "").split("\n")[0].trim();
      const n = (seen.get(first) ?? 0) + 1;
      seen.set(first, n);
      out.push({ pos, key: n > 1 ? `${first}#${n}` : first });
    }
    return true;
  });
  return out;
}

interface FoldState {
  folded: number[];
  keys: string[];
  /** The last change came from loading stored folds (do not save it back). */
  loaded: boolean;
}

type FoldMeta = { set: string[] } | { toggle: number };

export const listFoldKey = new PluginKey<FoldState>("listFold");

function keysFor(doc: PMNode, folded: number[]): string[] {
  const all = foldables(doc);
  return all.filter((f) => folded.includes(f.pos)).map((f) => f.key);
}

function apply(tr: Transaction, old: FoldState): FoldState {
  const meta = tr.getMeta(listFoldKey) as FoldMeta | undefined;
  const all = foldables(tr.doc);
  if (meta && "set" in meta) {
    const folded = all.filter((f) => meta.set.includes(f.key)).map((f) => f.pos);
    return { folded, keys: keysFor(tr.doc, folded), loaded: true };
  }
  let folded = old.folded;
  if (tr.docChanged) {
    const mapped = old.folded.map((p) => tr.mapping.mapResult(p, 1)).filter((r) => !r.deleted).map((r) => r.pos);
    // Items that moved (deleted and inserted) keep their fold by key.
    const valid = all.filter((f) => mapped.includes(f.pos) || old.keys.includes(f.key));
    folded = valid.map((f) => f.pos);
  }
  if (meta && "toggle" in meta) folded = folded.includes(meta.toggle) ? folded.filter((p) => p !== meta.toggle) : [...folded, meta.toggle];
  folded = folded.filter((p) => all.some((f) => f.pos === p));
  const keys = keysFor(tr.doc, folded);
  return { folded, keys, loaded: false };
}

/** The innermost list item with children around the selection. */
function itemAtSelection(state: EditorState): number | null {
  const { $from } = state.selection;
  const all = foldables(state.doc);
  for (let d = $from.depth; d > 0; d--) {
    if (!ITEMS.has($from.node(d).type.name)) continue;
    const pos = $from.before(d);
    if (all.some((f) => f.pos === pos)) return pos;
  }
  return null;
}

/** Fold or unfold the item at `pos`; a caret inside hidden children moves to the item. */
export function toggleFold(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, pos: number): boolean {
  const item = state.doc.nodeAt(pos);
  if (!item || !ITEMS.has(item.type.name)) return false;
  if (!dispatch) return true;
  const tr = state.tr.setMeta(listFoldKey, { toggle: pos } satisfies FoldMeta);
  const folding = !(listFoldKey.getState(state)?.folded ?? []).includes(pos);
  const first = item.firstChild;
  const sel = state.selection.from;
  if (folding && first && sel > pos + 1 + first.nodeSize && sel < pos + item.nodeSize) {
    tr.setSelection(TextSelection.near(tr.doc.resolve(pos + first.nodeSize)));
  }
  dispatch(tr);
  return true;
}

/**
 * Move the list item (or, outside lists, the top-level block) around the
 * caret one place up (`dir` -1) or down (+1) among its siblings.
 */
export function moveBlock(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, dir: -1 | 1): boolean {
  const { $from, $to } = state.selection;
  let depth = 0;
  for (let d = $from.depth; d > 0; d--) {
    if (ITEMS.has($from.node(d).type.name)) {
      depth = d;
      break;
    }
  }
  if (!depth) depth = Math.min(1, $from.depth);
  if (!depth) return false;
  const node = $from.node(depth);
  const parent = $from.node(depth - 1);
  const index = $from.index(depth - 1);
  const target = index + dir;
  if (target < 0 || target >= parent.childCount) return true;
  if (!dispatch) return true;
  const sibling = parent.child(target);
  const pos = $from.before(depth);
  const tr = state.tr;
  let shift: number;
  if (dir < 0) {
    const sibPos = pos - sibling.nodeSize;
    tr.delete(pos, pos + node.nodeSize).insert(sibPos, node);
    shift = -sibling.nodeSize;
  } else {
    const sibPos = pos + node.nodeSize;
    tr.delete(sibPos, sibPos + sibling.nodeSize).insert(pos, sibling);
    shift = sibling.nodeSize;
  }
  tr.setSelection(TextSelection.create(tr.doc, $from.pos + shift, $to.pos + shift));
  dispatch(tr.scrollIntoView());
  return true;
}

function chevron(folded: boolean, onToggle: () => void): HTMLElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `fold-toggle${folded ? " is-folded" : ""}`;
  b.contentEditable = "false";
  b.setAttribute("aria-label", folded ? "Expand" : "Collapse");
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

export interface ListFoldOptions {
  /** Called with the fold keys whenever the user folds or unfolds. */
  onChange: (keys: string[]) => void;
}

export const ListFold = Extension.create<ListFoldOptions>({
  name: "listFold",
  addOptions() {
    return { onChange: () => {} };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-.": ({ editor }) => {
        const pos = itemAtSelection(editor.state);
        return pos === null ? false : toggleFold(editor.state, editor.view.dispatch, pos);
      },
      "Alt-ArrowUp": ({ editor }) => moveBlock(editor.state, editor.view.dispatch, -1),
      "Alt-ArrowDown": ({ editor }) => moveBlock(editor.state, editor.view.dispatch, 1),
    };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<FoldState>({
        key: listFoldKey,
        state: {
          init: () => ({ folded: [], keys: [], loaded: true }),
          apply,
        },
        view: () => {
          let last = "[]";
          return {
            update: (view) => {
              const s = listFoldKey.getState(view.state);
              if (!s) return;
              const now = JSON.stringify(s.keys);
              if (now === last) return;
              last = now;
              if (!s.loaded) options.onChange(s.keys);
            },
          };
        },
        props: {
          decorations: (state) => {
            const s = listFoldKey.getState(state);
            const decos: Decoration[] = [];
            for (const f of foldables(state.doc)) {
              const node = state.doc.nodeAt(f.pos);
              if (!node) continue;
              const folded = !!s?.folded.includes(f.pos);
              decos.push(Decoration.node(f.pos, f.pos + node.nodeSize, { class: folded ? "has-children is-folded" : "has-children" }));
              decos.push(
                Decoration.widget(f.pos + 1, (view) => chevron(folded, () => toggleFold(view.state, view.dispatch, f.pos)), {
                  side: -1,
                  key: `fold-${f.pos}-${folded}`,
                  ignoreSelection: true,
                  stopEvent: () => true,
                }),
              );
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});
