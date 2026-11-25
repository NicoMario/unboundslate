// React node views for the hybrid editor. Syntax stays invisible while
// reading; clicking a math, raw or embed node reveals its source.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { NodeViewContent, NodeViewWrapper, type Editor, type ReactNodeViewProps } from "@tiptap/react";
import katex from "katex";
import { Selection } from "@tiptap/pm/state";
import { api, assetUrl, errorMessage, type Transclusion } from "../lib/api";
import { MarkdownView } from "../components/MarkdownView";
import { CALLOUT_KINDS, formatLink, type LinkParts } from "./schema";
import { hostOf } from "./host";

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
        onClick={() => host.open(formatLink({ target: a.target, sub: a.sub }))}
        className={`wikilink ${resolved ? "" : "unresolved"} ${selected ? "is-selected" : ""}`}
      >
        {label}
      </button>
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------

export function EmbedView({ node, editor, selected }: ReactNodeViewProps) {
  const host = hostOf(editor);
  const a = node.attrs as LinkParts;
  const inner = formatLink({ target: a.target, sub: a.sub });
  const [t, setT] = useState<Transclusion | null>(host.embeds.get(inner) ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .resolveEmbed(inner)
      .then((r) => {
        host.embeds.set(inner, r);
        if (live) setT(r);
      })
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [inner, host]);

  const target = t?.target_id ? host.byId(t.target_id) : null;
  const header = (
    <button type="button" className="embed-head" onClick={() => host.open(inner)}>
      ↪ {a.target}
      {a.sub ? `#${a.sub}` : ""}
    </button>
  );

  let body: React.ReactNode;
  if (target?.node_type === "database")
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
      <span className="raw-kind">{node.attrs.kind === "table" ? "Table · Markdown" : node.attrs.kind === "html" ? "HTML" : "Markdown"}</span>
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

export function CalloutView({ node, updateAttributes }: ReactNodeViewProps) {
  const kind = String(node.attrs.kind ?? "note");
  const next = () => {
    const i = CALLOUT_KINDS.indexOf(kind as (typeof CALLOUT_KINDS)[number]);
    updateAttributes({ kind: CALLOUT_KINDS[(i + 1) % CALLOUT_KINDS.length] });
  };
  const label = kind.charAt(0).toUpperCase() + kind.slice(1);
  const fold = String(node.attrs.fold ?? "");
  return (
    <NodeViewWrapper className="callout" data-kind={kind} data-fold={fold}>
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
        <button type="button" onClick={next} title="Change callout type" className="callout-kind">
          {label}
        </button>
        <input
          value={String(node.attrs.title ?? "")}
          onChange={(e) => updateAttributes({ title: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
          placeholder="Title"
          aria-label="Callout title"
          className="callout-title"
        />
      </div>
      <NodeViewContent className="callout-body" />
    </NodeViewWrapper>
  );
}
