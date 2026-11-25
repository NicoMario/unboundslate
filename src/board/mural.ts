// Mural / Miro features as pure board logic: comments (threads on items,
// connectors or the board), reactions, rotation, groups without a frame,
// alignment and distribution. Stored as open JSON Canvas extensions
// (`comments` on the board; `reactions`, `rotation`, `group` on nodes) that
// the Rust topology describes for agents (core/canvas_mural.rs).
import type { CanvasDoc, CanvasNode } from "../lib/api";
import type { Box, Point } from "./model";

// ---- comments -------------------------------------------------------------

export interface CommentReply {
  id: string;
  author: string;
  /** Local time `YYYY-MM-DDTHH:MM:SS`. */
  at: string;
  text: string;
}

export interface CommentThread {
  id: string;
  /** Node or connector id; none for a comment pinned to the board at x / y. */
  target?: string;
  x?: number;
  y?: number;
  author: string;
  at: string;
  text: string;
  resolved?: boolean;
  replies?: CommentReply[];
}

/** Local time without offset, as the agent log writes it. */
export function isoLocal(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function getComments(doc: CanvasDoc): CommentThread[] {
  return Array.isArray(doc.comments) ? (doc.comments as CommentThread[]) : [];
}

export function withComments(doc: CanvasDoc, list: CommentThread[]): CanvasDoc {
  const next = { ...doc };
  if (list.length) next.comments = list;
  else delete next.comments;
  return next;
}

export function addThread(doc: CanvasDoc, t: Omit<CommentThread, "at"> & { at?: string }): CanvasDoc {
  return withComments(doc, [...getComments(doc), { ...t, text: t.text.trim(), at: t.at ?? isoLocal() }]);
}

export function addReply(doc: CanvasDoc, thread: string, r: Omit<CommentReply, "at"> & { at?: string }): CanvasDoc {
  return withComments(
    doc,
    getComments(doc).map((t) => (t.id === thread ? { ...t, resolved: false, replies: [...(t.replies ?? []), { ...r, text: r.text.trim(), at: r.at ?? isoLocal() }] } : t)),
  );
}

export function setResolved(doc: CanvasDoc, thread: string, resolved: boolean): CanvasDoc {
  return withComments(
    doc,
    getComments(doc).map((t) => (t.id === thread ? { ...t, resolved: resolved || undefined } : t)),
  );
}

export function deleteThread(doc: CanvasDoc, thread: string): CanvasDoc {
  return withComments(
    doc,
    getComments(doc).filter((t) => t.id !== thread),
  );
}

/** Threads on items or connectors that no longer exist go with them. */
export function dropOrphanComments(doc: CanvasDoc): CanvasDoc {
  const list = getComments(doc);
  if (!list.length) return doc;
  const ids = new Set([...doc.nodes.map((n) => n.id), ...doc.edges.map((e) => e.id)]);
  const kept = list.filter((t) => !t.target || ids.has(t.target));
  return kept.length === list.length ? doc : withComments(doc, kept);
}

/** Messages per target (threads plus replies), open threads only. */
export function commentCounts(doc: CanvasDoc): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of getComments(doc)) if (t.target && !t.resolved) m.set(t.target, (m.get(t.target) ?? 0) + 1 + (t.replies?.length ?? 0));
  return m;
}

// ---- reactions ------------------------------------------------------------

/** A small fixed set, drawn as monochrome glyphs (no emoji in the chrome). */
export const REACTIONS: { key: string; glyph: string; label: string }[] = [
  { key: "+1", glyph: "+1", label: "Agree" },
  { key: "check", glyph: "✓", label: "Done / yes" },
  { key: "question", glyph: "?", label: "Question" },
  { key: "important", glyph: "!", label: "Important" },
];

export type Reactions = Record<string, string[]>;

export function reactionsOf(n: CanvasNode): [string, string[]][] {
  const r = (n.reactions ?? {}) as Reactions;
  return REACTIONS.map((x) => [x.key, Array.isArray(r[x.key]) ? r[x.key] : []] as [string, string[]]).filter(([, who]) => who.length > 0);
}

/** Add `who`'s reaction, or take it back when it is already there. */
export function toggleReaction(n: CanvasNode, key: string, who: string): CanvasNode {
  const r: Reactions = { ...((n.reactions ?? {}) as Reactions) };
  const list = Array.isArray(r[key]) ? [...r[key]] : [];
  const i = list.indexOf(who);
  if (i >= 0) list.splice(i, 1);
  else list.push(who);
  if (list.length) r[key] = list;
  else delete r[key];
  const next = { ...n };
  if (Object.keys(r).length) next.reactions = r;
  else delete next.reactions;
  return next;
}

// ---- rotation -------------------------------------------------------------

export const rotationOf = (b: object): number => {
  const r = (b as { rotation?: unknown }).rotation;
  return typeof r === "number" && Number.isFinite(r) ? r : 0;
};

export function rotatePoint(p: Point, c: Point, deg: number): Point {
  if (!deg) return p;
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

export const centerOf = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

export function corners(b: Box): Point[] {
  const c = centerOf(b);
  const deg = rotationOf(b);
  return [
    { x: b.x, y: b.y },
    { x: b.x + b.width, y: b.y },
    { x: b.x + b.width, y: b.y + b.height },
    { x: b.x, y: b.y + b.height },
  ].map((p) => rotatePoint(p, c, deg));
}

/** Axis-aligned box around a (possibly rotated) item. */
export function rotatedBounds(b: Box): Box {
  if (!rotationOf(b)) return { x: b.x, y: b.y, width: b.width, height: b.height };
  const pts = corners(b);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Normalise to (−180, 180]. */
export function normAngle(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return Math.round(d * 10) / 10;
}

/** Angle of the rotate handle dragged to `p` (0 = handle straight above); Shift snaps to 15°. */
export function angleTo(c: Point, p: Point, snap15 = false): number {
  const deg = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90;
  return normAngle(snap15 ? Math.round(deg / 15) * 15 : deg);
}

/** Resize a rotated box from its bottom-right handle, keeping the top-left corner in place. */
export function resizeRotated(n: Box, start: Point, p: Point, w0: number, h0: number, snap: (v: number) => number, minW = 32, minH = 24): Box {
  const deg = rotationOf(n);
  const local = rotatePoint({ x: p.x - start.x, y: p.y - start.y }, { x: 0, y: 0 }, -deg);
  const w = Math.max(minW, snap(w0 + local.x));
  const h = Math.max(minH, snap(h0 + local.y));
  if (!deg) return { x: n.x, y: n.y, width: w, height: h };
  const c0 = { x: n.x + w0 / 2, y: n.y + h0 / 2 };
  const tl = rotatePoint({ x: n.x, y: n.y }, c0, deg);
  const half = rotatePoint({ x: w / 2, y: h / 2 }, { x: 0, y: 0 }, deg);
  const c = { x: tl.x + half.x, y: tl.y + half.y };
  return { x: c.x - w / 2, y: c.y - h / 2, width: w, height: h };
}

// ---- groups ---------------------------------------------------------------

export const groupOf = (n: CanvasNode | undefined): string | null => (typeof n?.group === "string" && n.group ? n.group : null);

/** The selection grown to whole groups. */
export function expandGroups(nodes: CanvasNode[], ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  const groups = new Set<string>();
  for (const n of nodes) if (out.has(n.id) && groupOf(n)) groups.add(groupOf(n)!);
  if (!groups.size) return out;
  for (const n of nodes) if (groups.has(groupOf(n) ?? "")) out.add(n.id);
  return out;
}

/** Group the selection (⌘G); groups inside it merge. */
export function groupNodes(doc: CanvasDoc, ids: Set<string>, gid: string): CanvasDoc {
  const members = doc.nodes.filter((n) => ids.has(n.id) && n.type !== "group");
  if (members.length < 2) return doc;
  return { ...doc, nodes: doc.nodes.map((n) => (ids.has(n.id) && n.type !== "group" ? { ...n, group: gid } : n)) };
}

/** Ungroup (⇧⌘G) every group touched by the selection. */
export function ungroupNodes(doc: CanvasDoc, ids: Set<string>): CanvasDoc {
  const groups = new Set(doc.nodes.filter((n) => ids.has(n.id)).map(groupOf).filter((g): g is string => !!g));
  if (!groups.size) return doc;
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (!groups.has(groupOf(n) ?? "")) return n;
      const next = { ...n };
      delete next.group;
      return next;
    }),
  };
}

/** Fresh group ids for copied nodes (duplicate, paste), so copies form their own groups. */
export function regroup(nodes: CanvasNode[], fresh: (old: string) => string): CanvasNode[] {
  const map = new Map<string, string>();
  return nodes.map((n) => {
    const g = groupOf(n);
    if (!g) return n;
    if (!map.has(g)) map.set(g, fresh(g));
    return { ...n, group: map.get(g)! };
  });
}

// ---- align and distribute -------------------------------------------------

export type Align = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Selected nodes as units: a group moves as one, everything else alone. */
function units(nodes: CanvasNode[], ids: Set<string>): { members: string[]; box: Box }[] {
  const by = new Map<string, CanvasNode[]>();
  for (const n of nodes) {
    if (!ids.has(n.id) || n.locked) continue;
    const key = groupOf(n) ? `g:${groupOf(n)}` : `n:${n.id}`;
    by.set(key, [...(by.get(key) ?? []), n]);
  }
  return [...by.values()].map((ms) => {
    const bs = ms.map(rotatedBounds);
    const x = Math.min(...bs.map((b) => b.x));
    const y = Math.min(...bs.map((b) => b.y));
    return { members: ms.map((m) => m.id), box: { x, y, width: Math.max(...bs.map((b) => b.x + b.width)) - x, height: Math.max(...bs.map((b) => b.y + b.height)) - y } };
  });
}

function shift(nodes: CanvasNode[], moves: Map<string, Point>): CanvasNode[] {
  return nodes.map((n) => {
    const d = moves.get(n.id);
    return d && (d.x || d.y) ? { ...n, x: Math.round(n.x + d.x), y: Math.round(n.y + d.y) } : n;
  });
}

export function alignNodes(nodes: CanvasNode[], ids: Set<string>, mode: Align): CanvasNode[] {
  const us = units(nodes, ids);
  if (us.length < 2) return nodes;
  const x1 = Math.min(...us.map((u) => u.box.x));
  const y1 = Math.min(...us.map((u) => u.box.y));
  const x2 = Math.max(...us.map((u) => u.box.x + u.box.width));
  const y2 = Math.max(...us.map((u) => u.box.y + u.box.height));
  const moves = new Map<string, Point>();
  for (const u of us) {
    const b = u.box;
    const d: Point = { x: 0, y: 0 };
    if (mode === "left") d.x = x1 - b.x;
    if (mode === "center") d.x = (x1 + x2) / 2 - (b.x + b.width / 2);
    if (mode === "right") d.x = x2 - (b.x + b.width);
    if (mode === "top") d.y = y1 - b.y;
    if (mode === "middle") d.y = (y1 + y2) / 2 - (b.y + b.height / 2);
    if (mode === "bottom") d.y = y2 - (b.y + b.height);
    for (const m of u.members) moves.set(m, d);
  }
  return shift(nodes, moves);
}

/** Equal gaps between the selected units along an axis (needs three or more). */
export function distributeNodes(nodes: CanvasNode[], ids: Set<string>, axis: "horizontal" | "vertical"): CanvasNode[] {
  const us = units(nodes, ids);
  if (us.length < 3) return nodes;
  const h = axis === "horizontal";
  const pos = (b: Box) => (h ? b.x : b.y);
  const len = (b: Box) => (h ? b.width : b.height);
  us.sort((a, b) => pos(a.box) - pos(b.box));
  const first = us[0].box;
  const last = us[us.length - 1].box;
  const span = pos(last) + len(last) - pos(first);
  const gap = (span - us.reduce((s, u) => s + len(u.box), 0)) / (us.length - 1);
  const moves = new Map<string, Point>();
  let at = pos(first);
  for (const u of us) {
    const d = at - pos(u.box);
    for (const m of u.members) moves.set(m, h ? { x: d, y: 0 } : { x: 0, y: d });
    at += len(u.box) + gap;
  }
  return shift(nodes, moves);
}
