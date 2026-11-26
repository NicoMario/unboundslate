import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasNode } from "../../lib/api";
import { ease, lerpView } from "./camera";
import { castVote, eligible, endSession, liveSession, moveStep, patchStep, resolveOutline, resultsMarkdown, revealPrivate, sessions, startSession, tally, totals, voterKey, votesUsed } from "./model";

const frame = (id: string, label: string, x: number, y: number): CanvasNode => ({ id, type: "group", label, x, y, width: 400, height: 300 });
const sticky = (id: string, text: string, x: number, y: number, extra: Partial<CanvasNode> = {}): CanvasNode => ({ id, type: "sticky", text, x, y, width: 100, height: 100, ...extra });

const board = (): CanvasDoc => ({
  version: "1.0",
  nodes: [frame("f1", "Welcome", 0, 0), frame("f2", "Ideas", 500, 0), frame("f3", "Next", 0, 400), sticky("a", "Fast onboarding", 520, 20, { author: "Alex" }), sticky("b", "Reports", 640, 20), { id: "t", type: "text", text: "Note", x: 760, y: 20, width: 100, height: 40 }, sticky("out", "Outside", 2000, 2000), sticky("h", "Secret", 520, 150, { hidden: true, author: "Sam" })],
  edges: [],
});

describe("outline", () => {
  it("follows reading order until a custom order is stored", () => {
    const d = board();
    expect(resolveOutline(d).map((s) => s.frame)).toEqual(["f1", "f2", "f3"]);
    const moved = moveStep(d, 2, 0);
    expect(resolveOutline(moved).map((s) => s.frame)).toEqual(["f3", "f1", "f2"]);
    expect(moved.outline).toEqual([{ frame: "f3" }, { frame: "f1" }, { frame: "f2" }]);
  });

  it("keeps notes and hidden steps, drops deleted frames, appends new ones", () => {
    let d = patchStep(board(), "f2", { notes: "Ten minutes", hidden: true });
    d = { ...d, outline: [...(d.outline as unknown[]), { frame: "gone" }], nodes: [...d.nodes, frame("f4", "Later", 900, 400)] };
    const steps = resolveOutline(d);
    expect(steps.map((s) => s.frame)).toEqual(["f1", "f2", "f3", "f4"]);
    expect(steps[1]).toMatchObject({ notes: "Ten minutes", hidden: true, label: "Ideas" });
    expect(resolveOutline(patchStep(d, "f2", { hidden: false }))[1].hidden).toBeUndefined();
  });
});

describe("private mode", () => {
  it("reveals with or without authors", () => {
    const withA = revealPrivate(board(), true).nodes.find((n) => n.id === "h")!;
    expect(withA.hidden).toBeUndefined();
    expect(withA.author).toBe("Sam");
    const without = revealPrivate(board(), false).nodes.find((n) => n.id === "h")!;
    expect(without.author).toBeUndefined();
    expect(revealPrivate(board(), false).nodes.find((n) => n.id === "a")!.author).toBe("Alex");
  });
});

describe("voting sessions", () => {
  const opts = { topic: "What matters?", votesPerPerson: 2, scope: ["f2"], anonymous: true, onlyStickies: true };

  it("limits votes per person, scope and item types", () => {
    const { doc, id } = startSession(board(), opts, "Alex", new Date(2026, 10, 26, 10, 0));
    const s = liveSession(doc)!;
    expect(s.id).toBe(id);
    expect(eligible(doc, s, doc.nodes.find((n) => n.id === "a")!)).toBe(true);
    expect(eligible(doc, s, doc.nodes.find((n) => n.id === "t")!)).toBe(false);
    expect(eligible(doc, s, doc.nodes.find((n) => n.id === "out")!)).toBe(false);
    const v1 = voterKey(s, 1, "Alex");
    expect(v1).toBe("v1");
    let d = castVote(doc, id, "a", v1, 1)!;
    d = castVote(d, id, "a", v1, 1)!;
    expect(castVote(d, id, "b", v1, 1)).toBeNull();
    expect(votesUsed(liveSession(d)!, v1)).toBe(2);
    d = castVote(d, id, "a", v1, -1)!;
    d = castVote(d, id, "b", v1, 1)!;
    d = castVote(d, id, "b", "v2", 1)!;
    expect(castVote(d, id, "out", "v2", 1)).toBeNull();
    expect(totals(liveSession(d)!)).toEqual({ votes: 3, voters: 2 });
    const r = tally(d, liveSession(d)!);
    expect(r.map((x) => [x.label, x.votes, x.voters])).toEqual([
      ["Reports", 2, 2],
      ["Fast onboarding", 1, 1],
    ]);
    expect(r[0].by).toEqual([]);
  });

  it("freezes results when it ends, so labels survive deleted items", () => {
    const { doc, id } = startSession(board(), { ...opts, anonymous: false }, "Alex");
    let d = castVote(doc, id, "a", "Alex", 1)!;
    d = endSession(d, id, new Date(2026, 10, 26, 10, 6));
    const s = sessions(d)[0];
    expect(s.endedAt).toBe("2026-11-26T10:06:00");
    expect(s.results).toEqual([{ node: "a", label: "Fast onboarding", votes: 1, voters: 1 }]);
    expect(castVote(d, id, "b", "Alex", 1)).toBeNull();
    const gone = { ...d, nodes: d.nodes.filter((n) => n.id !== "a") };
    expect(tally(gone, sessions(gone)[0])[0]).toMatchObject({ label: "Fast onboarding (deleted)", exists: false });
    expect(resultsMarkdown(d, s)).toBe("## Vote: What matters?\n\n2 votes per person · in Ideas · stickies only · 1 vote from 1 voter.\n\n1. Fast onboarding — 1 vote (Alex)");
  });

  it("starting a vote ends the one still running", () => {
    const a = startSession(board(), opts, "Alex");
    const b = startSession(a.doc, { ...opts, topic: "Second" }, "Alex");
    expect(sessions(b.doc).map((s) => [s.id, !!s.endedAt])).toEqual([
      ["vote-1", true],
      ["vote-2", false],
    ]);
  });
});

describe("camera", () => {
  it("eases from start to end and keeps both ends exact", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    const a = { x: 0, y: 0, k: 1 };
    const b = { x: -4000, y: -2000, k: 2 };
    const s = lerpView(a, b, 0, 1000, 800);
    expect(s.k).toBeCloseTo(1);
    expect(s.x).toBeCloseTo(0);
    const e = lerpView(a, b, 1, 1000, 800);
    expect(e.k).toBeCloseTo(2);
    expect(e.x).toBeCloseTo(-4000);
  });

  it("dips the zoom on long flights so the way stays readable", () => {
    const a = { x: 0, y: 0, k: 1 };
    const b = { x: -20000, y: 0, k: 1 };
    expect(lerpView(a, b, 0.5, 1000, 800).k).toBeLessThan(0.6);
    const near = { x: -200, y: 0, k: 1 };
    expect(lerpView(a, near, 0.5, 1000, 800).k).toBeCloseTo(1);
  });
});
