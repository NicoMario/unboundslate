// --- content --- "The agent draws live": a change to the open board that
// arrives from disk (an agent's edit_canvas, cluster_board, a sync) is
// merged into what is on screen instead of waiting until the board has no
// unsaved edits. Three-way per item, with the board as last loaded or saved
// as the base: what only the other side changed is taken, what only this
// side changed is kept, and when both changed the same item the local edit
// wins (it is saved next, and the save merges on disk again). The ids the
// other side added or changed are returned so the board can outline them
// briefly (`useTrail`).
import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasDoc } from "../../lib/api";

type Keyed = { id: string };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function mergeList<T extends Keyed>(base: T[], local: T[], incoming: T[], changed: Set<string>): T[] {
  const b = new Map(base.map((x) => [x.id, x]));
  const l = new Map(local.map((x) => [x.id, x]));
  const out: T[] = [];
  const seen = new Set<string>();
  // Incoming order first (it is the order on disk), then items only this side added.
  for (const x of incoming) {
    const was = b.get(x.id);
    const mine = l.get(x.id);
    seen.add(x.id);
    if (!was) {
      // New over there (or added on both sides with the same id: keep mine).
      out.push(mine ?? x);
      if (!mine) changed.add(x.id);
    } else if (!mine) {
      // I deleted it; keep it deleted unless they changed it.
      if (!same(was, x)) {
        out.push(x);
        changed.add(x.id);
      }
    } else if (same(mine, was)) {
      out.push(x);
      if (!same(x, was)) changed.add(x.id);
    } else out.push(mine);
  }
  for (const x of local) {
    if (seen.has(x.id)) continue;
    // Only mine (added here), or removed over there: removed over there wins unless I changed it.
    const was = b.get(x.id);
    if (!was || !same(was, x)) out.push(x);
  }
  return out;
}

/** Merge `incoming` (disk) into `local` (screen) with `base` (last loaded or saved). */
export function mergeBoards(base: CanvasDoc, local: CanvasDoc, incoming: CanvasDoc): { doc: CanvasDoc; changed: string[] } {
  const changed = new Set<string>();
  const nodes = mergeList(base.nodes, local.nodes, incoming.nodes, changed);
  const edges = mergeList(base.edges, local.edges, incoming.edges, new Set());
  const doc: CanvasDoc = { ...incoming, nodes, edges };
  // Board-level keys (title, comments, workshops, ...): the side that changed them.
  for (const k of new Set([...Object.keys(local), ...Object.keys(base)])) {
    if (k === "nodes" || k === "edges") continue;
    if (!same(local[k], base[k])) doc[k] = local[k];
  }
  for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
  return { doc, changed: [...changed].filter((id) => nodes.some((n) => n.id === id)) };
}

/** How long a changed item stays outlined. */
export const TRAIL_MS = 2400;

/** Ids to outline, each fading out after TRAIL_MS. */
export function useTrail(): [Map<string, number>, (ids: string[]) => void] {
  const [trail, setTrail] = useState<Map<string, number>>(new Map());
  const timer = useRef<number | undefined>(undefined);
  const mark = useCallback((ids: string[]) => {
    if (!ids.length) return;
    const now = Date.now();
    setTrail((t) => {
      const next = new Map([...t].filter(([, at]) => now - at < TRAIL_MS));
      for (const id of ids) next.set(id, now);
      return next;
    });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setTrail(new Map()), TRAIL_MS + 100);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [trail, mark];
}
