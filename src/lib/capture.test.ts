// The quick-capture rules must match the Rust parser (core/capture.rs):
// both run the same cases.
import { describe, expect, test } from "vitest";
import cases from "../../src-tauri/tests/capture-cases.json";
import { plan } from "./planner";

describe("capture parity with Rust", () => {
  for (const c of cases.cases as { input: string; now: string; scope?: string; expect: Record<string, unknown> }[]) {
    test(c.input, () => {
      const [d, t] = c.now.split("T");
      const [y, m, day] = d.split("-").map(Number);
      const [h, mi] = t.split(":").map(Number);
      const intent = plan(c.input, {
        clients: cases.clients.map((name) => ({ name, node_count: 0, open_tasks: 0, tier: null })),
        tasks: [],
        scope: c.scope ?? null,
        now: new Date(y, m - 1, day, h, mi),
      });
      expect(intent.kind).toBe("plan");
      if (intent.kind !== "plan" || intent.steps[0].op !== "create_task") throw new Error("not a create plan");
      const input = intent.steps[0].input;
      expect(input.title).toBe(c.expect.title);
      expect(input.client ?? null).toBe(c.expect.client ?? null);
      expect(input.due_date ?? null).toBe(c.expect.due ?? null);
      expect(input.duration_minutes ?? null).toBe(c.expect.minutes ?? null);
      expect(input.priority_score ?? null).toBe(c.expect.priority ?? null);
      expect(input.tags ?? []).toEqual(c.expect.tags ?? []);
    });
  }
});
