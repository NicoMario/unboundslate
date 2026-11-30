// Drag and drop with physics for Board v4 (pointer events, no HTML5 drag):
// a few pixels of movement lift the card (slight tilt, contact shadow), a
// slot of the card's height opens where it will land, the neighbours slide
// aside (FLIP, see useFlip), the board scrolls at its edges, Esc cancels and
// the drop animates the card from the pointer into its place.
//
// Cells are elements with `data-cell="<column>|<lane>"`, cards are elements
// with `data-card="<id>"` inside them. Positions come from offsetTop (layout,
// not transforms), so cards in motion never make the slot jump.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface DragState {
  id: string;
  ids: string[];
  from: string;
  /** Cell and index the card would land in (index among the other cards). */
  cell: string | null;
  index: number;
  width: number;
  height: number;
  x: number;
  y: number;
  /** Pointer offset inside the card. */
  dx: number;
  dy: number;
}

const THRESHOLD = 4;
const EDGE = 64;

function scrollParentY(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** Where a pointer at clientY lands in a cell: index among the cards except `id`. */
function indexIn(cell: HTMLElement, ids: string[], y: number, slot: { cell: string | null; index: number; height: number }): number {
  const cards = [...cell.querySelectorAll<HTMLElement>(":scope > [data-card]")].filter((c) => !ids.includes(c.dataset.card!));
  const top = cell.getBoundingClientRect().top - cell.offsetTop;
  const here = slot.cell === cell.dataset.cell;
  let i = 0;
  for (const c of cards) {
    // Layout position without the open slot (cards after it are pushed down by it).
    const shift = here && i >= slot.index ? slot.height : 0;
    const mid = top + c.offsetTop - shift + c.offsetHeight / 2;
    if (y < mid) return i;
    i++;
  }
  return cards.length;
}

export function useBoardDrag(opts: {
  scroller: React.RefObject<HTMLElement | null>;
  onDrop: (d: DragState, at: { x: number; y: number }) => void;
  onCancel?: (d: DragState, at: { x: number; y: number }) => void;
  idsFor: (id: string) => string[];
  disabled?: boolean;
}) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const live = useRef<DragState | null>(null);
  const start = useRef<{ id: string; from: string; x: number; y: number; el: HTMLElement; pointer: number } | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const raf = useRef(0);
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  });

  const update = useCallback((patch: Partial<DragState>) => {
    if (!live.current) return;
    live.current = { ...live.current, ...patch };
    setDrag(live.current);
  }, []);

  const target = useCallback(() => {
    const d = live.current;
    if (!d) return;
    const { x, y } = pointer.current;
    // Hit-test the real pointer while keeping the stack and its destination on screen.
    const position = {
      x: Math.max(12, Math.min(x - d.dx, window.innerWidth - d.width - 12)),
      y: Math.max(12, Math.min(y - d.dy, window.innerHeight - d.height - 72)),
    };
    const cellAt = (clientX: number) => document.elementFromPoint(clientX, y)?.closest<HTMLElement>("[data-cell]");
    let hit = cellAt(x);
    if (!hit) {
      // The scrollbar gutter is part of the autoscroll zone for the outer column.
      const rect = optsRef.current.scroller.current?.getBoundingClientRect();
      if (rect && x >= rect.left && x <= rect.right) {
        const inset = Math.max(rect.left + 24, Math.min(x, rect.right - 24));
        if (inset !== x) hit = cellAt(inset);
      }
    }
    if (!hit) {
      update({ ...position, cell: null });
      return;
    }
    const gap = parseFloat(getComputedStyle(hit).rowGap) || 0;
    const index = hit.dataset.collapsed ? 0 : indexIn(hit, d.ids, y, { cell: d.cell, index: d.index, height: d.height + gap });
    update({ ...position, cell: hit.dataset.cell ?? null, index });
  }, [update]);

  // Edge auto-scroll while dragging: faster the closer the pointer is to the edge.
  const tick = useCallback(() => {
    const d = live.current;
    const sc = optsRef.current.scroller.current;
    if (!d || !sc) return;
    const { x, y } = pointer.current;
    const r = sc.getBoundingClientRect();
    const speed = (dist: number) => Math.ceil(((EDGE - Math.max(0, dist)) / EDGE) * 18);
    let moved = false;
    if (x < r.left + EDGE && sc.scrollLeft > 0) {
      sc.scrollLeft -= speed(x - r.left);
      moved = true;
    } else if (x > r.right - EDGE && sc.scrollLeft < sc.scrollWidth - sc.clientWidth) {
      sc.scrollLeft += speed(r.right - x);
      moved = true;
    }
    const vy = sc.scrollHeight > sc.clientHeight ? sc : scrollParentY(sc);
    if (vy) {
      const v = vy.getBoundingClientRect();
      if (y < v.top + EDGE && vy.scrollTop > 0) {
        vy.scrollTop -= speed(y - v.top);
        moved = true;
      } else if (y > v.bottom - EDGE && vy.scrollTop < vy.scrollHeight - vy.clientHeight) {
        vy.scrollTop += speed(v.bottom - y);
        moved = true;
      }
    }
    if (moved) target();
    raf.current = requestAnimationFrame(tick);
  }, [target]);

  const end = useCallback(
    (drop: boolean) => {
      cancelAnimationFrame(raf.current);
      const d = live.current;
      live.current = null;
      start.current = null;
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
      if (d) {
        const at = { x: d.x, y: d.y };
        if (drop && d.cell) optsRef.current.onDrop(d, at);
        else optsRef.current.onCancel?.(d, at);
      }
      setDrag(null);
    },
    [],
  );

  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
      const s = start.current;
      if (!s) return;
      if (!live.current) {
        if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < THRESHOLD) return;
        const r = s.el.getBoundingClientRect();
        const cell = s.el.closest<HTMLElement>("[data-cell]");
        const cards = cell ? [...cell.querySelectorAll<HTMLElement>(":scope > [data-card]")] : [];
        live.current = {
          id: s.id,
          ids: optsRef.current.idsFor(s.id),
          from: s.from,
          cell: s.from,
          index: Math.max(0, cards.findIndex((c) => c.dataset.card === s.id)),
          width: r.width,
          height: r.height,
          x: r.left,
          y: r.top,
          dx: s.x - r.left,
          dy: s.y - r.top,
        };
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
        setDrag(live.current);
        raf.current = requestAnimationFrame(tick);
      }
      e.preventDefault();
      target();
    };
    const up = (e: PointerEvent) => {
      if (start.current && !live.current) {
        start.current = null;
        return;
      }
      if (!live.current) return;
      e.preventDefault();
      pointer.current = { x: e.clientX, y: e.clientY };
      target();
      end(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && live.current) {
        e.preventDefault();
        e.stopPropagation();
        end(false);
      }
    };
    // A click right after a drag must not open the card.
    const click = (e: MouseEvent) => {
      if (suppressClick.current) {
        e.stopPropagation();
        e.preventDefault();
        suppressClick.current = false;
      }
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    const cancel = () => end(false);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    window.addEventListener("click", click, true);
    return () => {
      end(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("click", click, true);
    };
  }, [end, target, tick]);

  const suppressClick = useRef(false);
  useEffect(() => {
    if (drag) suppressClick.current = true;
    else window.setTimeout(() => (suppressClick.current = false), 0);
  }, [drag]);

  /** Spread on a card: starts a drag after a few pixels of movement. */
  const handle = useCallback(
    (id: string, from: string) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (optsRef.current.disabled || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        if ((e.target as HTMLElement).closest("input, textarea, [data-nodrag]")) return;
        start.current = { id, from, x: e.clientX, y: e.clientY, el: e.currentTarget, pointer: e.pointerId };
        pointer.current = { x: e.clientX, y: e.clientY };
      },
    }),
    [],
  );

  return { drag, handle };
}

/**
 * FLIP: after every render, cards that moved in the layout animate from
 * their old place. `from` overrides the old place of one card (the drop: it
 * flies from where it was let go, and its tilt eases back to zero).
 */
export function useFlip(scroller: React.RefObject<HTMLElement | null>, from: React.MutableRefObject<{ id: string; x: number; y: number } | null>, skip: string | null) {
  const last = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, { x: number; y: number }>();
    for (const el of sc.querySelectorAll<HTMLElement>("[data-card]")) {
      const id = el.dataset.card!;
      const p = { x: el.offsetLeft, y: el.offsetTop };
      next.set(id, p);
      if (reduce || id === skip) continue;
      const f = from.current?.id === id ? from.current : null;
      if (f) {
        // From the released ghost (viewport) to the card's place, in content coordinates.
        const r = el.getBoundingClientRect();
        const dx = f.x - r.left;
        const dy = f.y - r.top;
        el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) rotate(2.5deg)`, boxShadow: "var(--sticky-shadow)" },
            { transform: "none", boxShadow: "none" },
          ],
          { duration: 170, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
        continue;
      }
      const prev = last.current.get(id);
      if (prev && (prev.x !== p.x || prev.y !== p.y) && Math.abs(prev.x - p.x) < 2000) {
        el.animate([{ transform: `translate(${prev.x - p.x}px, ${prev.y - p.y}px)` }, { transform: "none" }], { duration: 160, easing: "cubic-bezier(.2,.7,.2,1)" });
      }
    }
    from.current = null;
    last.current = next;
  });
}
