// Pure board logic for the interactive canvas: geometry, connectors, frame
// membership, mindmap placement, culling and history. No React, unit-tested.
import type { CanvasDoc, CanvasEdge, CanvasNode, Side } from "../lib/api";
import { dropOrphanComments, regroup, rotatePoint, rotatedBounds, rotationOf } from "./mural";

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface View {
  x: number;
  y: number;
  /** Zoom factor. */
  k: number;
}

export const SIDES: Side[] = ["top", "right", "bottom", "left"];
export const GRID = 8;
export const snap = (v: number) => Math.round(v / GRID) * GRID;

/** JSON Canvas colour presets mapped to the v3 tokens (plus red and violet for workshops). */
export const PRESETS: Record<string, string> = {
  "1": "#E5484D",
  "2": "#F59E0B",
  "3": "#F5A524",
  "4": "#34D399",
  "5": "#38BDF8",
  "6": "#A78BFA",
};

export function colorOf(c?: string): string | null {
  if (!c) return null;
  return PRESETS[c] ?? (/^#[0-9a-f]{3,8}$/i.test(c) ? c : null);
}

/** Anchor of a side, turned with the item when it is rotated. */
export function anchor(b: Box, side: Side): Point {
  const p = flatAnchor(b, side);
  const deg = rotationOf(b);
  return deg ? rotatePoint(p, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, deg) : p;
}

function flatAnchor(b: Box, side: Side): Point {
  switch (side) {
    case "top":
      return { x: b.x + b.width / 2, y: b.y };
    case "right":
      return { x: b.x + b.width, y: b.y + b.height / 2 };
    case "bottom":
      return { x: b.x + b.width / 2, y: b.y + b.height };
    case "left":
      return { x: b.x, y: b.y + b.height / 2 };
  }
}

const center = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** The side of `b` whose anchor is closest to `p` (magnetic anchors). */
export function nearestSide(b: Box, p: Point): Side {
  let best: Side = "left";
  let d = Infinity;
  for (const s of SIDES) {
    const a = anchor(b, s);
    const dd = Math.hypot(a.x - p.x, a.y - p.y);
    if (dd < d) {
      d = dd;
      best = s;
    }
  }
  return best;
}

/** Sides facing each other when an edge does not name them. */
export function facingSides(a: Box, b: Box): [Side, Side] {
  const ca = center(a);
  const cb = center(b);
  // Rotated items: the sides whose (turned) anchors face the other item.
  if (rotationOf(a) || rotationOf(b)) return [nearestSide(a, cb), nearestSide(b, ca)];
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

const DIR: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

export interface EdgeGeometry {
  d: string;
  mid: Point;
  from: Point;
  to: Point;
}

/** A connector between two anchors: a cubic Bézier leaving and entering
 * perpendicular to the sides (`curved`), a straight segment, or an
 * orthogonal path with right angles (`elbow`, process charts). */
export function edgePath(from: Box, to: Box, e: Pick<CanvasEdge, "fromSide" | "toSide"> & { style?: { route?: string } }): EdgeGeometry {
  const [fs, ts] = e.fromSide && e.toSide ? [e.fromSide, e.toSide] : facingSides(from, to);
  const sa = (e.fromSide ?? fs) as Side;
  const sb = (e.toSide ?? ts) as Side;
  const p1 = anchor(from, sa);
  const p2 = anchor(to, sb);
  const rd = (n: number) => Math.round(n * 10) / 10;
  const route = e.style?.route ?? "curved";
  if (route === "straight") {
    return { d: `M${rd(p1.x)} ${rd(p1.y)} L${rd(p2.x)} ${rd(p2.y)}`, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }, from: p1, to: p2 };
  }
  if (route === "elbow") {
    const pts = elbowPoints(p1, sa, p2, sb);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${rd(p.x)} ${rd(p.y)}`).join(" ");
    return { d, mid: polylineMid(pts), from: p1, to: p2 };
  }
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const c = Math.max(36, Math.min(160, dist / 2.5));
  const d1 = rotatePoint(DIR[sa], { x: 0, y: 0 }, rotationOf(from));
  const d2 = rotatePoint(DIR[sb], { x: 0, y: 0 }, rotationOf(to));
  const c1 = { x: p1.x + d1.x * c, y: p1.y + d1.y * c };
  const c2 = { x: p2.x + d2.x * c, y: p2.y + d2.y * c };
  // Point at t = 0.5 on the curve, for the label.
  const mid = {
    x: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x,
    y: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y,
  };
  return { d: `M${rd(p1.x)} ${rd(p1.y)} C${rd(c1.x)} ${rd(c1.y)} ${rd(c2.x)} ${rd(c2.y)} ${rd(p2.x)} ${rd(p2.y)}`, mid, from: p1, to: p2 };
}

/** Right-angled route: leave each side by a stub, then meet in the middle. */
export function elbowPoints(p1: Point, s1: Side, p2: Point, s2: Side, stub = 24): Point[] {
  const a = { x: p1.x + DIR[s1].x * stub, y: p1.y + DIR[s1].y * stub };
  const b = { x: p2.x + DIR[s2].x * stub, y: p2.y + DIR[s2].y * stub };
  const horizontal = s1 === "left" || s1 === "right";
  const pts: Point[] = [p1, a];
  if (horizontal === (s2 === "left" || s2 === "right")) {
    if (horizontal) {
      const mx = (a.x + b.x) / 2;
      pts.push({ x: mx, y: a.y }, { x: mx, y: b.y });
    } else {
      const my = (a.y + b.y) / 2;
      pts.push({ x: a.x, y: my }, { x: b.x, y: my });
    }
  } else if (horizontal) pts.push({ x: b.x, y: a.y });
  else pts.push({ x: a.x, y: b.y });
  pts.push(b, p2);
  // Drop points that do not turn.
  return pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const prev = pts[i - 1];
    const next = pts[i + 1];
    return !((prev.x === p.x && p.x === next.x) || (prev.y === p.y && p.y === next.y));
  });
}

function polylineMid(pts: Point[]): Point {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let half = lens.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lens.length; i++) {
    if (half <= lens[i] && lens[i] > 0) {
      const t = half / lens[i];
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
    }
    half -= lens[i];
  }
  return pts[0];
}

export interface Guides {
  dx: number;
  dy: number;
  /** World x of vertical guide lines and y of horizontal ones. */
  xs: number[];
  ys: number[];
}

/** Smart guides: nudge a moving box so its edges or centre line up with
 * another box when they come within `tol` (world units). */
export function alignGuides(moving: Box, others: Box[], tol: number): Guides {
  const mx = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
  const my = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
  let bestX: { d: number; at: number } | null = null;
  let bestY: { d: number; at: number } | null = null;
  for (const o of others) {
    const ox = [o.x, o.x + o.width / 2, o.x + o.width];
    const oy = [o.y, o.y + o.height / 2, o.y + o.height];
    for (const a of mx)
      for (const b of ox) {
        const d = b - a;
        if (Math.abs(d) <= tol && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: b };
      }
    for (const a of my)
      for (const b of oy) {
        const d = b - a;
        if (Math.abs(d) <= tol && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: b };
      }
  }
  return { dx: bestX?.d ?? 0, dy: bestY?.d ?? 0, xs: bestX ? [bestX.at] : [], ys: bestY ? [bestY.at] : [] };
}

/** Where a new connected element goes when a side handle is clicked. */
export function besideSlot(n: Box, side: Side, gap = 96): Box {
  const d = DIR[side];
  return {
    x: snap(n.x + d.x * (n.width + gap)),
    y: snap(n.y + d.y * (n.height + gap)),
    width: n.width,
    height: n.height,
  };
}

export function contains(frame: Box, b: Box): boolean {
  const c = center(b);
  return c.x >= frame.x && c.x <= frame.x + frame.width && c.y >= frame.y && c.y <= frame.y + frame.height;
}

/** The axis-aligned box an item covers (rotated items cover more). */
export const nodeBox = (n: Box): Box => (rotationOf(n) ? rotatedBounds(n) : n);

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Ids that move with a frame: everything whose centre lies inside it (recursively). */
export function frameMembers(nodes: CanvasNode[], frameId: string): string[] {
  const f = nodes.find((n) => n.id === frameId);
  if (!f || f.type !== "group") return [];
  return nodes.filter((n) => n.id !== f.id && contains(f, n) && !(n.type === "group" && n.width * n.height >= f.width * f.height)).map((n) => n.id);
}

export function bounds(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x1 = Math.min(...boxes.map((b) => b.x));
  const y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.width));
  const y2 = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** View that fits `b` into a viewport of `w × h` with padding. */
export function fitView(b: Box | null, w: number, h: number, pad = 64, maxK = 1.25): View {
  if (!b) return { x: w / 2, y: h / 2, k: 1 };
  // --- engine --- down to 2 % (engine/camera.ts K_MIN): a 25,000-item board fits
  const k = Math.max(0.02, Math.min(maxK, (w - 2 * pad) / Math.max(1, b.width), (h - 2 * pad) / Math.max(1, b.height)));
  return { k, x: w / 2 - (b.x + b.width / 2) * k, y: h / 2 - (b.y + b.height / 2) * k };
}

export const toWorld = (v: View, sx: number, sy: number): Point => ({ x: (sx - v.x) / v.k, y: (sy - v.y) / v.k });

/** Zoom by `factor` keeping the screen point (sx, sy) fixed. */
export function zoomAt(v: View, sx: number, sy: number, factor: number): View {
  const k = Math.min(8, Math.max(0.02, v.k * factor)); // --- engine --- zoom range 2 %–800 %
  return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k };
}

/** The world rectangle visible in a `w × h` viewport, grown by `margin` screen px. */
export function visibleRect(v: View, w: number, h: number, margin = 200): Box {
  return { x: (-v.x - margin) / v.k, y: (-v.y - margin) / v.k, width: (w + 2 * margin) / v.k, height: (h + 2 * margin) / v.k };
}

// ---------------------------------------------------------------------------

let seq = 0;
export function newId(prefix: string, taken: Set<string>): string {
  for (;;) {
    const id = `${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}`;
    if (!taken.has(id)) return id;
  }
}

/** Mindmap: where a new child (Tab) or sibling (Enter) of `node` goes. */
export function mindmapSlot(doc: CanvasDoc, node: CanvasNode, mode: "child" | "sibling"): { box: Box; parent: string | null } {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const parentId = mode === "child" ? node.id : doc.edges.find((e) => e.toNode === node.id)?.fromNode ?? null;
  const w = node.width;
  const h = node.height;
  if (mode === "sibling") {
    const siblings = parentId ? doc.edges.filter((e) => e.fromNode === parentId).map((e) => byId.get(e.toNode)).filter((n): n is CanvasNode => !!n) : [node];
    const lowest = Math.max(...siblings.map((s) => s.y + s.height), node.y + node.height);
    return { box: { x: node.x, y: snap(lowest + 24), width: w, height: h }, parent: parentId };
  }
  const kids = doc.edges.filter((e) => e.fromNode === node.id).map((e) => byId.get(e.toNode)).filter((n): n is CanvasNode => !!n);
  const x = snap(node.x + node.width + 96);
  const y = kids.length ? snap(Math.max(...kids.map((k) => k.y + k.height)) + 24) : node.y;
  return { box: { x, y, width: w, height: h }, parent: node.id };
}

/** Delete nodes and every edge touching them. */
export function removeNodes(doc: CanvasDoc, ids: Set<string>): CanvasDoc {
  // Comments on removed items go with them.
  return dropOrphanComments({ ...doc, nodes: doc.nodes.filter((n) => !ids.has(n.id)), edges: doc.edges.filter((e) => !ids.has(e.fromNode) && !ids.has(e.toNode) && !ids.has(e.id)) });
}

/** Copies of nodes (and the edges among them), offset and with fresh ids. */
export function duplicate(doc: CanvasDoc, ids: Set<string>, dx = 32, dy = 32): { doc: CanvasDoc; created: string[] } {
  const taken = new Set([...doc.nodes.map((n) => n.id), ...doc.edges.map((e) => e.id)]);
  const map = new Map<string, string>();
  const nodes = doc.nodes
    .filter((n) => ids.has(n.id))
    .map((n) => {
      const id = newId(n.type, taken);
      taken.add(id);
      map.set(n.id, id);
      return { ...n, id, x: n.x + dx, y: n.y + dy, votes: undefined, reactions: undefined };
    });
  const copies = regroup(nodes, () => {
    const g = newId("group", taken);
    taken.add(g);
    return g;
  });
  const edges = doc.edges
    .filter((e) => map.has(e.fromNode) && map.has(e.toNode))
    .map((e) => {
      const id = newId("edge", taken);
      taken.add(id);
      return { ...e, id, fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! };
    });
  return { doc: { ...doc, nodes: [...doc.nodes, ...copies], edges: [...doc.edges, ...edges] }, created: copies.map((n) => n.id) };
}

/** Frames in reading order (rows top to bottom, then left to right) for presenting. */
export function frameOrder(nodes: CanvasNode[]): CanvasNode[] {
  const frames = nodes.filter((n) => n.type === "group");
  return frames.sort((a, b) => (Math.abs(a.y - b.y) < 120 ? a.x - b.x : a.y - b.y));
}

// ---------------------------------------------------------------------------

/**
 * Undo / redo history (the canvas keeps its own). --- engine --- it keeps the
 * documents themselves, not JSON copies: the editor never mutates a
 * document or an item, so consecutive states share every unchanged item
 * (structural sharing). A step costs one array of references instead of a
 * serialisation of the whole board (O(change), not O(board)), and an undo
 * restores the exact objects, so the renderer's caches stay valid.
 */
export class History {
  private past: CanvasDoc[] = [];
  private future: CanvasDoc[] = [];
  constructor(private limit = 100) {}
  push(doc: CanvasDoc) {
    if (this.past[this.past.length - 1] === doc) return;
    this.past.push(doc);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: CanvasDoc): CanvasDoc | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }
  redo(current: CanvasDoc): CanvasDoc | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }
  get canUndo() {
    return this.past.length > 0;
  }
}
