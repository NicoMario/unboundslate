import { describe, expect, test } from "vitest";
import type { WorkItem } from "../lib/api";
import { addColumn, band, columnsFor, DEFAULT_CONFIG, groupKeys, moveColumn, movePatch, removeColumn, renameColumn, statusKey, sumPoints, tagColor, type BoardConfig } from "./columns";
import { buildTree } from "./model";

function item(id: string, o: Partial<WorkItem> & { status?: string; tags?: string[]; priority?: number | null; client?: string | null } = {}): WorkItem {
  return {
    task: { id, path: `${id}.md`, kind: "markdown", title: id, node_type: "task", client: o.client === undefined ? "Acme" : o.client, project: null, status: o.status ?? "todo",
      priority_score: o.priority ?? null, due_date: null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: o.tags ?? [] },
    start_date: null, parent: o.parent ?? null, blocked_by: [], blocks: [], done: o.done ?? false, effective_score: 50,
    breakdown: { manual: 50, client_tier: 50, deadline: 0, leverage: 0, blocked_penalty: 0 }, days_until_due: null, schedule: null,
    assignee: o.assignee ?? null, story_points: o.story_points ?? null, fields: o.fields ?? {},
  };
}

const cfg = (o: Partial<BoardConfig>): BoardConfig => ({ ...DEFAULT_CONFIG, ...o });

describe("task board", () => {
  test("columns per grouping", () => {
    const items = [
      item("a", { status: "in_progress", tags: ["Backend", "api"], priority: 90, assignee: "alex" }),
      item("b", { status: "qa", tags: [], priority: 45, client: null, fields: { sprint: 12 } }),
      item("c", { done: true, status: "done", priority: null, fields: { sprint: 11 } }),
    ];
    expect(columnsFor(items, DEFAULT_CONFIG, false).map((c) => c.key)).toEqual(["backlog", "todo", "in_progress", "review", "qa"]);
    expect(columnsFor(items, DEFAULT_CONFIG, true).at(-1)?.key).toBe("done");
    expect(columnsFor(items, cfg({ groupBy: "priority" }), true).map((c) => c.label)).toEqual(["Urgent", "High", "Normal", "Low", "No priority"]);
    expect(columnsFor(items, cfg({ groupBy: "client" }), false).map((c) => c.label)).toEqual(["Acme", "Internal"]);
    expect(columnsFor(items, cfg({ groupBy: "tag" }), false).map((c) => c.key)).toEqual(["api", "backend", ""]);
    expect(groupKeys(items[0], cfg({ groupBy: "tag" }))).toEqual(["backend", "api"]);
    expect(columnsFor(items, cfg({ groupBy: "field", field: "sprint" }), true).map((c) => c.label)).toEqual(["11", "12", "Empty"]);
    expect(columnsFor(items, cfg({ groupBy: "assignee" }), false).map((c) => c.label)).toEqual(["alex", "Unassigned"]);
    expect(band(80)).toBe("urgent");
    expect(band(10)).toBe("low");
    expect(band(null)).toBe("");
  });

  test("a drop changes exactly the grouped value", () => {
    const a = item("a", { status: "todo", tags: ["backend", "api"], priority: 30, fields: { sprint: 11 } });
    expect(movePatch(a, DEFAULT_CONFIG, "todo", "review")).toEqual({ kind: "task", patch: { status: "review" }, before: { status: "todo" } });
    expect(movePatch(a, cfg({ groupBy: "priority" }), "low", "urgent")).toMatchObject({ patch: { priority_score: 90 } });
    expect(movePatch(a, cfg({ groupBy: "tag" }), "api", "frontend")).toMatchObject({ patch: { tags: ["backend", "frontend"] } });
    expect(movePatch(a, cfg({ groupBy: "tag" }), "api", "")).toMatchObject({ patch: { tags: ["backend"] } });
    expect(movePatch(a, cfg({ groupBy: "assignee" }), "", "dana")).toEqual({ kind: "fields", fields: { assignee: "dana" } });
    expect(movePatch(a, cfg({ groupBy: "field", field: "sprint" }), "11", "12")).toEqual({ kind: "fields", fields: { sprint: 12 } });
    expect(movePatch(a, cfg({ groupBy: "client" }), "Acme", "")).toMatchObject({ patch: { client: "" } });
    expect(movePatch(a, DEFAULT_CONFIG, "todo", "todo")).toBeNull();
  });

  test("status columns can be added, renamed, reordered and removed", () => {
    let c = addColumn(DEFAULT_CONFIG, "Ready for QA");
    expect(c.columns.at(-1)).toEqual({ key: "ready_for_qa", label: "Ready for QA" });
    expect(addColumn(c, "ready for qa")).toBe(c);
    expect(addColumn(c, "Done")).toBe(c);
    c = renameColumn(c, "todo", "Next up");
    expect(c.columns[1].label).toBe("Next up");
    c = moveColumn(c, "todo", -1);
    expect(c.columns.slice(0, 2).map((x) => x.key)).toEqual(["todo", "backlog"]);
    expect(moveColumn(c, "todo", -1)).toBe(c);
    c = removeColumn(c, "blocked");
    expect(c.columns.some((x) => x.key === "blocked")).toBe(false);
    expect(statusKey("  In Review! ")).toBe("in_review");
  });

  test("story points roll up and tags keep their colour", () => {
    const items = [
      item("epic"),
      item("s1", { parent: "epic", story_points: 5, done: true }),
      item("s2", { parent: "epic", story_points: 3 }),
      item("sub", { parent: "s2", story_points: 1 }),
      item("solo", { story_points: 2 }),
    ];
    const roots = buildTree(items)[0].roots;
    expect(roots.find((r) => r.item.task.id === "epic")!.points).toEqual({ done: 5, total: 8 });
    expect(roots.find((r) => r.item.task.id === "solo")!.points).toEqual({ done: 0, total: 2 });
    expect(roots.find((r) => r.item.task.id === "epic")!.children.find((c) => c.item.task.id === "s2")!.points.total).toBe(3);
    expect(sumPoints(items)).toBe(11);
    expect(tagColor("Backend")).toBe(tagColor("backend"));
  });
});
