// Page properties (Notion-style) over the typed YAML frontmatter: every
// field is a row you can edit in place; "Add a property" writes a new key.
// Values are validated by the Rust core (dates, priority, URLs).
import { useState } from "react";
import { api, errorMessage, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";
import { TextAction } from "./ui";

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

export function PageProperties({ node, frontmatter }: { node: NodeSummary; frontmatter: Record<string, unknown> }) {
  const { refresh, openDoc, setError, clients } = useSlate();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState("");
  const keys = [...ORDER.filter((k) => k in frontmatter), ...Object.keys(frontmatter).filter((k) => !ORDER.includes(k) && !HIDDEN.has(k)).sort()].filter(
    (k) => !HIDDEN.has(k) && frontmatter[k] !== null && (typeof frontmatter[k] !== "object" || Array.isArray(frontmatter[k])),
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
