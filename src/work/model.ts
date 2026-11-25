// Pure helpers behind the Work views: hierarchy with roll-ups, filters,
// sorting and the priority matrix. No React here, so it is unit-tested.
import type { WorkItem } from "../lib/api";

export const NO_CLIENT = "(no client)";

export interface TreeNode {
  item: WorkItem;
  children: TreeNode[];
  depth: number;
  /** Done / total leaf items below (the item itself when it has no children). */
  progress: { done: number; total: number };
  /** Earliest start and latest end of the open items below (summary bar). */
  span: { start: string; end: string } | null;
  /** Story points: the item's own, or the sum of its children's when it has none. */
  points: { done: number; total: number };
}

export interface ClientGroup {
  client: string;
  roots: TreeNode[];
}

const byPlan = (a: WorkItem, b: WorkItem) =>
  Number(a.done) - Number(b.done) ||
  (a.schedule?.start ?? "9999").localeCompare(b.schedule?.start ?? "9999") ||
  b.effective_score - a.effective_score ||
  a.task.title.localeCompare(b.task.title);

/** Hierarchy (parent relations), grouped by client. Done items are kept for progress. */
export function buildTree(items: WorkItem[]): ClientGroup[] {
  const ids = new Set(items.map((i) => i.task.id));
  const kids = new Map<string, WorkItem[]>();
  for (const i of items) if (i.parent && ids.has(i.parent) && i.parent !== i.task.id) kids.set(i.parent, [...(kids.get(i.parent) ?? []), i]);

  const build = (item: WorkItem, depth: number, seen: Set<string>): TreeNode => {
    const next = new Set(seen).add(item.task.id);
    const children = (kids.get(item.task.id) ?? []).filter((c) => !next.has(c.task.id)).sort(byPlan).map((c) => build(c, depth + 1, next));
    const progress = children.length
      ? children.reduce((acc, c) => ({ done: acc.done + c.progress.done, total: acc.total + c.progress.total }), { done: 0, total: 0 })
      : { done: item.done ? 1 : 0, total: 1 };
    const spans = [
      // A parent's own bar counts only when it carries its own estimate.
      ...(item.schedule && (!children.length || item.task.duration_minutes) ? [{ start: item.schedule.start, end: item.schedule.end }] : []),
      ...children.map((c) => c.span).filter((s): s is { start: string; end: string } => !!s),
    ];
    const span = spans.length
      ? { start: spans.map((s) => s.start).sort()[0], end: spans.map((s) => s.end).sort().at(-1)! }
      : item.schedule
        ? { start: item.schedule.start, end: item.schedule.end }
        : null;
    const own = item.story_points ?? 0;
    const below = children.reduce((acc, c) => ({ done: acc.done + c.points.done, total: acc.total + c.points.total }), { done: 0, total: 0 });
    // An item's own estimate wins (a story with subtasks); otherwise its children add up (an epic).
    const points = own > 0 || !below.total ? { done: item.done ? own : 0, total: own } : below;
    return { item, children, depth, progress, span, points };
  };

  const roots = items.filter((i) => !i.parent || !ids.has(i.parent) || i.parent === i.task.id).sort(byPlan);
  const groups = new Map<string, TreeNode[]>();
  for (const r of roots) {
    const c = r.task.client ?? NO_CLIENT;
    groups.set(c, [...(groups.get(c) ?? []), build(r, 0, new Set())]);
  }
  return [...groups.entries()]
    .map(([client, rs]) => ({ client, roots: rs }))
    .sort((a, b) => Number(a.client === NO_CLIENT) - Number(b.client === NO_CLIENT) || a.client.localeCompare(b.client));
}

/** Visible rows in order, honouring collapsed nodes and the done filter. */
export function flatten(nodes: TreeNode[], collapsed: Set<string>, showDone: boolean): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (n: TreeNode) => {
    if (!showDone && n.item.done) return;
    out.push(n);
    if (!collapsed.has(n.item.task.id)) n.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

// ---------------------------------------------------------------------------

export type Flag = "overdue" | "critical" | "blocked" | "unscheduled";

export interface Filter {
  text: string;
  statuses: string[];
  flags: Flag[];
}

export const EMPTY_FILTER: Filter = { text: "", statuses: [], flags: [] };

export function statusOf(i: WorkItem): string {
  const s = i.task.status ?? "todo";
  return s === "in_review" ? "review" : s;
}

export function matches(i: WorkItem, f: Filter): boolean {
  const q = f.text.trim().toLowerCase();
  if (q && ![i.task.title, i.task.client ?? "", i.task.project ?? "", ...i.task.tags].some((s) => s.toLowerCase().includes(q))) return false;
  if (f.statuses.length && !f.statuses.includes(statusOf(i))) return false;
  for (const flag of f.flags) {
    if (flag === "overdue" && !((i.days_until_due ?? 0) < 0 && !i.done)) return false;
    if (flag === "critical" && !i.schedule?.critical) return false;
    if (flag === "blocked" && !i.blocked_by.length) return false;
    if (flag === "unscheduled" && (i.task.due_date || i.start_date)) return false;
  }
  return true;
}

export type SortKey = "score" | "title" | "due" | "start" | "slack" | "status" | "points";

export function sortItems(items: WorkItem[], key: SortKey, desc: boolean): WorkItem[] {
  const val = (i: WorkItem): string | number => {
    switch (key) {
      case "score":
        return i.effective_score;
      case "title":
        return i.task.title.toLowerCase();
      case "due":
        return i.task.due_date ?? "9999";
      case "start":
        return i.schedule?.start ?? i.start_date ?? "9999";
      case "slack":
        return i.schedule?.slack ?? Number.MAX_SAFE_INTEGER;
      case "status":
        return statusOf(i);
      case "points":
        return i.story_points ?? -1;
    }
  };
  const sorted = [...items].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    return typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
  });
  return desc ? sorted.reverse() : sorted;
}

// ---------------------------------------------------------------------------

/**
 * Priority matrix: urgency is the deadline component of the score, importance
 * blends the manual priority with the client tier. Both 0–100.
 */
export function matrixPoint(i: WorkItem): { urgency: number; importance: number } {
  return {
    urgency: i.breakdown.deadline,
    importance: Math.round(0.6 * i.breakdown.manual + 0.4 * i.breakdown.client_tier),
  };
}

export type Quadrant = "now" | "plan" | "fit" | "later";

export function quadrant(p: { urgency: number; importance: number }): Quadrant {
  const urgent = p.urgency >= 50;
  const important = p.importance >= 60;
  return urgent && important ? "now" : important ? "plan" : urgent ? "fit" : "later";
}

export const QUADRANT_LABEL: Record<Quadrant, string> = {
  now: "Do now",
  plan: "Plan",
  fit: "Fit in",
  later: "Later",
};

// ---------------------------------------------------------------------------

/** WIP limits per status column, kept per vault in localStorage. */
export const DEFAULT_WIP: Record<string, number> = { in_progress: 3, review: 2 };
