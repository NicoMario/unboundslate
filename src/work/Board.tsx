// Board: status columns with drag and drop, optional swimlanes (client,
// parent) and WIP limits. A column over its limit shows its count in Amber.
import { useState } from "react";
import type { WorkItem } from "../lib/api";
import { cleanTitle, shortDate, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { DEFAULT_WIP, NO_CLIENT, statusOf } from "./model";

const COLUMNS = ["backlog", "todo", "in_progress", "review", "blocked"];
type Lanes = "none" | "client" | "parent";

function loadWip(): Record<string, number> {
  try {
    return { ...DEFAULT_WIP, ...JSON.parse(localStorage.getItem("us-wip") ?? "{}") };
  } catch {
    return DEFAULT_WIP;
  }
}

export function Board({ items, all, showDone }: { items: WorkItem[]; all: WorkItem[]; showDone: boolean }) {
  const { taskId, selectTask, updateTask, scope } = useSlate();
  const [over, setOver] = useState<string | null>(null);
  const [lanes, setLanes] = useState<Lanes>(() => (localStorage.getItem("us-lanes") as Lanes | null) ?? (scope ? "parent" : "client"));
  const [wip, setWip] = useState(loadWip);
  const [editing, setEditing] = useState<string | null>(null);

  const shown = items.filter((i) => showDone || !i.done);
  const extra = [...new Set(shown.map(statusOf).filter((s) => !COLUMNS.includes(s) && s !== "done"))];
  const cols = [...COLUMNS, ...extra, ...(showDone ? ["done"] : [])].filter((s) => s !== "blocked" || shown.some((i) => statusOf(i) === "blocked"));
  const byId = new Map(all.map((i) => [i.task.id, i]));
  const laneOf = (i: WorkItem) =>
    lanes === "client" ? i.task.client ?? NO_CLIENT : lanes === "parent" ? (i.parent ? cleanTitle(byId.get(i.parent)?.task.title ?? "") : "No parent") : "";
  const laneNames = [...new Set(shown.map(laneOf))].sort((a, b) => Number(a === NO_CLIENT || a === "No parent") - Number(b === NO_CLIENT || b === "No parent") || a.localeCompare(b));
  const colOf = (i: WorkItem) => (i.done ? "done" : statusOf(i));

  const setLimit = (col: string, v: string) => {
    const n = parseInt(v, 10);
    const next = { ...wip };
    if (Number.isFinite(n) && n > 0) next[col] = n;
    else delete next[col];
    localStorage.setItem("us-wip", JSON.stringify(next));
    setWip(next);
    setEditing(null);
  };

  const drop = (col: string, id: string) => {
    const i = shown.find((x) => x.task.id === id);
    if (i && colOf(i) !== col) void updateTask(i.task, { status: col }, `Moved “${cleanTitle(i.task.title)}” to ${statusLabel(col)}`);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-6 text-steel">
        <span className="text-dim">Lanes</span>
        {(["none", "client", "parent"] as const).map((l) => (
          <button
            key={l}
            aria-pressed={lanes === l}
            onClick={() => {
              localStorage.setItem("us-lanes", l);
              setLanes(l);
            }}
            className={lanes === l ? "text-bone" : "hover:text-bone"}
          >
            {l === "none" ? "None" : l === "client" ? "Client" : "Parent"}
          </button>
        ))}
        <span className="ml-auto text-[12px] text-dim">Click a count to set its WIP limit</span>
      </div>
      <div className="grid border-t border-line" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((col, ci) => {
          const count = shown.filter((i) => colOf(i) === col).length;
          const limit = wip[col];
          const overLimit = limit !== undefined && count > limit;
          return (
            <div key={col} className={`flex justify-between px-4 pt-4 pb-3 ${ci ? "border-l border-line" : ""}`}>
              <span className="text-steel">{statusLabel(col)}</span>
              {editing === col ? (
                <input
                  autoFocus
                  defaultValue={limit ?? ""}
                  aria-label={`WIP limit for ${statusLabel(col)}`}
                  onBlur={(e) => setLimit(col, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setLimit(col, (e.target as HTMLInputElement).value);
                    if (e.key === "Escape") setEditing(null);
                  }}
                  className="focus-line w-10 border-b border-signal bg-transparent text-right font-mono text-[12px] text-bone outline-none"
                />
              ) : (
                <button
                  onClick={() => setEditing(col)}
                  title={limit ? `WIP limit ${limit}` : "Set a WIP limit"}
                  className={`font-mono text-[12px] ${overLimit ? "text-amber" : "text-steel"} hover:text-bone`}
                >
                  {count}
                  {limit ? ` / ${limit}` : ""}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {laneNames.map((lane) => (
        <section key={lane || "all"} aria-label={lane || "Board"} className="flex flex-col">
          {lanes !== "none" && <div className="border-t border-line pt-4 pb-2 text-steel">{lane === NO_CLIENT ? "Internal" : lane}</div>}
          <div className="grid min-h-[96px] border-t border-line" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
            {cols.map((col, ci) => {
              const key = `${lane}|${col}`;
              const cards = shown.filter((i) => colOf(i) === col && laneOf(i) === lane);
              return (
                <div
                  key={col}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOver(key);
                  }}
                  onDragLeave={() => setOver((o) => (o === key ? null : o))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOver(null);
                    drop(col, e.dataTransfer.getData("text/plain"));
                  }}
                  className={`flex flex-col ${ci ? "border-l border-line" : ""} ${over === key ? "bg-carbon" : ""}`}
                >
                  {cards.map((i, k) => (
                    <button
                      key={i.task.id}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData("text/plain", i.task.id)}
                      onClick={() => selectTask(i.task.id)}
                      className={`flex flex-col gap-1.5 px-4 py-3 text-left ${k ? "border-t border-line" : ""} ${
                        i.task.id === taskId ? "bg-carbon shadow-[inset_2px_0_0_#F2F3F5]" : "hover:bg-carbon/60"
                      } ${i.done ? "text-steel" : ""}`}
                    >
                      <span>{cleanTitle(i.task.title)}</span>
                      <span className="flex justify-between font-mono text-[12px] text-steel">
                        <span className={i.blocked_by.length || (i.days_until_due ?? 0) < 0 ? "text-amber" : ""}>
                          {i.blocked_by.length ? "blocked" : shortDate(i.task.due_date) || "–"}
                        </span>
                        <span>{i.done ? "done" : i.effective_score.toFixed(1)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <div className="border-t border-line" />
    </div>
  );
}
