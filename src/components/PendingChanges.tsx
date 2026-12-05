import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { api, errorMessage, type AgentAction } from "../lib/api";
import { useSlate } from "../lib/store";
import { TextAction } from "./ui";

export interface Pending { status: string | null; project: string | null; path: string; target: string; title: string; task: boolean; client: string | null }
interface Preview { vault: string; proposal: string; revision: string; target: string; stale: boolean; diff: string; before: string; after: string }

export function usePendingChanges() {
  const { nodes, info, setError } = useSlate();
  const [pending, setPending] = useState<Pending[]>([]);
  useEffect(() => {
    let current = true;
    void invoke<Pending[]>("pending_proposals").then(items => { if (current) setPending(items); })
      .catch(e => { if (current) setError(errorMessage(e)); });
    return () => { current = false; };
  }, [nodes, info?.vault_path, setError]);
  return pending;
}

export function PendingChanges({ target, tasksOnly, project }: { target?: string; tasksOnly?: boolean; project?: string | null }) {
  const scope = useSlate(s => s.scope);
  const pending = usePendingChanges();
  const shown = pending.filter(p => (!target || p.target === target) && (!tasksOnly || p.task) &&
    (!scope || p.client?.toLowerCase() === scope.toLowerCase()) && (!project || p.project === project));
  return <ProposalList shown={shown} />;
}

export function ProposalList({ shown }: { shown: Pending[] }) {
  const { info, refresh, setError, pushUndo } = useSlate();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  if (!shown.length) return null;
  async function review(p: Pending) {
    setBusy(true);
    try {
      const vault = info?.vault_path;
      if (!vault) return;
      const data = await invoke<Omit<Preview, "vault">>("preview_proposal", { path: p.path });
      if (useSlate.getState().info?.vault_path === vault) setPreview({ ...data, vault });
    }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function decide(p: Preview, accept: boolean) {
    setBusy(true);
    try {
      const action = await invoke<AgentAction | null>("decide_proposal", { path: p.proposal, revision: p.revision, vault: p.vault, accept });
      setPreview(undefined);
      if (action) pushUndo({ label: action.summary, undo: async () => { await api.undoAgentAction(action.id); } }, action.summary);
      await refresh();
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  return <section aria-label="Proposed changes" className="my-3 flex flex-col gap-2 text-sm">
    <h3 className="text-sm font-normal text-steel">Proposed changes · {shown.length}</h3>
    {shown.map(p => <div key={p.path} className="border-t border-dashed border-edge py-2">
      <div className="flex items-baseline justify-between gap-4">
        <span className="break-all">{p.title} <span className="font-mono text-xs text-dim">{p.target}</span></span>
        <TextAction disabled={busy} onClick={() => void review(p)}>Review</TextAction>
      </div>
      {preview?.proposal === p.path && <div className="mt-2 flex flex-col gap-2">
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap">{preview.diff || "No line differences."}</pre>
        <details><summary>Full change</summary><p>Current</p><pre className="max-h-64 overflow-auto">{preview.before}</pre><p>Proposed</p><pre className="max-h-64 overflow-auto">{preview.after}</pre></details>
        {preview.stale && <p className="text-amber">The target changed after this proposal. Request a fresh proposal.</p>}
        <div className="flex gap-6"><TextAction disabled={busy || preview.stale} onClick={() => void decide(preview, true)}>Accept</TextAction>
          <TextAction disabled={busy} muted onClick={() => void decide(preview, false)}>Dismiss</TextAction></div>
      </div>}
    </div>)}
  </section>;
}
