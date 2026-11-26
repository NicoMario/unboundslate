// Files dropped or pasted into a note: copied into the vault's `assets/`
// (Rust: core/editor_files.rs) and embedded where they were dropped as
// Obsidian embeds, one paragraph each: `![[shot.png]]`, `![[rfp.pdf]]`,
// `![[assets/offer.docx]]`. While files are dragged over the page a
// hairline shows the block boundary they will land on.
//
// Three ways in: HTML5 drop and paste (browser preview, screenshots from the
// clipboard) carry File objects; Finder drops in the desktop app arrive as
// paths through Tauri's drag-drop event (see HybridEditor).
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { NodeSummary } from "../lib/api";
import { editorFiles, fileToBase64, pastedName, type Attachment } from "./files";
import { hostOf } from "./host";

/** The `![[…]]` target for a new attachment: the bare file name when no other file has it (Obsidian's "shortest path"). */
export function embedTarget(a: Attachment, nodes: NodeSummary[]): string {
  const name = a.path.split("/").pop() ?? a.path;
  // Files the index does not know cannot be found by name later: keep the path.
  if (a.kind === "file") return a.path;
  const lower = name.toLowerCase();
  const clash = nodes.some((n) => n.path !== a.path && (n.path.split("/").pop() ?? "").toLowerCase() === lower);
  return clash ? a.path : name;
}

/**
 * The top-level block boundary nearest to a point: before the block under
 * the pointer when it is in its upper half, else after it. Returns a
 * position between two top-level nodes (0 … doc.content.size).
 */
export function boundaryAt(view: EditorView, x: number, y: number): number {
  const doc = view.state.doc;
  const hit = view.posAtCoords({ left: x, top: y });
  if (!hit) {
    const first = view.dom.firstElementChild?.getBoundingClientRect();
    return first && y < first.top ? 0 : doc.content.size;
  }
  const $pos = doc.resolve(Math.min(hit.pos, doc.content.size));
  if ($pos.depth === 0) {
    // Between blocks already (or on an atom at the top level).
    const after = doc.childAfter(hit.pos);
    if (!after.node) return doc.content.size;
    const dom = view.nodeDOM(after.offset) as HTMLElement | null;
    const r = dom?.getBoundingClientRect?.();
    return r && y > r.top + r.height / 2 ? after.offset + after.node.nodeSize : after.offset;
  }
  const start = $pos.before(1);
  const node = doc.child($pos.index(0));
  const dom = view.nodeDOM(start) as HTMLElement | null;
  const r = dom?.getBoundingClientRect?.();
  const lower = r ? y > r.top + r.height / 2 : true;
  return lower ? start + node.nodeSize : start;
}

/**
 * Insert one paragraph per embed at `pos` (a top-level boundary), replacing
 * up to `to` (an empty paragraph); the caret goes after them.
 */
export function insertEmbeds(state: EditorState, pos: number, targets: string[], to = pos): Transaction {
  const { schema } = state;
  const paras = targets.map((t) => schema.nodes.paragraph.create(null, schema.nodes.embed.create({ target: t, sub: null, alias: null })));
  const at = Math.max(0, Math.min(pos, state.doc.content.size));
  const tr = state.tr.replaceWith(at, Math.max(at, Math.min(to, state.doc.content.size)), paras);
  const end = at + paras.reduce((s, p) => s + p.nodeSize, 0);
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), -1));
  return tr.scrollIntoView();
}

/**
 * Where pasted files go: an empty paragraph takes them in place, otherwise
 * they land after the top-level block holding the caret.
 */
export function pasteTarget(state: EditorState): { from: number; to: number } {
  const { $from } = state.selection;
  if ($from.depth === 0) return { from: $from.pos, to: $from.pos };
  if ($from.parent.type.name === "paragraph" && $from.parent.content.size === 0 && $from.depth === 1) {
    return { from: $from.before(1), to: $from.after(1) };
  }
  const after = $from.after(1);
  return { from: after, to: after };
}

// ---------------------------------------------------------------------------

export const dropKey = new PluginKey<number | null>("attachmentDrop");

/** Show (number) or hide (null) the drop line. */
export function setDropLine(view: EditorView, pos: number | null) {
  document.body.classList.toggle("is-dropping-files", pos !== null);
  if (dropKey.getState(view.state) === pos) return;
  view.dispatch(view.state.tr.setMeta(dropKey, pos).setMeta("addToHistory", false));
}

function line(): HTMLElement {
  const el = document.createElement("div");
  el.className = "drop-line";
  el.setAttribute("aria-hidden", "true");
  return el;
}

/** Copy the files into the vault and embed them at `pos`. Returns the embed targets. */
export async function attachFiles(editor: Editor, pos: number | { from: number; to: number }, files: (File | string)[]): Promise<string[]> {
  const host = hostOf(editor);
  const targets: string[] = [];
  for (const f of files) {
    try {
      const a = typeof f === "string" ? await editorFiles.importAttachment(f) : await editorFiles.saveAttachment(pastedName(f), await fileToBase64(f));
      const target = embedTarget(a, host.nodes);
      host.attachments.set(target, a);
      targets.push(target);
    } catch (e) {
      host.onError(String(e));
    }
  }
  if (!targets.length || editor.isDestroyed) return targets;
  const range = typeof pos === "number" ? { from: pos, to: pos } : pos;
  editor.view.dispatch(insertEmbeds(editor.state, range.from, targets, range.to));
  host.onAttached?.(targets.length);
  return targets;
}

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

export const Attachments = Extension.create({
  name: "attachments",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<number | null>({
        key: dropKey,
        state: {
          init: () => null,
          apply: (tr, old) => {
            const meta = tr.getMeta(dropKey) as number | null | undefined;
            if (meta !== undefined) return meta;
            return old === null ? null : tr.mapping.map(old);
          },
        },
        props: {
          decorations: (state) => {
            const pos = dropKey.getState(state);
            if (pos === null || pos === undefined) return null;
            return DecorationSet.create(state.doc, [Decoration.widget(pos, line, { side: -1, key: `drop-${pos}` })]);
          },
          handleDOMEvents: {
            dragover: (view, e) => {
              if (!hasFiles(e)) return false;
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
              setDropLine(view, boundaryAt(view, e.clientX, e.clientY));
              return true;
            },
            dragleave: (view, e) => {
              const to = e.relatedTarget as Node | null;
              if (!to || !view.dom.contains(to)) setDropLine(view, null);
              return false;
            },
            drop: (view, e) => {
              if (!hasFiles(e) || !e.dataTransfer?.files.length) return false;
              e.preventDefault();
              const pos = dropKey.getState(view.state) ?? boundaryAt(view, e.clientX, e.clientY);
              setDropLine(view, null);
              void attachFiles(editor, pos, [...e.dataTransfer.files]);
              return true;
            },
          },
          handlePaste: (view, e) => {
            const files = [...(e.clipboardData?.files ?? [])];
            if (!files.length) return false;
            // Text copied from an editor can carry a picture of itself; text wins then.
            const text = e.clipboardData?.getData("text/plain") ?? "";
            if (text.trim() && !files.some((f) => text.includes(f.name))) return false;
            e.preventDefault();
            void attachFiles(editor, pasteTarget(view.state), files);
            return true;
          },
        },
      }),
    ];
  },
});
