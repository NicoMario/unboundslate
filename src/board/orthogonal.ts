import type { Side } from "../lib/api";
import type { Box, Point } from "./model";

const normals = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] } as const;

/** Endpoint-local routing. Fixed candidates keep the cost independent of scene density. */
export function orthogonal(start: Point, s: Side, end: Point, t: Side, boxes: Box[], stub = 24): Point[] {
  function lead(p: Point, side: Side, other: Point): Point {
    const [x, y] = normals[side];
    const gap = x * (other.x - p.x) + y * (other.y - p.y);
    let d = gap > 0 ? Math.min(stub, gap / 2) : stub;
    for (const box of boxes) {
      const crossesRow = box.y < p.y && p.y < box.y + box.height;
      const crossesColumn = box.x < p.x && p.x < box.x + box.width;
      const clearance = x && crossesRow ? (x > 0 ? box.x - p.x : p.x - box.x - box.width)
        : y && crossesColumn ? (y > 0 ? box.y - p.y : p.y - box.y - box.height) : -1;
      if (clearance > 0) d = Math.min(d, clearance / 2);
    }
    return { x: p.x + x * d, y: p.y + y * d };
  }
  const a = lead(start, s, end), b = lead(end, t, start);
  const viaX = (x: number) => [{ x, y: a.y }, { x, y: b.y }];
  const viaY = (y: number) => [{ x: a.x, y }, { x: b.x, y }];
  const horizontal = s === "left" || s === "right";
  const middle = horizontal ? viaX((a.x + b.x) / 2) : viaY((a.y + b.y) / 2);
  const candidates = [middle, [{ x: b.x, y: a.y }], [{ x: a.x, y: b.y }]];
  const left = Math.min(a.x, b.x, ...boxes.map(n => n.x)) - stub;
  const right = Math.max(a.x, b.x, ...boxes.map(n => n.x + n.width)) + stub;
  const top = Math.min(a.y, b.y, ...boxes.map(n => n.y)) - stub;
  const bottom = Math.max(a.y, b.y, ...boxes.map(n => n.y + n.height)) + stub;
  candidates.push(viaX(left), viaX(right), viaY(top), viaY(bottom));
  for (const x of [left, right]) for (const y of [top, bottom]) {
    candidates.push([{ x, y: a.y }, { x, y }, { x: b.x, y }], [{ x: a.x, y }, { x, y }, { x, y: b.y }]);
  }
  let best = [start, end], score = Infinity;
  for (const bends of candidates) {
    const points: Point[] = [];
    let cost = 0;
    for (const p of [start, a, ...bends, b, end]) {
      const prev = points.at(-1);
      if (prev) {
        if (prev.x === p.x && prev.y === p.y) continue;
        cost += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
        for (const box of boxes) {
          if (Math.max(p.x, prev.x) > box.x && Math.min(p.x, prev.x) < box.x + box.width &&
              Math.max(p.y, prev.y) > box.y && Math.min(p.y, prev.y) < box.y + box.height) cost += 1e7;
        }
        const last = points.at(-2);
        if (last && ((last.x === prev.x && prev.x === p.x) || (last.y === prev.y && prev.y === p.y))) {
          if ((prev.x-last.x)*(p.x-prev.x) + (prev.y-last.y)*(p.y-prev.y) < 0) cost += 1e6;
          else points.pop();
        }
      }
      points.push(p);
    }
    cost += points.length * .01;
    if (cost < score) { best = points; score = cost; }
    // A clear midpoint route is the stable choice as either endpoint moves.
    if (bends === middle && cost < 1e6) break;
  }
  return best;
}
