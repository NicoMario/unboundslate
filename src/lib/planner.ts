// The command planner: turns one sentence into a reviewable plan (steps,
// conflicts, consequences). Nothing runs until the user presses Run.
//
// Unknown input never becomes a task: it searches and navigates. A task is
// planned only with explicit intent ("task …", "+ …", "todo …", "remind me
// …", "Aufgabe …") or when the sentence carries a date or names a known
// client ("Angebot für Acme bis Freitag"). An exact page title always opens
// the page.
//
// The capture rules (dates, durations, clients, priorities, tags; English
// and German) exist twice: here for instant feedback while typing, and in
// Rust (core/capture.rs) for the ⌥Space window and the `quick_capture` MCP
// tool. Both must pass the same cases in src-tauri/tests/capture-cases.json
// (see capture.test.ts).
import type { ClientInfo, PrioritizedTask, TaskInput, TimeBlock } from "./api";
import type { Conventions } from "./conventions";
import { pathFor } from "./conventions";
import { addDays, isoDate, parseLocal, shortDate, startOfDay, statusLabel } from "./format";
import { kbd } from "./platform"; // --- windows --- Cmd/Ctrl labels

export type Screen = "today" | "work" | "knowledge" | "canvas" | "calendar" | "agents" | "settings";
export type AppAction =
  | "open_vault"
  | "new_vault" // --- onboarding ---
  | "open_demo"
  | "import_obsidian"
  | "import_onenote"
  | "rescan"
  | "github_sync"
  // --- github sync ---
  | "git_sync"
  | "quick_capture"
  // --- conventions/ux ---
  | "quick_switcher"
  | "undo"
  | "back"
  | "forward"
  | "daily_note" // --- editor ---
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
  | { kind: "navigate"; screen: Screen; label: string; tab?: string }
  | { kind: "open"; query: string }
  | { kind: "search"; query: string }
  | { kind: "app"; action: AppAction; label: string }
  | { kind: "plan"; steps: Step[]; notes: PlanNote[] };

/** A page the planner can recognise by its title. */
export interface PageRef {
  id: string;
  title: string;
  path: string;
}

export interface PlannerContext {
  clients: ClientInfo[];
  tasks: PrioritizedTask[];
  /** Current client scope, used when the sentence names no client. */
  scope: string | null;
  now: Date;
  /** Pages of the vault: an exact title opens instead of planning a task. */
  pages?: PageRef[];
  /** Time blocks (today and later) for conflict checks. */
  blocks?: TimeBlock[];
  conventions?: Conventions | null;
}

const SCREENS: Record<string, Screen> = {
  today: "today",
  heute: "today",
  work: "work",
  tasks: "work",
  aufgaben: "work",
  arbeit: "work",
  knowledge: "knowledge",
  notes: "knowledge",
  docs: "knowledge",
  wissen: "knowledge",
  notizen: "knowledge",
  canvas: "canvas",
  canvases: "canvas",
  whiteboard: "canvas",
  boards: "canvas",
  calendar: "calendar",
  kalender: "calendar",
  agents: "agents",
  mcp: "agents",
  settings: "settings",
  einstellungen: "settings",
  preferences: "settings",
  system: "settings",
};

/** Settings tabs reachable by name ("sync", "conventions", "import"). */
const SETTINGS_TABS: [RegExp, string, string][] = [
  [/^(?:vault )?(?:conventions?|konventionen|vocabulary|mapping)$/, "conventions", "Vault conventions"],
  [/^(?:sync|synchroni[sz]ation|sync settings|conflicts?|konflikte)$/, "sync", "Sync across devices"],
  [/^(?:agents?|mcp|connect an agent)$/, "agents", "Agents and MCP"],
  [/^(?:calendar settings|working hours|arbeitszeiten)$/, "calendar", "Calendar settings"],
  [/^(?:import(?: settings)?)$/, "import", "Import"],
];

const APP_ACTIONS: [RegExp, AppAction, string][] = [
  [/^open (?:a |another )?(?:vault|folder)$/, "open_vault", "Open another vault folder"],
  [/^(?:new|create)(?: a)? vault$/, "new_vault", "Create a new empty vault"], // --- onboarding ---
  [/^(?:open )?(?:demo|sample data)(?: vault)?$/, "open_demo", "Open the sample data (fictional)"],
  [/^import obsidian$/, "import_obsidian", "Import an Obsidian vault"],
  [/^import onenote$/, "import_onenote", "Import a OneNote export"],
  [/^(?:rescan|re-?index)(?: vault)?$/, "rescan", "Re-index the vault"],
  [/^(?:sync github|github sync|sync issues|github)$/, "github_sync", "Sync GitHub issues now"],
  // --- github sync ---
  [/^(?:sync now|sync vault|sync the vault|git sync|sync git|push|pull|jetzt synchronisieren|sync jetzt)$/, "git_sync", "Sync the vault now (GitHub and encrypted sync)"],
  [/^(?:quick capture|capture window)$/, "quick_capture", kbd("Open quick capture (⌥Space)")],
  // --- conventions/ux ---
  [/^(?:undo|rückgängig|rueckgaengig)$/, "undo", kbd("Undo the last change (⌘Z)")],
  [/^(?:back|zurück|zurueck)$/, "back", kbd("Back to the previous page (⌘[)")],
  [/^(?:today'?s note|todays note|today note|daily(?: note)?|journal|tagesnotiz|heute notiz)$/, "daily_note", kbd("Open today's note (⌘⇧D)")], // --- editor ---
  [/^(?:forward|vor|vorwärts)$/, "forward", kbd("Forward (⌘])")],
  [/^(?:switch|switcher|quick switcher|jump|go to page|help|hilfe|\?)$/, "quick_switcher", kbd("Find a page by name (⌘O)")],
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
const WEEKDAYS_DE = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];
/** Month prefixes (English and German) → month index. */
const MONTHS: [string, number][] = [
  ["jan", 0], ["feb", 1], ["mar", 2], ["mär", 2], ["apr", 3], ["may", 4], ["mai", 4], ["jun", 5],
  ["jul", 6], ["aug", 7], ["sep", 8], ["oct", 9], ["okt", 9], ["nov", 10], ["dec", 11], ["dez", 11],
];

const STATUS_WORDS: Record<string, string> = {
  done: "done",
  finished: "done",
  complete: "done",
  erledigt: "done",
  fertig: "done",
  "to do": "todo",
  todo: "todo",
  offen: "todo",
  backlog: "backlog",
  "in progress": "in_progress",
  progress: "in_progress",
  started: "in_progress",
  "in arbeit": "in_progress",
  review: "review",
  prüfung: "review",
  blocked: "blocked",
  blockiert: "blocked",
};

const QUESTION = /^(\?\s*\S|what|which|where|who|why|how|when|find|search|show me|was|wer|wo|wie|warum|wann|welche[rs]?|suche|finde)\b/i;

function norm(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Best open task for a loose reference ("webhook", "142", "Deploy EU"). */
export function matchTask(ref: string, tasks: PrioritizedTask[]): PrioritizedTask | null {
  const q = norm(ref).replace(/^(the|my|den|die|das)\s+/, "").replace(/\s+(task|block|aufgabe)$/, "");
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

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Words before a date: due, by, on (English), bis, am, zum, ab (German).
const DUE = String.raw`(?:(?:due|by|on|bis|am|zum|ab)\s+)?`;
const TAIL = String.raw`(?=[\s,;])`;

/** Pull dates, durations, clients, priorities and #tags out of a capture sentence. */
export function extract(text: string, ctx: PlannerContext): Extracted {
  let rest = ` ${text} `;
  const out: Extracted = { rest: "", tags: [] };
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    const m = re.exec(rest);
    if (m && fn(m) !== false) rest = rest.slice(0, m.index) + " " + rest.slice(m.index + m[0].length);
    return !!m;
  };
  const today = startOfDay(ctx.now);

  // Duration: 2h, 1.5 h, 90m, 30 min, 2 hours, 2 Stunden, 1,5 Std, 90 Minuten
  take(new RegExp(String.raw`\s(?:for\s+|für\s+)?(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|std\.?|stunden?|m|mins?|minutes?|minuten)${TAIL}`, "iu"), (m) => {
    const v = parseFloat(m[1].replace(",", "."));
    out.minutes = Math.round(/^(h|st)/i.test(m[2]) ? v * 60 : v);
  });

  // Dates
  const due = (d: Date) => (out.due = isoDate(d));
  take(new RegExp(String.raw`\s${DUE}(\d{4})-(\d{2})-(\d{2})${TAIL}`, "i"), (m) => {
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return false;
    out.due = `${m[1]}-${m[2]}-${m[3]}`;
  });
  if (!out.due)
    take(new RegExp(String.raw`\s${DUE}(\d{1,2})\.(\d{1,2})\.(\d{4})?${TAIL}`, "i"), (m) => {
      const y = m[3] ? +m[3] : today.getFullYear();
      let d = new Date(y, +m[2] - 1, +m[1]);
      if (d.getMonth() !== +m[2] - 1) return false;
      if (!m[3] && d < today) d = new Date(y + 1, +m[2] - 1, +m[1]);
      due(d);
    });
  if (!out.due)
    take(new RegExp(String.raw`\s${DUE}(\d{1,2})\.?\s+(${MONTHS.map(([m]) => m).join("|")})\p{L}*\.?${TAIL}`, "iu"), (m) => {
      const mi = MONTHS.find(([p]) => m[2].toLowerCase().startsWith(p))![1];
      let d = new Date(today.getFullYear(), mi, +m[1]);
      if (d < today) d = new Date(today.getFullYear() + 1, mi, +m[1]);
      due(d);
    });
  if (!out.due)
    take(new RegExp(String.raw`\s${DUE}(today|tonight|tomorrow|tmrw|heute|übermorgen|uebermorgen|morgen)${TAIL}`, "iu"), (m) => {
      const w = m[1].toLowerCase();
      due(/^(today|tonight|heute)$/.test(w) ? today : /bermorgen$/.test(w) ? addDays(today, 2) : addDays(today, 1));
    });
  if (!out.due)
    take(new RegExp(String.raw`\s(?:due\s+|bis\s+)?in\s+(\d+)\s+(days?|weeks?|tagen?|wochen?)${TAIL}`, "i"), (m) => {
      due(addDays(today, +m[1] * (/^w/i.test(m[2]) ? 7 : 1)));
    });
  if (!out.due)
    take(new RegExp(String.raw`\s${DUE}(?:next\s+week|(?:nächste|naechste|kommende)[nr]?\s+woche)${TAIL}`, "iu"), () => {
      due(nextWeekday(ctx.now, 1));
    });
  const weekday = (m: RegExpExecArray, idx: number) => {
    let d = nextWeekday(ctx.now, idx);
    // "next friday" / "nächsten Freitag" means the one in the coming week, not this week's.
    if (m[1] && weekStart(d) === weekStart(today)) d = addDays(d, 7);
    due(d);
  };
  if (!out.due)
    take(new RegExp(String.raw`\s${DUE}(next\s+)?(mon|tue|wed|thu|fri|sat|sun)(?:day|sday|nesday|rsday|urday|s|rs|r)?\.?${TAIL}`, "i"), (m) =>
      weekday(m, WEEKDAYS.findIndex((w) => w.startsWith(m[2].toLowerCase()))),
    );
  if (!out.due)
    take(
      new RegExp(String.raw`\s${DUE}((?:nächste|naechste|kommende)[nr]?\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag)s?${TAIL}`, "iu"),
      (m) => weekday(m, m[2].toLowerCase() === "sonnabend" ? 6 : WEEKDAYS_DE.indexOf(m[2].toLowerCase())),
    );

  // A time of day only counts together with a date ("tomorrow 10:00", "morgen um 10 Uhr").
  if (out.due) {
    const had = take(new RegExp(String.raw`\s(?:(?:at|um|gegen|ab)\s+)?([01]?\d|2[0-3]):([0-5]\d)(?:\s*uhr)?${TAIL}`, "i"), (m) => {
      out.due = `${out.due}T${m[1].padStart(2, "0")}:${m[2]}`;
    });
    if (!had)
      take(new RegExp(String.raw`\s(?:(?:at|um|gegen|ab)\s+)?(\d{1,2})(?:\.([0-5]\d))?\s*(uhr|am|pm)${TAIL}`, "i"), (m) => {
        let h = +m[1];
        const unit = m[3].toLowerCase();
        if (unit === "pm" && h < 12) h += 12;
        if (unit === "am" && h === 12) h = 0;
        if (h > 23) return false;
        out.due = `${out.due}T${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
      });
  }

  // Priority: !high, !!, p1–p3, hohe/mittlere/niedrige Priorität, dringend
  const PRIO = String.raw`prio(?:rität|ritaet)?`;
  take(new RegExp(String.raw`\s(?:!high|!!+|p1|hohe\s+${PRIO}|${PRIO}\s+hoch|dringend)${TAIL}`, "iu"), () => void (out.priority = 90));
  if (out.priority === undefined) take(new RegExp(String.raw`\s(?:!med|!|p2|mittlere\s+${PRIO})${TAIL}`, "iu"), () => void (out.priority = 70));
  if (out.priority === undefined) take(new RegExp(String.raw`\s(?:!low|p3|niedrige\s+${PRIO}|${PRIO}\s+niedrig)${TAIL}`, "iu"), () => void (out.priority = 40));

  // Tags
  for (;;) {
    const before = rest;
    take(new RegExp(String.raw`\s#([\p{L}\d_-]+)${TAIL}`, "u"), (m) => void out.tags.push(m[1].toLowerCase()));
    if (rest === before) break;
  }

  // Client: a known client name anywhere, or "for X" / "für X" / "bei X" / "@X".
  const PRE = String.raw`(?:for\s+|für\s+|fuer\s+|bei\s+|an\s+|@)`;
  const known = [...ctx.clients].sort((a, b) => [...b.name].length - [...a.name].length);
  for (const c of known) {
    const re = new RegExp(String.raw`\s${PRE}?${esc(c.name)}(?=\s|[.,;])`, "iu");
    if (re.test(rest)) {
      take(re, () => void (out.client = c.name));
      break;
    }
    const first = c.name.split(" ")[0];
    const reFirst = new RegExp(String.raw`\s${PRE}${esc(first)}(?=\s|[.,;])`, "iu");
    if ([...first].length > 2 && reFirst.test(rest)) {
      take(reFirst, () => void (out.client = c.name));
      break;
    }
  }
  if (!out.client)
    take(/\s@([\p{L}\d][\p{L}\d_-]*)(?=[\s,;])/u, (m) => {
      out.unknownClient = m[1];
    });

  out.rest = rest
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*([,;])(?:\s*[,;])*/g, "$1")
    .replace(/[\s,.;:-]+$/, "")
    .replace(/^[\s,.;:-]+/, "");
  return out;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const PREFIX = /^(?:\+\s*|(?:add|new|create|capture|todo|task|aufgabe|neue\s+aufgabe)(?:\s+task)?\s*[:-]?\s+|(?:remind\s+me|erinnere\s+mich)(?:\s+(?:to|daran))?\s*,?\s+)/i;
const REMIND = /^(?:remind\s+me|erinnere\s+mich)\b/i;
const REMIND_REST = /^(?:an\s+(?:den|die|das|dem)\s+|an\s+|to\s+|dass\s+)/i;

/** What a capture sentence means (same rules and result as `capture::parse` in Rust). */
export interface Captured {
  title: string;
  client: string | null;
  unknownClient: string | null;
  due: string | null;
  minutes: number | null;
  priority: number | null;
  tags: string[];
  /** Started with task / + / todo / remind me / Aufgabe … */
  explicit: boolean;
  /** Clearly a task: explicit, or with a date or a known client. */
  intent: boolean;
}

export function capture(text: string, ctx: PlannerContext): Captured {
  const trimmed = text.trim();
  const explicit = PREFIX.test(trimmed);
  const remind = REMIND.test(trimmed);
  const x = extract(trimmed.replace(PREFIX, ""), ctx);
  let title = x.rest;
  if (remind) title = title.replace(REMIND_REST, "");
  return {
    title: capitalize(title.trim()),
    client: x.client ?? x.unknownClient ?? ctx.scope ?? null,
    unknownClient: x.client ? null : (x.unknownClient ?? null),
    due: x.due ?? null,
    minutes: x.minutes ?? null,
    priority: x.priority ?? null,
    tags: x.tags,
    explicit,
    intent: explicit || !!x.due || !!x.client,
  };
}

function hm(s: string): string {
  return s.slice(11, 16);
}

function createPlan(c: Captured, ctx: PlannerContext): Intent {
  const { title, client } = c;
  if (!title) return { kind: "empty" };
  const input: TaskInput = { title, status: "todo" };
  if (client) input.client = client;
  if (c.due) input.due_date = c.due;
  if (c.minutes) input.duration_minutes = c.minutes;
  if (c.priority !== null) input.priority_score = c.priority;
  if (c.tags.length) input.tags = c.tags;

  const facts = [
    client ? client : "No client",
    c.due ? `due ${shortDate(c.due)}${c.due.length > 10 ? ` ${hm(c.due)}` : ""}` : "no due date",
    c.minutes ? `${c.minutes >= 60 ? `${+(c.minutes / 60).toFixed(1)} h` : `${c.minutes} min`}` : null,
    c.priority !== null ? `priority ${c.priority}` : null,
    c.tags.length ? c.tags.map((t) => `#${t}`).join(" ") : null,
  ].filter(Boolean);
  const steps: Step[] = [{ op: "create_task", input, label: `Create task “${title}”`, detail: facts.join(" · "), target: "Vault" }];

  // Conflicts: what this task collides with, checked against real data.
  const notes: PlanNote[] = [];
  const today = startOfDay(ctx.now);
  const dueDate = parseLocal(c.due);
  if (dueDate && startOfDay(dueDate) < today) notes.push({ tone: "warn", text: `The due date ${shortDate(c.due)} is in the past.` });
  const dup = ctx.tasks.find((t) => norm(t.task.title) === norm(title));
  if (dup) notes.push({ tone: "warn", text: `An open task with this title exists already${dup.task.client ? ` for ${dup.task.client}` : ""}.` });
  if (c.unknownClient && client === c.unknownClient)
    notes.push({ tone: "warn", text: `“${c.unknownClient}” is not a known client yet. Add a client note to give it a tier.` });
  if (dueDate) {
    const day = isoDate(dueDate);
    if (dueDate.getDay() === 0 || dueDate.getDay() === 6)
      notes.push({ tone: "warn", text: `${shortDate(c.due)} is a ${dueDate.getDay() === 0 ? "Sunday" : "Saturday"}.` });
    if (c.due && c.due.length > 10) {
      const start = dueDate.getTime();
      const end = start + (c.minutes ?? 30) * 60_000;
      const hit = (ctx.blocks ?? []).find((b) => parseLocal(b.start)!.getTime() < end && parseLocal(b.end)!.getTime() > start);
      if (hit) notes.push({ tone: "warn", text: `Overlaps “${hit.title}” ${hm(hit.start)}–${hm(hit.end)}.` });
    }
    const same = ctx.tasks.filter((t) => t.task.due_date?.slice(0, 10) === day);
    if (same.length >= 2) notes.push({ tone: "warn", text: `${same.length} other open tasks are due that day.` });
  }
  if (!notes.length) notes.push({ tone: "ok", text: "No conflicts with your open tasks or time blocks." });
  const missing = [!client && "No client", !c.due && "No due date", !c.minutes && "No estimate"].filter(Boolean);
  if (missing.length) notes.push({ tone: "info", text: `${missing.join(" · ")}. Add them to the sentence or later in Work.` });
  notes.push({
    tone: "info",
    text: `Writes ${pathFor(ctx.conventions ?? null, "task", client, title)}, ranks it with the priority engine and makes it visible to agents over MCP.`,
  });
  return { kind: "plan", steps, notes };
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
      label: t.task.node_type === "checkbox" && to === "done" ? `Tick “${t.task.title}”` : `Set “${t.task.title}” to ${statusLabel(to)}`,
      detail: `${statusLabel(from)} → ${statusLabel(to)}${t.task.client ? ` · ${t.task.client}` : ""}`,
      target: t.task.node_type === "checkbox" ? t.task.path : "Vault",
    },
  ];
  const notes: PlanNote[] = [];
  if (from === to) notes.push({ tone: "warn", text: `It is already ${statusLabel(to)}.` });
  if (t.task.node_type === "checkbox" && to !== "done" && to !== "todo")
    notes.push({ tone: "warn", text: "A checkbox in a note is only open or done; this ticks nothing." });
  if (to === "in_progress" && t.blocked_by.length) notes.push({ tone: "warn", text: `Still blocked by ${t.blocked_by.join(", ")}.` });
  const waiting = ctx.tasks.filter((o) => o.blocked_by.includes(t.task.title));
  if (to === "done" && waiting.length) notes.push({ tone: "ok", text: `Unblocks ${waiting.map((w) => w.task.title).join(", ")}.` });
  if (!notes.length) notes.push({ tone: "ok", text: "No conflicts." });
  notes.push({
    tone: "info",
    text:
      t.task.node_type === "checkbox"
        ? "Changes the box in the note from [ ] to [x], nothing else."
        : to === "done"
          ? "Leaves today’s ranking. The file stays where it is."
          : "Re-ranked by the priority engine.",
  });
  return { kind: "plan", steps, notes };
}

/** A page whose title is exactly the input (or the input plus its folder). */
export function exactPage(text: string, pages: PageRef[] | undefined): PageRef | null {
  const q = norm(text);
  if (!q || !pages?.length) return null;
  return pages.find((p) => norm(p.title) === q || norm(p.path.replace(/\.md$/, "")) === q || norm(p.path.split("/").pop()!.replace(/\.md$/, "")) === q) ?? null;
}

export function plan(input: string, ctx: PlannerContext): Intent {
  const text = input.trim();
  if (!text) return { kind: "empty" };
  const lower = norm(text);

  const screen = SCREENS[lower.replace(/^(?:go to|goto|show|open|gehe zu|zeige|öffne)\s+/, "")];
  if (screen && (SCREENS[lower] || /^(go to|goto|show|open|gehe zu|zeige|öffne)\s/.test(lower))) {
    return { kind: "navigate", screen, label: `Go to ${capitalize(screen)}` };
  }
  for (const [re, tab, label] of SETTINGS_TABS)
    if (re.test(lower.replace(/^(?:open|show|go to)\s+/, ""))) return { kind: "navigate", screen: "settings", tab, label: `Settings · ${label}` };
  for (const [re, action, label] of APP_ACTIONS) if (re.test(lower)) return { kind: "app", action, label };

  // Explicit intent always plans a task, even when a page has that name.
  if (PREFIX.test(text)) return createPlan(capture(text, ctx), ctx);

  if (QUESTION.test(text) || text.endsWith("?")) {
    return {
      kind: "search",
      query: text
        .replace(/^\?\s*/, "")
        .replace(/\?$/, "")
        .replace(/^(find|search|show me|suche|finde)\s+/i, ""),
    };
  }

  let m =
    /^(?:done|finish|finished|complete|close|erledigt|erledige|fertig|abhaken|hake)\s+(.+?)(?:\s+ab)?$/i.exec(text) ??
    /^(?:mark\s+)?(.+?)\s+(?:as\s+)?(?:done|erledigt|ist erledigt|fertig)$/i.exec(text);
  if (m) {
    const p = statusPlan(m[1], "done", ctx);
    if (p) return p;
  }
  m = /^(?:start|begin|resume|starte|beginne)\s+(.+)$/i.exec(text);
  if (m) {
    const p = statusPlan(m[1], "in_progress", ctx);
    if (p) return p;
  }
  m = /^(?:move|set|mark|setze|verschiebe)\s+(.+?)\s+(?:to|as|auf|nach)\s+(.+)$/i.exec(text);
  if (m && STATUS_WORDS[norm(m[2])]) {
    const p = statusPlan(m[1], STATUS_WORDS[norm(m[2])], ctx);
    if (p) return p;
  }
  m = /^(?:open|öffne|oeffne|gehe zu)\s+(.+)$/i.exec(text);
  if (m) return { kind: "open", query: m[1] };

  // A page title opens the page; only a sentence with a date or a known client plans a task.
  if (exactPage(text, ctx.pages)) return { kind: "open", query: text };
  const c = capture(text, ctx);
  if (c.intent && c.title) return createPlan(c, ctx);
  return { kind: "open", query: text };
}
