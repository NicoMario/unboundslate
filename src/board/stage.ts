// The board stage (design v4): a calm, warm surface for workshops.
// - `useStage`: whether the board runs as a full-screen stage without app
//   chrome (top bar, command line, side column). App.tsx reads it.
// - Sticky paper: real paper colours with dark ink in both themes, so a
//   board reads like a wall of notes, not like a dashboard.
// - `fitText`: the largest font size at which a sticky's text fits its box,
//   measured with the app font (memoised), like paper notes written larger
//   when there is little to say.
import { create } from "zustand";

interface StageState {
  on: boolean;
  set: (on: boolean) => void;
  toggle: () => void;
}

async function windowFullscreen(on: boolean) {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setFullscreen(on);
  } catch {
    // The browser preview has no window API; the stage still hides the chrome.
  }
}

export const useStage = create<StageState>((set, get) => ({
  on: false,
  set: (on) => {
    if (on === get().on) return;
    set({ on });
    void windowFullscreen(on);
  },
  toggle: () => get().set(!get().on),
}));

/** Paper colours for stickies by JSON Canvas preset ("" = classic yellow). */
export const PAPER: Record<string, string> = {
  "": "#F3DC85",
  "1": "#F1A9A0",
  "2": "#F4BE8C",
  "3": "#F3DC85",
  "4": "#B6D9AC",
  "5": "#A8D0EA",
  "6": "#CBBCEE",
};
/** Ink on paper: readable on every paper colour in both themes (≥ 9:1). */
export const INK = "#1D1A15";
export const INK_SOFT = "rgb(29 26 21 / 0.62)";

export function paperOf(color?: string): string {
  if (!color) return PAPER[""];
  if (PAPER[color]) return PAPER[color];
  return /^#[0-9a-f]{3,8}$/i.test(color) ? color : PAPER[""];
}

let ctx: CanvasRenderingContext2D | null = null;
const fitCache = new Map<string, number>();

function measure(): CanvasRenderingContext2D | null {
  if (ctx) return ctx;
  if (typeof document === "undefined") return null;
  ctx = document.createElement("canvas").getContext("2d");
  return ctx;
}

/** Number of wrapped lines `text` needs at `size` px within `width`. */
export function lineCount(text: string, size: number, width: number, weight = 400): number {
  const c = measure();
  const avg = size * 0.52;
  let lines = 0;
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines++;
      continue;
    }
    if (c) c.font = `${weight} ${size}px "Geist Variable", ui-sans-serif, system-ui`;
    const w = (s: string) => (c ? c.measureText(s).width : s.length * avg);
    let line = "";
    lines++;
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (w(next) <= width || !line) {
        line = next;
        // A single word wider than the box breaks over several lines.
        if (w(line) > width) lines += Math.floor(w(line) / width);
      } else {
        lines++;
        line = word;
      }
    }
  }
  return lines;
}

/**
 * Largest font size between `min` and `max` px at which `text` fits a box of
 * `width` × `height` (line height 1.25).
 */
export function fitText(text: string, width: number, height: number, max = 28, min = 12): number {
  const key = `${width}|${height}|${max}|${min}|${text}`;
  const hit = fitCache.get(key);
  if (hit) return hit;
  let lo = min;
  let hi = max;
  if (!text.trim()) return max;
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2;
    if (lineCount(text, mid, width) * mid * 1.25 <= height) lo = mid;
    else hi = mid;
  }
  const size = Math.floor(lo);
  if (fitCache.size > 4000) fitCache.clear();
  fitCache.set(key, size);
  return size;
}
