// Priority matrix across clients: urgency (deadline component of the score)
// against importance (manual priority and client tier). Four quadrants, one
// dot per open task; the leader of "Do now" is the next step.
import { useEffect, useRef, useState } from "react";
import type { WorkItem } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { matrixPoint, quadrant, QUADRANT_LABEL, type Quadrant } from "./model";

const PAD = 4; // % inset so dots on the edge stay visible

export function Matrix({ items }: { items: WorkItem[] }) {
  const { taskId, selectTask } = useSlate();
  const open = items.filter((i) => !i.done);
  const pts = open.map((i) => ({ i, p: matrixPoint(i) }));
  const counts = pts.reduce<Record<Quadrant, number>>((acc, { p }) => ({ ...acc, [quadrant(p)]: acc[quadrant(p)] + 1 }), { now: 0, plan: 0, fit: 0, later: 0 });
  const pos = (v: number) => PAD + (v / 100) * (100 - 2 * PAD);
  const plot = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Labels: highest score first; a label that would overlap one already
  // placed is hidden until hover (the dot stays).
  const placed: { x1: number; x2: number; y1: number; y2: number }[] = [];
  const labelled = new Set<string>();
  for (const { i, p } of [...pts].sort((a, b) => (a.i.task.id === taskId ? -1 : b.i.task.id === taskId ? 1 : b.i.effective_score - a.i.effective_score))) {
    const x = (pos(p.urgency) / 100) * size.w;
    const y = (1 - pos(p.importance) / 100) * size.h;
    const w = cleanTitle(i.task.title).slice(0, 34).length * 6.6 + 8;
    const box = pos(p.urgency) > 70 ? { x1: x - 16 - w, x2: x - 4, y1: y - 9, y2: y + 9 } : { x1: x - 4, x2: x + 16 + w, y1: y - 9, y2: y + 9 };
    if (!placed.some((b) => b.x1 < box.x2 && box.x1 < b.x2 && b.y1 < box.y2 && box.y1 < b.y2)) {
      placed.push(box);
      labelled.add(i.task.id);
    }
  }

  const cell = (q: Quadrant, cls: string) => (
    <div className={`flex items-start justify-between p-4 ${cls}`}>
      <span className={q === "now" ? "text-bone" : "text-steel"}>{QUADRANT_LABEL[q]}</span>
      <span className="font-mono text-[12px] text-steel">{counts[q]}</span>
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-2">
        <span className="flex items-center justify-center text-[12px] text-steel [writing-mode:vertical-rl] rotate-180">Importance →</span>
        <div ref={plot} className="relative aspect-[16/9] max-h-[560px] w-full border border-line">
          <div className="absolute inset-0 grid grid-cols-2 grid-rows-2">
            {cell("plan", "border-r border-b border-line")}
            {cell("now", "border-b border-line")}
            {cell("later", "border-r border-line")}
            {cell("fit", "")}
          </div>
          {pts.map(({ i, p }) => {
            const sel = i.task.id === taskId;
            const left = pos(p.urgency);
            return (
              <button
                key={i.task.id}
                onClick={() => selectTask(i.task.id)}
                title={`${i.task.title}\nurgency ${Math.round(p.urgency)} · importance ${p.importance} · score ${i.effective_score.toFixed(1)}`}
                className="group absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-2"
                style={{ left: `${left}%`, top: `${100 - pos(p.importance)}%` }}
              >
                <span
                  className={`block size-2.5 rounded-full ${sel ? "bg-signal" : i.blocked_by.length ? "bg-amber" : quadrant(p) === "now" ? "bg-bone" : "bg-steel"}`}
                />
                <span
                  className={`absolute top-1/2 max-w-[220px] -translate-y-1/2 truncate text-[12px] ${left > 70 ? "right-4 text-right" : "left-4"} ${
                    sel ? "text-bone" : "text-steel group-hover:text-bone"
                  } ${labelled.has(i.task.id) ? "" : "z-10 hidden bg-void px-1 group-hover:block"}`}
                >
                  {cleanTitle(i.task.title)}
                </span>
              </button>
            );
          })}
        </div>
        <span />
        <span className="text-center text-[12px] text-steel">Urgency (deadline) →</span>
      </div>
    </div>
  );
}
