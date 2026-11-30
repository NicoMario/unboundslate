import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasNode } from "../lib/api";
import { anchor, duplicate, edgePath, facingSides, nodeBox, removeNodes } from "./model";
import {
  addReply,
  addThread,
  alignNodes,
  angleTo,
  commentCounts,
  distributeNodes,
  dropOrphanComments,
  expandGroups,
  getComments,
  groupNodes,
  isoLocal,
  normAngle,
  reactionsOf,
  regroup,
  resizeRotated,
  rotatedBounds,
  setResolved,
  toggleReaction,
  ungroupNodes,
} from "./mural";
import { boardToSvg, framePages, mix, plainMarkdown, wrapText } from "./exportSvg";
import { minimapFrame } from "./Minimap";
import { rasterPdf } from "./exporter";

const n = (id: string, x: number, y: number, w = 100, h = 50, extra: Partial<CanvasNode> = {}): CanvasNode => ({ id, type: "sticky", x, y, width: w, height: h, ...extra });
const doc = (nodes: CanvasNode[], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ version: "1.0", nodes, edges });
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe("comments", () => {
  it("threads, replies, resolve and orphans", () => {
    let d = doc([n("a", 0, 0)], []);
    d = addThread(d, { id: "c1", target: "a", author: "Alex", text: " Why? ", at: "2026-11-25T09:40:00" });
    d = addThread(d, { id: "c2", x: 10, y: 20, author: "Ana", text: "Board note" });
    d = addReply(d, "c1", { id: "r1", author: "Ana", text: "Because." });
    expect(getComments(d)[0]).toMatchObject({ text: "Why?", replies: [{ author: "Ana", text: "Because." }] });
    expect(commentCounts(d).get("a")).toBe(2);
    d = setResolved(d, "c1", true);
    expect(commentCounts(d).get("a")).toBeUndefined();
    expect(getComments(addReply(d, "c1", { id: "r2", author: "N", text: "Again" }))[0].resolved).toBeFalsy();
    // Removing the item removes its threads; board comments stay.
    const r = removeNodes(d, new Set(["a"]));
    expect(getComments(r).map((t) => t.id)).toEqual(["c2"]);
    expect(dropOrphanComments(doc([], [])).comments).toBeUndefined();
    expect(isoLocal(new Date(2026, 10, 25, 9, 4, 5))).toBe("2026-11-25T09:04:05");
  });
});

describe("reactions", () => {
  it("toggle per person in a fixed order", () => {
    let a = n("a", 0, 0);
    a = toggleReaction(a, "question", "Alex");
    a = toggleReaction(a, "+1", "Alex");
    a = toggleReaction(a, "+1", "Ana");
    expect(reactionsOf(a)).toEqual([
      ["+1", ["Alex", "Ana"]],
      ["question", ["Alex"]],
    ]);
    a = toggleReaction(toggleReaction(a, "+1", "Alex"), "+1", "Ana");
    a = toggleReaction(a, "question", "Alex");
    expect(a.reactions).toBeUndefined();
  });
});

describe("rotation", () => {
  const r = n("r", 0, 0, 100, 50, { rotation: 90 });
  it("bounds, anchors and connectors follow the rotation", () => {
    const b = rotatedBounds(r);
    close(b.x, 25);
    close(b.y, -25);
    close(b.width, 50);
    close(b.height, 100);
    expect(nodeBox(n("x", 1, 2))).toMatchObject({ x: 1, y: 2 });
    // The right side of an item turned by 90° points down.
    const p = anchor(r, "right");
    close(p.x, 50);
    close(p.y, 75);
    const below = n("b", 0, 300);
    expect(facingSides(r, below)[0]).toBe("right");
    const g = edgePath(r, below, {});
    close(g.from.y, 75);
  });
  it("angles snap and normalise", () => {
    expect(angleTo({ x: 0, y: 0 }, { x: 0, y: -10 })).toBe(0);
    expect(angleTo({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(90);
    expect(angleTo({ x: 0, y: 0 }, { x: 10, y: -9 }, true)).toBe(45);
    expect(normAngle(370)).toBe(10);
    expect(normAngle(-190)).toBe(170);
  });
  it("resizing a rotated item keeps its top-left corner", () => {
    const s = (v: number) => Math.round(v);
    const box = resizeRotated(r, { x: 0, y: 0 }, { x: 0, y: 20 }, 100, 50, s);
    // Rotated by 90°, moving the pointer down grows the width.
    expect(box.width).toBe(120);
    expect(box.height).toBe(50);
    const tl = (b: { x: number; y: number; width: number; height: number }) => {
      const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      return { x: c.x - (b.y - c.y), y: c.y + (b.x - c.x) };
    };
    close(tl(box).x, tl(r).x);
    close(tl(box).y, tl(r).y);
    expect(resizeRotated(n("u", 0, 0), { x: 0, y: 0 }, { x: 8, y: 8 }, 100, 50, s)).toEqual({ x: 0, y: 0, width: 108, height: 58 });
  });
});

describe("groups", () => {
  const d = doc([n("a", 0, 0), n("b", 200, 0), n("c", 400, 0), n("f", 0, 0, 800, 400, { type: "group" })], [{ id: "e", fromNode: "a", toNode: "b" }]);
  it("group, select as one, ungroup", () => {
    const g = groupNodes(d, new Set(["a", "b", "f"]), "g1");
    expect(g.nodes.filter((x) => x.group === "g1").map((x) => x.id)).toEqual(["a", "b"]);
    expect([...expandGroups(g.nodes, ["a"])].sort()).toEqual(["a", "b"]);
    expect(groupNodes(d, new Set(["a"]), "g2")).toBe(d);
    expect(ungroupNodes(g, new Set(["b"])).nodes.some((x) => x.group)).toBe(false);
  });
  it("copies form their own group", () => {
    const g = groupNodes(d, new Set(["a", "b"]), "g1");
    const dup = duplicate(g, new Set(["a", "b"]));
    const copies = dup.doc.nodes.filter((x) => dup.created.includes(x.id));
    expect(new Set(copies.map((x) => x.group)).size).toBe(1);
    expect(copies[0].group).not.toBe("g1");
    expect(regroup([n("x", 0, 0)], () => "z")[0].group).toBeUndefined();
  });
});

describe("align and distribute", () => {
  const nodes = [n("a", 0, 0, 100, 50), n("b", 150, 40, 60, 80), n("c", 500, 10, 100, 20)];
  const all = new Set(["a", "b", "c"]);
  it("aligns edges and centres", () => {
    expect(alignNodes(nodes, all, "left").map((x) => x.x)).toEqual([0, 0, 0]);
    expect(alignNodes(nodes, all, "right").map((x) => x.x + x.width)).toEqual([600, 600, 600]);
    expect(alignNodes(nodes, all, "top").map((x) => x.y)).toEqual([0, 0, 0]);
    expect(alignNodes(nodes, all, "bottom").map((x) => x.y + x.height)).toEqual([120, 120, 120]);
    expect(alignNodes(nodes, all, "middle").map((x) => x.y + x.height / 2)).toEqual([60, 60, 60]);
    expect(alignNodes(nodes, all, "center").map((x) => x.x + x.width / 2)).toEqual([300, 300, 300]);
  });
  it("distributes with equal gaps and moves groups as one", () => {
    const d = distributeNodes(nodes, all, "horizontal");
    const gaps = [d[1].x - (d[0].x + d[0].width), d[2].x - (d[1].x + d[1].width)];
    expect(gaps[0]).toBe(gaps[1]);
    expect(distributeNodes(nodes.slice(0, 2), new Set(["a", "b"]), "horizontal")).toEqual(nodes.slice(0, 2));
    const grouped = [n("a", 0, 0, 50, 50, { group: "g" }), n("b", 60, 100, 50, 50, { group: "g" }), n("c", 300, 0, 50, 50)];
    const al = alignNodes(grouped, new Set(["a", "b", "c"]), "top");
    expect(al[1].y - al[0].y).toBe(100);
  });
});

describe("export", () => {
  const measure = (t: string, size: number) => t.length * size * 0.5;
  it("wraps text and strips Markdown", () => {
    expect(wrapText("one two three four", 60, 10, measure)).toEqual(["one two", "three four"]);
    expect(wrapText("a\n\nb", 100, 10, measure)).toEqual(["a", "", "b"]);
    expect(wrapText("abcdefghijkl", 30, 10, measure)).toEqual(["abcdef", "ghijkl"]);
    expect(plainMarkdown("# Title\n- **bold** [[Note|alias]]")).toBe("Title\n· bold alias");
    expect(mix("#ffffff", "#000000", 0.5)).toBe("#808080");
  });
  it("renders the board, the selection and one page per frame", () => {
    const d = doc(
      [
        n("f1", 0, 0, 400, 300, { type: "group", label: "First" }),
        n("a", 20, 20, 160, 140, { text: "Fast & <safe>", rotation: 15, reactions: { "+1": ["Alex"] } }),
        n("b", 200, 20, 100, 60, { type: "shape", shape: "decision", text: "Ship?" }),
        n("f2", 600, 0, 400, 300, { type: "group", label: "Second" }),
        n("t", 620, 40, 200, 80, { type: "table", cells: [["A", "B"], ["1", "2"]] }),
      ],
      [{ id: "e", fromNode: "a", toNode: "b", label: "then" }],
    );
    const svg = boardToSvg(d, null, { measure })!;
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    // Fitted paper can wrap this phrase across multiple SVG text elements.
    const words = [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(" ");
    expect(words).toContain("Fast &amp; &lt;safe&gt;");
    expect(svg).toContain('transform="rotate(15 100 90)"');
    expect(svg).toContain(">then<");
    expect(svg).toContain(">+1 1<");
    expect(svg).toContain('marker-end="url(#m5E6570)"');
    const part = boardToSvg(d, new Set(["b"]), { measure })!;
    expect(part).not.toContain("Fast");
    expect(part).not.toContain(">then<");
    const pages = framePages(d, { measure });
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("Ship?");
    expect(pages[0]).not.toContain(">A<");
    expect(pages[1]).toContain(">A<");
    expect(boardToSvg(doc([]), null, { measure })).toBeNull();
  });
  it("writes a PDF with one image page each", () => {
    const pdf = new TextDecoder("latin1").decode(rasterPdf([{ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 200, height: 100, scale: 2 }, { jpeg: new Uint8Array([1, 2]), width: 10, height: 10, scale: 1 }]));
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("/MediaBox [0 0 100 50]");
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
  });
});

describe("minimap", () => {
  it("fits the board into the map", () => {
    const f = minimapFrame({ x: 0, y: 0, width: 2080, height: 1360 }, { x: 0, y: 0, width: 1, height: 1 });
    expect(f.box.width * f.k).toBeLessThanOrEqual(208.0001);
    expect(f.box.height * f.k).toBeLessThanOrEqual(136.0001);
    expect(f.ox).toBeGreaterThanOrEqual(0);
  });
});
