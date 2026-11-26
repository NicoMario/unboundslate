// Minimap: the whole board in a small canvas with the viewport on top.
// Click or drag to move the view there. The board is redrawn only when its
// items change; panning moves the viewport outline only, so it stays fast
// with thousands of items.
import { memo, useEffect, useMemo, useRef, type PointerEvent as RPE } from "react";
import type { CanvasNode } from "../lib/api";
import { cssColor, useTheme } from "../lib/theme";
import { paperOf } from "./stage"; // --- stage v4 ---
import { bounds, nodeBox, type Box, type Point, type View } from "./model";

const W = 208;
const H = 136;

interface Props {
  nodes: CanvasNode[];
  view: View;
  size: { w: number; h: number };
  /** Centre the view on a world point. */
  onNavigate: (p: Point) => void;
}

/** World box shown in the minimap and the scale mapping it into W × H. */
export function minimapFrame(content: Box | null, viewport: Box): { box: Box; k: number; ox: number; oy: number } {
  const b = content ?? viewport;
  const padX = Math.max(80, b.width * 0.08);
  const padY = Math.max(80, b.height * 0.08);
  const box = { x: b.x - padX, y: b.y - padY, width: b.width + 2 * padX, height: b.height + 2 * padY };
  const k = Math.min(W / box.width, H / box.height);
  return { box, k, ox: (W - box.width * k) / 2, oy: (H - box.height * k) / 2 };
}

export const Minimap = memo(function Minimap({ nodes, view, size, onNavigate }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);
  const content = useMemo(() => bounds(nodes.map(nodeBox)), [nodes]);
  const viewport: Box = { x: -view.x / view.k, y: -view.y / view.k, width: size.w / view.k, height: size.h / view.k };
  // The mapping follows the content only (not the viewport), so panning never redraws the board.
  const frame = useMemo(() => minimapFrame(content, { x: 0, y: 0, width: 1000, height: 700 }), [content]);

  const theme = useTheme();
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const { box, k, ox, oy } = frame;
    const px = (x: number) => ox + (x - box.x) * k;
    const py = (y: number) => oy + (y - box.y) * k;
    // Frames as outlines, items as blocks in their colour.
    g.lineWidth = 1;
    const [wire, wireDim] = [cssColor("wire") || "#3A414C", cssColor("wire-dim") || "#5E6570"];
    for (const n of nodes) {
      const b = nodeBox(n);
      if (n.type === "group") {
        g.strokeStyle = wire;
        g.strokeRect(Math.round(px(b.x)) + 0.5, Math.round(py(b.y)) + 0.5, Math.max(1, b.width * k), Math.max(1, b.height * k));
      }
    }
    for (const n of nodes) {
      if (n.type === "group" || n.type === "line" || n.type === "ink") continue;
      const b = nodeBox(n);
      g.fillStyle = n.type === "sticky" ? paperOf(n.color) : wireDim; // --- stage v4 ---
      g.globalAlpha = n.type === "sticky" ? 0.9 : 0.7;
      g.fillRect(px(b.x), py(b.y), Math.max(1, b.width * k), Math.max(1, b.height * k));
    }
    g.globalAlpha = 1;
  }, [nodes, frame, theme]);

  const { box, k, ox, oy } = frame;
  const vx = ox + (viewport.x - box.x) * k;
  const vy = oy + (viewport.y - box.y) * k;
  const vw = viewport.width * k;
  const vh = viewport.height * k;
  // Clip the outline to the minimap.
  const cx = Math.max(0, vx);
  const cy = Math.max(0, vy);
  const cw = Math.max(4, Math.min(W, vx + vw) - cx);
  const ch = Math.max(4, Math.min(H, vy + vh) - cy);

  const go = (e: RPE<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onNavigate({ x: box.x + (e.clientX - r.left - ox) / k, y: box.y + (e.clientY - r.top - oy) / k });
  };

  return (
    <div
      role="navigation"
      aria-label="Minimap"
      title="Click or drag to move the view"
      className="absolute right-4 bottom-14 z-10 cursor-pointer border border-rule bg-carbon/95"
      style={{ width: W, height: H }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        go(e);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (dragging.current) go(e);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        dragging.current = false;
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <canvas ref={canvas} style={{ width: W, height: H }} className="block" />
      <div className="pointer-events-none absolute border border-signal" style={{ left: cx, top: cy, width: cw, height: ch }} />
    </div>
  );
});
