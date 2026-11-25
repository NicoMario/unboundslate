import { describe, expect, test } from "vitest";
import type { GraphNode, KnowledgeGraph } from "../lib/api";
import { filterGraph, kindOf, localGraph, orphans, shortestPath } from "./graph";

const node = (id: string, node_type = "note", kind: GraphNode["kind"] = "markdown", status: string | null = null): GraphNode => ({
  id, path: `${id}.md`, kind, title: id.toUpperCase(), node_type, client: null, project: null, status,
  priority_score: null, due_date: null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: [], degree: 0,
});

const g: KnowledgeGraph = {
  nodes: [node("a"), node("b"), node("c", "task", "markdown", "done"), node("d"), node("e", "pdf", "asset"), node("lonely")],
  edges: [
    { from: "a", to: "b", kind: "link" },
    { from: "b", to: "c", kind: "relation:blocks" },
    { from: "c", to: "d", kind: "link" },
    { from: "a", to: "e", kind: "embed" },
  ],
};

describe("knowledge graph", () => {
  test("kinds", () => {
    expect(kindOf(g.nodes[2])).toBe("task");
    expect(kindOf(g.nodes[4])).toBe("asset");
  });
  test("local neighbourhood by depth", () => {
    expect(localGraph(g, "a", 1).nodes.map((n) => n.id).sort()).toEqual(["a", "b", "e"]);
    expect(localGraph(g, "a", 2).edges).toHaveLength(3);
  });
  test("shortest path ignores direction", () => {
    expect(shortestPath(g.edges, "d", "e")).toEqual(["d", "c", "b", "a", "e"]);
    expect(shortestPath(g.edges, "a", "lonely")).toBeNull();
  });
  test("filters drop nodes and their edges", () => {
    const f = filterGraph(g, new Set(["note", "task"]), true);
    expect(f.nodes.map((n) => n.id)).toEqual(["a", "b", "d", "lonely"]);
    expect(f.edges).toEqual([{ from: "a", to: "b", kind: "link" }]);
    expect(orphans(f).map((n) => n.id)).toEqual(["d", "lonely"]);
  });
});
