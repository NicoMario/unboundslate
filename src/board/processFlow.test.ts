import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasEdge, CanvasNode } from "../lib/api";
import { anchor, SIDES } from "./model";
import { orthogonal } from "./orthogonal";
import { insertStep, reconnect, revealStep } from "./processFlow";
import { Scene } from "./engine/scene";

const shape = (id: string, x: number, y = 0): CanvasNode => ({ id, type: "shape", x, y, width: 100, height: 64 });
const a = shape("decision", 0), b = shape("approval", 400), step = shape("check", 180);
const edge: CanvasEdge = { id: "branch", fromNode: a.id, fromSide: "right", toNode: b.id, toSide: "left", label: "Ja", color: "5", fromEnd: "arrow", toEnd: "none", style: { route: "elbow", dash: "dashed" }, extension: "preserve" };
const doc: CanvasDoc = { version: "1.0", nodes: [a, b, step], edges: [edge] };

describe("process edits", () => {
  it("keeps branch identity, its label and the two outer decorations when splitting", () => {
    const result = insertStep(doc, edge, step, "continue");
    expect(result.edges).toEqual([
      { ...edge, toNode: step.id, toSide: "left" },
      { id: "continue", fromNode: step.id, fromSide: "right", toNode: b.id, toSide: "left", color: "5", style: edge.style, toEnd: "none" },
    ]);
    expect(doc.edges).toEqual([edge]);
    expect(insertStep(doc, edge, a, "bad")).toBe(doc);
  });
  it("changes exactly one port when moving either end of a named branch", () => {
    expect(reconnect(edge, "from", step.id, "top")).toEqual({ ...edge, fromNode: step.id, fromSide: "top" });
    expect(reconnect(edge, "to", step.id, "bottom")).toEqual({ ...edge, toNode: step.id, toSide: "bottom" });
  });
  it("keeps the next step in reach without moving the camera for an already visible step", () => {
    const view = { x: 0, y: 150, k: 1 };
    expect(revealStep(step, view, 600, 400)).toEqual({ x: 0, y: 150 });
    expect(revealStep(b, view, 450, 400).x).toBe(-90);
  });
  it("pins an omitted legacy port across a drag while preserving an explicit port and internal group edges", () => {
    const scene = new Scene();
    const original = { ...edge, fromSide: undefined };
    scene.sync({ ...doc, edges: [original] });
    const pins = scene.pinMovingPorts(new Map([[a.id, a]]));
    expect(pins.get(edge.id)).toEqual({ ...original, fromSide: "right" });
    expect(scene.pinMovingPorts(new Map([[a.id, a], [b.id, b]])).size).toBe(0);
    scene.patch([{ ...a, x: 580 }], pins);
    expect(scene.edgeGeo.get(edge.id)?.geo.from).toEqual({ x: 680, y: 32 });
    expect(original.fromSide).toBeUndefined();
  });
  it("hits a nearby connector by its route, excluding the dragged shape's own edges", () => {
    const scene = new Scene();
    scene.sync(doc);
    expect(scene.hitEdge({ x: 190, y: 39 }, 10, step.id)).toBe(edge.id);
    expect(scene.hitEdge({ x: 190, y: 39 }, 10, a.id)).toBeNull();
  });
});

describe("endpoint-local orthogonal routing", () => {
  for (const target of [shape("close", 106), shape("return", -220, 96), shape("below", 20, 80)]) {
    it(`enters and leaves all 16 side pairs without crossing either endpoint: ${target.id}`, () => {
      for (const s of SIDES) for (const t of SIDES) {
        const start = anchor(a, s), end = anchor(target, t);
        const pts = orthogonal(start, s, end, t, [a, target]);
        expect(pts[0]).toEqual(start);
        expect(pts.at(-1)).toEqual(end);
        for (let i = 1; i < pts.length; ++i) {
          const p = pts[i - 1], q = pts[i];
          expect(p.x === q.x || p.y === q.y).toBe(true);
          expect(p).not.toEqual(q);
          for (const box of [a, target]) {
            const crosses = Math.max(p.x, q.x) > box.x && Math.min(p.x, q.x) < box.x + box.width &&
              Math.max(p.y, q.y) > box.y && Math.min(p.y, q.y) < box.y + box.height;
            expect(crosses, `${s} → ${t}, ${JSON.stringify(pts)}`).toBe(false);
          }
        }
      }
    });
  }
});
