// --- history --- "Tools": the commands of installed extensions for the
// open note, their results, edit proposals as a dry run, and what each
// extension may do (capabilities, approve, turn off).
import { useEffect, useMemo } from "react";
import { TextAction } from "../components/ui";
import { diffText } from "../history/diff";
import { DiffView } from "../history/DiffView";
import { useExtensions } from "./store";
import type { ExtensionInfo } from "../history/api";

const CAP_LABEL: Record<string, string> = {
  "note.read": "reads the open note",
  "note.write": "proposes edits to it (you apply them, with Undo)",
};

const STATE_LABEL: Record<ExtensionInfo["state"], string> = {
  enabled: "on",
  disabled: "off",
  needs_approval: "not allowed yet",
  changed: "changed since you allowed it",
  invalid: "cannot be loaded",
};

function Proposal() {
  const { proposal, dry, apply, discard } = useExtensions();
  const diff = useMemo(() => {
    if (!proposal) return null;
    const m = /^(﻿?---\r?\n[\s\S]*?\r?\n(---|\.\.\.)[ \t]*(\r?\n|$))/.exec(proposal.base);
    return diffText(m ? proposal.base.slice(m[1].length) : proposal.base, proposal.body, 2);
  }, [proposal]);
  if (!proposal || !dry || !diff) return null;
  return (
    <div className="flex flex-col gap-3 border-t border-line py-4" data-testid="extension-proposal">
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-bone">{proposal.summary}</span>
        <span className="shrink-0 font-mono text-[12px] text-dim">
          +{diff.added} −{diff.removed}
        </span>
      </span>
      <span className="text-[12px] text-amber">Dry run · nothing is changed until you apply it</span>
      <div className="max-h-[360px] overflow-y-auto">
        <DiffView diff={diff} mode="inline" compact style={{ fontSize: 11.5 }} />
      </div>
      <span className="flex items-baseline gap-5 text-[13px]">
        <TextAction onClick={() => void apply()}>Apply to {proposal.title}</TextAction>
        <TextAction muted onClick={discard}>
          Discard
        </TextAction>
      </span>
      <span className="text-[12px] leading-relaxed text-dim">Applied edits are logged as extension:{proposal.extension} in the agent log and can be undone.</span>
    </div>
  );
}

function Extension({ e }: { e: ExtensionInfo }) {
  const { run, running, result, setEnabled, approve } = useExtensions();
  const m = e.manifest;
  const r = result?.extension === e.id ? result : null;
  return (
    <div className="flex flex-col gap-2 border-t border-line py-4" data-testid={`extension-${e.id}`}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate text-bone">{m?.name ?? e.id}</span>
        <span className={`shrink-0 font-mono text-[11px] ${e.state === "enabled" ? "text-dim" : "text-amber"}`}>
          {m?.version ? `${m.version} · ` : ""}
          {STATE_LABEL[e.state]}
        </span>
      </span>
      {m?.description && <span className="text-[13px] leading-snug text-steel">{m.description}</span>}
      <span className="flex flex-col text-[12px] text-dim">
        {(m?.capabilities ?? []).map((c) => (
          <span key={c}>
            <span className="font-mono">{c}</span> {CAP_LABEL[c] ?? ""}
            {e.requested_new.includes(c) && <span className="text-amber"> · new</span>}
          </span>
        ))}
      </span>
      {e.problems.map((p) => (
        <span key={p} className="text-[12px] text-amber">
          {p}
        </span>
      ))}
      {e.state === "enabled" &&
        m?.contributes.commands.map((c) => (
          <TextAction key={c.id} className="self-start text-left" disabled={!!running} onClick={() => void run(e.id, c.id)}>
            {running === `${e.id}:${c.id}` ? "Running…" : `Run ${c.title}`}
          </TextAction>
        ))}
      {r && (
        <div className="flex flex-col pt-1" data-testid="extension-result">
          {r.error ? (
            <span className="text-[13px] text-amber">{r.error}</span>
          ) : (
            r.value?.rows?.map((row) => (
              <span key={row.label} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 last:border-b-0">
                <span className="text-steel">{row.label}</span>
                <span className="telemetry text-[15px] text-bone">{row.value}</span>
              </span>
            ))
          )}
          {r.value?.text && <p className="m-0 text-[13px] text-soft">{r.value.text}</p>}
        </div>
      )}
      <span className="flex items-baseline gap-5 pt-1 text-[12px]">
        {(e.state === "needs_approval" || e.state === "changed") && (
          <TextAction onClick={() => void approve(e.id, e.hash)} title={`Pins code ${e.hash.slice(0, 12)}…`}>
            Allow {e.requested_new.length ? e.requested_new.join(", ") : "this version"}
          </TextAction>
        )}
        {e.state === "enabled" && (
          <TextAction muted onClick={() => void setEnabled(e.id, false)}>
            Turn off
          </TextAction>
        )}
        {e.state === "disabled" && (
          <TextAction muted onClick={() => void setEnabled(e.id, true)}>
            Turn on
          </TextAction>
        )}
        <span className="font-mono text-dim" title={e.hash}>
          {e.hash.slice(0, 8)}
        </span>
      </span>
    </div>
  );
}

export function ToolsPanel() {
  const { list, loaded, load } = useExtensions();
  useEffect(() => {
    void load();
  }, [load]);
  const on = list.filter((e) => e.state === "enabled").length;
  return (
    <div className="flex min-h-0 flex-col" data-testid="tools-panel">
      <span className="flex items-baseline justify-between pb-3 text-steel">
        <span>Extensions</span>
        <span className="font-mono text-[12px]">
          {on}/{list.length}
        </span>
      </span>
      <div className="flex flex-col">
        <Proposal />
        {list.map((e) => (
          <Extension key={e.id} e={e} />
        ))}
        {loaded && !list.length && <p className="border-t border-line py-3 text-[13px] text-steel">No extensions installed.</p>}
        <p className="mt-2 border-t border-line pt-3 text-[12px] leading-relaxed text-dim">
          Extensions run sandboxed, without network or file access. They only get what is listed under each one. Code lives in the app's folder, not in the vault.
        </p>
      </div>
    </div>
  );
}
