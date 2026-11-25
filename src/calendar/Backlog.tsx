// Open tasks beside the grid, best first. Drag one into a slot to time-block it.
import type { PointerEvent as ReactPointerEvent } from "react";
import type { WorkItem } from "../lib/api";
import { cleanTitle, duePhrase, duration } from "../lib/format";

export function Backlog({
  items,
  planned,
  onGrab,
  onOpen,
}: {
  items: WorkItem[];
  /** Minutes already time-blocked from now on, per task id. */
  planned: Map<string, number>;
  onGrab: (e: ReactPointerEvent, item: WorkItem) => void;
  onOpen: (item: WorkItem) => void;
}) {
  return (
    <aside aria-label="Backlog" className="flex w-[300px] shrink-0 flex-col border-r border-line">
      <div className="flex items-baseline justify-between px-8 pt-5 pb-3">
        <span>Backlog</span>
        <span className="font-mono text-[12px] text-steel">{items.length}</span>
      </div>
      <p className="m-0 px-8 pb-4 text-[13px] leading-snug text-steel">Drag a task into the calendar. The block takes its estimate.</p>
      <ol className="m-0 min-h-0 flex-1 list-none overflow-y-auto border-t border-line p-0">
        {items.map((w) => {
          const est = w.task.duration_minutes ?? 60;
          const left = Math.max(0, est - (planned.get(w.task.id) ?? 0));
          const [v, u] = duration(w.task.duration_minutes ?? 60);
          const due = duePhrase(w.days_until_due, w.task.due_date);
          const blocked = w.blocked_by.length > 0;
          return (
            <li key={w.task.id} className="border-b border-line">
              <div
                role="button"
                tabIndex={0}
                data-task={w.task.title}
                onPointerDown={(e) => onGrab(e, w)}
                onKeyDown={(e) => e.key === "Enter" && onOpen(w)}
                className="flex cursor-grab flex-col gap-1 px-8 py-3 hover:bg-carbon active:cursor-grabbing"
              >
                <span className={`truncate ${blocked ? "text-steel" : ""}`}>{cleanTitle(w.task.title)}</span>
                <span className="flex items-center gap-2 text-[12px] whitespace-nowrap text-steel">
                  <span className="shrink-0 font-mono">
                    {v} {u}
                    {left < est && left > 0 && ` · ${duration(left).join(" ")} open`}
                    {left === 0 && " · planned"}
                  </span>
                  {w.task.client && <span className="min-w-0 truncate">· {w.task.client}</span>}
                  <span className="flex-1" />
                  {blocked ? <span className="shrink-0 text-amber">Blocked</span> : due && <span className={`shrink-0 ${w.days_until_due! <= 1 ? "text-amber" : ""}`}>{due}</span>}
                </span>
              </div>
            </li>
          );
        })}
        {!items.length && <li className="px-8 py-6 text-steel">No open tasks in this scope.</li>}
      </ol>
    </aside>
  );
}
