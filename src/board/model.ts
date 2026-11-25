// Pure board logic for the interactive canvas: geometry, connectors, frame
// membership, mindmap placement, culling and history. No React, unit-tested.
import type { CanvasDoc, CanvasEdge, CanvasNode, Side } from "../lib/api";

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

export function anchor(b: Box, side: Side): Point {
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

/** A cubic Bézier between two anchors, leaving and entering perpendicular to the sides. */
export function edgePath(from: Box, to: Box, e: Pick<CanvasEdge, "fromSide" | "toSide">): EdgeGeometry {
  const [fs, ts] = e.fromSide && e.toSide ? [e.fromSide, e.toSide] : facingSides(from, to);
  const p1 = anchor(from, (e.fromSide ?? fs) as Side);
  const p2 = anchor(to, (e.toSide ?? ts) as Side);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const c = Math.max(36, Math.min(160, dist / 2.5));
  const d1 = DIR[(e.fromSide ?? fs) as Side];
  const d2 = DIR[(e.toSide ?? ts) as Side];
  const c1 = { x: p1.x + d1.x * c, y: p1.y + d1.y * c };
  const c2 = { x: p2.x + d2.x * c, y: p2.y + d2.y * c };
  // Point at t = 0.5 on the curve, for the label.
  const mid = {
    x: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x,
    y: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y,
  };
  const r = (n: number) => Math.round(n * 10) / 10;
  return { d: `M${r(p1.x)} ${r(p1.y)} C${r(c1.x)} ${r(c1.y)} ${r(c2.x)} ${r(c2.y)} ${r(p2.x)} ${r(p2.y)}`, mid, from: p1, to: p2 };
}

export function contains(frame: Box, b: Box): boolean {
  const c = center(b);
  return c.x >= frame.x && c.x <= frame.x + frame.width && c.y >= frame.y && c.y <= frame.y + frame.height;
}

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
  const k = Math.max(0.1, Math.min(maxK, (w - 2 * pad) / Math.max(1, b.width), (h - 2 * pad) / Math.max(1, b.height)));
  return { k, x: w / 2 - (b.x + b.width / 2) * k, y: h / 2 - (b.y + b.height / 2) * k };
}

export const toWorld = (v: View, sx: number, sy: number): Point => ({ x: (sx - v.x) / v.k, y: (sy - v.y) / v.k });

/** Zoom by `factor` keeping the screen point (sx, sy) fixed. */
export function zoomAt(v: View, sx: number, sy: number, factor: number): View {
  const k = Math.min(4, Math.max(0.1, v.k * factor));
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
  return { ...doc, nodes: doc.nodes.filter((n) => !ids.has(n.id)), edges: doc.edges.filter((e) => !ids.has(e.fromNode) && !ids.has(e.toNode) && !ids.has(e.id)) };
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
      return { ...n, id, x: n.x + dx, y: n.y + dy, votes: undefined };
    });
  const edges = doc.edges
    .filter((e) => map.has(e.fromNode) && map.has(e.toNode))
    .map((e) => {
      const id = newId("edge", taken);
      taken.add(id);
      return { ...e, id, fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! };
    });
  return { doc: { ...doc, nodes: [...doc.nodes, ...nodes], edges: [...doc.edges, ...edges] }, created: nodes.map((n) => n.id) };
}

/** Frames in reading order (rows top to bottom, then left to right) for presenting. */
export function frameOrder(nodes: CanvasNode[]): CanvasNode[] {
  const frames = nodes.filter((n) => n.type === "group");
  return frames.sort((a, b) => (Math.abs(a.y - b.y) < 120 ? a.x - b.x : a.y - b.y));
}

// ---------------------------------------------------------------------------

/** Snapshot history for undo / redo (the canvas keeps its own). */
export class History {
  private past: string[] = [];
  private future: string[] = [];
  constructor(private limit = 100) {}
  push(doc: CanvasDoc) {
    const s = JSON.stringify(doc);
    if (this.past[this.past.length - 1] === s) return;
    this.past.push(s);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current: CanvasDoc): CanvasDoc | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(JSON.stringify(current));
    return JSON.parse(prev);
  }
  redo(current: CanvasDoc): CanvasDoc | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(JSON.stringify(current));
    return JSON.parse(next);
  }
  get canUndo() {
    return this.past.length > 0;
  }
}
