// The quick-capture rules must match the Rust parser (core/capture.rs):
// both run the same cases.
import { describe, expect, test } from "vitest";
import cases from "../../src-tauri/tests/capture-cases.json";
import { capture } from "./planner";

describe("capture parity with Rust", () => {
  for (const c of cases.cases as { input: string; now: string; scope?: string; expect: Record<string, unknown> }[]) {
    test(c.input, () => {
      const [d, t] = c.now.split("T");
      const [y, m, day] = d.split("-").map(Number);
      const [h, mi] = t.split(":").map(Number);
      const got = capture(c.input, {
        clients: cases.clients.map((name) => ({ name, node_count: 0, open_tasks: 0, tier: null })),
        tasks: [],
        scope: c.scope ?? null,
        now: new Date(y, m - 1, day, h, mi),
      });
      expect(got.title).toBe(c.expect.title);
      expect(got.client).toBe(c.expect.client ?? null);
      expect(got.due).toBe(c.expect.due ?? null);
      expect(got.minutes).toBe(c.expect.minutes ?? null);
      expect(got.priority).toBe(c.expect.priority ?? null);
      expect(got.tags).toEqual(c.expect.tags ?? []);
      if (c.expect.intent !== undefined) expect(got.intent).toBe(c.expect.intent);
    });
  }
});
