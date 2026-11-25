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
import type { NodeSummary } from "../lib/api";

export type SaveState = "saved" | "dirty" | "saving" | "error";

interface Props {
  /** Raw file text (frontmatter + body). */
  raw: string;
  nodes: NodeSummary[];
  vaultPath: string;
  onOpen: (reference: string) => void;
  /** Persist the full raw text. Rejects on validation errors. */
  onSave: (raw: string) => Promise<void>;
  onState?: (state: SaveState) => void;
}

const AUTOSAVE_MS = 800;

export function HybridEditor({ raw, nodes, vaultPath, onOpen, onSave, onState }: Props) {
  const host = useMemo(createHost, []);
  host.nodes = nodes;
  host.vaultPath = vaultPath;
  host.open = onOpen;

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
    extensions: useMemo(() => editorExtensions(host), [host]),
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
    const p = saveCb
      .current(next)
      .then(() => {
        onDisk.current = next;
        stateCb.current?.("saved");
      })
      .catch(() => stateCb.current?.("error"));
    saving.current = p;
    await p;
  }

  // External change (another editor, an agent, the Markdown tab): reload
  // unless the user has unsaved edits here.
  useEffect(() => {
    if (!editor || raw === onDisk.current) return;
    if (latest.current !== onDisk.current) return;
    parts.current = splitFrontmatter(raw);
    onDisk.current = raw;
    latest.current = raw;
    host.embeds.clear();
    editor.commands.setContent(parts.current.body, { contentType: "markdown", emitUpdate: false });
    force((n) => n + 1);
  }, [raw, editor, host]);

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
