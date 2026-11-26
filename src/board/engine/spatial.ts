// Spatial index for the board: a uniform hash grid (the AFFiNE approach;
// equally good as an R-tree for whiteboards, where items are of similar
// size, and simpler to update incrementally). Used for culling, hit
// testing, marquee selection, snapping candidates and connector magnets.
import type { Box } from "../model";

interface Entry {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cells: number[];
}

/** Cells are packed into one number: 2^20 cells per axis, centred on 0. */
const OFF = 1 << 19;
const key = (cx: number, cy: number) => (cx + OFF) * 1048576 + (cy + OFF);

export class SpatialIndex {
  private entries = new Map<string, Entry>();
  private cells = new Map<number, Set<string>>();
  private stamp = new Map<string, number>();
  private tick = 0;

  constructor(readonly cell = 512) {}

  get size() {
    return this.entries.size;
  }

  has(id: string) {
    return this.entries.has(id);
  }

  clear() {
    this.entries.clear();
    this.cells.clear();
    this.stamp.clear();
  }

  /** Insert or move `id` to `b` (no-op when the box is unchanged). */
  set(id: string, b: Box) {
    const x1 = b.x;
    const y1 = b.y;
    const x2 = b.x + Math.max(0, b.width);
    const y2 = b.y + Math.max(0, b.height);
    const old = this.entries.get(id);
    if (old && old.x1 === x1 && old.y1 === y1 && old.x2 === x2 && old.y2 === y2) return;
    const c = this.cell;
    const cx1 = Math.floor(x1 / c);
    const cy1 = Math.floor(y1 / c);
    const cx2 = Math.floor(x2 / c);
    const cy2 = Math.floor(y2 / c);
    const cells: number[] = [];
    for (let cx = cx1; cx <= cx2; cx++) for (let cy = cy1; cy <= cy2; cy++) cells.push(key(cx, cy));
    if (old) {
      // Same cells: only the box changes.
      if (old.cells.length === cells.length && old.cells.every((k, i) => k === cells[i])) {
        old.x1 = x1;
        old.y1 = y1;
        old.x2 = x2;
        old.y2 = y2;
        return;
      }
      this.unlink(id, old);
    }
    for (const k of cells) {
      let s = this.cells.get(k);
      if (!s) this.cells.set(k, (s = new Set()));
      s.add(id);
    }
    this.entries.set(id, { x1, y1, x2, y2, cells });
  }

  delete(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    this.unlink(id, e);
    this.entries.delete(id);
    this.stamp.delete(id);
  }

  private unlink(id: string, e: Entry) {
    for (const k of e.cells) {
      const s = this.cells.get(k);
      if (!s) continue;
      s.delete(id);
      if (!s.size) this.cells.delete(k);
    }
  }

  /** Ids whose box intersects `b` (touching edges count), each once. */
  search(b: Box, out: string[] = []): string[] {
    const x2 = b.x + b.width;
    const y2 = b.y + b.height;
    const c = this.cell;
    const cx1 = Math.floor(b.x / c);
    const cy1 = Math.floor(b.y / c);
    const cx2 = Math.floor(x2 / c);
    const cy2 = Math.floor(y2 / c);
    const t = ++this.tick;
    // A query wider than the occupied cells walks the entries instead.
    if ((cx2 - cx1 + 1) * (cy2 - cy1 + 1) > this.cells.size) {
      for (const [id, e] of this.entries) if (e.x1 <= x2 && e.x2 >= b.x && e.y1 <= y2 && e.y2 >= b.y) out.push(id);
      return out;
    }
    for (let cx = cx1; cx <= cx2; cx++)
      for (let cy = cy1; cy <= cy2; cy++) {
        const s = this.cells.get(key(cx, cy));
        if (!s) continue;
        for (const id of s) {
          if (this.stamp.get(id) === t) continue;
          this.stamp.set(id, t);
          const e = this.entries.get(id)!;
          if (e.x1 <= x2 && e.x2 >= b.x && e.y1 <= y2 && e.y2 >= b.y) out.push(id);
        }
      }
    return out;
  }

  /** Ids whose box contains the point grown by `r`. */
  point(x: number, y: number, r = 0): string[] {
    return this.search({ x: x - r, y: y - r, width: 2 * r, height: 2 * r });
  }

  box(id: string): Box | null {
    const e = this.entries.get(id);
    return e ? { x: e.x1, y: e.y1, width: e.x2 - e.x1, height: e.y2 - e.y1 } : null;
  }
}
