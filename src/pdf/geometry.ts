// Pure geometry helpers for the PDF annotation layer (PDF points, origin top-left).
import type { Rect } from "../lib/api";

/**
 * Merge the client rects of a text selection into one rect per line.
 * Browsers return one rect per text span; overlapping spans on the same line
 * (vertical overlap > 50 %) become one rectangle.
 */
export function mergeLineRects(rects: Rect[]): Rect[] {
  const sorted = [...rects].filter((r) => r.width > 0.5 && r.height > 0.5).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Rect[] = [];
  for (const r of sorted) {
    const line = lines.find((l) => {
      const overlap = Math.min(l.y + l.height, r.y + r.height) - Math.max(l.y, r.y);
      return overlap > 0.5 * Math.min(l.height, r.height);
    });
    if (line) {
      const x1 = Math.min(line.x, r.x);
      const y1 = Math.min(line.y, r.y);
      const x2 = Math.max(line.x + line.width, r.x + r.width);
      const y2 = Math.max(line.y + line.height, r.y + r.height);
      Object.assign(line, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    } else lines.push({ ...r });
  }
  return lines.map((l) => ({ x: round(l.x), y: round(l.y), width: round(l.width), height: round(l.height) }));
}

/** Drop points closer than `minDistance` to the previous kept point (keeps the last point). */
export function simplifyStroke(points: [number, number][], minDistance: number): [number, number][] {
  if (points.length < 3) return points;
  const out: [number, number][] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = out[out.length - 1];
    if (Math.hypot(points[i][0] - px, points[i][1] - py) >= minDistance) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/** SVG path data with one decimal (PDF points). */
export function strokePath(points: [number, number][]): string {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${round(x)} ${round(y)}`).join(" ");
}

export function newAnnotationId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const round = (n: number) => Math.round(n * 10) / 10;
