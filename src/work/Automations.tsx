// Automations: no-code rules for work items, stored in
// `.unboundslate/automations.json` and run by the Rust core
// (core/automation.rs) whenever work changes. Each rule reads as one
// sentence; the composer below builds one. Runs are listed with Undo.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errorMessage, onVaultEvent, workApi, type AutomationAction, type AutomationRule, type AutomationRun, type AutomationTrigger } from "../lib/api";
import { statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { PrimaryButton, TextAction } from "../components/ui";
import { actionText, conditionText, makeAction, triggerText, TRIGGERS } from "./rules";

const ACTIONS: { kind: AutomationAction["kind"]; label: string; placeholder: string }[] = [
  { kind: "set_status", label: "set status", placeholder: "done" },
  { kind: "add_tag", label: "add tag", placeholder: "shipped" },
  { kind: "append_checklist", label: "add checklist item", placeholder: "Write release note" },
  { kind: "set_field", label: "set field", placeholder: "assignee = dana" },
  { kind: "move_to_folder", label: "move to folder", placeholder: "archive/2026" },
  { kind: "create_from_template", label: "create page from template", placeholder: "Decision record" },
];

const STATUSES = ["backlog", "todo", "in_progress", "review", "blocked", "done"];
const field = "selectable h-8 border-b border-rule bg-transparent text-[14px] text-bone outline-none focus:border-signal";

export function Automations() {
  const { clients, notify, setError, refresh } = useSlate();
  const [rules, setRules] = useState<AutomationRule[] | null>(null);
  const [runs, setRuns] = useState<AutomationRun[]>([]);

  const load = useCallback(() => {
    workApi
      .listAutomations()
      .then((f) => setRules(f.rules))
      .catch((e) => {
        setRules([]);
        setError(errorMessage(e));
      });
    workApi
      .automationRuns(20)
      .then(setRuns)
      .catch(() => {});
  }, [setError]);
  useEffect(() => {
    load();
    const off = onVaultEvent((ev) => ev.kind === "agent_activity" && load());
    return () => {
      void off.then((f) => f());
    };
  }, [load]);

  const save = async (rule: AutomationRule, message: string) => {
    try {
      await workApi.saveAutomation(rule);
      notify(message);
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (!rules) return null;
  return (
    <div className="flex flex-col gap-8">
      <p className="m-0 max-w-[64ch] text-steel">
        Rules run when work changes, in the app, from agents, the GitHub sync or another editor. Every run is logged under Agents as “Automation: rule” and can be undone.
      </p>

      <section aria-label="Rules" className="flex flex-col">
        <div className="grid grid-cols-[64px_minmax(0,1fr)_88px] pb-2.5 text-[12px] text-steel">
          <span>State</span>
          <span>Rule</span>
          <span />
        </div>
        {rules.length === 0 && <p className="border-t border-line py-4 text-steel">No rules yet. Build the first one below.</p>}
        {rules.map((r) => (
          <div key={r.id} className={`group grid grid-cols-[64px_minmax(0,1fr)_88px] items-baseline border-t border-line py-3 ${r.enabled ? "" : "text-steel"}`}>
            <button
              role="switch"
              aria-checked={r.enabled}
              aria-label={`${r.enabled ? "Turn off" : "Turn on"} ${r.name}`}
              onClick={() => void save({ ...r, enabled: !r.enabled }, `${r.enabled ? "Paused" : "Turned on"} “${r.name}”`)}
              className={`self-baseline text-left font-mono text-[12px] ${r.enabled ? "text-verified" : "text-dim"} hover:text-bone`}
            >
              {r.enabled ? "On" : "Off"}
            </button>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span>
                <span className="text-steel">When </span>
                {triggerText(r.trigger)}
                {conditionText(r.conditions) && <span className="text-steel"> {conditionText(r.conditions)}</span>}
                <span className="text-steel">, then </span>
                {r.actions.map(actionText).join(", ")}
              </span>
              <span className="text-[12px] text-steel">{r.name}</span>
            </span>
            <TextAction
              muted
              className="justify-self-end text-[13px] opacity-0 group-hover:opacity-100 focus:opacity-100"
              onClick={async () => {
                try {
                  await workApi.deleteAutomation(r.id);
                  notify(`Deleted “${r.name}”`);
                  load();
                } catch (e) {
                  setError(errorMessage(e));
                }
              }}
            >
              Delete
            </TextAction>
          </div>
        ))}
        <Composer clients={clients.map((c) => c.name)} onAdd={(rule) => save(rule, `Added “${rule.name}”`)} />
      </section>

      <section aria-label="Recent runs" className="flex flex-col">
        <span className="pb-2.5 text-steel">Recent runs</span>
        {runs.length === 0 && <p className="border-t border-line py-4 text-steel">Nothing has run yet.</p>}
        {runs.map((r, i) => (
          <div key={`${r.at}-${r.rule_id}-${r.node_id}-${i}`} className="grid grid-cols-[112px_minmax(0,1fr)_64px] items-baseline gap-x-4 border-t border-line py-2.5">
            <span className="font-mono text-[12px] text-steel">{r.at.slice(5, 16).replace("T", " ")}</span>
            <span className="min-w-0 truncate" title={r.summary}>
              <span className={r.error ? "text-amber" : ""}>{r.summary}</span>
              <span className="text-steel"> · {r.trigger}</span>
            </span>
            {r.action_id ? (
              <TextAction
                muted
                className="justify-self-end text-[13px]"
                onClick={async () => {
                  try {
                    await api.undoAgentAction(r.action_id!);
                    notify(`Undone: ${r.summary}`);
                    await refresh();
                    load();
                  } catch (e) {
                    setError(errorMessage(e));
                  }
                }}
              >
                Undo
              </TextAction>
            ) : (
              <span />
            )}
          </div>
        ))}
        <div className="border-t border-line" />
      </section>
    </div>
  );
}

function Composer({ clients, onAdd }: { clients: string[]; onAdd: (rule: AutomationRule) => Promise<void> }) {
  const [trigger, setTrigger] = useState<AutomationTrigger["kind"]>("pr_merged");
  const [to, setTo] = useState("done");
  const [client, setClient] = useState("");
  const [tag, setTag] = useState("");
  const [kind, setKind] = useState<AutomationAction["kind"]>("set_status");
  const [value, setValue] = useState("done");
  const [actions, setActions] = useState<AutomationAction[]>([]);
  const [name, setName] = useState("");

  const t: AutomationTrigger = trigger === "status_changed" ? { kind: trigger, to: to || null } : ({ kind: trigger } as AutomationTrigger);
  const pending = makeAction(kind, value);
  const all = useMemo(() => [...actions, ...(pending ? [pending] : [])], [actions, pending]);
  const conditions = { client: client || null, tag: tag.trim().replace(/^#/, "") || null };
  const sentence = `When ${triggerText(t)}${conditionText(conditions) ? ` ${conditionText(conditions)}` : ""}, then ${all.length ? all.map(actionText).join(", ") : "…"}`;
  const auto = all.length ? `${triggerText(t).replace(/^./, (c) => c.toUpperCase())} → ${actionText(all[0])}` : "";

  return (
    <div className="flex flex-col gap-4 border-t border-line pt-5 pb-2">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
        <span className="pb-1.5 text-steel">When</span>
        <select value={trigger} onChange={(e) => setTrigger(e.target.value as AutomationTrigger["kind"])} aria-label="Trigger" className={field}>
          {TRIGGERS.map((x) => (
            <option key={x.kind} value={x.kind}>
              {x.label}
            </option>
          ))}
        </select>
        {trigger === "status_changed" && (
          <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="New status" className={field}>
            <option value="">any status</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        )}
        <span className="pb-1.5 text-steel">for</span>
        <select value={client} onChange={(e) => setClient(e.target.value)} aria-label="Client" className={field}>
          <option value="">any client</option>
          {clients.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="any tag" aria-label="Tag" className={`${field} w-24 placeholder:text-dim`} />
      </div>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
        <span className="pb-1.5 text-steel">then</span>
        {actions.map((a, i) => (
          <button key={i} onClick={() => setActions(actions.filter((_, j) => j !== i))} title="Remove this action" className="pb-1.5 hover:text-steel">
            {actionText(a)},
          </button>
        ))}
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as AutomationAction["kind"]);
            setValue("");
          }}
          aria-label="Action"
          className={field}
        >
          {ACTIONS.map((x) => (
            <option key={x.kind} value={x.kind}>
              {x.label}
            </option>
          ))}
        </select>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={ACTIONS.find((x) => x.kind === kind)?.placeholder}
          aria-label="Action value"
          className={`${field} w-44 placeholder:text-dim`}
        />
        <TextAction
          muted
          disabled={!pending}
          className="pb-1.5"
          onClick={() => {
            if (!pending) return;
            setActions([...actions, pending]);
            setValue("");
          }}
        >
          And another
        </TextAction>
      </div>
      <div className="flex items-end gap-6">
        <span className="min-w-0 flex-1 text-steel">{sentence}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={auto || "Rule name"} aria-label="Rule name" className={`${field} w-56 placeholder:text-dim`} />
        <PrimaryButton
          disabled={!all.length}
          onClick={async () => {
            await onAdd({ id: "", name: name.trim() || auto, enabled: true, trigger: t, conditions, actions: all });
            setActions([]);
            setName("");
          }}
        >
          Add rule
        </PrimaryButton>
      </div>
    </div>
  );
}
