// The facilitation layer of a board, as one hook the editor calls: it owns
// presenting (outline order, animated camera, hidden steps), the timer
// chrome, voting sessions, private mode, laser, celebrate, reactions and the
// link to the presenter window. BoardEditor passes its document, view and
// selection and places the returned pieces; everything else lives here.
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent as RKE, type MutableRefObject, type PointerEvent as RPE, type ReactNode, type RefObject } from "react";
import type { CanvasDoc, CanvasNode } from "../../lib/api";
import { bounds, fitView, newId, nodeBox, type View } from "../model";
import { useStage } from "../stage";
import { REACTIONS } from "../mural";
import { fly, type Flight } from "./camera";
import { FacilitateMenu, PresentBar, SessionStrip } from "./chrome";
import { ConfettiLayer, LaserLayer, ReactionsLayer } from "./effects";
import {
  castVote,
  deleteSession,
  eligible,
  endSession,
  hiddenStickies,
  itemLabel,
  liveSession,
  moveStep,
  patchStep,
  resolveOutline,
  resultsMarkdown,
  revealPrivate,
  sessions,
  startSession,
  tally,
  totals,
  voterKey,
  votesOn,
  votesUsed,
  type SessionOptions,
} from "./model";
import { OutlinePanel, ResultsPanel, VoteDialog } from "./panels";
import { effects, openPresenterView, post, subscribe, useSession, type Command, type PresenterState } from "./session";
import { useTimer } from "./timer";
import "./facilitation.css";
import { kbd } from "../../lib/platform"; // --- windows --- Cmd/Ctrl labels

export interface FacilitationCtx {
  doc: CanvasDoc;
  docRef: MutableRefObject<CanvasDoc>;
  commit: (next: CanvasDoc) => void;
  view: View;
  viewRef: MutableRefObject<View>;
  setView: (v: View) => void;
  size: { w: number; h: number };
  root: RefObject<HTMLDivElement | null>;
  me: string;
  sel: Set<string>;
  setSel: (s: Set<string>) => void;
  panel: string | null;
  setPanel: (p: null | "facilitate") => void;
  notify: (msg: string) => void;
  refocus: () => void;
}

export interface Facilitation {
  presenting: boolean;
  privateMode: boolean;
  voteLive: boolean;
  /** Handle a key on the board; true when it was a facilitation key. */
  onKey: (e: RKE) => boolean;
  /** Pointer down on an item: true when it was a vote. */
  onItemPointer: (n: CanvasNode | undefined, e: RPE) => boolean;
  /** Status and the Facilitate button for the top-right cluster. */
  cluster: ReactNode;
  /** Drawn in board coordinates, above the items. */
  world: ReactNode;
  /** Drawn in screen coordinates, above the board. */
  overlay: ReactNode;
}

const PRESENT_PAD = 72;
/** Width of the outline panel plus its margin (panels.tsx). */
const OUTLINE_W = 364;

export function useBoardFacilitation(c: FacilitationCtx): Facilitation {
  const s = useSession();
  const { doc, commit, size, me } = c;
  const steps = useMemo(() => resolveOutline(doc), [doc]);
  const live = useMemo(() => liveSession(doc), [doc]);
  const allSessions = useMemo(() => sessions(doc), [doc]);
  const hidden = hiddenStickies(doc);
  const ctxRef = useRef(c);
  ctxRef.current = c;
  const flight = useRef<Flight | null>(null);
  const stageBefore = useRef(false);
  const laserHeld = useRef(false);

  // ---- camera -------------------------------------------------------------

  const flyTo = useCallback((target: View) => {
    const x = ctxRef.current;
    flight.current?.cancel();
    flight.current = fly(x.viewRef.current, target, x.size.w, x.size.h, (v) => x.setView(v));
  }, []);

  /** View that fits frame `n`, beside the outline panel when it is open. */
  const frameView = useCallback((n: CanvasNode, pad = 48) => {
    const { w, h } = ctxRef.current.size;
    const inset = useSession.getState().outlineOpen && w > 900 ? OUTLINE_W : 0;
    const v = fitView(nodeBox(n), w - inset, h, pad, 2);
    return { ...v, x: v.x + inset };
  }, []);

  // Presenting: fly to the step on screen (also after the window went full screen).
  const presentFrame = s.presenting !== null ? steps[s.presenting]?.node : undefined;
  useEffect(() => {
    if (!presentFrame) return;
    flyTo(frameView(presentFrame, PRESENT_PAD));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.presenting, presentFrame?.id, presentFrame?.x, presentFrame?.y, presentFrame?.width, presentFrame?.height, size.w, size.h, s.outlineOpen]);

  useEffect(() => () => flight.current?.cancel(), []);

  // ---- presenting -----------------------------------------------------------

  const startPresent = useCallback(
    (from?: number) => {
      if (!steps.length) return;
      const st = useSession.getState();
      // A selected frame is where presenting starts; else the outline cursor.
      const selFrame = [...ctxRef.current.sel].map((id) => steps.findIndex((x) => x.frame === id)).find((i) => i >= 0);
      const i = Math.max(0, Math.min(steps.length - 1, from ?? selFrame ?? st.cursor));
      stageBefore.current = useStage.getState().on;
      useStage.getState().set(true);
      st.set({ presenting: i, cursor: i });
      ctxRef.current.setPanel(null);
      ctxRef.current.setSel(new Set());
      ctxRef.current.refocus();
    },
    [steps],
  );

  const stopPresent = useCallback(() => {
    const st = useSession.getState();
    if (st.presenting === null) return;
    st.set({ presenting: null, laser: false });
    if (!stageBefore.current) useStage.getState().set(false);
  }, []);

  const revealStep = useCallback(
    (frame: string) => {
      commit(patchStep(ctxRef.current.docRef.current, frame, { hidden: false }));
    },
    [commit],
  );

  const next = useCallback(() => {
    const st = useSession.getState();
    if (st.presenting === null) return;
    const cur = steps[st.presenting];
    // A hidden step is revealed first; the next press moves on.
    if (cur?.hidden) return revealStep(cur.frame);
    const i = Math.min(steps.length - 1, st.presenting + 1);
    st.set({ presenting: i, cursor: i });
  }, [steps, revealStep]);

  const prev = useCallback(() => {
    const st = useSession.getState();
    if (st.presenting === null) return;
    const i = Math.max(0, st.presenting - 1);
    st.set({ presenting: i, cursor: i });
  }, []);

  const goto = useCallback(
    (i: number) => {
      const st = useSession.getState();
      if (i < 0 || i >= steps.length) return;
      st.set({ cursor: i, ...(st.presenting !== null ? { presenting: i } : {}) });
      if (st.presenting === null) flyTo(frameView(steps[i].node));
    },
    [steps, flyTo, frameView],
  );

  // Outline shrank (frames deleted): keep indices valid.
  useEffect(() => {
    const st = useSession.getState();
    if (st.presenting !== null && st.presenting >= steps.length) st.set({ presenting: steps.length ? steps.length - 1 : null });
    if (st.cursor >= steps.length && steps.length) st.set({ cursor: steps.length - 1 });
  }, [steps.length]);

  // Leaving the stage by other means (⌃⌘F, Esc in App) ends presenting.
  const stageOn = useStage((x) => x.on);
  useEffect(() => {
    if (!stageOn && useSession.getState().presenting !== null) useSession.getState().set({ presenting: null, laser: false });
  }, [stageOn]);

  // ---- voting ---------------------------------------------------------------

  const voter = live ? voterKey(live, s.voter, me) : me;

  const beginVote = (o: SessionOptions) => {
    const r = startSession(c.docRef.current, o, me);
    commit(r.doc);
    s.set({ voteDialog: false, voter: 1, results: null });
    c.refocus();
  };

  const endVote = () => {
    if (!live) return;
    commit(endSession(c.docRef.current, live.id));
    s.set({ results: live.id, voter: 1 });
  };

  const voteKey = () => {
    if (live) endVote();
    else {
      s.set({ voteDialog: true });
      c.setPanel(null);
    }
  };

  const onItemPointer = (n: CanvasNode | undefined, e: RPE): boolean => {
    if (!live || !n || !eligible(doc, live, n)) return false;
    const delta = e.altKey || e.shiftKey ? -1 : 1;
    const nextDoc = castVote(doc, live.id, n.id, voter, delta);
    if (nextDoc) commit(nextDoc);
    else if (delta > 0) c.notify(`No votes left for ${live.anonymous ? `voter ${s.voter}` : voter}: Next voter, or End vote`);
    return true;
  };

  const nextVoter = () => {
    if (!live) return;
    s.set({ voter: s.voter + 1 });
    c.notify(`Voter ${s.voter + 1}: ${live.votesPerPerson} votes`);
  };

  // ---- results --------------------------------------------------------------

  const resultsSession = s.results ? allSessions.find((x) => x.id === s.results) ?? null : null;
  const results = useMemo(() => (resultsSession ? tally(doc, resultsSession) : []), [doc, resultsSession]);

  const addResultsToBoard = () => {
    if (!resultsSession) return;
    const d = c.docRef.current;
    const md = resultsMarkdown(d, resultsSession);
    const scopeNodes = resultsSession.scope.map((id) => d.nodes.find((n) => n.id === id)).filter((n): n is CanvasNode => !!n);
    const b = bounds((scopeNodes.length ? scopeNodes : d.nodes).map(nodeBox));
    const taken = new Set(d.nodes.map((n) => n.id));
    const h = Math.max(120, 40 + md.split("\n").length * 24);
    const node: CanvasNode = { id: newId("text", taken), type: "text", text: md, x: Math.round(((b?.x ?? 0) + (b?.width ?? 0) + 64) / 8) * 8, y: Math.round((b?.y ?? 0) / 8) * 8, width: 440, height: h };
    commit({ ...d, nodes: [...d.nodes, node] });
    c.setSel(new Set([node.id]));
    flyTo(fitView(nodeBox(node), size.w, size.h, 120, 1));
    c.notify("Results added to the board; agents read them too");
  };

  const selectTop = (n: number) => {
    const ids = results.filter((r) => r.exists).slice(0, n).map((r) => r.node);
    c.setSel(new Set(ids));
    const b = bounds(ids.map((id) => doc.nodes.find((x) => x.id === id)).filter((x): x is CanvasNode => !!x).map(nodeBox));
    if (b) flyTo(fitView(b, size.w, size.h, 140, 1.25));
  };

  // ---- private mode ---------------------------------------------------------

  const reveal = (withAuthors: boolean) => {
    if (!hiddenStickies(c.docRef.current)) return;
    const n = hiddenStickies(c.docRef.current);
    commit(revealPrivate(c.docRef.current, withAuthors));
    s.set({ privateMode: false });
    c.notify(`${n} revealed${withAuthors ? "" : " without authors"}`);
  };

  // ---- effects --------------------------------------------------------------

  const celebrate = () => effects.emit({ kind: "celebrate" });
  const react = (key: string) => effects.emit({ kind: "react", key });

  // Laser: hold Q (or L while presenting); the menu toggles it.
  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      if (laserHeld.current && (e.code === "KeyQ" || e.code === "KeyL")) {
        laserHeld.current = false;
        useSession.getState().set({ laser: false });
      }
    };
    const blur = () => {
      if (laserHeld.current) {
        laserHeld.current = false;
        useSession.getState().set({ laser: false });
      }
    };
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // ---- presenter window -----------------------------------------------------

  const handle = useRef<(cmd: Command) => void>(() => {});
  handle.current = (cmd: Command) => {
    const t = useTimer.getState();
    switch (cmd.cmd) {
      case "next":
        if (useSession.getState().presenting === null) startPresent();
        else next();
        break;
      case "prev":
        prev();
        break;
      case "goto":
        goto(cmd.index);
        break;
      case "present":
        if (cmd.on) startPresent();
        else stopPresent();
        break;
      case "reveal-step": {
        const st = useSession.getState();
        const cur = steps[st.presenting ?? st.cursor];
        if (cur?.hidden) revealStep(cur.frame);
        break;
      }
      case "timer":
        if (cmd.action === "start") t.start(cmd.minutes);
        else if (cmd.action === "add") t.add(cmd.minutes);
        else t[cmd.action]();
        break;
      case "celebrate":
        celebrate();
        break;
      case "react":
        react(cmd.key);
        break;
    }
  };

  const tEnds = useTimer((x) => x.endsAt);
  const tPaused = useTimer((x) => x.paused);
  const tTotal = useTimer((x) => x.total);
  const tDone = useTimer((x) => x.doneAt);
  const vt = live ? totals(live) : null;
  const left = live ? Math.max(0, live.votesPerPerson - votesUsed(live, voter)) : 0;
  const state: PresenterState = useMemo(
    () => ({
      board: doc.title ?? "Board",
      steps: steps.map((x) => ({ frame: x.frame, label: x.label, notes: x.notes, hidden: x.hidden, items: doc.nodes.filter((n) => n.id !== x.frame && n.x + n.width / 2 >= x.node.x && n.x + n.width / 2 <= x.node.x + x.node.width && n.y + n.height / 2 >= x.node.y && n.y + n.height / 2 <= x.node.y + x.node.height).length })),
      current: s.presenting,
      cursor: s.cursor,
      timer: { endsAt: tEnds, paused: tPaused, total: tTotal, doneAt: tDone },
      voting: live && vt ? { topic: live.topic, votes: vt.votes, voters: vt.voters, left, per: live.votesPerPerson } : null,
      privateMode: s.privateMode,
      hidden,
      sentAt: 0,
    }),
    [doc.title, doc.nodes, steps, s.presenting, s.cursor, tEnds, tPaused, tTotal, tDone, live, vt?.votes, vt?.voters, left, s.privateMode, hidden], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(
    () =>
      subscribe((m) => {
        if (m.type === "hello") {
          useSession.getState().set({ presenter: true });
          post({ type: "state", state: { ...stateRef.current, sentAt: Date.now() } });
        } else if (m.type === "bye") useSession.getState().set({ presenter: false });
        else if (m.type === "command") handle.current(m.command);
      }),
    [],
  );
  useEffect(() => {
    if (useSession.getState().presenter) post({ type: "state", state: { ...state, sentAt: Date.now() } });
  }, [state]);

  const presenterView = () => {
    c.setPanel(null);
    void openPresenterView().then((ok) => !ok && c.notify("The presenter view could not be opened"));
  };

  // ---- keys -----------------------------------------------------------------

  const onKey = (e: RKE): boolean => {
    const st = useSession.getState();
    const t = useTimer.getState();
    const mod = e.metaKey || e.ctrlKey;
    // Hold Q (any time) or L (presenting) for the laser.
    if (!mod && !e.altKey && (e.code === "KeyQ" || (st.presenting !== null && e.code === "KeyL"))) {
      e.preventDefault();
      if (!e.repeat) {
        laserHeld.current = true;
        st.set({ laser: true });
      }
      return true;
    }
    if (e.altKey && !mod) {
      const code = e.code;
      const map: Record<string, () => void> = {
        KeyT: () => (e.shiftKey ? t.stop() : t.toggle()),
        Digit1: () => t.add(1),
        Digit5: () => t.add(5),
        KeyV: voteKey,
        KeyN: nextVoter,
        KeyH: () => st.set({ privateMode: !st.privateMode }),
        KeyR: () => reveal(!e.shiftKey),
        KeyO: () => st.set({ outlineOpen: !st.outlineOpen }),
        KeyP: presenterView,
        KeyC: celebrate,
      };
      if (map[code]) {
        e.preventDefault();
        map[code]();
        return true;
      }
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      if (st.presenting === null) startPresent();
      else stopPresent();
      return true;
    }
    if (!mod && !e.altKey && /^Digit[1-4]$/.test(e.code) && !e.shiftKey) {
      e.preventDefault();
      react(REACTIONS[Number(e.code.slice(5)) - 1].key);
      return true;
    }
    if (e.key === "Escape") {
      if (st.voteDialog) return st.set({ voteDialog: false }), true;
      if (st.laser && !laserHeld.current) return st.set({ laser: false }), true;
      if (st.results) return st.set({ results: null }), true;
      if (st.presenting !== null) return stopPresent(), true;
      if (st.outlineOpen) return st.set({ outlineOpen: false }), true;
      return false;
    }
    if (st.presenting !== null) {
      if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === " " || e.key === "PageDown" || e.key === "Enter") next();
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Backspace") prev();
      else if (e.key === "Home") goto(0);
      else if (e.key === "End") goto(steps.length - 1);
      // Every other key is swallowed: no tool can change the board by accident on stage.
      if (!mod) e.preventDefault();
      return !mod;
    }
    return false;
  };

  // ---- pieces ---------------------------------------------------------------

  const menuOpen = c.panel === "facilitate";
  const last = [...allSessions].reverse().find((x) => x.endedAt) ?? null;
  const presenting = s.presenting !== null;

  const cluster = (
    <>
      {s.privateMode && (
        <button aria-pressed onClick={() => s.set({ privateMode: false })} title={kbd("Private mode: new stickies stay hidden until revealed. Click to stop (⌥H).")} className="text-bone">
          Private
        </button>
      )}
      {hidden > 0 && (
        <button onClick={() => reveal(true)} title={kbd("Reveal all private stickies with their authors (⌥R; ⇧⌥R without authors)")} className="text-amber hover:text-bone">
          Reveal <span className="font-mono text-[12px]">{hidden}</span>
        </button>
      )}
      <button aria-expanded={menuOpen} onClick={() => c.setPanel(menuOpen ? null : "facilitate")} title="Outline, present, timer, private mode, vote, celebrate" className={menuOpen ? "text-bone" : "hover:text-bone"}>
        Facilitate ▾
      </button>
    </>
  );

  const world = (
    <>
      {steps
        .filter((x) => x.hidden)
        .map((x) => {
          const n = x.node;
          const i = steps.indexOf(x);
          const fs = Math.max(14, Math.min(48, n.height / 14));
          return (
            <div key={`cover-${x.frame}`} data-overlay="" className="fac-cover absolute flex flex-col items-center justify-center gap-2 border border-rule text-center" style={{ left: n.x, top: n.y, width: n.width, height: n.height, fontSize: fs }} onPointerDown={(e) => e.stopPropagation()}>
              <span className="font-mono text-dim" style={{ fontSize: fs * 0.7 }}>
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="font-light text-steel">{x.label}</span>
              <span className="text-dim" style={{ fontSize: fs * 0.7 }}>
                Hidden until revealed
              </span>
              {!presenting && (
                <button onClick={() => revealStep(x.frame)} className="mt-1 text-bone hover:text-signal" style={{ fontSize: fs * 0.7 }}>
                  Reveal
                </button>
              )}
            </div>
          );
        })}
      {live &&
        live.scope.map((fid) => {
          const f = doc.nodes.find((n) => n.id === fid);
          if (!f) return null;
          return <div key={`scope-${fid}`} aria-hidden="true" className="pointer-events-none absolute border-signal" style={{ left: f.x - 4, top: f.y - 4, width: f.width + 8, height: f.height + 8, borderWidth: Math.max(1, 1.5 / c.view.k), borderStyle: "solid" }} />;
        })}
      {live &&
        doc.nodes.map((n) => {
          const mine = votesOn(live, n.id, voter);
          if (!mine) return null;
          const d = Math.max(9, 10 / Math.max(0.6, c.view.k));
          return (
            <span key={`vote-${n.id}`} aria-label={`${mine} of your votes`} className="pointer-events-none absolute flex gap-[3px]" style={{ left: n.x + n.width - 10 - mine * (d + 3), top: n.y + 10 }}>
              {Array.from({ length: Math.min(mine, 12) }, (_, i) => (
                <span key={i} className="rounded-full" style={{ width: d, height: d, background: "var(--color-signal)", boxShadow: "0 0 0 1.5px rgb(29 26 21 / 0.55)" }} />
              ))}
            </span>
          );
        })}
    </>
  );

  const selectedFrames = [...c.sel].map((id) => doc.nodes.find((n) => n.id === id)).filter((n): n is CanvasNode => n?.type === "group").map((n) => ({ id: n.id, label: itemLabel(n) }));
  const cursor = Math.min(s.cursor, Math.max(0, steps.length - 1));

  const overlay = (
    <>
      <SessionStrip
        left={s.outlineOpen ? OUTLINE_W : 12}
        // A running vote needs the width: on narrow boards it sits below the top-right cluster.
        top={live && size.w < 1320 ? 64 : 12}
        vote={live && vt ? { topic: live.topic, left, per: live.votesPerPerson, cast: vt.votes, voters: vt.voters, voter: s.voter, anonymous: live.anonymous } : null}
        onNextVoter={nextVoter}
        onEndVote={endVote}
        onOpenVote={() => s.set({ results: live?.id ?? null })}
      />
      {menuOpen && (
        <FacilitateMenu
          steps={steps.length}
          cursorLabel={steps.length ? `${String(cursor + 1).padStart(2, "0")} ${steps[cursor].label}` : ""}
          presenterOn={s.presenter}
          privateMode={s.privateMode}
          hidden={hidden}
          hiddenSteps={steps.filter((x) => x.hidden).length}
          voteLive={live?.topic ?? null}
          lastResults={last ? { id: last.id, topic: last.topic } : null}
          laser={s.laser}
          onOutline={() => {
            s.set({ outlineOpen: !s.outlineOpen });
            c.setPanel(null);
          }}
          onPresenter={presenterView}
          onPresent={() => startPresent()}
          onTimer={(m) => {
            useTimer.getState().start(m);
            c.setPanel(null);
            c.refocus();
          }}
          onPrivate={() => s.set({ privateMode: !s.privateMode })}
          onReveal={(w) => {
            reveal(w);
            c.setPanel(null);
          }}
          onVote={voteKey}
          onResults={(id) => {
            s.set({ results: id });
            c.setPanel(null);
          }}
          onCelebrate={() => {
            c.setPanel(null);
            celebrate();
          }}
          onLaser={() => {
            s.set({ laser: !s.laser });
            c.setPanel(null);
            c.refocus();
          }}
          onReact={react}
        />
      )}
      {s.outlineOpen && (
        <OutlinePanel
          steps={steps}
          current={s.presenting ?? cursor}
          presenting={presenting}
          onPick={goto}
          onMove={(a, b) => {
            commit(moveStep(c.docRef.current, a, b));
            const st = useSession.getState();
            if (st.cursor === a) st.set({ cursor: b, ...(st.presenting === a ? { presenting: b } : {}) });
          }}
          onNotes={(frame, notes) => commit(patchStep(c.docRef.current, frame, { notes }))}
          onHidden={(frame, h) => commit(patchStep(c.docRef.current, frame, { hidden: h }))}
          onPresent={() => startPresent(cursor)}
          onClose={() => {
            s.set({ outlineOpen: false });
            c.refocus();
          }}
        />
      )}
      {s.voteDialog && (
        <VoteDialog
          selectedFrames={selectedFrames}
          onStart={beginVote}
          onCancel={() => {
            s.set({ voteDialog: false });
            c.refocus();
          }}
        />
      )}
      {resultsSession && (
        <ResultsPanel
          key={resultsSession.id}
          session={resultsSession}
          results={results}
          others={allSessions.filter((x) => x.id !== resultsSession.id && x.endedAt)}
          onPick={(id) => {
            const n = doc.nodes.find((x) => x.id === id);
            if (!n) return;
            c.setSel(new Set([id]));
            flyTo(fitView(nodeBox(n), size.w, size.h, 200, 1.25));
          }}
          onSelectTop={selectTop}
          onAddToBoard={addResultsToBoard}
          onCopy={() => void navigator.clipboard?.writeText(resultsMarkdown(doc, resultsSession)).then(() => c.notify("Results copied as Markdown"), () => c.notify("Copy failed"))}
          onSwitch={(id) => s.set({ results: id })}
          onEnd={endVote}
          onDelete={() => {
            commit(deleteSession(c.docRef.current, resultsSession.id));
            s.set({ results: null });
          }}
          onClose={() => {
            s.set({ results: null });
            c.refocus();
          }}
        />
      )}
      {presenting && s.presenting !== null && steps[s.presenting] && (
        <PresentBar
          index={s.presenting}
          total={steps.length}
          label={steps[s.presenting].label}
          hidden={!!steps[s.presenting].hidden}
          onPrev={prev}
          onNext={next}
          onDone={stopPresent}
          onOutline={() => s.set({ outlineOpen: !s.outlineOpen })}
          outlineOpen={s.outlineOpen}
          onLaser={() => s.set({ laser: !s.laser })}
          laser={s.laser}
          onCelebrate={celebrate}
        />
      )}
      <ReactionsLayer />
      <LaserLayer host={c.root} active={s.laser} w={size.w} h={size.h} />
      <ConfettiLayer w={size.w} h={size.h} />
    </>
  );

  return { presenting, privateMode: s.privateMode, voteLive: !!live, onKey, onItemPointer, cluster, world, overlay };
}
