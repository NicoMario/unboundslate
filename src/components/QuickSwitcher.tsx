// Quick switcher (⌘O / ⌘P): jump to any page or board by name. Fuzzy over
// titles and folder paths, recent pages first when empty, and the folder
// that tells identical titles ("00 Übersicht" ×51) apart on every row.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type NodeSummary } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { disambiguate, rank } from "../lib/fuzzy";
import { useSlate } from "../lib/store";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** The title shown for a page (`display_title` when the index provides one). */
export function titleOf(n: NodeSummary): string {
  return cleanTitle((n as NodeSummary & { display_title?: string }).display_title ?? n.title);
}

export function QuickSwitcher() {
  const { closeSwitcher, openDoc, openCanvas, recent, nodes } = useSlate();
  const [all, setAll] = useState<NodeSummary[]>(nodes);
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Every page of the vault, not only the client scope.
  useEffect(() => {
    let live = true;
    api
      .listNodes({ limit: 10000 })
      .then((n) => live && setAll(n))
      .catch(() => {});
    inputRef.current?.focus();
    return () => {
      live = false;
    };
  }, []);

  // Pages, tasks, boards and files: everything that opens.
  const pages = all;
  const where = useMemo(() => disambiguate(pages.map((n) => ({ id: n.id, title: titleOf(n), path: n.path }))), [pages]);
  const results = useMemo(() => {
    if (!q.trim()) {
      const byId = new Map(pages.map((n) => [n.id, n]));
      const rec = recent.map((id) => byId.get(id)).filter((n): n is NodeSummary => !!n);
      return rec.length ? rec : pages.slice(0, 12);
    }
    const cands = pages.map((n) => ({ id: n.id, title: titleOf(n), path: n.path, node: n }));
    return rank(q, cands, recent, 50).map((m) => m.item.node);
  }, [q, pages, recent]);

  useEffect(() => setCursor(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const open = (n: NodeSummary | undefined) => {
    if (!n) return;
    closeSwitcher();
    if (n.kind === "canvas") openCanvas(n.id);
    else void openDoc(n.id);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-void/88"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeSwitcher();
      }}
    >
      <section role="dialog" aria-label="Go to page" className="mx-auto mt-24 flex max-h-[70vh] w-[760px] max-w-[calc(100%-48px)] flex-col rounded-sm border border-edge bg-carbon">
        <label className="flex items-center gap-4 border-b border-rule px-6 py-5">
          <span className="text-[20px] text-signal" aria-hidden="true">
            ›
          </span>
          <input
            ref={inputRef}
            aria-label="Page name"
            role="combobox"
            aria-expanded="true"
            aria-controls="switcher-results"
            aria-activedescendant={results[cursor] ? `sw-${cursor}` : undefined}
            value={q}
            placeholder="Go to a page: title or folder words"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeSwitcher();
              } else if (e.key === "Enter") {
                e.preventDefault();
                open(results[cursor]);
              } else if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, Math.max(0, results.length - 1)));
              } else if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              }
            }}
            className="focus-line selectable flex-1 bg-transparent text-[18px] font-light text-bone outline-none placeholder:text-steel focus-visible:outline-none"
          />
          <span className="font-mono text-[12px] text-steel">{q ? `${results.length}${results.length === 50 ? "+" : ""}` : "recent"}</span>
        </label>
        <ul id="switcher-results" ref={listRef} role="listbox" aria-label="Pages" className="min-h-0 overflow-y-auto px-2 py-2">
          {results.length === 0 && <li className="px-4 py-3 text-steel">No page matches. Words can come from the title or the folder.</li>}
          {results.map((n, i) => (
            <li key={n.id} id={`sw-${i}`} data-i={i} role="option" aria-selected={i === cursor}>
              <button
                tabIndex={-1}
                onMouseMove={() => setCursor(i)}
                onClick={() => open(n)}
                title={n.path}
                className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-6 px-4 py-2 text-left ${i === cursor ? "bg-graphite text-bone" : "text-soft"}`}
              >
                <span className="flex min-w-0 items-baseline gap-3">
                  <span className="truncate">{titleOf(n)}</span>
                  <span className="truncate text-[13px] text-steel">{where.get(n.id)}</span>
                </span>
                <span className="text-[13px] text-steel">{n.kind === "canvas" ? "board" : n.kind === "asset" ? n.node_type : n.client ?? ""}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-6 border-t border-line px-6 py-3 text-[13px] text-steel">
          <span>↑↓ choose</span>
          <span>⏎ open</span>
          <span>{kbd("⌘[ back · ⌘] forward")}</span>
          <span className="flex-1" />
          <span>esc</span>
        </div>
      </section>
    </div>
  );
}
