import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { api, errorMessage, type DatabaseResult, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";
import { TextAction } from "./ui";

export function VaultReview() {
  const { scope, info } = useSlate();
  return <ReviewPicker key={JSON.stringify([info?.vault_path, scope])} client={scope} />;
}

function ReviewPicker({ client }: { client: string | null }) {
  const { nodes, info, openDoc, refresh } = useSlate();
  const [expanded, setExpanded] = useState(false);
  const [databases, setDatabases] = useState<NodeSummary[]>([]);
  const [database, setDatabase] = useState("");
  const [view, setView] = useState("");
  const [result, setResult] = useState<DatabaseResult>();
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    let active = true;
    void invoke<NodeSummary[]>("review_databases").then(all => {
      if (!active) return;
      const available = all.filter(n => !client || n.client?.toLowerCase() === client.toLowerCase());
      setDatabases(available);
      setDatabase(previous => available.some(n => n.id === previous) ? previous : available.find(n => n.title === "Weekly review")?.id ?? available[0]?.id ?? "");
    }).catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [expanded, nodes, client]);
  useEffect(() => {
    if (!expanded || !database) return;
    let active = true;
    setError("");
    setResult(undefined);
    void api.queryDatabase(database, view || null).then(res => { if (active) setResult(res); })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [database, view, expanded, nodes]);
  async function create() {
    setCreating(true);
    try {
      const note = await invoke<NodeSummary>("create_weekly_review", { client, vault: info?.vault_path });
      await refresh();
      setDatabases(all => all.some(n => n.id === note.id) ? all : [...all, note]);
      setView("");
      setDatabase(note.id);
    } catch (e) { setError(errorMessage(e)); }
    finally { setCreating(false); }
  }
  return <details className="shrink-0 text-sm" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary className="w-fit cursor-pointer text-steel">Saved reviews</summary>
    {expanded && <div className="my-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {databases.length > 0 && <select disabled={creating} aria-label="Review database" className="bg-graphite" value={database} onChange={e => { setDatabase(e.target.value); setView(""); }}>
          {databases.map(n => <option value={n.id} key={n.id}>{n.title}</option>)}
        </select>}
        {result && <select disabled={creating} aria-label="Saved review view" className="bg-graphite" value={result.view.name} onChange={e => setView(e.target.value)}>
          {result.def.views.map(v => <option key={v.name}>{v.name}</option>)}
        </select>}
        {database && <TextAction muted onClick={() => void openDoc(database)}>Open database</TextAction>}
        <TextAction disabled={creating} onClick={() => void create()}>Create weekly review</TextAction>
      </div>
      {error && <span role="alert" className="text-amber">{error}</span>}
      {result && <div className="max-h-64 overflow-auto">
        {!result.rows.length && <span className="text-dim">No matching rows.</span>}
        {result.rows.map(row => <button key={row.id} className="flex w-full items-baseline justify-between gap-3 border-b border-line py-1.5 text-left hover:text-signal"
          onClick={() => void openDoc(row.id, { checkboxSource: row.checkbox })}><span>{row.title}</span><span className="text-xs text-steel">{row.checkbox?.note_title ?? String(row.values.due_date ?? "")}</span></button>)}
      </div>}
    </div>}
  </details>;
}
