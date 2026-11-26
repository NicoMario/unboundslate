import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasNode } from "../../lib/api";
import { mergeBoards } from "./live";

const s = (id: string, text: string, x = 0): CanvasNode => ({ id, type: "sticky", x, y: 0, width: 100, height: 100, text });
const doc = (nodes: CanvasNode[], extra: Partial<CanvasDoc> = {}): CanvasDoc => ({ version: "1.0", nodes, edges: [], ...extra });

describe("live merge of agent changes", () => {
  it("takes the agent's additions and edits, keeps local edits", () => {
    const base = doc([s("a", "A"), s("b", "B"), s("c", "C")]);
    const local = doc([s("a", "A typed here"), s("b", "B"), s("c", "C"), s("mine", "New here")]);
    const agent = doc([s("a", "A"), s("b", "B by agent"), s("c", "C"), s("agent-1", "From the agent", 400)]);
    const r = mergeBoards(base, local, agent);
    const text = Object.fromEntries(r.doc.nodes.map((n) => [n.id, n.text]));
    expect(text).toEqual({ a: "A typed here", b: "B by agent", c: "C", "agent-1": "From the agent", mine: "New here" });
    expect(r.changed.sort()).toEqual(["agent-1", "b"]);
  });

  it("removals: theirs win over untouched items, mine stay removed", () => {
    const base = doc([s("a", "A"), s("b", "B"), s("c", "C")]);
    const local = doc([s("a", "A"), s("c", "C edited")]); // I removed b, edited c
    const agent = doc([s("b", "B")]); // agent removed a and c
    const r = mergeBoards(base, local, agent);
    expect(r.doc.nodes.map((n) => n.id).sort()).toEqual(["c"]);
    expect(r.doc.nodes[0].text).toBe("C edited");
  });

  it("both sides change the same item: the local edit wins", () => {
    const r = mergeBoards(doc([s("a", "A")]), doc([s("a", "mine")]), doc([s("a", "theirs")]));
    expect(r.doc.nodes[0].text).toBe("mine");
    expect(r.changed).toEqual([]);
  });

  it("board keys come from the side that changed them", () => {
    const base = doc([], { title: "T", comments: [] });
    const r = mergeBoards(base, doc([], { title: "Renamed", comments: [] }), doc([], { title: "T", comments: [{ id: "c1" }] }));
    expect(r.doc.title).toBe("Renamed");
    expect(r.doc.comments).toEqual([{ id: "c1" }]);
  });
});
