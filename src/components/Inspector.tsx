import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Link2Off } from "lucide-react";
import { useSlate } from "../lib/store";

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3">
      <h3 className="mb-2 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-faint">
        {title}
        {count !== undefined && <span className="font-mono normal-case">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

function formatValue(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ");
  if (v && typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const HIDDEN = new Set(["id", "title", "demo"]);

export function Inspector() {
  const { doc, select } = useSlate();
  if (!doc) return null;
  const c = doc.context;
  const props = Object.entries(c.frontmatter ?? {}).filter(([k, v]) => !HIDDEN.has(k) && v !== null && !(Array.isArray(v) && v.length === 0));

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col overflow-y-auto border-l border-line bg-panel">
      <div className="drag-region h-11 shrink-0 border-b border-line" />
      {c.open_blockers.length > 0 && (
        <div className="m-3 flex gap-2 rounded-md border border-amber/40 bg-amber/10 p-2.5 text-[12px]">
          <AlertTriangle className="size-4 shrink-0 text-amber" />
          <span>
            Blocked by <strong>{c.open_blockers.join(", ")}</strong>
          </span>
        </div>
      )}
      {props.length > 0 && (
        <Section title="Properties">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
            {props.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="font-mono text-[11px] text-faint">{k}</dt>
                <dd className="selectable min-w-0 break-words text-muted">{formatValue(v)}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-2 font-mono text-[10px] text-faint selectable">{c.node.id}</div>
        </Section>
      )}
      <Section title="Backlinks" count={c.backlinks.length}>
        {c.backlinks.length === 0 && <p className="text-[12px] text-faint">No backlinks yet.</p>}
        <ul className="space-y-1">
          {c.backlinks.map((b, i) => (
            <li key={i}>
              <button onClick={() => void select(b.source_id)} className="flex w-full items-start gap-1.5 text-left text-[12px] hover:text-cyan">
                <ArrowDownLeft className="mt-0.5 size-3.5 shrink-0 text-faint" />
                <span className="min-w-0">
                  <span className="block truncate">{b.source_title}</span>
                  <span className="font-mono text-[10px] text-faint">
                    {b.kind.replace("relation:", "")}
                    {b.block_id ? ` #^${b.block_id}` : b.heading ? ` #${b.heading}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Outgoing" count={c.outgoing.length}>
        <ul className="space-y-1">
          {c.outgoing.map((l, i) => (
            <li key={i}>
              <button
                disabled={!l.target_id}
                onClick={() => l.target_id && void select(l.target_id)}
                className="flex w-full items-center gap-1.5 text-left text-[12px] hover:text-cyan disabled:cursor-default disabled:text-faint disabled:hover:text-faint"
                title={l.target_id ? undefined : "Unresolved link"}
              >
                {l.target_id ? <ArrowUpRight className="size-3.5 shrink-0 text-faint" /> : <Link2Off className="size-3.5 shrink-0" />}
                <span className="truncate">{l.target_title ?? l.target}</span>
                <span className="ml-auto font-mono text-[10px] text-faint">{l.kind.replace("relation:", "")}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      {c.unlinked_mentions.length > 0 && (
        <Section title="Unlinked mentions" count={c.unlinked_mentions.length}>
          <ul className="space-y-1">
            {c.unlinked_mentions.map((m) => (
              <li key={m.id}>
                <button onClick={() => void select(m.id)} className="truncate text-left text-[12px] text-muted hover:text-cyan">
                  {m.title}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </aside>
  );
}
