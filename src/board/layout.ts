// --- content --- Auto-layout for the board, as pure functions (tested):
// tidy a selection into a grid with equal gaps in reading order, arrange
// what sits in a frame as a cluster (the frame grows to fit), lay out a
// mind map as a tree, stack items into a pile and spread a pile out again.
// Every function returns new positions; `applyLayout` makes the new doc, so
// one layout is one undo step.
import type { CanvasDoc, CanvasNode } from "../lib/api";
import { bounds, contains, snap, type Point } from "./model";

export type Positions = Map<string, Point>;

export const TIDY_GAP = 24;
const FRAME_PAD = 32;

const movable = (n: CanvasNode) => n.type !== "line" && n.type !== "ink" && !n.locked;

/** Items in reading order: rows top to bottom (items whose centres are
 * within half a height of the row), then left to right. */
export function readingOrder<T extends { x: number; y: number; width: number; height: number }>(items: T[]): T[] {
  const byY = [...items].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x);
  const rows: T[][] = [];
  for (const n of byY) {
    const row = rows[rows.length - 1];
    const cy = n.y + n.height / 2;
    if (row) {
      const ry = row.reduce((s, r) => s + r.y + r.height / 2, 0) / row.length;
      const rh = Math.max(...row.map((r) => r.height));
      if (Math.abs(cy - ry) <= Math.max(rh, n.height) / 2) {
        row.push(n);
        continue;
      }
    }
    rows.push([n]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x - b.x));
}

/** Grid columns for `n` cells of `cw × ch` that keep roughly the aspect of `area`. */
export function gridColumns(n: number, cw: number, ch: number, area: { width: number; height: number }): number {
  if (n <= 1) return 1;
  const aspect = Math.max(0.2, Math.min(5, area.width / Math.max(1, area.height)));
  return Math.max(1, Math.min(n, Math.round(Math.sqrt((n * aspect * ch) / cw))));
}

/** Tidy up: a grid with equal gaps, in reading order, from the selection's top left. */
export function tidy(nodes: CanvasNode[], gap = TIDY_GAP, cols?: number): Positions {
  const items = readingOrder(nodes.filter(movable));
  const out: Positions = new Map();
  if (!items.length) return out;
  const b = bounds(items)!;
  const cw = Math.max(...items.map((n) => n.width));
  const ch = Math.max(...items.map((n) => n.height));
  const c = cols ?? gridColumns(items.length, cw, ch, b);
  items.forEach((n, i) => out.set(n.id, { x: snap(b.x) + (i % c) * (cw + gap), y: snap(b.y) + Math.floor(i / c) * (ch + gap) }));
  return out;
}

/** What a frame holds (not frames that are as big or bigger). */
export function membersOf(doc: CanvasDoc, frame: CanvasNode): CanvasNode[] {
  return doc.nodes.filter((n) => n.id !== frame.id && contains(frame, n) && !(n.type === "group" && n.width * n.height >= frame.width * frame.height));
}

/** Arrange a frame's items as a cluster: a grid inside it; the frame grows to fit. */
export function arrangeFrame(doc: CanvasDoc, frameId: string, gap = TIDY_GAP): { positions: Positions; frame: { width: number; height: number } } {
  const f = doc.nodes.find((n) => n.id === frameId && n.type === "group");
  const positions: Positions = new Map();
  if (!f) return { positions, frame: { width: 0, height: 0 } };
  const items = readingOrder(membersOf(doc, f).filter((n) => movable(n) && n.type !== "group"));
  if (!items.length) return { positions, frame: { width: f.width, height: f.height } };
  const cw = Math.max(...items.map((n) => n.width));
  const ch = Math.max(...items.map((n) => n.height));
  // Text at the top of a frame (its hint) stays; the grid starts below it.
  const head = items.filter((n) => n.type === "text" && n.y < f.y + FRAME_PAD + 64);
  const rest = items.filter((n) => !head.includes(n));
  const top = f.y + FRAME_PAD + (head.length ? Math.max(...head.map((h) => h.y + h.height - f.y - FRAME_PAD)) + 16 : 0);
  const cols = Math.max(1, Math.floor((f.width - 2 * FRAME_PAD + gap) / (cw + gap)));
  rest.forEach((n, i) => positions.set(n.id, { x: f.x + FRAME_PAD + (i % cols) * (cw + gap), y: top + Math.floor(i / cols) * (ch + gap) }));
  const rows = Math.ceil(rest.length / cols);
  const need = top - f.y + rows * ch + (rows - 1) * gap + FRAME_PAD;
  return { positions, frame: { width: f.width, height: Math.max(f.height, need) } };
}

/** Mind-map layout: every tree among the items, children to the right of
 * their parent, siblings stacked and centred on it. Roots stay in place. */
export function treeLayout(doc: CanvasDoc, ids?: Set<string>, hgap = 96, vgap = TIDY_GAP): Positions {
  const nodes = doc.nodes.filter((n) => (!ids || ids.has(n.id)) && movable(n) && n.type !== "group");
  const inSet = new Set(nodes.map((n) => n.id));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kids = new Map<string, string[]>();
  const parent = new Map<string, string>();
  const hasParent = { has: (id: string) => parent.has(id) };
  // An edge back into an ancestor would close a loop: it is not part of the tree.
  const ancestor = (of: string, id: string) => {
    for (let p = of, i = 0; i < 10000; i++) {
      if (p === id) return true;
      const up = parent.get(p);
      if (!up) return false;
      p = up;
    }
    return true;
  };
  for (const e of doc.edges) {
    if (!inSet.has(e.fromNode) || !inSet.has(e.toNode) || e.fromNode === e.toNode || parent.has(e.toNode) || ancestor(e.fromNode, e.toNode)) continue;
    parent.set(e.toNode, e.fromNode);
    kids.set(e.fromNode, [...(kids.get(e.fromNode) ?? []), e.toNode]);
  }
  for (const [k, v] of kids) kids.set(k, v.sort((a, b) => byId.get(a)!.y - byId.get(b)!.y));
  const out: Positions = new Map();
  const seen = new Set<string>();
  // Height a subtree needs.
  const size = new Map<string, number>();
  const measure = (id: string, path: Set<string>): number => {
    if (path.has(id)) return 0;
    const n = byId.get(id)!;
    const ch = (kids.get(id) ?? []).filter((c) => !path.has(c));
    const p = new Set(path).add(id);
    const sum = ch.reduce((s, c, i) => s + measure(c, p) + (i ? vgap : 0), 0);
    const h = Math.max(n.height, sum);
    size.set(id, h);
    return h;
  };
  const place = (id: string, x: number, top: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    const n = byId.get(id)!;
    const h = size.get(id) ?? n.height;
    out.set(id, { x, y: Math.round(top + (h - n.height) / 2) });
    const ch = (kids.get(id) ?? []).filter((c) => !seen.has(c));
    const sum = ch.reduce((s, c, i) => s + (size.get(c) ?? 0) + (i ? vgap : 0), 0);
    let y = top + (h - sum) / 2;
    for (const c of ch) {
      place(c, x + n.width + hgap, y);
      y += (size.get(c) ?? 0) + vgap;
    }
  };
  const roots = nodes.filter((n) => kids.has(n.id) && !hasParent.has(n.id));
  for (const r of roots) {
    const h = measure(r.id, new Set());
    // The root keeps its place: the block is centred on it.
    const top = r.y + r.height / 2 - h / 2;
    place(r.id, r.x, top);
    out.set(r.id, { x: r.x, y: r.y });
  }
  return out;
}

/** Stack: a pile with a small offset, in reading order (top item last). */
export function stack(nodes: CanvasNode[], offset = 12): Positions {
  const items = readingOrder(nodes.filter(movable));
  const out: Positions = new Map();
  if (!items.length) return out;
  const { x, y } = items[0];
  items.forEach((n, i) => out.set(n.id, { x: x + i * offset, y: y + i * offset }));
  return out;
}

/** Spread: a pile laid out again as a roomy grid (stacked order kept). */
export function spread(nodes: CanvasNode[], gap = 48): Positions {
  const items = nodes.filter(movable);
  const out: Positions = new Map();
  if (!items.length) return out;
  // Order of the pile: the further down-right, the later.
  const order = [...items].sort((a, b) => a.x + a.y - (b.x + b.y));
  const cw = Math.max(...items.map((n) => n.width));
  const ch = Math.max(...items.map((n) => n.height));
  const cols = Math.ceil(Math.sqrt(order.length));
  const b = bounds(items)!;
  order.forEach((n, i) => out.set(n.id, { x: snap(b.x) + (i % cols) * (cw + gap), y: snap(b.y) + Math.floor(i / cols) * (ch + gap) }));
  return out;
}

/** The doc with new positions (and frame sizes). */
export function applyLayout(doc: CanvasDoc, pos: Positions, sizes: Map<string, { width: number; height: number }> = new Map()): CanvasDoc {
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      const p = pos.get(n.id);
      const s = sizes.get(n.id);
      return p || s ? { ...n, ...(p ?? {}), ...(s ?? {}) } : n;
    }),
  };
}

export type LayoutAction = "tidy" | "cluster" | "tree" | "stack" | "spread";

/** Run a layout on the selection (frames in it are arranged as clusters).
 * Returns null when there is nothing to move. */
export function runLayout(doc: CanvasDoc, sel: Set<string>, action: LayoutAction): CanvasDoc | null {
  const chosen = doc.nodes.filter((n) => sel.has(n.id));
  if (!chosen.length && action !== "tree" && action !== "cluster") return null;
  let pos: Positions = new Map();
  const sizes = new Map<string, { width: number; height: number }>();
  if (action === "cluster") {
    const frames = (chosen.length ? chosen : doc.nodes).filter((n) => n.type === "group");
    // A sticky selected inside a frame arranges that frame.
    for (const n of chosen.filter((c) => c.type !== "group")) {
      const f = doc.nodes.filter((x) => x.type === "group" && contains(x, n)).sort((a, b) => a.width * a.height - b.width * b.height)[0];
      if (f && !frames.includes(f)) frames.push(f);
    }
    for (const f of frames) {
      const r = arrangeFrame(doc, f.id);
      r.positions.forEach((p, id) => pos.set(id, p));
      sizes.set(f.id, r.frame);
    }
  } else if (action === "tree") pos = treeLayout(doc, chosen.length ? sel : undefined);
  else {
    const items = chosen.filter((n) => n.type !== "group");
    pos = action === "tidy" ? tidy(items) : action === "stack" ? stack(items) : spread(items);
  }
  const changed = [...pos].some(([id, p]) => {
    const n = doc.nodes.find((x) => x.id === id);
    return n && (n.x !== p.x || n.y !== p.y);
  }) || [...sizes].some(([id, s]) => {
    const n = doc.nodes.find((x) => x.id === id);
    return n && (n.width !== s.width || n.height !== s.height);
  });
  return changed ? applyLayout(doc, pos, sizes) : null;
}

/** Keyboard: ⌥ plus a letter (by key code, since ⌥ changes the character on a Mac). */
// ⌥T (timer), ⌥C (celebrate) and the other facilitation keys are taken.
export const LAYOUT_KEYS: Record<string, LayoutAction> = { KeyG: "tidy", KeyF: "cluster", KeyM: "tree", KeyS: "stack", KeyD: "spread" };

export function layoutForKey(e: { altKey: boolean; metaKey: boolean; ctrlKey: boolean; code: string }): LayoutAction | null {
  if (!e.altKey || e.metaKey || e.ctrlKey) return null;
  return LAYOUT_KEYS[e.code] ?? null;
}
