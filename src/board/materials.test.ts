import { expect, it } from "vitest";
import { MATERIALS, materialById, placeMaterial } from "./materials";
import { stickyLayout } from "./stage";
import { shapeLabel } from "./shapeLabel";
import { boardToSvg } from "./exportSvg";
import { measureWidth } from "./engine/text";

it("places editable nodes and remaps every assembly edge on repeated use", () => {
  let serial = 0;
  const seen = new Set<string>();
  expect(materialById.size).toBe(MATERIALS.length);
  for (const m of [...MATERIALS, ...MATERIALS]) {
    const g = placeMaterial(m, { x: 16, y: -160 }, p => p + ++serial);
    const ids = new Set(g.nodes.map(n => n.id));
    for (const e of g.edges) expect(ids.has(e.fromNode) && ids.has(e.toNode)).toBe(true);
    for (const { id } of [...g.nodes, ...g.edges]) {
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  }
});

it("exports the same fitted label lines on paper and in a decision", () => {
  for (const id of ["observation", "decision"]) {
    const { nodes } = placeMaterial(materialById.get(id)!, { x: 0, y: 0 }, () => "a");
    const n = nodes[0];
    n.text = "Die Zuständigkeitsprüfung beginnt nach der Freigabe durch beide Teams.";
    const L = id === "decision" ? shapeLabel(n) : stickyLayout(n, false);
    expect(L.lines.length).toBeGreaterThan(1);
    const svg = boardToSvg({ nodes, edges: [], version: "1.0" }, null, { measure: measureWidth });
    for (const line of L.lines) expect(svg).toContain(">" + line + "</text>");
  }
});
