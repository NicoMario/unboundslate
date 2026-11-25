// Pure geometry and date helpers of the Calendar screen (tested in calendarModel.test.ts).
import { addDays, isoDate, pad, parseLocal, startOfDay } from "./format";

export type CalView = "day" | "week";

/** Monday of the week that contains `d`. */
export function weekStart(d: Date): Date {
  const s = startOfDay(d);
  return addDays(s, -((s.getDay() + 6) % 7));
}

/** The days shown: one, or Monday to Friday (plus weekend days that have events). */
export function visibleDays(anchor: Date, view: CalView, weekendWithEvents: number[] = []): Date[] {
  if (view === "day") return [startOfDay(anchor)];
  const mon = weekStart(anchor);
  const days = [0, 1, 2, 3, 4].map((i) => addDays(mon, i));
  for (const i of [5, 6]) if (weekendWithEvents.includes(i)) days.push(addDays(mon, i));
  return days;
}

export function localStamp(d: Date): string {
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();

export function snap(minutes: number, step = 15): number {
  return Math.round(minutes / step) * step;
}

export interface GridGeometry {
  /** First hour shown. */
  first: number;
  /** Last hour shown (exclusive end of the grid). */
  last: number;
  /** Pixels per hour. */
  hour: number;
}

export function yOf(minutes: number, g: GridGeometry): number {
  return ((minutes - g.first * 60) / 60) * g.hour;
}

/** Minutes of the day at a y offset inside the grid, snapped and clamped. */
export function minutesAt(y: number, g: GridGeometry, step = 15): number {
  const m = snap(g.first * 60 + (y / g.hour) * 60, step);
  return Math.max(g.first * 60, Math.min(g.last * 60, m));
}

/** `day` at `minutes` as a local stamp. */
export function at(day: Date, minutes: number): string {
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60);
  return localStamp(d);
}

export interface Placed<T> {
  item: T;
  col: number;
  cols: number;
}

/** Side-by-side columns for overlapping items of one day (greedy, like Google Calendar). */
export function layoutColumns<T extends { start: string; end: string }>(items: T[]): Placed<T>[] {
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const out: Placed<T>[] = [];
  let group: Placed<T>[] = [];
  let groupEnd = "";
  const flush = () => {
    const cols = Math.max(1, ...group.map((p) => p.col + 1));
    for (const p of group) p.cols = cols;
    out.push(...group);
    group = [];
  };
  for (const item of sorted) {
    if (group.length && item.start >= groupEnd) flush();
    const taken = new Set(group.filter((p) => p.item.end > item.start).map((p) => p.col));
    let col = 0;
    while (taken.has(col)) col++;
    group.push({ item, col, cols: 1 });
    if (item.end > groupEnd || group.length === 1) groupEnd = item.end > groupEnd ? item.end : groupEnd;
  }
  if (group.length) flush();
  return out;
}

/** Hours between two local stamps. */
export function hoursBetween(a: string, b: string): number {
  const s = parseLocal(a);
  const e = parseLocal(b);
  return s && e ? (e.getTime() - s.getTime()) / 3_600_000 : 0;
}

/** Days an all-day event covers among `days` (inclusive end). */
export function coversDay(ev: { start: string; end: string }, day: Date): boolean {
  const d = isoDate(day);
  return ev.start.slice(0, 10) <= d && d <= ev.end.slice(0, 10);
}

/** ISO week number (for the "Week 48" title). */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y.getTime()) / 86_400_000 + 1) / 7);
}
