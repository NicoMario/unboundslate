// The DOM layer of the board (rendering engine v4): only what has to be
// live HTML sits here, positioned in world coordinates under one camera
// transform: the item being edited, Markdown text, live cards, file and
// link cards big enough to read, selection handles, reaction badges,
// comment pins and the connector label editor. Everything else is drawn
// on the scene canvas. The layer re-renders when the visible area leaves
// the rectangle it was rendered for, not on every camera frame.
import { memo, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { CanvasEdge, CanvasNode, NodeSummary } from "../../lib/api";
import { BoardNode } from "../BoardNode";
import { anchor, edgePath, nodeBox, SIDES, type Box, type Point } from "../model";
import { centerOf, corners, reactionsOf, REACTIONS, rotatePoint, rotationOf, type CommentThread } from "../mural";
import type { Camera } from "./camera";
import { isRich } from "./paint";
import type { Renderer } from "./renderer";
import type { Scene } from "./scene";
import { kbd } from "../../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** Most DOM items at once (WKWebView stays light; the rest is canvas). */
export const DOM_BUDGET = 120;
/** A rich item becomes live DOM once its smaller side is this big on screen. */
export const DOM_MIN_PX = 36;

/** Items moved by a gesture in progress (the stash), shared with the DOM layer. */
export class Stash {
  nodes = new Map<string, CanvasNode>();
  /** Ids touched by the last change. */
  changed: string[] = [];
  private fns = new Set<() => void>();
  private v = 0;
  set(list: CanvasNode[]) {
    for (const n of list) this.nodes.set(n.id, n);
    this.changed = list.map((n) => n.id);
    this.v++;
    for (const f of this.fns) f();
  }
  clear() {
    if (!this.nodes.size) return;
    this.changed = [...this.nodes.keys()];
    this.nodes = new Map();
    this.v++;
    for (const f of this.fns) f();
  }
  subscribe = (f: () => void) => {
    this.fns.add(f);
    return () => {
      this.fns.delete(f);
    };
  };
  version = () => this.v;
}

interface Props {
  scene: Scene;
  camera: Camera;
  renderer: Renderer | null;
  stash: Stash;
  /** Changes whenever the document does (re-render trigger). */
  docVersion: unknown;
  edges: CanvasEdge[];
  live: Map<string, NodeSummary>;
  sel: Set<string>;
  editing: string | null;
  editingEdge: string | null;
  selectedEdge: CanvasEdge | null;
  onStep: (node: CanvasNode, side: typeof SIDES[number]) => void;
  /** The single selected item that shows handles, if any. */
  handlesFor: string | null;
  voting: boolean;
  threads: CommentThread[];
  activeThread: string | null;
  commentsOpen: boolean;
  me: string;
  onCommitText: (id: string, text: string | null) => void;
  onCommitCells: (id: string, cells: string[][]) => void;
  onOpen: (reference: string) => void;
  onReact: (id: string, key: string) => void;
  onFocusThread: (t: CommentThread) => void;
  onEdgeLabel: (id: string, label: string) => void;
}

const lineEnds = (n: CanvasNode): Point[] => {
  const pts = n.points;
  if (!pts?.length) return [];
  const f = pts[0];
  const l = pts[pts.length - 1];
  return [
    { x: n.x + f[0], y: n.y + f[1] },
    { x: n.x + l[0], y: n.y + l[1] },
  ];
};

/** The world rectangle the layer renders for: the viewport plus half a viewport around it. */
function areaFor(camera: Camera): { box: Box; k: number } {
  const v = camera.view;
  const w = camera.w / v.k;
  const h = camera.h / v.k;
  return { box: { x: -v.x / v.k - w / 2, y: -v.y / v.k - h / 2, width: w * 2, height: h * 2 }, k: v.k };
}

export const ActiveLayer = memo(function ActiveLayer(p: Props) {
  const { scene, camera, stash } = p;
  const [area, setArea] = useState(() => areaFor(camera));
  // Re-render for a drag only when it moves something this layer shows.
  const [, force] = useReducer((x: number) => x + 1, 0);
  const relevant = useRef(new Set<string>());
  useEffect(
    () =>
      stash.subscribe(() => {
        if (stash.changed.some((id) => relevant.current.has(id))) force();
      }),
    [stash],
  );

  // Re-render when the viewport leaves the area or the zoom changes by more than 25 %.
  useEffect(
    () =>
      camera.onFrame((v) => {
        const vx = -v.x / v.k;
        const vy = -v.y / v.k;
        const b = area.box;
        const inside = vx >= b.x && vy >= b.y && vx + camera.w / v.k <= b.x + b.width && vy + camera.h / v.k <= b.y + b.height;
        const r = v.k / area.k;
        if (!inside || r > 1.25 || r < 0.8) setArea(areaFor(camera));
      }),
    [camera, area],
  );
  useEffect(() => camera.onSettle(() => setArea(areaFor(camera))), [camera]);

  const k = area.k;
  const nodeOf = (id: string) => stash.nodes.get(id) ?? scene.byId.get(id);
  const inArea = scene.query(area.box);
  // Live DOM items: the edited one, then readable rich items nearest the centre.
  const centre = { x: area.box.x + area.box.width / 2, y: area.box.y + area.box.height / 2 };
  const rich = inArea
    .filter((n) => isRich(n) && Math.min(n.width, n.height) * k >= DOM_MIN_PX)
    .sort((a, b) => Math.hypot(a.x - centre.x, a.y - centre.y) - Math.hypot(b.x - centre.x, b.y - centre.y))
    .slice(0, DOM_BUDGET);
  const domIds = new Set(rich.map((n) => n.id));
  if (p.editing && scene.byId.has(p.editing)) domIds.add(p.editing);
  const domNodes = [...domIds].map((id) => nodeOf(id)).filter((n): n is CanvasNode => !!n);
  // Frames first, as on the canvas.
  domNodes.sort((a, b) => (scene.z.get(a.id) ?? 0) - (scene.z.get(b.id) ?? 0));
  const key = [...domIds].sort().join("|");

  useLayoutEffect(() => {
    if (!p.renderer) return;
    p.renderer.overlay.dom = new Set(domIds);
    if (p.editingEdge) p.renderer.overlay.dom.add(p.editingEdge);
    camera.invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, p.renderer, p.editingEdge, camera]);

  const single = p.handlesFor ? nodeOf(p.handlesFor) ?? null : null;
  const rel = new Set(domIds);
  if (p.handlesFor) rel.add(p.handlesFor);
  for (const n of inArea) if (n.reactions) rel.add(n.id);
  for (const t of p.threads) if (t.target && !t.resolved) rel.add(t.target);
  for (const e of p.edges) if (e.id === p.editingEdge) rel.add(e.fromNode).add(e.toNode);
  relevant.current = rel;
  const editingEdge = p.editingEdge ? p.edges.find((e) => e.id === p.editingEdge) : undefined;
  const edgeMid = (() => {
    if (!editingEdge) return null;
    const a = nodeOf(editingEdge.fromNode);
    const b = nodeOf(editingEdge.toNode);
    return a && b ? edgePath(a, b, editingEdge).mid : null;
  })();
  const inv = "scale(var(--inv-k, 1))";

  return (
    <>
      {domNodes.map((n) => (
        <BoardNode
          key={n.id}
          node={n}
          selected={p.sel.has(n.id)}
          editing={p.editing === n.id}
          live={n.node_ref ? p.live.get(n.node_ref) ?? null : null}
          voting={n.type === "group" ? false : p.voting}
          onCommitText={p.onCommitText}
          onCommitCells={p.onCommitCells}
          onOpen={p.onOpen}
        />
      ))}
      {editingEdge && edgeMid && (
        <div className="absolute" style={{ left: edgeMid.x, top: edgeMid.y, width: 160, height: 28, transform: `translate(-50%, -50%) ${inv}` }}>
          <EdgeLabelEditor initial={editingEdge.label ?? ""} onDone={(label) => p.onEdgeLabel(editingEdge.id, label)} />
        </div>
      )}
      {p.selectedEdge && !editingEdge && (["from", "to"] as const).map(end => {
        const edge = p.selectedEdge!;
        const a = nodeOf(edge.fromNode), b = nodeOf(edge.toNode);
        if (!a || !b) return null;
        const pt = edgePath(a, b, edge)[end];
        return <span key={end} data-handle={end} data-edge={edge.id}
          title={`Drag connector ${end === "from" ? "start" : "end"} to another shape`}
          className="absolute grid size-7 cursor-crosshair place-items-center"
          style={{ left: pt.x, top: pt.y, transform: `translate(-50%, -50%) ${inv}` }}>
          <span className="size-3 rounded-full border-2 border-signal bg-carbon" />
        </span>;
      })}
      {single && (
        <>
          {single.type === "line" &&
            lineEnds(single).map((pt, i) => (
              <span
                key={i}
                data-handle={`end${i}`}
                data-node={single.id}
                title="Drag the end onto an item to attach it"
                className="absolute size-2.5 cursor-move rounded-full border border-signal bg-void hover:bg-signal"
                style={{ left: pt.x, top: pt.y, transform: `translate(-50%, -50%) ${inv}` }}
              />
            ))}
          {single.type !== "group" &&
            single.type !== "line" &&
            SIDES.map((s) => {
              const a = anchor(single, s);
              return (
                <button type="button"
                  key={s} data-handle={s} data-node={single.id}
                  aria-label={`Add step ${s}`}
                  title={`Add ${single.shape === "decision" && (s === "right" || s === "bottom") ? (s === "right" ? "Yes branch" : "No branch") : "step"} ${s} · drag to connect`}
                  onClick={e => { if (e.detail === 0) p.onStep(single, s); }}
                  className="absolute grid size-7 cursor-crosshair place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-signal"
                  style={{ left: a.x, top: a.y, transform: `translate(-50%, -50%) ${inv}` }}>
                  <span className="grid size-4 place-items-center rounded-full border border-signal bg-carbon font-mono text-[13px] leading-none text-signal">+</span>
                </button>
              );
            })}
          {single.type !== "line" &&
            (() => {
              const br = corners(single)[2];
              return (
                <span
                  data-handle="resize"
                  data-node={single.id}
                  className="absolute size-2 cursor-nwse-resize bg-bone hover:bg-signal"
                  style={{ left: br.x, top: br.y, transform: `translate(-50%, -50%) ${inv} rotate(${rotationOf(single)}deg)` }}
                />
              );
            })()}
          {single.type !== "line" &&
            single.type !== "group" &&
            single.type !== "ink" &&
            (() => {
              const c = centerOf(single);
              // 28 screen px above the item (at the zoom the layer was rendered for).
              const top = rotatePoint({ x: c.x, y: single.y - 28 / k }, c, rotationOf(single));
              return (
                <span
                  data-handle="rotate"
                  data-node={single.id}
                  title={kbd("Drag to rotate · ⇧ snaps to 15°")}
                  className="absolute size-2.5 cursor-grab rounded-full border border-bone bg-void hover:bg-bone"
                  style={{ left: top.x, top: top.y, transform: `translate(-50%, -50%) ${inv}` }}
                />
              );
            })()}
        </>
      )}
      {k >= 0.3 &&
        inArea.map((n0) => {
          if (!n0.reactions) return null;
          const n = nodeOf(n0.id) ?? n0;
          const rs = reactionsOf(n);
          if (!rs.length) return null;
          const b = nodeBox(n);
          return (
            <div
              key={`r-${n.id}`}
              className="absolute flex origin-top-left gap-px"
              style={{ left: b.x, top: b.y + b.height + 6, transform: "scale(var(--inv-k1, 1))" }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {rs.map(([key, who]) => {
                const mine = who.includes(p.me);
                return (
                  <button
                    key={key}
                    title={`${REACTIONS.find((x) => x.key === key)?.label}: ${who.join(", ")}`}
                    onClick={() => p.onReact(n.id, key)}
                    className={`flex h-[22px] items-center gap-1.5 border px-1.5 font-mono text-[11px] ${mine ? "border-edge bg-graphite text-bone" : "border-line bg-carbon text-steel hover:text-bone"}`}
                  >
                    <span>{REACTIONS.find((x) => x.key === key)?.glyph ?? key}</span>
                    <span>{who.length}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      {p.threads.map((t) => {
        if (t.resolved) return null;
        const n = t.target ? nodeOf(t.target) : null;
        const ed = t.target && !n ? p.edges.find((x) => x.id === t.target) : null;
        let at: Point | null = null;
        if (n) {
          const b = nodeBox(n);
          at = { x: b.x + b.width, y: b.y };
        } else if (ed) {
          const a = nodeOf(ed.fromNode);
          const b = nodeOf(ed.toNode);
          if (a && b) at = edgePath(a, b, ed).mid;
        } else if (!t.target) at = { x: t.x ?? 0, y: t.y ?? 0 };
        const b = area.box;
        if (!at || at.x < b.x || at.y < b.y || at.x > b.x + b.width || at.y > b.y + b.height) return null;
        const count = 1 + (t.replies?.length ?? 0);
        return (
          <button
            key={t.id}
            data-comment={t.id}
            title={`${t.author}: ${t.text}`}
            aria-label={`Comment by ${t.author}, ${count} message${count === 1 ? "" : "s"}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              p.onFocusThread(t);
            }}
            className={`absolute flex h-5 min-w-5 items-center justify-center rounded-[2px] rounded-bl-none border px-1 font-mono text-[11px] ${p.activeThread === t.id && p.commentsOpen ? "border-signal bg-graphite text-bone" : "border-edge bg-graphite text-bone hover:border-signal"}`}
            style={{ left: `calc(${at.x}px - 2px * var(--inv-k, 1))`, top: `calc(${at.y}px - 20px * var(--inv-k, 1))`, transform: inv, transformOrigin: "0 100%" }}
          >
            {count}
          </button>
        );
      })}
    </>
  );
});

function EdgeLabelEditor({ initial, onDone }: { initial: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(v.trim());
  };
  return (
    <input
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={finish}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish();
        if (e.key === "Escape") { done.current = true; onDone(initial); }
      }}
      placeholder="Label"
      aria-label="Connector label"
      className="h-full w-full border border-signal bg-void px-2 text-center text-[12px] text-bone outline-none"
    />
  );
}
