import { describe, expect, it } from "vitest";
import { SpatialIndex } from "./spatial";
import { bitmapScale, HYSTERESIS, LOD_FULL, LOD_GREEK, lodLevel, samePaint } from "./renderer";
import { clampK, decay, easeOutCubic, K_MAX, K_MIN, lerpView, normalizeWheel, releaseVelocity, toWorld, viewAt, wheelZoomFactor, zoomAround } from "./camera";
import { History } from "../model";
import { syntheticBoard } from "./synth";

describe("spatial index", () => {
  it("finds what intersects a box, each id once", () => {
    const ix = new SpatialIndex(100);
    ix.set("a", { x: 0, y: 0, width: 50, height: 50 });
    ix.set("big", { x: -500, y: -500, width: 1000, height: 1000 });
    ix.set("far", { x: 5000, y: 5000, width: 10, height: 10 });
    expect(ix.search({ x: 10, y: 10, width: 5, height: 5 }).sort()).toEqual(["a", "big"]);
    expect(ix.search({ x: 4990, y: 4990, width: 20, height: 20 })).toEqual(["far"]);
    expect(ix.point(200, 200)).toEqual(["big"]);
  });
  it("moves and deletes incrementally", () => {
    const ix = new SpatialIndex(100);
    ix.set("a", { x: 0, y: 0, width: 50, height: 50 });
    ix.set("a", { x: 1000, y: 1000, width: 50, height: 50 });
    expect(ix.point(10, 10)).toEqual([]);
    expect(ix.point(1010, 1010)).toEqual(["a"]);
    ix.delete("a");
    expect(ix.size).toBe(0);
    expect(ix.point(1010, 1010)).toEqual([]);
  });
  it("agrees with a linear scan on a synthetic board", () => {
    const doc = syntheticBoard(2000);
    const ix = new SpatialIndex(512);
    for (const n of doc.nodes) ix.set(n.id, n);
    for (const q of [
      { x: 0, y: 0, width: 800, height: 600 },
      { x: 3000, y: 1500, width: 2000, height: 3000 },
      { x: -100, y: -100, width: 1e6, height: 1e6 },
    ]) {
      const want = doc.nodes.filter((n) => n.x <= q.x + q.width && n.x + n.width >= q.x && n.y <= q.y + q.height && n.y + n.height >= q.y).map((n) => n.id);
      expect(ix.search(q).sort()).toEqual(want.sort());
    }
  });
});

describe("level of detail", () => {
  it("picks blocks, greeked text and full detail by on-screen size", () => {
    expect(lodLevel(4, undefined)).toBe(0);
    expect(lodLevel(LOD_GREEK + 1, undefined)).toBe(1);
    expect(lodLevel(LOD_FULL + 1, undefined)).toBe(2);
  });
  it("uses hysteresis so items do not flicker at a threshold", () => {
    const at = LOD_FULL * 1.05;
    expect(lodLevel(at, 1)).toBe(1); // not enough to go up
    expect(lodLevel(at, 2)).toBe(2); // enough to stay
    expect(lodLevel(LOD_FULL * HYSTERESIS + 0.1, 1)).toBe(2);
    expect(lodLevel(LOD_FULL / HYSTERESIS - 0.1, 2)).toBe(1);
  });
  it("rasterises at the exact scale at rest and at √2 buckets while zooming", () => {
    expect(bitmapScale(0.83, false)).toBe(0.83);
    const b = bitmapScale(0.83, true);
    expect(b).toBeGreaterThanOrEqual(0.83);
    expect(b / 0.83).toBeLessThan(Math.SQRT2 + 1e-9);
    expect(bitmapScale(1, true)).toBeCloseTo(1);
  });
  it("keeps a bitmap for an item that only moved", () => {
    const a = { id: "s", type: "sticky" as const, x: 0, y: 0, width: 200, height: 200, text: "Hi" };
    expect(samePaint(a, { ...a, x: 40, y: 8 })).toBe(true);
    expect(samePaint(a, { ...a, text: "Ho" })).toBe(false);
    expect(samePaint(a, { ...a, width: 210 })).toBe(false);
  });
});

describe("camera math", () => {
  it("zooms around a fixed screen point within 2 %–800 %", () => {
    const v = zoomAround({ x: 10, y: 20, k: 1 }, 300, 200, 2);
    const w0 = toWorld({ x: 10, y: 20, k: 1 }, 300, 200);
    const w1 = toWorld(v, 300, 200);
    expect(w1.x).toBeCloseTo(w0.x);
    expect(w1.y).toBeCloseTo(w0.y);
    expect(clampK(0.001)).toBe(K_MIN);
    expect(clampK(100)).toBe(K_MAX);
    expect(zoomAround({ x: 0, y: 0, k: 7 }, 0, 0, 4).k).toBe(K_MAX);
  });
  it("eases out and interpolates zoom geometrically", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
    const a = viewAt({ x: 0, y: 0 }, 0.5, 1000, 800);
    const b = viewAt({ x: 1000, y: 0 }, 2, 1000, 800);
    const m = lerpView(a, b, 0.5, 1000, 800);
    expect(m.k).toBeCloseTo(1);
    expect(toWorld(m, 500, 400).x).toBeCloseTo(500);
  });
  it("normalises wheel deltas and damps pinch steps", () => {
    expect(normalizeWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 })).toEqual({ dx: 0, dy: 48 });
    expect(normalizeWheel({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 700).dy).toBe(700);
    expect(wheelZoomFactor(-1000)).toBe(2);
    expect(wheelZoomFactor(1000)).toBe(0.5);
    expect(wheelZoomFactor(-10)).toBeCloseTo(Math.exp(0.1));
  });
  it("slows a fling independently of the frame rate", () => {
    const at60 = decay(decay(1, 16.67), 16.67);
    const at30 = decay(1, 33.34);
    expect(at60).toBeCloseTo(at30, 5);
    expect(decay(1, 16.67)).toBeLessThan(1);
    const v = releaseVelocity(
      [
        { t: 0, x: 0, y: 0 },
        { t: 40, x: 40, y: 20 },
      ],
      45,
    );
    expect(v.vx).toBeCloseTo(1);
    expect(v.vy).toBeCloseTo(0.5);
    expect(releaseVelocity([{ t: 0, x: 0, y: 0 }, { t: 10, x: 50, y: 0 }], 200).vx).toBe(0);
  });
});

describe("history", () => {
  it("keeps documents by reference (no serialisation)", () => {
    const h = new History();
    const a = syntheticBoard(10);
    const b = { ...a, nodes: a.nodes.slice(1) };
    h.push(a);
    expect(h.undo(b)).toBe(a);
    expect(h.redo(a)).toBe(b);
  });
});
