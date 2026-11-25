// Date, time and label helpers. All dates are local; vault dates are
// `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM` without a zone.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const pad = (n: number) => String(n).padStart(2, "0");

export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse `YYYY-MM-DD[THH:MM]` as local time. */
export function parseLocal(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86_400_000);
}

export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const timeOf = (s: string) => s.slice(11, 16);

/** `28 Nov` */
export function shortDate(s: string | null | undefined): string {
  const d = parseLocal(s);
  return d ? `${pad(d.getDate())} ${MONTHS[d.getMonth()]}` : "";
}

/** `Tue 25 Nov · 08:10` */
export function clockLabel(d: Date): string {
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} · ${hhmm(d)}`;
}

/** `Tuesday 25 November` style, short month. */
export function dayLabel(d: Date): string {
  return `${DAYS_LONG[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Relative due phrase: `Due today`, `Due Friday`, `Due 12 Dec`, `Overdue by 2 days`. */
export function duePhrase(days: number | null, due: string | null): string | null {
  if (days === null || !due) return null;
  if (days < 0) return `Overdue by ${-days} ${-days === 1 ? "day" : "days"}`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  const d = parseLocal(due);
  if (d && days < 7) return `Due ${DAYS_LONG[d.getDay()]}`;
  return `Due ${shortDate(due)}`;
}

export function daysLabel(days: number | null): string {
  if (days === null) return "";
  if (days === 0) return "today";
  if (days < 0) return `${-days} d late`;
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Minutes as `50 min` / `2.5 h`. Returns [value, unit]. */
export function duration(minutes: number): [string, string] {
  if (minutes < 60) return [String(Math.max(0, Math.round(minutes))), "min"];
  const h = minutes / 60;
  return [Number.isInteger(h) ? String(h) : h.toFixed(1), "h"];
}

const STATUS_LABEL: Record<string, string> = {
  backlog: "Backlog",
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  in_review: "Review",
  blocked: "Blocked",
  done: "Done",
};

export function statusLabel(status: string | null | undefined): string {
  if (!status) return "To do";
  return STATUS_LABEL[status] ?? status.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** GitHub issue or PR number of a task, if it is linked to one. */
export function issueNumber(node: { github_issue_url: string | null }): string | null {
  return /\/(?:issues|pull)\/(\d+)/.exec(node.github_issue_url ?? "")?.[1] ?? null;
}

/** Drop a leading `GH-142 ` style issue key from a title for display. */
export function cleanTitle(title: string): string {
  return title.replace(/^(?:GH|gh)-\d+\s+/, "");
}

const LINK_KIND: Record<string, string> = {
  link: "",
  embed: "embeds",
  "relation:parent": "part of",
  "relation:blocks": "blocks",
  "relation:blocked_by": "blocked by",
  "relation:related": "related",
  canvas_card: "on canvas",
  canvas_file: "on canvas",
};

/** Plain label for a link kind from the index (`relation:parent` → `part of`). */
export function linkLabel(kind: string): string {
  return LINK_KIND[kind] ?? kind.replace(/^relation:/, "").replace(/_/g, " ");
}
