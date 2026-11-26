// --- content --- Template library v2: the built-in catalogue, the user's
// templates from the vault (`templates/boards/*.canvas.json`), placing a
// template on a board (into free space, with its facilitation script stored
// as the board extension `workshops`), and turning a board or a selection
// into a template.
import type { CanvasDoc, CanvasEdge, CanvasNode } from "../../lib/api";
import { bounds, snap, type Box } from "../model";
import { CATALOG } from "./catalog";
import { CATEGORIES, type BoardTemplate, type Category, type Step, type TemplateResult } from "./kit";

export { CATALOG, CATEGORIES };
export type { BoardTemplate, Category, Step, TemplateResult };

/** Built-in templates (the old name, used by the editor and tests). */
export const TEMPLATES: BoardTemplate[] = CATALOG;

/** The facilitation script of a placed template, kept on the board. */
export interface WorkshopScript {
  id: string;
  template: string;
  name: string;
  minutes: number;
  group: [number, number];
  steps: Step[];
  /** Frames of this placement (ids), in the template's order. */
  frames: string[];
}

export function workshopsOf(doc: CanvasDoc): WorkshopScript[] {
  return Array.isArray(doc.workshops) ? (doc.workshops as WorkshopScript[]) : [];
}

export interface Placed {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** The first prompt sticky, in reading order: typing starts there. */
  first: string | null;
  doc: CanvasDoc;
  bounds: Box;
}

const reading = (a: CanvasNode, b: CanvasNode) => (Math.abs(a.y - b.y) < Math.min(a.height, b.height) / 2 ? a.x - b.x : a.y - b.y);

/**
 * Place `t` on `doc`: right of everything on the board (or centred on
 * `centre` when the board is empty). Returns the new doc with the items
 * (frames behind the rest) and the script under `workshops`.
 */
export function placeTemplate(doc: CanvasDoc, t: BoardTemplate, centre: { x: number; y: number }, newId: (prefix: string) => string): Placed {
  const r = t.build(0, 0, newId);
  const b = bounds(r.nodes)!;
  const all = bounds(doc.nodes);
  const dx = all ? snap(all.x + all.width + 240 - b.x) : snap(centre.x - b.x - b.width / 2);
  const dy = all ? snap(all.y - b.y) : snap(centre.y - b.y - b.height / 2);
  const nodes = r.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
  const frames = nodes.filter((n) => n.type === "group");
  const rest = nodes.filter((n) => n.type !== "group");
  // Diagrams without prompt stickies start on their first shape (its text is selected, typing replaces it).
  const first = rest.filter((n) => n.type === "sticky" && n.prompt).sort(reading)[0]?.id ?? rest.filter((n) => n.type === "shape").sort(reading)[0]?.id ?? null;
  const script: WorkshopScript = { id: newId("workshop"), template: t.id, name: t.name, minutes: t.minutes, group: t.group, steps: t.steps, frames: frames.map((f) => f.id) };
  const next: CanvasDoc = {
    ...doc,
    nodes: [...frames, ...doc.nodes, ...rest],
    edges: [...doc.edges, ...r.edges],
    workshops: [...workshopsOf(doc), script],
  };
  return { nodes, edges: r.edges, first, doc: next, bounds: bounds(nodes)! };
}

/** A sticky the user wrote on is no longer a prompt. */
export function clearPrompt(n: CanvasNode, text: string): CanvasNode {
  if (!n.prompt || text === (n.text ?? "")) return n;
  const { prompt: _drop, ...rest } = n;
  void _drop;
  return rest as CanvasNode;
}

// ---------------------------------------------------------------------------
// User templates

export interface TemplateMeta {
  name: string;
  category: Category;
  purpose: string;
  minutes: number;
  group: [number, number];
  steps: Step[];
}

/** What goes into `templates/boards/<name>.canvas.json`: the items, moved to the origin. */
export function templateCanvas(doc: CanvasDoc, ids: Set<string> | null, meta: TemplateMeta): CanvasDoc {
  const pick = ids?.size ? doc.nodes.filter((n) => ids.has(n.id)) : doc.nodes;
  // A selected frame takes what sits inside it.
  const inFrame = (f: CanvasNode, n: CanvasNode) => n.x + n.width / 2 >= f.x && n.x + n.width / 2 <= f.x + f.width && n.y + n.height / 2 >= f.y && n.y + n.height / 2 <= f.y + f.height;
  const chosen = new Set(pick.map((n) => n.id));
  for (const f of pick.filter((n) => n.type === "group")) for (const n of doc.nodes) if (inFrame(f, n)) chosen.add(n.id);
  const nodes = doc.nodes.filter((n) => chosen.has(n.id) && n.type !== "ink");
  const b = bounds(nodes) ?? { x: 0, y: 0, width: 0, height: 0 };
  return {
    version: "1.0",
    title: meta.name,
    nodes: nodes.map((n) => ({ ...n, x: n.x - b.x, y: n.y - b.y, votes: undefined, reactions: undefined, author: undefined, links: undefined, ...(n.type === "group" ? { template: meta.name } : {}) })),
    edges: doc.edges.filter((e) => chosen.has(e.fromNode) && chosen.has(e.toNode)),
  };
}

/** A template from a file the user saved (fresh ids on every placement). */
export function userTemplate(entry: { path: string; meta: Partial<TemplateMeta>; nodes: CanvasNode[]; edges: CanvasEdge[] }): BoardTemplate {
  const m = entry.meta;
  return {
    id: `user:${entry.path}`,
    path: entry.path,
    name: m.name || entry.path.split("/").pop()!.replace(/\.canvas\.json$/, ""),
    category: CATEGORIES.includes(m.category as Category) ? (m.category as Category) : "Planning",
    purpose: m.purpose || "Saved from a board.",
    minutes: m.minutes ?? 30,
    group: m.group ?? [2, 8],
    steps: m.steps ?? [],
    build: (x, y, newId) => {
      const map = new Map<string, string>();
      const nodes = entry.nodes.map((n) => {
        const id = newId(n.type === "group" ? "frame" : n.type);
        map.set(n.id, id);
        return { ...n, id, x: n.x + x, y: n.y + y };
      });
      const edges = entry.edges.filter((e) => map.has(e.fromNode) && map.has(e.toNode)).map((e) => ({ ...e, id: newId("edge"), fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! }));
      return { nodes, edges };
    },
  };
}

/** Templates matching a search over name, purpose, category and keywords. */
export function searchTemplates(list: BoardTemplate[], q: string, category: Category | "All"): BoardTemplate[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((t) => {
    if (category !== "All" && t.category !== category) return false;
    const hay = `${t.name} ${t.purpose} ${t.category} ${(t.keywords ?? []).join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
