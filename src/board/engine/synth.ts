// Synthetic boards for the rendering benchmark (dev only, no vault data):
// a seeded, repeatable mix of what real workshop boards hold. About 70 %
// paper stickies with 5–40 words, labelled shapes, frames around clusters,
// connectors between neighbours, and a few tables and icons.
// Used by the browser preview (`?bigboard=N&mix=1`) and by
// `scripts/bench/gen_board.ts` (a vault for the real app window).
import type { CanvasDoc, CanvasEdge, CanvasNode } from "../../lib/api";

const WORDS =
  "acme globex nordlicht roadmap onboarding pricing churn interview persona journey signal backlog sprint retro risk budget launch metric funnel survey insight theme cluster partner invoice contract support ticket release beta pilot feedback workshop vision goal milestone owner review data model sync search export import mobile desktop offline cache index latency".split(
    " ",
  );
const SHAPES = ["rect", "rounded", "circle", "decision", "database", "document"];
const ICONS = ["database", "server", "user", "cloud", "globe", "bot"];

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function words(r: () => number, min: number, max: number): string {
  const n = min + Math.floor(r() * (max - min + 1));
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(WORDS[Math.floor(r() * WORDS.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return out.join(" ");
}

/**
 * A board with about `n` items. `mix = false` gives the old uniform grid
 * (stickies and shapes, a chain of connectors), kept for comparisons with
 * the numbers measured before.
 */
export function syntheticBoard(n: number, mix = true, seed = 7): CanvasDoc {
  if (!mix) {
    const nodes: CanvasNode[] = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, type: i % 3 ? "sticky" : "shape", x: (i % 60) * 260, y: Math.floor(i / 60) * 200, width: 208, height: 144, text: `Item ${i}`, color: String((i % 6) + 1) }));
    const edges: CanvasEdge[] = Array.from({ length: n - 1 }, (_, i) => ({ id: `e${i}`, fromNode: `n${i}`, toNode: `n${i + 1}` })).filter((_, i) => i % 60 !== 59);
    return { version: "1.0", title: "Load test", nodes, edges };
  }
  const r = rng(seed);
  const frames: CanvasNode[] = [];
  const items: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  // Clusters of 6 × 5 cells (240 world units apart) inside a frame.
  const COLS = 6;
  const ROWS = 5;
  const CELL = 240;
  const per = COLS * ROWS;
  const clusters = Math.max(1, Math.ceil(n / (per + 1)));
  const across = Math.max(1, Math.round(Math.sqrt(clusters * 1.6)));
  let id = 0;
  for (let c = 0; c < clusters && id < n; c++) {
    const fx = (c % across) * (COLS * CELL + 320);
    const fy = Math.floor(c / across) * (ROWS * CELL + 360);
    frames.push({ id: `f${c}`, type: "group", x: fx, y: fy, width: COLS * CELL + 80, height: ROWS * CELL + 80, label: `${words(r, 1, 3)} ${c + 1}` });
    id++;
    let prev: string | null = null;
    for (let i = 0; i < per && id < n; i++) {
      const cx = fx + 40 + (i % COLS) * CELL;
      const cy = fy + 40 + Math.floor(i / COLS) * CELL;
      const roll = r();
      const nid = `n${id++}`;
      let node: CanvasNode;
      if (roll < 0.76) node = { id: nid, type: "sticky", x: cx, y: cy, width: 200, height: 200, text: words(r, 5, 40), color: String(1 + Math.floor(r() * 6)), ...(r() < 0.3 ? { author: "Alex Morgan" } : null) };
      else if (roll < 0.92) node = { id: nid, type: "shape", shape: SHAPES[Math.floor(r() * SHAPES.length)], x: cx, y: cy + 40, width: 200, height: 112, text: words(r, 1, 4) };
      else if (roll < 0.96)
        node = {
          id: nid,
          type: "table",
          x: cx,
          y: cy,
          width: 200,
          height: 200,
          cells: [
            ["Owner", "Status"],
            [words(r, 1, 1), "open"],
            [words(r, 1, 1), "done"],
            [words(r, 1, 1), "open"],
          ],
        };
      else node = { id: nid, type: "icon", icon: ICONS[Math.floor(r() * ICONS.length)], x: cx + 52, y: cy + 44, width: 96, height: 112, text: words(r, 1, 1) };
      if (r() < 0.04 && node.type === "sticky") node.rotation = Math.round((r() - 0.5) * 8);
      items.push(node);
      // Connect to the left neighbour most of the time (≈ 0.75 edges per item).
      if (prev && i % COLS !== 0 && r() < 0.85) edges.push({ id: `e${edges.length}`, fromNode: prev, toNode: nid, ...(r() < 0.2 ? { style: { route: "elbow" } } : null) });
      prev = nid;
    }
  }
  return { version: "1.0", title: `Load test ${n}`, nodes: [...frames, ...items], edges };
}
