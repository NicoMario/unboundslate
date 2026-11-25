// The interactive infinite canvas on a `.canvas.json` board.
//
// Tools: V select, H hand, S sticky, T text, R shape (palette), L line /
// connector, P pen, F frame, B table, I icon, image, templates, K live card.
// Pointer: drag nodes (frames carry their contents, smart guides align them),
// drag the corner to resize, drag a side dot to connect (it snaps to the
// side of the item under the pointer), click a side dot to add the next
// process step beside it, drag empty space to box-select, Space-drag /
// two-finger scroll to pan, pinch or ⌘-scroll to zoom. Double-click edits
// text or table cells (or creates a sticky on empty space).
// Keys: Tab child, ⏎ sibling (mindmap), ⌫ delete, ⌘Z / ⇧⌘Z, ⌘C / ⌘X / ⌘V,
// ⌘D duplicate, ⌘A all, ⌘] / ⌘[ front / back, ⌘L lock, arrows nudge,
// 0 fit, + − zoom. Images: paste, drop or the Image tool.
// Every change is saved (debounced) through `save_board`, which recomputes
// what agents read; the right column shows it live.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, inTauri, type BoardDoc, type CanvasDoc, type CanvasEdge, type CanvasNode, type Dash, type NodeSummary, type Side } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, Telemetry } from "../components/ui";
import { BoardNode, dashArray } from "./BoardNode";
import { DRAG_MIME, IconPalette, ShapePalette, TemplatePalette } from "./Library";
import { StyleBar } from "./StyleBar";
import { shapeDef } from "./shapes";
import { TEMPLATES } from "./templates";
import {
  PRESETS,
  SIDES,
  alignGuides,
  anchor,
  besideSlot,
  bounds,
  colorOf,
  contains,
  duplicate,
  edgePath,
  facingSides,
  fitView,
  frameMembers,
  frameOrder,
  History,
  intersects,
  mindmapSlot,
  nearestSide,
  newId,
  removeNodes,
  snap,
  toWorld,
  visibleRect,
  zoomAt,
  type Box,
  type Point,
  type View,
} from "./model";

type Tool = "select" | "hand" | "sticky" | "text" | "frame" | "shape" | "line" | "pen" | "table" | "icon";
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "select", label: "Select", key: "V" },
  { id: "hand", label: "Hand", key: "H" },
  { id: "sticky", label: "Sticky", key: "S" },
  { id: "text", label: "Text", key: "T" },
  { id: "line", label: "Line", key: "L" },
  { id: "pen", label: "Pen", key: "P" },
  { id: "frame", label: "Frame", key: "F" },
  { id: "table", label: "Table", key: "B" },
];
type Placeable = "sticky" | "text" | "frame" | "shape" | "table" | "icon";
const SIZES: Record<Exclude<Placeable, "shape">, [number, number]> = { sticky: [208, 144], text: [280, 72], frame: [560, 360], table: [480, 160], icon: [96, 112] };
type Panel = "shapes" | "icons" | "templates" | null;

type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "move"; start: Point; orig: Map<string, Point>; before: CanvasDoc; moved: boolean }
  | { kind: "resize"; id: string; start: Point; w: number; h: number; before: CanvasDoc }
  | { kind: "box"; start: Point; now: Point; add: boolean }
  | { kind: "connect"; from: string; side: Side; start: Point; now: Point }
  | { kind: "line"; start: Point; now: Point; from: string | null; fromSide?: Side }
  | { kind: "lineEnd"; id: string; end: 0 | 1; before: CanvasDoc }
  | { kind: "ink"; points: Point[] };

interface Props {
  board: BoardDoc;
  live: Map<string, NodeSummary>;
  onSaved: (b: BoardDoc) => void;
  onOpen: (reference: string) => void;
  /** Show the "What agents read" column (off when embedded in a page). */
  aside?: boolean;
}

const GUIDE_TOL = 6;

/** Snap `p` to the nearest side anchor of an item it is over (magnetic ends). */
function magnet(nodes: CanvasNode[], p: Point, skip: string | null, k: number): { p: Point; node: CanvasNode | null; side: Side | null } {
  const m = 24 / k;
  const hit = nodes
    .filter((n) => n.id !== skip && n.type !== "group" && n.type !== "line" && n.type !== "ink" && p.x >= n.x - m && p.x <= n.x + n.width + m && p.y >= n.y - m && p.y <= n.y + n.height + m)
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];
  if (!hit) return { p, node: null, side: null };
  const side = nearestSide(hit, p);
  return { p: anchor(hit, side), node: hit, side };
}

/** A free line from two world points, with points relative to its box. */
function lineNode(id: string, a: Point, b: Point, extra: Partial<CanvasNode> = {}): CanvasNode {
  const pad = 4;
  const x = Math.min(a.x, b.x) - pad;
  const y = Math.min(a.y, b.y) - pad;
  return {
    id,
    type: "line",
    x,
    y,
    width: Math.max(8, Math.abs(b.x - a.x) + 2 * pad),
    height: Math.max(8, Math.abs(b.y - a.y) + 2 * pad),
    points: [
      [Math.round((a.x - x) * 10) / 10, Math.round((a.y - y) * 10) / 10],
      [Math.round((b.x - x) * 10) / 10, Math.round((b.y - y) * 10) / 10],
    ],
    toEnd: "arrow",
    ...extra,
  };
}

function lineEnds(n: CanvasNode): [Point, Point] | null {
  const pts = n.points;
  if (!pts?.length) return null;
  const f = pts[0];
  const l = pts[pts.length - 1];
  return [
    { x: n.x + f[0], y: n.y + f[1] },
    { x: n.x + l[0], y: n.y + l[1] },
  ];
}

/** Angle snap to 45° steps (Shift while drawing a line). */
function snap45(a: Point, b: Point): Point {
  const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
}

async function fileToBase64(f: Blob): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

function imageSize(url: string): Promise<[number, number]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve([img.naturalWidth || 480, img.naturalHeight || 320]);
    img.onerror = () => resolve([480, 320]);
    img.src = url;
  });
}

export function BoardEditor({ board, live, onSaved, onOpen, aside = true }: Props) {
  const { notify, setError, pushUndo } = useSlate();
  const vaultPath = useSlate((s) => s.info?.vault_path ?? "");
  const [doc, setDoc] = useState<CanvasDoc>(board.canvas);
  const [topology, setTopology] = useState(board.topology);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [edgeSel, setEdgeSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [shapeKind, setShapeKind] = useState("rect");
  const [iconName, setIconName] = useState("database");
  const [pen, setPen] = useState<{ color: string; width: number; dash: Dash }>({ color: "", width: 2, dash: "solid" });
  const [panel, setPanel] = useState<Panel>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [guides, setGuides] = useState<{ xs: number[]; ys: number[] }>({ xs: [], ys: [] });
  const [voting, setVoting] = useState(false);
  const [privateMode, setPrivateMode] = useState(false);
  const [present, setPresent] = useState<number | null>(null);
  const [timer, setTimer] = useState<{ ends: number; total: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [cardQuery, setCardQuery] = useState<string | null>(null);
  const [saving, setSaving] = useState<"saved" | "dirty" | "saving">("saved");
  const [readAs, setReadAs] = useState<"markdown" | "mermaid">("markdown");
  const [barW, setBarW] = useState(560);
  const barRef = useRef<HTMLDivElement>(null);

  const root = useRef<HTMLDivElement>(null);
  const history = useRef(new History());
  const lastSaved = useRef(JSON.stringify(board.canvas));
  const saveTimer = useRef<number | undefined>(undefined);
  const space = useRef(false);
  const fitted = useRef(false);
  const clip = useRef<{ text: string; nodes: CanvasNode[]; edges: CanvasEdge[] } | null>(null);
  /** Last pointer position over the board (world): pastes land there. */
  const pointer = useRef<Point | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const viewRef = useRef(view);
  viewRef.current = view;

  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const taken = () => new Set([...docRef.current.nodes.map((n) => n.id), ...docRef.current.edges.map((e) => e.id)]);

  // ---- persistence -------------------------------------------------------

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    const current = docRef.current;
    const text = JSON.stringify(current);
    if (text === lastSaved.current) return;
    setSaving("saving");
    try {
      const saved = await api.saveBoard(board.path, current);
      lastSaved.current = text;
      setTopology(saved.topology);
      onSaved(saved);
      setSaving(JSON.stringify(docRef.current) === text ? "saved" : "dirty");
    } catch (e) {
      setSaving("dirty");
      setError(errorMessage(e));
    }
  }, [board.path, onSaved, setError]);

  /** Apply a change: record the state before it for undo, then save soon. */
  const commit = useCallback(
    (next: CanvasDoc, before: CanvasDoc = docRef.current) => {
      history.current.push(before);
      setDoc(next);
      docRef.current = next;
      setSaving("dirty");
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flush(), 500);
    },
    [flush],
  );

  useEffect(() => () => void flush(), [flush]);

  // External change (agent, file edit, Doc → Canvas): take it when we have no unsaved edits.
  useEffect(() => {
    const incoming = JSON.stringify(board.canvas);
    if (incoming === lastSaved.current) {
      setTopology(board.topology);
      return;
    }
    if (JSON.stringify(docRef.current) !== lastSaved.current) return;
    lastSaved.current = incoming;
    setDoc(board.canvas);
    setTopology(board.topology);
  }, [board]);

  const refocus = () => window.setTimeout(() => root.current?.focus({ preventScroll: true }), 0);

  // The canvas takes the keyboard when it opens, so V S T L ... work at once.
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  // ---- viewport ---------------------------------------------------------

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
      if (!fitted.current && el.clientWidth > 0) {
        fitted.current = true;
        setView(fitView(bounds(docRef.current.nodes), el.clientWidth, el.clientHeight));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const screen = (e: { clientX: number; clientY: number }) => {
    const r = root.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const world = (e: { clientX: number; clientY: number }) => {
    const s = screen(e);
    return toWorld(viewRef.current, s.x, s.y);
  };
  const fit = (nodes: CanvasNode[] = doc.nodes) => setView(fitView(bounds(nodes), size.w, size.h));
  const centre = () => toWorld(viewRef.current, size.w / 2, size.h / 2);
  const pasteAt = () => pointer.current ?? centre();

  // Wheel: pan, pinch / ⌘ zooms. Native listener so preventDefault works.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01)));
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ---- creation ---------------------------------------------------------

  const createNode = (type: Placeable, at: Point, extra: Partial<CanvasNode> = {}): CanvasNode => {
    const [w, h] = type === "shape" ? shapeDef((extra.shape as string) ?? shapeKind).size : SIZES[type];
    const id = newId(type === "frame" ? "frame" : type, taken());
    const base: CanvasNode = { id, type: type === "frame" ? "group" : type, x: snap(at.x - w / 2), y: snap(at.y - h / 2), width: w, height: h };
    if (type === "frame") base.label = "Frame";
    if (type === "shape") base.shape = shapeKind;
    if (type === "icon") base.icon = iconName;
    if (type === "table")
      base.cells = [
        ["Column 1", "Column 2", "Column 3"],
        ["", "", ""],
        ["", "", ""],
      ];
    if (type === "sticky") {
      base.color = "3";
      if (privateMode) base.hidden = true;
    }
    return { ...base, ...extra };
  };

  const addNodes = (nodes: CanvasNode[], edges: CanvasEdge[] = [], edit?: string, base: CanvasDoc = docRef.current) => {
    // Frames go first so they stay behind what they contain.
    const frames = nodes.filter((n) => n.type === "group");
    const rest = nodes.filter((n) => n.type !== "group");
    commit({ ...base, nodes: [...frames, ...base.nodes, ...rest], edges: [...base.edges, ...edges] });
    setSel(new Set(nodes.map((n) => n.id)));
    setEdgeSel(null);
    if (edit) setEditing(edit);
  };

  const mindmap = (mode: "child" | "sibling") => {
    const [id] = [...sel];
    const node = id ? byId.get(id) : null;
    if (!node || node.type === "group") return;
    const slot = mindmapSlot(doc, node, mode);
    const t = node.type === "shape" || node.type === "text" ? node.type : "sticky";
    const created = createNode(t, { x: slot.box.x + slot.box.width / 2, y: slot.box.y + slot.box.height / 2 }, {
      width: slot.box.width,
      height: slot.box.height,
      color: node.color,
      shape: node.shape,
      style: node.style,
      text: "",
    });
    created.x = slot.box.x;
    created.y = slot.box.y;
    const edges: CanvasEdge[] = slot.parent ? [{ id: newId("edge", taken()), fromNode: slot.parent, fromSide: "right", toNode: created.id, toSide: "left" }] : [];
    addNodes([created], edges, created.id);
  };

  /** Next process step: a copy of `src` beside it on `side`, connected. */
  const stepBeside = (src: CanvasNode, side: Side) => {
    // The next free spot in that direction (not on top of another item).
    let slot = besideSlot(src, side);
    for (let i = 0; i < 12 && doc.nodes.some((n) => n.type !== "group" && n.type !== "line" && intersects({ x: slot.x - 8, y: slot.y - 8, width: slot.width + 16, height: slot.height + 16 }, n)); i++) {
      const across = side === "left" || side === "right" ? { x: 0, y: slot.height + 48 } : { x: slot.width + 48, y: 0 };
      slot = { ...slot, x: snap(slot.x + across.x), y: snap(slot.y + across.y) };
    }
    const t: Placeable = src.type === "shape" || src.type === "text" || src.type === "icon" ? src.type : "sticky";
    const created = createNode(t, { x: 0, y: 0 }, { ...slot, color: src.color, shape: src.shape, icon: src.icon, style: src.style, text: "" });
    const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
    const style = doc.edges.find((e) => e.fromNode === src.id || e.toNode === src.id)?.style;
    addNodes([created], [{ id: newId("edge", taken()), fromNode: src.id, fromSide: side, toNode: created.id, toSide: opposite[side], style }], created.id);
  };

  const insertTemplate = (id: string) => {
    setPanel(null);
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    const ids = taken();
    const r = t.build(0, 0, (p) => {
      const n = newId(p, ids);
      ids.add(n);
      return n;
    });
    const b = bounds(r.nodes)!;
    // Into free space: right of what is on the board, else the view centre.
    const all = bounds(docRef.current.nodes);
    const c = centre();
    const dx = all ? snap(all.x + all.width + 160 - b.x) : snap(c.x - b.x - b.width / 2);
    const dy = all ? snap(all.y - b.y) : snap(c.y - b.y - b.height / 2);
    const nodes = r.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
    addNodes(nodes, r.edges);
    setView(fitView(bounds(nodes), size.w, size.h, 64, 1));
    refocus();
  };

  const placeImage = useCallback(
    async (rel: string, at?: Point) => {
      const url = (globalThis as { __US_ASSET_URL__?: (p: string) => string }).__US_ASSET_URL__?.(rel) ?? (await import("../lib/api")).assetUrl(vaultPath, rel);
      const [w0, h0] = await imageSize(url);
      const k = Math.min(1, 480 / Math.max(w0, h0));
      const w = Math.max(48, Math.round(w0 * k));
      const h = Math.max(48, Math.round(h0 * k));
      const p = at ?? toWorld(viewRef.current, size.w / 2, size.h / 2);
      const node: CanvasNode = { id: newId("image", taken()), type: "file", file: rel, x: snap(p.x - w / 2), y: snap(p.y - h / 2), width: w, height: h };
      addNodes([node]);
      notify("Image added. Its text is read and indexed for search and agents.");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vaultPath, size.w, size.h, notify],
  );

  const importFiles = async (files: File[], at?: Point) => {
    for (const f of files.filter((x) => /^image\//.test(x.type) || /\.(png|jpe?g|gif|webp|svg|heic)$/i.test(x.name))) {
      try {
        const rel = await api.saveAssetBytes(f.name || "pasted.png", await fileToBase64(f));
        await placeImage(rel, at);
      } catch (e) {
        setError(errorMessage(e));
      }
    }
  };

  const pickImage = async () => {
    if (!inTauri) return setError("Choosing files needs the desktop app; paste or drop an image instead.");
    try {
      const picked = await open({ multiple: true, filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "heic"] }] });
      for (const p of Array.isArray(picked) ? picked : picked ? [picked] : []) await placeImage(await api.importAsset(p));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  // Files dropped from Finder arrive as paths in the desktop app.
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      off = await getCurrentWebview().onDragDropEvent(async (ev) => {
        if (ev.payload.type !== "drop" || !root.current) return;
        const dpr = window.devicePixelRatio || 1;
        const r = root.current.getBoundingClientRect();
        const cx = ev.payload.position.x / dpr;
        const cy = ev.payload.position.y / dpr;
        if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return;
        const at = toWorld(viewRef.current, cx - r.left, cy - r.top);
        for (const p of ev.payload.paths) {
          try {
            await placeImage(await api.importAsset(p), at);
          } catch (e) {
            setError(errorMessage(e));
          }
        }
      });
    });
    return () => off?.();
  }, [placeImage, setError]);

  // ---- pointer ----------------------------------------------------------

  const onPointerDown = (e: RPE<HTMLDivElement>) => {
    if (editing || editingEdge) return;
    setPanel(null);
    root.current?.focus();
    const target = e.target as HTMLElement;
    const p = world(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (e.button === 1 || space.current || tool === "hand") {
      setGesture({ kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
      return;
    }
    const handle = target.closest<HTMLElement>("[data-handle]");
    if (handle) {
      const id = handle.dataset.node!;
      const h = handle.dataset.handle!;
      if (h === "resize") {
        const n = byId.get(id)!;
        setGesture({ kind: "resize", id, start: p, w: n.width, h: n.height, before: doc });
      } else if (h === "end0" || h === "end1") setGesture({ kind: "lineEnd", id, end: h === "end0" ? 0 : 1, before: doc });
      else setGesture({ kind: "connect", from: id, side: h as Side, start: p, now: p });
      return;
    }
    if (tool === "pen") {
      setGesture({ kind: "ink", points: [p] });
      return;
    }
    if (tool === "line") {
      const m = magnet(doc.nodes, p, null, view.k);
      setGesture({ kind: "line", start: m.node ? m.p : p, now: p, from: m.node?.id ?? null, fromSide: m.side ?? undefined });
      return;
    }
    if (tool !== "select") {
      const n = createNode(tool, p);
      addNodes([n], [], n.type === "group" || n.type === "table" ? undefined : n.id);
      if (!e.shiftKey) setTool("select");
      return;
    }
    const edgeEl = target.closest<SVGElement>("[data-edge]");
    if (edgeEl) {
      setEdgeSel(edgeEl.dataset.edge!);
      setSel(new Set());
      return;
    }
    const nodeEl = target.closest<HTMLElement | SVGElement>("[data-id]");
    if (nodeEl) {
      const id = (nodeEl as HTMLElement).dataset.id!;
      const n = byId.get(id);
      if (voting && n?.type === "sticky") {
        const votes = Math.max(0, (n.votes ?? 0) + (e.altKey ? -1 : 1));
        commit({ ...doc, nodes: doc.nodes.map((x) => (x.id === id ? { ...x, votes: votes || undefined } : x)) });
        return;
      }
      let next = sel;
      if (e.shiftKey) {
        next = new Set(sel);
        if (next.has(id)) next.delete(id);
        else next.add(id);
      } else if (!sel.has(id)) next = new Set([id]);
      setSel(next);
      setEdgeSel(null);
      // Frames carry what sits inside them; locked items stay put.
      const moving = new Set([...next].filter((m) => !byId.get(m)?.locked));
      for (const m of [...moving]) for (const c of frameMembers(doc.nodes, m)) if (!byId.get(c)?.locked) moving.add(c);
      const orig = new Map<string, Point>();
      for (const m of moving) {
        const x = byId.get(m);
        if (x) orig.set(m, { x: x.x, y: x.y });
      }
      if (orig.size) setGesture({ kind: "move", start: p, orig, before: doc, moved: false });
      return;
    }
    setEdgeSel(null);
    if (!e.shiftKey) setSel(new Set());
    setGesture({ kind: "box", start: p, now: p, add: e.shiftKey });
  };

  const onPointerMove = (e: RPE<HTMLDivElement>) => {
    const g = gesture;
    pointer.current = world(e);
    if (!g) return;
    const p = world(e);
    if (g.kind === "pan") setView({ ...view, x: g.vx + e.clientX - g.sx, y: g.vy + e.clientY - g.sy });
    else if (g.kind === "move") {
      let dx = snap(p.x - g.start.x);
      let dy = snap(p.y - g.start.y);
      if (!dx && !dy && !g.moved) return;
      if (!g.moved) setGesture({ ...g, moved: true });
      // Smart guides: line up with what is around (not with what moves).
      const moved = [...g.orig.entries()].map(([id, o]) => {
        const n = byId.get(id)!;
        return { x: o.x + dx, y: o.y + dy, width: n.width, height: n.height };
      });
      const box = bounds(moved);
      if (box && !e.altKey) {
        const vis = visibleRect(view, size.w, size.h, 0);
        const others = doc.nodes.filter((n) => !g.orig.has(n.id) && n.type !== "line" && n.type !== "ink" && intersects(vis, n));
        const gd = alignGuides(box, others, GUIDE_TOL / view.k);
        dx += gd.dx;
        dy += gd.dy;
        setGuides({ xs: gd.xs, ys: gd.ys });
      }
      setDoc((d) => ({ ...d, nodes: d.nodes.map((n) => (g.orig.has(n.id) ? { ...n, x: g.orig.get(n.id)!.x + dx, y: g.orig.get(n.id)!.y + dy } : n)) }));
    } else if (g.kind === "resize") {
      const w = Math.max(32, snap(g.w + p.x - g.start.x));
      const h = Math.max(24, snap(g.h + p.y - g.start.y));
      setDoc((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === g.id ? { ...n, width: w, height: h } : n)) }));
    } else if (g.kind === "box" || g.kind === "connect") setGesture({ ...g, now: p });
    else if (g.kind === "line") setGesture({ ...g, now: e.shiftKey ? snap45(g.start, p) : p });
    else if (g.kind === "lineEnd") {
      const n = byId.get(g.id);
      const ends = n && lineEnds(n);
      if (!n || !ends) return;
      const m = magnet(doc.nodes, p, null, view.k);
      const q = m.node ? m.p : p;
      const [a, b] = g.end === 0 ? [q, ends[1]] : [ends[0], q];
      setDoc((d) => ({
        ...d,
        nodes: d.nodes.map((x) => {
          if (x.id !== g.id) return x;
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { x: _x, y: _y, width: _w, height: _h, points: _p, ...rest } = x;
          return lineNode(x.id, a, b, rest);
        }),
      }));
    } else if (g.kind === "ink") {
      const last = g.points[g.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5 / view.k) setGesture({ ...g, points: [...g.points, p] });
    }
  };

  const hitNode = (p: Point, exclude?: string): CanvasNode | null => {
    const hits = doc.nodes.filter((n) => n.id !== exclude && n.type !== "line" && p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height);
    return hits.filter((n) => n.type !== "group").pop() ?? hits.pop() ?? null;
  };

  const onPointerUp = (e: RPE<HTMLDivElement>) => {
    const g = gesture;
    setGesture(null);
    setGuides({ xs: [], ys: [] });
    if (!g) return;
    const p = world(e);
    if (g.kind === "move" && g.moved) {
      // Connectors of moved nodes re-attach to the sides that now face each other.
      const d = docRef.current;
      const pos = new Map(d.nodes.map((n) => [n.id, n]));
      const edges = d.edges.map((ed) => {
        if (!g.orig.has(ed.fromNode) && !g.orig.has(ed.toNode)) return ed;
        const a = pos.get(ed.fromNode);
        const b = pos.get(ed.toNode);
        if (!a || !b) return ed;
        const [fromSide, toSide] = facingSides(a, b);
        return { ...ed, fromSide, toSide };
      });
      commit({ ...d, edges }, g.before);
    } else if (g.kind === "resize" || g.kind === "lineEnd") commit(docRef.current, g.before);
    else if (g.kind === "box") {
      const r: Box = { x: Math.min(g.start.x, p.x), y: Math.min(g.start.y, p.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) };
      if (r.width < 4 && r.height < 4) return;
      const picked = doc.nodes.filter((n) => (n.type === "group" ? contains(r, n) && intersects(r, n) && r.width >= n.width * 0.9 : intersects(r, n))).map((n) => n.id);
      setSel(new Set([...(g.add ? sel : []), ...picked]));
    } else if (g.kind === "connect") {
      const src = byId.get(g.from)!;
      // A click (no drag) on a side dot adds the next step beside it.
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < 4 / view.k) {
        stepBeside(src, g.side);
        return;
      }
      const target = hitNode(p, g.from) ?? magnet(doc.nodes, p, g.from, view.k).node;
      const id = newId("edge", taken());
      if (target) {
        if (doc.edges.some((x) => x.fromNode === g.from && x.toNode === target.id)) return;
        commit({ ...doc, edges: [...doc.edges, { id, fromNode: g.from, fromSide: g.side, toNode: target.id, toSide: nearestSide(target, g.now) }] });
      } else {
        const t: Placeable = src.type === "shape" || src.type === "text" ? src.type : "sticky";
        const created = createNode(t, p, { color: src.color, shape: src.shape, style: src.style, text: "" });
        const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
        addNodes([created], [{ id, fromNode: g.from, fromSide: g.side, toNode: created.id, toSide: opposite[g.side] }], created.id);
      }
    } else if (g.kind === "line") {
      const end = magnet(doc.nodes, g.now, g.from, view.k);
      if (Math.hypot(g.now.x - g.start.x, g.now.y - g.start.y) < 6 / view.k) return;
      if (g.from && end.node && end.node.id !== g.from) {
        // From item to item: a real connector (stays attached when items move).
        const id = newId("edge", taken());
        commit({ ...doc, edges: [...doc.edges, { id, fromNode: g.from, fromSide: g.fromSide, toNode: end.node.id, toSide: end.side ?? undefined, style: { route: "straight" } }] });
        setEdgeSel(id);
        setSel(new Set());
      } else {
        const n = lineNode(newId("line", taken()), g.start, end.node ? end.p : g.now, { style: { strokeWidth: 1.5 } });
        addNodes([n]);
      }
      setTool("select");
    } else if (g.kind === "ink" && g.points.length > 2) {
      const b = bounds(g.points.map((q) => ({ x: q.x, y: q.y, width: 0, height: 0 })))!;
      const pad = 4;
      const path = g.points.map((q, i) => `${i ? "L" : "M"}${Math.round((q.x - b.x + pad) * 10) / 10} ${Math.round((q.y - b.y + pad) * 10) / 10}`).join(" ");
      const ink: CanvasNode = {
        id: newId("ink", taken()),
        type: "ink",
        x: b.x - pad,
        y: b.y - pad,
        width: b.width + 2 * pad,
        height: b.height + 2 * pad,
        path,
        color: pen.color || undefined,
        style: pen.width !== 2 || pen.dash !== "solid" ? { strokeWidth: pen.width, dash: pen.dash } : undefined,
      };
      commit({ ...doc, nodes: [...doc.nodes, ink] });
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    // With pointer capture the event targets the canvas; ask what is under the pointer.
    const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null) ?? (e.target as HTMLElement);
    const edgeEl = target.closest<SVGElement>("[data-edge]");
    if (edgeEl) {
      setEditingEdge(edgeEl.dataset.edge!);
      return;
    }
    const nodeEl = target.closest<HTMLElement | SVGElement>("[data-id]");
    if (nodeEl) {
      const n = byId.get((nodeEl as HTMLElement).dataset.id!);
      if (n && !n.locked && ["sticky", "text", "shape", "group", "table", "icon", "line"].includes(n.type)) setEditing(n.id);
      return;
    }
    const n = createNode("sticky", world(e), { text: "" });
    addNodes([n], [], n.id);
  };

  const commitText = (id: string, text: string) => {
    setEditing(null);
    // Keep keyboard focus on the canvas so Tab / ⏎ continue the mindmap.
    refocus();
    const n = byId.get(id);
    if (!n) return;
    const key = n.type === "group" ? "label" : "text";
    if ((n[key] ?? "") === text) return;
    commit({ ...doc, nodes: doc.nodes.map((x) => (x.id === id ? { ...x, [key]: text || undefined } : x)) });
  };

  const commitCells = (id: string, cells: string[][]) => {
    setEditing(null);
    refocus();
    const n = byId.get(id);
    if (!n || JSON.stringify(n.cells) === JSON.stringify(cells)) return;
    commit({ ...doc, nodes: doc.nodes.map((x) => (x.id === id ? { ...x, cells } : x)) });
  };

  // ---- clipboard ----------------------------------------------------------

  const copySelection = (cut: boolean) => {
    const nodes = doc.nodes.filter((n) => sel.has(n.id));
    if (!nodes.length) return;
    const ids = new Set(nodes.map((n) => n.id));
    const edges = doc.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
    // Other apps get the text of the items; the canvas keeps the items.
    const text = nodes
      .map((n) => (n.type === "table" ? (n.cells ?? []).map((r) => r.join("\t")).join("\n") : n.text ?? n.label ?? ""))
      .filter(Boolean)
      .join("\n\n");
    clip.current = { text, nodes, edges };
    void navigator.clipboard?.writeText(text).catch(() => {});
    if (cut) {
      commit(removeNodes(doc, sel));
      setSel(new Set());
    }
  };

  const pasteItems = () => {
    const c = clip.current;
    if (!c) return false;
    const ids = taken();
    const map = new Map<string, string>();
    const at = pasteAt();
    const b = bounds(c.nodes)!;
    const dx = snap(at.x - b.x - b.width / 2);
    const dy = snap(at.y - b.y - b.height / 2);
    const nodes = c.nodes.map((n) => {
      const id = newId(n.type, ids);
      ids.add(id);
      map.set(n.id, id);
      return { ...n, id, x: n.x + dx, y: n.y + dy, votes: undefined };
    });
    const edges = c.edges.map((e) => {
      const id = newId("edge", ids);
      ids.add(id);
      return { ...e, id, fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! };
    });
    addNodes(nodes, edges);
    return true;
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (editing || editingEdge || cardQuery !== null) return;
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      void importFiles(files, pasteAt());
      return;
    }
    const text = e.clipboardData.getData("text/plain");
    e.preventDefault();
    if (clip.current && text === clip.current.text) {
      pasteItems();
      return;
    }
    if (!text.trim()) return;
    // Pasted text: a table for tab-separated rows, else one sticky per paragraph.
    const lines = text.trim().split(/\r?\n/);
    const c = pasteAt();
    if (lines.length > 1 && lines.every((l) => l.includes("\t"))) {
      const cells = lines.map((l) => l.split("\t"));
      const cols = Math.max(...cells.map((r) => r.length));
      addNodes([createNode("table", c, { cells, width: Math.min(1200, cols * 160), height: Math.min(1200, cells.length * 40) })]);
      return;
    }
    const paras = text.trim().split(/\n\s*\n/).slice(0, 40);
    const created = paras.map((t, i) => createNode("sticky", { x: c.x + (i % 5) * 224, y: c.y + Math.floor(i / 5) * 160 }, { text: t.trim() }));
    addNodes(created);
  };

  // ---- keyboard ---------------------------------------------------------

  const frames = useMemo(() => frameOrder(doc.nodes), [doc.nodes]);

  const reorder = (where: "front" | "back") => {
    const picked = doc.nodes.filter((n) => sel.has(n.id));
    const rest = doc.nodes.filter((n) => !sel.has(n.id));
    commit({ ...doc, nodes: where === "front" ? [...rest, ...picked] : [...picked, ...rest] });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || editingEdge || cardQuery !== null) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (present !== null) {
      if (e.key === "ArrowRight" || e.key === " ") setPresent(Math.min(frames.length - 1, present + 1));
      else if (e.key === "ArrowLeft") setPresent(Math.max(0, present - 1));
      else if (e.key === "Escape") setPresent(null);
      e.preventDefault();
      return;
    }
    if (e.key === " ") {
      space.current = true;
      e.preventDefault();
      return;
    }
    if (mod && k === "z") {
      e.preventDefault();
      const next = e.shiftKey ? history.current.redo(doc) : history.current.undo(doc);
      if (next) {
        setDoc(next);
        docRef.current = next;
        setSaving("dirty");
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => void flush(), 500);
      }
      return;
    }
    if (mod && k === "a") {
      e.preventDefault();
      setSel(new Set(doc.nodes.map((n) => n.id)));
      return;
    }
    if (mod && (k === "c" || k === "x")) {
      if (!sel.size) return;
      e.preventDefault();
      copySelection(k === "x");
      return;
    }
    if (mod && k === "d" && sel.size) {
      e.preventDefault();
      const d = duplicate(doc, sel);
      commit(d.doc);
      setSel(new Set(d.created));
      return;
    }
    if (mod && (e.key === "]" || e.key === "[") && sel.size) {
      e.preventDefault();
      reorder(e.key === "]" ? "front" : "back");
      return;
    }
    if (mod && k === "l" && sel.size) {
      e.preventDefault();
      const lock = !doc.nodes.find((n) => sel.has(n.id))?.locked;
      commit({ ...doc, nodes: doc.nodes.map((n) => (sel.has(n.id) ? { ...n, locked: lock || undefined } : n)) });
      return;
    }
    if (mod) return;
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      if (edgeSel) {
        commit({ ...doc, edges: doc.edges.filter((x) => x.id !== edgeSel) });
        setEdgeSel(null);
      } else if (sel.size) {
        const removable = new Set([...sel].filter((id) => !byId.get(id)?.locked));
        commit(removeNodes(doc, removable));
        setSel(new Set());
      }
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      mindmap("child");
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (sel.size === 1 && e.shiftKey) setEditing([...sel][0]);
      else if (sel.size === 1) mindmap("sibling");
      return;
    }
    if (e.key === "Escape") {
      setSel(new Set());
      setEdgeSel(null);
      setTool("select");
      setPanel(null);
      return;
    }
    if (e.key.startsWith("Arrow") && sel.size) {
      e.preventDefault();
      const step = e.shiftKey ? 32 : 8;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      commit({ ...doc, nodes: doc.nodes.map((n) => (sel.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n)) });
      return;
    }
    if (k === "0") fit();
    else if (k === "+" || k === "=") setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1.2));
    else if (k === "-") setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1 / 1.2));
    else if (k === "k") setCardQuery("");
    else if (k === "r") {
      setTool("shape");
      setPanel("shapes");
    } else if (k === "i") {
      setTool("icon");
      setPanel("icons");
    } else {
      const t = TOOLS.find((x) => x.key.toLowerCase() === k);
      if (t) setTool(t.id);
    }
  };

  // Presenting zooms to one frame at a time.
  useEffect(() => {
    if (present === null) return;
    const f = frames[present];
    if (f) setView(fitView(f, size.w, size.h, 48, 2));
  }, [present, frames, size.w, size.h]);

  // Timer.
  useEffect(() => {
    if (!timer) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= timer.ends) {
        window.clearInterval(t);
        notify("Time is up");
      }
    }, 500);
    return () => window.clearInterval(t);
  }, [timer, notify]);

  // ---- derived ----------------------------------------------------------

  const visible = visibleRect(view, size.w, size.h);
  const shown = doc.nodes.filter((n) => sel.has(n.id) || intersects(visible, n));
  const groups = shown.filter((n) => n.type === "group").sort((a, b) => b.width * b.height - a.width * a.height);
  const others = shown.filter((n) => n.type !== "group");
  // Far out, text is unreadable anyway: draw plain blocks (fast with thousands of nodes).
  const lod = view.k < 0.35 && others.length > 400;
  const selNodes = useMemo(() => [...sel].map((id) => byId.get(id)).filter((n): n is CanvasNode => !!n), [sel, byId]);
  const single = selNodes.length === 1 ? selNodes[0] : null;
  const selEdge = edgeSel ? doc.edges.find((e) => e.id === edgeSel) ?? null : null;
  const hiddenCount = doc.nodes.filter((n) => n.hidden).length;
  const remaining = timer ? Math.max(0, Math.ceil((timer.ends - now) / 1000)) : 0;
  const votes = doc.nodes.filter((n) => (n.votes ?? 0) > 0).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
  const g = gesture;
  const connectTarget =
    g?.kind === "connect" ? magnet(doc.nodes, g.now, g.from, view.k) : g?.kind === "line" ? magnet(doc.nodes, g.now, g.from, view.k) : null;

  const moveToDoc = async () => {
    if (!single) return;
    try {
      await flush();
      const before = docRef.current;
      const r = await api.cardToDoc(board.path, single.id);
      lastSaved.current = JSON.stringify(r.canvas);
      history.current.push(before);
      setDoc(r.canvas);
      setTopology(r.topology);
      onSaved(r);
      pushUndo(
        {
          label: "Moved a card into the document",
          undo: async () => {
            await api.saveBoard(board.path, before);
          },
        },
        "Moved into the document as a live block",
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const liveHits = useMemo(() => {
    if (cardQuery === null) return [];
    const q = cardQuery.trim().toLowerCase();
    return [...live.values()].filter((n) => n.kind === "markdown" && (!q || n.title.toLowerCase().includes(q))).slice(0, 8);
  }, [cardQuery, live]);

  const insertCard = (n: NodeSummary) => {
    setCardQuery(null);
    refocus();
    const c = centre();
    const card: CanvasNode = { id: newId("card", taken()), type: "node_card", node_ref: n.id, x: snap(c.x - 160), y: snap(c.y - 60), width: 320, height: 120 };
    addNodes([card]);
  };

  // ---- render -----------------------------------------------------------

  const edgeColor = (e: CanvasEdge, selected: boolean) => (selected ? "#38BDF8" : colorOf(e.color) ?? "#5E6570");

  // Edges are recomputed when the board, the selection or the zoom changes,
  // not on every pan frame.
  const kBucket = Math.round(view.k * 20) / 20;
  const edgeLayer = useMemo(
    () => (
      <>
        {doc.edges.map((e) => {
          const a = byId.get(e.fromNode);
          const b = byId.get(e.toNode);
          if (!a || !b) return null;
          const geo = edgePath(a, b, e);
          const selected = edgeSel === e.id;
          const c = edgeColor(e, selected);
          const m = `url(#arr-${c.slice(1)})`;
          const w = e.style?.width ?? 1.25;
          return (
            <g key={e.id}>
              <path data-edge={e.id} d={geo.d} fill="none" stroke="transparent" strokeWidth={14 / kBucket} style={{ pointerEvents: "stroke", cursor: "pointer" }} />
              <path
                d={geo.d}
                fill="none"
                stroke={c}
                strokeWidth={w === 1.25 ? 1.25 / kBucket : w}
                strokeDasharray={dashArray(e.style?.dash, w === 1.25 ? 1.25 / kBucket : w)}
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd={(e.toEnd ?? "arrow") === "arrow" ? m : undefined}
                markerStart={e.fromEnd === "arrow" ? m : undefined}
              />
              {editingEdge === e.id ? (
                <foreignObject x={geo.mid.x - 90} y={geo.mid.y - 14} width={180} height={28} style={{ pointerEvents: "all" }}>
                  <EdgeLabelEditor
                    initial={e.label ?? ""}
                    onDone={(label) => {
                      setEditingEdge(null);
                      refocus();
                      if (label !== (e.label ?? "")) commit({ ...doc, edges: doc.edges.map((x) => (x.id === e.id ? { ...x, label: label || undefined } : x)) });
                    }}
                  />
                </foreignObject>
              ) : (
                e.label && (
                  <g data-edge={e.id} style={{ pointerEvents: "all", cursor: "pointer" }}>
                    <rect x={geo.mid.x - e.label.length * 3.4 - 8} y={geo.mid.y - 10} width={e.label.length * 6.8 + 16} height={20} fill="#050607" />
                    <text x={geo.mid.x} y={geo.mid.y + 4} textAnchor="middle" fontSize={12} fill={selected ? "#F2F3F5" : "#8A919C"} fontFamily="Geist Variable, sans-serif">
                      {e.label}
                    </text>
                  </g>
                )
              )}
            </g>
          );
        })}
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.edges, byId, edgeSel, editingEdge, kBucket],
  );

  // Screen position of the style bar: above the selection.
  const selBox = selEdge
    ? (() => {
        const a = byId.get(selEdge.fromNode);
        const b = byId.get(selEdge.toNode);
        if (!a || !b) return null;
        const m = edgePath(a, b, selEdge).mid;
        return { x: m.x, y: m.y - 24, width: 0, height: 0 };
      })()
    : bounds(selNodes);
  const showBar = tool === "select" && !editing && !g && (selEdge || selNodes.length > 0) && selBox && present === null;
  const barLeft = selBox ? Math.max(8, Math.min(size.w - barW - 8, (selBox.x + selBox.width / 2) * view.k + view.x - barW / 2)) : 0;
  const barTop = selBox ? Math.max(8, selBox.y * view.k + view.y - 56) : 0;

  const patchSelected = (patch: (n: CanvasNode) => CanvasNode) => commit({ ...doc, nodes: doc.nodes.map((n) => (sel.has(n.id) ? patch(n) : n)) });
  const patchEdge = (patch: (e: CanvasEdge) => CanvasEdge) => commit({ ...doc, edges: doc.edges.map((e) => (e.id === edgeSel ? patch(e) : e)) });

  const toolBtn = (id: Tool, label: string, key: string) => (
    <button key={id} aria-pressed={tool === id} title={`${label} (${key})`} onClick={() => setTool(id)} className={tool === id ? "text-bone" : "hover:text-bone"}>
      {label}
    </button>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative shrink-0">
        <div className="flex h-12 shrink-0 items-center gap-5 overflow-x-auto overflow-y-visible border-b border-line px-6 whitespace-nowrap text-steel [scrollbar-width:none]">
          <div role="toolbar" aria-label="Canvas tools" className="flex items-center gap-4">
            {TOOLS.slice(0, 4).map((t) => toolBtn(t.id, t.label, t.key))}
            <button
              aria-pressed={tool === "shape"}
              aria-expanded={panel === "shapes"}
              title="Shapes (R)"
              onClick={() => {
                setTool("shape");
                setPanel(panel === "shapes" ? null : "shapes");
              }}
              className={tool === "shape" ? "text-bone" : "hover:text-bone"}
            >
              Shapes ▾
            </button>
            {TOOLS.slice(4).map((t) => toolBtn(t.id, t.label, t.key))}
            <button
              aria-pressed={tool === "icon"}
              aria-expanded={panel === "icons"}
              title="Icons (I)"
              onClick={() => {
                setTool("icon");
                setPanel(panel === "icons" ? null : "icons");
              }}
              className={tool === "icon" ? "text-bone" : "hover:text-bone"}
            >
              Icons ▾
            </button>
            <button onClick={() => void pickImage()} title="Image (or paste / drop one)" className="hover:text-bone">
              Image
            </button>
            <button aria-expanded={panel === "templates"} onClick={() => setPanel(panel === "templates" ? null : "templates")} className={panel === "templates" ? "text-bone" : "hover:text-bone"}>
              Templates ▾
            </button>
            <button onClick={() => setCardQuery("")} title="Live card for a task or note (K)" className="hover:text-bone">
              Card
            </button>
          </div>
          {tool === "pen" && (
            <span className="flex items-center gap-2" aria-label="Pen">
              {["", ...Object.keys(PRESETS)].map((k) => (
                <button key={k || "default"} aria-label={k ? `Pen colour ${k}` : "Pen colour white"} onClick={() => setPen({ ...pen, color: k })} className={`size-3.5 border ${pen.color === k ? "border-bone" : "border-transparent"}`} style={{ background: k ? PRESETS[k] : "#F2F3F5" }} />
              ))}
              {[1, 2, 4, 8].map((w) => (
                <button key={w} aria-label={`Pen width ${w}`} onClick={() => setPen({ ...pen, width: w })} className={`flex h-6 w-7 items-center justify-center ${pen.width === w ? "bg-graphite" : ""}`}>
                  <span className="rounded-full bg-bone" style={{ width: Math.max(2, w), height: Math.max(2, w) }} />
                </button>
              ))}
              {(["solid", "dashed"] as const).map((d) => (
                <button key={d} aria-label={`Pen ${d}`} onClick={() => setPen({ ...pen, dash: d })} className={`px-1 text-[12px] ${pen.dash === d ? "text-bone" : "hover:text-bone"}`}>
                  {d === "solid" ? "Solid" : "Dashed"}
                </button>
              ))}
            </span>
          )}
          <span className="flex-1" />
          <button aria-pressed={voting} onClick={() => setVoting(!voting)} title="Click stickies to vote, ⌥-click to take a vote back" className={voting ? "text-bone" : "hover:text-bone"}>
            Vote
          </button>
          <button aria-pressed={privateMode} onClick={() => setPrivateMode(!privateMode)} title="New stickies stay hidden until revealed" className={privateMode ? "text-bone" : "hover:text-bone"}>
            Private
          </button>
          {hiddenCount > 0 && (
            <button onClick={() => commit({ ...doc, nodes: doc.nodes.map((n) => (n.hidden ? { ...n, hidden: undefined } : n)) })} className="text-amber hover:text-bone">
              Reveal {hiddenCount}
            </button>
          )}
          <TimerControl remaining={remaining} running={!!timer && remaining > 0} onStart={(m) => setTimer({ ends: Date.now() + m * 60_000, total: m })} onStop={() => setTimer(null)} />
          <button onClick={() => setPresent(frames.length ? 0 : null)} disabled={!frames.length} className="hover:text-bone disabled:opacity-40">
            Present
          </button>
          <button onClick={() => fit()} title="Fit (0)" className="w-12 text-right font-mono text-[12px] hover:text-bone">
            {Math.round(view.k * 100)}%
          </button>
        </div>
          {panel && (
            <div className="absolute top-12 left-6 z-30">
              {panel === "shapes" && (
                <ShapePalette
                  active={tool === "shape" ? shapeKind : null}
                  onPick={(k) => {
                    setShapeKind(k);
                    setTool("shape");
                    setPanel(null);
                    refocus();
                  }}
                />
              )}
              {panel === "icons" && (
                <IconPalette
                  active={tool === "icon" ? iconName : null}
                  onPick={(name) => {
                    setIconName(name);
                    setTool("icon");
                    setPanel(null);
                    refocus();
                  }}
                />
              )}
              {panel === "templates" && <TemplatePalette onPick={insertTemplate} />}
            </div>
          )}
        </div>

        <div
          ref={root}
          tabIndex={0}
          role="application"
          aria-label={`Canvas ${doc.title ?? ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => e.key === " " && (space.current = false)}
          onPaste={onPaste}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DRAG_MIME) || e.dataTransfer.types.includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            const p = world(e);
            const item = e.dataTransfer.getData(DRAG_MIME);
            e.preventDefault();
            if (item) {
              const it = JSON.parse(item) as { kind: "shape" | "icon"; shape?: string; icon?: string };
              const n = it.kind === "shape" ? createNode("shape", p, { shape: it.shape, ...(() => { const [w, h] = shapeDef(it.shape).size; return { width: w, height: h, x: snap(p.x - w / 2), y: snap(p.y - h / 2) }; })() }) : createNode("icon", p, { icon: it.icon });
              addNodes([n], [], n.type === "shape" ? n.id : undefined);
              setPanel(null);
            } else if (e.dataTransfer.files.length) void importFiles([...e.dataTransfer.files], p);
          }}
          className="field focus-line relative min-h-0 flex-1 touch-none overflow-hidden outline-none select-none"
          style={{
            cursor: g?.kind === "pan" ? "grabbing" : space.current || tool === "hand" ? "grab" : tool === "select" ? "default" : "crosshair",
            backgroundPosition: `${view.x}px ${view.y}px`,
            backgroundSize: `${40 * view.k}px ${40 * view.k}px`,
          }}
        >
          <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            {groups.map((n) => (
              <BoardNode key={n.id} node={n} selected={sel.has(n.id)} editing={editing === n.id} live={null} voting={false} onCommitText={commitText} onCommitCells={commitCells} onOpen={onOpen} />
            ))}
            <svg className="pointer-events-none absolute top-0 left-0 overflow-visible" width={1} height={1}>
              <defs>
                {[...new Set(["#5E6570", "#38BDF8", ...Object.values(PRESETS)])].map((c) => (
                  <marker key={c} id={`arr-${c.slice(1)}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                    <path d="M0 0 L8 4 L0 8 z" fill={c} />
                  </marker>
                ))}
              </defs>
              {edgeLayer}
              {g?.kind === "connect" && byId.get(g.from) && (
                <path
                  d={`M${anchor(byId.get(g.from)!, g.side).x} ${anchor(byId.get(g.from)!, g.side).y} L${connectTarget?.node ? connectTarget.p.x : g.now.x} ${connectTarget?.node ? connectTarget.p.y : g.now.y}`}
                  stroke="#38BDF8"
                  strokeWidth={1.25 / view.k}
                  strokeDasharray={`${4 / view.k}`}
                  fill="none"
                />
              )}
              {g?.kind === "line" && (
                <path d={`M${g.start.x} ${g.start.y} L${connectTarget?.node ? connectTarget.p.x : g.now.x} ${connectTarget?.node ? connectTarget.p.y : g.now.y}`} stroke="#38BDF8" strokeWidth={1.5 / view.k} fill="none" />
              )}
              {connectTarget?.node && (
                <>
                  <rect x={connectTarget.node.x - 3 / view.k} y={connectTarget.node.y - 3 / view.k} width={connectTarget.node.width + 6 / view.k} height={connectTarget.node.height + 6 / view.k} fill="none" stroke="#38BDF8" strokeWidth={1 / view.k} />
                  <circle cx={connectTarget.p.x} cy={connectTarget.p.y} r={5 / view.k} fill="#38BDF8" />
                </>
              )}
              {g?.kind === "ink" && (
                <path
                  d={g.points.map((q, i) => `${i ? "L" : "M"}${q.x} ${q.y}`).join(" ")}
                  stroke={pen.color ? PRESETS[pen.color] : "#F2F3F5"}
                  strokeWidth={pen.width}
                  strokeDasharray={dashArray(pen.dash, pen.width)}
                  fill="none"
                  strokeLinecap="round"
                />
              )}
              {guides.xs.map((x) => (
                <line key={`gx${x}`} x1={x} x2={x} y1={visible.y} y2={visible.y + visible.height} stroke="#F5A524" strokeWidth={1 / view.k} />
              ))}
              {guides.ys.map((y) => (
                <line key={`gy${y}`} y1={y} y2={y} x1={visible.x} x2={visible.x + visible.width} stroke="#F5A524" strokeWidth={1 / view.k} />
              ))}
            </svg>
            {lod
              ? others.map((n) => (
                  <div
                    key={n.id}
                    data-id={n.id}
                    className={`absolute ${sel.has(n.id) ? "outline outline-1 outline-signal" : ""}`}
                    style={{ left: n.x, top: n.y, width: n.width, height: n.height, background: n.type === "sticky" ? `color-mix(in srgb, ${colorOf(n.color) ?? "#8A919C"} 22%, #0C0E11)` : "#16191E" }}
                  />
                ))
              : others.map((n) => (
                  <BoardNode
                    key={n.id}
                    node={n}
                    selected={sel.has(n.id)}
                    editing={editing === n.id}
                    live={n.node_ref ? live.get(n.node_ref) ?? null : null}
                    voting={voting}
                    onCommitText={commitText}
                    onCommitCells={commitCells}
                    onOpen={onOpen}
                  />
                ))}
            {single && !editing && tool === "select" && !single.locked && (
              <>
                {single.type === "line" &&
                  (lineEnds(single) ?? []).map((pt, i) => (
                    <span
                      key={i}
                      data-handle={`end${i}`}
                      data-node={single.id}
                      title="Drag the end onto an item to attach it"
                      className="absolute size-2.5 cursor-move rounded-full border border-signal bg-void hover:bg-signal"
                      style={{ left: pt.x, top: pt.y, transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                    />
                  ))}
                {single.type !== "group" &&
                  single.type !== "line" &&
                  SIDES.map((s) => {
                    const a = anchor(single, s);
                    return (
                      <span
                        key={s}
                        data-handle={s}
                        data-node={single.id}
                        title="Drag to connect · click to add the next step here"
                        className="absolute size-2.5 cursor-crosshair rounded-full border border-signal bg-void hover:bg-signal"
                        style={{ left: a.x, top: a.y, transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                      />
                    );
                  })}
                {single.type !== "line" && (
                  <span
                    data-handle="resize"
                    data-node={single.id}
                    className="absolute size-2 cursor-nwse-resize bg-bone"
                    style={{ left: single.x + single.width - 4, top: single.y + single.height - 4, transform: `scale(${1 / view.k})` }}
                  />
                )}
              </>
            )}
          </div>
          {g?.kind === "box" && (
            <div
              className="pointer-events-none absolute border border-signal/70 bg-signal/5"
              style={{
                left: Math.min(g.start.x, g.now.x) * view.k + view.x,
                top: Math.min(g.start.y, g.now.y) * view.k + view.y,
                width: Math.abs(g.now.x - g.start.x) * view.k,
                height: Math.abs(g.now.y - g.start.y) * view.k,
              }}
            />
          )}
          {showBar && (
            <div
              ref={(el) => {
                barRef.current = el;
                if (el && Math.abs(el.offsetWidth - barW) > 4) setBarW(el.offsetWidth);
              }}
              className="absolute z-10"
              style={{ left: barLeft, top: barTop, maxWidth: size.w - 16 }}
            >
              <StyleBar
                nodes={selNodes}
                edge={selEdge}
                onNodes={patchSelected}
                onEdge={patchEdge}
                onOrder={reorder}
                onDelete={() => {
                  commit({ ...doc, edges: doc.edges.filter((x) => x.id !== edgeSel) });
                  setEdgeSel(null);
                }}
              />
            </div>
          )}
          {present !== null && (
            <div className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-6 border border-rule bg-carbon px-5 py-2.5 text-steel">
              <button onClick={() => setPresent(Math.max(0, present - 1))} className="hover:text-bone">
                ←
              </button>
              <span className="text-bone">
                {frames[present]?.label ?? "Frame"} <span className="font-mono text-[12px] text-steel">{present + 1} / {frames.length}</span>
              </span>
              <button onClick={() => setPresent(Math.min(frames.length - 1, present + 1))} className="hover:text-bone">
                →
              </button>
              <button onClick={() => setPresent(null)} className="hover:text-bone">
                Done
              </button>
            </div>
          )}
          {cardQuery !== null && (
            <div className="absolute top-4 left-1/2 w-[420px] -translate-x-1/2 border border-rule bg-carbon" onPointerDown={(e) => e.stopPropagation()}>
              <input
                autoFocus
                value={cardQuery}
                onChange={(e) => setCardQuery(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Escape") setCardQuery(null);
                  if (e.key === "Enter" && liveHits[0]) insertCard(liveHits[0]);
                }}
                onBlur={() => window.setTimeout(() => setCardQuery(null), 150)}
                placeholder="Live card for a task or note"
                aria-label="Find a task or note"
                className="focus-line w-full border-b border-rule bg-transparent px-4 py-3 text-bone outline-none placeholder:text-steel"
              />
              {liveHits.map((n) => (
                <button key={n.id} onMouseDown={() => insertCard(n)} className="flex w-full justify-between gap-4 px-4 py-2 text-left hover:bg-graphite">
                  <span className="truncate">{cleanTitle(n.title)}</span>
                  <span className="shrink-0 text-steel">{n.node_type}</span>
                </button>
              ))}
            </div>
          )}
          <span className="pointer-events-none absolute right-4 bottom-3 font-mono text-[11px] text-dim">{saving === "saved" ? "Saved" : saving === "saving" ? "Saving" : "Edited"}</span>
        </div>
      </div>

      {aside && <aside aria-label="What agents read" className="flex w-[380px] shrink-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-10 pl-8">
        {single && board.doc && ["sticky", "text", "shape"].includes(single.type) && (single.text ?? "").trim() && (
          <div className="flex flex-col gap-2 border-b border-line pb-6">
            <span className="text-steel">Selected card</span>
            <span className="line-clamp-3 text-bone">{single.text}</span>
            <PrimaryButton onClick={() => void moveToDoc()} className="mt-2 h-10 self-start px-5 text-[14px]">
              Add to document
            </PrimaryButton>
          </div>
        )}
        <div className="flex justify-between">
          <span>What agents read</span>
          <span className="flex items-center gap-1.5 text-steel">
            <Dot tone="verified" size={6} /> live
          </span>
        </div>
        <div className="grid grid-cols-3 border-y border-line">
          <div className="py-3.5">
            <Telemetry size="md" value={topology.clusters.length} label="areas" />
          </div>
          <div className="border-l border-line py-3.5 pl-4">
            <Telemetry size="md" value={topology.nodes.length} label="elements" />
          </div>
          <div className="border-l border-line py-3.5 pl-4">
            <Telemetry size="md" value={topology.edges.length} label="flows" />
          </div>
        </div>
        {frames.length > 0 && (
          <div className="flex flex-col">
            <span className="pb-2 text-steel">Frames</span>
            {frames.map((f, i) => (
              <button
                key={f.id}
                onClick={() => setView(fitView(f, size.w, size.h, 48, 2))}
                className={`flex justify-between gap-3 border-t border-line py-2 text-left hover:text-signal ${i === frames.length - 1 ? "border-b" : ""}`}
              >
                <span className="truncate">{f.label || "Frame"}</span>
                <span className="font-mono text-[12px] text-steel">{frameMembers(doc.nodes, f.id).length}</span>
              </button>
            ))}
          </div>
        )}
        {votes.length > 0 && (
          <div className="flex flex-col">
            <span className="pb-2 text-steel">Votes</span>
            {votes.slice(0, 6).map((n, i, arr) => (
              <div key={n.id} className={`flex justify-between gap-3 border-t border-line py-2 ${i === arr.length - 1 ? "border-b" : ""}`}>
                <span className="truncate">{n.hidden ? "Private note" : n.text}</span>
                <span className="font-mono text-[12px] text-bone">{n.votes}</span>
              </div>
            ))}
          </div>
        )}
        <div role="tablist" aria-label="Format" className="flex gap-5 text-[13px]">
          {(["markdown", "mermaid"] as const).map((f) => (
            <button key={f} role="tab" aria-selected={readAs === f} onClick={() => setReadAs(f)} className={`border-b pb-1 ${readAs === f ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}>
              {f === "markdown" ? "Described" : "Mermaid"}
            </button>
          ))}
        </div>
        <pre className="selectable m-0 overflow-x-auto font-mono text-[11.5px] leading-[1.7] whitespace-pre-wrap text-[#A3A9B3]">{readAs === "markdown" ? topology.markdown || "" : topology.mermaid}</pre>
        <div className="flex-1" />
        <button
          onClick={() => {
            const text = readAs === "markdown" ? topology.markdown : topology.mermaid;
            void navigator.clipboard.writeText(text).then(() => notify(readAs === "markdown" ? "Board description copied" : "Mermaid copied"));
          }}
          className="h-11 shrink-0 rounded-sm border border-edge px-5 text-bone transition-colors duration-150 hover:border-steel"
        >
          {readAs === "markdown" ? "Copy for an AI" : "Copy Mermaid"}
        </button>
      </aside>}
    </div>
  );
}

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
        if (e.key === "Enter" || e.key === "Escape") finish();
      }}
      placeholder="Label"
      aria-label="Connector label"
      className="h-full w-full border border-signal bg-void px-2 text-center text-[12px] text-bone outline-none"
    />
  );
}

function TimerControl({ remaining, running, onStart, onStop }: { remaining: number; running: boolean; onStart: (minutes: number) => void; onStop: () => void }) {
  const [open, setOpen] = useState(false);
  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");
  if (running)
    return (
      <button onClick={onStop} title="Stop the timer" className={`font-mono text-[13px] ${remaining <= 30 ? "text-amber" : "text-bone"}`}>
        {mm}:{ss}
      </button>
    );
  return (
    <span className="relative">
      <button onClick={() => setOpen(!open)} className="hover:text-bone">
        Timer
      </button>
      {open && (
        <span className="absolute top-7 right-0 z-10 flex gap-4 border border-rule bg-carbon px-4 py-2">
          {[3, 5, 10, 15].map((m) => (
            <button
              key={m}
              onClick={() => {
                setOpen(false);
                onStart(m);
              }}
              className="font-mono text-[12px] whitespace-nowrap hover:text-bone"
            >
              {m} min
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
