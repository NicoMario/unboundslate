// Board: Trello / Jira style task board. Columns by status (editable: add,
// rename, reorder), priority band, client, assignee, tag or any frontmatter
// key; drag a card to another column to change that value (one Undo step).
// Optional swimlanes (client, parent) and WIP limits on status columns.
// Cards show the cover image, tags as coloured squares, checklist progress,
// due date (Amber when late), assignee, story points and PR state.
import { useMemo, useState } from "react";
import { api, assetUrl, type WorkItem } from "../lib/api";
import { cleanTitle, shortDate, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { DEFAULT_WIP, NO_CLIENT } from "./model";
import {
  addColumn,
  columnsFor,
  groupKeys,
  GROUPS,
  loadConfig,
  moveColumn,
  movePatch,
  removeColumn,
  renameColumn,
  saveConfig,
  sumPoints,
  tagColor,
  type BoardConfig,
  type Column,
} from "./columns";

type Lanes = "none" | "client" | "parent";

function loadWip(): Record<string, number> {
  try {
    return { ...DEFAULT_WIP, ...JSON.parse(localStorage.getItem("us-wip") ?? "{}") };
  } catch {
    return DEFAULT_WIP;
  }
}

export function Board({ items, all, showDone }: { items: WorkItem[]; all: WorkItem[]; showDone: boolean }) {
  const { taskId, selectTask, updateTask, scope, refresh, pushUndo, setError } = useSlate();
  const vault = useSlate((s) => s.info?.vault_path ?? "");
  const [over, setOver] = useState<string | null>(null);
  const [lanes, setLanes] = useState<Lanes>(() => (localStorage.getItem("us-lanes") as Lanes | null) ?? (scope ? "parent" : "client"));
  const [wip, setWip] = useState(loadWip);
  const [editing, setEditing] = useState<string | null>(null);
  const [cfg, setCfgState] = useState<BoardConfig>(loadConfig);
  const [editCols, setEditCols] = useState(false);
  const setCfg = (c: BoardConfig) => {
    saveConfig(c);
    setCfgState(c);
  };

  const shown = items.filter((i) => showDone || !i.done);
  const cols = useMemo(() => columnsFor(items, cfg, showDone), [items, cfg, showDone]);
  const byId = new Map(all.map((i) => [i.task.id, i]));
  const laneOf = (i: WorkItem) =>
    lanes === "client" ? i.task.client ?? NO_CLIENT : lanes === "parent" ? (i.parent ? cleanTitle(byId.get(i.parent)?.task.title ?? "") : "No parent") : "";
  const laneNames = [...new Set(shown.map(laneOf))].sort((a, b) => Number(a === NO_CLIENT || a === "No parent") - Number(b === NO_CLIENT || b === "No parent") || a.localeCompare(b));
  const inCol = (i: WorkItem, col: string) => groupKeys(i, cfg).includes(col);
  const status = cfg.groupBy === "status";

  const setLimit = (col: string, v: string) => {
    const n = parseInt(v, 10);
    const next = { ...wip };
    if (Number.isFinite(n) && n > 0) next[col] = n;
    else delete next[col];
    localStorage.setItem("us-wip", JSON.stringify(next));
    setWip(next);
    setEditing(null);
  };

  const drop = async (to: Column, payload: string) => {
    const [id, from] = payload.split("\u0000");
    const i = shown.find((x) => x.task.id === id);
    if (!i) return;
    const p = movePatch(i, cfg, from ?? groupKeys(i, cfg)[0], to.key);
    if (!p) return;
    const title = cleanTitle(i.task.title);
    const label = `Moved “${title}” to ${to.label}`;
    if (p.kind === "task") return updateTask(i.task, p.patch, label, p.before);
    // Free frontmatter keys (assignee, custom fields) go through update_fields.
    const before = Object.fromEntries(Object.keys(p.fields).map((k) => [k, k === "assignee" ? i.assignee ?? null : i.fields?.[k] ?? null]));
    try {
      await api.updateFields(i.task.id, p.fields);
      pushUndo({ label, undo: async () => void (await api.updateFields(i.task.id, before)) }, label);
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  };

  // Columns keep a readable width; more of them scroll sideways (Trello).
  const grid = { gridTemplateColumns: `repeat(${cols.length + (editCols ? 1 : 0)}, minmax(176px, 1fr))` };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-steel">
        <span className="text-dim">Columns</span>
        {GROUPS.map((g) => (
          <button
            key={g.id}
            aria-pressed={cfg.groupBy === g.id}
            onClick={() => {
              setEditCols(false);
              setCfg({ ...cfg, groupBy: g.id });
            }}
            className={cfg.groupBy === g.id ? "text-bone" : "hover:text-bone"}
          >
            {g.label}
          </button>
        ))}
        {cfg.groupBy === "field" && (
          <input
            key={cfg.field}
            defaultValue={cfg.field}
            placeholder="frontmatter key"
            aria-label="Frontmatter key for the columns"
            list="us-board-fields"
            onBlur={(e) => setCfg({ ...cfg, field: e.target.value.trim() })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="focus-line selectable w-36 border-b border-rule bg-transparent py-0.5 font-mono text-[13px] text-bone outline-none placeholder:text-dim focus:border-signal"
          />
        )}
        <datalist id="us-board-fields">
          {[...new Set(all.flatMap((i) => Object.keys(i.fields ?? {})))].sort().map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <span className="pl-3 text-dim">Lanes</span>
        {(["none", "client", "parent"] as const).map((l) => (
          <button
            key={l}
            aria-pressed={lanes === l}
            onClick={() => {
              localStorage.setItem("us-lanes", l);
              setLanes(l);
            }}
            className={lanes === l ? "text-bone" : "hover:text-bone"}
          >
            {l === "none" ? "None" : l === "client" ? "Client" : "Parent"}
          </button>
        ))}
        {status && (
          <button aria-pressed={editCols} onClick={() => setEditCols(!editCols)} className={`ml-auto ${editCols ? "text-bone" : "hover:text-bone"}`}>
            {editCols ? "Done editing" : "Edit columns"}
          </button>
        )}
      </div>

      <div className="-mx-1 overflow-x-auto px-1">
        <div className="grid border-t border-line" style={grid}>
          {cols.map((col, ci) => {
            const cards = shown.filter((i) => inCol(i, col.key));
            const limit = status ? wip[col.key] : undefined;
            const overLimit = limit !== undefined && cards.length > limit;
            const points = sumPoints(cards);
            const custom = status && cfg.columns.some((c) => c.key === col.key);
            return (
              <div key={col.key || "none"} className={`flex min-w-0 flex-col gap-1.5 px-4 pt-4 pb-3 ${ci ? "border-l border-line" : ""}`}>
                {editCols && custom ? (
                  <>
                    <input
                      defaultValue={col.label}
                      aria-label={`Name of column ${col.label}`}
                      onBlur={(e) => setCfg(renameColumn(cfg, col.key, e.target.value))}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      className="focus-line selectable w-full border-b border-rule bg-transparent text-bone outline-none focus:border-signal"
                    />
                    <span className="flex gap-3 text-[12px] text-steel">
                      <button aria-label={`Move ${col.label} left`} onClick={() => setCfg(moveColumn(cfg, col.key, -1))} className="hover:text-bone">
                        ←
                      </button>
                      <button aria-label={`Move ${col.label} right`} onClick={() => setCfg(moveColumn(cfg, col.key, 1))} className="hover:text-bone">
                        →
                      </button>
                      <button onClick={() => setCfg(removeColumn(cfg, col.key))} className="ml-auto hover:text-bone" title="Hide this column (cards keep their status)">
                        Hide
                      </button>
                    </span>
                  </>
                ) : (
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`flex min-w-0 items-center gap-1.5 truncate ${col.value ? "text-steel" : "text-dim"}`}>
                      {cfg.groupBy === "tag" && col.value && <span aria-hidden="true" className="size-2 shrink-0" style={{ background: tagColor(col.key) }} />}
                      <span className="truncate">{col.label}</span>
                    </span>
                    {editing === col.key ? (
                      <input
                        autoFocus
                        defaultValue={limit ?? ""}
                        aria-label={`WIP limit for ${col.label}`}
                        onBlur={(e) => setLimit(col.key, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") setLimit(col.key, (e.target as HTMLInputElement).value);
                          if (e.key === "Escape") setEditing(null);
                        }}
                        className="focus-line w-10 border-b border-signal bg-transparent text-right font-mono text-[12px] text-bone outline-none"
                      />
                    ) : (
                      <button
                        onClick={() => status && setEditing(col.key)}
                        title={status ? (limit ? `WIP limit ${limit}` : "Set a WIP limit") : undefined}
                        className={`shrink-0 font-mono text-[12px] ${overLimit ? "text-amber" : "text-steel"} ${status ? "hover:text-bone" : "cursor-default"}`}
                      >
                        {cards.length}
                        {limit ? ` / ${limit}` : ""}
                      </button>
                    )}
                  </span>
                )}
                {points > 0 && <span className="font-mono text-[11px] text-dim">{+points.toFixed(1)} pt</span>}
              </div>
            );
          })}
          {editCols && (
            <div className="flex flex-col gap-1.5 border-l border-line px-4 pt-4 pb-3">
              <input
                placeholder="New column"
                aria-label="New status column"
                onKeyDown={(e) => {
                  const el = e.target as HTMLInputElement;
                  if (e.key === "Enter" && el.value.trim()) {
                    setCfg(addColumn(cfg, el.value));
                    el.value = "";
                  }
                }}
                className="focus-line selectable w-full border-b border-rule bg-transparent text-bone outline-none placeholder:text-dim focus:border-signal"
              />
              <span className="text-[12px] text-dim">⏎ adds a status</span>
            </div>
          )}
        </div>

        {laneNames.map((lane) => (
          <section key={lane || "all"} aria-label={lane || "Board"} className="flex flex-col">
            {lanes !== "none" && <div className="border-t border-line pt-4 pb-2 text-steel">{lane === NO_CLIENT ? "Internal" : lane}</div>}
            <div className="grid min-h-[96px] border-t border-line" style={grid}>
              {cols.map((col, ci) => {
                const key = `${lane}|${col.key}`;
                const cards = shown.filter((i) => inCol(i, col.key) && laneOf(i) === lane);
                return (
                  <div
                    key={col.key || "none"}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setOver(key);
                    }}
                    onDragLeave={() => setOver((o) => (o === key ? null : o))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOver(null);
                      void drop(col, e.dataTransfer.getData("text/plain"));
                    }}
                    className={`flex min-w-0 flex-col ${ci ? "border-l border-line" : ""} ${over === key ? "bg-carbon" : ""}`}
                  >
                    {cards.map((i, k) => (
                      <Card key={i.task.id} item={i} col={col.key} first={k === 0} selected={i.task.id === taskId} vault={vault} onSelect={() => selectTask(i.task.id)} />
                    ))}
                  </div>
                );
              })}
              {editCols && <div className="border-l border-line" />}
            </div>
          </section>
        ))}
        <div className="border-t border-line" />
      </div>
    </div>
  );
}

function Card({ item: i, col, first, selected, vault, onSelect }: { item: WorkItem; col: string; first: boolean; selected: boolean; vault: string; onSelect: () => void }) {
  const late = (i.days_until_due ?? 0) < 0 && !i.done;
  const check = i.checklist && i.checklist.total > 0 ? i.checklist : null;
  const pr = i.github_prs?.length ? i.github_prs[i.github_prs.length - 1] : null;
  return (
    <button
      draggable
      onDragStart={(e) => e.dataTransfer.setData("text/plain", `${i.task.id}\u0000${col}`)}
      onClick={onSelect}
      aria-label={cleanTitle(i.task.title)}
      className={`flex flex-col text-left ${first ? "" : "border-t border-line"} ${selected ? "bg-carbon shadow-[inset_2px_0_0_var(--color-bone)]" : "hover:bg-carbon/60"} ${i.done ? "text-steel" : ""}`}
    >
      {i.cover && <img src={assetUrl(vault, i.cover)} alt="" draggable={false} className="h-20 w-full border-b border-line object-cover" />}
      <span className="flex flex-col gap-1.5 px-4 py-3">
        {i.task.tags.length > 0 && (
          <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px] text-steel">
            {i.task.tags.slice(0, 4).map((t) => (
              <span key={t} className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden="true" className="size-2 shrink-0" style={{ background: tagColor(t) }} />
                <span className="truncate">{t}</span>
              </span>
            ))}
          </span>
        )}
        <span className="flex items-baseline gap-1.5 leading-snug">
          {i.milestone && (
            <span aria-label="Milestone" className="relative top-[-1px] inline-block size-2 shrink-0 rotate-45 bg-amber" />
          )}
          <span className={i.done ? "line-through decoration-edge" : ""}>{cleanTitle(i.task.title)}</span>
        </span>
        {check && (
          <span className="flex items-center gap-2 text-[12px] text-steel" title={`Checklist ${check.done} of ${check.total}`}>
            <span className="h-px flex-1 bg-rule">
              <span className={`block h-px ${check.done === check.total ? "bg-verified" : "bg-bone"}`} style={{ width: `${(check.done / check.total) * 100}%` }} />
            </span>
            <span className="font-mono">
              {check.done}/{check.total}
            </span>
          </span>
        )}
        {pr && (
          <span className="flex min-w-0 gap-1.5 text-[12px] text-steel" title={pr.title}>
            <span className="font-mono">PR #{pr.number}</span>
            <span className={pr.state === "merged" ? "text-verified" : pr.state === "closed" ? "text-dim" : ""}>{pr.state}</span>
          </span>
        )}
        <span className="flex items-baseline justify-between gap-2 font-mono text-[12px] text-steel">
          <span className={`truncate ${i.blocked_by.length || late ? "text-amber" : ""}`} title={i.repeat ? `Repeats ${i.repeat}` : undefined}>
            {i.blocked_by.length && !i.done ? "blocked" : shortDate(i.task.due_date) || "–"}
            {i.repeat ? " ↻" : ""}
          </span>
          <span className="flex shrink-0 items-baseline gap-2.5">
            {i.story_points !== null && i.story_points !== undefined && (
              <span title="Story points">
                <span className="text-bone">{+i.story_points.toFixed(1)}</span> pt
              </span>
            )}
            {i.assignee && <span title={i.assignee}>{initials(i.assignee)}</span>}
          </span>
        </span>
        {i.done && <span className="sr-only">{statusLabel("done")}</span>}
      </span>
    </button>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
}
