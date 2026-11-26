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
      onDoubleClick={p.onOpen}
      className={`group relative flex cursor-grab touch-none flex-col rounded-[2px] border bg-graphite text-left outline-none focus-visible:outline-none transition-[opacity,border-color] duration-150 select-none active:cursor-grabbing ${
        p.focused ? "border-signal" : p.selected ? "border-edge" : "border-line hover:border-rule"
      } ${p.dimmed ? "opacity-35" : ""} ${i.done ? "text-steel" : ""}`}
    >
      {p.selected && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[2px] bg-signal" />}
      {i.cover && !compact && (
        <img src={assetUrl(p.vault, i.cover)} alt="" draggable={false} className="h-24 w-full rounded-t-[1px] border-b border-line object-cover" />
      )}
      <div className={`flex flex-col ${compact ? "gap-1 px-2.5 py-2" : "gap-2 px-3 pt-2.5 pb-3"}`}>
        {i.task.tags.length > 0 && !compact && (
          <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 pr-16 text-[12px] text-steel">
            {i.task.tags.slice(0, 4).map((t) => (
              <span key={t} className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden="true" className="size-2 shrink-0" style={{ background: tagColor(t) }} />
                <span className="truncate">{t}</span>
              </span>
            ))}
          </span>
        )}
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
          <span className={`flex items-baseline gap-1.5 pr-1 ${compact ? "text-[14px] leading-[18px]" : "text-[15px] leading-5"}`}>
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
        <span className="flex min-w-0 items-baseline gap-2.5 font-mono text-[12px] text-steel">
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          {key && <span className="shrink-0 text-dim">{key}</span>}
          {i.blocked_by.length > 0 && !i.done ? (
            <span className="shrink-0 text-amber">blocked</span>
          ) : (
            tone && (
              <span className={`shrink-0 ${TONE[tone]}`} title={tone === "alert" ? "Overdue" : tone === "amber" ? "Due soon" : tone === "verified" ? "Done" : "Due"}>
                {shortDate(i.task.due_date)}
                {i.repeat ? " ↻" : ""}
              </span>
            )
          )}
          {check && (
            <span className={`shrink-0 ${check.done === check.total ? "text-verified" : ""}`} title={`Checklist ${check.done} of ${check.total}`}>
              <svg aria-hidden="true" viewBox="0 0 12 12" className="mr-1 inline size-2.5 align-[-1px]" fill="none" stroke="currentColor" strokeWidth="1.2">
                <rect x="1" y="1" width="10" height="10" />
                {check.done === check.total && <path d="M3.5 6l1.8 1.8L8.8 4" />}
              </svg>
              {check.done}/{check.total}
            </span>
          )}
          {pr && (
            <span className={`shrink-0 ${pr.state === "merged" ? "text-verified" : pr.state === "closed" ? "text-dim" : ""}`} title={`${pr.title} (${pr.state})`}>
              PR {pr.state}
            </span>
          )}
          </span>
          {i.story_points !== null && i.story_points !== undefined && (
            <span className="shrink-0" title="Story points">
              <span className="text-soft">{+i.story_points.toFixed(1)}</span>
              <span className="text-dim"> pt</span>
            </span>
          )}
          {i.assignee && (
            <span className="shrink-0 text-soft" title={i.assignee}>
              {initials(i.assignee)}
            </span>
          )}
        </span>
      </div>
      {!p.editing && (
        <span
          data-nodrag
          className={`absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-[2px] border border-line bg-graphite p-0.5 text-steel opacity-0 transition-opacity duration-100 group-hover:opacity-100 ${p.focused ? "opacity-100" : ""}`}
        >
          <button
            aria-label={i.done ? "Reopen" : "Complete"}
            title={i.done ? "Reopen (Space)" : "Complete (Space)"}
            onClick={(e) => {
              e.stopPropagation();
              p.onComplete();
            }}
            className={`grid size-6 place-items-center hover:text-bone ${i.done ? "text-verified" : ""}`}
          >
            <Icon d="M3.5 8.5l3 3 6-7" />
          </button>
          <button
            aria-label="Open"
            title="Open (⏎)"
            onClick={(e) => {
              e.stopPropagation();
              p.onOpen();
            }}
            className="grid size-6 place-items-center hover:text-bone"
          >
            <Icon d="M6 3.5h6.5V10M12.5 3.5L4 12" />
          </button>
          <button
            aria-label="More"
            title="More (s a p l d)"
            onClick={(e) => {
              e.stopPropagation();
              p.onMore((e.currentTarget as HTMLElement).getBoundingClientRect());
            }}
            className="grid size-6 place-items-center hover:text-bone"
          >
            <Icon d="M3.5 8h.5M8 8h.5M12 8h.5" />
          </button>
        </span>
      )}
    </div>
  );
});
