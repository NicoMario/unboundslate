// React node views for the hybrid editor. Syntax stays invisible while
// reading; clicking a math, raw or embed node reveals its source.
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AUDIO, formatStamp, recorder, stopRecording } from "./audio";
import { NodeViewContent, NodeViewWrapper, type Editor, type ReactNodeViewProps } from "@tiptap/react";
import katex from "katex";
import { Selection } from "@tiptap/pm/state";
import { api, assetUrl, errorMessage, type Transclusion } from "../lib/api";
import { MarkdownView } from "../components/MarkdownView";
import { formatLink, type LinkParts } from "./schema";
import { CALLOUT_TYPES, calloutType } from "./callouts"; // --- editor ---
import { hostOf } from "./host";
import { FileCard, IMAGE_FILE, ImageEmbed, PDF_FILE, PdfCard, VIDEO_FILE, VideoEmbed } from "./media";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const IMAGE = /\.(png|jpe?g|gif|webp|svg|heic)$/i;
const DatabaseView = lazy(() => import("../database/DatabaseView").then((m) => ({ default: m.DatabaseView })));
const BoardPreview = lazy(() => import("../board/BoardPreview").then((m) => ({ default: m.BoardPreview })));
const PDF = /\.pdf$/i;

function renderTex(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex || "\\square", { throwOnError: false, displayMode, output: "html", strict: "ignore" });
}

// ---------------------------------------------------------------------------

export function WikiLinkView({ node, editor, selected }: ReactNodeViewProps) {
  const host = hostOf(editor);
  const a = node.attrs as LinkParts;
  const resolved = host.resolve(a.target);
  const label = a.alias ?? (a.sub ? `${a.target} › ${a.sub.replace(/^\^/, "")}` : a.target);
  return (
    <NodeViewWrapper as="span" className="inline">
      <button
        type="button"
        contentEditable={false}
        title={resolved ? `Open ${a.target}` : `${a.target} does not exist yet`}
        onClick={() => host.open(formatLink({ target: host.indexedTarget(a.target) ?? a.target, sub: a.sub }))}
        className={`wikilink ${resolved ? "" : "unresolved"} ${selected ? "is-selected" : ""}`}
      >
        {label}
      </button>
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------

export function EmbedView({ node, editor, selected, updateAttributes }: ReactNodeViewProps) {
  const host = hostOf(editor);
  const a = node.attrs as LinkParts;
  const inner = formatLink({ target: a.target, sub: a.sub });
  const reference = formatLink({ target: host.indexedTarget(a.target) ?? a.target, sub: a.sub });
  const [t, setT] = useState<Transclusion | null>(host.embeds.get(inner) ?? null);
  const [error, setError] = useState<string | null>(null);
  // --- editor --- a file attached in this session is shown from its path before the index has it.
  const attached = host.attachments.get(a.target);

  useEffect(() => {
    let live = true;
    api
      .resolveEmbed(reference)
      .then((r) => {
        host.embeds.set(inner, r);
        if (live) setT(r);
      })
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [inner, reference, host]);

  const target = t?.target_id ? host.byId(t.target_id) : null;
  /** Path of an embedded file: known from the attachment, the index, or written as a path. */
  const filePath = attached?.path ?? target?.path ?? (a.target.includes("/") ? a.target : null);
  const hover = (e: React.MouseEvent) => host.onHover?.({ reference: inner, rect: (e.currentTarget as HTMLElement).getBoundingClientRect(), immediate: e.metaKey || e.ctrlKey });
  const header = (
    <button type="button" className="embed-head" onClick={() => host.open(reference)} onMouseEnter={hover} onMouseLeave={() => host.onHover?.(null)}>
      ↪ {a.target}
      {a.sub ? `#${a.sub}` : ""}
    </button>
  );

  // --- editor --- files: image with resize handle, PDF preview card, video, other files
  if (IMAGE_FILE.test(a.target) && filePath)
    return (
      <NodeViewWrapper as="span" className={`embed embed-image ${selected ? "is-selected" : ""}`} contentEditable={false} data-drag-handle>
        <ImageEmbed
          src={assetUrl(host.vaultPath, filePath)}
          alt={a.target}
          alias={a.alias}
          editable={editor.isEditable}
          onResize={(w) => updateAttributes({ alias: w === null ? null : String(w) })}
        />
      </NodeViewWrapper>
    );
  if (PDF_FILE.test(a.target) && filePath && !a.sub)
    return (
      <NodeViewWrapper as="span" className={`embed embed-file ${selected ? "is-selected" : ""}`} contentEditable={false} data-drag-handle>
        <PdfCard src={assetUrl(host.vaultPath, filePath)} name={a.alias ?? a.target.split("/").pop() ?? a.target} onOpen={() => host.open(filePath)} />
      </NodeViewWrapper>
    );
  if (VIDEO_FILE.test(a.target) && filePath)
    return (
      <NodeViewWrapper as="span" className={`embed ${selected ? "is-selected" : ""}`} contentEditable={false} data-drag-handle>
        <VideoEmbed vaultPath={host.vaultPath} path={filePath} />
      </NodeViewWrapper>
    );
  if ((attached?.kind === "file" || (target?.kind === "asset" && target.node_type === "file") || (t && !t.target_id && /\.[A-Za-z0-9]{1,8}$/.test(a.target) && !/\.(md|canvas)$/i.test(a.target) && a.target.includes("/"))) && filePath)
    return (
      <NodeViewWrapper as="span" className={`embed embed-file ${selected ? "is-selected" : ""}`} contentEditable={false} data-drag-handle>
        <FileCard path={filePath} onError={host.onError} />
      </NodeViewWrapper>
    );

  let body: React.ReactNode;
  if (AUDIO.test(a.target)) body = <AudioEmbed target={filePath ?? a.target} vaultPath={host.vaultPath} />;
  else if (target?.node_type === "database")
    body = (
      <span className="embed-db" onKeyDown={(e) => e.stopPropagation()}>
        <Suspense fallback={<span className="text-dim">Loading database…</span>}>
          <DatabaseView database={target.id} initialView={a.sub ?? null} embedded />
        </Suspense>
      </span>
    );
  else if (target?.kind === "canvas")
    body = (
      <Suspense fallback={<span className="text-dim">Loading board…</span>}>
        <BoardPreview reference={target.id} onOpen={() => host.open(target.id)} />
      </Suspense>
    );
  else if (error) body = <span className="text-amber">{error}</span>;
  else if (!t) body = <span className="text-dim">Resolving…</span>;
  else if (!t.target_id) body = <span className="text-amber">Not found: {a.target}</span>;
  else if (IMAGE.test(a.target) && target) body = <img src={assetUrl(host.vaultPath, target.path)} alt={a.alias ?? a.target} className="max-h-[420px] max-w-full" />;
  else if (PDF.test(a.target))
    body = (
      <span className="flex items-baseline justify-between gap-6 font-sans text-[14px]">
        <span className="text-soft">PDF with a non-destructive highlight layer</span>
        <button type="button" className="text-bone hover:text-signal" onClick={() => host.open(a.target)}>
          Open viewer →
        </button>
      </span>
    );
  else if (t.content === null) body = <span className="text-amber">Missing {a.sub?.startsWith("^") ? "block" : "section"}: {a.sub}</span>;
  else
    body = (
      <span className="embed-content">
        <MarkdownView body={t.content} transclusions={[]} onOpen={host.open} />
      </span>
    );

  return (
    <NodeViewWrapper as="span" className={`embed ${selected ? "is-selected" : ""}`} contentEditable={false} data-drag-handle>
      {header}
      {body}
    </NodeViewWrapper>
  );
}

/** A recording: live time while it runs, the player once it is saved. */
function AudioEmbed({ target, vaultPath }: { target: string; vaultPath: string }) {
  const rec = useSyncExternalStore(recorder.subscribe, recorder.get);
  const live = rec.status !== "idle" && rec.target === target;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [live]);
  if (live)
    return (
      <span className="flex items-center gap-3 font-sans text-[14px]">
        <span aria-hidden="true" className="size-2 bg-signal" />
        <span className="text-bone">{rec.status === "saving" ? "Saving the recording" : "Recording"}</span>
        <span className="font-mono text-[13px] text-steel">{formatStamp(recorder.elapsed()).slice(1, -1)}</span>
        {rec.status === "recording" && (
          <>
            <span className="text-dim">{kbd("⌘⏎ timestamp")}</span>
            <button type="button" className="ml-auto text-bone hover:text-signal" onClick={stopRecording}>
              Stop
            </button>
          </>
        )}
      </span>
    );
  return <audio controls preload="metadata" data-audio={target} src={assetUrl(vaultPath, target)} className="audio-player" />;
}

// ---------------------------------------------------------------------------

/** Columns side by side; drag the line between two columns to resize them. */
export function ColumnsView({ node, editor, getPos }: ReactNodeViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const n = node.childCount;
  const widths: number[] = [];
  node.forEach((c) => widths.push(parseFloat(String(c.attrs.width ?? "")) || 0));
  const fixed = widths.reduce((a, b) => a + b, 0);
  const free = widths.filter((w) => !w).length;
  const share = free ? Math.max(0, 100 - fixed) / free : 0;
  const pct = widths.map((w) => w || share);
  const edges = pct.slice(0, -1).map((_, i) => pct.slice(0, i + 1).reduce((a, b) => a + b, 0));

  const resize = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const start = [...pct];
    const left = start.slice(0, i).reduce((a, b) => a + b, 0);
    const pair = start[i] + start[i + 1];
    const move = (ev: PointerEvent) => {
      const at = ((ev.clientX - box.left) / box.width) * 100 - left;
      const a = Math.round(Math.min(pair - 10, Math.max(10, at)));
      const next = start.map((w) => Math.round(w));
      next[i] = a;
      next[i + 1] = Math.round(pair) - a;
      const pos = typeof getPos === "function" ? getPos() : undefined;
      const cur = typeof pos === "number" ? editor.state.doc.nodeAt(pos) : null;
      if (typeof pos !== "number" || !cur) return;
      const tr = editor.state.tr;
      cur.forEach((c, off, idx) => {
        const w = `${next[idx]}%`;
        if (c.attrs.width !== w) tr.setNodeMarkup(pos + 1 + off, undefined, { ...c.attrs, width: w });
      });
      if (tr.docChanged) editor.view.dispatch(tr);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("is-resizing-columns");
    };
    document.body.classList.add("is-resizing-columns");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <NodeViewWrapper className="columns-block" data-count={n}>
      <div ref={ref} className="relative">
        <NodeViewContent className="columns-row" />
        {edges.map((x, i) => (
          <span
            key={i}
            contentEditable={false}
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize columns ${i + 1} and ${i + 2}`}
            aria-valuenow={Math.round(pct[i])}
            title={`${Math.round(pct[i])}% · ${Math.round(pct[i + 1])}%`}
            onPointerDown={resize(i)}
            className="column-handle"
            style={{ left: `${x}%` }}
          />
        ))}
      </div>
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------

/** Selects the position right after an atom node (after editing its source). */
function leave(editor: Editor, getPos: ReactNodeViewProps["getPos"], size: number) {
  const pos = typeof getPos === "function" ? getPos() : undefined;
  if (typeof pos !== "number" || editor.isDestroyed) return;
  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos + size, tr.doc.content.size))));
      return true;
    })
    .run();
}

export function MathInlineView({ node, editor, updateAttributes, getPos, selected }: ReactNodeViewProps) {
  const latex = String(node.attrs.latex ?? "");
  const [editing, setEditing] = useState(latex === "");
  const [draft, setDraft] = useState(latex);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);
  const commit = () => {
    setEditing(false);
    if (draft !== latex) updateAttributes({ latex: draft });
    leave(editor, getPos, node.nodeSize);
  };
  return (
    <NodeViewWrapper as="span" className={`math-inline ${selected ? "is-selected" : ""}`} contentEditable={false}>
      {editing ? (
        <input
          ref={input}
          value={draft}
          size={Math.max(4, draft.length + 1)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(latex);
              setEditing(false);
            }
          }}
          spellCheck={false}
          aria-label="Inline LaTeX"
          className="math-source"
        />
      ) : (
        <span onClick={() => setEditing(true)} dangerouslySetInnerHTML={{ __html: renderTex(latex, false) }} />
      )}
    </NodeViewWrapper>
  );
}

export function MathBlockView({ node, editor, updateAttributes, getPos, selected }: ReactNodeViewProps) {
  const latex = String(node.attrs.latex ?? "");
  const [editing, setEditing] = useState(latex === "");
  const [draft, setDraft] = useState(latex);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) area.current?.focus();
  }, [editing]);
  const commit = () => {
    setEditing(false);
    if (draft !== latex) updateAttributes({ latex: draft });
    leave(editor, getPos, node.nodeSize);
  };
  return (
    <NodeViewWrapper className={`math-block ${selected || editing ? "is-selected" : ""}`} contentEditable={false}>
      <div onClick={() => setEditing(true)} dangerouslySetInnerHTML={{ __html: renderTex(editing ? draft : latex, true) }} />
      {editing && (
        <textarea
          ref={area}
          value={draft}
          rows={Math.max(2, draft.split("\n").length)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit();
            if (e.key === "Escape") {
              setDraft(latex);
              setEditing(false);
            }
          }}
          spellCheck={false}
          aria-label="LaTeX block"
          className="math-source block w-full"
        />
      )}
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------

const RAW_LABEL: Record<string, string> = {
  table: "Table · Markdown",
  html: "HTML",
  def: "Link definition",
  footnote: "Footnote",
  templater: "Templater",
};

export function RawBlockView({ node, editor, updateAttributes, getPos, selected }: ReactNodeViewProps) {
  const source = String(node.attrs.source ?? "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(source);
  useEffect(() => setDraft(source), [source]);
  const commit = () => {
    setEditing(false);
    if (draft !== source) updateAttributes({ source: draft });
    leave(editor, getPos, node.nodeSize);
  };
  return (
    <NodeViewWrapper className={`raw-block ${selected ? "is-selected" : ""}`} contentEditable={false}>
      <span className="raw-kind">{RAW_LABEL[String(node.attrs.kind)] ?? "Markdown"}</span>
      {editing ? (
        <textarea
          autoFocus
          value={draft}
          rows={Math.max(2, draft.split("\n").length)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") commit();
          }}
          spellCheck={false}
          aria-label="Markdown source"
          className="block w-full resize-none bg-transparent outline-none"
        />
      ) : (
        <pre onClick={() => setEditing(true)}>{source}</pre>
      )}
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------

export function CalloutView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  // Tab or Enter in the title moves into the callout body (never out of the editor).
  const intoBody = () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos !== "number") return;
    editor.chain().focus().setTextSelection(Selection.near(editor.state.doc.resolve(pos + 1)).from).run();
  };
  const kind = String(node.attrs.kind ?? "note");
  // --- editor --- all Obsidian types: the kind opens a list instead of cycling through 13.
  const type = calloutType(kind);
  const [picking, setPicking] = useState(false);
  const label = kind.charAt(0).toUpperCase() + kind.slice(1);
  const fold = String(node.attrs.fold ?? "");
  return (
    <NodeViewWrapper className="callout" data-kind={kind} data-tone={type.tone} data-fold={fold}>
      <div className="callout-head" contentEditable={false}>
        <button
          type="button"
          onClick={() => updateAttributes({ fold: fold === "-" ? "+" : fold === "+" ? "-" : "+" })}
          title={fold === "-" ? "Expand" : fold === "+" ? "Collapse" : "Make it a toggle"}
          aria-label={fold === "-" ? "Expand" : "Collapse"}
          aria-expanded={fold !== "-"}
          className="callout-fold"
        >
          {fold === "-" ? "▸" : fold === "+" ? "▾" : "·"}
        </button>
        <span className="relative">
          <button type="button" onClick={() => setPicking(!picking)} title="Change callout type" aria-haspopup="listbox" aria-expanded={picking} className="callout-kind">
            {label}
          </button>
          {picking && (
            <span
              role="listbox"
              aria-label="Callout type"
              className="callout-menu"
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") setPicking(false);
              }}
            >
              {CALLOUT_TYPES.map((t) => (
                <button
                  key={t.kind}
                  type="button"
                  role="option"
                  aria-selected={t.kind === type.kind}
                  data-tone={t.tone}
                  autoFocus={t.kind === type.kind}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setPicking(false);
                    if (t.kind !== type.kind) updateAttributes({ kind: t.kind });
                  }}
                >
                  <span>{t.label}</span>
                  {t.aliases.length > 0 && <span className="font-mono text-[11px] text-dim">{t.aliases.join(" ")}</span>}
                </button>
              ))}
            </span>
          )}
        </span>
        <input
          value={String(node.attrs.title ?? "")}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if ((e.key === "Tab" && !e.shiftKey) || e.key === "Enter" || e.key === "ArrowDown") {
              e.preventDefault();
              intoBody();
            }
          }}
          placeholder="Title"
          aria-label="Callout title"
          className="callout-title"
        />
      </div>
      <NodeViewContent className="callout-body" />
    </NodeViewWrapper>
  );
}
