// Outline: Client → Initiative → Epic → Story/Task → Subtask, built from
// `parent` relations, with progress roll-ups. Keyboard first: ↑↓ move,
// ← collapses (or jumps to the parent), → expands, ⏎ opens the document.
import { useMemo, useState, type KeyboardEvent } from "react";
import type { WorkItem } from "../lib/api";
import { cleanTitle, shortDate, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { buildTree, flatten, NO_CLIENT, type TreeNode } from "./model";

const KEY = "us-outline-collapsed";
/** Item · (Type) · State · Due · (Points) · Progress */
const COLS = "grid grid-cols-[minmax(0,1fr)_92px_60px_88px] @[860px]:grid-cols-[minmax(0,1fr)_96px_104px_68px_52px_112px]";

function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

export function Outline({ items, showDone }: { items: WorkItem[]; showDone: boolean }) {
  const { taskId, selectTask, openDoc, scope } = useSlate();
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);
  const groups = useMemo(() => buildTree(items), [items]);
  const rows = useMemo(
    () => groups.map((g) => ({ client: g.client, rows: flatten(g.roots, collapsed, showDone) })).filter((g) => g.rows.length),
    [groups, collapsed, showDone],
  );
  const visible = rows.flatMap((g) => g.rows);

  const toggle = (id: string, open?: boolean) => {
    const next = new Set(collapsed);
    if (open ?? next.has(id)) next.delete(id);
    else next.add(id);
    localStorage.setItem(KEY, JSON.stringify([...next]));
    setCollapsed(next);
  };

  const onKey = (e: KeyboardEvent) => {
    const i = visible.findIndex((r) => r.item.task.id === taskId);
    const row = visible[i];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = visible[Math.max(0, Math.min(visible.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) selectTask(next.item.task.id);
    } else if (e.key === "ArrowRight" && row?.children.length) {
      e.preventDefault();
      toggle(row.item.task.id, true);
    } else if (e.key === "ArrowLeft" && row) {
      e.preventDefault();
      if (row.children.length && !collapsed.has(row.item.task.id)) toggle(row.item.task.id, false);
      else if (row.item.parent) selectTask(row.item.parent);
    } else if (e.key === "Enter" && row) {
      e.preventDefault();
      void openDoc(row.item.task.id);
    }
  };

  if (!visible.length) return <p className="text-steel">Nothing to show. Capture a task in the line below.</p>;

  return (
    // --- conventions/ux --- a container query drops Type and Points when the column is narrow
    <div role="tree" aria-label="Work outline" tabIndex={0} onKeyDown={onKey} className="@container flex flex-col outline-none focus-visible:outline-none">
      <div className={`${COLS} pb-2.5 text-[12px] text-steel`}>
        <span className="pl-3">Item</span>
        <span className="hidden @[860px]:block">Type</span>
        <span>State</span>
        <span>Due</span>
        <span className="hidden @[860px]:block">Points</span>
        <span>Progress</span>
      </div>
      {rows.map((g) => (
        <div key={g.client} role="group" className="flex flex-col">
          {!scope && (
            <div className="border-t border-line pt-5 pb-2 pl-3 text-steel">{g.client === NO_CLIENT ? "Internal" : g.client}</div>
          )}
          {g.rows.map((r) => (
            <Row key={r.item.task.id} node={r} selected={r.item.task.id === taskId} collapsed={collapsed.has(r.item.task.id)} onToggle={() => toggle(r.item.task.id)} onSelect={() => selectTask(r.item.task.id)} onOpen={() => void openDoc(r.item.task.id)} />
          ))}
        </div>
      ))}
      <div className="border-t border-line" />
    </div>
  );
}

function Row({ node, selected, collapsed, onToggle, onSelect, onOpen }: { node: TreeNode; selected: boolean; collapsed: boolean; onToggle: () => void; onSelect: () => void; onOpen: () => void }) {
  const { item, children, depth, progress, points } = node;
  const t = item.task;
  const pct = progress.total ? progress.done / progress.total : 0;
  const state = item.done ? "Done" : item.blocked_by.length ? "Blocked" : statusLabel(t.status ?? "todo");
  return (
    <div
      role="treeitem"
      aria-selected={selected}
      aria-expanded={children.length ? !collapsed : undefined}
      aria-level={depth + 1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={`${COLS} items-center border-t border-line py-2.5 ${
        selected ? "bg-carbon shadow-[inset_2px_0_0_var(--color-bone)]" : "hover:bg-carbon/60"
      } ${item.done ? "text-steel" : ""}`}
    >
      <span className="flex min-w-0 items-center gap-2 pr-4" style={{ paddingLeft: 12 + depth * 22 }}>
        {children.length ? (
          <button
            aria-label={collapsed ? "Expand" : "Collapse"}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="w-3.5 shrink-0 text-[13px] leading-none text-steel hover:text-bone"
          >
            {collapsed ? "▸" : "▾"}
          </button>
        ) : (
          <span className="w-3.5 shrink-0" />
        )}
        {item.milestone && <span aria-label="Milestone" className="inline-block size-2 shrink-0 rotate-45 bg-amber" />}
        <span title={t.title} className={`truncate ${item.done ? "line-through decoration-edge" : depth === 0 && children.length ? "text-bone" : ""}`}>{cleanTitle(t.title)}</span>
        {collapsed && children.length > 0 && <span className="shrink-0 font-mono text-[11px] text-dim">{children.length}</span>}
      </span>
      <span className="hidden text-steel @[860px]:block">{t.node_type}</span>
      <span className={item.blocked_by.length && !item.done ? "text-amber" : t.status === "in_progress" || t.status === "review" ? "text-bone" : "text-steel"}>{state}</span>
      <span className={`font-mono text-[12px] ${(item.days_until_due ?? 0) < 0 && !item.done ? "text-amber" : "text-steel"}`}>{shortDate(t.due_date) || "–"}</span>
      <span className={`hidden font-mono text-[12px] @[860px]:block ${children.length && points.total ? "text-bone" : "text-steel"}`} title={children.length && points.total ? `${+points.done.toFixed(1)} of ${+points.total.toFixed(1)} points done` : undefined}>
        {points.total ? +points.total.toFixed(1) : "–"}
      </span>
      <span className="flex items-center gap-2.5 pr-3">
        {children.length ? (
          <>
            <span className="flex h-0.5 w-12 bg-rule" aria-hidden="true">
              <span className={pct === 1 ? "bg-verified" : "bg-bone"} style={{ width: `${pct * 100}%` }} />
            </span>
            <span className="font-mono text-[12px] text-steel">
              {progress.done}/{progress.total}
            </span>
          </>
        ) : (
          <span className="font-mono text-[12px] text-steel">{t.duration_minutes ? `${+(t.duration_minutes / 60).toFixed(1)} h` : "–"}</span>
        )}
      </span>
    </div>
  );
}
