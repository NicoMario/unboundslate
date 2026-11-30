// One text layout for the board, shared by the canvas scene, the DOM
// (stickies render the same lines) and fitText, so a sticky wraps
// identically wherever it is drawn.
//
// Canvas text cannot take `font-feature-settings`, but WebKit honours the
// descriptor on an @font-face rule: "Geist Canvas" is Geist with the app's
// features (ss01, tabular figures), so canvas glyphs match the DOM.
import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import geistLatinExt from "@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2?url";

export const FONT_STACK = `"Geist Canvas", "Geist Variable", ui-sans-serif, system-ui, sans-serif`;
export const MONO_STACK = `"Geist Mono Variable", ui-monospace, Menlo, monospace`;

export const font = (size: number, weight = 400) => `${weight} ${size}px ${FONT_STACK}`;

let installed = false;
let version = 0;
const listeners = new Set<() => void>();

/** Bumped whenever a font finished loading (layouts and bitmaps are stale then). */
export const fontsVersion = () => version;

export function onFontsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function bump() {
  version++;
  wrapCache.clear();
  widthCache.clear();
  metricsCache.clear();
  for (const fn of listeners) fn();
}

/** Register the canvas font face once (browser only). */
export function installCanvasFont() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  const style = document.createElement("style");
  style.dataset.engine = "fonts";
  const face = (url: string, range: string) =>
    `@font-face{font-family:"Geist Canvas";src:url(${url}) format("woff2");font-weight:100 900;font-style:normal;font-display:swap;font-feature-settings:"ss01","tnum";unicode-range:${range};}`;
  style.textContent =
    face(geistLatinExt, "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF") +
    face(geistLatin, "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD");
  document.head.appendChild(style);
  const fonts = document.fonts;
  if (!fonts) return;
  void Promise.all([fonts.load(font(16, 400)), fonts.load(font(16, 500)), fonts.load(`400 12px ${MONO_STACK}`)])
    .then(() => fonts.ready)
    .then(bump)
    .catch(() => {});
  fonts.addEventListener?.("loadingdone", bump);
}

let ctx: CanvasRenderingContext2D | null = null;
function measureCtx(): CanvasRenderingContext2D | null {
  if (ctx) return ctx;
  if (typeof document === "undefined") return null;
  installCanvasFont();
  ctx = document.createElement("canvas").getContext("2d");
  return ctx;
}

const widthCache = new Map<string, number>();

/** Width of `text` at `size` px (Geist with the app's features). */
export function measureWidth(text: string, size: number, weight = 400): number {
  const c = measureCtx();
  if (!c) return text.length * size * 0.52;
  // Fitting revisits the same words at a handful of integer sizes, often
  // across many notes on the same wall. Font loads invalidate this cache.
  const key = `${weight}|${size}|${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  const f = font(size, weight);
  if (c.font !== f) c.font = f;
  const width = c.measureText(text).width;
  if (widthCache.size >= 24000) widthCache.clear();
  widthCache.set(key, width);
  return width;
}

const wrapCache = new Map<string, string[]>();

/**
 * Break `text` into lines no wider than `width`: explicit newlines are kept,
 * words wrap at spaces, a word wider than the box is split (like CSS
 * `overflow-wrap: break-word`).
 */
export function wrapLines(text: string, size: number, width: number, weight = 400, measure: (s: string) => number = (s) => measureWidth(s, size, weight)): string[] {
  const key = `${size}|${width}|${weight}|${text}`;
  const hit = wrapCache.get(key);
  if (hit) return hit;
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (let w of words) {
      while (w.length > 1 && measure(w) > width) {
        let cut = w.length - 1;
        while (cut > 1 && measure(w.slice(0, cut)) > width) cut--;
        if (line) {
          out.push(line);
          line = "";
        }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const next = line ? `${line} ${w}` : w;
      if (line && measure(next) > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  if (wrapCache.size > 20000) wrapCache.clear();
  wrapCache.set(key, out);
  return out;
}

const metricsCache = new Map<string, { ascent: number; descent: number }>();

/** Font ascent and descent as fractions of the size (for CSS-like line boxes). */
export function fontMetrics(weight = 400): { ascent: number; descent: number } {
  const key = String(weight);
  const hit = metricsCache.get(key);
  if (hit) return hit;
  const c = measureCtx();
  let m = { ascent: 0.94, descent: 0.24 };
  if (c) {
    c.font = font(100, weight);
    const t = c.measureText("Hg");
    if (t.fontBoundingBoxAscent) m = { ascent: t.fontBoundingBoxAscent / 100, descent: t.fontBoundingBoxDescent / 100 };
  }
  metricsCache.set(key, m);
  return m;
}

/** Baseline offset from the top of a CSS line box of `lineHeight` px. */
export function baselineIn(size: number, lineHeight: number, weight = 400): number {
  const { ascent, descent } = fontMetrics(weight);
  return (lineHeight - (ascent + descent) * size) / 2 + ascent * size;
}

/** `text` shortened with an ellipsis to fit `width` (CSS `truncate`). */
export function truncate(text: string, size: number, width: number, weight = 400): string {
  if (measureWidth(text, size, weight) <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measureWidth(text.slice(0, mid) + "…", size, weight) <= width) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, lo) + "…";
}
