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
import { documentLinks } from "../lib/pageLinks";
import { api, type NodeContext, type NodeSummary, type SaveOutcome } from "../lib/api";
import { listFoldKey } from "./outline";
import { HEADING_KEY_PREFIX, headingFoldKey } from "./headingFold";
import { HoverPreview, useHoverPreview } from "./HoverPreview";
import { activeHeading, collectOutline, outlineStore, scrollerOf } from "./outlineStore";
import { attachFiles, boundaryAt, setDropLine } from "./attachments";
import { inTauri } from "../lib/api";
import { InlineComments } from "../comments/editorComments"; // --- history ---

export type SaveState = "saved" | "dirty" | "saving" | "error";

interface Props {
  /** Raw file text (frontmatter + body). */
  raw: string;
  nodes: NodeSummary[];
  context?: NodeContext;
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
  /** This editor feeds the Outline column (the main pane; a split pane only when focused). */
  outline?: boolean;
}

const AUTOSAVE_MS = 800;

export function HybridEditor({ raw, nodes, context, vaultPath, onOpen, onSave, onState, noteId, title, client, onError, outline = true }: Props) {
  const host = useMemo(createHost, []);
  const hover = useHoverPreview();
  host.onHover = hover.onHover;
  host.nodes = nodes;
  host.indexedTarget = useMemo(() => documentLinks(context), [context]);
  host.vaultPath = vaultPath;
  host.open = onOpen;
  host.noteId = noteId ?? null;
  host.title = title ?? "";
  host.client = client ?? null;
  host.onError = onError ?? (() => {});
  /** Fold keys as last loaded or saved, re-applied after an external reload. */
  const folds = useRef<string[]>([]);
  // --- editor --- list folds and heading folds share the note's fold list.
  const persistFolds = (list: string[], headings: string[]) => {
    folds.current = [...list, ...headings];
    if (noteId) void api.setFolds(noteId, folds.current).catch(() => {});
  };
  host.onFolds = (keys) => persistFolds(keys, folds.current.filter((k) => k.startsWith(HEADING_KEY_PREFIX)));
  host.onHeadingFolds = (keys) => persistFolds(folds.current.filter((k) => !k.startsWith(HEADING_KEY_PREFIX)), keys);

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
    if (folds.current.length) editor.view.dispatch(editor.state.tr.setMeta(listFoldKey, { set: folds.current }).setMeta(headingFoldKey, { set: folds.current }));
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
        editor.view.dispatch(editor.state.tr.setMeta(listFoldKey, { set: keys }).setMeta(headingFoldKey, { set: keys }));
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

  // --- editor --- the Outline column: headings, links and the section in view.
  useEffect(() => {
    if (!editor || !outline) return;
    let timer: number | undefined;
    let frame = 0;
    let scroller: HTMLElement | null = null;
    const publish = () => {
      if (editor.isDestroyed) return;
      const { headings, links } = collectOutline(editor.state.doc);
      outlineStore.set({ noteId: noteId ?? null, headings, links, active: activeHeading(editor, headings, scroller), jump });
    };
    const jump = (pos: number) => {
      if (editor.isDestroyed) return;
      const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
      editor.chain().setTextSelection(Math.min(pos + 1, editor.state.doc.content.size)).focus(undefined, { scrollIntoView: false }).run();
      dom?.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    const onChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(publish, 250);
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const s = outlineStore.get();
        const active = activeHeading(editor, s.headings, scroller);
        if (active !== s.active) outlineStore.set({ active });
      });
    };
    const onFocus = () => publish();
    editor.on("update", onChange);
    editor.on("focus", onFocus);
    // A StrictMode remount may reattach EditorContent after this effect.
    const bindScroller = () => {
      scroller?.removeEventListener("scroll", onScroll);
      scroller = scrollerOf(editor.view.dom as HTMLElement);
      scroller?.addEventListener("scroll", onScroll, { passive: true });
      window.clearTimeout(timer);
      timer = window.setTimeout(publish, 0);
    };
    editor.on("mount", bindScroller);
    if (!editor.isDestroyed) bindScroller();
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      editor.off("mount", bindScroller);
      editor.off("update", onChange);
      editor.off("focus", onFocus);
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [editor, noteId, outline]);

  // --- editor --- files dropped from Finder (desktop): Tauri delivers paths and the pointer position.
  useEffect(() => {
    if (!editor || !inTauri || !(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;
    let off: (() => void) | undefined;
    let live = true;
    void import("@tauri-apps/api/webview")
      .then(async ({ getCurrentWebview }) => {
        const un = await getCurrentWebview().onDragDropEvent((ev) => {
          if (editor.isDestroyed) return;
          const view = editor.view;
          const p = ev.payload;
          if (p.type === "leave") return setDropLine(view, null);
          const dpr = window.devicePixelRatio || 1;
          const x = p.position.x / dpr;
          const y = p.position.y / dpr;
          const box = (view.dom as HTMLElement).getBoundingClientRect();
          const inside = x >= box.left - 48 && x <= box.right + 48 && y >= box.top - 24 && y <= Math.max(box.bottom, box.top + 200) + 160;
          if (!inside) return setDropLine(view, null);
          const pos = boundaryAt(view, Math.min(Math.max(x, box.left + 4), box.right - 4), y);
          if (p.type === "drop") {
            setDropLine(view, null);
            void attachFiles(editor, pos, p.paths);
          } else setDropLine(view, pos);
        });
        if (live) off = un;
        else un();
      })
      .catch(() => {});
    return () => {
      live = false;
      off?.();
    };
  }, [editor]);

  return (
    <>
      <HoverPreview shown={hover.shown} onOpen={onOpen} keep={hover.keep} leave={hover.leave} close={hover.close} />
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
