// Browser preview only. Use the same mutable fixture nodes as Board and Calendar.
import { capture } from "../lib/planner";
import type { NodeSummary, WorkItem } from "../lib/api";
import type { CalEvent, WorkingHours } from "../lib/calendarApi";
import { cyclesFrom } from "../work/cycles";
import { queueItems, type Edit, type LinkNode, type Report } from "../work/planning/model";
import { calendarMock } from "./calendarMock";

type Any = Record<string, any>;
const undo = new Map<string, WorkItem[]>();
const ref = (w: WorkItem) => ({ id: w.task.id, title: w.task.title, path: w.task.path, milestone: !!w.milestone });

function readReport(a: Any, fx: Any, blocks: (date: string) => Any[]): Report {
  const cycle = cyclesFrom(fx.nodes).find((c) => c.node.path === a.cycle);
  if (!cycle) throw Error("Unknown cycle");
  const end = new Date(cycle.end);
  end.setDate(end.getDate() - 1);
  const date = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  const events = calendarMock("calendar_events", { from: cycle.key, to: date(end) }, fx, blocks) as CalEvent[];
  const hours = (calendarMock("calendar_status", {}, fx, blocks) as Any).working_hours as WorkingHours;
  const reserved = new Map<string, number>();
  let working = 0,
    busy = 0,
    booked = 0;
  const sources = new Set<string>();
  for (const day = new Date(cycle.start); day < cycle.end; day.setDate(day.getDate() + 1)) {
    if (!hours.days.includes(day.getDay() || 7)) continue;
    const lo = +new Date(date(day) + "T" + hours.start),
      hi = +new Date(date(day) + "T" + hours.end);
    working += (hi - lo) / 60000;
    const slots = events
      .filter((e) => !e.all_day && !e.free)
      .map((e) => ({ lo: Math.max(lo, +new Date(e.start)), hi: Math.min(hi, +new Date(e.end)), e }))
      .filter((s) => s.hi > s.lo);
    booked += slots.reduce((sum, s) => sum + (s.hi - s.lo) / 60000, 0);
    const bounds = [...new Set(slots.flatMap((s) => [s.lo, s.hi]))].sort((x, y) => x - y);
    for (let i = 1; i < bounds.length; i++) {
      const active = slots.filter((s) => s.lo < bounds[i] && s.hi > bounds[i - 1]);
      if (!active.length) continue;
      const duration = (bounds[i] - bounds[i - 1]) / 60000;
      busy += duration;
      const owners = new Set(active.map((s) => s.e.task?.id ?? ""));
      for (const s of active) if (!a.client) sources.add(s.e.path);
      const [id] = owners;
      if (owners.size === 1 && id) reserved.set(id, (reserved.get(id) ?? 0) + duration);
    }
  }
  const all = (fx.work as WorkItem[]).filter((w) => !w.done);
  const visible = all.filter((w) => !a.client || w.task.client?.toLowerCase() === a.client.toLowerCase());
  const dependencies: Record<string, LinkNode> = {};
  const ids = new Set(visible.map((w) => w.task.id));
  for (const w of visible) {
    const open = w.blocked_by.filter((id) => all.some((n) => n.task.id === id));
    dependencies[w.task.id] = {
      task: ref(w),
      blocked_by: open.filter((id) => ids.has(id)),
      blocks: w.blocks.filter((id) => ids.has(id)),
      outside_scope: open.some((id) => !ids.has(id)),
      status: w.task.status,
    };
  }
  let available = working - busy;
  let estimated = 0,
    credit = 0,
    unknown = 0,
    other = 0;
  const commitments = [];
  for (const w of queueItems(all, "Cycle", cycle.key)) {
    const estimate = w.milestone ? 0 : (w.task.duration_minutes ?? null);
    if (estimate === null) unknown++;
    estimated += estimate ?? 0;
    const paid = Math.min(estimate ?? 0, reserved.get(w.task.id) ?? 0);
    credit += paid;
    const demand = (estimate ?? 0) - paid;
    const unfunded = Math.max(0, demand - available);
    available = Math.max(0, available - demand);
    if (!ids.has(w.task.id)) {
      other += estimate ?? 0;
      continue;
    }
    const seen = new Set([w.task.id]),
      paths = [[w.task.id]],
      milestonePaths = [];
    for (const path of paths) {
      const node = dependencies[path[path.length - 1]];
      if (node.task.milestone) milestonePaths.push(path);
      for (const next of node.blocks)
        if (!seen.has(next)) {
          seen.add(next);
          paths.push([...path, next]);
        }
    }
    const n = dependencies[w.task.id];
    commitments.push({
      task: ref(w),
      estimate_minutes: estimate,
      credited_minutes: paid,
      unfunded_minutes: unfunded,
      blocked: !!n.blocked_by.length || n.outside_scope || n.status === "blocked",
      milestone_paths: milestonePaths,
    });
  }
  const free = working - busy,
    balance = free - estimated + credit;
  const next = cyclesFrom(fx.nodes).find((c) => c.start >= cycle.end);
  const options = [...commitments]
    .reverse()
    .filter((c) => !c.blocked && !dependencies[c.task.id].blocks.length)
    .map((c) => ({ task: c.task, relief: (c.estimate_minutes ?? 0) - c.credited_minutes }))
    .filter((c) => c.relief >= -balance)
    .sort((a, b) => a.relief - b.relief);
  const option =
    balance < 0 && next && options[0]
      ? {
          task: options[0].task,
          from: cycle.key,
          to: next.key,
          relief_minutes: options[0].relief,
          balance_after_minutes: balance + options[0].relief,
        }
      : null;
  return {
    scope_option: option,
    cycle: { key: cycle.key, id: cycle.node.id, path: cycle.node.path },
    commitments,
    dependencies,
    calendar: {
      working_minutes: working,
      busy_minutes: busy,
      booked_minutes: booked,
      working_hours: hours,
      has_calendar_data: events.length > 0,
      sources: [...sources].sort(),
      settings_source: "Calendar defaults",
    },
    free_minutes: free,
    estimate_minutes: estimated,
    other_client_estimate_minutes: other,
    credited_minutes: credit,
    unestimated_count: unknown,
    balance_minutes: balance,
    forecast: balance < 0 ? "overbooked" : unknown || !events.length ? "open" : "fits",
  };
}

export function planningMock(cmd: string, a: Any, fx: Any, blocks: (date: string) => Any[]) {
  if (cmd === "capture_task" && localStorage.getItem("us-work-view") === "planning") {
    const c = capture(String(a.text), { clients: fx.clients, tasks: [], scope: a.scope, now: new Date() });
    if (!c.title) throw Error("Enter a task title");
    const id = crypto.randomUUID();
    const task: NodeSummary = {
      id,
      title: c.title,
      path: "tasks/" + id + ".md",
      node_type: "task",
      kind: "markdown",
      client: c.client,
      status: "todo",
      project: null,
      duration_minutes: c.minutes,
      due_date: c.due,
      priority_score: c.priority,
      tags: c.tags,
      gcal_event_id: null,
      github_issue_url: null,
    };
    const item: WorkItem = {
      task,
      done: false,
      start_date: null,
      parent: null,
      blocked_by: [],
      blocks: [],
      effective_score: c.priority ?? 0,
      breakdown: { manual: c.priority ?? 0, client_tier: 0, deadline: 0, leverage: 0, blocked_penalty: 0 },
      days_until_due: null,
      schedule: null,
      assignee: null,
    };
    fx.work.push(item);
    fx.nodes.push(task);
    fx.docs[id] = {
      context: {
        node: task,
        frontmatter: { id, type: "task", title: task.title },
        body: "# " + task.title + "\n",
        outgoing: [],
        backlinks: [],
        transclusions: [],
        unlinked_mentions: [],
        related: [],
        open_blockers: [],
      },
      raw: "# " + task.title + "\n",
    };
    return task;
  }
  if (cmd === "planning_cycles") return cyclesFrom(fx.nodes).map((c) => c.node);
  if (cmd === "cycle_plan") return readReport(a.query, fx, blocks);
  if (cmd === "undo_agent_action" && undo.has(a.id)) {
    for (const old of undo.get(a.id)!)
      Object.assign(
        fx.work.find((w: WorkItem) => w.task.id === old.task.id),
        old,
      );
    undo.delete(a.id);
    return {};
  }
  if (cmd !== "edit_plan") return undefined;
  const updated: WorkItem[] = [],
    before: WorkItem[] = [];
  const files = (a.edits as Edit[]).map((edit) => {
    const w = fx.work.find((item: WorkItem) => item.task.id === edit.id) as WorkItem;
    if (!w) throw Error("Unknown planning task");
    before.push(structuredClone(w));
    const next = structuredClone(w);
    next.fields = { ...next.fields };
    const lines: string[] = [];
    for (const [k, v] of Object.entries(edit.fields)) {
      const old = k === "parent" ? next.parent : ((next.task as unknown as Any)[k] ?? next.fields[k]);
      if ((old ?? null) === v) continue;
      if (old != null) lines.push("- " + k + ": " + old);
      if (v != null) lines.push("+ " + k + ": " + v);
      if (k === "parent") next.parent = String(v);
      else {
        if (v == null) delete next.fields[k];
        else next.fields[k] = v;
        if (["client", "status", "duration_minutes"].includes(k)) (next.task as unknown as Any)[k] = v;
      }
      if (k === "status") next.done = v === "done";
    }
    updated.push(next);
    return { path: w.task.path, title: w.task.title, revision: JSON.stringify(w.fields), diff: lines.join("\n") };
  });
  const review = JSON.stringify(files);
  if (!a.reviewed) return { files, review };
  if (review !== a.reviewed) throw Error("Review the changed files again");
  const action_id = "plan-" + crypto.randomUUID();
  undo.set(action_id, before);
  for (const w of updated)
    Object.assign(
      fx.work.find((item: WorkItem) => item.task.id === w.task.id),
      w,
    );
  return { action_id };
}
