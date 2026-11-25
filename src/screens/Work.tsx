// Work: object tree (client → project), the task list as Table, Board or
// Timeline, and an inspector for the selected task.
import { useEffect, useMemo, useState } from "react";
import { api, type NodeContext, type PrioritizedTask } from "../lib/api";
import { addDays, cleanTitle, daysBetween, isoDate, parseLocal, issueNumber, linkLabel, shortDate, startOfDay, statusLabel } from "../lib/format";
import { rankedTasks, useSlate } from "../lib/store";
import { Empty, ScoreBar, SecondaryButton, Tabs, Telemetry, TextAction } from "../components/ui";

type View = "table" | "board" | "timeline";
const NO_CLIENT = "(no client)";

export function Work() {
  const { priorities, scope, setScope, taskId, selectTask } = useSlate();
  const [project, setProject] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => (localStorage.getItem("us-work-view") as View | null) ?? "table");

  const all = useMemo(() => rankedTasks(priorities), [priorities]);
  const tasks = useMemo(() => (project ? all.filter((t) => (t.task.project ?? "") === project) : all), [all, project]);
  useEffect(() => setProject(null), [scope]);
  useEffect(() => {
    if (!tasks.length) return;
    if (!taskId || !tasks.some((t) => t.task.id === taskId)) selectTask(tasks[0].task.id);
  }, [tasks, taskId, selectTask]);

  const selected = tasks.find((t) => t.task.id === taskId) ?? null;
  const blocked = tasks.filter((t) => t.blocked_by.length).length;
  const nextDue = tasks.map((t) => t.days_until_due).filter((d): d is number => d !== null && d >= 0).sort((a, b) => a - b)[0];
  const overdue = tasks.filter((t) => (t.days_until_due ?? 0) < 0).length;

  const crumbs = [scope ?? "All clients", project].filter(Boolean).join(" / ");
  const heading = project ?? scope ?? "All work";

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[232px_minmax(0,1fr)_360px]">
      <ObjectTree project={project} onProject={(c, p) => {
        if (c !== scope) setScope(c === NO_CLIENT ? null : c);
        setProject(p);
      }} />

      <main className="flex min-w-0 flex-col gap-7 overflow-y-auto px-10 py-8">
        <div className="flex items-end justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-steel">{crumbs}</span>
            <h1 className="m-0 truncate text-[40px] font-light tracking-[-0.035em]">{heading}</h1>
          </div>
          <div className="flex shrink-0 gap-9">
            <Telemetry size="md" value={tasks.length} label="open" />
            <Telemetry size="md" value={blocked} label="blocked" tone={blocked ? "amber" : undefined} />
            {overdue ? (
              <Telemetry size="md" value={overdue} label="overdue" tone="amber" />
            ) : (
              <Telemetry size="md" value={nextDue ?? "–"} unit={nextDue !== undefined ? "d" : undefined} label="to next deadline" />
            )}
          </div>
        </div>

        <Tabs
          label="View"
          value={view}
          onChange={(v) => {
            localStorage.setItem("us-work-view", v);
            setView(v);
          }}
          options={[
            { id: "table", label: "Table" },
            { id: "board", label: "Board" },
            { id: "timeline", label: "Timeline" },
          ]}
        />

        {!tasks.length ? (
          <Empty>No open tasks here. Capture one in the line below.</Empty>
        ) : view === "table" ? (
          <TaskTable tasks={tasks} />
        ) : view === "board" ? (
          <Board tasks={tasks} />
        ) : (
          <Timeline tasks={tasks} />
        )}
      </main>

      <Inspector task={selected} all={all} />
    </div>
  );
}

function ObjectTree({ project, onProject }: { project: string | null; onProject: (client: string, project: string | null) => void }) {
  const { priorities, clients, scope } = useSlate();
  // Group by client, then project, from the open tasks in scope.
  const groups = useMemo(() => {
    const names = scope ? [scope] : [...clients.map((c) => c.name), ...priorities.map((p) => p.client)];
    const uniq = [...new Set(names)];
    return uniq
      .map((client) => {
        const g = priorities.find((p) => p.client.toLowerCase() === client.toLowerCase());
        const projects = new Map<string, number>();
        g?.tasks.forEach((t) => {
          const p = t.task.project ?? "";
          projects.set(p, (projects.get(p) ?? 0) + 1);
        });
        return { client, open: g?.open_tasks ?? 0, projects: [...projects.entries()].sort((a, b) => b[1] - a[1]) };
      })
      .sort((a, b) => Number(a.client === NO_CLIENT) - Number(b.client === NO_CLIENT));
  }, [priorities, clients, scope]);

  return (
    <nav aria-label="Objects" className="flex flex-col gap-0.5 overflow-y-auto border-r border-line py-8 pr-6 pl-12 text-steel">
      {groups.map((g, i) => (
        <div key={g.client} className={`flex flex-col ${i ? "pt-4" : ""}`}>
          <button
            onClick={() => onProject(g.client, null)}
            className={`flex justify-between py-1 text-left hover:text-bone ${scope === g.client && !project ? "text-bone" : g.client === scope ? "text-bone" : ""}`}
          >
            {g.client === NO_CLIENT ? "Internal" : g.client}
            <span className="font-mono text-[12px] text-steel">{g.open || ""}</span>
          </button>
          {g.projects
            .filter(([p]) => p)
            .map(([p, n]) => (
              <button
                key={p}
                onClick={() => onProject(g.client, p)}
                aria-current={project === p ? "true" : undefined}
                className={`flex justify-between py-1 pl-3.5 text-left hover:text-bone ${project === p ? "text-bone" : ""}`}
              >
                <span className="truncate">{p}</span>
                <span className="font-mono text-[12px] text-steel">{n}</span>
              </button>
            ))}
        </div>
      ))}
    </nav>
  );
}

function StateCell({ t }: { t: PrioritizedTask }) {
  if (t.blocked_by.length) return <span className="text-amber">Blocked by {t.blocked_by.map(cleanTitle).join(", ")}</span>;
  const s = t.task.status ?? "todo";
  return <span className={s === "in_progress" || s === "review" ? "text-bone" : "text-steel"}>{statusLabel(s)}</span>;
}

function TaskTable({ tasks }: { tasks: PrioritizedTask[] }) {
  const { taskId, selectTask } = useSlate();
  const lead = tasks[0]?.task.id;
  return (
    <table className="w-full border-collapse text-[14px]">
      <thead>
        <tr className="text-left text-[12px] text-steel">
          <th className="w-16 pb-2.5 pl-3 font-normal">ID</th>
          <th className="pb-2.5 font-normal">Task</th>
          <th className="w-[200px] pb-2.5 font-normal">State</th>
          <th className="w-20 pb-2.5 font-normal">Due</th>
          <th className="w-[130px] pb-2.5 font-normal">Priority</th>
        </tr>
      </thead>
      <tbody>
        {tasks.map((t, i) => {
          const sel = t.task.id === taskId;
          return (
            <tr
              key={t.task.id}
              tabIndex={0}
              aria-selected={sel}
              onClick={() => selectTask(t.task.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const next = tasks[i + (e.key === "ArrowDown" ? 1 : -1)];
                  if (next) {
                    selectTask(next.task.id);
                    (e.currentTarget[e.key === "ArrowDown" ? "nextElementSibling" : "previousElementSibling"] as HTMLElement | null)?.focus();
                  }
                }
              }}
              className={`outline-none ${sel ? "bg-carbon shadow-[inset_2px_0_0_#F2F3F5]" : "hover:bg-carbon/60"} focus-visible:shadow-[inset_2px_0_0_#38BDF8]`}
            >
              <td className="border-t border-line py-3.5 pl-3 font-mono text-[12px] whitespace-nowrap text-steel">{issueNumber(t.task) ?? "–"}</td>
              <td className="border-t border-line py-3.5 pr-4">{cleanTitle(t.task.title)}</td>
              <td className="truncate border-t border-line py-3.5 pr-4">
                <StateCell t={t} />
              </td>
              <td className={`border-t border-line py-3.5 font-mono text-[12px] ${(t.days_until_due ?? 0) < 0 ? "text-amber" : ""}`}>
                {shortDate(t.task.due_date) || <span className="text-steel">–</span>}
              </td>
              <td className="border-t border-line py-3.5">
                <ScoreBar score={t.effective_score} lead={t.task.id === lead} />
              </td>
            </tr>
          );
        })}
        <tr>
          <td colSpan={5} className="border-t border-line" />
        </tr>
      </tbody>
    </table>
  );
}

const COLUMNS = ["backlog", "todo", "in_progress", "review", "blocked"];

function Board({ tasks }: { tasks: PrioritizedTask[] }) {
  const { taskId, selectTask, updateTask } = useSlate();
  const [over, setOver] = useState<string | null>(null);
  const statuses = [...COLUMNS, ...new Set(tasks.map((t) => t.task.status ?? "todo").filter((s) => !COLUMNS.includes(s)))];
  const cols = statuses.filter((s) => s !== "blocked" || tasks.some((t) => t.task.status === "blocked"));
  const norm = (s: string | null) => (s === "in_review" ? "review" : (s ?? "todo"));
  return (
    <div className="grid min-h-[360px] border-t border-line" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
      {cols.map((col, ci) => {
        const items = tasks.filter((t) => norm(t.task.status) === col);
        return (
          <section
            key={col}
            aria-label={statusLabel(col)}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(col);
            }}
            onDragLeave={() => setOver((o) => (o === col ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = e.dataTransfer.getData("text/plain");
              const t = tasks.find((x) => x.task.id === id);
              if (t && norm(t.task.status) !== col)
                void updateTask(t.task, { status: col }, `Moved “${cleanTitle(t.task.title)}” to ${statusLabel(col)}`);
            }}
            className={`flex flex-col ${ci ? "border-l border-line" : ""} ${over === col ? "bg-carbon" : ""}`}
          >
            <div className="flex justify-between px-4 pt-4 pb-3 text-steel">
              {statusLabel(col)}
              <span className="font-mono text-[12px]">{items.length}</span>
            </div>
            {items.map((t) => (
              <button
                key={t.task.id}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", t.task.id)}
                onClick={() => selectTask(t.task.id)}
                className={`flex flex-col gap-1.5 border-t border-line px-4 py-3 text-left ${
                  t.task.id === taskId ? "bg-carbon shadow-[inset_2px_0_0_#F2F3F5]" : "hover:bg-carbon/60"
                }`}
              >
                <span>{cleanTitle(t.task.title)}</span>
                <span className="flex justify-between font-mono text-[12px] text-steel">
                  <span className={t.blocked_by.length ? "text-amber" : ""}>{t.blocked_by.length ? "blocked" : shortDate(t.task.due_date) || "–"}</span>
                  <span>{t.effective_score.toFixed(1)}</span>
                </span>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/**
 * Timeline: each task is a bar that ends on its due date and is as long as
 * its estimate (8 h = 1 day, at least one day). Signal lines link a blocker
 * to the task it blocks.
 */
function Timeline({ tasks }: { tasks: PrioritizedTask[] }) {
  const { taskId, selectTask } = useSlate();
  const dated = tasks.filter((t) => parseLocal(t.task.due_date));
  const undated = tasks.length - dated.length;
  if (!dated.length) return <Empty>No task here has a due date yet.</Empty>;

  const today = startOfDay(new Date());
  const bars = dated.map((t) => {
    const due = startOfDay(parseLocal(t.task.due_date)!);
    const days = Math.max(1, Math.ceil((t.task.duration_minutes ?? 480) / 480));
    return { t, start: addDays(due, -days + 1), end: addDays(due, 1) };
  });
  const min = new Date(Math.min(today.getTime(), ...bars.map((b) => b.start.getTime())));
  const max = new Date(Math.max(...bars.map((b) => b.end.getTime()), addDays(min, 14).getTime()));
  const span = Math.max(1, daysBetween(min, max));
  const ROW = 32;
  const BAR = 14;
  const x = (d: Date) => (daysBetween(min, d) / span) * 100;
  const rows = [...bars].sort((a, b) => a.end.getTime() - b.end.getTime());
  const rowOf = new Map(rows.map((b, i) => [b.t.task.title, i]));
  const ticks: Date[] = [];
  for (let d = new Date(min); d < max; d = addDays(d, 7)) ticks.push(d);
  const mid = (i: number) => i * ROW + ROW / 2;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-between text-[12px] text-steel">
        <span>
          {shortDate(isoDate(min))} – {shortDate(isoDate(addDays(max, -1)))} · bars end on the due date and span the estimate
        </span>
        {undated > 0 && <span>{undated} without a due date</span>}
      </div>
      <div className="grid grid-cols-[220px_minmax(0,1fr)] border-t border-line">
        <div />
        <div className="relative h-7">
          {ticks.map((d) => (
            <span key={d.getTime()} className="absolute top-1.5 font-mono text-[11px] whitespace-nowrap text-dim" style={{ left: `${x(d)}%` }}>
              {shortDate(isoDate(d))}
            </span>
          ))}
        </div>
        <ol className="m-0 list-none p-0">
          {rows.map((b) => (
            <li key={b.t.task.id} style={{ height: ROW }} className="flex items-center pr-4">
              <button
                onClick={() => selectTask(b.t.task.id)}
                className={`truncate text-left text-[13px] hover:text-bone ${b.t.task.id === taskId ? "text-bone" : "text-steel"}`}
              >
                {cleanTitle(b.t.task.title)}
              </button>
            </li>
          ))}
        </ol>
        <div className="relative" style={{ height: rows.length * ROW }}>
          {ticks.map((d) => (
            <span key={d.getTime()} aria-hidden="true" className="absolute top-0 bottom-0 w-px bg-line" style={{ left: `${x(d)}%` }} />
          ))}
          <span aria-hidden="true" className="absolute top-0 bottom-0 w-px bg-signal/50" style={{ left: `${x(today)}%` }} />
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {rows.flatMap((b, i) =>
              b.t.blocked_by.map((title) => {
                const from = rowOf.get(title);
                if (from === undefined) return null;
                const fx = `${x(rows[from].end)}%`;
                return (
                  <g key={`${title}-${b.t.task.id}`} stroke="#38BDF8" strokeWidth="1">
                    <line x1={fx} x2={fx} y1={mid(from)} y2={mid(i)} />
                    <line x1={fx} x2={`${x(b.start)}%`} y1={mid(i)} y2={mid(i)} />
                  </g>
                );
              }),
            )}
          </svg>
          {rows.map((b, i) => {
            const sel = b.t.task.id === taskId;
            const active = b.t.task.status === "in_progress";
            return (
              <button
                key={b.t.task.id}
                onClick={() => selectTask(b.t.task.id)}
                aria-label={`${b.t.task.title}, due ${shortDate(b.t.task.due_date)}`}
                title={`${b.t.task.title} · due ${shortDate(b.t.task.due_date)}`}
                className={`absolute ${sel || active ? "bg-bone" : b.t.blocked_by.length ? "bg-rule" : "bg-edge"} hover:bg-soft ${sel ? "outline outline-1 outline-offset-2 outline-signal" : ""}`}
                style={{ top: mid(i) - BAR / 2, height: BAR, left: `${x(b.start)}%`, width: `max(6px, ${x(b.end) - x(b.start)}%)` }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Inspector({ task, all }: { task: PrioritizedTask | null; all: PrioritizedTask[] }) {
  const { openDoc, updateTask, blocks } = useSlate();
  const [ctx, setCtx] = useState<NodeContext | null>(null);
  useEffect(() => {
    let live = true;
    setCtx(null);
    if (task) api.getNode(task.task.id).then((d) => live && setCtx(d.context)).catch(() => {});
    return () => {
      live = false;
    };
  }, [task?.task.id, task?.task.status]);

  if (!task) return <aside aria-label="Selected task" className="border-l border-line" />;
  const n = task.task;
  const block = blocks.find((b) => b.task?.id === n.id);
  const waiting = all.filter((o) => o.blocked_by.includes(n.title));
  const b = task.breakdown;
  const connected: { title: string; ref: string; rel: string }[] = [
    ...task.blocked_by.map((t) => ({ title: t, ref: t, rel: "blocked by" })),
    ...waiting.map((w) => ({ title: w.task.title, ref: w.task.id, rel: "unblocks" })),
    ...(ctx?.outgoing ?? [])
      .filter((l) => !l.kind.startsWith("relation:block") && l.target_id)
      .map((l) => ({ title: l.target_title ?? l.target, ref: l.target_id!, rel: linkLabel(l.kind) || "links to" })),
    ...(ctx?.backlinks ?? []).map((l) => ({ title: l.source_title, ref: l.source_id, rel: "mentioned in" })),
  ].filter((c, i, arr) => arr.findIndex((o) => o.ref === c.ref) === i);

  return (
    <aside aria-label="Selected task" className="flex min-h-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-12 pl-8">
      <div className="flex flex-col gap-2.5">
        <span className="font-mono text-[12px] text-steel">
          {n.node_type.toUpperCase()} {issueNumber(n) ?? ""}
        </span>
        <span className="text-[24px] leading-tight font-light tracking-[-0.02em]">{cleanTitle(n.title)}</span>
      </div>
      <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2.5">
        <dt className="text-steel">State</dt>
        <dd className="m-0">
          <StateCell t={task} />
        </dd>
        <dt className="text-steel">Scheduled</dt>
        <dd className="m-0">{block ? `Today ${block.start.slice(11)} – ${block.end.slice(11)}` : <span className="text-steel">Not scheduled</span>}</dd>
        <dt className="text-steel">Due</dt>
        <dd className="m-0">{n.due_date ? shortDate(n.due_date) : <span className="text-steel">–</span>}</dd>
        <dt className="text-steel">Estimate</dt>
        <dd className="m-0">{n.duration_minutes ? `${+(n.duration_minutes / 60).toFixed(1)} h` : <span className="text-steel">–</span>}</dd>
        {n.github_issue_url && (
          <>
            <dt className="text-steel">GitHub</dt>
            <dd className="selectable m-0 truncate" title={n.github_issue_url}>
              {n.github_issue_url.replace("https://github.com/", "")}
            </dd>
          </>
        )}
        {n.project && (
          <>
            <dt className="text-steel">Project</dt>
            <dd className="m-0">{n.project}</dd>
          </>
        )}
      </dl>

      <div className="flex flex-col gap-2">
        <span className="flex justify-between text-steel">
          Priority <span className="font-mono text-[12px] text-bone">{task.effective_score.toFixed(1)}</span>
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

      {connected.length > 0 && (
        <div className="flex flex-col">
          <span className="pb-2 text-steel">Connected</span>
          {connected.slice(0, 8).map((c, i) => (
            <button
              key={c.ref}
              onClick={() => void openDoc(c.ref)}
              className={`flex justify-between gap-4 border-t border-line py-2.5 text-left hover:text-signal ${i === Math.min(connected.length, 8) - 1 ? "border-b" : ""}`}
            >
              <span className="truncate">{cleanTitle(c.title)}</span>
              <span className="shrink-0 text-steel">{c.rel}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex-1" />
      <div className="flex items-center gap-6">
        <SecondaryButton className="flex-1" onClick={() => void openDoc(n.id)}>
          Open document
        </SecondaryButton>
        <TextAction muted onClick={() => void updateTask(n, { status: "done" }, `Marked “${cleanTitle(n.title)}” done`)}>
          Mark done
        </TextAction>
      </div>
    </aside>
  );
}
