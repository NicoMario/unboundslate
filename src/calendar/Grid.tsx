// The hairline hour grid of the Calendar screen: Google events, time blocks,
// a proposed plan as outlines, the now line, and move / resize by pointer.
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import type { CalEvent, ProposedBlock } from "../lib/calendarApi";
import { at, coversDay, layoutColumns, minutesAt, minutesOfDay, yOf, type GridGeometry } from "../lib/calendarModel";
import { cleanTitle, isoDate, parseLocal, timeOf } from "../lib/format";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Google Calendar event colours (colorId 1–11). */
const GOOGLE_COLORS: Record<string, string> = {
  "1": "#7986CB",
  "2": "#33B679",
  "3": "#8E24AA",
  "4": "#E67C73",
  "5": "#F6BF26",
  "6": "#F4511E",
  "7": "#039BE5",
  "8": "#616161",
  "9": "#3F51B5",
  "10": "#0B8043",
  "11": "#D50000",
};

export interface Hit {
  day: Date;
  minutes: number;
}

/** Where a task being dragged from the backlog would land. */
export interface DropPreview {
  day: Date;
  minutes: number;
  length: number;
  title: string;
}

interface Drag {
  ev: CalEvent;
  mode: "move" | "resize";
  x0: number;
  y0: number;
  dayIndex: number;
  startMin: number;
  endMin: number;
  moved: boolean;
}

export function Grid({
  days,
  events,
  plan,
  now,
  geometry,
  drop,
  hitRef,
  onMove,
  onOpen,
}: {
  days: Date[];
  events: CalEvent[];
  plan: ProposedBlock[] | null;
  now: Date;
  geometry: GridGeometry;
  drop: DropPreview | null;
  /** Set by the grid: maps a viewport point to a day and a snapped time. */
  hitRef: MutableRefObject<((x: number, y: number) => Hit | null) | null>;
  onMove: (ev: CalEvent, start: string, end: string) => void;
  onOpen: (ev: CalEvent) => void;
}) {
  const g = geometry;
  const cols = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const hours = Array.from({ length: g.last - g.first }, (_, i) => g.first + i);
  const height = (g.last - g.first) * g.hour;
  const today = isoDate(now);

  hitRef.current = (x, y) => {
    const el = cols.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    const i = Math.min(days.length - 1, Math.max(0, Math.floor(((x - r.left) / r.width) * days.length)));
    return { day: days[i], minutes: minutesAt(y - r.top, g) };
  };

  // Start the day at 08:00 (or the first event) in view.
  const firstKey = isoDate(days[0]);
  useEffect(() => {
    const s = scroller.current;
    if (s) s.scrollTop = Math.max(0, yOf(8 * 60, g) - 8);
  }, [firstKey, days.length, g]);

  const allDay = events.filter((e) => e.all_day);
  const timed = events.filter((e) => !e.all_day);

  const perDay = useMemo(
    () =>
      days.map((d) => {
        const key = isoDate(d);
        const mine = timed.filter((e) => e.start.slice(0, 10) === key);
        const ghosts = (plan ?? []).filter((b) => b.start.slice(0, 10) === key);
        return layoutColumns<{ start: string; end: string; ev?: CalEvent; ghost?: ProposedBlock }>([
          ...mine.map((ev) => ({ start: ev.start, end: ev.end, ev })),
          ...ghosts.map((ghost) => ({ start: ghost.start, end: ghost.end, ghost })),
        ]);
      }),
    [days, timed, plan],
  );

  const onDown = (e: ReactPointerEvent, ev: CalEvent, mode: Drag["mode"], dayIndex: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = parseLocal(ev.start)!;
    const en = parseLocal(ev.end)!;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ ev, mode, x0: e.clientX, y0: e.clientY, dayIndex, startMin: minutesOfDay(s), endMin: minutesOfDay(en) || 24 * 60, moved: false });
  };

  const live = drag;

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    const dy = e.clientY - drag.y0;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dy) < 4 && Math.abs(dx) < 4) return;
    const el = cols.current!;
    const r = el.getBoundingClientRect();
    const colW = r.width / days.length;
    const orig = parseLocal(drag.ev.start)!;
    const origIndex = days.findIndex((d) => isoDate(d) === isoDate(orig));
    const deltaMin = Math.round(((dy / g.hour) * 60) / 15) * 15;
    const base = { startMin: minutesOfDay(orig), endMin: minutesOfDay(parseLocal(drag.ev.end)!) || 24 * 60 };
    if (drag.mode === "move") {
      const len = base.endMin - base.startMin;
      const startMin = Math.max(0, Math.min(24 * 60 - len, base.startMin + deltaMin));
      const dayIndex = Math.max(0, Math.min(days.length - 1, origIndex + Math.round(dx / colW)));
      setDrag({ ...drag, moved: true, startMin, endMin: startMin + len, dayIndex });
    } else {
      const endMin = Math.max(base.startMin + 15, Math.min(24 * 60, base.endMin + deltaMin));
      setDrag({ ...drag, moved: true, endMin });
    }
  };

  const onPointerUp = () => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (!d.moved) {
      onOpen(d.ev);
      return;
    }
    const day = days[d.dayIndex];
    onMove(d.ev, at(day, d.startMin), at(day, Math.min(d.endMin, 24 * 60 - 1)));
  };

  const nowMin = minutesOfDay(now);
  const nowVisible = nowMin >= g.first * 60 && nowMin < g.last * 60;

  return (
    <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      {/* Day headers and all-day row (sticky, inside the scroller so columns line up) */}
      <div className="sticky top-0 z-40 flex border-b border-line bg-void">
        <div className="w-16 shrink-0" />
        <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
          {days.map((d) => {
            const isToday = isoDate(d) === today;
            const dayAll = allDay.filter((e) => coversDay(e, d));
            return (
              <div key={isoDate(d)} className="flex min-w-0 flex-col border-l border-line">
                <div className="flex items-baseline gap-2.5 px-4 pt-3 pb-2">
                  <span className={isToday ? "text-bone" : "text-steel"}>{DAY_NAMES[d.getDay()]}</span>
                  <span className={`telemetry text-[28px] ${isToday ? "text-bone" : "text-steel"}`}>{d.getDate()}</span>
                  {isToday && <span aria-hidden="true" className="ml-auto size-[7px] self-center rounded-full bg-signal" />}
                </div>
                <div className="flex min-h-[30px] flex-col gap-px px-1.5 pb-1.5">
                  {dayAll.map((e) => (
                    <button
                      key={e.id}
                      onClick={() => onOpen(e)}
                      title={e.title}
                      className={`truncate border-l-2 px-2 py-0.5 text-left text-[12px] ${e.free ? "border-edge text-steel" : "border-steel bg-carbon text-soft"} hover:bg-graphite`}
                    >
                      {e.title}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Hour grid */}
      <div>
        <div className="relative flex" style={{ height: height + 1 }}>
          <div className="relative w-16 shrink-0">
            {hours.map((h) => (
              <span key={h} className="absolute right-3 -translate-y-1/2 font-mono text-[12px] text-dim" style={{ top: yOf(h * 60, g) }}>
                {h === g.first ? "" : `${String(h).padStart(2, "0")}:00`}
              </span>
            ))}
          </div>
          <div
            ref={cols}
            data-testid="calendar-grid"
            className="relative grid flex-1"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
          >
            {hours.map((h) => (
              <div key={h} aria-hidden="true" className={`pointer-events-none absolute right-0 left-0 border-t ${h === g.first ? "border-transparent" : "border-line"}`} style={{ top: yOf(h * 60, g) }} />
            ))}
            {days.map((d, di) => {
              const key = isoDate(d);
              const isToday = key === today;
              return (
                <div key={key} data-day={key} className="relative min-w-0 border-l border-line">
                  {perDay[di].map(({ item, col, cols: n }) => {
                    if (item.ghost) return <Ghost key={`g-${item.ghost.task_id}-${item.ghost.start}`} b={item.ghost} col={col} cols={n} g={g} />;
                    const ev = item.ev!;
                    const dragging = live && live.ev.id === ev.id && live.ev.start === ev.start;
                    if (dragging && live.moved && live.dayIndex !== di) return null;
                    const s = parseLocal(ev.start)!;
                    const e = parseLocal(ev.end)!;
                    const startMin = dragging && live.moved ? live.startMin : minutesOfDay(s);
                    const endMin = dragging && live.moved ? live.endMin : minutesOfDay(e) || 24 * 60;
                    return (
                      <EventBlock
                        key={`${ev.id}-${ev.start}`}
                        ev={ev}
                        top={yOf(startMin, g)}
                        height={((endMin - startMin) / 60) * g.hour}
                        col={dragging && live.moved ? 0 : col}
                        cols={dragging && live.moved ? 1 : n}
                        time={dragging && live.moved ? `${fmt(startMin)} – ${fmt(endMin)}` : `${timeOf(ev.start)} – ${timeOf(ev.end)}`}
                        live={isToday && s <= now && now < e}
                        past={e <= now}
                        dragging={!!dragging && live.moved}
                        onDown={(pe, mode) => onDown(pe, ev, mode, di)}
                        onOpen={() => onOpen(ev)}
                      />
                    );
                  })}
                  {/* An event being moved into this column from another day */}
                  {live && live.moved && live.dayIndex === di && isoDate(parseLocal(live.ev.start)!) !== key && (
                    <EventBlock
                      ev={live.ev}
                      top={yOf(live.startMin, g)}
                      height={((live.endMin - live.startMin) / 60) * g.hour}
                      col={0}
                      cols={1}
                      time={`${fmt(live.startMin)} – ${fmt(live.endMin)}`}
                      live={false}
                      past={false}
                      dragging
                      onDown={() => {}}
                      onOpen={() => {}}
                    />
                  )}
                  {drop && isoDate(drop.day) === key && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute right-1 left-1 z-20 flex flex-col gap-0.5 border border-signal bg-void/80 px-3 py-1.5"
                      style={{ top: yOf(drop.minutes, g) + 1, height: Math.max(22, (drop.length / 60) * g.hour - 2) }}
                    >
                      <span className="font-mono text-[12px] text-signal">
                        {fmt(drop.minutes)} – {fmt(drop.minutes + drop.length)}
                      </span>
                      <span className="truncate text-[13px]">{cleanTitle(drop.title)}</span>
                    </div>
                  )}
                  {isToday && nowVisible && (
                    <div aria-hidden="true" className="pointer-events-none absolute right-0 left-0 z-10 h-px bg-signal" style={{ top: yOf(nowMin, g) }}>
                      <span className="absolute -top-[3px] -left-[4px] size-[7px] rounded-full bg-signal" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function fmt(min: number): string {
  const m = Math.max(0, Math.min(24 * 60, min));
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function EventBlock({
  ev,
  top,
  height,
  col,
  cols,
  time,
  live,
  past,
  dragging,
  onDown,
  onOpen,
}: {
  ev: CalEvent;
  top: number;
  height: number;
  col: number;
  cols: number;
  time: string;
  live: boolean;
  past: boolean;
  dragging: boolean;
  onDown: (e: ReactPointerEvent, mode: "move" | "resize") => void;
  onOpen: () => void;
}) {
  const h = Math.max(22, height - 2);
  const compact = h < 46;
  const movable = ev.kind !== "legacy";
  const block = ev.kind !== "event";
  const rule = live ? "border-signal" : block ? (past ? "border-edge" : "border-bone") : "border-steel";
  const bg = dragging ? "bg-graphite" : block ? "bg-carbon" : "bg-[#0A0C0F]";
  const width = `calc((100% - 8px) / ${cols})`;
  const color = ev.color ? GOOGLE_COLORS[ev.color] : null;
  const meta = [ev.client, ev.location, ev.attendees.length > 1 ? `${ev.attendees.length} people` : null].filter(Boolean).join(" · ");
  return (
    <div
      role="button"
      tabIndex={0}
      data-event={ev.title}
      title={[ev.title, ev.location, ev.meet_url ? "Google Meet" : null, ev.kind === "event" ? "Click for the meeting note" : null].filter(Boolean).join("\n")}
      onPointerDown={(e) => (movable ? onDown(e, "move") : undefined)}
      onClick={() => !movable && onOpen()}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className={`absolute z-[5] flex overflow-hidden border-l-2 ${rule} ${bg} ${past && !live ? "text-steel" : "text-bone"} ${
        dragging ? "z-30 outline outline-1 outline-signal" : "hover:bg-graphite"
      } ${compact ? "flex-row items-center gap-3 px-3" : "flex-col gap-0.5 px-3 py-1.5"} ${movable ? "cursor-grab" : ""}`}
      style={{ top: top + 1, height: h, left: `calc(4px + ${col} * ${width})`, width: `calc(${width} - 2px)` }}
    >
      <span className={`flex items-center gap-2 overflow-hidden font-mono text-[12px] whitespace-nowrap text-steel ${compact ? "shrink-0" : ""}`}>
        {color && <span aria-hidden="true" className="inline-block size-[6px]" style={{ background: color }} />}
        {time}
        {ev.pending && <span className="text-dim" title="Not on Google yet; sent with the next sync">queued</span>}
      </span>
      <span className={`min-w-0 truncate ${compact ? "text-[13px]" : "text-[14px]"}`}>{cleanTitle(ev.title)}</span>
      {!compact && h >= 64 && meta && <span className="truncate text-[12px] text-steel">{meta}</span>}
      {!compact && h >= 84 && ev.meet_url && <span className="truncate text-[12px] text-steel">Meet · {ev.meet_url.replace("https://", "")}</span>}
      {movable && (
        <span
          aria-hidden="true"
          onPointerDown={(e) => onDown(e, "resize")}
          className="absolute right-0 bottom-0 left-0 h-[6px] cursor-ns-resize"
        />
      )}
    </div>
  );
}

function Ghost({ b, col, cols, g }: { b: ProposedBlock; col: number; cols: number; g: GridGeometry }) {
  const s = parseLocal(b.start)!;
  const top = yOf(minutesOfDay(s), g);
  const h = Math.max(22, (b.minutes / 60) * g.hour - 2);
  const width = `calc((100% - 8px) / ${cols})`;
  return (
    <div
      data-proposed={b.title}
      className={`pointer-events-none absolute z-[6] flex flex-col gap-0.5 overflow-hidden border border-dashed ${b.late ? "border-amber" : "border-bone/70"} bg-void/90 px-3 py-1.5`}
      style={{ top: top + 1, height: h, left: `calc(4px + ${col} * ${width})`, width: `calc(${width} - 2px)` }}
    >
      <span className="overflow-hidden font-mono text-[12px] whitespace-nowrap text-steel">
        {timeOf(b.start)} – {timeOf(b.end)}
        {b.parts > 1 && ` · ${b.part}/${b.parts}`}
      </span>
      <span className="truncate text-[13px]">{cleanTitle(b.title)}</span>
    </div>
  );
}

