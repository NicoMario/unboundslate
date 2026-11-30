// Pure helpers behind Board v4 (src/work/Board.tsx): the board filter,
// due chip states, swimlanes, the order of cards in a cell, what a drop or
// a keyboard move changes, and the quick-capture grammar on top of
// core/capture.rs. No React here, so it is unit-tested.
import type { TaskInput, WorkItem } from "../lib/api";
import { cleanTitle, issueNumber } from "../lib/format";
import { BANDS, band, groupKeys, movePatch, NONE, type BoardConfig, type Column } from "./columns";
import { NO_CLIENT } from "./model";
import { byRank, rankForDrop } from "./rank";

// ---------------------------------------------------------------------------
// Filter

export type DueFilter = "" | "overdue" | "soon" | "week" | "none";

export interface BoardFilter {
  text: string;
  assignee: string | null;
  tag: string | null;
  client: string | null;
  due: DueFilter;
  mine: boolean;
  /** Only cards of this cycle (`cycle:` value), see cycles.ts. */
  cycle?: string | null;
  /** Non-matching cards are dimmed (default) or hidden. */
  hide: boolean;
}

export const EMPTY_BOARD_FILTER: BoardFilter = { text: "", assignee: null, tag: null, client: null, due: "", mine: false, hide: false };

export function filterActive(f: BoardFilter): boolean {
  return !!(f.text.trim() || f.assignee !== null || f.tag || f.client || f.due || f.mine || f.cycle);
}

const low = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Whether `assignee` names `me` (full name, first name, handle or initials). */
export function isMe(assignee: string | null | undefined, me: string): boolean {
  const a = low(assignee);
  const m = low(me);
  if (!a || !m) return false;
  if (a === m) return true;
  const first = m.split(/[\s._@-]+/)[0];
  return a === first || a.split(/[\s._@-]+/)[0] === first || a === initials(me).toLowerCase();
}

export function matchesBoard(i: WorkItem, f: BoardFilter, me = ""): boolean {
  const q = low(f.text);
  if (q) {
    const hay = [i.task.title, i.task.id, i.task.path, cardKey(i), i.checkbox?.note_title, i.checkbox?.note_path, i.task.client ?? "", i.task.project ?? "", i.assignee ?? "", ...i.task.tags].map(low);
    if (!q.split(/\s+/).every((w) => hay.some((h) => h.includes(w)))) return false;
  }
  if (f.assignee !== null && low(i.assignee) !== low(f.assignee === NONE ? "" : f.assignee)) return false;
  if (f.tag && !i.task.tags.some((t) => low(t) === low(f.tag))) return false;
  if (f.client && low(i.task.client ?? NO_CLIENT) !== low(f.client)) return false;
  if (f.mine && !isMe(i.assignee, me)) return false;
  if (f.cycle && i.fields?.cycle !== f.cycle) return false;
  const d = i.days_until_due;
  if (f.due === "overdue" && !(d !== null && d < 0 && !i.done)) return false;
  if (f.due === "soon" && !(d !== null && d >= 0 && d <= 1 && !i.done)) return false;
  if (f.due === "week" && !(d !== null && d <= 7 && !i.done)) return false;
  if (f.due === "none" && i.task.due_date) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Card front

export type DueTone = "alert" | "amber" | "verified" | "steel";

/** The due chip: overdue red, due within a day amber, done green. */
export function dueTone(i: WorkItem): DueTone | null {
  if (!i.task.due_date) return null;
  if (i.done) return "verified";
  const d = i.days_until_due;
  if (d !== null && d < 0) return "alert";
  if (d !== null && d <= 1) return "amber";
  return "steel";
}

export function initials(name: string): string {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
}

/** Short key on the card: the GitHub issue number, else the type of a non-task. */
export function cardKey(i: WorkItem): string {
  const n = issueNumber(i.task);
  if (n) return `#${n}`;
  if (i.checkbox) return "Note";
  if (i.milestone) return "Milestone";
  const t = i.task.node_type;
  return t === "task" ? "" : t.charAt(0).toUpperCase() + t.slice(1);
}

// ---------------------------------------------------------------------------
// Swimlanes

export type LaneBy = "none" | "client" | "assignee" | "parent" | "priority";

export const LANES: { id: LaneBy; label: string }[] = [
  { id: "none", label: "None" },
  { id: "client", label: "Client" },
  { id: "assignee", label: "Assignee" },
  { id: "parent", label: "Epic" },
  { id: "priority", label: "Priority" },
];

export const NO_LANE = "";

export function laneKey(i: WorkItem, by: LaneBy): string {
  switch (by) {
    case "none":
      return NO_LANE;
    case "client":
      return i.task.client ?? NO_LANE;
    case "assignee":
      return i.assignee ?? NO_LANE;
    case "parent":
      return i.parent ?? NO_LANE;
    case "priority":
      return band(i.task.priority_score);
  }
}

export function laneLabel(key: string, by: LaneBy, titleOf: (id: string) => string): string {
  if (by === "none") return "";
  if (key === NO_LANE) return { client: "Internal", assignee: "Unassigned", parent: "No epic", priority: "No priority", none: "" }[by];
  if (by === "parent") return cleanTitle(titleOf(key) || key);
  if (by === "priority") return BANDS.find((b) => b.key === key)?.label ?? key;
  return key;
}

/** Lane keys in display order: priority bands top-down, names A–Z, the empty lane last. */
export function laneKeys(items: WorkItem[], by: LaneBy, titleOf: (id: string) => string): string[] {
  if (by === "none") return [NO_LANE];
  const keys = [...new Set(items.map((i) => laneKey(i, by)))];
  const order = (k: string) => (by === "priority" ? BANDS.findIndex((b) => b.key === k) : 0);
  return keys.sort(
    (a, b) =>
      Number(a === NO_LANE) - Number(b === NO_LANE) || order(a) - order(b) || laneLabel(a, by, titleOf).localeCompare(laneLabel(b, by, titleOf)),
  );
}

// ---------------------------------------------------------------------------
// Cells and moves

/** The cards of one column (and lane), in board order. */
export function cellCards(items: WorkItem[], cfg: BoardConfig, col: string, lanes: LaneBy, lane: string): WorkItem[] {
  return items.filter((i) => groupKeys(i, cfg).includes(col) && (lanes === "none" || laneKey(i, lanes) === lane)).sort(byRank);
}

/** One write the board makes: a task patch and/or free frontmatter fields, with their inverses. */
export interface Change {
  item: WorkItem;
  task?: TaskInput;
  taskBefore?: TaskInput;
  fields?: Record<string, unknown>;
  fieldsBefore?: Record<string, unknown>;
}

function fieldBefore(i: WorkItem, k: string): unknown {
  if (k === "assignee") return i.assignee ?? null;
  return i.fields?.[k] ?? null;
}

/** Turn a column/lane move into a Change; `null` when nothing changes. */
export function moveChange(
  i: WorkItem,
  cfg: BoardConfig,
  from: string,
  to: string,
  opts: { lanes?: LaneBy; fromLane?: string; toLane?: string; rank?: string | null } = {},
): Change | null {
  const c: Change = { item: i };
  const p = movePatch(i, cfg, from, to);
  if (p?.kind === "task") {
    c.task = { ...p.patch };
    c.taskBefore = { ...p.before };
  } else if (p?.kind === "fields") {
    c.fields = { ...p.fields };
  }
  const { lanes = "none", fromLane, toLane } = opts;
  if (lanes !== "none" && lanes !== "parent" && toLane !== undefined && fromLane !== toLane) {
    if (lanes === "client") {
      c.task = { ...c.task, client: toLane };
      c.taskBefore = { ...c.taskBefore, client: i.task.client ?? "" };
    } else if (lanes === "assignee") {
      c.fields = { ...c.fields, assignee: toLane || null };
    } else if (lanes === "priority") {
      const b = BANDS.find((x) => x.key === toLane);
      c.task = { ...c.task, priority_score: b ? b.set : 0 };
      c.taskBefore = { ...c.taskBefore, priority_score: i.task.priority_score ?? 0 };
    }
  }
  if (opts.rank) c.fields = { ...c.fields, rank: opts.rank };
  if (c.fields) c.fieldsBefore = Object.fromEntries(Object.keys(c.fields).map((k) => [k, fieldBefore(i, k)]));
  return c.task || c.fields ? c : null;
}

/** Rank to write when `item` lands at `index` of `cell` (the cell without the item). */
export function dropRank(item: WorkItem, cell: WorkItem[], index: number): string | null {
  const rest = cell.filter((x) => x.task.id !== item.task.id);
  return rankForDrop(item, rest[index - 1], rest[index]);
}

/** What the item looks like after a change (the optimistic UI). */
export function applyChange(i: WorkItem, c: Pick<Change, "task" | "fields">): WorkItem {
  let next: WorkItem = i;
  if (c.task) {
    const t = Object.fromEntries(Object.entries(c.task).filter(([k, v]) => k !== "id" && v !== undefined));
    if ("due_date" in t && t.due_date === "") t.due_date = null;
    if ("priority_score" in t && t.priority_score === 0) t.priority_score = null;
    next = { ...next, task: { ...next.task, ...t } };
    if (typeof c.task.status === "string") next.done = ["done", "closed", "cancelled", "canceled"].includes(c.task.status);
    if (typeof c.task.story_points === "number") next.story_points = c.task.story_points < 0 ? null : c.task.story_points;
  }
  if (c.fields) {
    const fields = { ...(next.fields ?? {}) } as Record<string, string | number | boolean>;
    for (const [k, v] of Object.entries(c.fields)) {
      if (v === null || v === undefined || v === "") delete fields[k];
      else fields[k] = v as string | number | boolean;
    }
    next = { ...next, fields };
    if ("assignee" in c.fields) next.assignee = (c.fields.assignee as string | null) || null;
  }
  return next;
}

/** The neighbouring column of a card for `,` / `.`. */
export function neighbourColumn(cols: Column[], col: string, dir: -1 | 1): Column | null {
  const k = cols.findIndex((c) => c.key === col);
  const j = k + dir;
  return k < 0 || j < 0 || j >= cols.length ? null : cols[j];
}

// ---------------------------------------------------------------------------
// Quick capture on the board

export interface ComposerTokens {
  /** Text for core/capture.rs (dates, durations, @client, #tag, !priority). */
  text: string;
  /** `@name` that is a known assignee and not a client. */
  assignee: string | null;
}

const WEEK = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/**
 * Board composer tokens on top of the capture grammar: `^date` (`^fri`,
 * `^tomorrow`, `^12-01`, `^2026-12-01`) becomes a due phrase, and `@name`
 * of a known assignee assigns instead of naming a client.
 */
export function composerTokens(raw: string, people: string[], clients: string[]): ComposerTokens {
  let assignee: string | null = null;
  const isClient = (n: string) => clients.some((c) => low(c) === low(n) || low(c).startsWith(low(n)));
  let text = raw.replace(/(^|\s)@([\p{L}0-9._-]+)/gu, (m, pre: string, name: string) => {
    const hit = people.find((p) => low(p) === low(name));
    if (hit && !isClient(name) && !assignee) {
      assignee = hit;
      return pre;
    }
    return m;
  });
  text = text.replace(/(^|\s)\^([\p{L}0-9.-]+)/gu, (_m, pre: string, d: string) => {
    const w = d.toLowerCase();
    if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return `${pre}due ${w}`;
    if (/^\d{1,2}-\d{1,2}$/.test(w)) {
      const [m, day] = w.split("-");
      return `${pre}due ${day}.${m}.`;
    }
    if (WEEK.some((x) => w.startsWith(x))) return `${pre}due ${w}`;
    return `${pre}${w}`;
  });
  return { text: text.replace(/\s+/g, " ").trim(), assignee };
}

/** Lines of a paste that become one card each (bullets and checkboxes stripped). */
export function pasteLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "").trim())
    .filter(Boolean);
}

/** A `- [ ]` line for the inbox note (Dataview field for the due date, no emoji). */
export function checkboxLine(c: { title: string; due_date: string | null; tags: string[] }, assignee: string | null): string {
  const parts = [c.title.trim()];
  if (assignee) parts.push(`[assignee:: ${assignee}]`);
  if (c.due_date) parts.push(`[due:: ${c.due_date.slice(0, 10)}]`);
  for (const t of c.tags) parts.push(`#${t}`);
  return parts.join(" ");
}

/** Values a new card inherits from its column and lane. */
export function inherited(cfg: BoardConfig, col: string, lanes: LaneBy, lane: string): { task: TaskInput; fields: Record<string, unknown> } {
  const task: TaskInput = {};
  const fields: Record<string, unknown> = {};
  const apply = (by: string, key: string) => {
    if (key === NONE && by !== "status") return;
    if (by === "status") task.status = key || "todo";
    else if (by === "priority") task.priority_score = BANDS.find((b) => b.key === key)?.set;
    else if (by === "client") task.client = key;
    else if (by === "assignee") fields.assignee = key;
    else if (by === "tag") task.tags = [key];
    else if (by === "field" && cfg.field) fields[cfg.field] = key;
  };
  apply(cfg.groupBy, col);
  if (lanes !== "none" && lanes !== "parent") apply(lanes, lane);
  if (task.status === "done") task.status = "done";
  return { task, fields };
}

// ---------------------------------------------------------------------------
// Optimistic overlay (src/work/workStore.ts)

export type OverlayPatch = Pick<Change, "task" | "fields">;

/** The work items with every pending change applied, plus cards being created. */
export function withOverlay(work: WorkItem[], o: { pending: Record<string, { patches: OverlayPatch[] }>; added: WorkItem[] }): WorkItem[] {
  const ids = new Set(work.map((w) => w.task.id));
  const out = work.map((w) => {
    const p = o.pending[w.task.id];
    return p ? p.patches.reduce(applyChange, w) : w;
  });
  return [...out, ...o.added.filter((a) => !ids.has(a.task.id))];
}
