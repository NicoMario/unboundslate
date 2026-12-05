// A board embedded in a page (`![[Board]]`): a static, scaled drawing of
// frames, items and connectors. Click opens the board.
import { useEffect, useState } from "react";
import { api, errorMessage, type BoardDoc } from "../lib/api";
import { bounds, colorOf, edgePath } from "./model";
import { shapeDef } from "./shapes";

export function BoardPreview({ reference, onOpen }: { reference: string; onOpen: () => void }) {
  const [board, setBoard] = useState<BoardDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api
      .getBoard(reference)
      .then((b) => live && setBoard(b))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [reference]);
  if (error) return <span className="text-amber">{error}</span>;
  if (!board) return <span className="text-dim">Loading board…</span>;
  return <BoardThumbnail board={board} onOpen={onOpen} />;
}

export function BoardThumbnail({ board, onOpen }: { board: BoardDoc; onOpen?: () => void }) {
  const Container = onOpen ? "button" : "div";
  const nodes = board.canvas.nodes;
  const b = bounds(nodes) ?? { x: 0, y: 0, width: 400, height: 200 };
  const pad = 24;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (
    <Container onClick={onOpen} title={onOpen ? "Open the board" : undefined} className="group block w-full border border-rule bg-void text-left hover:border-steel">
      <svg viewBox={`${b.x - pad} ${b.y - pad} ${b.width + 2 * pad} ${b.height + 2 * pad}`} className="block h-[320px] w-full" preserveAspectRatio="xMidYMid meet" aria-label={`Board ${board.canvas.title ?? ""}`}>
        {nodes
          .filter((n) => n.type === "group")
          .map((n) => (
            <g key={n.id}>
              <rect x={n.x} y={n.y} width={n.width} height={n.height} fill={n.style?.fill ? `color-mix(in srgb, ${colorOf(n.style.fill) ?? "var(--color-graphite)"} 10%, transparent)` : "none"} stroke="var(--color-rule)" strokeWidth={2} />
              <text x={n.x} y={n.y - 10} fontSize={18} fill="var(--color-steel)" fontFamily="Geist Variable, sans-serif">
                {n.label}
              </text>
            </g>
          ))}
        {board.canvas.edges.map((e) => {
          const a = byId.get(e.fromNode);
          const c = byId.get(e.toNode);
          if (!a || !c) return null;
          return <path key={e.id} d={edgePath(a, c, e).d} fill="none" stroke={colorOf(e.color) ?? "var(--color-wire-dim)"} strokeWidth={2} strokeDasharray={e.style?.dash === "dashed" ? "8 6" : undefined} />;
        })}
        {nodes
          .filter((n) => n.type !== "group")
          .map((n) => {
            const col = colorOf(n.color);
            const label = (n.text ?? n.label ?? "").split("\n")[0].slice(0, 40);
            const t = (
              <text x={n.x + n.width / 2} y={n.y + n.height / 2 + 6} textAnchor="middle" fontSize={16} fill="var(--color-bone)" fontFamily="Geist Variable, sans-serif">
                {label}
              </text>
            );
            if (n.type === "shape")
              return (
                <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
                  <path d={shapeDef(n.shape).path(n.width, n.height)} fill="var(--color-carbon)" stroke={col ?? "var(--color-wire)"} strokeWidth={2} />
                  <text x={n.width / 2} y={n.height / 2 + 6} textAnchor="middle" fontSize={16} fill="var(--color-bone)" fontFamily="Geist Variable, sans-serif">
                    {label}
                  </text>
                </g>
              );
            if (n.type === "line") {
              const pts = n.points ?? [];
              return <path key={n.id} d={pts.map(([x, y], i) => `${i ? "L" : "M"}${n.x + x} ${n.y + y}`).join(" ")} stroke="var(--color-steel)" strokeWidth={2} fill="none" />;
            }
            if (n.type === "ink") return <path key={n.id} d={n.path ?? ""} transform={`translate(${n.x} ${n.y})`} stroke={col ?? "var(--color-bone)"} strokeWidth={2} fill="none" />;
            return (
              <g key={n.id}>
                <rect x={n.x} y={n.y} width={n.width} height={n.height} fill={n.type === "sticky" ? `color-mix(in srgb, ${col ?? "var(--color-steel)"} 15%, transparent)` : "var(--color-carbon)"} stroke={n.type === "sticky" ? "none" : "var(--color-rule)"} />
                {n.type === "sticky" && <rect x={n.x} y={n.y} width={n.width} height={3} fill={col ?? "var(--color-wire-dim)"} />}
                {t}
              </g>
            );
          })}
      </svg>
      <span className="flex justify-between border-t border-line px-3 py-2 font-sans text-[13px] text-steel">
        <span>
          {board.topology.nodes.length} items · {board.topology.edges.length} connections
        </span>
        {onOpen && <span className="group-hover:text-bone">Open board →</span>}
      </span>
    </Container>
  );
}
