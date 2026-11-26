import { describe, expect, it } from "vitest";
import type { CanvasDoc } from "../lib/api";
import { boardToSvg, DARK_PALETTE } from "./exportSvg";

const doc = {
  nodes: [
    { id: "a", type: "text", x: 0, y: 0, width: 200, height: 80, text: "Hello" },
    { id: "b", type: "text", x: 300, y: 0, width: 200, height: 80, text: "World" },
  ],
  edges: [{ id: "e", fromNode: "a", toNode: "b", label: "next" }],
} as unknown as CanvasDoc;
const measure = (t: string, size: number) => t.length * size * 0.55;

describe("export palette", () => {
  it("draws in the dark palette by default", () => {
    const svg = boardToSvg(doc, null, { measure })!;
    expect(svg).toContain(`fill="${DARK_PALETTE.void}"`);
  });
  it("draws in the palette it is given (light theme)", () => {
    const light = { void: "#f5f6f7", carbon: "#eceef1", bone: "#0b0d10", wireDim: "#8b929c" };
    const svg = boardToSvg(doc, null, { measure, palette: light })!;
    expect(svg).toContain('fill="#f5f6f7"');
    expect(svg).not.toContain(DARK_PALETTE.void);
    // The next render without a palette is dark again (no leaked state).
    expect(boardToSvg(doc, null, { measure })!).toContain(`fill="${DARK_PALETTE.void}"`);
  });
});
