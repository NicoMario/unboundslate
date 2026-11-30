// Canvas painting of board items in world units: the canvas twin of
// BoardNode.tsx (same tokens, same paddings, same text layout). Used for
// the scene canvas directly and to rasterise per-item bitmaps. Selection,
// hover and handles are not painted here (the overlay pass draws them), so
// a bitmap never depends on the selection.
import type { CanvasEdge, CanvasNode, Dash } from "../../lib/api";
import { colorOf, type EdgeGeometry } from "../model";
import { rotationOf } from "../mural";
import { shapeDef } from "../shapes";
import { INK, INK_SOFT, paperOf, stickyLayout } from "../stage";
import { baselineIn, font, MONO_STACK, measureWidth, truncate, wrapLines } from "./text";
import { plainMarkdown } from "../exportSvg";

export interface Palette {
  light: boolean;
  void: string;
  carbon: string;
  graphite: string;
  line: string;
  rule: string;
  edge: string;
  bone: string;
  soft: string;
  steel: string;
  dim: string;
  signal: string;
  amber: string;
  wire: string;
  wireDim: string;
  stage: string;
  stageDot: string;
  shadowNear: string;
  shadowFar: string;
}

export function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  const light = document.documentElement.dataset.theme === "light";
  return {
    light,
    void: v("--color-void", "#050607"),
    carbon: v("--color-carbon", "#0c0e11"),
    graphite: v("--color-graphite", "#16191e"),
    line: v("--color-line", "#1b1f25"),
    rule: v("--color-rule", "#23272e"),
    edge: v("--color-edge", "#5f6773"),
    bone: v("--color-bone", "#f2f3f5"),
    soft: v("--color-soft", "#c9cdd4"),
    steel: v("--color-steel", "#8a919c"),
    dim: v("--color-dim", "#7c838e"),
    signal: v("--color-signal", "#38bdf8"),
    amber: v("--color-amber", "#f5a524"),
    wire: v("--color-wire", "#3a414c"),
    wireDim: v("--color-wire-dim", "#5e6570"),
    stage: v("--stage", "#121211"),
    stageDot: v("--stage-dot", "#2a2926"),
    // --sticky-shadow, split into its two layers (canvas shadows take one colour each)
    shadowNear: light ? "rgba(60,50,30,0.12)" : "rgba(0,0,0,0.28)",
    shadowFar: light ? "rgba(60,50,30,0.35)" : "rgba(0,0,0,0.6)",
  };
}

/** `a` mixed into `b` by `t` (CSS color-mix in srgb), for #rgb / #rrggbb colours. */
export function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => {
    const x = h.replace("#", "");
    const f = x.length === 3 ? x.split("").map((c) => c + c).join("") : x.slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
  };
  if (!/^#[0-9a-f]{3,8}$/i.test(a) || !/^#[0-9a-f]{3,8}$/i.test(b)) return a;
  const [ar, ag, ab] = p(a);
  const [br, bg, bb] = p(b);
  const m = (x: number, y: number) => Math.round(x * t + y * (1 - t)).toString(16).padStart(2, "0");
  return `#${m(ar, br)}${m(ag, bg)}${m(ab, bb)}`;
}

/** `c` with alpha `a` (for #rrggbb). */
export function alpha(c: string, a: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(c)) return c;
  return `rgba(${parseInt(c.slice(1, 3), 16)},${parseInt(c.slice(3, 5), 16)},${parseInt(c.slice(5, 7), 16)},${a})`;
}

export function dashPattern(dash: Dash | undefined, width: number): number[] {
  if (dash === "dashed") return [6 * width, 4 * width];
  if (dash === "dotted") return [0.1, 3 * width];
  return [];
}

const pathCache = new Map<string, Path2D>();
/** Path2D for an SVG path string (cached; shapes repeat the same sizes). */
export function path2d(d: string): Path2D {
  let p = pathCache.get(d);
  if (!p) {
    if (pathCache.size > 5000) pathCache.clear();
    p = new Path2D(d);
    pathCache.set(d, p);
  }
  return p;
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|heic)$/i;
export const isImage = (n: CanvasNode) => n.type === "file" && !!n.file && IMAGE.test(n.file);

/** Item types drawn by the DOM layer when they are big enough to read or use. */
export function isRich(n: CanvasNode): boolean {
  return n.type === "text" || n.type === "node_card" || n.type === "link" || (n.type === "file" && !isImage(n));
}

/** Extra world units a painted item covers beyond its box (shadows, labels). */
export function paintMargin(n: CanvasNode): { l: number; t: number; r: number; b: number } {
  if (n.type === "sticky") return { l: 10, t: 8, r: 10, b: 20 };
  if (n.type === "icon") return { l: n.width * 0.35, t: 2, r: n.width * 0.35, b: 4 };
  if (n.type === "shape") return { l: 4, t: 4, r: 4, b: n.shape === "actor" ? 48 : 4 };
  if (n.type === "line" || n.type === "ink") return { l: 12, t: 12, r: 12, b: 12 };
  return { l: 2, t: 2, r: 2, b: 2 };
}

export interface PaintEnv {
  P: Palette;
  /** Device pixels per world unit (for shadows, which ignore the transform). */
  scale: number;
  voting: boolean;
  /** Live note title / status for live cards. */
  live?: (ref: string) => { title: string; node_type?: string; status?: string | null } | undefined;
  icon?: (name: string, color: string, strokeWidth: number) => CanvasImageSource | null;
  image?: (file: string) => HTMLImageElement | null;
}

function setFont(g: CanvasRenderingContext2D, size: number, weight = 400) {
  const f = font(size, weight);
  if (g.font !== f) g.font = f;
}

/** Text lines in CSS line boxes starting at `top`. */
function lines(g: CanvasRenderingContext2D, ls: string[], x: number, top: number, size: number, lh: number, weight: number, align: CanvasTextAlign = "left") {
  const base = baselineIn(size, lh, weight);
  g.textAlign = align;
  g.textBaseline = "alphabetic";
  for (let i = 0; i < ls.length; i++) if (ls[i]) g.fillText(ls[i], x, top + i * lh + base);
}

// ---- stickies --------------------------------------------------------------

/** Paper of a sticky; a template's example sticky (a prompt) is faded into the stage. */
export function stickyPaper(n: CanvasNode, P: Palette): string {
  return n.prompt ? mixHex(paperOf(n.color), P.stage, 0.72) : paperOf(n.color);
}

export function paintSticky(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const { x, y, width: w, height: h } = n;
  const s = env.scale;
  const paper = stickyPaper(n, env.P);
  if (!n.prompt) {
    // Paper with the stage shadow: 0 1px 1px near, 0 8px 18px -10px far.
    g.save();
    g.fillStyle = paper;
    g.shadowColor = env.P.shadowFar;
    g.shadowBlur = 18 * s;
    g.shadowOffsetY = 8 * s;
    g.fillRect(x + 10, y + 10, w - 20, h - 20);
    g.shadowColor = env.P.shadowNear;
    g.shadowBlur = 1 * s;
    g.shadowOffsetY = 1 * s;
    g.fillRect(x, y, w, h);
    g.restore();
  }
  g.fillStyle = paper;
  g.fillRect(x, y, w, h);
  const L = stickyLayout(n, env.voting);
  const st = n.style ?? {};
  if (n.hidden === true) {
    setFont(g, 14);
    g.fillStyle = INK_SOFT;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("Private until revealed", x + w / 2, y + L.pad + L.areaH / 2);
  } else if (L.lines.length) {
    const color = st.textColor ? colorOf(st.textColor) ?? st.textColor : n.prompt ? INK_SOFT : INK;
    const lh = L.size * 1.25;
    const block = L.lines.length * lh;
    const top = y + L.pad + (L.areaH - block) / 2;
    g.save();
    g.beginPath();
    g.rect(x + L.pad, y + L.pad, L.innerW, L.areaH);
    g.clip();
    g.fillStyle = color;
    setFont(g, L.size, L.weight);
    const align = st.align ?? "left";
    const ax = align === "center" ? x + w / 2 : align === "right" ? x + w - L.pad : x + L.pad;
    lines(g, L.lines, ax, top, L.size, lh, L.weight, align as CanvasTextAlign);
    g.restore();
  }
  if (L.footer) {
    const fy = y + h - L.pad - 20;
    setFont(g, 11);
    g.fillStyle = INK_SOFT;
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    // h-5 row, items-end, leading-none: the text box sits on the bottom.
    const base = fy + 20 - 11 * 0.24;
    const who = `${n.author ?? ""}${n.tags?.length ? `${n.author ? " · " : ""}#${n.tags.join(" #")}` : ""}`;
    const votes = n.votes ?? 0;
    let right = x + w - L.pad;
    if (votes || env.voting) {
      if (votes) {
        let vx = right;
        if (votes > 9) {
          g.font = `400 11px ${MONO_STACK}`;
          g.textAlign = "right";
          g.fillText(String(votes), vx, base);
          vx -= measureWidth(String(votes), 11) + 4 + 2;
          g.textAlign = "left";
        }
        g.fillStyle = INK;
        for (let i = Math.min(votes, 9) - 1; i >= 0; i--) {
          g.beginPath();
          g.arc(vx - 3.5, fy + 20 - 3.5, 3.5, 0, Math.PI * 2);
          g.fill();
          vx -= 10;
        }
        right = vx;
      } else {
        setFont(g, 11);
        g.textAlign = "right";
        g.fillText("vote", right, base);
        right -= measureWidth("vote", 11) + 6;
        g.textAlign = "left";
      }
    }
    if (who) {
      g.fillStyle = INK_SOFT;
      setFont(g, 11);
      g.fillText(truncate(who, 11, Math.max(0, right - (x + L.pad))), x + L.pad, base);
    }
  }
}

// ---- shapes ------------------------------------------------------------------

export function shapeStroke(n: CanvasNode, P: Palette): string {
  const st = n.style ?? {};
  return st.stroke ? colorOf(st.stroke) ?? st.stroke : colorOf(n.color) ?? P.wire;
}

export function paintShape(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const { P } = env;
  const st = n.style ?? {};
  const def = shapeDef(n.shape);
  const color = colorOf(n.color);
  const fill = st.fill && st.fill !== "none" ? colorOf(st.fill) ?? st.fill : null;
  const bg = st.fill === "none" ? null : fill ?? (color ? mixHex(color, P.carbon, 0.1) : P.carbon);
  const sw = st.strokeWidth ?? 1;
  g.save();
  g.translate(n.x, n.y);
  const p = path2d(def.path(n.width, n.height));
  if (bg) {
    g.fillStyle = bg;
    g.fill(p);
  }
  g.strokeStyle = shapeStroke(n, P);
  g.lineWidth = sw;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.setLineDash(dashPattern(st.dash, sw));
  g.stroke(p);
  g.setLineDash([]);
  if (def.detail) {
    g.lineWidth = sw;
    g.stroke(path2d(def.detail(n.width, n.height)));
  }
  g.restore();
  const text = n.text ?? "";
  if (text) {
    const size = st.fontSize ?? 14;
    const weight = st.bold ? 500 : 400;
    const lh = size * 1.375;
    const maxW = n.width * 0.86;
    const ls = wrapLines(text, size, maxW, weight);
    const block = ls.length * lh;
    const actor = n.shape === "actor";
    const top = actor ? n.y + n.height - block + 28 : n.y + (n.height - block) / 2;
    g.fillStyle = st.textColor ? colorOf(st.textColor) ?? st.textColor : P.bone;
    setFont(g, size, weight);
    const align = st.align && st.align !== "center" ? st.align : "center";
    const ax = align === "center" ? n.x + n.width / 2 : align === "right" ? n.x + n.width / 2 + maxW / 2 : n.x + n.width / 2 - maxW / 2;
    lines(g, ls, ax, top, size, lh, weight, align as CanvasTextAlign);
  }
}

// ---- frames ----------------------------------------------------------------

export function paintFrame(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv, selected = false, label = true) {
  const { P } = env;
  const st = n.style ?? {};
  const stroke = selected ? P.signal : st.stroke ? colorOf(st.stroke) ?? st.stroke : P.rule;
  const fill = st.fill && st.fill !== "none" ? colorOf(st.fill) ?? st.fill : null;
  const bw = st.strokeWidth ?? 1;
  if (fill) {
    g.fillStyle = alpha(fill, 0.1);
    g.fillRect(n.x, n.y, n.width, n.height);
  }
  g.strokeStyle = stroke;
  g.lineWidth = bw;
  g.setLineDash(st.dash === "dashed" ? [bw * 3, bw * 3] : st.dash === "dotted" ? [bw, bw] : []);
  g.strokeRect(n.x + bw / 2, n.y + bw / 2, n.width - bw, n.height - bw);
  g.setLineDash([]);
  if (label) paintFrameLabel(g, n, env, selected);
}

export function paintFrameLabel(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv, selected: boolean) {
  const { P } = env;
  const color = colorOf(n.color);
  const top = n.y - 28;
  const lh = 21;
  let x = n.x;
  if (color) {
    g.fillStyle = color;
    g.fillRect(x, top + (lh - 8) / 2, 8, 8);
    x += 16;
  }
  setFont(g, 14);
  g.fillStyle = selected ? P.bone : P.steel;
  const text = n.label || "Frame";
  const room = n.width - (x - n.x) - (n.locked ? 50 : 0);
  const shown = truncate(text, 14, Math.max(12, room));
  lines(g, [shown], x, top, 14, lh, 400);
  if (n.locked) {
    setFont(g, 11);
    g.fillStyle = P.dim;
    g.fillText("locked", x + measureWidth(shown, 14) + 8, top + baselineIn(14, lh) - 1);
  }
}

// ---- tables ------------------------------------------------------------------

export function paintTable(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const { P } = env;
  const cells = n.cells?.length ? n.cells : [[""]];
  const cols = Math.max(...cells.map((r) => r.length));
  const rows = cells.length;
  const { x, y, width: w, height: h } = n;
  g.fillStyle = P.carbon;
  g.fillRect(x, y, w, h);
  const iw = w - 2;
  const ih = h - 2;
  const cw = iw / cols;
  const rh = ih / rows;
  g.fillStyle = P.graphite;
  g.fillRect(x + 1, y + 1, iw, rh);
  const size = n.style?.fontSize ?? 13;
  const lh = size * 1.375;
  setFont(g, size);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = cells[r][c] ?? "";
      if (!v) continue;
      const cx = x + 1 + c * cw;
      const cy = y + 1 + r * rh;
      g.save();
      g.beginPath();
      g.rect(cx, cy, cw, rh);
      g.clip();
      g.fillStyle = r === 0 ? P.bone : P.soft;
      lines(g, wrapLines(v, size, Math.max(4, cw - 20 - (c ? 1 : 0))), cx + 10 + (c ? 1 : 0), cy + 6 + (r ? 1 : 0), size, lh, 400);
      g.restore();
    }
  // Hairlines between cells, the outer border on top.
  g.fillStyle = P.line;
  for (let c = 1; c < cols; c++) g.fillRect(x + 1 + c * cw, y + 1, 1, ih);
  for (let r = 1; r < rows; r++) g.fillRect(x + 1, y + 1 + r * rh, iw, 1);
  g.strokeStyle = P.rule;
  g.lineWidth = 1;
  g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

// ---- icons -------------------------------------------------------------------

export function paintIcon(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const { P } = env;
  const st = n.style ?? {};
  const text = n.text ?? "";
  const c = st.stroke ? colorOf(st.stroke) ?? st.stroke : colorOf(n.color) ?? P.bone;
  const size = Math.max(16, Math.min(n.width, n.height - (text ? 28 : 0)) * 0.8);
  const img = env.icon?.(n.icon ?? "", c, st.strokeWidth ?? 1.5);
  if (img) g.drawImage(img, n.x + (n.width - size) / 2, n.y, size, size);
  else if (!env.icon) {
    g.strokeStyle = c;
    g.strokeRect(n.x + (n.width - size) / 2 + size * 0.15, n.y + size * 0.15, size * 0.7, size * 0.7);
  }
  if (text) {
    const fs = st.fontSize ?? 13;
    setFont(g, fs, st.bold ? 500 : 400);
    g.fillStyle = st.textColor ? colorOf(st.textColor) ?? st.textColor : P.soft;
    lines(g, [truncate(text, fs, n.width * 1.6)], n.x + n.width / 2, n.y + size + 4, fs, fs * 1.5, 400, "center");
  }
}

// ---- lines and ink -----------------------------------------------------------

/** Arrowhead (marker path M0 0 L8 4 L0 8 z, refX 7) at `p` pointing along (dx, dy). */
export function arrowHead(g: CanvasRenderingContext2D, p: { x: number; y: number }, dx: number, dy: number, size: number) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const u = size / 8;
  // Marker coordinates: tip at (8, 4), reference point (7, 4) on the path end.
  const at = (mx: number, my: number) => ({ x: p.x + ((mx - 7) * ux - (my - 4) * uy) * u, y: p.y + ((mx - 7) * uy + (my - 4) * ux) * u });
  const a = at(0, 0);
  const b = at(8, 4);
  const c = at(0, 8);
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.lineTo(c.x, c.y);
  g.closePath();
  g.fill();
}

export function lineColor(n: CanvasNode, P: Palette): string {
  const st = n.style ?? {};
  return st.stroke ? colorOf(st.stroke) ?? st.stroke : colorOf(n.color) ?? P.steel;
}

export function paintLine(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv, override?: string) {
  const { P } = env;
  const pts = n.points ?? [];
  if (pts.length < 2) return;
  const st = n.style ?? {};
  const c = override ?? lineColor(n, P);
  const sw = st.strokeWidth ?? 1.5;
  g.strokeStyle = c;
  g.fillStyle = c;
  g.lineWidth = sw;
  g.lineCap = "round";
  g.lineJoin = "miter";
  g.setLineDash(dashPattern(st.dash, sw));
  g.beginPath();
  pts.forEach(([px, py], i) => (i ? g.lineTo(n.x + px, n.y + py) : g.moveTo(n.x + px, n.y + py)));
  g.stroke();
  g.setLineDash([]);
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  if ((n.toEnd ?? "arrow") === "arrow") arrowHead(g, { x: n.x + last[0], y: n.y + last[1] }, last[0] - prev[0], last[1] - prev[1], 8);
  if (n.fromEnd === "arrow") arrowHead(g, { x: n.x + pts[0][0], y: n.y + pts[0][1] }, pts[0][0] - pts[1][0], pts[0][1] - pts[1][1], 8);
  const text = n.text ?? "";
  if (text && !override) {
    const mid = pts[Math.floor((pts.length - 1) / 2)];
    const midB = pts[Math.ceil((pts.length - 1) / 2)];
    const cx = n.x + (mid[0] + midB[0]) / 2;
    const cy = n.y + (mid[1] + midB[1]) / 2;
    const shown = truncate(text, 12, 164);
    const tw = measureWidth(shown, 12) + 16;
    g.fillStyle = P.void;
    g.fillRect(cx - tw / 2, cy - 9, tw, 18);
    g.fillStyle = P.steel;
    setFont(g, 12);
    lines(g, [shown], cx, cy - 9, 12, 18, 400, "center");
  }
}

export function paintInk(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const st = n.style ?? {};
  const sw = st.strokeWidth ?? 2;
  g.save();
  g.translate(n.x, n.y);
  g.strokeStyle = colorOf(n.color) ?? (st.stroke ? colorOf(st.stroke) ?? st.stroke : env.P.bone);
  g.lineWidth = sw;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.setLineDash(dashPattern(st.dash, sw));
  g.stroke(path2d(n.path ?? ""));
  g.setLineDash([]);
  g.restore();
}

// ---- images and cards (faces) ------------------------------------------------

export function paintImage(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  g.fillStyle = env.P.carbon;
  g.fillRect(n.x, n.y, n.width, n.height);
  const img = env.image?.(n.file ?? "");
  if (img && img.naturalWidth) {
    const k = Math.min(n.width / img.naturalWidth, n.height / img.naturalHeight);
    const w = img.naturalWidth * k;
    const h = img.naturalHeight * k;
    g.drawImage(img, n.x + (n.width - w) / 2, n.y + (n.height - h) / 2, w, h);
  }
}

/** A summary face for items the DOM layer shows in full (live cards, files, links, Markdown text). */
export function paintFace(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const { P } = env;
  const { x, y, width: w, height: h } = n;
  if (n.type === "text") {
    const st = n.style ?? {};
    const size = st.fontSize ?? 16;
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = st.textColor ? colorOf(st.textColor) ?? st.textColor : P.bone;
    setFont(g, size, st.bold ? 500 : 400);
    lines(g, wrapLines(plainMarkdown(n.text || "Text"), size, w, 400), x, y, size, size * 1.5, 400);
    g.restore();
    return;
  }
  g.fillStyle = P.carbon;
  g.fillRect(x, y, w, h);
  g.strokeStyle = P.rule;
  g.lineWidth = 1;
  g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  if (n.type !== "link") {
    g.fillStyle = P.signal;
    g.fillRect(x, y, 2, h);
  }
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (n.type === "node_card") {
    const live = n.node_ref ? env.live?.(n.node_ref) : undefined;
    if (!live) {
      setFont(g, 14);
      g.fillStyle = P.amber;
      lines(g, [`Missing node ${n.node_ref ?? ""}`], x + 16, y + 12, 14, 21, 400);
    } else {
      g.font = `400 11px ${MONO_STACK}`;
      g.fillStyle = P.steel;
      lines(g, [live.node_type ?? ""], x + 16, y + 12, 11, 16.5, 400);
      setFont(g, 15);
      g.fillStyle = P.bone;
      lines(g, wrapLines(live.title, 15, w - 32).slice(0, 2), x + 16, y + 34, 15, 15 * 1.375, 400);
    }
  } else if (n.type === "file") {
    const name = (n.file ?? "").split("/").pop()?.replace(/\.md$/, "") ?? "";
    g.font = `400 11px ${MONO_STACK}`;
    g.fillStyle = P.steel;
    lines(g, [`↪ ${name}`], x + 16, y + 8, 11, 16.5, 400);
    g.fillStyle = P.line;
    g.fillRect(x + 2, y + 33, w - 2, 1);
  } else {
    setFont(g, 14);
    g.fillStyle = P.bone;
    lines(g, [truncate(n.label ?? n.url ?? "", 14, w - 32)], x + 16, y + h / 2 - 20, 14, 21, 400);
    g.font = `400 11px ${MONO_STACK}`;
    g.fillStyle = P.steel;
    lines(g, [n.url ?? ""], x + 16, y + h / 2 + 2, 11, 16.5, 400);
  }
  g.restore();
}

/** Paint one item at full detail (vector). */
export function paintNode(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
  const deg = rotationOf(n);
  if (deg) {
    g.save();
    g.translate(n.x + n.width / 2, n.y + n.height / 2);
    g.rotate((deg * Math.PI) / 180);
    g.translate(-(n.x + n.width / 2), -(n.y + n.height / 2));
  }
  switch (n.type) {
    case "sticky":
      paintSticky(g, n, env);
      break;
    case "shape":
      paintShape(g, n, env);
      break;
    case "group":
      paintFrame(g, n, env);
      break;
    case "table":
      paintTable(g, n, env);
      break;
    case "icon":
      paintIcon(g, n, env);
      break;
    case "line":
      paintLine(g, n, env);
      break;
    case "ink":
      paintInk(g, n, env);
      break;
    default:
      if (isImage(n)) paintImage(g, n, env);
      else paintFace(g, n, env);
  }
  if (deg) g.restore();
}

// ---- connectors --------------------------------------------------------------

export function edgeColor(e: CanvasEdge, P: Palette, selected: boolean): string {
  return selected ? P.signal : colorOf(e.color) ?? P.wireDim;
}

/** Stroke width of a connector in world units (the default is 1.25 screen px at any zoom). */
export const edgeWidth = (e: CanvasEdge, k: number) => {
  const w = e.style?.width ?? 1.25;
  return w === 1.25 ? 1.25 / k : w;
};

/** Points of a connector path (from its SVG `d`): anchors and control points. */
export function pathPoints(d: string): number[] {
  const out: number[] = [];
  const re = /-?\d+(?:\.\d+)?(?:e-?\d+)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) out.push(Number(m[0]));
  return out;
}

export function paintEdge(g: CanvasRenderingContext2D, e: CanvasEdge, geo: EdgeGeometry, path: Path2D, pts: number[], k: number, P: Palette, selected: boolean, noLabel = false) {
  const c = edgeColor(e, P, selected);
  const sw = edgeWidth(e, k);
  g.strokeStyle = c;
  g.fillStyle = c;
  g.lineWidth = sw;
  g.lineCap = "round";
  g.lineJoin = "round";
  g.setLineDash(dashPattern(e.style?.dash, sw));
  g.stroke(path);
  g.setLineDash([]);
  const n = pts.length;
  const arrowSize = Math.min(16, Math.max(8, sw * k + 7)) / k;
  if ((e.toEnd ?? "arrow") === "arrow" && n >= 4) arrowHead(g, geo.to, pts[n - 2] - pts[n - 4], pts[n - 1] - pts[n - 3], arrowSize);
  if (e.fromEnd === "arrow" && n >= 4) arrowHead(g, geo.from, pts[0] - pts[2], pts[1] - pts[3], arrowSize);
  if (e.label && !noLabel) {
    g.save();
    g.translate(geo.mid.x, geo.mid.y);
    g.scale(1 / k, 1 / k);
    setFont(g, 12);
    const lw = g.measureText(e.label).width + 12;
    g.fillStyle = P.void;
    g.fillRect(-lw / 2, -9, lw, 18);
    g.fillStyle = selected ? P.bone : P.steel;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillText(e.label, 0, 4);
    g.restore();
  }
}
