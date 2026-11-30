// The scene canvas (rendering engine v4): every item that is not live in
// the DOM is drawn here, once per frame in which something changed.
//
// - Culling through the scene's spatial index; the visible list is cached
//   while the viewport stays inside the last query rectangle.
// - Level of detail by on-screen size with hysteresis: far away items are
//   batched flat blocks, then "greeked" text bars, then full detail.
// - Full detail comes from a per-item bitmap cache (LRU, memory budget),
//   rasterised at the exact zoom when the camera rests or pans and at
//   √2 zoom buckets while it zooms; at most a few ms of rasterising per
//   frame, so a zoom never stalls.
// - An overlay pass draws selection, hover, guides, marquee and previews,
//   so selections never invalidate a bitmap.
import type { CanvasNode } from "../../lib/api";
import { colorOf, type Box, type Point, type View } from "../model";
import { rotationOf } from "../mural";
import { shapeDef } from "../shapes";
import { INK } from "../stage";
import { fontsVersion } from "./text";
import {
  alpha,
  dashPattern,
  isImage,
  isRich,
  lineColor,
  mixHex,
  paintEdge,
  paintFrame,
  paintFrameLabel,
  paintLine,
  paintMargin,
  paintNode,
  path2d,
  stickyPaper,
  type PaintEnv,
  type Palette,
} from "./paint";
import type { Scene } from "./scene";

export type Level = 0 | 1 | 2;

/** On-screen size (px) at which an item moves up to greeked text / full detail. */
export const LOD_GREEK = 14;
export const LOD_FULL = 32;
export const HYSTERESIS = 1.15;

/**
 * Detail level of an item `s` px small on screen (its smaller side),
 * given the level it had in the last frame (hysteresis: going up needs
 * 15 % more than the threshold, going down 15 % less).
 */
export function lodLevel(s: number, prev: Level | undefined): Level {
  const up = (t: number) => s >= t * HYSTERESIS;
  const keep = (t: number) => s >= t / HYSTERESIS;
  if (prev === 2) return keep(LOD_FULL) ? 2 : keep(LOD_GREEK) ? 1 : 0;
  if (prev === 1) return up(LOD_FULL) ? 2 : keep(LOD_GREEK) ? 1 : 0;
  if (prev === 0) return up(LOD_FULL) ? 2 : up(LOD_GREEK) ? 1 : 0;
  return s >= LOD_FULL ? 2 : s >= LOD_GREEK ? 1 : 0;
}

/** Bitmap scale for an item: exact at rest, √2 buckets while zooming. */
export function bitmapScale(s: number, zooming: boolean): number {
  if (!zooming) return s;
  // A moving close-up can reuse a 2× drawing. The settle frame restores
  // native resolution without allocating multi-megapixel notes mid-pinch.
  return Math.min(2, Math.pow(2, Math.ceil(Math.log2(s) * 2 - 1e-9) / 2));
}

export interface OverlayState {
  sel: Set<string>;
  edgeSel: string | null;
  hover: string | null;
  /** Items the DOM layer shows (skipped here). */
  dom: Set<string>;
  selGroups: Box[];
  guides: { xs: number[]; ys: number[] };
  marquee: Box | null;
  flowPreview: { paths: string[]; caption?: Point } | null;
  connect: { from: Point; to: Point; dashed: boolean } | null;
  magnet: { box: Box; p: Point } | null;
  ink: { points: Point[]; color: string; width: number; dash: number[] } | null;
  voting: boolean;
  /** Extra world-space drawing by other features (facilitation, content). */
  extra?: (g: CanvasRenderingContext2D, v: View) => void;
}

export const emptyOverlay = (): OverlayState => ({
  sel: new Set(),
  edgeSel: null,
  hover: null,
  dom: new Set(),
  selGroups: [],
  guides: { xs: [], ys: [] },
  marquee: null,
  flowPreview: null,
  connect: null,
  magnet: null,
  ink: null,
  voting: false,
});

interface Bitmap {
  node: CanvasNode;
  key: string;
  scale: number;
  canvas: HTMLCanvasElement;
  bytes: number;
  ox: number;
  oy: number;
}

export interface RenderStats {
  visible: number;
  full: number;
  greek: number;
  block: number;
  edges: number;
  rasterised: number;
  cacheMB: number;
  ms: number;
}

/** Bitmap memory budget (bytes of pixels). WKWebView kills pages that hog memory. */
export const BITMAP_BUDGET = 160 * 1024 * 1024;
const MAX_BITMAP_PX = 4 * 1024 * 1024;

export class Renderer {
  overlay: OverlayState = emptyOverlay();
  P: Palette;
  private g: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private levels = new Map<string, Level>();
  private bitmaps = new Map<string, Bitmap>();
  private bytes = 0;
  private visKey = "";
  private visRect: Box | null = null;
  private visible: CanvasNode[] = [];
  private lastK = 0;
  private zoomingUntil = 0;
  private paletteVersion = 0;
  assetsVersion = 0;
  stats: RenderStats = { visible: 0, full: 0, greek: 0, block: 0, edges: 0, rasterised: 0, cacheMB: 0, ms: 0 };
  /** Set when bitmaps are still missing: the caller asks for another frame. */
  pending = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly scene: Scene,
    private env: Omit<PaintEnv, "P" | "scale" | "voting">,
    P: Palette,
  ) {
    this.g = canvas.getContext("2d", { alpha: true })!;
    this.P = P;
  }

  setPalette(P: Palette) {
    this.P = P;
    this.paletteVersion++;
    this.dropBitmaps();
  }

  /** Fonts or images changed: every bitmap is stale. */
  invalidateBitmaps() {
    this.assetsVersion++;
    this.dropBitmaps();
  }

  dropBitmaps() {
    this.bitmaps.clear();
    this.bytes = 0;
  }

  /** Free memory (board closed, window hidden). */
  dispose() {
    this.dropBitmaps();
    this.levels.clear();
    this.visible = [];
  }

  resize(w: number, h: number, dpr: number) {
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.visKey = "";
  }

  /** Visible items in paint order (cached while the view stays inside the last query). */
  private query(v: View): CanvasNode[] {
    const vr = { x: -v.x / v.k, y: -v.y / v.k, width: this.w / v.k, height: this.h / v.k };
    const key = `${this.scene.version}`;
    const r = this.visRect;
    if (key === this.visKey && r && vr.x >= r.x && vr.y >= r.y && vr.x + vr.width <= r.x + r.width && vr.y + vr.height <= r.y + r.height) return this.visible;
    // Query a margin of half a viewport on every side.
    const q = { x: vr.x - vr.width / 2, y: vr.y - vr.height / 2, width: vr.width * 2, height: vr.height * 2 };
    const sc = this.scene;
    const ids = sc.index.search(q);
    let out: CanvasNode[];
    if (ids.length > sc.nodes.length * 0.3) {
      // Most of the board: walk the paint order instead of sorting.
      const hit = new Set(ids);
      out = [];
      for (const n of this.ordered()) if (hit.has(n.id)) out.push(sc.byId.get(n.id) ?? n);
    } else out = sc.query(q);
    this.visible = out;
    this.visRect = q;
    this.visKey = key;
    return out;
  }

  private orderCache: { v: number; list: CanvasNode[] } = { v: -1, list: [] };
  private ordered(): CanvasNode[] {
    const sc = this.scene;
    if (this.orderCache.v === sc.version) return this.orderCache.list;
    const list = [...sc.byId.values()].sort((a, b) => (sc.z.get(a.id) ?? 0) - (sc.z.get(b.id) ?? 0));
    this.orderCache = { v: sc.version, list };
    return list;
  }

  /** Draw a frame. `moving`: the camera moves (quality may lag behind, never the frame rate). */
  draw(v: View, moving: boolean) {
    const t0 = performance.now();
    const g = this.g;
    const { dpr, P } = this;
    const k = v.k;
    if (k !== this.lastK) {
      this.zoomingUntil = t0 + 160;
      this.lastK = k;
    }
    const zooming = moving && t0 < this.zoomingUntil;
    const st: RenderStats = { visible: 0, full: 0, greek: 0, block: 0, edges: 0, rasterised: 0, cacheMB: 0, ms: 0 };
    this.pending = false;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.grid(v);
    const world = () => g.setTransform(k * dpr, 0, 0, k * dpr, v.x * dpr, v.y * dpr);
    world();
    const ov = this.overlay;
    const env: PaintEnv = { ...this.env, P, scale: k * dpr, voting: ov.voting };
    const items = this.query(v);
    const view = { x: -v.x / k, y: -v.y / k, width: this.w / k, height: this.h / k };
    const inView = (n: CanvasNode) => {
      const b = this.scene.index.box(n.id);
      return !!b && b.x <= view.x + view.width && b.x + b.width >= view.x && b.y <= view.y + view.height && b.y + b.height >= view.y;
    };
    // Frames first (they sit behind everything).
    let i = 0;
    for (; i < items.length && items[i].type === "group"; i++) {
      const n = items[i];
      if (ov.dom.has(n.id) || !inView(n)) continue;
      st.visible++;
      const labelPx = 14 * k;
      paintFrame(g, n, env, ov.sel.has(n.id), false);
      if (labelPx >= 4) paintFrameLabel(g, n, env, ov.sel.has(n.id));
      else if (labelPx >= 1) {
        g.fillStyle = alpha(P.steel, 0.5);
        g.fillRect(n.x, n.y - 24, Math.min(n.width, (n.label ?? "Frame").length * 7.5), 14);
      }
    }
    // Connectors.
    st.edges = this.edges(g, v, view);
    // Items in paint order; flat blocks are batched by colour until a detailed item interrupts.
    const blocks = new Map<string, number[]>();
    const flush = () => {
      if (!blocks.size) return;
      for (const [c, r] of blocks) {
        g.fillStyle = c;
        g.beginPath();
        for (let j = 0; j < r.length; j += 4) g.rect(r[j], r[j + 1], r[j + 2], r[j + 3]);
        g.fill();
      }
      blocks.clear();
    };
    const budgetEnd = t0 + (moving ? 5 : 10);
    for (; i < items.length; i++) {
      const n = items[i];
      if (ov.dom.has(n.id) || !inView(n)) continue;
      st.visible++;
      const s = Math.min(n.width, n.height) * k;
      if (s < 0.4) continue;
      // A shallow heading can still have comfortably legible lettering at fit zoom.
      const readableText = n.type === "text" && (n.style?.fontSize ?? 16) * k >= 9;
      const lv = readableText || n.type === "line" || n.type === "ink" ? 2 : lodLevel(s, this.levels.get(n.id));
      this.levels.set(n.id, lv);
      if (lv === 0) {
        st.block++;
        const c = blockColor(n, P);
        let r = blocks.get(c);
        if (!r) blocks.set(c, (r = []));
        r.push(n.x, n.y, n.width, n.height);
        continue;
      }
      flush();
      if (lv === 1) {
        st.greek++;
        this.greek(g, n, env);
        continue;
      }
      st.full++;
      if (n.type === "line" || n.type === "ink" || isImage(n)) {
        paintNode(g, n, env);
        continue;
      }
      const drawn = this.blit(n, v, zooming, budgetEnd, st, env);
      world();
      if (!drawn) this.greek(g, n, env);
    }
    flush();
    this.overlayPass(g, v, env);
    // Evict beyond the memory budget (least recently drawn first).
    if (this.bytes > BITMAP_BUDGET) {
      for (const [id, b] of this.bitmaps) {
        if (this.bytes <= BITMAP_BUDGET * 0.8) break;
        this.bitmaps.delete(id);
        this.bytes -= b.bytes;
      }
    }
    st.cacheMB = Math.round(this.bytes / 1e5) / 10;
    st.ms = Math.round((performance.now() - t0) * 10) / 10;
    this.stats = st;
  }

  /** The dot grid: 40-unit dots that fade out as they get dense, with 5× coarser dots taking over. */
  private grid(v: View) {
    const g = this.g;
    const { dpr } = this;
    let S = 40;
    while (S * v.k < 12) S *= 5;
    const spFine = S * v.k;
    const fineA = Math.min(1, (spFine - 12) / 16);
    const r = 1.1 * dpr;
    const draw = (step: number, a: number) => {
      if (a <= 0.02) return;
      const sp = step * v.k;
      const x0 = ((v.x % sp) + sp) % sp;
      const y0 = ((v.y % sp) + sp) % sp;
      g.globalAlpha = a;
      g.fillStyle = this.P.stageDot;
      g.beginPath();
      for (let x = x0; x < this.w; x += sp) for (let y = y0; y < this.h; y += sp) g.rect(x * dpr - r, y * dpr - r, 2 * r, 2 * r);
      g.fill();
      g.globalAlpha = 1;
    };
    draw(S, fineA);
    if (fineA < 1) draw(S * 5, 1 - fineA);
  }

  private edges(g: CanvasRenderingContext2D, v: View, view: Box): number {
    const k = v.k;
    const { P } = this;
    const sel = this.overlay.edgeSel;
    const list = this.scene.queryEdges(view);
    if (k < 0.12) {
      // Far: one batched stroke of straight segments, no arrowheads or labels.
      g.strokeStyle = alpha(P.wireDim, 0.8);
      g.lineWidth = 1 / k;
      g.beginPath();
      for (const e of list) {
        const a = e.geo.from;
        const b = e.geo.to;
        if (Math.abs(a.x - b.x) * k + Math.abs(a.y - b.y) * k < 1.5) continue;
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
      }
      g.stroke();
      return list.length;
    }
    for (const e of list) {
      const geo = e.geo;
      const selected = sel === e.e.id;
      // A connector whose label is being edited keeps its line; the DOM editor replaces the label.
      paintEdge(g, e.e, geo, this.scene.path(e), e.pts, k, P, selected, this.overlay.dom.has(e.e.id));
    }
    return list.length;
  }

  /** Paper or outline with grey bars where the text is (cheap, reads like text). */
  private greek(g: CanvasRenderingContext2D, n: CanvasNode, env: PaintEnv) {
    const { P } = env;
    const deg = rotationOf(n);
    if (deg) {
      g.save();
      g.translate(n.x + n.width / 2, n.y + n.height / 2);
      g.rotate((deg * Math.PI) / 180);
      g.translate(-(n.x + n.width / 2), -(n.y + n.height / 2));
    }
    if (n.type === "sticky") {
      g.fillStyle = stickyPaper(n, P);
      g.fillRect(n.x, n.y, n.width, n.height);
      if (!n.hidden) bars(g, n.text ?? "", n.x, n.y, n.width, n.height, Math.max(12, Math.round(Math.min(n.width, n.height) * 0.08)), alpha(INK, 0.3));
    } else if (n.type === "shape") {
      const p = path2d(shapeDef(n.shape).path(n.width, n.height));
      g.save();
      g.translate(n.x, n.y);
      g.fillStyle = blockColor(n, P);
      g.fill(p);
      g.strokeStyle = colorOf(n.style?.stroke) ?? colorOf(n.color) ?? P.wire;
      g.lineWidth = n.style?.strokeWidth ?? 1;
      g.stroke(p);
      g.restore();
      if (n.text) {
        g.fillStyle = alpha(P.bone, 0.35);
        const w = Math.min(n.width * 0.7, n.text.length * 7.5);
        g.fillRect(n.x + (n.width - w) / 2, n.y + n.height / 2 - 4, w, 8);
      }
    } else {
      g.fillStyle = blockColor(n, P);
      g.fillRect(n.x, n.y, n.width, n.height);
      if (n.type === "table" || isRich(n)) {
        g.strokeStyle = P.rule;
        g.lineWidth = 1;
        g.strokeRect(n.x, n.y, n.width, n.height);
      }
    }
    if (deg) g.restore();
  }

  /** Draw an item from its bitmap; rasterise it when the frame budget allows. */
  private blit(n: CanvasNode, v: View, zooming: boolean, budgetEnd: number, st: RenderStats, env: PaintEnv): boolean {
    const g = this.g;
    const k = v.k;
    const dpr = this.dpr;
    const want = bitmapScale(k * dpr, zooming);
    const m = paintMargin(n);
    const pw = n.width + m.l + m.r;
    const ph = n.height + m.t + m.b;
    // Too big for a bitmap (deep zoom on a large item): draw it as vectors.
    if (pw * ph * want * want > MAX_BITMAP_PX || pw * want > 4096 || ph * want > 4096) {
      g.setTransform(k * dpr, 0, 0, k * dpr, v.x * dpr, v.y * dpr);
      paintNode(g, n, env);
      return true;
    }
    const key = `${this.paletteVersion}|${fontsVersion()}|${this.assetsVersion}|${env.voting ? 1 : 0}`;
    let b = this.bitmaps.get(n.id);
    // A moved item keeps its bitmap (only x / y differ): drags never re-rasterise.
    const valid = !!b && b.key === key && (b.node === n || samePaint(b.node, n));
    if (valid && b!.node !== n) b!.node = n;
    if (!valid || Math.abs(b!.scale - want) > want * 0.001) {
      if (performance.now() < budgetEnd) {
        b = this.raster(n, want, key, m, pw, ph, env);
        st.rasterised++;
      } else {
        // Out of time this frame: an older raster (scaled) or a placeholder, and another frame.
        this.pending = true;
        if (!valid) return false;
      }
    }
    if (!b) return false;
    // LRU: most recently drawn last.
    this.bitmaps.delete(n.id);
    this.bitmaps.set(n.id, b);
    const ratio = (k * dpr) / b.scale;
    const deg = rotationOf(n);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = ratio < 0.99 ? "high" : "low";
    if (!deg) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      const dx = (n.x - m.l) * k * dpr + v.x * dpr;
      const dy = (n.y - m.t) * k * dpr + v.y * dpr;
      if (Math.abs(ratio - 1) < 0.001) g.drawImage(b.canvas, Math.round(dx), Math.round(dy));
      else g.drawImage(b.canvas, dx, dy, b.canvas.width * ratio, b.canvas.height * ratio);
    } else {
      g.setTransform(k * dpr, 0, 0, k * dpr, v.x * dpr, v.y * dpr);
      g.save();
      g.translate(n.x + n.width / 2, n.y + n.height / 2);
      g.rotate((deg * Math.PI) / 180);
      g.drawImage(b.canvas, -n.width / 2 - m.l, -n.height / 2 - m.t, b.canvas.width / b.scale, b.canvas.height / b.scale);
      g.restore();
    }
    return true;
  }

  private raster(n: CanvasNode, scale: number, key: string, m: { l: number; t: number }, pw: number, ph: number, env: PaintEnv): Bitmap {
    const old = this.bitmaps.get(n.id);
    const W = Math.max(1, Math.ceil(pw * scale));
    const H = Math.max(1, Math.ceil(ph * scale));
    // Text is drawn on a canvas inside the document: WebKit smooths canvas text
    // like the DOM (-webkit-font-smoothing: antialiased) only there; a detached
    // canvas gets heavier, subpixel-style glyphs. The pixels are then copied out.
    const scratch = scratchCanvas(W, H);
    const sg = scratch.getContext("2d")!;
    sg.setTransform(1, 0, 0, 1, 0, 0);
    sg.clearRect(0, 0, W, H);
    sg.setTransform(scale, 0, 0, scale, -(n.x - m.l) * scale, -(n.y - m.t) * scale);
    const flat = rotationOf(n) ? { ...n, rotation: 0 } : n;
    paintNode(sg, flat, { ...env, scale });
    const c = old && old.canvas.width === W && old.canvas.height === H ? old.canvas : document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, W, H);
    g.drawImage(scratch, 0, 0, W, H, 0, 0, W, H);
    if (old) this.bytes -= old.bytes;
    const bytes = c.width * c.height * 4;
    this.bytes += bytes;
    const b: Bitmap = { node: n, key, scale, canvas: c, bytes, ox: m.l, oy: m.t };
    this.bitmaps.set(n.id, b);
    return b;
  }

  private overlayPass(g: CanvasRenderingContext2D, v: View, env: PaintEnv) {
    const { P } = this;
    const k = v.k;
    const ov = this.overlay;
    g.setTransform(k * this.dpr, 0, 0, k * this.dpr, v.x * this.dpr, v.y * this.dpr);
    const sc = this.scene;
    const outline = (n: CanvasNode, off: number, width: number, color: string, dash?: number[]) => {
      const deg = rotationOf(n);
      g.save();
      if (deg) {
        g.translate(n.x + n.width / 2, n.y + n.height / 2);
        g.rotate((deg * Math.PI) / 180);
        g.translate(-(n.x + n.width / 2), -(n.y + n.height / 2));
      }
      g.strokeStyle = color;
      g.lineWidth = width;
      g.setLineDash(dash ?? []);
      const o = off + width / 2;
      g.strokeRect(n.x - o, n.y - o, n.width + 2 * o, n.height + 2 * o);
      g.restore();
    };
    const mark = (n: CanvasNode, selected: boolean) => {
      if (ov.dom.has(n.id)) return;
      const color = selected ? P.signal : P.edge;
      switch (n.type) {
        case "sticky":
          if (selected) outline(n, 3, 2, P.signal);
          break;
        case "group":
          if (selected) {
            paintFrame(g, n, env, true, false);
            if (14 * k >= 4) paintFrameLabel(g, n, env, true);
          }
          break;
        case "shape": {
          if (!selected) break;
          const deg = rotationOf(n);
          g.save();
          g.translate(n.x + n.width / 2, n.y + n.height / 2);
          if (deg) g.rotate((deg * Math.PI) / 180);
          g.translate(-n.width / 2, -n.height / 2);
          g.strokeStyle = P.signal;
          const sw = n.style?.strokeWidth ?? 1;
          g.lineWidth = sw;
          g.lineCap = "round";
          g.lineJoin = "round";
          g.setLineDash(dashPattern(n.style?.dash, sw));
          g.stroke(path2d(shapeDef(n.shape).path(n.width, n.height)));
          g.setLineDash([]);
          g.restore();
          break;
        }
        case "line":
          if (selected) paintLine(g, n, env, P.signal);
          break;
        case "text":
          outline(n, selected ? 2 : 0, 1, selected ? P.signal : P.rule, selected ? undefined : [3, 3]);
          break;
        default:
          outline(n, 2, 1, color);
      }
    };
    for (const id of ov.sel) {
      const n = sc.byId.get(id);
      if (n) mark(n, true);
    }
    if (ov.hover && !ov.sel.has(ov.hover)) {
      const n = sc.byId.get(ov.hover);
      if (n && n.type !== "sticky" && n.type !== "shape" && n.type !== "group" && n.type !== "line") mark(n, false);
    }
    // Groups whose members are all selected: a dashed outline.
    if (ov.selGroups.length) {
      g.strokeStyle = alpha(P.signal, 0.7);
      g.lineWidth = 1 / k;
      g.setLineDash([4 / k, 3 / k]);
      for (const b of ov.selGroups) g.strokeRect(b.x - 8 / k, b.y - 8 / k, b.width + 16 / k, b.height + 16 / k);
      g.setLineDash([]);
    }
    const vis = { x: -v.x / k, y: -v.y / k, w: this.w / k, h: this.h / k };
    if (ov.guides.xs.length || ov.guides.ys.length) {
      g.strokeStyle = P.amber;
      g.lineWidth = 1 / k;
      g.beginPath();
      for (const x of ov.guides.xs) {
        g.moveTo(x, vis.y);
        g.lineTo(x, vis.y + vis.h);
      }
      for (const y of ov.guides.ys) {
        g.moveTo(vis.x, y);
        g.lineTo(vis.x + vis.w, y);
      }
      g.stroke();
    }
    if (ov.flowPreview) {
      g.save();
      g.strokeStyle = P.signal;
      g.lineWidth = 2 / k;
      g.setLineDash([6 / k, 3 / k]);
      for (const path of ov.flowPreview.paths) g.stroke(new Path2D(path));
      const at = ov.flowPreview.caption;
      if (at) {
        g.translate(at.x, at.y);
        g.scale(1 / k, 1 / k);
        g.font = "12px system-ui";
        g.textAlign = "center";
        g.fillStyle = P.carbon;
        g.fillRect(-50, -28, 100, 22);
        g.fillStyle = P.signal;
        g.fillText("Insert on release", 0, -13);
      }
      g.restore();
    }
    if (ov.connect) {
      g.strokeStyle = P.signal;
      g.lineWidth = (ov.connect.dashed ? 1.25 : 1.5) / k;
      g.setLineDash(ov.connect.dashed ? [4 / k, 4 / k] : []);
      g.beginPath();
      g.moveTo(ov.connect.from.x, ov.connect.from.y);
      g.lineTo(ov.connect.to.x, ov.connect.to.y);
      g.stroke();
      g.setLineDash([]);
    }
    if (ov.magnet) {
      const b = ov.magnet.box;
      g.strokeStyle = P.signal;
      g.lineWidth = 1 / k;
      g.strokeRect(b.x - 3 / k, b.y - 3 / k, b.width + 6 / k, b.height + 6 / k);
      g.fillStyle = P.signal;
      g.beginPath();
      g.arc(ov.magnet.p.x, ov.magnet.p.y, 5 / k, 0, Math.PI * 2);
      g.fill();
    }
    if (ov.ink && ov.ink.points.length > 1) {
      g.strokeStyle = ov.ink.color;
      g.lineWidth = ov.ink.width;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.setLineDash(ov.ink.dash);
      g.beginPath();
      ov.ink.points.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.stroke();
      g.setLineDash([]);
    }
    if (ov.marquee) {
      const b = ov.marquee;
      g.fillStyle = alpha(P.signal, 0.05);
      g.fillRect(b.x, b.y, b.width, b.height);
      g.strokeStyle = alpha(P.signal, 0.7);
      g.lineWidth = 1 / k;
      g.strokeRect(b.x, b.y, b.width, b.height);
    }
    ov.extra?.(g, v);
  }
}

/** Whether two versions of an item paint the same (they differ at most in position). */
export function samePaint(a: CanvasNode, b: CanvasNode): boolean {
  if (a.width !== b.width || a.height !== b.height || a.type !== b.type) return false;
  for (const k in a) if (k !== "x" && k !== "y" && a[k] !== b[k]) return false;
  for (const k in b) if (k !== "x" && k !== "y" && !(k in a)) return false;
  return true;
}

let scratch: HTMLCanvasElement | null = null;
/** One raster canvas kept in the document (display: none host), grown as needed. */
function scratchCanvas(w: number, h: number): HTMLCanvasElement {
  if (!scratch || !scratch.isConnected) {
    const host = document.createElement("div");
    host.dataset.engine = "raster";
    host.style.display = "none";
    document.body.appendChild(host);
    scratch = document.createElement("canvas");
    host.appendChild(scratch);
  }
  if (scratch.width < w) scratch.width = Math.min(4096, Math.max(w, scratch.width * 2 || 256));
  if (scratch.height < h) scratch.height = Math.min(4096, Math.max(h, scratch.height * 2 || 256));
  return scratch;
}

/** Flat colour of an item seen from far away. */
export function blockColor(n: CanvasNode, P: Palette): string {
  if (n.type === "sticky") return stickyPaper(n, P);
  const c = colorOf(n.color);
  if (n.type === "shape") {
    const st = n.style ?? {};
    const fill = st.fill && st.fill !== "none" ? colorOf(st.fill) ?? st.fill : null;
    return fill ?? (c ? mixHex(c, P.carbon, 0.1) : P.carbon) ?? P.carbon;
  }
  if (n.type === "icon") return alpha(c ?? P.steel, 0.5);
  if (n.type === "line" || n.type === "ink") return lineColor(n, P);
  return n.type === "table" || isRich(n) || isImage(n) ? P.graphite : P.carbon;
}

/** Grey bars where a sticky's lines are (estimated without measuring text). */
function bars(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, pad: number, color: string) {
  if (!text.trim()) return;
  const innerW = w - 2 * pad;
  const areaH = h - 2 * pad;
  const max = Math.round(Math.min(w, h) / 7.5);
  let size = max;
  let lines = 1;
  for (; size >= 12; size--) {
    lines = 0;
    for (const para of text.split("\n")) lines += Math.max(1, Math.ceil((para.length * 0.53 * size) / innerW));
    if (lines * size * 1.25 <= areaH) break;
  }
  size = Math.max(12, size);
  const lh = size * 1.25;
  const shown = Math.min(lines, Math.floor(areaH / lh));
  const top = y + pad + (areaH - shown * lh) / 2;
  g.fillStyle = color;
  let seed = text.length;
  for (let i = 0; i < shown; i++) {
    seed = (seed * 9301 + 49297) % 233280;
    const frac = i === shown - 1 ? 0.35 + (seed / 233280) * 0.4 : 0.78 + (seed / 233280) * 0.22;
    g.fillRect(x + pad, top + i * lh + lh * 0.28, innerW * frac, size * 0.52);
  }
}
