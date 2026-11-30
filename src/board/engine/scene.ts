// The scene: the board's items as the renderer and hit testing see them.
// Kept in sync with the React document incrementally (by object identity:
// the editor never mutates items, so an unchanged item keeps its object),
// with a spatial index for items and connectors, the paint order, and a
// connector geometry cache. During a drag the editor `patch`es the moving
// items here (the stash) and commits to the document once on release.
import type { CanvasDoc, CanvasEdge, CanvasNode } from "../../lib/api";
import { facingSides, edgePath, nodeBox, type Box, type EdgeGeometry, type Point } from "../model";
import { rotatePoint, rotationOf } from "../mural";
import { paintMargin, pathPoints } from "./paint";
import { SpatialIndex } from "./spatial";

export interface EdgeEntry {
  e: CanvasEdge;
  a: CanvasNode;
  b: CanvasNode;
  geo: EdgeGeometry;
  /** Anchors and control points, flat [x0, y0, x1, y1, …]. */
  pts: number[];
  curved: boolean;
  path: Path2D | null;
  box: Box;
}

export class Scene {
  nodes: CanvasNode[] = [];
  edges: CanvasEdge[] = [];
  byId = new Map<string, CanvasNode>();
  /** Paint order: frames (largest first), then the rest in document order. */
  z = new Map<string, number>();
  readonly index = new SpatialIndex(512);
  readonly edgeIndex = new SpatialIndex(512);
  readonly edgeGeo = new Map<string, EdgeEntry>();
  /** Connectors per item id. */
  private attached = new Map<string, Set<string>>();
  /** Bumped on every change (renderers cache by it). */
  version = 0;

  /** Take the document's current items (cheap when little changed). */
  sync(doc: CanvasDoc) {
    let changed = false;
    if (doc.nodes !== this.nodes) {
      changed = true;
      const next = new Map<string, CanvasNode>();
      for (const n of doc.nodes) {
        next.set(n.id, n);
        if (this.byId.get(n.id) !== n) this.index.set(n.id, paintBox(n));
      }
      for (const id of this.byId.keys()) if (!next.has(id)) this.index.delete(id);
      this.byId = next;
      this.nodes = doc.nodes;
      this.order();
    }
    if (changed || doc.edges !== this.edges) {
      changed = true;
      this.edges = doc.edges;
      const seen = new Set<string>();
      this.attached.clear();
      for (const e of doc.edges) {
        seen.add(e.id);
        this.attach(e);
        this.edge(e);
      }
      for (const id of [...this.edgeGeo.keys()])
        if (!seen.has(id)) {
          this.edgeGeo.delete(id);
          this.edgeIndex.delete(id);
        }
    }
    if (changed) this.version++;
  }

  /** Capture the originally visible ports of imported connectors when only one end moves. */
  pinMovingPorts(moving: ReadonlyMap<string, Point>): Map<string, CanvasEdge> {
    const pins = new Map<string, CanvasEdge>();
    for (const id of moving.keys()) {
      for (const edgeId of this.attached.get(id) ?? []) {
        const entry = this.edgeGeo.get(edgeId);
        if (!entry) continue;
        const { e, a, b } = entry;
        if ((e.fromSide && e.toSide) || (moving.has(a.id) && moving.has(b.id))) continue;
        const [from, to] = facingSides(a, b);
        pins.set(edgeId, { ...e, fromSide: e.fromSide ?? from, toSide: e.toSide ?? to });
      }
    }
    return pins;
  }

  /** Move items without a document commit (drag, resize, rotate in progress). */
  patch(nodes: CanvasNode[], ports?: ReadonlyMap<string, CanvasEdge>) {
    if (!nodes.length) return;
    const edges = new Set<string>();
    for (const n of nodes) {
      this.byId.set(n.id, n);
      this.index.set(n.id, paintBox(n));
      for (const id of this.attached.get(n.id) ?? []) edges.add(id);
    }
    for (const id of edges) {
      const g = this.edgeGeo.get(id);
      if (g) this.edge(ports?.get(id) ?? g.e);
    }
    this.version++;
  }

  private attach(e: CanvasEdge) {
    for (const id of [e.fromNode, e.toNode]) {
      let s = this.attached.get(id);
      if (!s) this.attached.set(id, (s = new Set()));
      s.add(e.id);
    }
  }

  private edge(e: CanvasEdge) {
    const a = this.byId.get(e.fromNode);
    const b = this.byId.get(e.toNode);
    const old = this.edgeGeo.get(e.id);
    if (!a || !b) {
      if (old) {
        this.edgeGeo.delete(e.id);
        this.edgeIndex.delete(e.id);
      }
      return;
    }
    if (old && old.e === e && old.a === a && old.b === b) return;
    const geo = edgePath(a, b, e);
    const pts = pathPoints(geo.d);
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      x1 = Math.min(x1, pts[i]);
      x2 = Math.max(x2, pts[i]);
      y1 = Math.min(y1, pts[i + 1]);
      y2 = Math.max(y2, pts[i + 1]);
    }
    // Room for the label and the arrowheads.
    const pad = e.label ? Math.max(24, e.label.length * 3.4 + 8) : 12;
    const box = { x: x1 - pad, y: y1 - pad, width: x2 - x1 + 2 * pad, height: y2 - y1 + 2 * pad };
    this.edgeGeo.set(e.id, { e, a, b, geo, pts, curved: geo.d.includes("C"), path: null, box });
    this.edgeIndex.set(e.id, box);
  }

  private order() {
    this.z.clear();
    const frames = this.nodes.filter((n) => n.type === "group").sort((a, b) => b.width * b.height - a.width * a.height);
    let i = 0;
    for (const f of frames) this.z.set(f.id, i++);
    for (const n of this.nodes) if (n.type !== "group") this.z.set(n.id, i++);
  }

  path(g: EdgeEntry): Path2D {
    return (g.path ??= new Path2D(g.geo.d));
  }

  /** Items whose painted area meets `b`, in paint order. */
  query(b: Box): CanvasNode[] {
    const ids = this.index.search(b);
    const out: CanvasNode[] = [];
    for (const id of ids) {
      const n = this.byId.get(id);
      if (n) out.push(n);
    }
    out.sort((p, q) => (this.z.get(p.id) ?? 0) - (this.z.get(q.id) ?? 0));
    return out;
  }

  queryEdges(b: Box): EdgeEntry[] {
    const out: EdgeEntry[] = [];
    for (const id of this.edgeIndex.search(b)) {
      const g = this.edgeGeo.get(id);
      if (g) out.push(g);
    }
    return out;
  }

  /**
   * The item under world point `p` (topmost; frames only when nothing else
   * is hit), like the DOM: items above connectors above frames. `tol` is the
   * stroke tolerance in world units for lines and ink.
   */
  hitNode(p: Point, tol: number, skip?: (n: CanvasNode) => boolean): CanvasNode | null {
    let best: CanvasNode | null = null;
    let bestZ = -1;
    let frame: CanvasNode | null = null;
    let frameZ = -1;
    for (const id of this.index.point(p.x, p.y, tol)) {
      const n = this.byId.get(id);
      if (!n || (skip && skip(n))) continue;
      if (!hitsItem(n, p, tol)) continue;
      const z = this.z.get(id) ?? 0;
      if (n.type === "group") {
        if (z > frameZ) {
          frame = n;
          frameZ = z;
        }
      } else if (z > bestZ) {
        best = n;
        bestZ = z;
      }
    }
    return best ?? frame;
  }

  /** The connector under `p` within `tol` world units (its label counts too). */
  hitEdge(p: Point, tol: number, skipNode?: string, k = 1): string | null {
    let best: string | null = null;
    let bestD = Infinity;
    for (const id of this.edgeIndex.point(p.x, p.y, tol)) {
      const g = this.edgeGeo.get(id);
      if (!g || g.e.fromNode === skipNode || g.e.toNode === skipNode) continue;
      if (g.e.label) {
        const lw = g.e.label.length * 6.8 + 16;
        if (Math.abs(p.x - g.geo.mid.x) <= lw / (2 * k) && Math.abs(p.y - g.geo.mid.y) <= 10 / k) return id;
      }
      const d = distToPath(g, p);
      if (d <= tol && d < bestD) {
        best = id;
        bestD = d;
      }
    }
    return best;
  }

  /** Items inside a world rectangle (marquee). */
  within(r: Box): CanvasNode[] {
    return this.query(r);
  }
}

/** World box an item paints into (with shadows, labels and arrowheads). */
export function paintBox(n: CanvasNode): Box {
  const b = nodeBox(n);
  const m = paintMargin(n);
  // Frame labels sit 28 units above the frame.
  const top = n.type === "group" ? 30 : m.t;
  return { x: b.x - m.l, y: b.y - top, width: b.width + m.l + m.r, height: b.height + top + m.b };
}

function segDist(p: Point, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l2)) : 0;
  return Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy));
}

function distToPath(g: EdgeEntry, p: Point): number {
  const v = g.pts;
  if (g.curved && v.length === 8) {
    // Cubic Bézier: sample 24 segments.
    let d = Infinity;
    let px = v[0];
    let py = v[1];
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const u = 1 - t;
      const x = u * u * u * v[0] + 3 * u * u * t * v[2] + 3 * u * t * t * v[4] + t * t * t * v[6];
      const y = u * u * u * v[1] + 3 * u * u * t * v[3] + 3 * u * t * t * v[5] + t * t * t * v[7];
      d = Math.min(d, segDist(p, px, py, x, y));
      px = x;
      py = y;
    }
    return d;
  }
  let d = Infinity;
  for (let i = 2; i + 1 < v.length; i += 2) d = Math.min(d, segDist(p, v[i - 2], v[i - 1], v[i], v[i + 1]));
  return d;
}

/** Whether `p` hits item `n` (rotation-aware; lines by their stroke, ink by its box as in the DOM). */
export function hitsItem(n: CanvasNode, p: Point, tol: number): boolean {
  const deg = rotationOf(n);
  const q = deg ? rotatePoint(p, { x: n.x + n.width / 2, y: n.y + n.height / 2 }, -deg) : p;
  if (n.type === "line") {
    const pts = n.points ?? [];
    const t = Math.max(7, tol);
    for (let i = 1; i < pts.length; i++) if (segDist(q, n.x + pts[i - 1][0], n.y + pts[i - 1][1], n.x + pts[i][0], n.y + pts[i][1]) <= t) return true;
    // The label (a 180 × 28 box at the middle) is clickable too.
    if (n.text && pts.length) {
      const a = pts[Math.floor((pts.length - 1) / 2)];
      const b = pts[Math.ceil((pts.length - 1) / 2)];
      const cx = n.x + (a[0] + b[0]) / 2;
      const cy = n.y + (a[1] + b[1]) / 2;
      if (Math.abs(q.x - cx) <= 90 && Math.abs(q.y - cy) <= 14) return true;
    }
    return false;
  }
  if (n.type === "group") {
    // The frame body and its label row above it.
    if (q.x >= n.x && q.x <= n.x + n.width && q.y >= n.y - 28 && q.y <= n.y + n.height) return true;
    return false;
  }
  return q.x >= n.x && q.x <= n.x + n.width && q.y >= n.y && q.y <= n.y + n.height;
}
