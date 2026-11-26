// The workshop timer: one countdown per app window, independent of the
// board it was started on (a break timer keeps running when you switch
// boards). Plain data (`endsAt` as a wall-clock time, or the remaining ms
// while paused), so it can be sent to the presenter window and later be
// shared with other people's devices as is.
import { create } from "zustand";
import { chime, focusSound } from "./audio";

export interface TimerData {
  /** Wall-clock end (ms) while running. */
  endsAt: number | null;
  /** Remaining ms while paused. */
  paused: number | null;
  /** Length as set, including added minutes (ms), for the progress line. */
  total: number;
  /** When it reached zero (ms), until dismissed. */
  doneAt: number | null;
}

interface TimerState extends TimerData {
  now: number;
  chime: boolean;
  music: boolean;
  start: (minutes: number) => void;
  pause: () => void;
  resume: () => void;
  toggle: () => void;
  add: (minutes: number) => void;
  stop: () => void;
  setChime: (on: boolean) => void;
  setMusic: (on: boolean) => void;
  /** Take over a state sent by another window. */
  load: (d: TimerData) => void;
}

export const remainingMs = (d: TimerData, now: number) => (d.paused !== null ? d.paused : d.endsAt !== null ? Math.max(0, d.endsAt - now) : 0);
export const timerActive = (d: TimerData) => d.endsAt !== null || d.paused !== null;

export function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

let tick: number | undefined;

const pref = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
};
const save = (key: string, on: boolean) => {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* per session */
  }
};

export const useTimer = create<TimerState>((set, get) => {
  const run = () => {
    window.clearInterval(tick);
    tick = window.setInterval(() => {
      const s = get();
      const now = Date.now();
      if (s.endsAt !== null && now >= s.endsAt) {
        window.clearInterval(tick);
        set({ now, endsAt: null, paused: null, doneAt: now });
        if (s.chime) chime();
        if (s.music) focusSound.stop();
        return;
      }
      set({ now });
    }, 250);
  };
  return {
    endsAt: null,
    paused: null,
    total: 0,
    doneAt: null,
    now: Date.now(),
    chime: pref("us-timer-chime", true),
    // Off by default, every session: music should never surprise a room.
    music: false,
    start: (minutes) => {
      const ms = Math.max(1, Math.round(minutes * 60)) * 1000;
      set({ endsAt: Date.now() + ms, paused: null, total: ms, doneAt: null, now: Date.now() });
      if (get().music) focusSound.start();
      run();
    },
    pause: () => {
      const s = get();
      if (s.endsAt === null) return;
      window.clearInterval(tick);
      set({ paused: Math.max(0, s.endsAt - Date.now()), endsAt: null });
    },
    resume: () => {
      const s = get();
      if (s.paused === null) return;
      set({ endsAt: Date.now() + s.paused, paused: null, now: Date.now() });
      run();
    },
    toggle: () => {
      const s = get();
      if (s.endsAt !== null) s.pause();
      else if (s.paused !== null) s.resume();
      else s.start(5);
    },
    add: (minutes) => {
      const s = get();
      const ms = minutes * 60_000;
      if (s.endsAt !== null) set({ endsAt: s.endsAt + ms, total: s.total + ms });
      else if (s.paused !== null) set({ paused: s.paused + ms, total: s.total + ms });
      else s.start(minutes);
    },
    stop: () => {
      window.clearInterval(tick);
      set({ endsAt: null, paused: null, total: 0, doneAt: null });
      focusSound.stop();
    },
    setChime: (on) => {
      save("us-timer-chime", on);
      set({ chime: on });
    },
    setMusic: (on) => {
      set({ music: on });
      if (on && get().endsAt !== null) focusSound.start();
      if (!on) focusSound.stop();
    },
    load: (d) => {
      set({ ...d, now: Date.now() });
      if (d.endsAt !== null) run();
      else window.clearInterval(tick);
    },
  };
});

export const timerData = (s: TimerData): TimerData => ({ endsAt: s.endsAt, paused: s.paused, total: s.total, doneAt: s.doneAt });
