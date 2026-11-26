// In-place picker of Board v4 (status, assignee, priority, label, due):
// opens next to the focused card, filters while typing, ↑↓ ⏎ pick, Esc
// closes. A typed value that is not in the list can be used as it is
// (a new assignee, a new label, a date).
import { useEffect, useMemo, useRef, useState } from "react";

export interface PickOption {
  key: string;
  label: string;
  /** Right-hand hint (count, date, "on all"). */
  hint?: string;
  /** A colour square (tags, column marks). */
  swatch?: string;
  /** Already set on every selected card. */
  on?: boolean;
}

export function BoardPicker({
  title,
  options,
  anchor,
  free,
  onPick,
  onClose,
}: {
  title: string;
  options: PickOption[];
  anchor: DOMRect | null;
  /** Placeholder when a typed value can be used ("New label", "YYYY-MM-DD"). */
  free?: string;
  onPick: (key: string, typed: boolean) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const shown = useMemo(() => {
    const w = q.trim().toLowerCase();
    return w ? options.filter((o) => o.label.toLowerCase().includes(w) || o.key.toLowerCase().includes(w)) : options;
  }, [q, options]);
  const typed = !!(free && q.trim() && !shown.some((o) => o.label.toLowerCase() === q.trim().toLowerCase()));
  const rows = shown.length + (typed ? 1 : 0);
  useEffect(() => setCursor(0), [q]);

  const pick = (i: number) => {
    if (i < shown.length) onPick(shown[i].key, false);
    else if (typed) onPick(q.trim(), true);
  };

  const left = Math.min(Math.max(8, (anchor?.right ?? 200) + 8), window.innerWidth - 272);
  const top = Math.min(Math.max(8, anchor?.top ?? 120), window.innerHeight - 340);

  return (
    <div className="fixed inset-0 z-40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-label={title}
        style={{ left, top }}
        className="absolute flex w-[264px] flex-col rounded-[2px] border border-edge bg-carbon shadow-[var(--sticky-shadow)]"
      >
        <label className="flex items-baseline gap-2 border-b border-rule px-3 py-2.5">
          <span className="shrink-0 text-[13px] text-steel">{title}</span>
          <input
            ref={input}
            value={q}
            aria-label={`${title}: filter`}
            placeholder={free ?? "Type to filter"}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, rows - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                pick(cursor);
              }
            }}
            className="focus-line min-w-0 flex-1 bg-transparent text-bone outline-none placeholder:text-dim focus-visible:outline-none"
          />
        </label>
        <ul role="listbox" aria-label={title} className="max-h-[280px] overflow-y-auto py-1">
          {shown.map((o, i) => (
            <li key={o.key || "none"}>
              <button
                role="option"
                aria-selected={i === cursor}
                onMouseEnter={() => setCursor(i)}
                onClick={() => pick(i)}
                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left ${i === cursor ? "bg-graphite text-bone" : "text-soft"}`}
              >
                <span aria-hidden="true" className={`w-3 shrink-0 font-mono text-[12px] ${o.on ? "text-signal" : "text-transparent"}`}>
                  ✓
                </span>
                {o.swatch && <span aria-hidden="true" className="size-2 shrink-0" style={{ background: o.swatch }} />}
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.hint && <span className="shrink-0 font-mono text-[12px] text-dim">{o.hint}</span>}
              </button>
            </li>
          ))}
          {typed && (
            <li>
              <button
                role="option"
                aria-selected={cursor === shown.length}
                onMouseEnter={() => setCursor(shown.length)}
                onClick={() => pick(shown.length)}
                className={`flex w-full items-baseline gap-2.5 px-3 py-1.5 text-left ${cursor === shown.length ? "bg-graphite text-bone" : "text-soft"}`}
              >
                <span className="w-3 shrink-0" />
                <span className="text-steel">Use</span>
                <span className="truncate">“{q.trim()}”</span>
              </button>
            </li>
          )}
          {!rows && <li className="px-3 py-2 text-dim">Nothing matches</li>}
        </ul>
        <span className="border-t border-line px-3 py-1.5 font-mono text-[11px] text-dim">↑↓ ⏎ pick · esc close</span>
      </div>
    </div>
  );
}
