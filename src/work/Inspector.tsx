// Inspector for the selected work item: plan (editable start, due date and
// estimate, all with Undo), schedule from the critical path, priority
// breakdown and connected items.
import { useEffect, useState } from "react";
import { api, assetUrl, type NodeContext, type WorkItem } from "../lib/api";
import { cleanTitle, issueNumber, linkLabel, shortDate, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { SecondaryButton, TextAction } from "../components/ui";
import { Checklist, GithubSection, PointsField, RepeatField } from "./InspectorWork";

export function Inspector({ item, all }: { item: WorkItem | null; all: WorkItem[] }) {
  const { openDoc, updateTask, blocks, selectTask } = useSlate();
  const vault = useSlate((s) => s.info?.vault_path ?? "");
  const [ctx, setCtx] = useState<NodeContext | null>(null);
  useEffect(() => {
    let live = true;
    setCtx(null);
    if (item) api.getNode(item.task.id).then((d) => live && setCtx(d.context)).catch(() => {});
    return () => {
      live = false;
    };
  }, [item?.task.id, item?.task.status]);

  if (!item) return <aside tabIndex={-1} aria-label="Selected task" className="border-l border-line" />;
  // --- conventions/ux --- a `- [ ]` line in a note
  if (item.checkbox) return <CheckboxInspector item={item} />;
  const n = item.task;
  const s = item.schedule;
  const title = cleanTitle(n.title);
  const block = blocks.find((b) => b.task?.id === n.id);
  const byId = new Map(all.map((i) => [i.task.id, i]));
  const name = (id: string) => cleanTitle(byId.get(id)?.task.title ?? id);
  const children = all.filter((i) => i.parent === n.id);
  const b = item.breakdown;
  const connected: { title: string; ref: string; rel: string }[] = [
    ...(item.parent ? [{ title: name(item.parent), ref: item.parent, rel: "parent" }] : []),
    ...item.blocked_by.map((id) => ({ title: name(id), ref: id, rel: "blocked by" })),
    ...item.blocks.map((id) => ({ title: name(id), ref: id, rel: "unblocks" })),
    ...children.map((c) => ({ title: cleanTitle(c.task.title), ref: c.task.id, rel: c.done ? "done" : "child" })),
    ...(ctx?.outgoing ?? [])
      .filter((l) => !l.kind.startsWith("relation:") && l.target_id)
      .map((l) => ({ title: l.target_title ?? l.target, ref: l.target_id!, rel: linkLabel(l.kind) || "links to" })),
    ...(ctx?.backlinks ?? []).filter((l) => !byId.has(l.source_id)).map((l) => ({ title: l.source_title, ref: l.source_id, rel: "mentioned in" })),
  ].filter((c, i, arr) => arr.findIndex((o) => o.ref === c.ref) === i);

  const setDate = (key: "start_date" | "due_date", v: string) => {
    const prev = key === "start_date" ? item.start_date ?? "" : n.due_date ?? "";
    if (v === prev.slice(0, 10)) return;
    void updateTask(n, { [key]: v }, `${key === "start_date" ? "Start" : "Due date"} of “${title}” ${v ? `set to ${shortDate(v)}` : "cleared"}`, { [key]: prev });
  };
  const setEstimate = (hours: string) => {
    const h = parseFloat(hours.replace(",", "."));
    if (!Number.isFinite(h) || h < 0) return;
    const minutes = Math.round(h * 60);
    if (minutes === (n.duration_minutes ?? 0)) return;
    void updateTask(n, { duration_minutes: minutes }, `Estimate of “${title}” set to ${+h.toFixed(2)} h`, { duration_minutes: n.duration_minutes ?? 0 });
  };

  return (
    <aside tabIndex={-1} aria-label="Selected task" className="flex min-h-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-12 pl-8">
      <div className="flex flex-col gap-2.5">
        {item.cover && <img src={assetUrl(vault, item.cover)} alt="" className="mb-1 h-20 w-full object-cover"/>}
        <span className="font-mono text-[12px] text-steel">
          {item.milestone ? "MILESTONE" : n.node_type.toUpperCase()} {issueNumber(n) ?? ""}
        </span>
        <span className="text-[24px] leading-tight font-light tracking-[-0.02em]">{title}</span>
      </div>

      <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        <dt className="text-steel">State</dt>
        <dd className={`m-0 ${item.blocked_by.length && !item.done ? "text-amber" : ""}`}>
          {item.done ? "Done" : item.blocked_by.length ? `Blocked by ${item.blocked_by.map(name).join(", ")}` : statusLabel(n.status ?? "todo")}
        </dd>
        <dt className="text-steel">Start</dt>
        <dd className="m-0">
          <DateField key={`s-${n.id}-${item.start_date}`} value={item.start_date ?? ""} onCommit={(v) => setDate("start_date", v)} label="Start" />
        </dd>
        <dt className="text-steel">Due</dt>
        <dd className="m-0">
          <DateField key={`d-${n.id}-${n.due_date}`} value={n.due_date?.slice(0, 10) ?? ""} onCommit={(v) => setDate("due_date", v)} label="Due date" />
        </dd>
        <dt className="text-steel">Estimate</dt>
        <dd className="m-0 flex items-baseline gap-1.5">
          <input
            key={`e-${n.id}-${n.duration_minutes}`}
            defaultValue={n.duration_minutes ? +(n.duration_minutes / 60).toFixed(2) : ""}
            onBlur={(e) => setEstimate(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-label="Estimate in hours"
            inputMode="decimal"
            className="focus-line selectable w-14 border-b border-rule bg-transparent font-mono text-[13px] text-bone outline-none focus:border-signal"
          />
          <span className="text-steel">h</span>
        </dd>
        <dt className="text-steel">Points</dt>
        <dd className="m-0">
          <PointsField item={item} />
        </dd>
        <dt className="self-start pt-0.5 text-steel">Repeat</dt>
        <dd className="m-0">
          <RepeatField item={item} />
        </dd>
        <dt className="text-steel">Scheduled</dt>
        <dd className="m-0">{block ? `Today ${block.start.slice(11)} – ${block.end.slice(11)}` : <span className="text-steel">Not blocked in the calendar</span>}</dd>
        {n.github_issue_url && (
          <>
            <dt className="text-steel">GitHub</dt>
            <dd className="selectable m-0 truncate" title={n.github_issue_url}>
              {n.github_issue_url.replace("https://github.com/", "")}
            </dd>
          </>
        )}
        <dt className="text-steel">Assignee</dt>
        <dd className="m-0">{item.assignee || "Unassigned"}</dd>
      </dl>

      {s && (
        <div className="flex flex-col gap-1 border-y border-line py-3">
          <span className={s.late ? "text-amber" : s.critical ? "text-bone" : "text-steel"}>
            {s.late ? "Late: cannot finish by its due date" : s.critical ? "On the critical path" : `${s.slack} ${s.slack === 1 ? "day" : "days"} of slack`}
          </span>
          <span className="font-mono text-[12px] text-steel">
            Planned {shortDate(s.start)} – {shortDate(s.end)} · {s.days} {s.days === 1 ? "day" : "days"}
            {s.cycle ? " · dependency cycle" : ""}
          </span>
        </div>
      )}

      <Checklist item={item} />

      {!item.done && (
        <div className="flex flex-col gap-2">
          <span className="flex justify-between text-steel">
            Priority <span className="font-mono text-[12px] text-bone">{item.effective_score.toFixed(1)}</span>
          </span>
          <div className="grid grid-cols-4 border-y border-line">
            {[
              ["manual", b.manual, 0.35],
              ["client", b.client_tier, 0.25],
              ["deadline", b.deadline, 0.3],
              ["leverage", b.leverage, 0.1],
            ].map(([label, v, w], i) => (
              <div key={label as string} className={`flex flex-col gap-0.5 py-2.5 ${i ? "border-l border-line pl-3" : ""}`} title={`${v} × ${w}`}>
                <span className="telemetry text-[20px]">{Math.round(v as number)}</span>
                <span className="text-[12px] text-steel">{label}</span>
              </div>
            ))}
          </div>
          {b.blocked_penalty > 0 && <span className="text-[13px] text-amber">−{b.blocked_penalty} while blocked</span>}
        </div>
      )}

      {connected.length > 0 && (
        <div className="flex flex-col">
          <span className="pb-2 text-steel">Connected</span>
          {connected.slice(0, 10).map((c, i, arr) => (
            <button
              key={c.ref}
              onClick={() => (byId.has(c.ref) ? selectTask(c.ref) : void openDoc(c.ref))}
              className={`flex justify-between gap-4 border-t border-line py-2.5 text-left hover:text-signal ${i === arr.length - 1 ? "border-b" : ""}`}
            >
              <span className="truncate">{c.title}</span>
              <span className="shrink-0 text-steel">{c.rel}</span>
            </button>
          ))}
        </div>
      )}

      <GithubSection item={item} />

      <div className="flex-1" />
      <div className="flex items-center gap-6">
        <SecondaryButton className="flex-1" onClick={() => void openDoc(n.id)}>
          Open document
        </SecondaryButton>
        {!item.done && (
          <TextAction muted onClick={() => void updateTask(n, { status: "done" }, `Marked “${title}” done`)}>
            Mark done
          </TextAction>
        )}
      </div>
    </aside>
  );
}

function DateField({ value, onCommit, label }: { value: string; onCommit: (v: string) => void; label: string }) {
  return (
    <span className="flex items-center gap-3">
      <input
        type="date"
        defaultValue={value}
        aria-label={label}
        onBlur={(e) => onCommit(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="focus-line selectable border-b border-rule bg-transparent font-mono text-[13px] text-bone outline-none [color-scheme:dark] focus:border-signal"
      />
      {value && (
        <button aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onCommit("")} className="text-[12px] text-dim hover:text-bone">
          Clear
        </button>
      )}
    </span>
  );
}

// --- conventions/ux ---
/** A checkbox task: where it is written, its inline due date, tick and untick. */
function CheckboxInspector({ item }: { item: WorkItem }) {
  const { openDoc, updateTask } = useSlate();
  const n = item.task;
  const c = item.checkbox!;
  const title = cleanTitle(n.title);
  return (
    <aside tabIndex={-1} aria-label="Selected task" className="flex min-h-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-10 pl-8">
      <div className="flex flex-col gap-2.5">
        <span className="font-mono text-[12px] text-steel">CHECKBOX</span>
        <span className="text-[24px] leading-tight font-light tracking-[-0.02em]">{title}</span>
      </div>
      <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2.5">
        <dt className="text-steel">State</dt>
        <dd className="m-0">{item.done ? "Done" : "Open"}</dd>
        <dt className="text-steel">Due</dt>
        <dd className={`m-0 ${(item.days_until_due ?? 0) < 0 && !item.done ? "text-amber" : ""}`}>{n.due_date ? shortDate(n.due_date) : "None written in the line"}</dd>
        <dt className="text-steel">Client</dt>
        <dd className="m-0">{n.client ?? "None"}</dd>
        <dt className="text-steel">In</dt>
        <dd className="m-0 min-w-0">
          <TextAction className="max-w-full truncate text-left" title={c.note_path} onClick={() => void openDoc(c.note_id, { checkboxSource: c })}>
            {cleanTitle(c.note_title)}
          </TextAction>
        </dd>
        <dt className="text-steel">Line</dt>
        <dd className="m-0 font-mono text-[12px] text-steel">{c.line}</dd>
      </dl>
      <p className="m-0 border-y border-line py-3 font-mono text-[12px] leading-relaxed break-words text-soft">
        - [{item.done ? "x" : " "}] {c.text}
      </p>
      <div className="flex items-center gap-6">
        <SecondaryButton onClick={() => void updateTask(n, { status: item.done ? "todo" : "done" }, item.done ? `Unticked “${title}”` : `Ticked “${title}”`)}>
          {item.done ? "Untick" : "Tick"}
        </SecondaryButton>
        <TextAction onClick={() => void openDoc(c.note_id, { checkboxSource: c })}>Open note</TextAction>
      </div>
      <p className="m-0 leading-relaxed text-steel">
        Ticking changes only the box in the note. Dates and text are edited in the note itself: 📅 2026-12-01 or (due: 2026-12-01) after the text sets a due date.
      </p>
    </aside>
  );
}
