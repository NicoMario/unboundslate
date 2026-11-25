// The command planner: turns one sentence into a reviewable plan (steps,
// conflicts, consequences). Nothing runs until the user presses Run.
//
// The capture rules (dates, durations, clients, priorities, tags) exist twice:
// here for instant feedback while typing, and in Rust (core/capture.rs) for
// the ⌥Space window and the `quick_capture` MCP tool. Both must pass the same
// cases in src-tauri/tests/capture-cases.json (see capture.test.ts).
import type { ClientInfo, PrioritizedTask, TaskInput } from "./api";
import { addDays, isoDate, parseLocal, shortDate, startOfDay, statusLabel } from "./format";

export type Screen = "today" | "work" | "knowledge" | "canvas" | "calendar" | "agents";
export type AppAction =
  | "open_vault"
  | "open_demo"
  | "import_obsidian"
  | "import_onenote"
  | "rescan"
  | "github_sync"
  | "quick_capture"
  // --- import ---
  | "import"
  | "import_trello"
  | "import_jira"
  | "import_miro"
  | "import_mural"
  | "import_ics"
  | "import_notion";

export type Step =
  | { op: "create_task"; input: TaskInput; label: string; detail: string; target: string }
  | { op: "set_status"; id: string; title: string; from: string | null; to: string; label: string; detail: string; target: string };

export interface PlanNote {
  tone: "ok" | "warn" | "info";
  text: string;
}

export type Intent =
  | { kind: "empty" }
  | { kind: "navigate"; screen: Screen; label: string }
  | { kind: "open"; query: string }
  | { kind: "search"; query: string }
  | { kind: "app"; action: AppAction; label: string }
  | { kind: "plan"; steps: Step[]; notes: PlanNote[] };

export interface PlannerContext {
  clients: ClientInfo[];
  tasks: PrioritizedTask[];
  /** Current client scope, used when the sentence names no client. */
  scope: string | null;
  now: Date;
}

const SCREENS: Record<string, Screen> = {
  today: "today",
  work: "work",
  tasks: "work",
  knowledge: "knowledge",
  notes: "knowledge",
  docs: "knowledge",
  canvas: "canvas",
  canvases: "canvas",
  whiteboard: "canvas",
  calendar: "calendar",
  agents: "agents",
  mcp: "agents",
};

const APP_ACTIONS: [RegExp, AppAction, string][] = [
  [/^open (?:a |another )?vault$/, "open_vault", "Open another vault folder"],
  [/^(?:open )?demo(?: vault)?$/, "open_demo", "Open the demo vault"],
  [/^import obsidian$/, "import_obsidian", "Import an Obsidian vault"],
  [/^import onenote$/, "import_onenote", "Import a OneNote export"],
  [/^(?:rescan|re-?index)(?: vault)?$/, "rescan", "Re-index the vault"],
  [/^(?:sync github|github sync|sync issues|github)$/, "github_sync", "Sync GitHub issues now"],
  [/^(?:quick capture|capture window)$/, "quick_capture", "Open quick capture (⌥Space)"],
  // --- import ---
  [/^import trello(?: board)?$/, "import_trello", "Import a Trello board: preview, then run"],
  [/^import jira(?: issues)?$/, "import_jira", "Import Jira issues: preview, then run"],
  [/^import miro(?: board)?$/, "import_miro", "Import a Miro board as a canvas"],
  [/^import mural$/, "import_mural", "Import a mural as a canvas"],
  [/^import (?:ics|calendar|ical|an? ics(?: file)?)$/, "import_ics", "Import a calendar (.ics) as events and time blocks"],
  [/^import notion(?: export)?$/, "import_notion", "Import a Notion export: pages and databases"],
  [/^import(?: from)?(?: ?(?:\.\.\.|…))?$/, "import", "Import from Trello, Jira, Miro, Mural, a calendar or Notion"],
];

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const STATUS_WORDS: Record<string, string> = {
  done: "done",
  finished: "done",
  complete: "done",
  "to do": "todo",
  todo: "todo",
  backlog: "backlog",
  "in progress": "in_progress",
  progress: "in_progress",
  started: "in_progress",
  review: "review",
  blocked: "blocked",
};

const QUESTION = /^(\?|what|which|where|who|why|how|when|find|search|show me)\b/i;

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Best open task for a loose reference ("webhook", "142", "Deploy EU"). */
export function matchTask(ref: string, tasks: PrioritizedTask[]): PrioritizedTask | null {
  const q = norm(ref).replace(/^(the|my)\s+/, "").replace(/\s+(task|block)$/, "");
  if (!q) return null;
  const scored = tasks
    .map((t) => {
      const title = norm(t.task.title);
      const issue = /\/(?:issues|pull)\/(\d+)/.exec(t.task.github_issue_url ?? "")?.[1];
      let s = 0;
      if (title === q || t.task.id === q) s = 100;
      else if (issue && (q === issue || q === `#${issue}` || q === `gh-${issue}`)) s = 95;
      else if (title.includes(q)) s = 80 - Math.min(30, title.length - q.length);
      else {
        const words = q.split(" ").filter((w) => w.length > 2);
        const hits = words.filter((w) => title.includes(w)).length;
        if (words.length && hits === words.length) s = 50;
        else if (hits) s = 20 * hits;
      }
      return { t, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.t.effective_score - a.t.effective_score);
  return scored[0]?.t ?? null;
}

interface Extracted {
  rest: string;
  due?: string;
  minutes?: number;
  client?: string;
  unknownClient?: string;
  priority?: number;
  tags: string[];
}

/** The next occurrence of a weekday (0 = Sunday), never today. */
function nextWeekday(now: Date, day: number): Date {
  const today = startOfDay(now);
  const delta = (day - today.getDay() + 7) % 7 || 7;
  return addDays(today, delta);
}

/** Monday of the week that contains `d`. */
function weekStart(d: Date): number {
  return addDays(startOfDay(d), -((d.getDay() + 6) % 7)).getTime();
}

/** Pull dates, durations, clients, priorities and #tags out of a capture sentence. */
export function extract(text: string, ctx: PlannerContext): Extracted {
  let rest = ` ${text} `;
  const out: Extracted = { rest: "", tags: [] };
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    const m = re.exec(rest);
    if (m && fn(m) !== false) rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
  };
  const today = startOfDay(ctx.now);

  // Duration: 2h, 1.5 h, 90m, 30 min, 2 hours
  take(/\s(?:for\s+)?(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)(?=\s)/i, (m) => {
    const v = parseFloat(m[1].replace(",", "."));
    out.minutes = Math.round(/^h/i.test(m[2]) ? v * 60 : v);
  });

  // Dates
  const due = (d: Date) => (out.due = isoDate(d));
  take(/\s(?:due|by|on)?\s*(\d{4})-(\d{2})-(\d{2})(?=\s)/i, (m) => {
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return false;
    out.due = `${m[1]}-${m[2]}-${m[3]}`;
  });
  if (!out.due)
    take(/\s(?:due|by|on)?\s*(\d{1,2})\.(\d{1,2})\.(\d{4})?(?=\s)/i, (m) => {
      const y = m[3] ? +m[3] : today.getFullYear();
      let d = new Date(y, +m[2] - 1, +m[1]);
      if (!m[3] && d < today) d = new Date(y + 1, +m[2] - 1, +m[1]);
      due(d);
    });
  if (!out.due)
    take(new RegExp(`\\s(?:due|by|on)?\\s*(\\d{1,2})\\s+(${MONTHS.join("|")})[a-z]*(?=\\s)`, "i"), (m) => {
      const mi = MONTHS.indexOf(m[2].toLowerCase().slice(0, 3));
      let d = new Date(today.getFullYear(), mi, +m[1]);
      if (d < today) d = new Date(today.getFullYear() + 1, mi, +m[1]);
      due(d);
    });
  if (!out.due)
    take(/\s(?:due|by|on)?\s*(today|tonight|tomorrow|tmrw)(?=\s)/i, (m) => {
      due(/^to(day|night)/i.test(m[1]) ? today : addDays(today, 1));
    });
  if (!out.due)
    take(/\s(?:due|by|on)?\s*in\s+(\d+)\s+(days?|weeks?)(?=\s)/i, (m) => {
      due(addDays(today, +m[1] * (/^w/i.test(m[2]) ? 7 : 1)));
    });
  if (!out.due)
    take(/\s(?:due|by|on)?\s*next\s+week(?=\s)/i, () => {
      due(nextWeekday(ctx.now, 1));
    });
  if (!out.due)
    take(/\s(?:due|by|on)?\s*(next\s+)?(mon|tue|wed|thu|fri|sat|sun)[a-z]*(?=\s)/i, (m) => {
      const idx = WEEKDAYS.findIndex((w) => w.startsWith(m[2].toLowerCase()));
      let d = nextWeekday(ctx.now, idx);
      // "next friday" means the one in the coming week, not this week's.
      if (m[1] && weekStart(d) === weekStart(today)) d = addDays(d, 7);
      due(d);
    });

  // A time of day only counts together with a date ("tomorrow 10:00").
  if (out.due)
    take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/i, (m) => {
      out.due = `${out.due}T${m[1].padStart(2, "0")}:${m[2]}`;
    });

  // Priority: !high, !!, p1–p3
  take(/\s(?:!high|!!+|p1)(?=\s)/i, () => void (out.priority = 90));
  if (out.priority === undefined) take(/\s(?:!med|!|p2)(?=\s)/i, () => void (out.priority = 70));
  if (out.priority === undefined) take(/\s(?:!low|p3)(?=\s)/i, () => void (out.priority = 40));

  // Tags
  for (;;) {
    const before = rest;
    take(/\s#([\p{L}\d_-]+)(?=\s)/u, (m) => void out.tags.push(m[1].toLowerCase()));
    if (rest === before) break;
  }

  // Client: a known client name anywhere, or "for X" / "@X".
  const known = [...ctx.clients].sort((a, b) => b.name.length - a.name.length);
  for (const c of known) {
    const re = new RegExp(`\\s(?:for\\s+|@)?${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|[.,])`, "i");
    if (re.test(rest)) {
      take(re, () => void (out.client = c.name));
      break;
    }
    const first = c.name.split(" ")[0];
    const reFirst = new RegExp(`\\s(?:for\\s+|@)${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|[.,])`, "i");
    if (first.length > 2 && reFirst.test(rest)) {
      take(reFirst, () => void (out.client = c.name));
      break;
    }
  }
  if (!out.client)
    take(/\s@([\p{L}\d][\p{L}\d_-]*)(?=\s)/u, (m) => {
      out.unknownClient = m[1];
    });

  out.rest = rest.replace(/\s+/g, " ").trim().replace(/[\s,.;:-]+$/, "");
  return out;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function createPlan(text: string, ctx: PlannerContext): Intent {
  const cleaned = text.replace(/^(?:add|new|create|capture|todo|task)(?:\s+task)?\s*[:\-]?\s+/i, "");
  const x = extract(cleaned, ctx);
  const title = capitalize(x.rest);
  if (!title) return { kind: "empty" };
  const client = x.client ?? x.unknownClient ?? ctx.scope ?? undefined;
  const input: TaskInput = { title, status: "todo" };
  if (client) input.client = client;
  if (x.due) input.due_date = x.due;
  if (x.minutes) input.duration_minutes = x.minutes;
  if (x.priority !== undefined) input.priority_score = x.priority;
  if (x.tags.length) input.tags = x.tags;

  const facts = [
    client ? client : "No client",
    x.due ? `due ${shortDate(x.due)}` : "no due date",
    x.minutes ? `${x.minutes >= 60 ? `${+(x.minutes / 60).toFixed(1)} h` : `${x.minutes} min`}` : null,
    x.priority !== undefined ? `priority ${x.priority}` : null,
    x.tags.length ? x.tags.map((t) => `#${t}`).join(" ") : null,
  ].filter(Boolean);
  const folder = client ? `clients/${slug(client)}/tasks/` : "tasks/";
  const steps: Step[] = [
    { op: "create_task", input, label: `Create task “${title}”`, detail: facts.join(" · "), target: "Vault" },
  ];

  const notes: PlanNote[] = [];
  const today = startOfDay(ctx.now);
  const dueDate = parseLocal(x.due);
  if (dueDate && dueDate < today) notes.push({ tone: "warn", text: `The due date ${shortDate(x.due)} is in the past.` });
  const dup = ctx.tasks.find((t) => norm(t.task.title) === norm(title));
  if (dup) notes.push({ tone: "warn", text: `An open task with this title exists already${dup.task.client ? ` for ${dup.task.client}` : ""}.` });
  if (x.unknownClient && !x.client)
    notes.push({ tone: "warn", text: `“${x.unknownClient}” is not a known client yet. Add a client note to give it a tier.` });
  if (!notes.length) notes.push({ tone: "ok", text: "No conflicts." });
  notes.push({
    tone: "info",
    text: `Writes ${folder}${slug(title)}.md, ranks it with the priority engine and makes it visible to agents over MCP.`,
  });
  return { kind: "plan", steps, notes };
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "untitled"
  );
}

function statusPlan(ref: string, to: string, ctx: PlannerContext): Intent | null {
  const t = matchTask(ref, ctx.tasks);
  if (!t) return null;
  const from = t.task.status;
  const steps: Step[] = [
    {
      op: "set_status",
      id: t.task.id,
      title: t.task.title,
      from,
      to,
      label: `Set “${t.task.title}” to ${statusLabel(to)}`,
      detail: `${statusLabel(from)} → ${statusLabel(to)}${t.task.client ? ` · ${t.task.client}` : ""}`,
      target: "Vault",
    },
  ];
  const notes: PlanNote[] = [];
  if (from === to) notes.push({ tone: "warn", text: `It is already ${statusLabel(to)}.` });
  if (to === "in_progress" && t.blocked_by.length)
    notes.push({ tone: "warn", text: `Still blocked by ${t.blocked_by.join(", ")}.` });
  const waiting = ctx.tasks.filter((o) => o.blocked_by.includes(t.task.title));
  if (to === "done" && waiting.length)
    notes.push({ tone: "ok", text: `Unblocks ${waiting.map((w) => w.task.title).join(", ")}.` });
  if (!notes.length) notes.push({ tone: "ok", text: "No conflicts." });
  notes.push({
    tone: "info",
    text: to === "done" ? "Leaves today’s ranking. The file stays where it is." : "Re-ranked by the priority engine.",
  });
  return { kind: "plan", steps, notes };
}

export function plan(input: string, ctx: PlannerContext): Intent {
  const text = input.trim();
  if (!text) return { kind: "empty" };
  const lower = norm(text);

  const screen = SCREENS[lower.replace(/^(?:go to|goto|show|open)\s+/, "")];
  if (screen && (SCREENS[lower] || /^(go to|goto|show|open)\s/.test(lower))) {
    return { kind: "navigate", screen, label: `Go to ${capitalize(screen)}` };
  }
  for (const [re, action, label] of APP_ACTIONS) if (re.test(lower)) return { kind: "app", action, label };

  if (QUESTION.test(text) || text.endsWith("?")) {
    return { kind: "search", query: text.replace(/^\?\s*/, "").replace(/\?$/, "").replace(/^(find|search|show me)\s+/i, "") };
  }

  let m = /^(?:done|finish|finished|complete|close)\s+(.+)$/i.exec(text) ?? /^(?:mark\s+)?(.+?)\s+(?:as\s+)?done$/i.exec(text);
  if (m) {
    const p = statusPlan(m[1], "done", ctx);
    if (p) return p;
  }
  m = /^(?:start|begin|resume)\s+(.+)$/i.exec(text);
  if (m) {
    const p = statusPlan(m[1], "in_progress", ctx);
    if (p) return p;
  }
  m = /^(?:move|set|mark)\s+(.+?)\s+(?:to|as)\s+(.+)$/i.exec(text);
  if (m && STATUS_WORDS[norm(m[2])]) {
    const p = statusPlan(m[1], STATUS_WORDS[norm(m[2])], ctx);
    if (p) return p;
  }
  m = /^open\s+(.+)$/i.exec(text);
  if (m) return { kind: "open", query: m[1] };

  return createPlan(text, ctx);
}
