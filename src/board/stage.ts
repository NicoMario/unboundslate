// The board stage (design v4): a calm, warm surface for workshops.
// - `useStage`: whether the board runs as a full-screen stage without app
//   chrome (top bar, command line, side column). App.tsx reads it.
// - Sticky paper: real paper colours with dark ink in both themes, so a
//   board reads like a wall of notes, not like a dashboard.
// - `fitText`: the largest font size at which a sticky's text fits its box,
//   measured with the app font (memoised), like paper notes written larger
//   when there is little to say.
import { create } from "zustand";
import { onFontsChange, wrapLines } from "./engine/text";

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

const fitCache = new Map<string, number>();
// --- engine --- one text layout (engine/text.ts) for fitting, the DOM and the canvas
onFontsChange(() => fitCache.clear());

/** Number of wrapped lines `text` needs at `size` px within `width`. */
export function lineCount(text: string, size: number, width: number, weight = 400): number {
  return wrapLines(text, size, width, weight).length;
}

/**
 * Largest font size between `min` and `max` px at which `text` fits a box of
 * `width` × `height` (line height 1.25).
 */
export function fitText(text: string, width: number, height: number, max = 28, min = 12, weight = 400): number {
  const key = `${width}|${height}|${max}|${min}|${weight}|${text}`;
  const hit = fitCache.get(key);
  if (hit) return hit;
  let lo = min;
  let hi = max;
  if (!text.trim()) return max;
  // Integer sizes keep the maximum reachable, even when it fits exactly.
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (lineCount(text, mid, width, weight) * mid * 1.25 <= height) lo = mid;
    else hi = mid - 1;
  }
  const size = lo;
  if (fitCache.size > 4000) fitCache.clear();
  fitCache.set(key, size);
  return size;
}

export interface StickyLayout {
  pad: number;
  footer: boolean;
  innerW: number;
  /** Height of the text area (above the footer). */
  areaH: number;
  size: number;
  weight: number;
  /** The wrapped lines, drawn as they are by the DOM and the canvas. */
  lines: string[];
}

/** --- engine --- Layout of a paper sticky (BoardNode and the canvas scene share it). */
export function stickyLayout(n: { width: number; height: number; text?: string; paperFormat?: unknown; author?: string; tags?: string[]; votes?: number; style?: { fontSize?: number; bold?: boolean } }, voting: boolean): StickyLayout {
  const text = n.text ?? "";
  const pad = Math.max(12, Math.round(Math.min(n.width, n.height) * (n.paperFormat === "quote" || n.paperFormat === "observation" ? 0.12 : 0.08)));
  const footer = !!(n.author || n.tags?.length || n.votes || voting);
  const innerW = n.width - pad * 2;
  const areaH = n.height - pad * 2 - (footer ? 20 : 0);
  const weight = n.style?.bold ? 500 : 400;
  const cap = Math.max(16, Math.min(n.paperFormat === "observation" ? 23 : n.paperFormat === "quote" ? 28 : 34, Math.round(Math.min(n.width, n.height) / 5)));
  const size = n.style?.fontSize ?? fitText(text, innerW, areaH, cap, 12, weight);
  return { pad, footer, innerW, areaH, size, weight, lines: text ? wrapLines(text, size, innerW, weight) : [] };
}
