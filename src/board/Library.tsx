// Insert palettes for the canvas toolbar: shapes (basic, process, systems),
// icons with search (templates: templates/Picker.tsx). Click arms the tool (click on the board
// to place); shapes and icons can also be dragged onto the board.
import { useMemo, useState } from "react";
import { ICONS, ICON_NAMES } from "./icons";

export const DRAG_MIME = "application/x-unboundslate-item";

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

// --- content --- templates moved to the full-width picker (templates/Picker.tsx).
