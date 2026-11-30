import type { CanvasNode } from "../lib/api";
import { fitText } from "./stage";
import { wrapLines } from "./engine/text";

// Inscribed text rectangles. Insets are proportions, so resizing a silhouette
// also resizes its writing area. Actor captions retain their legacy position.
const areas: Record<string, [number, number, number, number]> = {
  decision: [.19, .32, .62, .36], triangle: [.27, .56, .46, .32],
  star: [.34, .38, .32, .23], arrow: [.08, .31, .55, .38],
  cloud: [.22, .51, .57, .33], actor: [0, 1.02, 1, .24],
  document: [.09, .08, .82, .65], callout: [.08, .08, .84, .62],
  queue: [.06, .15, .74, .7], handoff: [.16, .16, .66, .68],
  component: [.14, .12, .79, .76], database: [.09, .25, .82, .61],
  parallelogram: [.18, .12, .64, .76], hexagon: [.16, .12, .68, .76],
  terminator: [.17, .15, .66, .7], trapezoid: [.17, .12, .66, .76],
};
export function shapeLabel(n: CanvasNode) {
  const [left, top, w, h] = areas[n.shape ?? "rect"] ?? [.08, .12, .84, .76];
  const width = Math.max(1, n.width * w);
  const height = Math.max(1, n.height * h);
  const weight = n.style?.bold ? 500 : 400;
  const text = n.text ?? "";
  const size = n.style?.fontSize ?? fitText(text, width, height, 17, 10, weight);
  const lines = wrapLines(text, size, width, weight);
  return { left: left * n.width, top: top * n.height, width, height, size, weight, lines };
}

/** Captions outside a shape use stage ink. Solid fills choose contrasting ink. */
export function shapeInk(kind: string | undefined, fill: string | null, stageInk: string) {
  if (kind === "actor" || !fill || !/^#[a-f0-9]{6}$/i.test(fill)) return stageInk;
  const linear = (i: number) => {
    const channel = parseInt(fill.slice(i, i + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  };
  const luminance = .2126 * linear(1) + .7152 * linear(3) + .0722 * linear(5);
  return luminance > .22 ? "#1D1A15" : "#FFFFFF";
}
