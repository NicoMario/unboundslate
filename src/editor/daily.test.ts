// Daily notes: the settings preview formats like the Rust side, and the
// command line knows "today's note".
import { describe, expect, test } from "vitest";
import { formatExample } from "./files";
import { plan } from "../lib/planner";

describe("daily notes", () => {
  test("format preview", () => {
    const d = new Date(2026, 10, 6);
    expect(formatExample("YYYY-MM-DD", d)).toBe("2026-11-06");
    expect(formatExample("YYYY/MM/DD.MM.YYYY", d)).toBe("2026/11/06.11.2026");
    expect(formatExample("dddd, D MMMM YYYY", d)).toBe("Friday, 6 November 2026");
    expect(formatExample("[Journal] YYYY-MM-DD", d)).toBe("Journal 2026-11-06");
  });

  test("the command line opens today's note", () => {
    for (const text of ["today's note", "daily note", "journal"]) {
      const intent = plan(text, { clients: [], tasks: [], scope: null, now: new Date(2026, 10, 26), pages: [], blocks: [], conventions: null } as never);
      expect(intent).toMatchObject({ kind: "app", action: "daily_note" });
    }
  });
});
