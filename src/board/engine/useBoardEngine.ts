// Wires the rendering engine into the board editor: one camera, one scene,
// one renderer and the single animation-frame loop that applies the camera
// to the scene canvas, the DOM layer and anything else that registered.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { CanvasDoc, NodeSummary } from "../../lib/api";
import { assetUrl } from "../../lib/api";
import { useTheme } from "../../lib/theme";
import { iconBody } from "../exporter";
import type { View } from "../model";
import { Camera } from "./camera";
import { readPalette } from "./paint";
import { Renderer } from "./renderer";
import { Scene } from "./scene";
import { Stash } from "./ActiveLayer";
import { installCanvasFont, onFontsChange } from "./text";

export interface Engine {
  camera: Camera;
  scene: Scene;
  stash: Stash;
  renderer: Renderer | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  worldRef: RefObject<HTMLDivElement | null>;
  /** The camera after it last came to rest (React state; stale while moving). */
  settled: View;
}

export function useBoardEngine(doc: CanvasDoc, live: Map<string, NodeSummary>, vaultPath: string): Engine {
  // First-paint measurement: the board data is here when the editor first renders (the preview marks it earlier, at the mock).
  if (window.__boardArrived === undefined) window.__boardArrived = performance.now();
  const camera = useMemo(() => new Camera(), []);
  const scene = useMemo(() => new Scene(), []);
  const stash = useMemo(() => new Stash(), []);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const [renderer, setRenderer] = useState<Renderer | null>(null);
  const [settled, setSettled] = useState<View>(camera.view);
  const liveRef = useRef(live);
  liveRef.current = live;
  const vaultRef = useRef(vaultPath);
  vaultRef.current = vaultPath;
  const theme = useTheme();

  // The scene follows the document (by object identity, so this is cheap).
  scene.sync(doc);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    installCanvasFont();
    const images = new Map<string, HTMLImageElement>();
    const icons = new Map<string, HTMLImageElement>();
    let r: Renderer | null = null;
    r = new Renderer(
      canvas,
      scene,
      {
        live: (ref) => liveRef.current.get(ref),
        image: (file) => {
          let img = images.get(file);
          if (!img) {
            img = new Image();
            img.decoding = "async";
            img.onload = () => camera.invalidate();
            img.src = assetUrl(vaultRef.current, file);
            images.set(file, img);
          }
          return img.complete && img.naturalWidth ? img : null;
        },
        icon: (name, color, sw) => {
          const key = `${name}|${color}|${sw}`;
          let img = icons.get(key);
          if (!img) {
            const body = iconBody(name);
            img = new Image();
            icons.set(key, img);
            if (body) {
              img.onload = () => {
                r?.invalidateBitmaps();
                camera.invalidate();
              };
              img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`)}`;
            }
          }
          return img.complete && img.naturalWidth ? img : null;
        },
      },
      readPalette(),
    );
    setRenderer(r);
    if (import.meta.env.DEV) (window as unknown as { __engine?: unknown }).__engine = { renderer: r, scene, camera };
    const off = camera.onFrame((v, moving) => {
      r!.resize(camera.w, camera.h, window.devicePixelRatio || 1);
      r!.draw(v, moving);
      if (r!.pending) camera.invalidate();
      const w = worldRef.current;
      if (w) {
        w.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
        w.style.setProperty("--inv-k", String(1 / v.k));
        w.style.setProperty("--inv-k1", String(Math.min(1, 1 / v.k)));
      }
      if (window.__boardFirstPaint === undefined && scene.nodes.length && r!.stats.visible) window.__boardFirstPaint = performance.now();
    });
    const offSettle = camera.onSettle((v) => setSettled(v));
    const offFonts = onFontsChange(() => {
      r?.invalidateBitmaps();
      camera.invalidate();
    });
    // Free bitmap memory while the window is hidden (WKWebView memory pressure).
    const onVis = () => {
      if (document.hidden) r?.dropBitmaps();
      else camera.invalidate();
    };
    document.addEventListener("visibilitychange", onVis);
    camera.invalidate();
    return () => {
      off();
      offSettle();
      offFonts();
      document.removeEventListener("visibilitychange", onVis);
      r?.dispose();
    };
  }, [camera, scene]);

  // Theme: new palette, new bitmaps.
  useEffect(() => {
    if (!renderer) return;
    renderer.setPalette(readPalette());
    camera.invalidate();
  }, [theme, renderer, camera]);

  useLayoutEffect(() => camera.invalidate(), [doc, camera]);

  return { camera, scene, stash, renderer, canvasRef, worldRef, settled };
}
