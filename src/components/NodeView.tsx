import { useEffect, useState } from "react";
import { BookOpen, Code2, ExternalLink, PanelRight, Save } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { useSlate } from "../lib/store";
import { MarkdownView } from "./MarkdownView";
import { StatusPill, typeIcon } from "./NodeList";

type Mode = "read" | "source";

export function NodeView() {
  const { doc, select, refresh, setError, toggleInspector } = useSlate();
  const [mode, setMode] = useState<Mode>("read");
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(doc?.raw ?? "");
    setDirty(false);
  }, [doc?.context.node.id, doc?.raw]);

  if (!doc) {
    return <div className="flex flex-1 items-center justify-center text-faint">Select a node</div>;
  }
  const { context } = doc;
  const node = context.node;
  const Icon = typeIcon(node);

  async function save() {
    setSaving(true);
    try {
      await api.saveNodeRaw(node.path, draft);
      setDirty(false);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="drag-region flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <Icon className="size-4 text-cyan" strokeWidth={1.75} />
        <span className="truncate font-mono text-[12px] text-faint">{node.path}</span>
        <div className="ml-auto flex items-center gap-1" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          {doc.raw !== null && (
            <div className="flex rounded-md border border-line p-0.5" role="tablist" aria-label="View mode">
              {(["read", "source"] as Mode[]).map((m) => (
                <button
                  key={m}
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => setMode(m)}
                  className={`flex items-center gap-1 rounded px-2 py-0.5 text-[12px] ${mode === m ? "bg-raised text-ink" : "text-faint hover:text-muted"}`}
                >
                  {m === "read" ? <BookOpen className="size-3.5" /> : <Code2 className="size-3.5" />}
                  {m === "read" ? "Read" : "Markdown"}
                </button>
              ))}
            </div>
          )}
          {mode === "source" && (
            <button
              onClick={save}
              disabled={!dirty || saving}
              className="flex items-center gap-1 rounded-md bg-cobalt px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-40"
            >
              <Save className="size-3.5" /> {saving ? "Saving" : "Save"}
            </button>
          )}
          <button onClick={toggleInspector} className="rounded-md p-1.5 text-faint hover:bg-raised hover:text-ink" title="Toggle inspector">
            <PanelRight className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        {mode === "source" && doc.raw !== null ? (
          <textarea
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setDirty(true);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                e.preventDefault();
                void save();
              }
            }}
            spellCheck={false}
            aria-label="Markdown source"
            className="selectable h-full w-full resize-none bg-transparent px-10 py-8 font-mono text-[13px] leading-relaxed outline-none"
          />
        ) : (
          <div className="px-10 py-8">
            <div className="mb-6 flex flex-wrap items-center gap-2 font-sans text-[12px] text-muted">
              <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px]">{node.node_type}</span>
              {node.client && <span>{node.client}</span>}
              {node.project && <span className="text-faint">/ {node.project}</span>}
              <StatusPill status={node.status} />
              {node.github_issue_url && (
                <a href={node.github_issue_url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-cyan hover:underline">
                  {node.github_issue_url.replace("https://github.com/", "")} <ExternalLink className="size-3" />
                </a>
              )}
            </div>
            {node.kind === "canvas" && context.canvas_topology ? (
              <CanvasSummary mermaid={context.canvas_topology.mermaid} title={node.title} />
            ) : node.kind === "asset" ? (
              <div className="prose-slate selectable">
                <h1>{node.title}</h1>
                <p className="font-sans text-[13px] text-muted">Extracted text (searchable by agents):</p>
                <pre className="whitespace-pre-wrap">{context.body || "No text layer."}</pre>
              </div>
            ) : (
              <MarkdownView body={context.body} transclusions={context.transclusions} onOpen={(r) => void select(r)} />
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function CanvasSummary({ mermaid, title }: { mermaid: string; title: string }) {
  return (
    <div className="prose-slate selectable">
      <h1>{title}</h1>
      <p className="font-sans text-[13px] text-muted">
        Live semantic topology of this whiteboard, as AI agents read it via MCP (<code>get_canvas_topology</code>). The
        interactive canvas arrives in Phase 4.
      </p>
      <pre>{mermaid}</pre>
    </div>
  );
}
