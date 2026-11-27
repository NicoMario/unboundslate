// Panels of the facilitation layer: the outline (order, notes, hidden
// steps), the dialog that starts a vote, and the results of a vote.
import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, GripVertical } from "lucide-react";
import { PrimaryButton } from "../../components/ui";
import type { OutlineStep, VoteResult, VotingSession, SessionOptions } from "./model";
import { KEYS } from "./chrome";
import { kbd } from "../../lib/platform"; // --- windows --- Cmd/Ctrl labels

const pad = (n: number) => String(n).padStart(2, "0");

export function OutlinePanel({
  steps,
  current,
  presenting,
  onPick,
  onMove,
  onNotes,
  onHidden,
  onPresent,
  onClose,
}: {
  steps: OutlineStep[];
  current: number;
  presenting: boolean;
  onPick: (i: number) => void;
  onMove: (from: number, to: number) => void;
  onNotes: (frame: string, notes: string) => void;
  onHidden: (frame: string, hidden: boolean) => void;
  onPresent: () => void;
  onClose: () => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  return (
    <div data-overlay="" role="dialog" aria-label="Outline" className="fac-in absolute top-3 left-3 z-30 flex max-h-[calc(100%-96px)] w-[340px] flex-col border border-rule bg-carbon" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="flex items-baseline justify-between border-b border-line px-4 py-3">
        <span className="text-[17px] font-light text-bone">Outline</span>
        <span className="flex items-baseline gap-4 text-[13px] text-steel">
          <span className="font-mono text-[12px]">{steps.length} steps</span>
          <button onClick={onClose} className="hover:text-bone">
            Close
          </button>
        </span>
      </div>
      {!steps.length && <p className="px-4 py-6 text-steel">Add frames to the board: each frame is one step.</p>}
      <ol className="min-h-0 flex-1 overflow-y-auto" aria-label="Steps">
        {steps.map((s, i) => {
          const on = i === current;
          return (
            <li
              key={s.frame}
              draggable
              onDragStart={(e) => {
                setDrag(i);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", s.frame);
              }}
              onDragOver={(e) => {
                if (drag === null) return;
                e.preventDefault();
                setOver(i);
              }}
              onDragEnd={() => {
                setDrag(null);
                setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag !== null && drag !== i) onMove(drag, i);
                setDrag(null);
                setOver(null);
              }}
              className={`border-b border-line ${over === i && drag !== null && drag !== i ? (drag < i ? "shadow-[inset_0_-2px_0_var(--color-signal)]" : "shadow-[inset_0_2px_0_var(--color-signal)]") : ""} ${drag === i ? "opacity-40" : ""}`}
            >
              <div className={`group flex items-center gap-2 pr-3 ${on ? "bg-graphite" : ""}`}>
                <span aria-hidden="true" className="flex h-10 w-6 cursor-grab items-center justify-center text-dim group-hover:text-steel">
                  <GripVertical size={14} strokeWidth={1.5} />
                </span>
                <button
                  onClick={() => onPick(i)}
                  onKeyDown={(e) => {
                    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                      e.preventDefault();
                      e.stopPropagation();
                      onMove(i, e.key === "ArrowUp" ? i - 1 : i + 1);
                    }
                  }}
                  title={kbd("Go to this step · ⌥↑ ⌥↓ move it")}
                  className="flex h-10 min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span className={`font-mono text-[12px] ${on ? "text-bone" : "text-dim"}`}>{pad(i + 1)}</span>
                  <span className={`truncate ${s.hidden ? "text-steel" : on ? "text-bone" : "text-soft"}`}>{s.label}</span>
                  {s.notes?.trim() && !on && <span className="shrink-0 text-[12px] text-dim">notes</span>}
                </button>
                <button onClick={() => onHidden(s.frame, !s.hidden)} aria-pressed={!!s.hidden} aria-label={s.hidden ? `Reveal step ${i + 1}` : `Hide step ${i + 1} until revealed`} title={s.hidden ? "Hidden until revealed · click to reveal" : "Hide until revealed"} className={s.hidden ? "text-amber hover:text-bone" : "text-dim hover:text-bone"}>
                  {s.hidden ? <EyeOff size={15} strokeWidth={1.5} /> : <Eye size={15} strokeWidth={1.5} />}
                </button>
              </div>
              {on && <Notes key={s.frame} value={s.notes ?? ""} onDone={(v) => v !== (s.notes ?? "") && onNotes(s.frame, v)} />}
            </li>
          );
        })}
      </ol>
      {!presenting && steps.length > 0 && (
        <div className="flex items-center justify-between gap-4 border-t border-line px-4 py-3">
          <span className="text-[12px] text-steel">Drag to reorder · the eye hides a step</span>
          <PrimaryButton onClick={onPresent} className="h-9 px-4 text-[13px]">
            Present from {pad(current + 1)} <span className="ml-1 font-mono text-[11px] opacity-60">{KEYS.present}</span>
          </PrimaryButton>
        </div>
      )}
    </div>
  );
}

function Notes({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(200, Math.max(56, el.scrollHeight))}px`;
  }, [v]);
  return (
    <label className="flex flex-col gap-1 px-4 pt-1 pb-3 pl-8">
      <span className="text-[12px] text-steel">Facilitator notes · only on your screen</span>
      <textarea
        ref={ref}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onDone(v)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
        }}
        aria-label="Facilitator notes"
        className="selectable focus-line w-full resize-none border border-rule bg-void px-2.5 py-2 text-[13px] leading-snug text-bone outline-none focus:border-signal"
      />
    </label>
  );
}

export function VoteDialog({ selectedFrames, onStart, onCancel }: { selectedFrames: { id: string; label: string }[]; onStart: (o: SessionOptions) => void; onCancel: () => void }) {
  const [topic, setTopic] = useState("What matters most?");
  const [per, setPer] = useState(3);
  const [scope, setScope] = useState<"board" | "frames">(selectedFrames.length ? "frames" : "board");
  const [anonymous, setAnonymous] = useState(true);
  const [only, setOnly] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const start = () => onStart({ topic, votesPerPerson: per, scope: scope === "frames" ? selectedFrames.map((f) => f.id) : [], anonymous, onlyStickies: only });
  const choice = <T,>(value: T, set: (v: T) => void, options: [T, string, boolean?][], label: string) => (
    <div role="radiogroup" aria-label={label} className="flex gap-5">
      {options.map(([v, text, disabled]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} disabled={disabled} onClick={() => set(v)} className={`border-b pb-0.5 disabled:opacity-40 ${value === v ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}>
          {text}
        </button>
      ))}
    </div>
  );
  const line = "grid grid-cols-[132px_1fr] items-baseline gap-4 border-t border-line px-6 py-3";
  return (
    <div
      data-overlay=""
      className="absolute inset-0 z-40 flex items-center justify-center bg-void/60"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-label="Start a vote"
        className="fac-in w-[520px] max-w-[calc(100%-32px)] border border-rule bg-carbon text-[14px]"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter") start();
        }}
      >
        <div className="px-6 pt-5 pb-4">
          <span className="text-[22px] font-light text-bone">Start a vote</span>
        </div>
        <label className={line}>
          <span className="text-steel">Topic</span>
          <input ref={input} value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic" className="border-b border-edge bg-transparent pb-1 text-bone outline-none focus:border-signal" />
        </label>
        <div className={line}>
          <span className="text-steel">Votes per person</span>
          <span className="flex items-baseline gap-4 font-mono">
            <button onClick={() => setPer(Math.max(1, per - 1))} aria-label="Fewer votes" className="text-steel hover:text-bone">
              −
            </button>
            <span className="w-6 text-center text-[16px] text-bone tabular-nums" aria-live="polite">
              {per}
            </span>
            <button onClick={() => setPer(Math.min(99, per + 1))} aria-label="More votes" className="text-steel hover:text-bone">
              +
            </button>
          </span>
        </div>
        <div className={line}>
          <span className="text-steel">Where</span>
          {choice(scope, setScope, [["board", "Whole board"], ["frames", selectedFrames.length ? `Selected frame${selectedFrames.length === 1 ? "" : "s"} (${selectedFrames.length})` : "Selected frames", !selectedFrames.length]], "Where to vote")}
        </div>
        <div className={line}>
          <span className="text-steel">What</span>
          {choice(only, setOnly, [[true, "Stickies only"], [false, "Any item"]], "What can be voted on")}
        </div>
        <div className={line}>
          <span className="text-steel">Votes are</span>
          {choice(anonymous, setAnonymous, [[true, "Anonymous"], [false, "Named"]], "Anonymous or named")}
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-line px-6 py-4">
          <span className="text-[12px] text-steel">{kbd("Click an item to vote · ⌥-click takes it back")}</span>
          <span className="flex items-center gap-5">
            <button onClick={onCancel} className="text-steel hover:text-bone">
              Cancel
            </button>
            <PrimaryButton onClick={start} className="h-10 px-5 text-[14px]">
              Start vote
            </PrimaryButton>
          </span>
        </div>
      </div>
    </div>
  );
}

export function ResultsPanel({
  session,
  results,
  others,
  onPick,
  onSelectTop,
  onAddToBoard,
  onCopy,
  onSwitch,
  onEnd,
  onDelete,
  onClose,
}: {
  session: VotingSession;
  results: VoteResult[];
  others: VotingSession[];
  onPick: (node: string) => void;
  onSelectTop: (n: number) => void;
  onAddToBoard: () => void;
  onCopy: () => void;
  onSwitch: (id: string) => void;
  onEnd: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [top, setTop] = useState(3);
  const live = !session.endedAt;
  const total = results.reduce((a, r) => a + r.votes, 0);
  const max = results[0]?.votes ?? 0;
  const voters = new Set(Object.values(session.votes).flatMap((b) => Object.keys(b))).size || Math.max(0, ...results.map((r) => r.voters));
  // While a vote runs, anonymous counts stay closed so people are not swayed.
  const closed = live && session.anonymous;
  return (
    <div data-overlay="" role="dialog" aria-label={`Results: ${session.topic}`} className="fac-in absolute top-14 right-3 z-30 flex max-h-[calc(100%-96px)] w-[400px] max-w-[calc(100%-24px)] flex-col border border-rule bg-carbon text-[14px]" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="flex items-baseline justify-between gap-4 px-5 pt-4">
        <span className="truncate text-[20px] font-light text-bone">{session.topic}</span>
        <button onClick={onClose} className="shrink-0 text-[13px] text-steel hover:text-bone">
          Close
        </button>
      </div>
      <div className="px-5 pt-1 pb-3 text-[12px] text-steel">
        {live ? "Live" : `Ended ${session.endedAt?.slice(11, 16)}`} · {session.votesPerPerson} per person · {session.scope.length ? `${session.scope.length} frame${session.scope.length === 1 ? "" : "s"}` : "whole board"}
        {session.anonymous ? " · anonymous" : " · named"}
      </div>
      <div className="grid grid-cols-3 border-y border-line">
        {[
          [total, "votes"],
          [voters, "voters"],
          [results.length, "items"],
        ].map(([v, l], i) => (
          <div key={l} className={`flex flex-col px-5 py-3 ${i ? "border-l border-line" : ""}`}>
            <span className="font-mono text-[22px] font-light text-bone tabular-nums">{v}</span>
            <span className="text-[12px] text-steel">{l}</span>
          </div>
        ))}
      </div>
      {closed ? (
        <p className="px-5 py-6 text-steel">Counts open when the vote ends, so nobody follows the crowd.</p>
      ) : (
        <ol className="min-h-0 flex-1 overflow-y-auto" aria-label="Ranking">
          {!results.length && <li className="px-5 py-6 text-steel">No votes yet.</li>}
          {results.map((r, i) => (
            <li key={r.node} className="border-b border-line">
              <button disabled={!r.exists} onClick={() => onPick(r.node)} className="grid w-full grid-cols-[28px_1fr_auto] items-baseline gap-3 px-5 py-2.5 text-left hover:bg-graphite disabled:hover:bg-transparent">
                <span className={`font-mono text-[12px] ${i < top ? "text-bone" : "text-dim"}`}>{i + 1}</span>
                <span className="flex min-w-0 flex-col gap-1.5">
                  <span className={`truncate ${r.exists ? "text-soft" : "text-steel"}`}>{r.label}</span>
                  <span aria-hidden="true" className="h-0.5 bg-rule">
                    <span className={`block h-0.5 ${i < top ? "bg-bone" : "bg-steel"}`} style={{ width: `${max ? (r.votes / max) * 100 : 0}%` }} />
                  </span>
                </span>
                <span className="flex flex-col items-end">
                  <span className="font-mono text-[15px] text-bone tabular-nums">{r.votes}</span>
                  <span className="text-[11px] text-dim">{r.by.length ? r.by.join(", ") : `${r.voters} voter${r.voters === 1 ? "" : "s"}`}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-col gap-3 border-t border-line px-5 py-4">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-baseline gap-3 font-mono text-[13px] text-steel">
            <span className="font-sans">Top</span>
            <button onClick={() => setTop(Math.max(1, top - 1))} aria-label="Fewer" className="hover:text-bone">
              −
            </button>
            <span className="w-5 text-center text-bone tabular-nums">{top}</span>
            <button onClick={() => setTop(Math.min(Math.max(1, results.length), top + 1))} aria-label="More" className="hover:text-bone">
              +
            </button>
          </span>
          {live ? (
            <PrimaryButton onClick={onEnd} className="h-9 px-4 text-[13px]">
              End vote
            </PrimaryButton>
          ) : (
            <PrimaryButton onClick={() => onSelectTop(top)} disabled={!results.some((r) => r.exists)} className="h-9 px-4 text-[13px]">
              Select top {top}
            </PrimaryButton>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2 text-[13px] text-steel">
          <button onClick={onAddToBoard} disabled={closed} className="hover:text-bone disabled:opacity-40">
            Add results to board
          </button>
          <button onClick={onCopy} disabled={closed} className="hover:text-bone disabled:opacity-40">
            Copy Markdown
          </button>
          {!live && (
            <button onClick={onDelete} className="hover:text-bone">
              Delete vote
            </button>
          )}
        </div>
        {others.length > 0 && (
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[12px] text-steel">
            <span>Earlier</span>
            {others.map((o) => (
              <button key={o.id} onClick={() => onSwitch(o.id)} className="max-w-[160px] truncate hover:text-bone">
                {o.topic}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
