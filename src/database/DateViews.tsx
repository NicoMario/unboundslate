// Calendar and timeline views of a database (Notion). Rows sit on the
// days of a date property; dragging a row changes that date in the row's
// frontmatter. The timeline draws a bar from a start to an end date.
import { useEffect, useMemo, useRef, useState } from "react";
import type { DbRow } from "../lib/api";
import { TextAction } from "../components/ui";
import { addDays, dayOf, daysBetween, dragSpan, isoDay, monthGrid, parseDay, spanOf, timelineRange, withDay, type Span } from "./dates";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

interface Props {
  rows: DbRow[];
  /** The date property that places a row (start on the timeline). */
  dateBy: string | undefined;
  onOpen: (id: string) => void;
  onSet: (row: DbRow, values: Record<string, unknown>) => void;
  onAdd: (title: string, values: Record<string, unknown>) => void;
  /** Colour square of a row (its first select value), or null. */
  color: (row: DbRow) => string | null;
}

function NoDate({ rows, dateBy, label }: { rows: DbRow[]; dateBy: string | undefined; label: string }) {
  if (!rows.length) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 border-t border-line pt-3 text-[13px]">
      <span className="text-steel">
        No {dateBy?.replace(/_/g, " ") ?? "date"} <span className="font-mono text-[12px]">{rows.length}</span>
      </span>
      {rows.map((r) => (
        <span key={r.id} draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", r.id)} className="cursor-grab text-soft hover:text-bone" title={label}>
          {r.title}
        </span>
      ))}
    </div>
  );
}

export function CalendarView({ rows, dateBy, onOpen, onSet, onAdd, color }: Props) {
  const today = isoDay(new Date());
  const firstDated = rows.map((r) => dayOf(dateBy ? r.values[dateBy] : null)).find(Boolean);
  const [month, setMonth] = useState(() => {
    const d = parseDay(today)!;
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [over, setOver] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ day: string; title: string } | null>(null);
  const weeks = useMemo(() => monthGrid(month.y, month.m), [month]);
  const byDay = useMemo(() => {
    const m = new Map<string, DbRow[]>();
    for (const r of rows) {
      const d = dateBy ? dayOf(r.values[dateBy]) : null;
      if (d) m.set(d, [...(m.get(d) ?? []), r]);
    }
    return m;
  }, [rows, dateBy]);
  const undated = rows.filter((r) => !dateBy || !dayOf(r.values[dateBy]));
  const shift = (n: number) => setMonth(({ y, m }) => ({ y: y + Math.floor((m + n) / 12), m: (((m + n) % 12) + 12) % 12 }));

  if (!dateBy) return <p className="text-steel">This database has no date property. Add one (type Date) to see rows on a calendar.</p>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline gap-6">
        <h3 className="m-0 text-[28px] leading-none font-light tracking-[-0.02em] text-bone">
          {MONTHS[month.m]} <span className="text-steel">{month.y}</span>
        </h3>
        <span className="flex gap-4 text-steel">
          <TextAction muted aria-label="Previous month" onClick={() => shift(-1)}>
            ‹
          </TextAction>
          <TextAction
            muted
            onClick={() => {
              const d = parseDay(today)!;
              setMonth({ y: d.getFullYear(), m: d.getMonth() });
            }}
          >
            Today
          </TextAction>
          <TextAction muted aria-label="Next month" onClick={() => shift(1)}>
            ›
          </TextAction>
          {firstDated && ![...byDay.keys()].some((d) => weeks.flat().includes(d)) && (
            <TextAction
              muted
              onClick={() => {
                const d = parseDay(firstDated)!;
                setMonth({ y: d.getFullYear(), m: d.getMonth() });
              }}
            >
              Go to first entry
            </TextAction>
          )}
        </span>
      </div>
      <div className="grid grid-cols-7 border-t border-l border-line" role="grid" aria-label={`${MONTHS[month.m]} ${month.y}`}>
        {WEEKDAYS.map((d) => (
          <span key={d} className="border-r border-b border-line px-2 py-1.5 text-[12px] text-steel">
            {d}
          </span>
        ))}
        {weeks.flat().map((day) => {
          const inMonth = parseDay(day)!.getMonth() === month.m;
          const items = byDay.get(day) ?? [];
          return (
            <div
              key={day}
              role="gridcell"
              aria-label={day}
              data-day={day}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(day);
              }}
              onDragLeave={() => setOver((o) => (o === day ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const row = rows.find((r) => r.id === e.dataTransfer.getData("text/plain"));
                if (row && dayOf(row.values[dateBy]) !== day) onSet(row, { [dateBy]: withDay(row.values[dateBy], day) });
              }}
              className={`group flex min-h-[104px] min-w-0 flex-col gap-0.5 border-r border-b border-line px-2 pt-1.5 pb-2 ${over === day ? "bg-graphite" : ""}`}
            >
              <span className="flex items-baseline justify-between">
                <span className={`font-mono text-[12px] ${day === today ? "text-signal" : inMonth ? "text-steel" : "text-dim"}`}>{Number(day.slice(8))}</span>
                <button
                  type="button"
                  aria-label={`Add a row on ${day}`}
                  onClick={() => setAdding({ day, title: "" })}
                  className="text-[13px] text-dim opacity-0 group-hover:opacity-100 hover:text-bone focus-visible:opacity-100"
                >
                  +
                </button>
              </span>
              {items.map((r) => {
                const c = color(r);
                return (
                  <button
                    key={r.id}
                    type="button"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", r.id)}
                    onClick={() => onOpen(r.id)}
                    title={r.title}
                    className={`flex min-w-0 cursor-grab items-center gap-1.5 text-left text-[13px] leading-snug hover:text-signal ${inMonth ? "text-bone" : "text-steel"}`}
                  >
                    {c && <span aria-hidden="true" className="size-1.5 shrink-0" style={{ background: c }} />}
                    <span className="truncate">{r.title}</span>
                  </button>
                );
              })}
              {adding?.day === day && (
                <input
                  autoFocus
                  value={adding.title}
                  onChange={(e) => setAdding({ day, title: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && adding.title.trim()) {
                      onAdd(adding.title.trim(), { [dateBy]: day });
                      setAdding(null);
                    }
                    if (e.key === "Escape") setAdding(null);
                  }}
                  onBlur={() => setAdding(null)}
                  placeholder="Title, ⏎"
                  aria-label={`New row on ${day}`}
                  className="selectable w-full border-b border-signal bg-transparent text-[13px] text-bone outline-none placeholder:text-dim"
                />
              )}
            </div>
          );
        })}
      </div>
      <NoDate rows={undated} dateBy={dateBy} label="Drag onto a day" />
    </div>
  );
}

const DAY_W = 30;

export function TimelineView({ rows, dateBy, endBy, onOpen, onSet, color }: Props & { endBy: string | undefined }) {
  const today = isoDay(new Date());
  const spans = useMemo(
    () =>
      rows.flatMap((r): Span[] => {
        const s = spanOf(r.values, dateBy, endBy);
        return s ? [{ id: r.id, ...s }] : [];
      }),
    [rows, dateBy, endBy],
  );
  const range = useMemo(() => timelineRange(spans, today), [spans, today]);
  const days = useMemo(() => Array.from({ length: range.days }, (_, i) => addDays(range.start, i)), [range]);
  const [drag, setDrag] = useState<{ id: string; mode: "move" | "start" | "end"; x: number; delta: number } | null>(null);
  const moved = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  // Keep today in view when the range starts much earlier.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const at = daysBetween(range.start, today);
    const right = 240 + (at + 8) * DAY_W;
    if (right > el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }, [range.start, today]);

  if (!dateBy) return <p className="text-steel">This database has no date property. Add a Date property for the start (and one for the end) to draw a timeline.</p>;

  const begin = (r: DbRow, mode: "move" | "start" | "end") => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    moved.current = false;
    setDrag({ id: r.id, mode, x: e.clientX, delta: 0 });
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const delta = Math.round((e.clientX - drag.x) / DAY_W);
    if (delta !== drag.delta) {
      moved.current = true;
      setDrag({ ...drag, delta });
    }
  };
  const onUp = () => {
    if (!drag) return;
    const row = rows.find((r) => r.id === drag.id);
    const span = spans.find((s) => s.id === drag.id);
    setDrag(null);
    if (!row || !span || !drag.delta) return;
    const next = dragSpan(span, drag.mode, drag.delta);
    const values: Record<string, unknown> = {};
    if (next.start !== span.start) values[dateBy] = withDay(row.values[dateBy], next.start);
    // A row without an end stays without one while it is a single day.
    if (endBy && next.end !== span.end && (dayOf(row.values[endBy]) || next.end !== next.start)) values[endBy] = withDay(row.values[endBy], next.end);
    if (Object.keys(values).length) onSet(row, values);
  };
  const monthStarts = days.map((d, i) => ({ d, i })).filter(({ d, i }) => i === 0 || d.endsWith("-01"));
  const todayAt = daysBetween(range.start, today);

  return (
    <div className="flex flex-col gap-3">
      <div ref={scroller} className="overflow-x-auto border-t border-line" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}>
        <div className="relative" style={{ width: 240 + days.length * DAY_W }}>
          <div className="sticky top-0 flex border-b border-line">
            <span className="sticky left-0 z-10 w-[240px] shrink-0 bg-void" />
            <div className="relative h-11" style={{ width: days.length * DAY_W }}>
              {monthStarts.map(({ d, i }) => (
                <span key={d} className="absolute top-1 text-[13px] text-bone" style={{ left: i * DAY_W + 4 }}>
                  {MONTHS[Number(d.slice(5, 7)) - 1]} <span className="text-steel">{d.slice(0, 4)}</span>
                </span>
              ))}
              {days.map((d, i) => (
                <span
                  key={d}
                  className={`absolute bottom-1 text-center font-mono text-[11px] ${d === today ? "text-signal" : parseDay(d)!.getDay() === 1 ? "text-steel" : "text-dim"}`}
                  style={{ left: i * DAY_W, width: DAY_W }}
                >
                  {Number(d.slice(8))}
                </span>
              ))}
            </div>
          </div>
          {todayAt >= 0 && todayAt < days.length && <span aria-hidden="true" className="absolute top-11 bottom-0 w-px bg-signal" style={{ left: 240 + todayAt * DAY_W + DAY_W / 2 }} />}
          {rows.map((r) => {
            const base = spans.find((s) => s.id === r.id);
            const span = base && drag?.id === r.id ? dragSpan(base, drag.mode, drag.delta) : base;
            const c = color(r);
            return (
              <div key={r.id} className="flex h-9 border-b border-line">
                <button type="button" onClick={() => onOpen(r.id)} className="sticky left-0 z-10 w-[240px] shrink-0 truncate bg-void pr-4 text-left text-[14px] text-bone hover:text-signal" title={r.title}>
                  {r.title}
                </button>
                <div
                  className="relative"
                  style={{ width: days.length * DAY_W, backgroundImage: "none" }}
                  onClick={(e) => {
                    if (span) return;
                    // Undated row: a click in its lane places it on that day.
                    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    const day = addDays(range.start, Math.floor((e.clientX - box.left) / DAY_W));
                    onSet(r, { [dateBy]: day });
                  }}
                  title={span ? undefined : "Click a day to place this row"}
                >
                  {span && (
                    <div
                      role="slider"
                      aria-label={`${r.title}: ${span.start} to ${span.end}`}
                      aria-valuetext={`${span.start} – ${span.end}`}
                      tabIndex={0}
                      onPointerDown={begin(r, "move")}
                      onClick={() => !moved.current && onOpen(r.id)}
                      className={`absolute top-1.5 flex h-6 cursor-grab items-center border border-edge bg-graphite text-[12px] text-bone select-none hover:border-steel ${drag?.id === r.id ? "border-signal" : ""}`}
                      style={{ left: daysBetween(range.start, span.start) * DAY_W + 1, width: (daysBetween(span.start, span.end) + 1) * DAY_W - 2 }}
                    >
                      <span onPointerDown={begin(r, "start")} className="h-full w-1.5 shrink-0 cursor-ew-resize" aria-hidden="true" />
                      {c && <span aria-hidden="true" className="mr-1.5 size-1.5 shrink-0" style={{ background: c }} />}
                      <span className="min-w-0 flex-1 truncate">{daysBetween(span.start, span.end) >= 2 ? r.title : ""}</span>
                      {endBy && <span onPointerDown={begin(r, "end")} className="h-full w-1.5 shrink-0 cursor-ew-resize" aria-hidden="true" />}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <p className="font-mono text-[12px] text-dim">
        {spans.length} of {rows.length} placed · drag a bar to move it{endBy ? ", its ends to change start or end" : ""}
        {!endBy && " · add a second date property for the end"}
      </p>
    </div>
  );
}
