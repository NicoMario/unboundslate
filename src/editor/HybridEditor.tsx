// Hybrid block editor: WYSIWYG on top of plain Markdown. The frontmatter is
// never touched here; the body is parsed into the editor, serialized back on
// every change and saved (debounced) through the validated `save_node_raw`.
import { useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import "katex/dist/katex.min.css";
import { editorExtensions } from "./extensions";
import { createHost } from "./host";
import { joinFrontmatter, splitFrontmatter } from "./schema";
import { api, type NodeSummary, type SaveOutcome } from "../lib/api";
import { listFoldKey } from "./outline";
import { InlineComments } from "../comments/editorComments"; // --- history ---

export type SaveState = "saved" | "dirty" | "saving" | "error";

interface Props {
  /** Raw file text (frontmatter + body). */
  raw: string;
  nodes: NodeSummary[];
  vaultPath: string;
  onOpen: (reference: string) => void;
  /** Persist the full raw text. Rejects on validation errors. `base` is the
   * text the editor's content derives from (--- data safety ---). */
  onSave: (raw: string, base: string) => Promise<SaveOutcome | void>;
  onState?: (state: SaveState) => void;
  /** The page's id: folded list items are stored for it. */
  noteId?: string;
  title?: string;
  client?: string | null;
  onError?: (message: string) => void;
}

const AUTOSAVE_MS = 800;

export function HybridEditor({ raw, nodes, vaultPath, onOpen, onSave, onState, noteId, title, client, onError }: Props) {
  const host = useMemo(createHost, []);
  host.nodes = nodes;
  host.vaultPath = vaultPath;
  host.open = onOpen;
  host.noteId = noteId ?? null;
  host.title = title ?? "";
  host.client = client ?? null;
  host.onError = onError ?? (() => {});
  /** Fold keys as last loaded or saved, re-applied after an external reload. */
  const folds = useRef<string[]>([]);
  host.onFolds = (keys) => {
    folds.current = keys;
    if (noteId) void api.setFolds(noteId, keys).catch(() => {});
  };

  const parts = useRef(splitFrontmatter(raw));
  /** The last raw text that is on disk (loaded or saved by us). */
  const onDisk = useRef(raw);
  /** The editor's current content as raw text, updated on every change. */
  const latest = useRef(raw);
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<void> | null>(null);
  const [, force] = useState(0);
  const stateCb = useRef(onState);
  stateCb.current = onState;
  const saveCb = useRef(onSave);
  saveCb.current = onSave;

  const editor = useEditor({
    extensions: useMemo(() => [...editorExtensions(host), InlineComments], [host]), // --- history --- inline comment highlights, ⌘⌥M
    content: parts.current.body,
    contentType: "markdown",
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: "prose-slate editor selectable", spellcheck: "true", "aria-label": "Document" },
    },
    onUpdate: ({ editor: ed }) => {
      latest.current = joinFrontmatter(parts.current.frontmatter, ed.getMarkdown());
      stateCb.current?.(latest.current === onDisk.current ? "saved" : "dirty");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
    },
  });

  // Dev builds expose the editor for headless UI tests (preview.html).
  if (import.meta.env.DEV && editor) (globalThis as { __US_EDITOR__?: unknown }).__US_EDITOR__ = editor;

  async function flush() {
    window.clearTimeout(timer.current);
    const next = latest.current;
    if (next === onDisk.current) {
      stateCb.current?.("saved");
      return;
    }
    await saving.current;
    stateCb.current?.("saving");
    // --- data safety --- the save carries the base; when the file changed on
    // disk meanwhile the result is the merge (or the disk version, with ours
    // kept as a conflict copy). Show it unless the user typed on since; then
    // keep `next` as the base so the next save merges again.
    const base = onDisk.current;
    const p = saveCb
      .current(next, base)
      .then((r) => {
        onDisk.current = next;
        if (r && r.raw !== next) {
          if (latest.current === next) load(r.raw);
          else timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
        }
        stateCb.current?.(latest.current === onDisk.current ? "saved" : "dirty");
      })
      .catch(() => stateCb.current?.("error"));
    saving.current = p;
    await p;
  }

  /** Replace the content with `text` (on disk), keeping folds. */
  function load(text: string) {
    if (!editor) return;
    parts.current = splitFrontmatter(text);
    onDisk.current = text;
    latest.current = text;
    host.embeds.clear();
    editor.commands.setContent(parts.current.body, { contentType: "markdown", emitUpdate: false });
    if (folds.current.length) editor.view.dispatch(editor.state.tr.setMeta(listFoldKey, { set: folds.current }));
    force((n) => n + 1);
  }

  // External change (another editor, an agent, the Markdown tab): reload
  // unless the user has unsaved edits here (those are merged on save).
  useEffect(() => {
    if (!editor || raw === onDisk.current) return;
    if (latest.current !== onDisk.current) return;
    load(raw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, editor, host]);

  // Folded list items of this page (view state, outside the Markdown).
  useEffect(() => {
    if (!editor || !noteId) return;
    let live = true;
    api
      .getFolds(noteId)
      .then((keys) => {
        if (!live || editor.isDestroyed || !keys.length) return;
        folds.current = keys;
        editor.view.dispatch(editor.state.tr.setMeta(listFoldKey, { set: keys }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [editor, noteId]);

  // Save on unmount (switching documents) and on ⌘S.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        void flush();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return (
    <>
      {editor && (
        // Notion-style handle: drag a paragraph, list item, callout or table to move it.
        <DragHandle editor={editor} nested className="drag-handle">
          <span aria-hidden="true" title="Drag to move this block">
            ⋮⋮
          </span>
        </DragHandle>
      )}
      <EditorContent editor={editor} />
    </>
  );
}
