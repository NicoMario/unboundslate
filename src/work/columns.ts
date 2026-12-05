// Pure helpers behind the task board (src/work/Board.tsx) (Trello / Jira style): which column a
// card belongs to for each grouping, the columns themselves, what a drag
// from one column to another changes, and the editable status columns.
// Vault board preferences carry the column layout. Older releases used localStorage.
import type { TaskInput, WorkItem } from "../lib/api";
import { statusLabel } from "../lib/format";
import { PRESETS } from "../board/model";
import { statusOf } from "./model";

export type GroupBy = "status" | "priority" | "client" | "assignee" | "tag" | "field";

export const GROUPS: { id: GroupBy; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "priority", label: "Priority" },
  { id: "client", label: "Client" },
  { id: "assignee", label: "Assignee" },
  { id: "tag", label: "Tag" },
  { id: "field", label: "Field" },
];

export interface StatusColumn {
  /** Status value written to the frontmatter. */
  key: string;
  label: string;
}

export interface BoardConfig {
  groupBy: GroupBy;
  /** Frontmatter key for `groupBy: "field"`. */
  field: string;
  /** Status columns in order (renamed, reordered, added). */
  columns: StatusColumn[];
}

export const DEFAULT_COLUMNS: StatusColumn[] = ["backlog", "todo", "in_progress", "review", "blocked"].map((key) => ({ key, label: statusLabel(key) }));
export const DEFAULT_CONFIG: BoardConfig = { groupBy: "status", field: "", columns: DEFAULT_COLUMNS };
export const NONE = "";
const KEY = "us-board";

export interface Column {
  key: string;
  label: string;
  /** False for the "no value" column of a grouping. */
  value: boolean;
}

/** Priority bands of the manual priority score, with the value a drop writes. */
export const BANDS = [
  { key: "urgent", label: "Urgent", min: 80, set: 90 },
  { key: "high", label: "High", min: 60, set: 70 },
  { key: "normal", label: "Normal", min: 40, set: 50 },
  { key: "low", label: "Low", min: 0, set: 20 },
];

export function band(score: number | null | undefined): string {
  if (score === null || score === undefined) return NONE;
  return BANDS.find((b) => score >= b.min)?.key ?? "low";
}

const norm = (s: string) => s.trim().toLowerCase();
const fieldText = (v: unknown) => (v === undefined || v === null || v === "" ? NONE : String(v));

/** Column keys of an item (a card can sit in several tag columns). */
export function groupKeys(i: WorkItem, cfg: BoardConfig): string[] {
  switch (cfg.groupBy) {
    case "status":
      return [i.done ? "done" : statusOf(i)];
    case "priority":
      return [band(i.task.priority_score)];
    case "client":
      return [i.task.client ?? NONE];
    case "assignee":
      return [i.assignee ?? NONE];
    case "tag":
      return i.task.tags.length ? i.task.tags.map(norm) : [NONE];
    case "field":
      return [fieldText(i.fields?.[cfg.field])];
  }
}

const noneLabel: Record<GroupBy, string> = {
  status: "To do",
  priority: "No priority",
  client: "Internal",
  assignee: "Unassigned",
  tag: "No tag",
  field: "Empty",
};

/** The columns for the items, in order; "no value" last. */
export function columnsFor(items: WorkItem[], cfg: BoardConfig, showDone: boolean): Column[] {
  const shown = items.filter((i) => showDone || !i.done);
  if (cfg.groupBy === "status") {
    const known = new Set(cfg.columns.map((c) => c.key));
    const found = [...new Set(shown.map((i) => groupKeys(i, cfg)[0]))].filter((s) => !known.has(s) && s !== "done");
    const cols = [...cfg.columns, ...found.map((key) => ({ key, label: statusLabel(key) }))]
      // An empty "blocked" column only takes room.
      .filter((c) => c.key !== "blocked" || shown.some((i) => statusOf(i) === "blocked"));
    if (showDone) cols.push({ key: "done", label: "Done" });
    return cols.map((c) => ({ ...c, value: true }));
  }
  if (cfg.groupBy === "priority") {
    const cols: Column[] = BANDS.map((b) => ({ key: b.key, label: b.label, value: true }));
    if (shown.some((i) => band(i.task.priority_score) === NONE)) cols.push({ key: NONE, label: noneLabel.priority, value: false });
    return cols;
  }
  const keys = [...new Set(shown.flatMap((i) => groupKeys(i, cfg)))];
  return keys
    .sort((a, b) => Number(a === NONE) - Number(b === NONE) || a.localeCompare(b))
    .map((key) => ({ key, label: key === NONE ? noneLabel[cfg.groupBy] : key, value: key !== NONE }));
}

export type MovePatch = { kind: "task"; patch: TaskInput; before: TaskInput } | { kind: "fields"; fields: Record<string, unknown> } | null;

/** What dropping a card from column `from` into column `to` changes. */
export function movePatch(i: WorkItem, cfg: BoardConfig, from: string, to: string): MovePatch {
  if (from === to) return null;
  switch (cfg.groupBy) {
    case "status":
      return { kind: "task", patch: { status: to || "todo" }, before: { status: i.task.status ?? "todo" } };
    case "priority": {
      const b = BANDS.find((x) => x.key === to);
      return { kind: "task", patch: { priority_score: b ? b.set : 0 }, before: { priority_score: i.task.priority_score ?? 0 } };
    }
    case "client":
      return { kind: "task", patch: { client: to }, before: { client: i.task.client ?? "" } };
    case "assignee":
      return { kind: "fields", fields: { assignee: to || null } };
    case "tag": {
      const tags = i.task.tags.filter((t) => norm(t) !== from);
      if (to && !tags.some((t) => norm(t) === to)) tags.push(to);
      return { kind: "task", patch: { tags }, before: { tags: i.task.tags } };
    }
    case "field": {
      if (!cfg.field) return null;
      const old = i.fields?.[cfg.field];
      // Keep numbers and booleans typed when the column came from such values.
      const typed = typeof old === "number" && to !== "" && Number.isFinite(Number(to)) ? Number(to) : to === "true" ? true : to === "false" ? false : to;
      return { kind: "fields", fields: { [cfg.field]: to === NONE ? null : typed } };
    }
  }
}

// ---------------------------------------------------------------------------
// Editable status columns

export function statusKey(label: string): string {
  return label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function addColumn(cfg: BoardConfig, label: string): BoardConfig {
  const key = statusKey(label);
  if (!key || key === "done" || cfg.columns.some((c) => c.key === key)) return cfg;
  return { ...cfg, columns: [...cfg.columns, { key, label: label.trim() }] };
}

export function renameColumn(cfg: BoardConfig, key: string, label: string): BoardConfig {
  if (!label.trim()) return cfg;
  return { ...cfg, columns: cfg.columns.map((c) => (c.key === key ? { ...c, label: label.trim() } : c)) };
}

export function moveColumn(cfg: BoardConfig, key: string, dir: -1 | 1): BoardConfig {
  const i = cfg.columns.findIndex((c) => c.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= cfg.columns.length) return cfg;
  const cols = [...cfg.columns];
  [cols[i], cols[j]] = [cols[j], cols[i]];
  return { ...cfg, columns: cols };
}

export function removeColumn(cfg: BoardConfig, key: string): BoardConfig {
  return { ...cfg, columns: cfg.columns.filter((c) => c.key !== key) };
}

export function normalizeColumns(value: unknown): BoardConfig {
  const raw = value as Partial<BoardConfig> | null;
  if (!raw || typeof raw !== "object") return DEFAULT_CONFIG;
  return {
    groupBy: GROUPS.find(g => g.id === raw.groupBy)?.id ?? "status",
    field: typeof raw.field === "string" ? raw.field : "",
    columns: Array.isArray(raw.columns) ? raw.columns.filter(c => typeof c?.key === "string" && typeof c.label === "string") : DEFAULT_COLUMNS,
  };
}

export function previousColumns(): BoardConfig | null {
  try {
    const saved = localStorage.getItem(KEY);
    return saved ? normalizeColumns(JSON.parse(saved)) : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------

const PALETTE = Object.values(PRESETS);

/** Stable colour of a tag (small square on cards). */
export function tagColor(tag: string): string {
  let h = 0;
  for (const c of norm(tag)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** Story points of a set of items (nulls count as 0). */
export function sumPoints(items: WorkItem[]): number {
  return items.reduce((s, i) => s + (i.story_points ?? 0), 0);
}
