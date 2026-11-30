// A Board v4 card tile: a flat Graphite surface (white on paper in light)
// with a 1 px hairline and 2 px corners. Title first (15 px), then one
// meta row of telemetry: key, due as coloured text, checklist n/m, PR,
// points and assignee initials. Hover or focus reveals complete, open and
// more. Tags show as colour squares (with text when comfortable).
import { memo, useEffect, useRef } from "react";
import { assetUrl, type WorkItem } from "../lib/api";
import { cleanTitle, shortDate } from "../lib/format";
import { cardKey, dueTone, initials } from "./boardModel";
import { tagColor } from "./columns";
import type { Density } from "./boardPrefs";

const TONE: Record<string, string> = { alert: "text-alert", amber: "text-amber", verified: "text-verified", steel: "text-steel" };

export interface CardProps {
  item: WorkItem;
  blockers?: string[];
  onInsert?: () => void;
  onQuick?: (kind: "due" | "assignee", anchor: DOMRect) => void;
  density: Density;
  vault: string;
  focused: boolean;
  /** Scroll the card into view when it gets the focus (keyboard moves). */
  reveal?: boolean;
  selected: boolean;
  dimmed: boolean;
  editing: boolean;
  dragHandle: { onPointerDown: (e: React.PointerEvent<HTMLElement>) => void };
  onFocus: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onComplete: () => void;
  onMore: (rect: DOMRect) => void;
  onRename: (title: string | null) => void;
}

function Icon({ d }: { d: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="square">
      <path d={d} />
    </svg>
  );
}

export const BoardCard = memo(function BoardCard(p: CardProps) {
  const i = p.item;
  const compact = p.density === "compact";
  const tone = dueTone(i);
  const check = i.checklist && i.checklist.total > 0 ? i.checklist : null;
  const pr = i.github_prs?.length ? i.github_prs[i.github_prs.length - 1] : null;
  const key = cardKey(i);
  const title = cleanTitle(i.task.title);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (p.focused && !p.editing && ref.current && document.activeElement?.closest("input, textarea") == null) ref.current.focus({ preventScroll: true });
    if (p.focused && p.reveal) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [p.focused, p.editing, p.reveal]);

  return (
    <div
      ref={ref}
      data-card={i.task.id}
      role="option"
      aria-selected={p.selected}
      aria-label={title}
      tabIndex={p.focused ? 0 : -1}
      style={{ outline: "none" }}
      {...p.dragHandle}
      onClick={p.onFocus}
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("[data-nodrag], textarea")) p.onOpen(); }}
      className={`group relative flex scroll-mt-16 cursor-grab touch-none flex-col rounded-[2px] border bg-graphite text-left outline-none focus-visible:outline-none transition-[opacity,border-color] duration-150 select-none active:cursor-grabbing ${
        p.focused ? "border-signal" : p.selected ? "border-edge" : "border-line hover:border-rule"
      } ${p.dimmed ? "opacity-35" : ""} ${i.done ? "text-steel" : ""}`}
    >
      {p.selected && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[2px] bg-signal" />}
      {p.onInsert && <button data-nodrag aria-label={`Insert before ${title}`} title="Insert card here"
        className="absolute -top-[7px] right-8 left-3 z-10 flex h-3 items-center justify-center text-signal opacity-0 hover:opacity-100 focus-visible:opacity-100"
        onClick={(e) => { e.stopPropagation(); p.onInsert?.(); }}><span className="h-px flex-1 bg-signal"/><span className="bg-graphite px-1">+</span><span className="h-px flex-1 bg-signal"/></button>}
      {i.cover && !compact && <img src={assetUrl(p.vault, i.cover)} alt="" draggable={false} className="h-20 w-full rounded-t-[1px] border-b border-line object-cover"/>}
      <div className={`flex flex-col ${compact ? "gap-1 px-2.5 py-2" : "gap-1.5 px-3 py-3"}`}>
        {p.editing ? (
          <textarea
            autoFocus
            defaultValue={title}
            aria-label="Card title"
            rows={2}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                p.onRename(e.currentTarget.value);
              } else if (e.key === "Escape") {
                e.preventDefault();
                p.onRename(null);
              }
            }}
            onBlur={(e) => p.onRename(e.currentTarget.value)}
            className="focus-line selectable w-full resize-none border-b border-signal bg-transparent text-[15px] leading-5 text-bone outline-none"
          />
        ) : (
          <span className={`flex items-baseline gap-1.5 pr-12 ${compact ? "text-[14px] leading-[18px]" : "text-[15px] leading-5"}`}>
            {compact && i.cover && <img src={assetUrl(p.vault, i.cover)} alt="" draggable={false} className="size-6 shrink-0 self-center object-cover"/>}
            {compact && i.task.tags.length > 0 && (
              <span aria-hidden="true" className="flex shrink-0 gap-0.5 self-center">
                {i.task.tags.slice(0, 3).map((t) => (
                  <span key={t} className="size-1.5" style={{ background: tagColor(t) }} />
                ))}
              </span>
            )}
            {i.milestone && <span aria-label="Milestone" className="relative top-[-1px] inline-block size-2 shrink-0 rotate-45 bg-amber" />}
            <span className={`min-w-0 break-words ${i.done ? "line-through decoration-edge" : "text-bone"}`}>{title}</span>
          </span>
        )}
        {!i.done && i.blocked_by.length > 0 && <span className="line-clamp-2 text-[13px] leading-4 text-amber" title={p.blockers?.join(", ")}>
          Blocked by {p.blockers?.[0] || i.blocked_by[0]}{i.blocked_by.length > 1 ? ` +${i.blocked_by.length - 1}` : ""}
        </span>}
        {i.task.tags.length > 0 && !compact && <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-4 text-steel">
          {i.task.tags.slice(0, 3).map((t) => <span key={t} className="inline-flex max-w-full items-center gap-1.5"><span className="size-1.5 shrink-0" style={{ background: tagColor(t) }}/><span className="truncate">{t}</span></span>)}
          {i.task.tags.length > 3 && <span title={i.task.tags.slice(3).join(", ")}>+{i.task.tags.length - 3}</span>}
        </span>}
        {i.checkbox && <span className="truncate text-[12px] text-steel" title={`${i.checkbox.note_path} · line ${i.checkbox.line}`}>Tick here · {i.checkbox.note_title} · line {i.checkbox.line}</span>}
        {((key && !i.checkbox) || tone || check || pr || i.story_points != null || i.assignee) && <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[12px] text-steel">
          {key && !i.checkbox && <span className="text-dim">{key}</span>}
          {tone && <button data-nodrag disabled={!!i.checkbox} aria-label={`Due date ${shortDate(i.task.due_date)}`} className={`${TONE[tone]} hover:underline`}
            onClick={(e) => { e.stopPropagation(); p.onQuick?.("due", e.currentTarget.getBoundingClientRect()); }}>
            {tone === "alert" ? "Late · " : ""}{shortDate(i.task.due_date)}{i.repeat ? " ↻" : ""}
          </button>}
          {check && <button data-nodrag aria-label={`Checklist ${check.done} of ${check.total}`} className={`flex items-center gap-1 hover:text-bone ${check.done === check.total ? "text-verified" : ""}`}
            onClick={(e) => { e.stopPropagation(); p.onOpen(); }}>
            <span className="h-[3px] w-5 bg-rule"><span className="block h-full bg-current" style={{ width: `${100 * check.done / check.total}%` }}/></span>{check.done}/{check.total}
          </button>}
          {pr && (
            <span className={`shrink-0 ${pr.state === "merged" ? "text-verified" : pr.state === "closed" ? "text-dim" : ""}`} title={`${pr.title} (${pr.state})`}>
              PR {pr.state}
            </span>
          )}
          {i.story_points !== null && i.story_points !== undefined && (
            <span className="shrink-0" title="Story points">
              <span className="text-soft">{+i.story_points.toFixed(1)}</span>
              <span className="text-dim"> pt</span>
            </span>
          )}
          {i.assignee && (
            <button data-nodrag disabled={!!i.checkbox} aria-label={`Assignee ${i.assignee}`} title={i.assignee}
              onClick={(e) => { e.stopPropagation(); p.onQuick?.("assignee", e.currentTarget.getBoundingClientRect()); }}
              className="ml-auto truncate text-soft hover:underline">{initials(i.assignee)}</button>
          )}
        </span>}
      </div>
      {!p.editing && (
        <span
          data-nodrag
          className="absolute top-1.5 right-1 flex flex-col items-end"
        >
          <button
            aria-label={i.checkbox ? "Checkbox actions" : "Edit card"}
            title="Card actions"
            onClick={(e) => {
              e.stopPropagation();
              p.onMore((e.currentTarget as HTMLElement).getBoundingClientRect());
            }}
            className="grid size-6 place-items-center rounded-[2px] bg-graphite text-steel hover:text-bone"
          >
            <Icon d="M3.5 8h.5M8 8h.5M12 8h.5" />
          </button>
          <button data-nodrag aria-label={i.done ? "Reopen" : "Complete"} title={i.done ? "Reopen (Space)" : "Complete (Space)"}
            onClick={(e) => { e.stopPropagation(); p.onComplete(); }}
            className="absolute top-0 right-6 grid size-6 place-items-center rounded-[2px] border border-line bg-graphite text-steel opacity-0 hover:text-bone group-hover:opacity-100 group-focus-within:opacity-100">
            <Icon d="M3.5 8.5l3 3 6-7"/>
          </button>
        </span>
      )}
    </div>
  );
});
