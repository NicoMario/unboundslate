import { describe, expect, it } from "vitest";
import { at, coversDay, isoWeek, layoutColumns, minutesAt, snap, visibleDays, weekStart, yOf } from "./calendarModel";

const g = { first: 7, last: 21, hour: 56 };

describe("calendar model", () => {
  it("finds the week and the visible days", () => {
    const wed = new Date(2026, 10, 25, 9, 40);
    expect(weekStart(wed).getDate()).toBe(23);
    expect(visibleDays(wed, "day").map((d) => d.getDate())).toEqual([25]);
    expect(visibleDays(wed, "week").map((d) => d.getDate())).toEqual([23, 24, 25, 26, 27]);
    expect(visibleDays(wed, "week", [5]).map((d) => d.getDate())).toEqual([23, 24, 25, 26, 27, 28]);
    expect(weekStart(new Date(2026, 10, 29)).getDate()).toBe(23);
    expect(isoWeek(wed)).toBe(48);
  });

  it("maps between pixels and snapped times", () => {
    expect(yOf(9 * 60, g)).toBe(112);
    expect(minutesAt(112, g)).toBe(540);
    expect(minutesAt(112 + 20, g)).toBe(555);
    expect(minutesAt(-50, g)).toBe(420);
    expect(minutesAt(99999, g)).toBe(21 * 60);
    expect(snap(52)).toBe(45);
    expect(at(new Date(2026, 10, 25), 555)).toBe("2026-11-25T09:15");
  });

  it("puts overlapping events side by side", () => {
    const ev = (start: string, end: string) => ({ start: `2026-11-25T${start}`, end: `2026-11-25T${end}` });
    const placed = layoutColumns([ev("09:00", "12:00"), ev("10:00", "11:00"), ev("10:30", "11:30"), ev("13:00", "14:00")]);
    const by = (s: string) => placed.find((p) => p.item.start.endsWith(s))!;
    expect([by("09:00").col, by("10:00").col, by("10:30").col]).toEqual([0, 1, 2]);
    expect(by("09:00").cols).toBe(3);
    expect(by("13:00")).toMatchObject({ col: 0, cols: 1 });
    // Back-to-back events do not overlap.
    const chain = layoutColumns([ev("09:00", "10:00"), ev("10:00", "11:00")]);
    expect(chain.map((p) => p.cols)).toEqual([1, 1]);
  });

  it("tells which days an all-day event covers", () => {
    const off = { start: "2026-11-26", end: "2026-11-27" };
    expect(coversDay(off, new Date(2026, 10, 26))).toBe(true);
    expect(coversDay(off, new Date(2026, 10, 27))).toBe(true);
    expect(coversDay(off, new Date(2026, 10, 28))).toBe(false);
  });
});
