// Pure date helpers for the calendar and timeline views of a database.
// Values are the vault's date strings: `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`
// (local time). Moving a value keeps its time of day.

const pad = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` of a local date. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local date of `YYYY-MM-DD` (noon, so DST never shifts the day). */
export function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
}

/** The day part of a stored value, or null when it is not a date. */
export function dayOf(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  if (!d) return day;
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: string, b: string): number {
  const x = parseDay(a);
  const y = parseDay(b);
  return x && y ? Math.round((y.getTime() - x.getTime()) / 86_400_000) : 0;
}

/** `value` moved to `day`, keeping a time of day (`T09:30`) if it had one. */
export function withDay(value: unknown, day: string): string {
  const time = typeof value === "string" ? /T\d{2}:\d{2}.*$/.exec(value)?.[0] ?? "" : "";
  return day + time;
}

/** Weeks (Monday first) covering the month of `year`/`month` (0-based), as days. */
export function monthGrid(year: number, month: number): string[][] {
  const first = new Date(year, month, 1, 12);
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - lead, 12);
  const weeks: string[][] = [];
  const d = new Date(start);
  do {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(isoDay(d));
      d.setDate(d.getDate() + 1);
    }
    weeks.push(week);
  } while (d.getMonth() === month && d.getFullYear() === year);
  return weeks;
}

export interface Span {
  id: string;
  start: string;
  /** Inclusive last day (equal to start for one-day items). */
  end: string;
}

/** The span of a row: start from `startKey`, end from `endKey` (never before the start). */
export function spanOf(values: Record<string, unknown>, startKey: string | undefined, endKey: string | undefined): { start: string; end: string } | null {
  const start = startKey ? dayOf(values[startKey]) : null;
  if (!start) return null;
  const end = endKey ? dayOf(values[endKey]) : null;
  return { start, end: end && end >= start ? end : start };
}

/** The visible range of a timeline: all spans and today, with a margin, at least `min` days. */
export function timelineRange(spans: Span[], today: string, min = 42): { start: string; days: number } {
  let lo = addDays(today, -7);
  let hi = addDays(today, 21);
  for (const s of spans) {
    if (s.start < lo) lo = addDays(s.start, -3);
    if (s.end > hi) hi = addDays(s.end, 7);
  }
  // Start on a Monday so the week ticks line up.
  const d = parseDay(lo)!;
  lo = addDays(lo, -((d.getDay() + 6) % 7));
  return { start: lo, days: Math.max(min, daysBetween(lo, hi) + 1) };
}

/**
 * A drag on a timeline bar: `mode` move shifts both ends, start / end
 * changes one end. The result never ends before it starts.
 */
export function dragSpan(span: { start: string; end: string }, mode: "move" | "start" | "end", delta: number): { start: string; end: string } {
  if (mode === "move") return { start: addDays(span.start, delta), end: addDays(span.end, delta) };
  if (mode === "start") {
    const start = addDays(span.start, delta);
    return { start: start > span.end ? span.end : start, end: span.end };
  }
  const end = addDays(span.end, delta);
  return { start: span.start, end: end < span.start ? span.start : end };
}
