import { describe, expect, test } from "vitest";
import type { WorkItem } from "../lib/api";
import { buildTree, flatten, matches, matrixPoint, quadrant, sortItems, EMPTY_FILTER } from "./model";

function item(id: string, o: Partial<WorkItem> & { client?: string; status?: string; due?: string; start?: string; end?: string } = {}): WorkItem {
  return {
    task: { id, path: `${id}.md`, kind: "markdown", title: id.toUpperCase(), node_type: "task", client: o.client ?? "Acme", project: null, status: o.status ?? "todo",
      priority_score: null, due_date: o.due ?? null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: [] },
    start_date: null, parent: o.parent ?? null, blocked_by: o.blocked_by ?? [], blocks: [], done: o.done ?? false,
    effective_score: o.effective_score ?? 50, breakdown: o.breakdown ?? { manual: 50, client_tier: 50, deadline: 20, leverage: 0, blocked_penalty: 0 },
    days_until_due: o.days_until_due ?? null,
    schedule: o.done ? null : { start: o.start ?? "2026-11-25", end: o.end ?? "2026-11-25", days: 1, slack: 0, critical: o.schedule?.critical ?? false, late: false },
    assignee: null,
  };
}

describe("work model", () => {
  const items = [
    item("epic"),
    { ...item("a", { parent: "epic", start: "2026-11-25", end: "2026-11-27" }), task: { ...item("a").task, duration_minutes: 1440 } },
    item("b", { parent: "epic", done: true }),
    item("sub", { parent: "a", start: "2026-11-28", end: "2026-11-30" }),
    item("solo", { client: "Globex" }),
    item("loop1", { parent: "loop2" }),
    item("loop2", { parent: "loop1" }),
  ];

  test("tree with progress and summary spans", () => {
    const groups = buildTree(items);
    expect(groups.map((g) => g.client)).toEqual(["Acme", "Globex"]);
    const epic = groups[0].roots.find((r) => r.item.task.id === "epic")!;
    expect(epic.progress).toEqual({ done: 1, total: 2 });
    expect(epic.span).toEqual({ start: "2026-11-25", end: "2026-11-30" });
    expect(epic.children[0].item.task.id).toBe("a");
  });

  test("cycles do not hang and done rows can be hidden", () => {
    const rows = flatten(buildTree(items)[0].roots, new Set(), false).map((r) => r.item.task.id);
    expect(rows).toContain("sub");
    expect(rows).not.toContain("b");
    const collapsed = flatten(buildTree(items)[0].roots, new Set(["epic"]), true).map((r) => r.item.task.id);
    expect(collapsed).not.toContain("a");
  });

  test("filters and sorting", () => {
    const blocked = item("x", { blocked_by: ["y"] });
    expect(matches(blocked, { ...EMPTY_FILTER, flags: ["blocked"] })).toBe(true);
    expect(matches(item("z"), { ...EMPTY_FILTER, flags: ["blocked"] })).toBe(false);
    expect(matches(item("z"), { ...EMPTY_FILTER, text: "Z" })).toBe(true);
    expect(matches(item("z", { status: "review" }), { ...EMPTY_FILTER, statuses: ["todo"] })).toBe(false);
    const sorted = sortItems([item("a", { due: "2026-12-01" }), item("b", { due: "2026-11-30" }), item("c")], "due", false);
    expect(sorted.map((i) => i.task.id)).toEqual(["b", "a", "c"]);
  });

  test("matrix quadrants", () => {
    const p = matrixPoint(item("m", { breakdown: { manual: 90, client_tier: 100, deadline: 95, leverage: 0, blocked_penalty: 0 } }));
    expect(p).toEqual({ urgency: 95, importance: 94 });
    expect(quadrant(p)).toBe("now");
    expect(quadrant({ urgency: 10, importance: 90 })).toBe("plan");
    expect(quadrant({ urgency: 80, importance: 20 })).toBe("fit");
    expect(quadrant({ urgency: 10, importance: 10 })).toBe("later");
  });
});
