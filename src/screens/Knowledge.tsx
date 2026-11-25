// Knowledge: the document. Tree of notes on the left, the page in reading
// type (Newsreader) in the middle, its links on the right.
import { useEffect, useMemo, useState } from "react";
import { api, errorMessage, type NodeSummary } from "../lib/api";
import { cleanTitle, linkLabel, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { MarkdownView } from "../components/MarkdownView";
import { Empty, PrimaryButton, Tabs, TextAction } from "../components/ui";

const TASK_TYPES = ["task", "story", "epic"];

function folderOf(path: string): string {
  const parts = path.split("/");
  parts.pop();
  return parts.join("/");
}

export function Knowledge() {
  const { nodes, doc, openDoc } = useSlate();
  const docs = useMemo(() => nodes.filter((n) => n.kind !== "canvas" && !TASK_TYPES.includes(n.node_type)), [nodes]);

  useEffect(() => {
    if (doc || !docs.length) return;
    const first = docs.find((n) => n.title.startsWith("Welcome")) ?? docs[0];
    void openDoc(first.id);
  }, [doc, docs, openDoc]);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[264px_minmax(0,1fr)_320px]">
      <Tree docs={docs} />
      {doc ? <Document key={doc.context.node.id} /> : <main className="px-12 py-10"><Empty>No documents in this scope.</Empty></main>}
      <Links />
    </div>
  );
}

function Tree({ docs }: { docs: NodeSummary[] }) {
  const { doc, openDoc } = useSlate();
  const groups = useMemo(() => {
    const m = new Map<string, NodeSummary[]>();
    for (const n of docs) {
      const f = folderOf(n.path);
      m.set(f, [...(m.get(f) ?? []), n]);
    }
    return [...m.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  }, [docs]);
  const current = doc?.context.node.id;
  return (
    <nav aria-label="Documents" className="flex flex-col overflow-y-auto border-r border-line py-8 pr-6 pl-12">
      {groups.map(([folder, items], i) => (
        <div key={folder || "root"} className={`flex flex-col ${i ? "pt-4" : ""}`}>
          {folder && <span className="py-1 text-steel">{folder.split("/").pop()}</span>}
          {items
            .sort((a, b) => a.title.localeCompare(b.title))
            .map((n) => (
              <button
                key={n.id}
                onClick={() => void openDoc(n.id)}
                aria-current={n.id === current ? "page" : undefined}
                className={`truncate py-1 text-left transition-colors duration-150 hover:text-bone ${folder ? "pl-3.5" : ""} ${
                  n.id === current ? "text-bone" : "text-steel"
                }`}
                title={n.path}
              >
                {cleanTitle(n.title)}
                {n.kind === "asset" && <span className="ml-2 font-mono text-[11px] text-dim">{n.node_type}</span>}
              </button>
            ))}
        </div>
      ))}
    </nav>
  );
}

type Mode = "read" | "source";

/** The page title is shown above the body, so drop a leading `# Title` that repeats it. */
function withoutTitle(body: string, title: string): string {
  const m = /^\s*#\s+(.+)\n?/.exec(body);
  return m && m[1].trim().toLowerCase() === title.trim().toLowerCase() ? body.slice(m[0].length) : body;
}

function Document() {
  const { doc, openDoc, refresh, setError, notify } = useSlate();
  const [mode, setMode] = useState<Mode>("read");
  const [draft, setDraft] = useState(doc?.raw ?? "");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dirty) setDraft(doc?.raw ?? "");
  }, [doc?.raw, dirty]);

  if (!doc) return null;
  const { context } = doc;
  const node = context.node;

  async function save() {
    setSaving(true);
    try {
      await api.saveNodeRaw(node.path, draft);
      setDirty(false);
      notify(`Saved ${node.path}`);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const meta = [node.node_type, node.client, node.project, node.status ? statusLabel(node.status) : null].filter(Boolean);

  return (
    <main className="flex min-w-0 flex-col overflow-y-auto">
      <div className="flex flex-col gap-6 px-14 pt-10">
        <div className="flex items-start justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-steel">{meta.join(" · ")}</span>
            <h1 className="m-0 text-[40px] leading-tight font-light tracking-[-0.035em]">{cleanTitle(node.title)}</h1>
          </div>
          {mode === "source" && (
            <PrimaryButton onClick={() => void save()} disabled={!dirty || saving} className="mt-6 h-10 shrink-0 px-5 text-[14px]">
              {saving ? "Saving" : "Save"} <span className="ml-2 font-mono text-[12px]">⌘S</span>
            </PrimaryButton>
          )}
        </div>
        {doc.raw !== null && (
          <Tabs
            label="Mode"
            value={mode}
            onChange={setMode}
            options={[
              { id: "read", label: "Read" },
              { id: "source", label: "Markdown" },
            ]}
          />
        )}
      </div>

      <div className="flex-1 px-14 pt-8 pb-16">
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
            className="selectable h-full min-h-[480px] w-full max-w-[860px] resize-none bg-transparent font-mono text-[13px] leading-relaxed text-soft outline-none focus-visible:outline-none"
          />
        ) : node.kind === "asset" ? (
          <div className="prose-slate selectable">
            <p className="font-sans text-[14px] text-steel">
              Extracted text, searchable by agents. The PDF viewer with highlighter arrives in the next step.
            </p>
            <pre className="whitespace-pre-wrap">{context.body || "No text layer."}</pre>
          </div>
        ) : (
          <MarkdownView body={withoutTitle(context.body, node.title)} transclusions={context.transclusions} onOpen={(r) => void openDoc(r)} />
        )}
        <p className="mt-12 font-mono text-[12px] text-dim">{node.path}</p>
      </div>
    </main>
  );
}

function Links() {
  const { doc, openDoc } = useSlate();
  if (!doc) return <aside className="border-l border-line" />;
  const c = doc.context;
  const sections: { title: string; rows: { key: string; label: string; ref: string; meta: string }[] }[] = [
    {
      title: "Backlinks",
      rows: c.backlinks.map((l, i) => ({ key: `b${i}`, label: l.source_title, ref: l.source_id, meta: l.kind === "embed" ? "embeds this" : "" })),
    },
    {
      title: "Links",
      rows: c.outgoing.map((l, i) => ({
        key: `o${i}`,
        label: l.target_title ?? l.target,
        ref: l.target_id ?? l.target,
        meta: l.target_id ? linkLabel(l.kind) : "unresolved",
      })),
    },
    {
      title: "Unlinked mentions",
      rows: c.unlinked_mentions.map((n) => ({ key: `u${n.id}`, label: n.title, ref: n.id, meta: n.node_type })),
    },
  ];
  return (
    <aside aria-label="Links" className="flex min-h-0 flex-col gap-8 overflow-y-auto border-l border-line py-10 pr-12 pl-8">
      {sections.map((s) => (
        <div key={s.title} className="flex flex-col">
          <span className="flex justify-between pb-2 text-steel">
            {s.title} <span className="font-mono text-[12px]">{s.rows.length}</span>
          </span>
          {s.rows.length ? (
            s.rows.map((r, i) => (
              <button
                key={r.key}
                onClick={() => void openDoc(r.ref)}
                className={`flex justify-between gap-3 border-t border-line py-2.5 text-left hover:text-signal ${i === s.rows.length - 1 ? "border-b" : ""}`}
              >
                <span className="truncate">{cleanTitle(r.label)}</span>
                {r.meta && <span className={`shrink-0 ${r.meta === "unresolved" ? "text-amber" : "text-steel"}`}>{r.meta}</span>}
              </button>
            ))
          ) : (
            <span className="border-t border-line py-2.5 text-steel">None</span>
          )}
        </div>
      ))}
      {c.open_blockers.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-steel">Blocked by</span>
          {c.open_blockers.map((b) => (
            <TextAction key={b} className="text-left text-amber" onClick={() => void openDoc(b)}>
              {b}
            </TextAction>
          ))}
        </div>
      )}
    </aside>
  );
}
