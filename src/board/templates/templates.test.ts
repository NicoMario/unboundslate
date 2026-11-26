import { describe, expect, it } from "vitest";
import type { CanvasDoc, CanvasNode } from "../../lib/api";
import { CATALOG, CATEGORIES, clearPrompt, placeTemplate, searchTemplates, templateCanvas, userTemplate, workshopsOf } from ".";
import { GAP } from "./kit";

const gen = () => {
  let i = 0;
  return (p: string) => `${p}-${i++}`;
};
const overlap = (a: CanvasNode, b: CanvasNode) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const encloses = (f: CanvasNode, n: CanvasNode) => f.type === "group" && n.x >= f.x && n.y >= f.y && n.x + n.width <= f.x + f.width && n.y + n.height <= f.y + f.height;

describe("template library v2", () => {
  it("has at least 16 templates across every category", () => {
    expect(CATALOG.length).toBeGreaterThanOrEqual(16);
    for (const c of CATEGORIES) expect(CATALOG.some((t) => t.category === c)).toBe(true);
    const names = [
      "Lean Canvas",
      "Business Model Canvas",
      "Customer journey map",
      "Start, stop, continue",
      "4Ls retrospective",
      "Impact / effort matrix",
      "Process map (swimlanes)",
      "SWOT",
      "Empathy map",
      "Stakeholder map",
      "Crazy 8s",
      "Round-robin brainstorm",
      "Affinity mapping",
      "Value Proposition Canvas",
      "Roadmap: now, next, later",
      "Pre-mortem",
      "Weather check-in",
      "Decision matrix",
    ];
    for (const n of names) expect(CATALOG.map((t) => t.name)).toContain(n);
    expect(new Set(CATALOG.map((t) => t.id)).size).toBe(CATALOG.length);
  });

  for (const t of CATALOG) {
    describe(t.name, () => {
      const r = t.build(0, 0, gen());
      it("no two items overlap unless a frame contains the other", () => {
        for (let i = 0; i < r.nodes.length; i++)
          for (let j = i + 1; j < r.nodes.length; j++) {
            const a = r.nodes[i];
            const b = r.nodes[j];
            if (overlap(a, b)) expect(encloses(a, b) || encloses(b, a), `${a.type} “${a.text ?? a.label}” × ${b.type} “${b.text ?? b.label}”`).toBe(true);
          }
      });
      it("frames keep room for their labels and carry the template", () => {
        const frames = r.nodes.filter((n) => n.type === "group");
        expect(frames.length).toBeGreaterThan(0);
        for (const f of frames) {
          expect(f.template).toBe(t.name);
          // Nothing but an enclosing frame sits in the label strip above a frame.
          const strip = { ...f, y: f.y - 32, height: 32, type: "text" as const };
          for (const n of r.nodes) if (n.id !== f.id && overlap(strip, n)) expect(encloses(n, f), `label of “${f.label}” under ${n.type} “${n.text ?? n.label}”`).toBe(true);
        }
      });
      it("is valid and has a facilitation script", () => {
        const ids = new Set(r.nodes.map((n) => n.id));
        expect(ids.size).toBe(r.nodes.length);
        for (const e of r.edges) expect(ids.has(e.fromNode) && ids.has(e.toNode)).toBe(true);
        expect(r.nodes.every((n) => n.width > 0 && n.height > 0)).toBe(true);
        expect(t.steps.length).toBeGreaterThanOrEqual(3);
        expect(t.steps.reduce((s, x) => s + x.minutes, 0)).toBe(t.minutes);
        for (const s of t.steps) if (s.frame) expect(r.nodes.some((n) => n.type === "group" && n.label === s.frame), `step frame ${s.frame}`).toBe(true);
        expect(t.group[0]).toBeLessThanOrEqual(t.group[1]);
        expect(t.purpose.length).toBeGreaterThan(20);
      });
      it("starts with a heading and stays on the grid of gaps", () => {
        const texts = r.nodes.filter((n) => n.type === "text");
        expect(texts[0].style?.fontSize).toBe(32);
        expect(Math.min(...r.nodes.map((n) => n.x))).toBe(0);
        expect(Math.min(...r.nodes.map((n) => n.y))).toBe(0);
      });
    });
  }

  it("the frame gap leaves room for a label", () => expect(GAP).toBeGreaterThanOrEqual(40));

  it("places into free space, records the script and starts on the first prompt", () => {
    const doc: CanvasDoc = { version: "1.0", nodes: [{ id: "old", type: "sticky", x: 0, y: 0, width: 200, height: 200 }], edges: [] };
    const t = CATALOG.find((x) => x.id === "lean-canvas")!;
    const p = placeTemplate(doc, t, { x: 0, y: 0 }, gen());
    expect(p.bounds.x).toBeGreaterThanOrEqual(200 + 200);
    expect(p.doc.nodes[0].type).toBe("group");
    expect(p.doc.nodes.find((n) => n.id === p.first)?.text).toBe("Invoices take two hours a week");
    const w = workshopsOf(p.doc);
    expect(w).toHaveLength(1);
    expect(w[0].steps).toEqual(t.steps);
    expect(w[0].frames.length).toBe(9);
    // Every template has a first prompt sticky (open → place → type).
    for (const x of CATALOG) expect(placeTemplate({ version: "1.0", nodes: [], edges: [] }, x, { x: 0, y: 0 }, gen()).first, x.name).toBeTruthy();
  });

  it("a sticky someone writes on stops being a prompt", () => {
    const s: CanvasNode = { id: "s", type: "sticky", x: 0, y: 0, width: 1, height: 1, text: "e.g.", prompt: true };
    expect(clearPrompt(s, "e.g.").prompt).toBe(true);
    expect(clearPrompt(s, "Real").prompt).toBeUndefined();
  });

  it("saves a selection as a template and places it with fresh ids", () => {
    const doc: CanvasDoc = {
      version: "1.0",
      nodes: [
        { id: "f", type: "group", label: "Ideas", x: 100, y: 100, width: 400, height: 400 },
        { id: "a", type: "sticky", text: "One", x: 120, y: 140, width: 100, height: 100, votes: 3 },
        { id: "z", type: "sticky", text: "Elsewhere", x: 900, y: 900, width: 100, height: 100 },
      ],
      edges: [],
    };
    const meta = { name: "Ours", category: "Planning" as const, purpose: "x", minutes: 10, group: [2, 4] as [number, number], steps: [] };
    const c = templateCanvas(doc, new Set(["f"]), meta);
    expect(c.nodes.map((n) => n.id)).toEqual(["f", "a"]);
    expect(c.nodes[0]).toMatchObject({ x: 0, y: 0, template: "Ours" });
    expect(c.nodes[1].votes).toBeUndefined();
    const t = userTemplate({ path: "templates/boards/ours.canvas.json", meta, nodes: c.nodes, edges: [] });
    const r = t.build(10, 10, gen());
    expect(r.nodes.map((n) => n.id)).not.toContain("f");
    expect(r.nodes[1]).toMatchObject({ x: 30, y: 50 });
  });

  it("search finds by keyword and category", () => {
    expect(searchTemplates(CATALOG, "retro", "All").length).toBeGreaterThanOrEqual(3);
    expect(searchTemplates(CATALOG, "", "Icebreakers").every((t) => t.category === "Icebreakers")).toBe(true);
    expect(searchTemplates(CATALOG, "osterwalder", "All").map((t) => t.id)).toEqual(["bmc"]);
  });

  it("credits the CC BY-SA canvases it is based on", () => {
    for (const id of ["lean-canvas", "bmc", "value-proposition"]) {
      expect(CATALOG.find((t) => t.id === id)?.credit).toMatch(/^Based on .+ \(CC BY-SA 3\.0\)$/);
    }
  });
});
