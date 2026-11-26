// Table: sortable columns, a filter line (text, state, flags) and saved
// views kept in localStorage.
import { useMemo, useState } from "react";
import type { WorkItem } from "../lib/api";
import { cleanTitle, issueNumber, shortDate, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { ScoreBar } from "../components/ui";
import { EMPTY_FILTER, matches, sortItems, statusOf, type Filter, type Flag, type SortKey } from "./model";

const STATES = ["backlog", "todo", "in_progress", "review", "done"];
const FLAGS: { id: Flag; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "critical", label: "Critical" },
  { id: "blocked", label: "Blocked" },
  { id: "unscheduled", label: "No dates" },
];

interface SavedView {
  name: string;
  filter: Filter;
  sort: SortKey;
  desc: boolean;
}

function loadViews(): SavedView[] {
  try {
    return JSON.parse(localStorage.getItem("us-table-views") ?? "[]");
  } catch {
    return [];
  }
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function Table({ items, showDone }: { items: WorkItem[]; showDone: boolean }) {
  const { taskId, selectTask, scope } = useSlate();
  const [filter, setFilter] = useState<Filter>(EMPTY_FILTER);
  const [sort, setSort] = useState<SortKey>("score");
  const [desc, setDesc] = useState(true);
  const [views, setViews] = useState<SavedView[]>(loadViews);
  const [naming, setNaming] = useState(false);

  const rows = useMemo(
    () => sortItems(items.filter((i) => (showDone || !i.done) && matches(i, filter)), sort, desc),
    [items, filter, sort, desc, showDone],
  );
  const lead = rows.find((r) => !r.done)?.task.id;
  const active = filter.text || filter.statuses.length || filter.flags.length;

  const saveViews = (next: SavedView[]) => {
    localStorage.setItem("us-table-views", JSON.stringify(next));
    setViews(next);
  };

  const head = (key: SortKey, label: string, cls = "") => (
    <th className={`pb-2.5 font-normal ${cls}`}>
      <button
        onClick={() => {
          if (sort === key) setDesc(!desc);
          else {
            setSort(key);
            setDesc(key === "score");
          }
        }}
        className={sort === key ? "text-bone" : "hover:text-bone"}
      >
        {label}
        {sort === key ? (desc ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-steel">
        <input
          value={filter.text}
          onChange={(e) => setFilter({ ...filter, text: e.target.value })}
          aria-label="Filter"
          placeholder="Filter"
          className="focus-line selectable w-36 border-b border-rule bg-transparent py-1 text-bone outline-none placeholder:text-dim focus:border-signal"
        />
        {STATES.filter((s) => showDone || s !== "done").map((s) => (
          <button key={s} aria-pressed={filter.statuses.includes(s)} onClick={() => setFilter({ ...filter, statuses: toggle(filter.statuses, s) })} className={filter.statuses.includes(s) ? "text-bone" : "hover:text-bone"}>
            {statusLabel(s)}
          </button>
        ))}
        <span className="h-3 w-px bg-rule" aria-hidden="true" />
        {FLAGS.map((f) => (
          <button key={f.id} aria-pressed={filter.flags.includes(f.id)} onClick={() => setFilter({ ...filter, flags: toggle(filter.flags, f.id) })} className={filter.flags.includes(f.id) ? "text-bone" : "hover:text-bone"}>
            {f.label}
          </button>
        ))}
        {active ? (
          <button onClick={() => setFilter(EMPTY_FILTER)} className="text-dim hover:text-bone">
            Clear
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-6 text-[13px] text-steel">
        <span className="text-dim">Views</span>
        {views.map((v) => (
          <span key={v.name} className="group flex items-center gap-1.5">
            <button
              onClick={() => {
                setFilter(v.filter);
                setSort(v.sort);
                setDesc(v.desc);
              }}
              className="hover:text-bone"
            >
              {v.name}
            </button>
            <button aria-label={`Delete view ${v.name}`} onClick={() => saveViews(views.filter((x) => x.name !== v.name))} className="text-dim opacity-0 group-hover:opacity-100 hover:text-bone">
              ×
            </button>
          </span>
        ))}
        {naming ? (
          <input
            autoFocus
            aria-label="View name"
            onBlur={() => setNaming(false)}
            onKeyDown={(e) => {
              const name = (e.target as HTMLInputElement).value.trim();
              if (e.key === "Enter" && name) {
                saveViews([...views.filter((v) => v.name !== name), { name, filter, sort, desc }]);
                setNaming(false);
              }
              if (e.key === "Escape") setNaming(false);
            }}
            className="focus-line w-32 border-b border-signal bg-transparent text-bone outline-none"
          />
        ) : (
          <button onClick={() => setNaming(true)} className="text-dim hover:text-bone">
            Save current view
          </button>
        )}
        <span className="ml-auto font-mono text-[12px]">{rows.length} rows</span>
      </div>

      <table className="w-full table-fixed border-collapse text-[14px]">
        <thead>
          <tr className="text-left text-[12px] text-steel">
            <th className="w-16 pb-2.5 pl-3 font-normal">ID</th>
            {head("title", "Task")}
            {!scope && <th className="w-[112px] pb-2.5 font-normal">Client</th>}
            {head("status", "State", "w-[96px]")}
            {head("start", "Start", "w-[64px]")}
            {head("due", "Due", "w-[64px]")}
            {head("slack", "Slack", "w-[52px]")}
            {head("points", "Pts", "w-[44px]")}
            {head("score", "Priority", "w-[118px]")}
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => {
            const sel = i.task.id === taskId;
            const s = i.schedule;
            return (
              <tr
                key={i.task.id}
                aria-selected={sel}
                onClick={() => selectTask(i.task.id)}
                className={`${sel ? "bg-carbon shadow-[inset_2px_0_0_var(--color-bone)]" : "hover:bg-carbon/60"} ${i.done ? "text-steel" : ""}`}
              >
                <td className="border-t border-line py-3 pl-3 font-mono text-[12px] whitespace-nowrap text-steel">{issueNumber(i.task) ?? "–"}</td>
                <td className="truncate border-t border-line py-3 pr-4" title={i.task.title}>{cleanTitle(i.task.title)}</td>
                {!scope && <td className="truncate border-t border-line py-3 pr-4 text-steel">{i.task.client ?? "–"}</td>}
                <td className={`truncate border-t border-line py-3 pr-3 ${i.blocked_by.length && !i.done ? "text-amber" : "text-steel"}`}>
                  {i.done ? "Done" : i.blocked_by.length ? "Blocked" : statusLabel(statusOf(i))}
                </td>
                <td className="border-t border-line py-3 font-mono text-[12px] text-steel">{shortDate(s?.start ?? i.start_date) || "–"}</td>
                <td className={`border-t border-line py-3 font-mono text-[12px] ${(i.days_until_due ?? 0) < 0 && !i.done ? "text-amber" : ""}`}>{shortDate(i.task.due_date) || <span className="text-steel">–</span>}</td>
                <td className={`border-t border-line py-3 font-mono text-[12px] ${s?.late ? "text-amber" : s?.critical ? "text-bone" : "text-steel"}`}>
                  {s ? (s.late ? "late" : `${s.slack} d`) : "–"}
                </td>
                <td className="border-t border-line py-3 font-mono text-[12px] text-steel">{i.story_points ?? "–"}</td>
                <td className="border-t border-line py-3">{i.done ? <span className="text-steel">–</span> : <ScoreBar score={i.effective_score} lead={i.task.id === lead} />}</td>
              </tr>
            );
          })}
          <tr>
            <td colSpan={9} className="border-t border-line" />
          </tr>
        </tbody>
      </table>
    </div>
  );
}
