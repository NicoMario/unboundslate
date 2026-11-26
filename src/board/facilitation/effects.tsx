// Screen effects of the stage: laser pointer with a fading trail, paper
// confetti (Celebrate) and floating reactions. All draw above the board,
// never take pointer events and respect "reduce motion".
import { useEffect, useRef, useState, type RefObject } from "react";
import { REACTIONS } from "../mural";
import { INK, PAPER } from "../stage";
import { prefersReducedMotion } from "./camera";
import { effects } from "./session";

const TRAIL_MS = 650;

function cssVar(el: Element, name: string, fallback: string) {
  return getComputedStyle(el).getPropertyValue(name).trim() || fallback;
}

function useCanvasSize(canvas: RefObject<HTMLCanvasElement | null>, w: number, h: number) {
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }, [canvas, w, h]);
}

/** Laser pointer: a dot at the pointer and a trail that fades in ~0.65 s. */
export function LaserLayer({ host, active, w, h }: { host: RefObject<HTMLElement | null>; active: boolean; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pts = useRef<{ x: number; y: number; t: number }[]>([]);
  const head = useRef<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  useCanvasSize(ref, w, h);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    el.classList.toggle("fac-laser", active);
    if (!active) {
      head.current = null;
      return;
    }
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const p = { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() };
      head.current = p;
      if (!prefersReducedMotion()) pts.current.push(p);
      kick();
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      el.classList.remove("fac-laser");
      kick();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, host]);

  const kick = () => {
    if (!raf.current) raf.current = requestAnimationFrame(draw);
  };

  const draw = () => {
    raf.current = 0;
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const now = performance.now();
    pts.current = pts.current.filter((p) => now - p.t < TRAIL_MS);
    g.clearRect(0, 0, c.width, c.height);
    const color = cssVar(c, "--laser", "#ff4d3d");
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = color;
    g.fillStyle = color;
    const p = pts.current;
    for (let i = 1; i < p.length; i++) {
      const a = 1 - (now - p[i].t) / TRAIL_MS;
      g.globalAlpha = Math.max(0, a) * 0.85;
      g.lineWidth = 1.5 + 3.5 * a;
      g.beginPath();
      g.moveTo(p[i - 1].x, p[i - 1].y);
      g.lineTo(p[i].x, p[i].y);
      g.stroke();
    }
    g.globalAlpha = 1;
    if (head.current && active) {
      g.beginPath();
      g.arc(head.current.x, head.current.y, 5, 0, Math.PI * 2);
      g.fill();
    }
    if (p.length) raf.current = requestAnimationFrame(draw);
  };

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30" style={{ width: w, height: h }} />;
}

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  flip: number;
  vf: number;
  size: number;
  shape: 0 | 1 | 2;
  color: string;
  sway: number;
  phase: number;
}

const CONFETTI_COLORS = [PAPER["3"], PAPER["1"], PAPER["2"], PAPER["4"], PAPER["5"], PAPER["6"]];
export const CELEBRATE_MS = 3200;

/** Paper confetti in the sticky colours: squares, triangles and discs that flutter down. */
export function ConfettiLayer({ w, h }: { w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);
  useCanvasSize(ref, w, h);
  const size = useRef({ w, h });
  size.current = { w, h };

  useEffect(
    () =>
      effects.on((e) => {
        if (e.kind !== "celebrate") return;
        const c = ref.current;
        const g = c?.getContext("2d");
        if (!c || !g) return;
        cancelAnimationFrame(raf.current);
        const { w, h } = size.current;
        const still = prefersReducedMotion();
        const n = Math.round(Math.min(220, Math.max(90, w / 9)));
        const pieces: Piece[] = Array.from({ length: n }, (_, i) => ({
          x: Math.random() * w,
          y: still ? Math.random() * h * 0.22 : -20 - Math.random() * h * 0.45,
          vx: (Math.random() - 0.5) * 30,
          vy: 70 + Math.random() * 90,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 4,
          flip: Math.random() * Math.PI * 2,
          vf: 3 + Math.random() * 5,
          size: 7 + Math.random() * 9,
          shape: (i % 3) as 0 | 1 | 2,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          sway: 18 + Math.random() * 30,
          phase: Math.random() * Math.PI * 2,
        }));
        const t0 = performance.now();
        let last = t0;
        const total = still ? 1400 : CELEBRATE_MS;
        const step = (now: number) => {
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          const el = (now - t0) / 1000;
          const left = total / 1000 - el;
          g.clearRect(0, 0, w, h);
          g.globalAlpha = Math.max(0, Math.min(1, left / 0.7));
          for (const p of pieces) {
            if (!still) {
              p.vy = Math.min(p.vy + 40 * dt, 190);
              p.x += (p.vx + Math.cos(el * 2.2 + p.phase) * p.sway) * dt;
              p.y += p.vy * dt;
              p.rot += p.vr * dt;
              p.flip += p.vf * dt;
            }
            g.save();
            g.translate(p.x, p.y);
            g.rotate(p.rot);
            // The flip squashes the piece like paper turning in the air.
            g.scale(1, still ? 1 : Math.max(0.12, Math.abs(Math.cos(p.flip))));
            g.fillStyle = p.color;
            const s = p.size;
            g.beginPath();
            if (p.shape === 0) g.rect(-s / 2, -s / 3, s, (s * 2) / 3);
            else if (p.shape === 1) {
              g.moveTo(0, -s / 2);
              g.lineTo(s / 2, s / 2);
              g.lineTo(-s / 2, s / 2);
              g.closePath();
            } else g.arc(0, 0, s / 2.4, 0, Math.PI * 2);
            g.fill();
            // A hairline edge in ink keeps light paper visible on the light stage.
            g.globalAlpha *= 0.18;
            g.strokeStyle = INK;
            g.lineWidth = 0.6;
            g.stroke();
            g.restore();
            g.globalAlpha = Math.max(0, Math.min(1, left / 0.7));
          }
          if (left > 0) raf.current = requestAnimationFrame(step);
          else g.clearRect(0, 0, w, h);
        };
        raf.current = requestAnimationFrame(step);
      }),
    [],
  );
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 z-40" style={{ width: w, height: h }} />;
}

/** Reactions that rise from the bottom of the stage and fade. */
export function ReactionsLayer() {
  const [items, setItems] = useState<{ id: number; key: string; x: number }[]>([]);
  const n = useRef(0);
  useEffect(
    () =>
      effects.on((e) => {
        if (e.kind !== "react") return;
        const id = ++n.current;
        const x = e.x ?? 58 + Math.random() * 30;
        setItems((v) => [...v.slice(-24), { id, key: e.key, x }]);
        window.setTimeout(() => setItems((v) => v.filter((i) => i.id !== id)), 2200);
      }),
    [],
  );
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {items.map((i) => {
        const r = REACTIONS.find((x) => x.key === i.key);
        return (
          <span
            key={i.id}
            role="img"
            aria-label={r?.label ?? i.key}
            className="fac-float absolute bottom-24 flex size-14 items-center justify-center border border-rule font-mono text-[22px] text-bone"
            style={{ left: `${i.x}%`, background: "var(--stage-chrome)" }}
          >
            {r?.glyph ?? i.key}
          </span>
        );
      })}
    </div>
  );
}
