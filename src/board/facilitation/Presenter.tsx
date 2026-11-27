// The presenter view: a second window on the facilitator's Mac while the
// board window shows the calm stage on the big screen. It has no board of
// its own: the board window sends its state (outline, notes, step, timer,
// vote) and this window sends commands back (next, previous, timer, ...).
import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { PrimaryButton } from "../../components/ui";
import { post, subscribe, type Command, type PresenterState } from "./session";
import { clock, remainingMs, timerActive } from "./timer";
import { kbd } from "../../lib/platform"; // --- windows --- Cmd/Ctrl labels

const pad = (n: number) => String(n).padStart(2, "0");

export function Presenter() {
  const [st, setSt] = useState<PresenterState | null>(null);
  const [now, setNow] = useState(Date.now());
  const [waited, setWaited] = useState(false);
  /** Board window clock minus ours (the two may differ, e.g. in the preview). */
  const [skew, setSkew] = useState(0);

  useEffect(() => {
    const off = subscribe((m) => {
      if (m.type === "state") {
        setSt(m.state);
        if (m.state.sentAt) setSkew(m.state.sentAt - Date.now());
      }
    });
    post({ type: "hello" });
    // Ask again in case the board window was still starting.
    const again = window.setInterval(() => post({ type: "hello" }), 2000);
    const wait = window.setTimeout(() => setWaited(true), 1500);
    const bye = () => post({ type: "bye" });
    window.addEventListener("beforeunload", bye);
    return () => {
      off();
      window.clearInterval(again);
      window.clearTimeout(wait);
      window.removeEventListener("beforeunload", bye);
      bye();
    };
  }, []);
  // Once connected, stop asking.
  useEffect(() => {
    if (st) post({ type: "hello" });
  }, [!!st]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);

  const send = (command: Command) => post({ type: "command", command });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") send({ cmd: "next" });
      else if (e.key === "ArrowLeft" || e.key === "PageUp") send({ cmd: "prev" });
      else if (e.key === "Escape") send({ cmd: "present", on: false });
      else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") send({ cmd: "present", on: true });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!st)
    return (
      <div className="flex h-screen items-center justify-center bg-void px-8 text-center text-steel">
        {waited ? "Open a board in UnboundSlate: this view follows it." : "Connecting to the board…"}
      </div>
    );

  const presenting = st.current !== null;
  const i = st.current ?? st.cursor;
  const step = st.steps[i];
  const nextStep = st.steps[i + 1];
  const t = st.timer;
  const active = timerActive(t);
  const rem = remainingMs(t, now + skew);
  const warn = active && rem <= 30_000;
  const done = !active && t.doneAt !== null && now + skew - t.doneAt < 8000;

  return (
    <div className="grid h-screen grid-cols-[1fr_340px] grid-rows-[auto_1fr_auto] bg-void text-bone">
      <header className="col-span-2 flex items-baseline justify-between border-b border-line px-8 py-4" data-tauri-drag-region>
        <span className="flex items-baseline gap-4">
          <span className="text-[15px]">Presenter view</span>
          <span className="truncate text-steel">{st.board}</span>
        </span>
        <span className="flex items-baseline gap-6 font-mono text-[13px] text-steel">
          <span className={presenting ? "text-bone" : ""}>{presenting ? "presenting" : "not presenting"}</span>
          <span>{new Date(now + skew).toTimeString().slice(0, 5)}</span>
        </span>
      </header>

      <main className="flex min-h-0 flex-col gap-6 overflow-y-auto px-8 py-8">
        {step ? (
          <>
            <div className="flex items-baseline gap-5">
              <span className="font-mono text-[28px] font-light tabular-nums">
                {pad(i + 1)}
                <span className="text-steel"> / {pad(st.steps.length)}</span>
              </span>
              {step.hidden && <span className="text-amber">hidden until revealed</span>}
            </div>
            <h1 className="m-0 text-[44px] leading-[1.1] font-light">{step.label}</h1>
            <section className="flex flex-col gap-2 border-t border-line pt-5">
              <span className="text-[13px] text-steel">Notes</span>
              {step.notes?.trim() ? <p className="m-0 max-w-[62ch] text-[22px] leading-[1.45] font-light whitespace-pre-wrap text-soft">{step.notes}</p> : <p className="m-0 text-dim">{kbd("No notes for this step. Add them in the outline (⌥O) on the board.")}</p>}
            </section>
            <div className="mt-auto flex items-baseline gap-3 border-t border-line pt-4 text-steel">
              <span>Next</span>
              <span className="truncate text-soft">{nextStep ? nextStep.label : "End of the outline"}</span>
            </div>
          </>
        ) : (
          <p className="text-steel">This board has no frames yet. Each frame is one step.</p>
        )}
      </main>

      <aside className="row-span-1 flex min-h-0 flex-col border-l border-line">
        <section className="border-b border-line px-6 py-5">
          <span className="text-[13px] text-steel">Timer</span>
          <div className={`mt-1 font-mono text-[56px] leading-none font-extralight tabular-nums ${warn || done ? "text-amber" : active && t.paused === null ? "text-bone" : "text-steel"}`}>{done ? "00:00" : active ? clock(rem) : "--:--"}</div>
          <span aria-hidden="true" className="mt-3 block h-px bg-rule">
            <span className={`block h-px ${warn ? "bg-amber" : "bg-bone"}`} style={{ width: `${active && t.total ? Math.min(1, rem / t.total) * 100 : 0}%` }} />
          </span>
          <div className="mt-4 flex items-baseline gap-5 font-mono text-[13px] text-steel">
            {active ? (
              <>
                <button onClick={() => send({ cmd: "timer", action: t.paused !== null ? "resume" : "pause" })} aria-label={t.paused !== null ? "Resume" : "Pause"} className="hover:text-bone">
                  {t.paused !== null ? <Play size={15} strokeWidth={1.5} /> : <Pause size={15} strokeWidth={1.5} />}
                </button>
                <button onClick={() => send({ cmd: "timer", action: "add", minutes: 1 })} className="hover:text-bone">
                  +1
                </button>
                <button onClick={() => send({ cmd: "timer", action: "add", minutes: 5 })} className="hover:text-bone">
                  +5
                </button>
                <button onClick={() => send({ cmd: "timer", action: "stop" })} className="font-sans hover:text-bone">
                  Stop
                </button>
              </>
            ) : (
              [3, 5, 10, 15].map((m) => (
                <button key={m} onClick={() => send({ cmd: "timer", action: "start", minutes: m })} className="hover:text-bone">
                  {m} min
                </button>
              ))
            )}
          </div>
        </section>
        {(st.voting || st.privateMode || st.hidden > 0) && (
          <section className="flex flex-col gap-1.5 border-b border-line px-6 py-4 text-[14px]">
            {st.voting && (
              <span className="flex justify-between gap-3">
                <span className="truncate">Vote · {st.voting.topic}</span>
                <span className="shrink-0 font-mono text-[12px] text-steel">
                  {st.voting.votes} cast · {st.voting.voters} voters
                </span>
              </span>
            )}
            {st.privateMode && <span className="text-soft">Private mode on</span>}
            {st.hidden > 0 && <span className="text-amber">{st.hidden} private stickies hidden</span>}
          </section>
        )}
        <ol className="min-h-0 flex-1 overflow-y-auto" aria-label="Outline">
          {st.steps.map((s, k) => (
            <li key={s.frame} className="border-b border-line">
              <button onClick={() => send({ cmd: "goto", index: k })} className={`flex w-full items-center gap-3 px-6 py-2.5 text-left hover:bg-graphite ${k === i ? "bg-carbon" : ""}`}>
                <span className={`font-mono text-[12px] ${k === i ? "text-bone" : "text-dim"}`}>{pad(k + 1)}</span>
                <span className={`truncate ${k === i ? "text-bone" : s.hidden ? "text-steel" : "text-soft"}`}>{s.label}</span>
                {s.hidden && <span className="ml-auto shrink-0 text-[12px] text-amber">hidden</span>}
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <footer className="col-span-2 flex items-center justify-between gap-6 border-t border-line px-8 py-4">
        <span className="flex items-center gap-6 text-steel">
          <button onClick={() => send({ cmd: "prev" })} disabled={!presenting || i === 0} className="hover:text-bone disabled:opacity-40">
            ← Previous
          </button>
          {presenting ? (
            <button onClick={() => send({ cmd: "present", on: false })} className="hover:text-bone">
              Stop presenting
            </button>
          ) : null}
          <button onClick={() => send({ cmd: "celebrate" })} className="hover:text-bone">
            Celebrate
          </button>
        </span>
        {presenting ? (
          <PrimaryButton onClick={() => send({ cmd: "next" })} disabled={!step?.hidden && i >= st.steps.length - 1}>
            {step?.hidden ? "Reveal step" : "Next →"}
          </PrimaryButton>
        ) : (
          <PrimaryButton onClick={() => send({ cmd: "present", on: true })} disabled={!st.steps.length}>
            Present from {pad(i + 1)}
          </PrimaryButton>
        )}
      </footer>
    </div>
  );
}
