// Stage chrome of the facilitation layer: the Facilitate menu (ordered like
// a 60-minute workshop), the session strip at the top centre (timer and the
// live vote), and the presenting bar at the bottom.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pause, Play, X } from "lucide-react";
import { REACTIONS } from "../mural";
import { clock, remainingMs, timerActive, useTimer } from "./timer";
import { kbd } from "../../lib/platform"; // --- windows --- Cmd/Ctrl labels

export const KEYS = {
  outline: kbd("⌥O"),
  presenter: kbd("⌥P"),
  present: kbd("⌘⏎"),
  timer: kbd("⌥T"),
  private: kbd("⌥H"),
  reveal: kbd("⌥R"),
  vote: kbd("⌥V"),
  nextVoter: kbd("⌥N"),
  celebrate: kbd("⌥C"),
  laser: "hold Q",
} as const;

const Key = ({ children }: { children: ReactNode }) => <span className="w-12 shrink-0 text-right font-mono text-[11px] text-dim">{children}</span>;

function Row({ label, hint, keys, onClick, active, disabled, children }: { label: string; hint?: ReactNode; keys?: string; onClick?: () => void; active?: boolean; disabled?: boolean; children?: ReactNode }) {
  const body = (
    <>
      <span className={active ? "text-bone" : "text-soft"}>{label}</span>
      <span className="flex min-w-0 flex-1 items-baseline justify-end gap-3 text-[12px] text-steel">{children ?? hint}</span>
      {keys && <Key>{keys}</Key>}
    </>
  );
  if (!onClick) return <div className="flex items-baseline gap-3 px-4 py-2">{body}</div>;
  return (
    <button role={active === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={active} disabled={disabled} onClick={onClick} className="flex w-full items-baseline gap-3 px-4 py-2 text-left hover:bg-graphite disabled:opacity-40">
      {body}
    </button>
  );
}

function Section({ title, when, children, first }: { title: string; when?: string; children: ReactNode; first?: boolean }) {
  return (
    <div className={first ? "" : "border-t border-line"}>
      <div className="flex items-baseline justify-between px-4 pt-2.5 pb-0.5 text-[12px] text-steel">
        <span>{title}</span>
        {when && <span className="font-mono text-[11px] text-dim">{when}</span>}
      </div>
      {children}
    </div>
  );
}

export interface MenuProps {
  steps: number;
  cursorLabel: string;
  presenterOn: boolean;
  privateMode: boolean;
  hidden: number;
  hiddenSteps: number;
  voteLive: string | null;
  lastResults: { id: string; topic: string } | null;
  laser: boolean;
  onOutline: () => void;
  onPresenter: () => void;
  onPresent: () => void;
  onTimer: (minutes: number) => void;
  onPrivate: () => void;
  onReveal: (withAuthors: boolean) => void;
  onVote: () => void;
  onResults: (id: string) => void;
  onCelebrate: () => void;
  onLaser: () => void;
  onReact: (key: string) => void;
}

export function FacilitateMenu(p: MenuProps) {
  const [custom, setCustom] = useState("");
  const chimeOn = useTimer((s) => s.chime);
  const music = useTimer((s) => s.music);
  const t = useTimer.getState();
  return (
    <div role="menu" aria-label="Facilitate" data-overlay="" className="fac-in absolute top-14 right-3 z-30 max-h-[calc(100%-72px)] w-[420px] max-w-[calc(100%-24px)] overflow-y-auto border border-rule bg-carbon pb-1.5 text-[14px]" onPointerDown={(e) => e.stopPropagation()}>
      <Section title="Before the session" first>
        <Row label="Outline" hint={p.steps ? `${p.steps} step${p.steps === 1 ? "" : "s"} · order, notes${p.hiddenSteps ? ` · ${p.hiddenSteps} hidden` : ""}` : "needs frames"} keys={KEYS.outline} onClick={p.onOutline} />
        <Row label="Presenter view" hint={p.presenterOn ? "open" : "notes and timer in a second window"} keys={KEYS.presenter} onClick={p.onPresenter} />
      </Section>
      <Section title="Open and frame" when="0–10 min">
        <Row label="Present" hint={p.steps ? `full screen from ${p.cursorLabel}` : "needs frames"} keys={KEYS.present} onClick={p.onPresent} disabled={!p.steps} />
        <Row label="Timer" keys={KEYS.timer}>
          <span className="flex items-baseline gap-3 font-mono">
            {[3, 5, 10, 15].map((m) => (
              <button key={m} role="menuitem" aria-label={`Start a ${m}-minute timer`} onClick={() => p.onTimer(m)} className="text-soft hover:text-bone">
                {m}
              </button>
            ))}
            <input
              value={custom}
              inputMode="numeric"
              aria-label="Custom minutes, Enter starts"
              onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, "").slice(0, 4))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter" && Number(custom) > 0) p.onTimer(Number(custom));
              }}
              className="w-9 border-b border-edge bg-transparent text-center text-bone outline-none focus:border-signal"
            />
            <span className="font-sans text-steel">min</span>
          </span>
        </Row>
      </Section>
      <Section title="Diverge" when="10–30 min">
        <Row label="Private mode" active={p.privateMode} hint={p.privateMode ? "on · new stickies stay hidden" : "new stickies hidden until revealed"} keys={KEYS.private} onClick={p.onPrivate} />
        <Row label={p.hidden ? `Reveal ${p.hidden}` : "Reveal"} keys={KEYS.reveal}>
          <button role="menuitem" disabled={!p.hidden} onClick={() => p.onReveal(true)} className="text-soft hover:text-bone disabled:opacity-40">
            with authors
          </button>
          <button role="menuitem" disabled={!p.hidden} onClick={() => p.onReveal(false)} className="text-soft hover:text-bone disabled:opacity-40">
            without
          </button>
        </Row>
      </Section>
      <Section title="Converge" when="30–50 min">
        <Row label={p.voteLive ? "End vote" : "Vote…"} hint={p.voteLive ? `“${p.voteLive}” is running` : "topic, votes per person, scope"} keys={KEYS.vote} onClick={p.onVote} />
        {p.lastResults && <Row label="Results" hint={`“${p.lastResults.topic}”`} onClick={() => p.onResults(p.lastResults!.id)} />}
      </Section>
      <Section title="Close" when="50–60 min">
        <Row label="Celebrate" hint="paper confetti" keys={KEYS.celebrate} onClick={p.onCelebrate} />
      </Section>
      <Section title="Any time">
        <Row label="Laser" active={p.laser} hint={p.laser ? "on · Esc ends" : "point at the board"} keys={KEYS.laser} onClick={p.onLaser} />
        <Row label="Reactions" keys="1–4">
          {REACTIONS.map((r) => (
            <button key={r.key} role="menuitem" title={r.label} aria-label={`Float ${r.label}`} onClick={() => p.onReact(r.key)} className="font-mono text-soft hover:text-bone">
              {r.glyph}
            </button>
          ))}
        </Row>
        <Row label="Sound">
          <button role="menuitemcheckbox" aria-checked={chimeOn} onClick={() => t.setChime(!chimeOn)} className={chimeOn ? "text-bone" : "text-steel hover:text-bone"}>
            end chime {chimeOn ? "on" : "off"}
          </button>
          <button role="menuitemcheckbox" aria-checked={music} onClick={() => t.setMusic(!music)} className={music ? "text-bone" : "text-steel hover:text-bone"}>
            focus sound {music ? "on" : "off"}
          </button>
        </Row>
      </Section>
    </div>
  );
}

/** Timer and live vote, quiet at the top left of the stage (beside the outline when it is open). */
export function SessionStrip({ left, top = 12, vote, onNextVoter, onEndVote, onOpenVote }: { left: number; top?: number; vote: { topic: string; left: number; per: number; cast: number; voters: number; voter: number; anonymous: boolean } | null; onNextVoter: () => void; onEndVote: () => void; onOpenVote: () => void }) {
  const s = useTimer();
  const active = timerActive(s);
  const done = s.doneAt !== null && s.now - s.doneAt < 8000;
  useEffect(() => {
    if (s.doneAt === null) return;
    const t = window.setTimeout(() => useTimer.setState({ now: Date.now() }), 8100);
    return () => window.clearTimeout(t);
  }, [s.doneAt]);
  if (!active && !done && !vote) return null;
  const rem = remainingMs(s, s.now);
  const warn = active && rem <= 30_000;
  const frac = active && s.total ? rem / s.total : 0;
  return (
    <div data-overlay="" className="fac-in absolute z-20 flex h-10 items-stretch border border-rule whitespace-nowrap text-steel" style={{ background: "var(--stage-chrome)", left, top }} onPointerDown={(e) => e.stopPropagation()}>
      {(active || done) && (
        <div className="relative flex items-center gap-3 px-3" role="timer" aria-label={done ? "Time is up" : `Timer ${clock(rem)}${s.paused !== null ? ", paused" : ""}`}>
          {active ? (
            <>
              <button onClick={() => (s.paused !== null ? s.resume() : s.pause())} aria-label={s.paused !== null ? "Resume the timer" : "Pause the timer"} title={`${s.paused !== null ? "Resume" : "Pause"} (${kbd("⌥T")})`} className="hover:text-bone">
                {s.paused !== null ? <Play size={14} strokeWidth={1.5} /> : <Pause size={14} strokeWidth={1.5} />}
              </button>
              <span className={`w-[52px] text-center font-mono text-[15px] tabular-nums ${warn ? "text-amber" : s.paused !== null ? "text-steel" : "text-bone"}`}>{clock(rem)}</span>
              <button onClick={() => s.add(1)} title={kbd("Add a minute (⌥1)")} className="font-mono text-[12px] hover:text-bone">
                +1
              </button>
              <button onClick={() => s.add(5)} title={kbd("Add five minutes (⌥5)")} className="font-mono text-[12px] hover:text-bone">
                +5
              </button>
              <button onClick={s.stop} aria-label="Stop the timer" title={kbd("Stop (⇧⌥T)")} className="hover:text-bone">
                <X size={14} strokeWidth={1.5} />
              </button>
              <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-rule">
                <span className={`block h-px ${warn ? "bg-amber" : "bg-bone"}`} style={{ width: `${frac * 100}%`, transition: "width 250ms linear" }} />
              </span>
            </>
          ) : (
            <>
              <span className="text-amber">Time is up</span>
              <button onClick={() => s.add(1)} className="font-mono text-[12px] hover:text-bone">
                +1
              </button>
              <button onClick={() => useTimer.setState({ doneAt: null })} aria-label="Dismiss" className="hover:text-bone">
                <X size={14} strokeWidth={1.5} />
              </button>
            </>
          )}
        </div>
      )}
      {vote && (
        <div className={`flex items-center gap-4 px-4 ${active || done ? "border-l border-line" : ""}`}>
          <button onClick={onOpenVote} title="Show live results" className="flex items-baseline gap-2 hover:text-bone">
            <span className="text-steel">Vote</span>
            <span className="max-w-[220px] truncate text-bone">{vote.topic}</span>
          </button>
          <span className="font-mono text-[12px] tabular-nums" aria-live="polite">
            <span className={vote.left ? "text-bone" : "text-amber"}>{vote.left}</span> of {vote.per} left
          </span>
          <span className="font-mono text-[12px] tabular-nums">
            {vote.cast} cast{vote.voters > 1 ? ` · ${vote.voters} voters` : ""}
          </span>
          <button onClick={onNextVoter} title={`Hand on to the next person (${KEYS.nextVoter})`} className="hover:text-bone">
            {vote.voter > 1 ? <span className="mr-1.5 font-mono text-[12px] text-steel">{vote.anonymous ? `#${vote.voter}` : `Voter ${vote.voter}`}</span> : null}
            Next voter
          </button>
          <button onClick={onEndVote} title={`End the vote and show results (${KEYS.vote})`} className="text-bone hover:text-signal">
            End vote
          </button>
        </div>
      )}
    </div>
  );
}

/** Bottom bar while presenting; fades when the pointer rests. */
export function PresentBar({ index, total, label, hidden, onPrev, onNext, onDone, onOutline, outlineOpen, onLaser, laser, onCelebrate }: { index: number; total: number; label: string; hidden: boolean; onPrev: () => void; onNext: () => void; onDone: () => void; onOutline: () => void; outlineOpen: boolean; onLaser: () => void; laser: boolean; onCelebrate: () => void }) {
  const [idle, setIdle] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setIdle(true), 2800);
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
      window.clearTimeout(timer.current);
    };
  }, []);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <>
      <div
        data-overlay=""
        className="absolute bottom-5 left-1/2 z-20 flex h-11 -translate-x-1/2 items-stretch border border-rule whitespace-nowrap text-steel transition-opacity duration-500"
        style={{ background: "var(--stage-chrome)", opacity: idle ? 0 : 1 }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button onClick={onPrev} disabled={index === 0} aria-label="Previous step (←)" className="w-11 hover:text-bone disabled:opacity-30">
          ←
        </button>
        <span className="flex w-[300px] items-center justify-center gap-3 border-x border-line px-4">
          <span className="truncate text-bone">{label}</span>
          {hidden && <span className="shrink-0 text-[12px] text-amber">hidden · → reveals</span>}
        </span>
        <span className="flex w-[84px] items-center justify-center font-mono text-[13px] tabular-nums" aria-label={`Step ${index + 1} of ${total}`}>
          <span className="text-bone">{pad(index + 1)}</span>&nbsp;/ {pad(total)}
        </span>
        <button onClick={onNext} disabled={index >= total - 1 && !hidden} aria-label="Next step (→ or Space)" className="w-11 border-l border-line hover:text-bone disabled:opacity-30">
          →
        </button>
        <span className="flex items-center gap-4 border-l border-line px-4 text-[13px]">
          <button aria-pressed={outlineOpen} onClick={onOutline} title={kbd("Outline and notes (⌥O)")} className={outlineOpen ? "text-bone" : "hover:text-bone"}>
            Outline
          </button>
          <button aria-pressed={laser} onClick={onLaser} title="Laser (hold Q or L)" className={laser ? "text-bone" : "hover:text-bone"}>
            Laser
          </button>
          <button onClick={onCelebrate} title={kbd("Celebrate (⌥C)")} className="hover:text-bone">
            Celebrate
          </button>
          <button onClick={onDone} title="Stop presenting (Esc)" className="text-bone hover:text-signal">
            Done
          </button>
        </span>
      </div>
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 z-20 h-px bg-transparent">
        <span className="block h-px bg-steel" style={{ width: `${((index + 1) / Math.max(1, total)) * 100}%`, transition: "width 520ms cubic-bezier(0.65, 0, 0.35, 1)" }} />
      </span>
    </>
  );
}
