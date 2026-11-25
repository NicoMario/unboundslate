import { useEffect, useRef } from "react";
import { FileText, Image, KanbanSquare, LayoutGrid, Search, Users, CalendarDays } from "lucide-react";
import type { NodeSummary, SearchMode } from "../lib/api";
import { useSlate } from "../lib/store";

export function typeIcon(n: Pick<NodeSummary, "kind" | "node_type">) {
  if (n.kind === "canvas") return LayoutGrid;
  if (n.kind === "asset") return Image;
  if (["task", "story", "epic"].includes(n.node_type)) return KanbanSquare;
  if (n.node_type === "client") return Users;
  if (n.node_type === "meeting" || n.node_type === "event") return CalendarDays;
  return FileText;
}

export function StatusPill({ status }: { status: string | null }) {
  if (!status) return null;
  const s = status.toLowerCase();
  const tone =
    s === "done" || s === "verified"
      ? "border-emerald/40 text-emerald"
      : s === "in_progress" || s === "review"
        ? "border-cyan/40 text-cyan"
        : "border-line text-muted";
  return <span className={`rounded border px-1.5 py-px font-mono text-[10px] ${tone}`}>{status.replace("_", " ")}</span>;
}

const modes: SearchMode[] = ["hybrid", "fulltext", "semantic"];

export function NodeList() {
  const { nodes, selectedId, query, searchMode, setQuery, setSearchMode, select } = useSlate();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function onListKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const idx = nodes.findIndex((n) => n.id === selectedId);
    const next = nodes[Math.max(0, Math.min(nodes.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) void select(next.id);
  }

  return (
    <section className="flex h-full w-80 shrink-0 flex-col border-r border-line" onKeyDown={onListKey}>
      <div className="drag-region h-11 shrink-0" />
      <div className="px-3 pb-2">
        <label className="flex items-center gap-2 rounded-md border border-line bg-raised px-2.5 py-1.5">
          <Search className="size-4 text-faint" strokeWidth={1.75} />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search vault"
            aria-label="Search vault"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
          />
          <kbd className="font-mono text-[10px] text-faint">⌘K</kbd>
        </label>
        {query && (
          <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Search mode">
            {modes.map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={searchMode === m}
                onClick={() => setSearchMode(m)}
                className={`rounded px-2 py-0.5 text-[11px] ${searchMode === m ? "bg-cyan/15 text-cyan" : "text-faint hover:text-muted"}`}
              >
                {m}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="px-4 pb-1 text-[11px] text-faint">{nodes.length} nodes</div>
      <ul className="flex-1 overflow-y-auto px-2 pb-3" role="listbox" aria-label="Nodes" tabIndex={0}>
        {nodes.map((n) => {
          const Icon = typeIcon(n);
          const active = n.id === selectedId;
          return (
            <li key={n.id} role="option" aria-selected={active}>
              <button
                onClick={() => void select(n.id)}
                className={`w-full rounded-md px-2.5 py-2 text-left ${active ? "bg-raised" : "hover:bg-raised/50"}`}
              >
                <div className="flex items-center gap-2">
                  <Icon className={`size-3.5 shrink-0 ${active ? "text-cyan" : "text-faint"}`} strokeWidth={1.75} />
                  <span className="truncate text-[13px] font-medium">{n.title}</span>
                </div>
                <div className="mt-1 flex items-center gap-2 pl-5.5 text-[11px] text-faint">
                  {n.client && <span className="truncate">{n.client}</span>}
                  <StatusPill status={n.status} />
                  {n.due_date && <span className="font-mono">{n.due_date.slice(0, 10)}</span>}
                </div>
                {n.snippet && (
                  <div
                    className="mt-1 line-clamp-2 pl-5.5 text-[12px] text-muted"
                    // Snippet markers come from SQLite (« »); render them as highlights without HTML injection.
                  >
                    {n.snippet.split(/(«[^»]*»)/).map((part, i) =>
                      part.startsWith("«") ? (
                        <mark key={i} className="rounded-sm bg-amber/25 px-0.5 text-ink">
                          {part.slice(1, -1)}
                        </mark>
                      ) : (
                        part
                      ),
                    )}
                  </div>
                )}
              </button>
            </li>
          );
        })}
        {nodes.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-faint">Nothing matches.</li>}
      </ul>
    </section>
  );
}
