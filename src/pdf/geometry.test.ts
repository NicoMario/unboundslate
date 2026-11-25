import { describe, expect, test } from "vitest";
import { mergeLineRects, newAnnotationId, simplifyStroke, strokePath } from "./geometry";

describe("pdf geometry", () => {
  test("rects on one line merge, separate lines stay apart", () => {
    const merged = mergeLineRects([
      { x: 72, y: 118, width: 100, height: 13 },
      { x: 171, y: 118.5, width: 120, height: 12 },
      { x: 72, y: 142, width: 200, height: 13 },
      { x: 10, y: 10, width: 0, height: 13 },
    ]);
    expect(merged).toEqual([
      { x: 72, y: 118, width: 219, height: 13 },
      { x: 72, y: 142, width: 200, height: 13 },
    ]);
  });
  test("strokes are thinned and serialized as SVG paths", () => {
    const pts: [number, number][] = [[0, 0], [0.1, 0.1], [1, 1], [1.05, 1], [2, 2]];
    const s = simplifyStroke(pts, 0.6);
    expect(s).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(strokePath(s)).toBe("M0 0 L1 1 L2 2");
  });
  test("ids are unique and prefixed", () => {
    const a = newAnnotationId("hl");
    expect(a).toMatch(/^hl-[a-z0-9]+$/);
    expect(newAnnotationId("hl")).not.toBe(a);
  });
});
