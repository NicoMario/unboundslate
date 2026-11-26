// Animated camera moves between frames (presenting, outline, "bring everyone
// here"). The centre of the view travels in world space with an eased curve
// while the zoom changes in log space; across long distances the zoom dips
// a little so both ends stay readable on the way (a light version of van
// Wijk & Nuij's "smooth and efficient zooming and panning").
import type { View } from "../model";

/** Ease in-out cubic: slow start, slow landing. */
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export const FLIGHT_MS = 520;

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** The view at progress `t` (0–1, already eased) between `a` and `b` for a viewport w × h. */
export function lerpView(a: View, b: View, t: number, w: number, h: number): View {
  const ca = { x: (w / 2 - a.x) / a.k, y: (h / 2 - a.y) / a.k };
  const cb = { x: (w / 2 - b.x) / b.k, y: (h / 2 - b.y) / b.k };
  const la = Math.log(a.k);
  const lb = Math.log(b.k);
  let lk = la + (lb - la) * t;
  // Far apart (more than a screen at the smaller zoom): dip out on the way.
  const dist = Math.hypot(cb.x - ca.x, cb.y - ca.y);
  const kMin = Math.min(a.k, b.k);
  const fitK = (Math.max(w, h) * 0.9) / Math.max(1, dist);
  if (fitK < kMin) {
    const dip = Math.max(Math.log(fitK), Math.log(kMin) - 0.9) - Math.min(la, lb);
    lk += dip * 4 * t * (1 - t);
  }
  const k = Math.exp(lk);
  const c = { x: ca.x + (cb.x - ca.x) * t, y: ca.y + (cb.y - ca.y) * t };
  return { k, x: w / 2 - c.x * k, y: h / 2 - c.y * k };
}

export interface Flight {
  cancel: () => void;
}

/** Last flight, for measurements in the preview (start and end in ms). */
export const lastFlight: { ms: number; frames: number } = { ms: 0, frames: 0 };

/**
 * Fly from `from` to `to` in `ms`, calling `apply` once per animation frame.
 * With reduced motion the view changes at once.
 */
export function fly(from: View, to: View, w: number, h: number, apply: (v: View) => void, ms = FLIGHT_MS, done?: () => void): Flight {
  if (ms <= 0 || prefersReducedMotion() || typeof requestAnimationFrame === "undefined") {
    apply(to);
    lastFlight.ms = 0;
    lastFlight.frames = 1;
    done?.();
    return { cancel: () => {} };
  }
  const t0 = performance.now();
  let raf = 0;
  let frames = 0;
  let stopped = false;
  const step = (now: number) => {
    if (stopped) return;
    const t = Math.min(1, (now - t0) / ms);
    frames++;
    apply(t >= 1 ? to : lerpView(from, to, ease(t), w, h));
    if (t < 1) raf = requestAnimationFrame(step);
    else {
      lastFlight.ms = Math.round(performance.now() - t0);
      lastFlight.frames = frames;
      done?.();
    }
  };
  raf = requestAnimationFrame(step);
  return {
    cancel: () => {
      stopped = true;
      cancelAnimationFrame(raf);
    },
  };
}
