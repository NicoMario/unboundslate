import { TEMPLATES } from "./templates";
import { describe, expect, it, test } from "vitest";
import type { CanvasDoc, CanvasNode } from "../lib/api";
import { alignGuides, anchor, besideSlot, colorOf, duplicate, edgePath, elbowPoints, facingSides, fitView, frameMembers, frameOrder, History, mindmapSlot, nearestSide, removeNodes, toWorld, zoomAt } from "./model";

const n = (id: string, x: number, y: number, w = 100, h = 50, type: CanvasNode["type"] = "sticky"): CanvasNode => ({ id, type, x, y, width: w, height: h });

describe("board geometry", () => {
  test("anchors and facing sides", () => {
    expect(facingSides(n("a", 0, 0), n("b", 300, 10))).toEqual(["right", "left"]);
    expect(facingSides(n("a", 0, 0), n("b", 10, 300))).toEqual(["bottom", "top"]);
    expect(nearestSide(n("a", 0, 0), { x: 100, y: 30 })).toBe("right");
    const g = edgePath(n("a", 0, 0), n("b", 300, 0), {});
    expect(g.from).toEqual({ x: 100, y: 25 });
    expect(g.to).toEqual({ x: 300, y: 25 });
    expect(g.mid.x).toBe(200);
  });
  test("zoom keeps the pointer fixed and fit centres", () => {
    const v = zoomAt({ x: 0, y: 0, k: 1 }, 100, 100, 2);
    expect(toWorld(v, 100, 100)).toEqual({ x: 100, y: 100 });
    const f = fitView({ x: 0, y: 0, width: 1000, height: 500 }, 1128, 628);
    expect(f.k).toBe(1);
    expect(toWorld(f, 564, 314)).toEqual({ x: 500, y: 250 });
  });
  test("frames carry what sits inside", () => {
    const nodes = [n("f", 0, 0, 400, 400, "group"), n("in", 50, 50), n("out", 500, 50), n("inner", 20, 20, 200, 200, "group")];
    expect(frameMembers(nodes, "f").sort()).toEqual(["in", "inner"]);
    expect(frameOrder([n("b", 600, 0, 10, 10, "group"), n("a", 0, 40, 10, 10, "group"), n("c", 0, 500, 10, 10, "group")]).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  test("colours", () => {
    expect(colorOf("3")).toBe("#F5A524");
    expect(colorOf("#38bdf8")).toBe("#38bdf8");
    expect(colorOf("nope")).toBeNull();
  });
});

describe("board editing", () => {
  const doc: CanvasDoc = {
    version: "1.0",
    nodes: [n("root", 0, 0), n("c1", 200, 0), n("c2", 200, 80)],
    edges: [
      { id: "e1", fromNode: "root", toNode: "c1" },
      { id: "e2", fromNode: "root", toNode: "c2" },
    ],
  };
  test("mindmap slots", () => {
    const child = mindmapSlot(doc, doc.nodes[0], "child");
    expect(child.parent).toBe("root");
    expect(child.box.y).toBe(152);
    const sib = mindmapSlot(doc, doc.nodes[1], "sibling");
    expect(sib.parent).toBe("root");
    expect(sib.box.y).toBe(152);
  });
  test("remove and duplicate keep edges consistent", () => {
    expect(removeNodes(doc, new Set(["root"])).edges).toEqual([]);
    const d = duplicate(doc, new Set(["root", "c1"]));
    expect(d.created).toHaveLength(2);
    expect(d.doc.edges).toHaveLength(3);
    const copy = d.doc.edges[2];
    expect(d.created).toContain(copy.fromNode);
  });
  test("history", () => {
    const h = new History();
    h.push(doc);
    const changed = removeNodes(doc, new Set(["c2"]));
    expect(h.undo(changed)).toEqual(doc);
    expect(h.redo(doc)).toEqual(changed);
  });
});

describe("connector routes and guides", () => {
  const a = { x: 0, y: 0, width: 100, height: 50 };
  const b = { x: 300, y: 200, width: 100, height: 50 };
  it("elbow routes turn at right angles only", () => {
    const pts = elbowPoints(anchor(a, "right"), "right", anchor(b, "left"), "left");
    for (let i = 1; i < pts.length; i++) expect(pts[i].x === pts[i - 1].x || pts[i].y === pts[i - 1].y).toBe(true);
    expect(pts[0]).toEqual({ x: 100, y: 25 });
    expect(pts.at(-1)).toEqual({ x: 300, y: 225 });
    expect(edgePath(a, b, { fromSide: "right", toSide: "left", style: { route: "elbow" } }).d).toBe("M100 25 L200 25 L200 225 L300 225");
    expect(edgePath(a, b, { fromSide: "right", toSide: "left", style: { route: "straight" } }).d).toBe("M100 25 L300 225");
  });
  it("snaps edges and centres within tolerance", () => {
    const g = alignGuides({ x: 103, y: 400, width: 100, height: 50 }, [a], 6);
    expect(g.dx).toBe(-3);
    expect(g.xs).toEqual([100]);
    expect(alignGuides({ x: 150, y: 400, width: 100, height: 50 }, [a], 6).dx).toBe(0);
  });
  it("places a connected element beside a node", () => {
    expect(besideSlot(a, "right")).toEqual({ x: 200, y: 0, width: 100, height: 50 });
    expect(besideSlot(a, "bottom").y).toBe(144);
  });
});

describe("templates", () => {
  it("build valid boards whose frames carry the template", () => {
    let i = 0;
    for (const t of TEMPLATES) {
      const r = t.build(0, 0, (p) => `${p}-${i++}`);
      const ids = new Set(r.nodes.map((n) => n.id));
      expect(ids.size).toBe(r.nodes.length);
      for (const e of r.edges) expect(ids.has(e.fromNode) && ids.has(e.toNode)).toBe(true);
      for (const f of r.nodes.filter((n) => n.type === "group")) expect(f.template).toBeTruthy();
      expect(r.nodes.every((n) => n.width > 0 && n.height > 0)).toBe(true);
    }
  });
});
