import { VaultReview } from "../components/VaultReview";
// Work: object tree (client → project), five views of the same work items
// (Outline, Board, Gantt, Table, Matrix) and an inspector. The items come
// from `work_items` (core/work.rs): hierarchy, dependencies, priority and a
// critical-path schedule.
import { PendingChanges } from "../components/PendingChanges";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSlate } from "../lib/store";
import { Empty, Tabs, Telemetry, TextAction } from "../components/ui";
import { Outline } from "../work/Outline";
import { Board } from "../work/Board";
import { Table } from "../work/Table";
import { Inspector } from "../work/Inspector";
import { NO_CLIENT } from "../work/model";
import { captureShortcut } from "../lib/platform"; // --- windows --- Ctrl+Alt+Space on Windows

const Gantt = lazy(() => import("../work/Gantt").then((m) => ({ default: m.Gantt })));
const Matrix = lazy(() => import("../work/Matrix").then((m) => ({ default: m.Matrix })));
const Automations = lazy(() => import("../work/Automations").then((m) => ({ default: m.Automations })));

const Planning = lazy(() => import("../work/planning/Planning").then(m => ({ default: m.Planning })));

type View = "planning" | "outline" | "board" | "gantt" | "table" | "matrix" | "automations";
const VIEWS: { id: View; label: string }[] = [
  { id: "outline", label: "Outline" },
  { id: "board", label: "Board" },
  { id: "planning", label: "Planning" },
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
  // --- lead/work-layout --- Board and Gantt get the full width: no object tree,
  // a compact header, and the task details as a column you open with `i`.
  const planning = view === "planning";
  const wide = view === "board" || view === "gantt" || planning;
  const [details, setDetails] = useState(() => localStorage.getItem("us-work-details") === "1");
  const boardReturn = useRef<{ id: string; left: number; top: number } | null>(null);
  const setPanel = (open: boolean, id = taskId) => {
    const board = document.querySelector<HTMLElement>("[data-work-board]");
    if (open && id && board) {
      boardReturn.current = { id, left: board.scrollLeft, top: board.scrollTop };
      selectTask(id);
    }
    setDetails(open);
    localStorage.setItem("us-work-details", open ? "1" : "0");
    requestAnimationFrame(() => {
      if (open) document.querySelector<HTMLElement>("aside[aria-label='Selected task']")?.focus({ preventScroll: true });
      else if (board && boardReturn.current) {
        const { id, left, top } = boardReturn.current;
        board.scrollTo(left, top);
        board.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      }
    });
  };
  const toggleDetails = () => setPanel(!details);
  useEffect(() => {
    if (!wide || planning) return;
    const onKey = (e: KeyboardEvent) => {
      const s = useSlate.getState();
      if (e.key === "Escape" && details && (e.target as HTMLElement)?.closest("aside") && !s.commandOpen) {
        setPanel(false); return;
      }
      if (document.querySelector("dialog[open]")) return;
      if (e.key !== "i" || e.metaKey || e.ctrlKey || e.altKey || s.commandOpen || s.switcherOpen || s.screen !== "work") return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable='true']")) return;
      e.preventDefault();
      toggleDetails();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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
    // --- conventions/ux --- narrower side columns below 1440 px, no object tree below 1280 px
    <div
      className={
        wide
          ? `grid min-h-0 flex-1 ${details && !planning ? "grid-cols-[minmax(0,1fr)_320px] min-[1440px]:grid-cols-[minmax(0,1fr)_360px]" : "grid-cols-[minmax(0,1fr)]"}`
          : "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_300px] min-[1280px]:grid-cols-[208px_minmax(0,1fr)_300px] min-[1440px]:grid-cols-[232px_minmax(0,1fr)_360px]"
      }
    >
      {!wide && <ObjectTree
        project={project}
        onProject={(c, p) => {
          if (c !== scope) setScope(c === NO_CLIENT ? null : c);
          setProject(p);
        }}
      />}

      <main className={`flex min-w-0 flex-col overflow-y-auto px-8 min-[1440px]:px-10 ${wide ? "gap-5 py-6" : "gap-7 py-8"}`}>
        <div className="flex items-end justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-steel">{planning ? scope ?? "All clients" : crumbs}</span>
            <h1 className={`m-0 truncate font-light tracking-[-0.035em] ${wide ? "text-[28px]" : "text-[40px]"}`}>{planning ? "Cycle planning" : heading}</h1>
          </div>
          {!planning && <div className="flex shrink-0 gap-9">
            <Telemetry size="md" value={open.length} label="open" />
            <Telemetry size="md" value={blocked} label="blocked" tone={blocked ? "amber" : undefined} />
            {late ? (
              <Telemetry size="md" value={late} label="late on plan" tone="amber" />
            ) : overdue ? (
              <Telemetry size="md" value={overdue} label="overdue" tone="amber" />
            ) : (
              <Telemetry size="md" value={nextDue ?? "–"} unit={nextDue !== undefined ? "d" : undefined} label="to next deadline" />
            )}
          </div>}
        </div>

          <VaultReview />
        {view !== "board" && <PendingChanges tasksOnly project={project} />}
        <div className="flex items-end gap-8">
          <div className="min-w-0 flex-1 overflow-x-auto">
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
          {wide && !planning && (
            <button aria-pressed={details} onClick={toggleDetails} title="Task details (i)" className={`pb-2.5 ${details ? "text-bone" : "text-steel hover:text-bone"}`}>
              Details
            </button>
          )}
          {!planning && view !== "matrix" && view !== "automations" && done > 0 && (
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

        {planning ? <Suspense fallback={null}><Planning key={scope ?? ""}/></Suspense> : view === "automations" ? (
          <Suspense fallback={null}>
            <Automations />
          </Suspense>
        ) : !items.length && view !== "board" ? (
          <WorkEmpty />
        ) : (
          <Suspense fallback={null}>
            {view === "outline" && <Outline items={items} showDone={showDone} />}
            {view === "board" && <Board project={project} onDetails={(id) => setPanel(true, id)} items={items} all={work} showDone={showDone} />}
            {view === "gantt" && <Gantt items={items} showDone={showDone} />}
            {view === "table" && <Table items={items} showDone={showDone} />}
            {view === "matrix" && <Matrix items={items} />}
          </Suspense>
        )}
      </main>

      {!planning && (!wide || details) && <Inspector item={selected} all={work} />}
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
    <nav aria-label="Objects" className="hidden flex-col gap-0.5 overflow-y-auto border-r border-line py-8 pr-5 pl-10 text-steel min-[1280px]:flex min-[1440px]:pl-12">
      {groups.map((g, i) => (
        <div key={g.client} className={`flex flex-col ${i ? "pt-4" : ""}`}>
          <button
            onClick={() => onProject(g.client, null)}
            className={`flex justify-between py-1 text-left hover:text-bone ${g.client === scope && !project ? "text-bone" : ""}`}
          >
            <span className="truncate" title={g.client}>{g.client === NO_CLIENT ? "Internal" : g.client}</span>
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
                <span className="truncate" title={p}>{p}</span>
                <span className="font-mono text-[12px] text-steel">{n}</span>
              </button>
            ))}
        </div>
      ))}
    </nav>
  );
}

// --- conventions/ux ---
/** Why Work is empty, and the one thing to do about it. */
function WorkEmpty() {
  const { conventions, conventionsHint, openSettings, scope } = useSlate();
  if (conventionsHint)
    return (
      <Empty>
        {conventionsHint.text.replace(/ found$/, "")} in this vault are not tasks yet.{" "}
        <TextAction onClick={() => openSettings("conventions")}>Review the conventions</TextAction> to show them here. No note is changed.
      </Empty>
    );
  if (conventions?.exists && !conventions.conventions.checkbox_tasks)
    return (
      <Empty>
        No task notes{scope ? ` for ${scope}` : ""}. Open checkboxes do not count in this vault; <TextAction onClick={() => openSettings("conventions")}>turn them on</TextAction> or capture
        a task in the line below.
      </Empty>
    );
  return <Empty>No work here yet{scope ? ` for ${scope}` : ""}. Type “+ ” and a task in the line below, or press {captureShortcut} anywhere.</Empty>;
}
