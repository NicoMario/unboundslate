// Wheel and pinch input for the board camera.
// - Two-finger scroll pans (macOS sends its own momentum, so no JS inertia).
// - Trackpad pinch arrives as ctrl + wheel, ⌘ + wheel zooms too.
// - WebKit also sends gesturestart / gesturechange / gestureend for a pinch,
//   with `scale` relative to the start: zoom = k0 · scale at the fingers,
//   which never drifts. While such a gesture runs, the parallel ctrl-wheel
//   events are ignored so the zoom is not applied twice.
import { normalizeWheel, wheelZoomFactor, type Camera } from "./camera";

interface GestureLike extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

export function attachCameraInput(el: HTMLElement, camera: Camera, skip: (target: EventTarget | null) => boolean, dragging: () => boolean = () => false): () => void {
  let pinch: { k0: number } | null = null;
  const local = (cx: number, cy: number) => {
    const r = el.getBoundingClientRect();
    return { x: cx - r.left, y: cy - r.top };
  };
  const onWheel = (e: WheelEvent) => {
    if (skip(e.target)) return;
    e.preventDefault();
    if (dragging()) return;
    const { dx, dy } = normalizeWheel(e, el.clientHeight);
    if (e.ctrlKey || e.metaKey) {
      if (pinch) return;
      const p = local(e.clientX, e.clientY);
      camera.zoomAt(p.x, p.y, wheelZoomFactor(dy));
    } else camera.panBy(-dx, -dy);
  };
  const onGestureStart = (e: Event) => {
    if (skip(e.target)) return;
    e.preventDefault();
    pinch = dragging() ? null : { k0: camera.view.k };
  };
  const onGestureChange = (e: Event) => {
    if (!pinch) return;
    e.preventDefault();
    if (dragging()) { pinch = null; return; }
    const g = e as GestureLike;
    const p = local(g.clientX, g.clientY);
    camera.zoomAt(p.x, p.y, (pinch.k0 * g.scale) / camera.view.k);
  };
  const onGestureEnd = (e: Event) => {
    if (!pinch) return;
    e.preventDefault();
    pinch = null;
  };
  el.addEventListener("wheel", onWheel, { passive: false });
  const gestures = "GestureEvent" in window;
  if (gestures) {
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    el.addEventListener("gestureend", onGestureEnd);
  }
  return () => {
    el.removeEventListener("wheel", onWheel);
    if (gestures) {
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
    }
  };
}
