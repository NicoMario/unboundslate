// Work: object tree (client → project), five views of the same work items
// (Outline, Board, Gantt, Table, Matrix) and an inspector. The items come
// from `work_items` (core/work.rs): hierarchy, dependencies, priority and a
// critical-path schedule.
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useSlate } from "../lib/store";
import { Empty, Tabs, Telemetry } from "../components/ui";
import { Outline } from "../work/Outline";
import { Board } from "../work/Board";
import { Table } from "../work/Table";
import { Inspector } from "../work/Inspector";
import { NO_CLIENT } from "../work/model";

const Gantt = lazy(() => import("../work/Gantt").then((m) => ({ default: m.Gantt })));
const Matrix = lazy(() => import("../work/Matrix").then((m) => ({ default: m.Matrix })));
const Automations = lazy(() => import("../work/Automations").then((m) => ({ default: m.Automations })));

type View = "outline" | "board" | "gantt" | "table" | "matrix" | "automations";
const VIEWS: { id: View; label: string }[] = [
  { id: "outline", label: "Outline" },
  { id: "board", label: "Board" },
  { id: "gantt", label: "Gantt" },
  { id: "table", label: "Table" },
  { id: "matrix", label: "Matrix" },
  { id: "automations", label: "Automations" },
];

export function Work() {
  const { work, scope, setScope, taskId, selectTask } = useSlate();
  const [project, setProject] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => {
    const v = localStorage.getItem("us-work-view");
    return VIEWS.some((x) => x.id === v) ? (v as View) : v === "timeline" ? "gantt" : "outline";
  });
  const [showDone, setShowDone] = useState(() => localStorage.getItem("us-show-done") === "1");

  const items = useMemo(() => (project ? work.filter((t) => (t.task.project ?? "") === project) : work), [work, project]);
  const open = items.filter((i) => !i.done);
  useEffect(() => setProject(null), [scope]);
  useEffect(() => {
    if (!open.length) return;
    if (!taskId || !items.some((t) => t.task.id === taskId)) selectTask(open[0].task.id);
  }, [items, open, taskId, selectTask]);

  const selected = items.find((t) => t.task.id === taskId) ?? null;
  const blocked = open.filter((t) => t.blocked_by.length).length;
  const late = open.filter((t) => t.schedule?.late).length;
  const done = items.length - open.length;
  const nextDue = open.map((t) => t.days_until_due).filter((d): d is number => d !== null && d >= 0).sort((a, b) => a - b)[0];
  const overdue = open.filter((t) => (t.days_until_due ?? 0) < 0).length;

  const crumbs = [scope ?? "All clients", project].filter(Boolean).join(" / ");
  const heading = project ?? scope ?? "All work";

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[232px_minmax(0,1fr)_360px]">
      <ObjectTree
        project={project}
        onProject={(c, p) => {
          if (c !== scope) setScope(c === NO_CLIENT ? null : c);
          setProject(p);
        }}
      />

      <main className="flex min-w-0 flex-col gap-7 overflow-y-auto px-10 py-8">
        <div className="flex items-end justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-steel">{crumbs}</span>
            <h1 className="m-0 truncate text-[40px] font-light tracking-[-0.035em]">{heading}</h1>
          </div>
          <div className="flex shrink-0 gap-9">
            <Telemetry size="md" value={open.length} label="open" />
            <Telemetry size="md" value={blocked} label="blocked" tone={blocked ? "amber" : undefined} />
            {late ? (
              <Telemetry size="md" value={late} label="late on plan" tone="amber" />
            ) : overdue ? (
              <Telemetry size="md" value={overdue} label="overdue" tone="amber" />
            ) : (
              <Telemetry size="md" value={nextDue ?? "–"} unit={nextDue !== undefined ? "d" : undefined} label="to next deadline" />
            )}
          </div>
        </div>

        <div className="flex items-end gap-8">
          <div className="flex-1">
            <Tabs
              label="View"
              value={view}
              onChange={(v) => {
                localStorage.setItem("us-work-view", v);
                setView(v);
              }}
              options={VIEWS}
            />
          </div>
          {view !== "matrix" && view !== "automations" && done > 0 && (
            <button
              aria-pressed={showDone}
              onClick={() => {
                localStorage.setItem("us-show-done", showDone ? "0" : "1");
                setShowDone(!showDone);
              }}
              className={`pb-2.5 ${showDone ? "text-bone" : "text-steel hover:text-bone"}`}
            >
              {showDone ? "Hide" : "Show"} {done} done
            </button>
          )}
        </div>

        {view === "automations" ? (
          <Suspense fallback={null}>
            <Automations />
          </Suspense>
        ) : !items.length ? (
          <Empty>No work here yet. Capture a task in the line below or with ⌥Space.</Empty>
        ) : (
          <Suspense fallback={null}>
            {view === "outline" && <Outline items={items} showDone={showDone} />}
            {view === "board" && <Board items={items} all={work} showDone={showDone} />}
            {view === "gantt" && <Gantt items={items} showDone={showDone} />}
            {view === "table" && <Table items={items} showDone={showDone} />}
            {view === "matrix" && <Matrix items={items} />}
          </Suspense>
        )}
      </main>

      <Inspector item={selected} all={work} />
    </div>
  );
}

function ObjectTree({ project, onProject }: { project: string | null; onProject: (client: string, project: string | null) => void }) {
  const { work, clients, scope } = useSlate();
  // Group by client, then project, from the open work items in scope.
  const groups = useMemo(() => {
    const names = scope ? [scope] : [...clients.map((c) => c.name), ...work.map((w) => w.task.client ?? NO_CLIENT)];
    return [...new Set(names)]
      .map((client) => {
        const mine = work.filter((w) => !w.done && (w.task.client ?? NO_CLIENT).toLowerCase() === client.toLowerCase());
        const projects = new Map<string, number>();
        mine.forEach((w) => projects.set(w.task.project ?? "", (projects.get(w.task.project ?? "") ?? 0) + 1));
        return { client, open: mine.length, projects: [...projects.entries()].sort((a, b) => b[1] - a[1]) };
      })
      .filter((g) => g.open || g.client !== NO_CLIENT)
      .sort((a, b) => Number(a.client === NO_CLIENT) - Number(b.client === NO_CLIENT));
  }, [work, clients, scope]);

  return (
    <nav aria-label="Objects" className="flex flex-col gap-0.5 overflow-y-auto border-r border-line py-8 pr-6 pl-12 text-steel">
      {groups.map((g, i) => (
        <div key={g.client} className={`flex flex-col ${i ? "pt-4" : ""}`}>
          <button
            onClick={() => onProject(g.client, null)}
            className={`flex justify-between py-1 text-left hover:text-bone ${g.client === scope && !project ? "text-bone" : ""}`}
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
