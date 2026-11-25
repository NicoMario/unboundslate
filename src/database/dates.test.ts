import { describe, expect, test } from "vitest";
import { addDays, dayOf, daysBetween, dragSpan, monthGrid, spanOf, timelineRange, withDay } from "./dates";

describe("calendar helpers", () => {
  test("month grid starts on Monday and covers the month", () => {
    const g = monthGrid(2026, 10); // November 2026 starts on a Sunday
    expect(g[0][0]).toBe("2026-10-26");
    expect(g[0][6]).toBe("2026-11-01");
    expect(g.at(-1)!.at(-1)).toBe("2026-12-06");
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid(2027, 1).length).toBe(4); // February 2027 fits four weeks exactly
  });
  test("moving a date keeps the time of day", () => {
    expect(withDay("2026-11-24T09:30", "2026-11-27")).toBe("2026-11-27T09:30");
    expect(withDay("2026-11-24", "2026-11-27")).toBe("2026-11-27");
    expect(withDay(null, "2026-11-27")).toBe("2026-11-27");
    expect(dayOf("2026-11-24T09:30")).toBe("2026-11-24");
    expect(dayOf("soon")).toBeNull();
  });
  test("day arithmetic crosses months and DST", () => {
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
  });
});

describe("timeline helpers", () => {
  test("spans never end before they start", () => {
    expect(spanOf({ s: "2026-11-02", e: "2026-11-05" }, "s", "e")).toEqual({ start: "2026-11-02", end: "2026-11-05" });
    expect(spanOf({ s: "2026-11-02", e: "2026-10-01" }, "s", "e")).toEqual({ start: "2026-11-02", end: "2026-11-02" });
    expect(spanOf({ s: "2026-11-02" }, "s", undefined)).toEqual({ start: "2026-11-02", end: "2026-11-02" });
    expect(spanOf({}, "s", "e")).toBeNull();
  });
  test("drag modes", () => {
    const s = { start: "2026-11-02", end: "2026-11-05" };
    expect(dragSpan(s, "move", 3)).toEqual({ start: "2026-11-05", end: "2026-11-08" });
    expect(dragSpan(s, "end", -10)).toEqual({ start: "2026-11-02", end: "2026-11-02" });
    expect(dragSpan(s, "start", 1)).toEqual({ start: "2026-11-03", end: "2026-11-05" });
  });
  test("range covers spans and today, starting on a Monday", () => {
    const r = timelineRange([{ id: "a", start: "2026-10-01", end: "2026-10-03" }], "2026-11-25");
    expect(r.start <= "2026-09-28").toBe(true);
    expect(new Date(`${r.start}T12:00`).getDay()).toBe(1);
    expect(r.days).toBeGreaterThanOrEqual(42);
  });
});
