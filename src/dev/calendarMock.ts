// Browser-preview mocks of the calendar commands (src-tauri/src/app_calendar.rs).
// Events mirror the demo vault's calendar/ notes; writes change memory only.
type Any = Record<string, any>;

const ME = "alex.morgan@slatehouse.example";
const nodeOf = (fx: Any, id: string) => (fx.nodes as Any[]).find((n) => n.id === id) ?? null;

function event(id: string, title: string, start: string, end: string, extra: Any = {}): Any {
  const s = new Date(start.length === 10 ? `${start}T00:00` : start).getTime();
  const e = new Date(end.length === 10 ? `${end}T23:59` : end).getTime();
  return {
    id,
    path: `calendar/2026/11/${start.slice(0, 10)}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`,
    title,
    start,
    end,
    all_day: start.length === 10,
    minutes: Math.round((e - s) / 60000),
    kind: "event",
    task: null,
    client: null,
    location: null,
    meet_url: null,
    attendees: [],
    color: null,
    gcal_event_id: `demo-gcal-${id}`,
    account: ME,
    calendar: "primary",
    recurring: false,
    free: false,
    description: "",
    meeting_note: null,
    pending: null,
    ...extra,
  };
}

const events: Any[] = [
  event("event-acme-kickoff", "Acme kickoff", "2026-11-24T09:00", "2026-11-24T10:30", { client: "Acme Corp", location: "Acme HQ, Room 4.12", attendees: ["dana.reyes@acme.example", ME], meeting_note: "Acme kickoff 2026-11-24" }),
  event("event-acme-weekly", "Acme weekly sync", "2026-11-25T12:15", "2026-11-25T12:45", { client: "Acme Corp", meet_url: "https://meet.google.com/abc-defg-hij", attendees: ["dana.reyes@acme.example", ME], recurring: true, color: "7" }),
  event("event-globex-review", "Globex support agent review", "2026-11-26T14:00", "2026-11-26T14:45", { client: "Globex Retail", meet_url: "https://meet.google.com/xyz-abcd-efg", attendees: ["sam.patel@globex.example", ME] }),
  event("event-globex-standup", "Globex pilot check-in", "2026-11-24T15:00", "2026-11-24T15:30", { client: "Globex Retail", meet_url: "https://meet.google.com/glo-bexp-ilt", attendees: ["sam.patel@globex.example", ME], color: "2" }),
  event("event-team-offsite", "Team offsite", "2026-11-27", "2026-11-27", { free: true }),
];
/** Calendar notes from an explicitly supplied preview vault. */
export function loadCalendarFixture(fx: Any) {
  events.length = 0;
  for (const node of fx.nodes as Any[]) {
    const fm = fx.docs[node.id]?.context.frontmatter;
    if (node.node_type !== "event" || !fm?.start) continue;
    const task = fx.nodes.find((n: Any) => [n.id,n.path,n.title].includes(fm.task)) ?? null;
    events.push(event(node.id,node.title,fm.start,fm.end ?? fm.start,{
      path:node.path, client:node.client ?? task?.client ?? null, task,
      kind:task ? "block" : "event", all_day:!!fm.all_day || fm.start.length === 10, free:!!fm.free,
      gcal_event_id:null, account:null, calendar:null,
    }));
  }
}
const actions = new Map<string, string[]>();
let seq = 0;

const status: Any = {
  client_id: "000000000000-preview.apps.googleusercontent.com",
  has_client_secret: true,
  accounts: [
    {
      email: ME,
      connected: true,
      last_sync: "2026-11-25T09:35:00",
      calendars: [
        { id: ME, summary: "Alex", primary: true, color: "#039BE5", access_role: "owner", selected: true },
        { id: "team@group.calendar.google.com", summary: "Slatehouse team", primary: false, color: "#33B679", access_role: "writer", selected: true },
        { id: "en.german#holiday@group.v.calendar.google.com", summary: "Holidays in Germany", primary: false, color: "#8E24AA", access_role: "reader", selected: false },
      ],
    },
  ],
  block_target: { account: ME, calendar: "primary" },
  working_hours: { start: "09:00", end: "17:30", days: [1, 2, 3, 4, 5] },
  buffer_minutes: 10,
  min_block_minutes: 30,
  max_block_minutes: 120,
  domains: { "acme.example": "Acme Corp" },
  interval_minutes: 5,
  queue: [],
  last_report: { created: [], updated: [], removed: [], pushed: [], conflicts: [], errors: [], offline: false, full_resync: false, queued: 0 },
  syncing: false,
  keychain_service: "dev.unboundslate.gcal",
};

const stamp = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const addMin = (s: string, m: number) => stamp(new Date(new Date(s).getTime() + m * 60000));

function legacyEvents(fx: Any, legacy: (date: string) => Any[], from: string, to: string): Any[] {
  const out: Any[] = [];
  for (let d = new Date(`${from}T00:00`); stamp(d).slice(0, 10) <= to; d.setDate(d.getDate() + 1)) {
    for (const b of legacy(stamp(d).slice(0, 10))) {
      out.push({ ...event(`${b.source_id}`, b.title, b.start, b.end), kind: "legacy", task: b.task, client: b.task?.client ?? null, account: null, calendar: null, gcal_event_id: b.gcal_event_id, path: nodeOf(fx, b.source_id)?.path ?? "" });
    }
  }
  return out;
}

function range(fx: Any, legacy: (date: string) => Any[], from: string, to: string) {
  const mine = events.filter((e) => e.start.slice(0, 10) <= to && e.end.slice(0, 10) >= from);
  return [...mine, ...legacyEvents(fx, legacy, from, to)].sort((a, b) => Number(!a.all_day) - Number(!b.all_day) || a.start.localeCompare(b.start));
}

function createBlock(fx: Any, taskId: string, start: string, minutes: number) {
  const w = (fx.work as Any[]).find((x) => x.task.id === taskId);
  const id = `block-${++seq}`;
  events.push(event(id, w?.task.title ?? taskId, start, addMin(start, minutes), { kind: "block", task: w?.task ?? null, client: w?.task.client ?? null, gcal_event_id: `uspreview${seq}`, pending: "insert", path: `calendar/2026/11/${id}.md` }));
  return id;
}

/** The smart schedule, simplified for the preview (the real one is core/gcal/scheduler.rs). */
function propose(fx: Any, legacy: (date: string) => Any[], from: string, days: number, client: string | null) {
  const busy = range(fx, legacy, from, addMin(`${from}T00:00`, days * 1440).slice(0, 10)).filter((e) => !e.all_day && !e.free);
  const now = stamp(new Date());
  const slots: { start: string; end: string }[] = [];
  for (let i = 0; i < days; i++) {
    const day = addMin(`${from}T00:00`, i * 1440).slice(0, 10);
    const dow = new Date(`${day}T12:00`).getDay();
    if (dow === 0 || dow === 6) continue;
    let cursor = `${day}T09:00` < now ? addMin(now, (15 - (new Date(now).getMinutes() % 15)) % 15) : `${day}T09:00`;
    const close = `${day}T17:30`;
    for (const b of busy.filter((x) => x.start.startsWith(day)).sort((a, b) => a.start.localeCompare(b.start))) {
      const bs = addMin(b.start, -10);
      const be = addMin(b.end, 10);
      if (be <= cursor) continue;
      if (bs > cursor) slots.push({ start: cursor, end: bs < close ? bs : close });
      if (be > cursor) cursor = be;
    }
    if (cursor < close) slots.push({ start: cursor, end: close });
  }
  const mins = (s: { start: string; end: string }) => (new Date(s.end).getTime() - new Date(s.start).getTime()) / 60000;
  const tasks = (fx.work as Any[])
    .filter((w) => !w.done && !["epic", "story"].includes(w.task.node_type) && (!client || w.task.client === client))
    .sort((a, b) => b.effective_score - a.effective_score);
  const blocks: Any[] = [];
  const skipped: Any[] = [];
  for (const w of tasks) {
    if (w.blocked_by.length) {
      const by = (fx.work as Any[]).find((x) => x.task.id === w.blocked_by[0])?.task.title ?? w.blocked_by[0];
      skipped.push({ task_id: w.task.id, title: w.task.title, reason: `Blocked by ${by}` });
      continue;
    }
    let need = w.task.duration_minutes ?? 60;
    const perDay = new Map<string, number>();
    const pieces: Any[] = [];
    for (let i = 0; i < slots.length && need > 0; i++) {
      const s = slots[i];
      const used = perDay.get(s.start.slice(0, 10)) ?? 0;
      const room = Math.min(mins(s), 240 - used);
      if (room < Math.min(30, need)) continue;
      let len = Math.min(need, 120, room);
      if (need - len > 0 && need - len < 30 && len - (30 - (need - len)) >= 30) len -= 30 - (need - len);
      const end = addMin(s.start, len);
      const due = w.task.due_date ? `${w.task.due_date.slice(0, 10)}T23:59` : null;
      pieces.push({ task_id: w.task.id, title: w.task.title, client: w.task.client, start: s.start, end, minutes: len, part: 0, parts: 0, reason: [w.task.due_date ? `Due ${w.task.due_date.slice(5, 10)}` : null, `score ${Math.round(w.effective_score)}`].filter(Boolean).join(" · "), late: !!due && end > due });
      perDay.set(s.start.slice(0, 10), used + len);
      need -= len;
      const rest = addMin(end, 10);
      if (rest < s.end) slots[i] = { start: rest, end: s.end };
      else slots.splice(i--, 1);
    }
    pieces.forEach((p, k) => Object.assign(p, { part: k + 1, parts: pieces.length }));
    if (need > 0) skipped.push({ task_id: w.task.id, title: w.task.title, reason: pieces.length ? `${(w.task.duration_minutes ?? 60) - need} of ${w.task.duration_minutes ?? 60} min fit in the range` : "No free slot in the range" });
    blocks.push(...pieces);
  }
  blocks.sort((a, b) => a.start.localeCompare(b.start));
  const free = slots.reduce((s, x) => s + mins(x), 0) + blocks.reduce((s, b) => s + b.minutes + 10, 0);
  return { from, days, blocks, skipped, free_minutes: Math.round(free), planned_minutes: blocks.reduce((s, b) => s + b.minutes, 0), busy_minutes: busy.reduce((s, b) => s + b.minutes, 0) };
}

function meetingNote(fx: Any, id: string) {
  const ev = events.find((e) => e.id === id);
  if (!ev) throw `not found: ${id}`;
  if (ev.meeting_note) {
    const n = (fx.nodes as Any[]).find((x) => x.title === ev.meeting_note);
    if (n) return n;
  }
  const kickoff = (fx.nodes as Any[]).find((n) => n.node_type === "meeting")!;
  const title = `${ev.title} ${ev.start.slice(0, 10)}`;
  const node = { ...kickoff, id: `meeting-${ev.id}`, title, path: `clients/${String(ev.client ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}/meetings/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`, client: ev.client, due_date: ev.start, gcal_event_id: ev.gcal_event_id };
  const body = `# ${title}\n\n${new Date(ev.start).toDateString()} · ${ev.client ?? ""}\n\nEvent: [[${ev.title}]]  \nMeet: ${ev.meet_url ?? "–"}\n\n## Attendees\n\n${ev.attendees.map((a: string) => `- ${a}`).join("\n")}\n\n## Agenda\n\n1. \n\n## Notes\n\n## Action items\n\n- [ ] \n`;
  const base = fx.docs[kickoff.id];
  fx.nodes.push(node);
  fx.docs[node.id] = { context: { ...base.context, node, body, frontmatter: { ...base.context.frontmatter, id: node.id, title, client: ev.client }, backlinks: [], outgoing: [], transclusions: [] }, raw: `---\nid: ${node.id}\ntitle: ${title}\ntype: meeting\n---\n${body}` };
  ev.meeting_note = title;
  return node;
}

/** Handle a calendar command; `undefined` when the command is not one of ours. */
export function calendarMock(cmd: string, a: Any, fx: Any, legacy: (date: string) => Any[]): unknown {
  switch (cmd) {
    case "calendar_status":
      return { ...status, queue: events.filter((e) => e.pending).map((e) => ({ account: ME, calendar: "primary", event_id: e.gcal_event_id, op: e.pending, title: e.title, queued_at: "2026-11-25T09:40:00", attempts: 0, last_error: null })) };
    case "calendar_save_settings":
      Object.assign(status, Object.fromEntries(Object.entries(a.settings).filter(([k, v]) => v !== null && k !== "client_secret" && k !== "selected")));
      return status;
    case "calendar_connect":
      throw "Signing in with Google needs the desktop app";
    case "calendar_disconnect":
      return status;
    case "calendar_sync":
      for (const e of events) e.pending = null;
      return { ...status.last_report, pushed: [] };
    case "calendar_events":
      return range(fx, legacy, a.from, a.to);
    case "time_blocks": {
      const date = a.date ?? "2026-11-25";
      const timed = events.filter((e) => !e.all_day && !e.free && e.start.startsWith(date)).map((e) => ({ start: e.start, end: e.end, minutes: e.minutes, title: e.title, task: e.task, gcal_event_id: e.gcal_event_id, source_id: e.id, kind: e.kind, location: e.location, meet_url: e.meet_url }));
      return [...legacy(date), ...timed].sort((x, y) => x.start.localeCompare(y.start));
    }
    case "calendar_create_block": {
      const id = createBlock(fx, a.task, a.start, a.minutes ?? 60);
      return events.find((e) => e.id === id)!.path;
    }
    case "calendar_move_event": {
      const e = events.find((x) => x.id === a.id);
      if (!e) throw "Blocks from a day note's blocks: list cannot be moved here";
      Object.assign(e, { start: a.start, end: a.end, minutes: (new Date(a.end).getTime() - new Date(a.start).getTime()) / 60000, pending: e.pending ?? "patch" });
      return nodeOf(fx, "task-gh-142");
    }
    case "calendar_delete_event": {
      const i = events.findIndex((x) => x.id === a.id || x.path === a.id);
      if (i >= 0) events.splice(i, 1);
      return ".unboundslate/trash/preview";
    }
    case "calendar_propose":
      return propose(fx, legacy, a.from, a.days ?? 1, a.client ?? null);
    case "calendar_apply_plan": {
      const ids = (a.blocks as Any[]).map((b) => createBlock(fx, b.task_id, b.start, b.minutes));
      const id = `act-plan-${++seq}`;
      actions.set(id, ids);
      const h = (a.blocks as Any[]).reduce((s, b) => s + b.minutes, 0) / 60;
      return { paths: ids, action_id: id, summary: `Scheduled ${ids.length} time blocks (${h.toFixed(1)} h)` };
    }
    case "calendar_undo": {
      for (const id of actions.get(a.id) ?? []) {
        const i = events.findIndex((x) => x.id === id);
        if (i >= 0) events.splice(i, 1);
      }
      actions.delete(a.id);
      return null;
    }
    case "calendar_free_slots":
      return [];
    case "calendar_meeting_note":
      return meetingNote(fx, a.event);
    default:
      return undefined;
  }
}
