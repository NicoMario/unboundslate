// In-page rendering benchmark for the board (dev builds only).
//
// `window.__boardBench(scenario)` drives the board through the same input
// path as a person: native WheelEvents (ctrlKey = trackpad pinch) and
// PointerEvents dispatched at the element under the pointer, one per
// animation frame, and records every frame interval with
// `requestAnimationFrame` timestamps. WebKit has no Long Tasks API, so long
// frames show up as gaps between rAF callbacks (the pattern tldraw's
// PerformanceManager and AFFiNE's perf.ts use).
//
// Runners: the Playwright WebKit script (scratchpad pw/bench.mjs, see
// docs/performance.md § Board rendering) and the real app window
// (`UNBOUNDSLATE_BENCH=<results.json>`, see appBench.ts).
import type { CanvasDoc } from "../../lib/api";
import type { View } from "../model";
import { runAppBenchIfRequested } from "./appBench";

/** What the editor exposes to the benchmark (registered in dev builds). */
export interface BenchHost {
  el: HTMLElement;
  view: () => View;
  /** Set the camera directly (setup only, never during a measurement). */
  setView: (v: View) => void;
  doc: () => CanvasDoc;
  select: (ids: string[]) => void;
}

export interface FrameStats {
  scenario: string;
  frames: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  /** Frames longer than 25 ms (more than 1.5 frames at 60 Hz). */
  dropped: number;
  fps: number;
  /** Main-thread work per frame (input + rAF + style/layout/paint), ms. */
  workP50: number;
  workP95: number;
  workMax: number;
  /** Elements in the board subtree at the end. */
  dom: number;
  zoom: number;
}

declare global {
  interface Window {
    __boardHost?: BenchHost;
    __boardBench?: (scenario: string) => Promise<FrameStats>;
    __boardBenchAll?: () => Promise<Record<string, unknown>>;
    /** performance.now() when the board data arrived / was first painted. */
    __boardArrived?: number;
    __boardFirstPaint?: number;
  }
}

const raf = () => new Promise<number>((r) => requestAnimationFrame(r));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function stats(scenario: string, run: { d: number[]; work: number[] }, host: BenchHost): FrameStats {
  const s = [...run.d].sort((a, b) => a - b);
  const w = [...run.work].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0);
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    scenario,
    frames: s.length,
    mean: r1(mean),
    p50: r1(q(0.5)),
    p95: r1(q(0.95)),
    p99: r1(q(0.99)),
    max: r1(s[s.length - 1] ?? 0),
    dropped: s.filter((d) => d > 25).length,
    fps: r1(1000 / Math.max(1, mean)),
    workP50: r1(w[Math.floor(0.5 * w.length)] ?? 0),
    workP95: r1(w[Math.min(w.length - 1, Math.floor(0.95 * w.length))] ?? 0),
    workMax: r1(w[w.length - 1] ?? 0),
    dom: host.el.querySelectorAll("*").length,
    zoom: Math.round(host.view().k * 1000) / 1000,
  };
}

/**
 * Run `step(i)` once per frame for `n` frames. Returns the frame intervals
 * (rAF timestamp deltas) and the work per frame: from the start of the rAF
 * callback (input dispatched there) until a message posted in it arrives,
 * which WebKit delivers after the rendering update (style, layout, paint).
 */
async function frames(n: number, step: (i: number) => void): Promise<{ d: number[]; work: number[] }> {
  const d: number[] = [];
  const work: number[] = [];
  const ch = new MessageChannel();
  let t0 = 0;
  ch.port1.onmessage = () => work.push(performance.now() - t0);
  let last = await raf();
  for (let i = 0; i < n; i++) {
    const t = await new Promise<number>((res) =>
      requestAnimationFrame((ts) => {
        t0 = performance.now();
        step(i);
        ch.port2.postMessage(0);
        res(ts);
      }),
    );
    if (i) d.push(t - last);
    last = t;
  }
  await raf();
  ch.port1.close();
  // Let the last change settle (debounced work, re-rasters).
  await wait(300);
  return { d, work };
}

function centre(host: BenchHost) {
  const r = host.el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, r };
}

function wheel(host: BenchHost, init: WheelEventInit) {
  const c = centre(host);
  host.el.dispatchEvent(new WheelEvent("wheel", { clientX: c.x, clientY: c.y, bubbles: true, cancelable: true, ...init }));
}

function pointer(type: string, x: number, y: number, buttons: number) {
  const target = document.elementFromPoint(x, y) ?? document.body;
  target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons, bubbles: true, cancelable: true, composed: true }));
}

/** Put the camera at zoom `k` centred on the board's centre (setup). */
async function cameraAt(host: BenchHost, k: number | "fit") {
  const nodes = host.doc().nodes;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of nodes) {
    x1 = Math.min(x1, n.x);
    y1 = Math.min(y1, n.y);
    x2 = Math.max(x2, n.x + n.width);
    y2 = Math.max(y2, n.y + n.height);
  }
  const { r } = centre(host);
  const kk = k === "fit" ? Math.min((r.width - 128) / (x2 - x1), (r.height - 128) / (y2 - y1)) : k;
  host.setView({ k: kk, x: r.width / 2 - ((x1 + x2) / 2) * kk, y: r.height / 2 - ((y1 + y2) / 2) * kk });
  await wait(400);
  await raf();
}

export async function runScenario(host: BenchHost, scenario: string): Promise<FrameStats> {
  // Synthetic pointers have no active pointer id; capture must not throw.
  const cap = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = function (id: number) {
    try {
      cap.call(this, id);
    } catch {
      /* synthetic pointer */
    }
  };
  try {
    if (scenario === "idle") {
      // Calibration: the same frame loop with no input (timer and vsync jitter of the harness).
      await cameraAt(host, "fit");
      return stats(scenario, await frames(180, () => {}), host);
    }
    if (scenario.startsWith("pan-")) {
      const at = scenario.slice(4);
      await cameraAt(host, at === "fit" ? "fit" : Number(at) / 100);
      // A steady diagonal pan, back and forth (like a trackpad swipe).
      const d = await frames(180, (i) => wheel(host, { deltaX: i % 90 < 45 ? 24 : -24, deltaY: i % 60 < 30 ? 9 : -9 }));
      return stats(scenario, d, host);
    }
    if (scenario === "zoom") {
      await cameraAt(host, "fit");
      // Pinch in from the whole board to ~400 % and back out (ctrl + wheel).
      const k0 = host.view().k;
      const steps = Math.ceil(Math.log(4 / k0) / 0.08);
      const d = await frames(steps * 2, (i) => wheel(host, { deltaY: i < steps ? -8 : 8, ctrlKey: true }));
      return stats(scenario, d, host);
    }
    if (scenario.startsWith("drag")) {
      const count = Number(scenario.slice(4)) || 200;
      await cameraAt(host, 0.3);
      const v = host.view();
      const { r } = centre(host);
      const cw = { x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - v.y) / v.k };
      const cands = host
        .doc()
        .nodes.filter((n) => n.type !== "group" && !n.locked)
        .map((n) => ({ n, d: Math.hypot(n.x + n.width / 2 - cw.x, n.y + n.height / 2 - cw.y) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, count)
        .map((c) => c.n);
      host.select(cands.map((n) => n.id));
      await wait(300);
      const grab = cands.find((n) => n.type === "sticky") ?? cands[0];
      const sx = r.left + (grab.x + grab.width / 2) * v.k + v.x;
      const sy = r.top + (grab.y + grab.height / 2) * v.k + v.y;
      pointer("pointerdown", sx, sy, 1);
      const d = await frames(120, (i) => pointer("pointermove", sx + (i < 60 ? i : 120 - i) * 4, sy + (i < 60 ? i : 120 - i) * 2, 1));
      pointer("pointerup", sx, sy, 0);
      return stats(scenario, d, host);
    }
    throw new Error(`unknown scenario ${scenario}`);
  } finally {
    Element.prototype.setPointerCapture = cap;
  }
}

export const SCENARIOS = ["idle", "pan-fit", "pan-10", "pan-40", "pan-100", "zoom", "drag200"];

/** All scenarios plus the time to the first frame of the board. */
export async function runAll(host: BenchHost): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {
    items: host.doc().nodes.length,
    edges: host.doc().edges.length,
    viewport: `${host.el.clientWidth}x${host.el.clientHeight}`,
    dpr: window.devicePixelRatio,
    firstPaintMs: window.__boardArrived && window.__boardFirstPaint ? Math.round(window.__boardFirstPaint - window.__boardArrived) : null,
    ua: navigator.userAgent,
  };
  for (const s of SCENARIOS) out[s] = await runScenario(host, s);
  return out;
}

/** Register the benchmark entry points for the current editor. */
export function installBench(host: BenchHost): () => void {
  window.__boardHost = host;
  window.__boardBench = (s) => runScenario(host, s);
  window.__boardBenchAll = () => runAll(host);
  runAppBenchIfRequested(host);
  return () => {
    if (window.__boardHost === host) {
      delete window.__boardHost;
      delete window.__boardBench;
      delete window.__boardBenchAll;
    }
  };
}
