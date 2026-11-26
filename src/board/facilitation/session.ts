// The facilitation session: what the facilitator is doing right now
// (presenting which step, private mode, the current voter, open panels),
// and the message bus between the board window, the presenter window and,
// later, other people's devices.
//
// Transport: Tauri events between app windows; a BroadcastChannel in the
// browser preview (so two tabs behave like two windows). A future
// multi-user layer only has to forward the same messages over the network:
// `summon` ("Bring everyone here") and `follow` are defined here already
// and are what that layer will call and listen to.
import { create } from "zustand";
import { inTauri } from "../../lib/api";
import type { View } from "../model";
import type { TimerData } from "./timer";

export interface PresenterStep {
  frame: string;
  label: string;
  notes?: string;
  hidden?: boolean;
  items: number;
}

/** What the board window tells the presenter window. */
export interface PresenterState {
  board: string;
  steps: PresenterStep[];
  /** Index of the step on screen while presenting, else null. */
  current: number | null;
  /** Step that would be presented next (outline selection when not presenting). */
  cursor: number;
  timer: TimerData;
  /** Sender's clock when sent: the receiver corrects its own clock by it. */
  sentAt: number;
  voting: { topic: string; votes: number; voters: number; left: number; per: number } | null;
  privateMode: boolean;
  hidden: number;
}

export type Command =
  | { cmd: "next" }
  | { cmd: "prev" }
  | { cmd: "goto"; index: number }
  | { cmd: "present"; on: boolean }
  | { cmd: "reveal-step" }
  | { cmd: "timer"; action: "start"; minutes: number }
  | { cmd: "timer"; action: "pause" | "resume" | "stop" }
  | { cmd: "timer"; action: "add"; minutes: number }
  | { cmd: "celebrate" }
  | { cmd: "react"; key: string };

export type Message =
  | { type: "state"; state: PresenterState }
  | { type: "hello" }
  | { type: "bye" }
  | { type: "command"; command: Command }
  /** Bring everyone to this view (future multi-user layer). */
  | { type: "summon"; view: View; frame?: string; by: string }
  /** Keep following the facilitator's view until released. */
  | { type: "follow"; on: boolean; by: string };

const EVENT = "us-facilitation";
const self = Math.random().toString(36).slice(2);
type Envelope = { from: string; id: number; msg: Message };

let channel: BroadcastChannel | null = null;
const listeners = new Set<(m: Message) => void>();
let wired = false;
let seq = 0;
/** Messages already delivered (both transports may carry the same one). */
const seen = new Set<string>();

// Both transports are used: Tauri events reach every app window; the
// BroadcastChannel covers the browser preview (where the Tauri bridge is
// mocked per tab) and costs nothing in the app. Duplicates are dropped.
function wire() {
  if (wired) return;
  wired = true;
  const deliver = (e: Envelope) => {
    if (!e || e.from === self) return;
    const key = `${e.from}:${e.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > 2000) seen.clear();
    for (const l of listeners) l(e.msg);
  };
  if (inTauri)
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen<Envelope>(EVENT, (ev) => deliver(ev.payload)))
      .catch(() => {});
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(EVENT);
    channel.onmessage = (ev) => deliver(ev.data as Envelope);
  }
}

export function post(msg: Message) {
  wire();
  const env: Envelope = { from: self, id: ++seq, msg };
  if (inTauri)
    void import("@tauri-apps/api/event")
      .then(({ emit }) => emit(EVENT, env))
      .catch(() => {});
  channel?.postMessage(env);
}

export function subscribe(fn: (m: Message) => void): () => void {
  wire();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// ---- Summon / Follow foundations -------------------------------------------

/**
 * "Bring everyone here": ask every connected participant to move to `view`
 * (with the frame, so a device with another screen size can fit it
 * itself). Today the only other window is the presenter view, which has no
 * board; a multi-user layer forwards this message to other devices, where
 * the board flies there with the same eased camera as presenting, after a
 * short "Moving to <frame>" notice (a sudden jump is alarming).
 */
export function bringEveryoneHere(view: View, by: string, frame?: string) {
  post({ type: "summon", view, frame, by });
}

export function followMe(on: boolean, by: string) {
  post({ type: "follow", on, by });
}

// ---- UI state --------------------------------------------------------------

interface SessionState {
  /** Index into the outline while presenting. */
  presenting: number | null;
  /** Outline row selected when not presenting ("Present from here"). */
  cursor: number;
  outlineOpen: boolean;
  privateMode: boolean;
  /** 1-based voter on this device (Next voter hands the laptop on). */
  voter: number;
  voteDialog: boolean;
  /** Session id whose results are open. */
  results: string | null;
  /** Laser toggled on from the menu (holding Q works without it). */
  laser: boolean;
  /** Presenter window connected. */
  presenter: boolean;
  set: (p: Partial<Omit<SessionState, "set">>) => void;
}

export const useSession = create<SessionState>((set) => ({
  presenting: null,
  cursor: 0,
  outlineOpen: false,
  privateMode: false,
  voter: 1,
  voteDialog: false,
  results: null,
  laser: false,
  presenter: false,
  set: (p) => set(p),
}));

// ---- effects bus (celebrate, reactions) -------------------------------------

export type Effect = { kind: "celebrate" } | { kind: "react"; key: string; x?: number };
const effectListeners = new Set<(e: Effect) => void>();
export const effects = {
  emit: (e: Effect) => effectListeners.forEach((l) => l(e)),
  on: (fn: (e: Effect) => void): (() => void) => {
    effectListeners.add(fn);
    return () => {
      effectListeners.delete(fn);
    };
  },
};

// ---- presenter window ------------------------------------------------------

/** Open (or focus) the presenter view: notes, outline and timer on this Mac. */
export async function openPresenterView(): Promise<boolean> {
  if (inTauri) {
    try {
      const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
      const existing = await WebviewWindow.getByLabel("presenter");
      if (existing) {
        await existing.show();
        await existing.setFocus();
        return true;
      }
      const w = new WebviewWindow("presenter", { url: "presenter.html", title: "Presenter view", width: 1040, height: 680, minWidth: 720, minHeight: 480 });
      await new Promise<void>((resolve, reject) => {
        void w.once("tauri://created", () => resolve());
        void w.once("tauri://error", (e) => reject(e));
      });
      return true;
    } catch {
      return false;
    }
  }
  return !!window.open("presenter.html", "us-presenter", "width=1040,height=680");
}
