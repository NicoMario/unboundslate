// Cycles (Linear-style two-week iterations) as plain vault files: a cycle is
// a Markdown note in `cycles/` whose file name carries its start date
// (`cycles/2026-11-23.md`); it lasts 14 days. A task belongs to a cycle
// through `cycle: 2026-11-23` in its frontmatter. Rollover moves the open
// tasks of an ended cycle into the current one as one reviewed change.
import type { NodeSummary, WorkItem } from "../lib/api";
import type { Change } from "./boardModel";

export const CYCLE_DAYS = 14;

export interface Cycle {
  /** `YYYY-MM-DD`, also the value of `cycle:` on tasks. */
  key: string;
  start: Date;
  /** Exclusive. */
  end: Date;
  node: NodeSummary;
}

const day = (s: string) => new Date(`${s}T00:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function cyclesFrom(nodes: NodeSummary[]): Cycle[] {
  const out: Cycle[] = [];
  for (const n of nodes) {
    const m = /(?:^|\/)cycles\/[^/]*?(\d{4}-\d{2}-\d{2})[^/]*\.md$/i.exec(n.path);
    if (!m || n.kind !== "markdown") continue;
    const start = day(m[1]);
    if (Number.isNaN(start.getTime())) continue;
    const end = new Date(start);
    end.setDate(end.getDate() + CYCLE_DAYS);
    out.push({ key: m[1], start, end, node: n });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export function currentCycle(cycles: Cycle[], now: Date): Cycle | null {
  return cycles.find((c) => c.start <= now && now < c.end) ?? null;
}

/** Start date of a new cycle: this week's Monday. */
export function nextCycleStart(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return iso(d);
}

export function cycleOf(i: WorkItem): string | null {
  const c = i.fields?.cycle;
  return typeof c === "string" && c ? c : null;
}

export function cycleLabel(c: Cycle): string {
  const last = new Date(c.end);
  last.setDate(last.getDate() - 1);
  const f = (d: Date) => `${d.getDate()} ${d.toLocaleString("en", { month: "short" })}`;
  return `${f(c.start)} – ${f(last)}`;
}

/** Open tasks of ended cycles, to move into `to` (a dry run: nothing is written here). */
export function rollover(items: WorkItem[], cycles: Cycle[], to: Cycle): Change[] {
  const ended = new Set(cycles.filter((c) => c.end <= to.start).map((c) => c.key));
  return items
    .filter((i) => !i.done && !i.checkbox && ended.has(cycleOf(i) ?? ""))
    .map((i) => ({ item: i, fields: { cycle: to.key }, fieldsBefore: { cycle: cycleOf(i) } }));
}
