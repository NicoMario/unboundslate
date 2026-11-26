// The board camera, outside React (rendering engine v4).
//
// Input handlers only change the camera; one requestAnimationFrame loop
// hands the latest view to every listener once per frame (scene canvas,
// DOM layer transform, minimap outline, floating toolbars). React hears
// about the camera only through `settled` listeners, 140 ms after the
// last change, so panning and zooming never re-render the editor.
//
// Motion: programmatic moves ease out over ~200 ms (`flyTo`), a released
// hand / Space drag keeps sliding with frame-rate-independent friction
// (`fling`). Trackpad scrolling never gets JS inertia: macOS already sends
// momentum wheel events.
import type { Point, View } from "../model";

export const K_MIN = 0.02;
export const K_MAX = 8;
/** Idle time after the last camera change before `settled` fires. */
export const SETTLE_MS = 140;

export const clampK = (k: number) => Math.min(K_MAX, Math.max(K_MIN, k));

export const toWorld = (v: View, sx: number, sy: number): Point => ({ x: (sx - v.x) / v.k, y: (sy - v.y) / v.k });

/** Zoom by `factor` keeping the screen point (sx, sy) fixed, within K_MIN..K_MAX. */
export function zoomAround(v: View, sx: number, sy: number, factor: number): View {
  const k = clampK(v.k * factor);
  return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k };
}

/** The view showing world point `c` at the centre of a w × h viewport at zoom k. */
export const viewAt = (c: Point, k: number, w: number, h: number): View => ({ k, x: w / 2 - c.x * k, y: h / 2 - c.y * k });

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

/**
 * The view at `t` (0..1) between `a` and `b`: zoom interpolates
 * geometrically (equal steps feel equal), the centre linearly.
 */
export function lerpView(a: View, b: View, t: number, w: number, h: number): View {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const ca = toWorld(a, w / 2, h / 2);
  const cb = toWorld(b, w / 2, h / 2);
  const k = Math.exp(Math.log(a.k) + (Math.log(b.k) - Math.log(a.k)) * t);
  return viewAt({ x: ca.x + (cb.x - ca.x) * t, y: ca.y + (cb.y - ca.y) * t }, k, w, h);
}

/** Wheel deltas in pixels (deltaMode 1 = lines, 2 = pages). */
export function normalizeWheel(e: { deltaX: number; deltaY: number; deltaMode: number }, pageHeight = 800): { dx: number; dy: number } {
  const f = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageHeight : 1;
  return { dx: e.deltaX * f, dy: e.deltaY * f };
}

/** Zoom factor of one ctrl/⌘ wheel step (a trackpad pinch arrives as ctrl + wheel). */
export function wheelZoomFactor(dy: number): number {
  return Math.min(2, Math.max(0.5, Math.exp(-dy * 0.01)));
}

/** Friction per 16.67 ms frame for drag inertia. */
export const FRICTION = 0.08;
/** Speed (px/ms) below which a slide stops / a release does not start one. */
export const MIN_SPEED = 0.01;
export const FLING_SPEED = 0.3;

/** Velocity after `dt` ms of friction: v · (1 − f)^(dt / 16.67), independent of the frame rate. */
export function decay(v: number, dt: number, f = FRICTION): number {
  return v * Math.pow(1 - f, dt / (1000 / 60));
}

/** Release velocity (px/ms) from recent pointer samples within the last `window` ms. */
export function releaseVelocity(samples: { t: number; x: number; y: number }[], now: number, window = 50): { vx: number; vy: number } {
  const recent = samples.filter((s) => now - s.t <= window);
  if (recent.length < 2) return { vx: 0, vy: 0 };
  const a = recent[0];
  const b = recent[recent.length - 1];
  const dt = Math.max(1, b.t - a.t);
  return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
}

export type CameraListener = (v: View, moving: boolean) => void;

interface Flight {
  from: View;
  to: View;
  start: number;
  ms: number;
}

export class Camera {
  view: View = { x: 0, y: 0, k: 1 };
  w = 1000;
  h = 700;
  private frameFns = new Set<CameraListener>();
  private settleFns = new Set<(v: View) => void>();
  private raf = 0;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;
  private flight: Flight | null = null;
  private slide: { vx: number; vy: number; t: number } | null = null;
  private lastChange = 0;
  /** Extra frames requested by renderers (e.g. bitmaps still rasterising). */
  private wantFrame = false;

  /** Called on every frame in which the camera changed (or `invalidate` asked for one). */
  onFrame(fn: CameraListener): () => void {
    this.frameFns.add(fn);
    return () => void this.frameFns.delete(fn);
  }

  /** Called once the camera has rested for SETTLE_MS. */
  onSettle(fn: (v: View) => void): () => void {
    this.settleFns.add(fn);
    return () => void this.settleFns.delete(fn);
  }

  get moving(): boolean {
    return !!this.flight || !!this.slide || now() - this.lastChange < SETTLE_MS;
  }

  /** The view a programmatic move will end at (for relative steps while flying). */
  get target(): View {
    return this.flight?.to ?? this.view;
  }

  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.invalidate();
  }

  /** Jump: stops a flight or slide. */
  set(v: View) {
    this.flight = null;
    this.slide = null;
    this.apply(v);
  }

  /** Pan by screen pixels (input path; keeps a running slide off). */
  panBy(dx: number, dy: number) {
    this.flight = null;
    this.slide = null;
    this.apply({ ...this.view, x: this.view.x + dx, y: this.view.y + dy });
  }

  zoomAt(sx: number, sy: number, factor: number) {
    this.flight = null;
    this.slide = null;
    this.apply(zoomAround(this.view, sx, sy, factor));
  }

  /** Ease to `v` (ease-out cubic, `ms` long). */
  flyTo(v: View, ms = 200) {
    this.slide = null;
    const to = { ...v, k: clampK(v.k) };
    if (ms <= 0) return this.set(to);
    this.flight = { from: this.view, to, start: now(), ms };
    this.schedule();
  }

  /** Keep sliding at (vx, vy) px/ms with friction, after a drag-pan. */
  fling(vx: number, vy: number) {
    if (Math.hypot(vx, vy) < FLING_SPEED) return;
    this.flight = null;
    this.slide = { vx, vy, t: now() };
    this.schedule();
  }

  stop() {
    this.flight = null;
    this.slide = null;
  }

  /** Ask for one frame without moving (content changed). */
  invalidate() {
    this.wantFrame = true;
    this.schedule();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.settleTimer);
    this.frameFns.clear();
    this.settleFns.clear();
  }

  private apply(v: View) {
    if (v.x === this.view.x && v.y === this.view.y && v.k === this.view.k) return;
    this.view = v;
    this.lastChange = now();
    this.schedule();
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.settle(), SETTLE_MS);
  }

  private settle() {
    if (this.flight || this.slide) return;
    for (const fn of this.settleFns) fn(this.view);
    // One more frame so renderers can switch to their resting quality.
    this.invalidate();
  }

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame((t) => this.tick(t));
  }

  private tick(t: number) {
    this.raf = 0;
    const time = now();
    if (this.flight) {
      const f = this.flight;
      const p = (time - f.start) / f.ms;
      const v = lerpView(f.from, f.to, easeOutCubic(p), this.w, this.h);
      if (p >= 1) this.flight = null;
      this.apply(v);
    }
    if (this.slide) {
      const s = this.slide;
      const dt = Math.min(64, time - s.t);
      s.t = time;
      const vx = decay(s.vx, dt);
      const vy = decay(s.vy, dt);
      if (Math.hypot(vx, vy) < MIN_SPEED) this.slide = null;
      else {
        s.vx = vx;
        s.vy = vy;
        this.apply({ ...this.view, x: this.view.x + vx * dt, y: this.view.y + vy * dt });
      }
    }
    this.wantFrame = false;
    const moving = this.moving;
    for (const fn of this.frameFns) fn(this.view, moving);
    if (this.flight || this.slide || this.wantFrame) this.schedule();
    void t;
  }
}

const now = () => performance.now();
