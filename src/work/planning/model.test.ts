import { describe, expect, it } from "vitest";
import type { WorkItem } from "../../lib/api";
import { hours, queueItems, queueOf } from "./model";

function task(id: string, fields: WorkItem["fields"] = {}, status = "todo"): WorkItem {
  return { task: { id, node_type: "task", status }, fields, effective_score: 50, done: false } as WorkItem;
}
describe("planning queues", () => {
  it("uses cycle membership, the explicit triage choice, then legacy backlog status", () => {
    expect(queueOf(task("capture"))).toBe("Inbox");
    expect(queueOf(task("existing", {}, "backlog"))).toBe("Backlog");
    expect(queueOf(task("later", { triage: "deferred" }, "backlog"))).toBe("Deferred");
    expect(queueOf(task("scheduled", { cycle: "2026-11-30", triage: "backlog" }))).toBe("Cycle");
  });
  it("uses the board rank and stays empty when the last task is committed", () => {
    const a = task("a", { triage: "backlog", rank: "UzV" }),
      b = task("b", { triage: "backlog", rank: "UaV" });
    expect(queueItems([a, b], "Backlog").map((w) => w.task.id)).toEqual(["b", "a"]);
    const committed = [a, b].map((w) => ({ ...w, fields: { ...w.fields, cycle: "2026-11-30" } }));
    expect(queueItems(committed, "Backlog")).toEqual([]);
    expect(queueItems(committed, "Cycle", "2026-12-14")).toEqual([]);
    expect(queueItems(committed, "Cycle", "2026-11-30")).toHaveLength(2);
  });
  it("preserves minute precision for deficits and exact fits", () => {
    expect(hours(-245)).toBe("4 h 5 min");
    expect(hours(0)).toBe("0 h");
  });
});
