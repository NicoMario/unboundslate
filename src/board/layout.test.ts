import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasNode } from "../lib/api";
import { applyLayout, arrangeFrame, gridColumns, layoutForKey, readingOrder, runLayout, spread, stack, tidy, treeLayout } from "./layout";

const n = (id: string, x: number, y: number, w = 100, h = 100, extra: Partial<CanvasNode> = {}): CanvasNode => ({ id, type: "sticky", x, y, width: w, height: h, ...extra });
const doc = (nodes: CanvasNode[], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ version: "1.0", nodes, edges });
const overlap = (a: CanvasNode, b: CanvasNode) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const noOverlap = (ns: CanvasNode[]) => ns.every((a, i) => ns.slice(i + 1).every((b) => !overlap(a, b)));

describe("layout", () => {
  it("reads rows top to bottom, then left to right", () => {
    const items = [n("c", 300, 10), n("a", 0, 0), n("d", 0, 200), n("b", 150, 30)];
    expect(readingOrder(items).map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("tidy makes a grid with equal gaps and keeps reading order", () => {
    const messy = [n("a", 3, 5), n("b", 140, -10), n("c", 290, 12), n("d", 10, 160), n("e", 160, 170, 80, 120), n("f", 300, 150)];
    const out = applyLayout(doc(messy), tidy(messy, 24)).nodes;
    expect(noOverlap(out)).toBe(true);
    const xs = [...new Set(out.map((x) => x.x))].sort((a, b) => a - b);
    const ys = [...new Set(out.map((x) => x.y))].sort((a, b) => a - b);
    expect(xs.length).toBe(3);
    expect(ys.length).toBe(2);
    expect(xs[1] - xs[0]).toBe(124);
    expect(xs[2] - xs[1]).toBe(124);
    expect(ys[1] - ys[0]).toBe(144);
    expect(readingOrder(out).map((x) => x.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("grid columns follow the aspect of the selection", () => {
    expect(gridColumns(12, 100, 100, { width: 1200, height: 100 })).toBeGreaterThan(gridColumns(12, 100, 100, { width: 100, height: 1200 }));
    expect(gridColumns(1, 100, 100, { width: 1, height: 1 })).toBe(1);
  });

  it("arranges a frame as a cluster and grows it to fit", () => {
    const f = n("f", 0, 0, 400, 200, { type: "group", label: "Ideas" });
    const items = Array.from({ length: 7 }, (_, i) => n(`s${i}`, 40 + i * 13, 40 + (i % 2) * 7));
    const d = doc([f, ...items]);
    const r = arrangeFrame(d, "f");
    expect(r.positions.size).toBe(7);
    const out = applyLayout(d, r.positions, new Map([["f", r.frame]])).nodes;
    const frame = out[0];
    expect(frame.height).toBeGreaterThan(200);
    expect(noOverlap(out.slice(1))).toBe(true);
    for (const s of out.slice(1)) {
      expect(s.x).toBeGreaterThanOrEqual(frame.x);
      expect(s.x + s.width).toBeLessThanOrEqual(frame.x + frame.width);
      expect(s.y + s.height).toBeLessThanOrEqual(frame.y + frame.height);
    }
  });

  it("keeps a frame's hint text above the grid", () => {
    const f = n("f", 0, 0, 600, 600, { type: "group" });
    const hint = n("h", 32, 32, 536, 40, { type: "text", text: "Hint" });
    const d = doc([f, hint, n("a", 300, 300), n("b", 100, 400)]);
    const r = arrangeFrame(d, "f");
    expect(r.positions.has("h")).toBe(false);
    expect(Math.min(...[...r.positions.values()].map((p) => p.y))).toBeGreaterThanOrEqual(72);
  });

  it("lays out a mind map as a tree from its root", () => {
    const root = n("r", 0, 0, 200, 100);
    const kids = [n("a", 50, 400), n("b", 600, -300), n("c", -200, 100)];
    const grand = [n("a1", 0, 0), n("a2", 0, 0)];
    const d = doc([root, ...kids, ...grand], [
      { id: "e1", fromNode: "r", toNode: "a" },
      { id: "e2", fromNode: "r", toNode: "b" },
      { id: "e3", fromNode: "r", toNode: "c" },
      { id: "e4", fromNode: "a", toNode: "a1" },
      { id: "e5", fromNode: "a", toNode: "a2" },
      { id: "loop", fromNode: "a2", toNode: "r" },
    ]);
    const out = applyLayout(d, treeLayout(d)).nodes;
    const at = (id: string) => out.find((x) => x.id === id)!;
    expect(at("r")).toMatchObject({ x: 0, y: 0 });
    for (const k of ["a", "b", "c"]) expect(at(k).x).toBe(296);
    expect(at("a1").x).toBe(296 + 100 + 96);
    expect(noOverlap(out)).toBe(true);
    // Siblings keep their vertical order (b was highest).
    expect(at("b").y).toBeLessThan(at("c").y);
    expect(at("c").y).toBeLessThan(at("a").y);
    // The block of children is centred on the root.
    const ys = ["a", "b", "c"].map((k) => at(k).y + 50);
    expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 50)).toBeLessThanOrEqual(80);
  });

  it("stacks into a pile and spreads the pile out again", () => {
    const items = [n("a", 0, 0), n("b", 500, 0), n("c", 0, 500)];
    const piled = applyLayout(doc(items), stack(items)).nodes;
    expect(piled.map((x) => [x.x, x.y])).toEqual([
      [0, 0],
      [12, 12],
      [24, 24],
    ]);
    const spreadOut = applyLayout(doc(piled), spread(piled)).nodes;
    expect(noOverlap(spreadOut)).toBe(true);
  });

  it("runs from the selection, skips locked items and reports no-ops", () => {
    const d = doc([n("a", 0, 0), n("b", 7, 300), n("x", 900, 900, 100, 100, { locked: true })]);
    const r = runLayout(d, new Set(["a", "b", "x"]), "tidy")!;
    expect(r.nodes.find((x) => x.id === "x")).toMatchObject({ x: 900, y: 900 });
    expect(runLayout(r, new Set(["a", "b", "x"]), "tidy")).toBeNull();
    expect(runLayout(d, new Set(), "tidy")).toBeNull();
  });

  it("maps ⌥ keys by code", () => {
    expect(layoutForKey({ altKey: true, metaKey: false, ctrlKey: false, code: "KeyG" })).toBe("tidy");
    expect(layoutForKey({ altKey: false, metaKey: false, ctrlKey: false, code: "KeyG" })).toBeNull();
    expect(layoutForKey({ altKey: true, metaKey: false, ctrlKey: false, code: "KeyT" })).toBeNull();
    expect(layoutForKey({ altKey: true, metaKey: true, ctrlKey: false, code: "KeyT" })).toBeNull();
  });
});
