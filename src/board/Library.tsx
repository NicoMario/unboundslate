// Insert palettes for the canvas toolbar: shapes (basic, process, systems),
// icons with search, and templates. Click arms the tool (click on the board
// to place); shapes and icons can also be dragged onto the board.
import { useMemo, useState } from "react";
import { ICONS, ICON_NAMES } from "./icons";
import { SHAPES, SHAPE_GROUPS } from "./shapes";
import { TEMPLATES } from "./templates";

export const DRAG_MIME = "application/x-unboundslate-item";

export function ShapePalette({ active, onPick }: { active: string | null; onPick: (kind: string) => void }) {
  return (
    <div className="flex w-[452px] flex-col gap-3 border border-rule bg-carbon p-4" onPointerDown={(e) => e.stopPropagation()}>
      {SHAPE_GROUPS.map((g) => (
        <div key={g.id} className="flex flex-col gap-1.5">
          <span className="text-[12px] text-steel">{g.label}</span>
          <div className="grid grid-cols-7 gap-1">
            {SHAPES.filter((s) => s.group === g.id).map((s) => (
              <button
                key={s.kind}
                draggable
                onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ kind: "shape", shape: s.kind }))}
                onClick={() => onPick(s.kind)}
                title={`${s.label} · ${s.role}`}
                aria-label={s.label}
                aria-pressed={active === s.kind}
                className={`flex h-14 flex-col items-center justify-center gap-1 border ${active === s.kind ? "border-signal" : "border-transparent hover:border-rule"}`}
              >
                <svg width={40} height={26} viewBox="-2 -2 44 30" aria-hidden="true">
                  <path d={s.path(40, 26)} fill="none" stroke="var(--color-soft)" strokeWidth={1.2} strokeLinejoin="round" />
                  {s.detail && <path d={s.detail(40, 26)} fill="none" stroke="var(--color-soft)" strokeWidth={1.2} />}
                </svg>
                <span className="w-full truncate text-[10px] text-steel">{s.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <span className="text-[12px] text-dim">Click, then click on the board, or drag a shape onto it. Process shapes tell agents their role.</span>
    </div>
  );
}

export function IconPalette({ active, onPick }: { active: string | null; onPick: (name: string) => void }) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ICON_NAMES.filter((n) => !s || n.includes(s));
  }, [q]);
  return (
    <div className="flex w-[452px] flex-col gap-3 border border-rule bg-carbon p-4" onPointerDown={(e) => e.stopPropagation()}>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && hits[0]) onPick(hits[0]);
        }}
        placeholder={`Search ${ICON_NAMES.length} icons`}
        aria-label="Search icons"
        className="focus-line border-b border-rule bg-transparent py-1.5 text-bone outline-none placeholder:text-steel"
      />
      <div className="grid max-h-[280px] grid-cols-9 gap-1 overflow-y-auto">
        {hits.map((name) => {
          const Icon = ICONS[name];
          return (
            <button
              key={name}
              draggable
              onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ kind: "icon", icon: name }))}
              onClick={() => onPick(name)}
              title={name}
              aria-label={name}
              aria-pressed={active === name}
              className={`flex h-11 items-center justify-center border ${active === name ? "border-signal" : "border-transparent hover:border-rule"}`}
            >
              <Icon size={20} strokeWidth={1.5} color="var(--color-soft)" />
            </button>
          );
        })}
        {hits.length === 0 && <span className="col-span-9 py-3 text-steel">No icon matches.</span>}
      </div>
    </div>
  );
}

export function TemplatePalette({ onPick }: { onPick: (id: string) => void }) {
  return (
    <div className="grid w-[560px] grid-cols-2 border border-rule bg-carbon" onPointerDown={(e) => e.stopPropagation()}>
      {TEMPLATES.map((t, i) => (
        <button key={t.id} onClick={() => onPick(t.id)} className={`flex flex-col gap-0.5 border-line px-4 py-3 text-left hover:bg-graphite ${i % 2 ? "border-l" : ""} ${i > 1 ? "border-t" : ""}`}>
          <span className="text-bone">{t.name}</span>
          <span className="text-[12px] text-steel">{t.description}</span>
        </button>
      ))}
    </div>
  );
}
