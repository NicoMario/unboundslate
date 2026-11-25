// Pure graph helpers for the knowledge graph: filtering, local
// neighbourhoods and shortest paths. Edges are treated as undirected for
// navigation; their direction is kept for drawing.
import type { GraphEdge, GraphNode, KnowledgeGraph } from "../lib/api";

export type Kind = "note" | "task" | "canvas" | "asset";

const TASK_TYPES = new Set(["task", "story", "epic", "bug", "subtask"]);

export function kindOf(n: Pick<GraphNode, "kind" | "node_type">): Kind {
  if (n.kind === "canvas") return "canvas";
  if (n.kind === "asset") return "asset";
  return TASK_TYPES.has(n.node_type) ? "task" : "note";
}

export function adjacency(edges: GraphEdge[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a)!.add(b);
  };
  for (const e of edges) {
    add(e.from, e.to);
    add(e.to, e.from);
  }
  return adj;
}

/** Keep nodes of the given kinds (and the edges between them). */
export function filterGraph(g: KnowledgeGraph, kinds: Set<Kind>, hideDone: boolean): KnowledgeGraph {
  const nodes = g.nodes.filter((n) => kinds.has(kindOf(n)) && !(hideDone && n.status === "done"));
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
}

/** The neighbourhood of `center` up to `depth` hops. */
export function localGraph(g: KnowledgeGraph, center: string, depth: number): KnowledgeGraph {
  const adj = adjacency(g.edges);
  const seen = new Set([center]);
  let frontier = [center];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier)
      for (const n of adj.get(id) ?? [])
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
    frontier = next;
  }
  return {
    nodes: g.nodes.filter((n) => seen.has(n.id)),
    edges: g.edges.filter((e) => seen.has(e.from) && seen.has(e.to)),
  };
}

/** Shortest path between two nodes (breadth-first, undirected), or null. */
export function shortestPath(edges: GraphEdge[], from: string, to: string): string[] | null {
  if (from === to) return [from];
  const adj = adjacency(edges);
  const prev = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length) {
    const id = queue.shift()!;
    for (const n of [...(adj.get(id) ?? [])].sort()) {
      if (prev.has(n)) continue;
      prev.set(n, id);
      if (n === to) {
        const path = [to];
        while (path[0] !== from) path.unshift(prev.get(path[0])!);
        return path;
      }
      queue.push(n);
    }
  }
  return null;
}

/** Nodes without any edge. */
export function orphans(g: KnowledgeGraph): GraphNode[] {
  const adj = adjacency(g.edges);
  return g.nodes.filter((n) => !adj.has(n.id));
}
