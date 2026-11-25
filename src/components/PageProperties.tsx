// Page properties (Notion-style) over the typed YAML frontmatter: every
// field is a row you can edit in place; "Add a property" writes a new key.
// Values are validated by the Rust core (dates, priority, URLs).
// A page that is a row of a database shows the database's properties first,
// with the same typed editors as the table (select, date, checkbox, relation
// …) and its formulas and rollups computed.
import { useMemo, useState } from "react";
import { api, errorMessage, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";
import { TextAction } from "./ui";
import { CellEditor, Value } from "../database/DatabaseView";

export type RowContext = NonNullable<Awaited<ReturnType<typeof api.databaseRow>>>;

const HIDDEN = new Set(["id", "title", "block_ids", "relations", "demo", "canvas", "properties", "views", "source", "for", "folder"]);
const ORDER = ["type", "client", "project", "status", "priority_score", "start_date", "due_date", "duration_minutes", "tags", "assignee", "github_issue_url", "gcal_event_id"];
const LABEL: Record<string, string> = {
  type: "Type",
  client: "Client",
  project: "Project",
  status: "Status",
  priority_score: "Priority",
  start_date: "Start",
  due_date: "Due",
  duration_minutes: "Minutes",
  tags: "Tags",
  assignee: "Assignee",
  github_issue_url: "GitHub issue",
  gcal_event_id: "Calendar event",
};
const NUMBERS = new Set(["priority_score", "duration_minutes"]);
const DATES = new Set(["start_date", "due_date"]);

function show(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** The database's properties for a row page, edited with the table's typed editors. */
function RowProperties({ node, row, onChanged }: { node: NodeSummary; row: RowContext; onChanged: () => void }) {
  const { openDoc, setError, nodes } = useSlate();
  const [editing, setEditing] = useState<string | null>(null);
  const titles = useMemo(() => nodes.filter((n) => n.kind === "markdown").map((n) => n.title), [nodes]);
  const set = async (key: string, value: unknown) => {
    try {
      await api.setRowValues(row.database.id, node.id, { [key]: value });
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <>
      <div className="flex items-baseline justify-between border-b border-line py-1.5 text-[13px]">
        <span className="text-steel">
          Row of{" "}
          <TextAction className="text-bone" onClick={() => void openDoc(row.database.id)}>
            {row.database.title}
          </TextAction>
        </span>
        <span className="font-mono text-[12px] text-dim">{row.def.properties.length} properties</span>
      </div>
      {row.def.properties.map((p) => {
        const v = row.row.values[p.key];
        const computed = p.type === "formula" || p.type === "rollup";
        return (
          <div key={p.key} className="grid min-h-8 grid-cols-[160px_minmax(0,1fr)] items-center border-b border-line">
            <span className="flex items-baseline gap-1.5 py-1.5 text-[13px] text-steel">
              {p.name}
              {computed && <span className="font-mono text-[10px] text-dim">{p.type === "formula" ? "ƒ" : "Σ"}</span>}
              {p.type === "relation" && p.inverse && <span className="font-mono text-[10px] text-dim" title={`Two-way: mirrored in ${p.inverse}`}>⇄</span>}
            </span>
            {p.type === "checkbox" ? (
              <input type="checkbox" checked={!!v} onChange={(e) => void set(p.key, e.target.checked)} aria-label={p.name} className="size-3.5 accent-[#34D399]" />
            ) : editing === p.key ? (
              <CellEditor
                p={p}
                v={v}
                nodes={titles}
                onDone={(next) => {
                  setEditing(null);
                  if (next !== undefined) void set(p.key, next);
                }}
              />
            ) : (
              <button
                type="button"
                disabled={computed}
                onClick={() => setEditing(p.key)}
                title={computed ? (row.errors[p.key] ?? "Computed") : undefined}
                className={`flex min-h-8 min-w-0 items-center py-1 text-left text-[14px] ${computed ? "cursor-default" : "hover:text-signal"} ${row.errors[p.key] ? "text-amber" : "text-bone"}`}
              >
                {v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) ? <span className="text-dim">{computed ? "—" : "Empty"}</span> : <Value p={p} v={v} />}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

export function PageProperties({ node, frontmatter, row = null, onRowChanged }: { node: NodeSummary; frontmatter: Record<string, unknown>; row?: RowContext | null; onRowChanged?: () => void }) {
  const { refresh, openDoc, setError, clients } = useSlate();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState("");
  const schema = new Set(row?.def.properties.map((p) => p.key) ?? []);
  const keys = [...ORDER.filter((k) => k in frontmatter), ...Object.keys(frontmatter).filter((k) => !ORDER.includes(k) && !HIDDEN.has(k)).sort()].filter(
    (k) => !HIDDEN.has(k) && !schema.has(k) && frontmatter[k] !== null && (typeof frontmatter[k] !== "object" || Array.isArray(frontmatter[k])),
  );

  const save = async (key: string, raw: string) => {
    setEditing(null);
    const before = show(frontmatter[key]);
    if (raw === before) return;
    let value: unknown = raw.trim() === "" ? null : raw.trim();
    if (value !== null && NUMBERS.has(key)) value = Number(String(value).replace(",", "."));
    if (value !== null && (key === "tags" || Array.isArray(frontmatter[key]))) value = String(value).split(",").map((s) => s.trim()).filter(Boolean);
    try {
      await api.updateFields(node.id, { [key]: value });
      await refresh();
      await openDoc(node.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const input = (key: string) => (
    <input
      autoFocus
      type={DATES.has(key) ? "date" : "text"}
      value={DATES.has(key) ? draft.slice(0, 10) : draft}
      list={key === "client" ? "prop-clients" : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void save(key, draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") void save(key, draft);
        if (e.key === "Escape") setEditing(null);
      }}
      aria-label={LABEL[key] ?? key}
      className="selectable h-7 w-full border border-signal bg-void px-2 text-[13px] text-bone outline-none"
    />
  );

  return (
    <div className="flex max-w-[760px] flex-col border-t border-line">
      {row && (
        <RowProperties
          node={node}
          row={row}
          onChanged={() => {
            onRowChanged?.();
            void refresh().then(() => openDoc(node.id));
          }}
        />
      )}
      {keys.map((k) => (
        <div key={k} className="grid grid-cols-[160px_minmax(0,1fr)] items-center border-b border-line">
          <span className="py-1.5 text-[13px] text-steel">{LABEL[k] ?? k.replace(/_/g, " ")}</span>
          {editing === k ? (
            input(k)
          ) : (
            <button
              onClick={() => {
                setDraft(show(frontmatter[k]));
                setEditing(k);
              }}
              className="truncate py-1.5 text-left text-[14px] text-bone hover:text-signal"
            >
              {show(frontmatter[k]) || <span className="text-dim">Empty</span>}
            </button>
          )}
        </div>
      ))}
      <datalist id="prop-clients">
        {clients.map((c) => (
          <option key={c.name} value={c.name} />
        ))}
      </datalist>
      <div className="py-1.5">
        {adding ? (
          <span className="flex gap-2">
            <input
              autoFocus
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newKey.trim()) {
                  const key = newKey.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_");
                  setAdding(false);
                  setNewKey("");
                  setDraft("");
                  setEditing(key);
                  void api
                    .updateFields(node.id, { [key]: "" })
                    .then(() => openDoc(node.id))
                    .catch((err) => setError(errorMessage(err)));
                }
                if (e.key === "Escape") setAdding(false);
              }}
              onBlur={() => setAdding(false)}
              placeholder="Property name, e.g. owner or budget"
              aria-label="New property"
              className="selectable h-7 w-72 border-b border-signal bg-transparent text-[13px] text-bone outline-none placeholder:text-steel"
            />
          </span>
        ) : (
          <TextAction muted onClick={() => setAdding(true)} className="text-[13px]">
            + Add a property
          </TextAction>
        )}
      </div>
    </div>
  );
}
