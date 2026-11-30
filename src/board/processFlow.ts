import type { CanvasDoc, CanvasEdge, CanvasNode, Side } from "../lib/api";
import { facingSides, type Box, type Point } from "./model";

export const opposite: Record<Side, Side> = { top: "bottom", right: "left", bottom: "top", left: "right" };
export type EdgeEnd = "from" | "to";

/** Preserve identity, label, comments (keyed by edge id), and extension fields. */
export function reconnect(edge: CanvasEdge, end: EdgeEnd, node: string, side: Side): CanvasEdge {
  return end === "from" ? { ...edge, fromNode: node, fromSide: side } : { ...edge, toNode: node, toSide: side };
}

/** The branch condition stays where the decision is made. Outer arrows retain their meaning. */
export function splitEdge(edge: CanvasEdge, from: Box, step: CanvasNode, to: Box, id: string): [CanvasEdge, CanvasEdge] {
  const [, entry] = facingSides(from, step);
  const [exit] = facingSides(step, to);
  return [
    { ...reconnect(edge, "to", step.id, entry), toEnd: edge.toEnd === "none" ? "none" : "arrow" },
    { id, fromNode: step.id, fromSide: exit, toNode: edge.toNode, toSide: edge.toSide, toEnd: edge.toEnd, color: edge.color, style: edge.style },
  ];
}

export function insertStep(doc: CanvasDoc, edge: CanvasEdge, step: CanvasNode, id: string): CanvasDoc {
  const from = doc.nodes.find(n => n.id === edge.fromNode);
  const to = doc.nodes.find(n => n.id === edge.toNode);
  if (!from || !to || from.id === step.id || to.id === step.id) return doc;
  const parts = splitEdge(edge, from, step, to, id);
  return { ...doc, edges: doc.edges.flatMap(e => e.id === edge.id ? parts : [e]) };
}

export function revealStep(box: Box, view: { x: number; y: number; k: number }, w: number, h: number): Point {
  const adjust = (start: number, length: number, limit: number, margin: number) =>
    Math.min(0, limit - margin - start - length) || Math.max(0, margin - start);
  return {
    x: view.x + adjust(box.x * view.k + view.x, box.width * view.k, w, 40),
    y: view.y + adjust(box.y * view.k + view.y, box.height * view.k, h, 90),
  };
}
