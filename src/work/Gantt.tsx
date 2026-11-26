// Gantt: bars come from the critical-path schedule computed in Rust
// (core/work.rs). A bar is planned work (start + estimate); the tick on the
// row is the due date. Critical tasks carry an Amber outline, late tasks are
// Amber. Lines run from a blocker to what it blocks. Drag a bar to move its
// start, drag its right edge to change the estimate (8 h = 1 day).
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { WorkItem } from "../lib/api";
import { addDays, cleanTitle, daysBetween, isoDate, parseLocal, shortDate, startOfDay } from "../lib/format";
import { useSlate } from "../lib/store";
import { buildTree, flatten, NO_CLIENT, type TreeNode } from "./model";

type Zoom = "day" | "week";
const DAY_W: Record<Zoom, number> = { day: 34, week: 12 };
const ROW = 34;
const HEAD = 44;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BAR = 14;
const DIAMOND = 12;
const LEFT = 280;

interface Drag {
  id: string;
  mode: "move" | "resize";
  x: number;
  delta: number;
}

const d = (s: string) => startOfDay(parseLocal(s)!);

export function Gantt({ items, showDone }: { items: WorkItem[]; showDone: boolean }) {
  const { taskId, selectTask, updateTask, scope } = useSlate();
  const [zoom, setZoom] = useState<Zoom>(() => (localStorage.getItem("us-gantt-zoom") as Zoom | null) ?? "day");
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const dayW = DAY_W[zoom];

  const rows = useMemo(() => {
    const out: ({ kind: "group"; client: string } | { kind: "item"; node: TreeNode })[] = [];
    for (const g of buildTree(items)) {
      const r = flatten(g.roots, new Set(), showDone);
      if (!r.length) continue;
      if (!scope) out.push({ kind: "group", client: g.client });
      for (const node of r) out.push({ kind: "item", node });
    }
    return out;
  }, [items, showDone, scope]);

  const today = startOfDay(new Date());
  const dates = items.flatMap((i) => [i.schedule?.start, i.schedule?.end, i.task.due_date?.slice(0, 10)]).filter((x): x is string => !!x);
  const min = addDays(new Date(Math.min(today.getTime(), ...dates.map((s) => d(s).getTime()))), -2);
  const max = addDays(new Date(Math.max(addDays(today, 21).getTime(), ...dates.map((s) => d(s).getTime()))), 4);
  const days = daysBetween(min, max);
  const x = (date: Date) => daysBetween(min, date) * dayW;
  const rowIndex = new Map<string, number>();
  rows.forEach((r, i) => r.kind === "item" && rowIndex.set(r.node.item.task.id, i));

  const ticks: Date[] = [];
  for (let t = new Date(min); t <= max; t = addDays(t, 1)) ticks.push(t);

  const late = items.filter((i) => i.schedule?.late).length;
  const critical = items.filter((i) => i.schedule?.critical && !i.done).length;

  const onDown = (e: ReactPointerEvent, item: WorkItem, mode: Drag["mode"]) => {
    if (!item.schedule || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { id: item.task.id, mode, x: e.clientX, delta: 0 };
    setDrag(dragRef.current);
    selectTask(item.task.id);
  };
  const onMove = (e: ReactPointerEvent) => {
    const cur = dragRef.current;
    if (!cur) return;
    const delta = Math.round((e.clientX - cur.x) / dayW);
    if (delta !== cur.delta) {
      dragRef.current = { ...cur, delta };
      setDrag(dragRef.current);
    }
  };
  const onUp = (item: WorkItem) => {
    const cur = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!cur || !cur.delta || !item.schedule) return;
    const title = cleanTitle(item.task.title);
    if (cur.mode === "move") {
      const start = isoDate(addDays(d(item.schedule.start), cur.delta));
      void updateTask(item.task, { start_date: start }, `Moved “${title}” to ${shortDate(start)}`, { start_date: item.start_date ?? "" });
    } else {
      const nextDays = Math.max(1, item.schedule.days + cur.delta);
      void updateTask(item.task, { duration_minutes: nextDays * 480 }, `Estimate of “${title}” set to ${nextDays} ${nextDays === 1 ? "day" : "days"}`);
    }
  };

  if (!rows.length) return <p className="text-steel">Nothing to plan here.</p>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-6 text-[13px] text-steel">
        <span>
          Bars are planned work from the critical path, diamonds milestones; ticks are due dates.{" "}
          <span className={critical ? "text-amber" : ""}>{critical} critical</span>
          {late > 0 && <span className="text-amber"> · {late} late</span>}
        </span>
        <span className="ml-auto flex gap-5">
          {(["day", "week"] as const).map((z) => (
            <button
              key={z}
              aria-pressed={zoom === z}
              onClick={() => {
                localStorage.setItem("us-gantt-zoom", z);
                setZoom(z);
              }}
              className={zoom === z ? "text-bone" : "hover:text-bone"}
            >
              {z === "day" ? "Days" : "Weeks"}
            </button>
          ))}
        </span>
      </div>

      <div className="overflow-x-auto border-t border-line">
        <div className="relative" style={{ width: LEFT + days * dayW, height: HEAD + rows.length * ROW }}>
          {/* Day grid and header */}
          {ticks.map((t, i) => {
            const monday = t.getDay() === 1;
            const label = zoom === "day" ? String(t.getDate()) : monday ? String(t.getDate()) : "";
            const month = t.getDate() === 1 || i === 0 ? MONTHS[t.getMonth()] : "";
            const weekend = t.getDay() === 0 || t.getDay() === 6;
            return (
              <div key={t.getTime()} className="absolute top-0 bottom-0" style={{ left: LEFT + i * dayW, width: dayW }}>
                {(zoom === "day" || monday) && <span className={`absolute top-0 bottom-0 left-0 w-px ${monday ? "bg-rule" : "bg-line"}`} aria-hidden="true" />}
                {weekend && zoom === "day" && <span className="absolute inset-0 bg-carbon/50" aria-hidden="true" />}
                {month && <span className="absolute top-1 left-1.5 text-[11px] whitespace-nowrap text-steel">{month}</span>}
                {label && <span className="absolute top-[22px] left-1.5 font-mono text-[11px] whitespace-nowrap text-dim">{label}</span>}
              </div>
            );
          })}
          <span aria-hidden="true" className="absolute top-0 bottom-0 w-px bg-signal/60" style={{ left: LEFT + x(today) + dayW / 2 }} />

          {/* Dependency lines */}
          <svg className="pointer-events-none absolute overflow-visible" style={{ top: HEAD, left: LEFT, width: days * dayW, height: rows.length * ROW }} aria-hidden="true">
            {rows.flatMap((r, i) => {
              if (r.kind !== "item") return [];
              const it = r.node.item;
              return it.blocked_by.map((b) => {
                const j = rowIndex.get(b);
                const from = j !== undefined && rows[j].kind === "item" ? (rows[j] as { node: TreeNode }).node.item : null;
                if (!from?.schedule || !it.schedule) return null;
                // Milestones are diamonds at the end of their day.
                const x1 = x(addDays(d(from.schedule.end), 1)) + (from.milestone ? DIAMOND / 2 : 0);
                const x2 = it.milestone ? x(addDays(d(it.schedule.start), 1)) - DIAMOND / 2 : x(d(it.schedule.start));
                const y1 = j! * ROW + ROW / 2;
                const y2 = i * ROW + ROW / 2;
                const hot = from.schedule.critical && it.schedule.critical;
                const mx = Math.max(x1 + 6, Math.min(x2 - 6, x1 + 10));
                return (
                  <path
                    key={`${b}-${it.task.id}`}
                    d={`M${x1} ${y1} H${mx} V${y2} H${x2 - 1}`}
                    fill="none"
                    stroke={hot ? "var(--color-amber)" : "var(--color-wire-dim)"}
                    strokeWidth={1}
                    markerEnd={`url(#arrow-${hot ? "hot" : "cold"})`}
                  />
                );
              });
            })}
            <defs>
              {(["hot", "cold"] as const).map((k) => (
                <marker key={k} id={`arrow-${k}`} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0 0 L6 3 L0 6 z" fill={k === "hot" ? "var(--color-amber)" : "var(--color-wire-dim)"} />
                </marker>
              ))}
            </defs>
          </svg>

          {/* Rows */}
          {rows.map((r, i) => {
            const top = HEAD + i * ROW;
            if (r.kind === "group")
              return (
                <div key={`g-${r.client}`} className="absolute right-0 left-0 border-t border-line" style={{ top, height: ROW }}>
                  <span className="sticky left-0 flex h-full items-center bg-void pl-3 text-steel" style={{ width: LEFT }}>
                    {r.client === NO_CLIENT ? "Internal" : r.client}
                  </span>
                </div>
              );
            const { item, depth, children, span } = r.node;
            const sel = item.task.id === taskId;
            const s = item.schedule;
            const dr = drag?.id === item.task.id ? drag : null;
            const due = item.task.due_date ? d(item.task.due_date) : null;
            const isSummary = children.length > 0 && !item.task.duration_minutes;
            let bar: { left: number; width: number } | null = null;
            if (isSummary && span) bar = { left: x(d(span.start)), width: (daysBetween(d(span.start), d(span.end)) + 1) * dayW };
            else if (s) {
              const startShift = dr?.mode === "move" ? dr.delta : 0;
              const extra = dr?.mode === "resize" ? dr.delta : 0;
              bar = { left: x(addDays(d(s.start), startShift)), width: Math.max(1, s.days + extra) * dayW };
            }
            return (
              <div key={item.task.id} className={`absolute right-0 left-0 border-t border-line ${sel ? "bg-carbon/70" : ""}`} style={{ top, height: ROW }}>
                <button
                  onClick={() => selectTask(item.task.id)}
                  className={`sticky left-0 z-[2] flex h-full items-center gap-2 border-r border-line bg-void pr-3 text-left text-[13px] ${sel ? "text-bone" : item.done ? "text-dim line-through decoration-edge" : "text-steel hover:text-bone"}`}
                  style={{ width: LEFT, paddingLeft: 12 + depth * 16 }}
                >
                  <span className="truncate">{cleanTitle(item.task.title)}</span>
                </button>
                {bar && isSummary && (
                  <span
                    aria-hidden="true"
                    className="absolute h-1 bg-steel"
                    style={{ left: LEFT + bar.left, width: bar.width, top: ROW / 2 - 2 }}
                  />
                )}
                {item.milestone && s && (
                  <button
                    aria-label={`Milestone ${item.task.title}: ${shortDate(s.start)}${s.critical ? ", critical" : ""}${s.late ? ", late" : ""}`}
                    title={`${item.task.title}\nMilestone ${shortDate(s.start)} · slack ${s.slack} d${s.critical ? " · critical" : ""}${s.late ? " · late" : ""}`}
                    onClick={() => selectTask(item.task.id)}
                    className={`absolute z-[1] rotate-45 ${s.late ? "bg-amber" : sel ? "bg-bone" : "bg-edge"} ${s.critical && !s.late ? "outline outline-1 outline-offset-1 outline-amber" : ""}`}
                    style={{ left: LEFT + x(addDays(d(s.start), 1)) - DIAMOND / 2, top: ROW / 2 - DIAMOND / 2, width: DIAMOND, height: DIAMOND }}
                  />
                )}
                {bar && !isSummary && s && !item.milestone && (
                  <div
                    role="button"
                    tabIndex={-1}
                    aria-label={`${item.task.title}: ${shortDate(s.start)} to ${shortDate(s.end)}${s.critical ? ", critical" : ""}${s.late ? ", late" : ""}`}
                    title={`${item.task.title}\n${shortDate(s.start)} – ${shortDate(s.end)} · slack ${s.slack} d${s.critical ? " · critical" : ""}${s.late ? " · late" : ""}${s.cycle ? " · dependency cycle" : ""}`}
                    onPointerDown={(e) => onDown(e, item, "move")}
                    onPointerMove={onMove}
                    onPointerUp={() => onUp(item)}
                    className={`absolute z-[1] cursor-grab touch-none ${
                      s.late ? "bg-amber" : sel || item.task.status === "in_progress" ? "bg-bone" : item.blocked_by.length ? "bg-rule" : "bg-edge"
                    } ${s.critical && !s.late ? "outline outline-1 outline-offset-1 outline-amber" : ""} ${dr ? "opacity-80" : ""}`}
                    style={{ left: LEFT + bar.left, width: bar.width - 2, top: ROW / 2 - BAR / 2, height: BAR }}
                  >
                    <span
                      aria-hidden="true"
                      onPointerDown={(e) => onDown(e, item, "resize")}
                      className="absolute top-0 right-0 bottom-0 w-2 cursor-ew-resize"
                    />
                  </div>
                )}
                {due && !item.done && !(item.milestone && s && s.start === item.task.due_date?.slice(0, 10)) && (
                  <span
                    aria-hidden="true"
                    className={`absolute w-px ${s?.late ? "bg-amber" : "bg-steel"}`}
                    style={{ left: LEFT + x(addDays(due, 1)) - 1, top: ROW / 2 - 9, height: 18 }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
