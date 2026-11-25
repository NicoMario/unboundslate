// The interactive infinite canvas on a `.canvas.json` board.
//
// Pointer: drag nodes (frames carry their contents), drag the corner to
// resize, drag a side dot to connect (release on empty space to create a
// connected sticky), drag empty space to box-select, Space-drag / two-finger
// scroll to pan, pinch or ⌘-scroll to zoom. Double-click edits text (or
// creates a sticky on empty space).
// Keys: V S T F R P tools, Tab child, ⏎ sibling (mindmap), ⌫ delete,
// ⌘Z / ⇧⌘Z, ⌘D duplicate, ⌘A all, arrows nudge, 0 fit, + − zoom.
// Every change is saved (debounced) through `save_board`, which recomputes
// the topology agents read; the right column shows it live.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { api, errorMessage, type BoardDoc, type CanvasDoc, type CanvasEdge, type CanvasNode, type NodeSummary, type Side } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, Telemetry } from "../components/ui";
import { BoardNode } from "./BoardNode";
import {
  PRESETS,
  SIDES,
  anchor,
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

type Tool = "select" | "sticky" | "text" | "frame" | "shape" | "pen";
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "select", label: "Select", key: "V" },
  { id: "sticky", label: "Sticky", key: "S" },
  { id: "text", label: "Text", key: "T" },
  { id: "frame", label: "Frame", key: "F" },
  { id: "shape", label: "Shape", key: "R" },
  { id: "pen", label: "Pen", key: "P" },
];
const SHAPES = ["rect", "database", "decision", "actor", "service"] as const;
const SIZES: Record<Exclude<Tool, "select" | "pen">, [number, number]> = { sticky: [208, 144], text: [280, 72], frame: [560, 360], shape: [208, 88] };

type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "move"; start: Point; orig: Map<string, Point>; before: CanvasDoc; moved: boolean }
  | { kind: "resize"; id: string; start: Point; w: number; h: number; before: CanvasDoc }
  | { kind: "box"; start: Point; now: Point; add: boolean }
  | { kind: "connect"; from: string; side: Side; now: Point }
  | { kind: "ink"; points: Point[] };

interface Props {
  board: BoardDoc;
  live: Map<string, NodeSummary>;
  onSaved: (b: BoardDoc) => void;
  onOpen: (reference: string) => void;
}

export function BoardEditor({ board, live, onSaved, onOpen }: Props) {
  const { notify, setError, pushUndo } = useSlate();
  const [doc, setDoc] = useState<CanvasDoc>(board.canvas);
  const [topology, setTopology] = useState(board.topology);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [edgeSel, setEdgeSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [shapeKind, setShapeKind] = useState<(typeof SHAPES)[number]>("rect");
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [voting, setVoting] = useState(false);
  const [privateMode, setPrivateMode] = useState(false);
  const [present, setPresent] = useState<number | null>(null);
  const [timer, setTimer] = useState<{ ends: number; total: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [cardQuery, setCardQuery] = useState<string | null>(null);
  const [saving, setSaving] = useState<"saved" | "dirty" | "saving">("saved");

  const root = useRef<HTMLDivElement>(null);
  const history = useRef(new History());
  const lastSaved = useRef(JSON.stringify(board.canvas));
  const saveTimer = useRef<number | undefined>(undefined);
  const space = useRef(false);
  const fitted = useRef(false);
  const docRef = useRef(doc);
  docRef.current = doc;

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
    return toWorld(view, s.x, s.y);
  };
  const fit = (nodes: CanvasNode[] = doc.nodes) => setView(fitView(bounds(nodes), size.w, size.h));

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

  const createNode = (type: Exclude<Tool, "select" | "pen">, at: Point, extra: Partial<CanvasNode> = {}): CanvasNode => {
    const [w, h] = SIZES[type];
    const id = newId(type === "frame" ? "frame" : type, taken());
    const base: CanvasNode = { id, type: type === "frame" ? "group" : type, x: snap(at.x - w / 2), y: snap(at.y - h / 2), width: w, height: h };
    if (type === "frame") base.label = "Frame";
    if (type === "shape") base.shape = shapeKind;
    if (type === "sticky") {
      base.color = "3";
      if (privateMode) base.hidden = true;
    }
    return { ...base, ...extra };
  };

  const addNodes = (nodes: CanvasNode[], edges: CanvasEdge[] = [], edit?: string) => {
    // Frames go first so they stay behind what they contain.
    const frames = nodes.filter((n) => n.type === "group");
    const rest = nodes.filter((n) => n.type !== "group");
    commit({ ...doc, nodes: [...frames, ...doc.nodes, ...rest], edges: [...doc.edges, ...edges] });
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
      text: "",
    });
    created.x = slot.box.x;
    created.y = slot.box.y;
    const edges: CanvasEdge[] = slot.parent ? [{ id: newId("edge", taken()), fromNode: slot.parent, fromSide: "right", toNode: created.id, toSide: "left" }] : [];
    addNodes([created], edges, created.id);
  };

  // ---- pointer ----------------------------------------------------------

  const onPointerDown = (e: RPE<HTMLDivElement>) => {
    if (editing || editingEdge) return;
    root.current?.focus();
    const target = e.target as HTMLElement;
    const p = world(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (e.button === 1 || space.current) {
      setGesture({ kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
      return;
    }
    const handle = target.closest<HTMLElement>("[data-handle]");
    if (handle) {
      const id = handle.dataset.node!;
      if (handle.dataset.handle === "resize") {
        const n = byId.get(id)!;
        setGesture({ kind: "resize", id, start: p, w: n.width, h: n.height, before: doc });
      } else setGesture({ kind: "connect", from: id, side: handle.dataset.handle as Side, now: p });
      return;
    }
    if (tool === "pen") {
      setGesture({ kind: "ink", points: [p] });
      return;
    }
    if (tool !== "select") {
      const n = createNode(tool, p);
      addNodes([n], [], n.type === "group" ? undefined : n.id);
      setTool("select");
      return;
    }
    const edgeEl = target.closest<SVGElement>("[data-edge]");
    if (edgeEl) {
      setEdgeSel(edgeEl.dataset.edge!);
      setSel(new Set());
      return;
    }
    const nodeEl = target.closest<HTMLElement>("[data-id]");
    if (nodeEl) {
      const id = nodeEl.dataset.id!;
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
      // Frames carry what sits inside them.
      const moving = new Set(next);
      for (const m of next) for (const c of frameMembers(doc.nodes, m)) moving.add(c);
      const orig = new Map<string, Point>();
      for (const m of moving) {
        const x = byId.get(m);
        if (x) orig.set(m, { x: x.x, y: x.y });
      }
      setGesture({ kind: "move", start: p, orig, before: doc, moved: false });
      return;
    }
    setEdgeSel(null);
    if (!e.shiftKey) setSel(new Set());
    setGesture({ kind: "box", start: p, now: p, add: e.shiftKey });
  };

  const onPointerMove = (e: RPE<HTMLDivElement>) => {
    const g = gesture;
    if (!g) return;
    const p = world(e);
    if (g.kind === "pan") setView({ ...view, x: g.vx + e.clientX - g.sx, y: g.vy + e.clientY - g.sy });
    else if (g.kind === "move") {
      const dx = snap(p.x - g.start.x);
      const dy = snap(p.y - g.start.y);
      if (!dx && !dy && !g.moved) return;
      if (!g.moved) setGesture({ ...g, moved: true });
      setDoc((d) => ({ ...d, nodes: d.nodes.map((n) => (g.orig.has(n.id) ? { ...n, x: g.orig.get(n.id)!.x + dx, y: g.orig.get(n.id)!.y + dy } : n)) }));
    } else if (g.kind === "resize") {
      const w = Math.max(48, snap(g.w + p.x - g.start.x));
      const h = Math.max(32, snap(g.h + p.y - g.start.y));
      setDoc((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === g.id ? { ...n, width: w, height: h } : n)) }));
    } else if (g.kind === "box" || g.kind === "connect") setGesture({ ...g, now: p });
    else if (g.kind === "ink") {
      const last = g.points[g.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5 / view.k) setGesture({ ...g, points: [...g.points, p] });
    }
  };

  const hitNode = (p: Point, exclude?: string): CanvasNode | null => {
    const hits = doc.nodes.filter((n) => n.id !== exclude && p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height);
    return hits.filter((n) => n.type !== "group").pop() ?? hits.pop() ?? null;
  };

  const onPointerUp = (e: RPE<HTMLDivElement>) => {
    const g = gesture;
    setGesture(null);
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
    }
    else if (g.kind === "resize") commit(docRef.current, g.before);
    else if (g.kind === "box") {
      const r: Box = { x: Math.min(g.start.x, p.x), y: Math.min(g.start.y, p.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) };
      if (r.width < 4 && r.height < 4) return;
      const picked = doc.nodes.filter((n) => (n.type === "group" ? contains(r, n) && intersects(r, n) && r.width >= n.width * 0.9 : intersects(r, n))).map((n) => n.id);
      setSel(new Set([...(g.add ? sel : []), ...picked]));
    } else if (g.kind === "connect") {
      const target = hitNode(p, g.from);
      const id = newId("edge", taken());
      if (target) {
        if (doc.edges.some((x) => x.fromNode === g.from && x.toNode === target.id)) return;
        commit({ ...doc, edges: [...doc.edges, { id, fromNode: g.from, fromSide: g.side, toNode: target.id, toSide: nearestSide(target, g.now) }] });
      } else {
        const src = byId.get(g.from)!;
        const t = src.type === "shape" || src.type === "text" ? src.type : "sticky";
        const created = createNode(t, p, { color: src.color, shape: src.shape, text: "" });
        const opposite: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
        addNodes([created], [{ id, fromNode: g.from, fromSide: g.side, toNode: created.id, toSide: opposite[g.side] }], created.id);
      }
    } else if (g.kind === "ink" && g.points.length > 2) {
      const b = bounds(g.points.map((q) => ({ x: q.x, y: q.y, width: 0, height: 0 })))!;
      const pad = 4;
      const path = g.points.map((q, i) => `${i ? "L" : "M"}${Math.round((q.x - b.x + pad) * 10) / 10} ${Math.round((q.y - b.y + pad) * 10) / 10}`).join(" ");
      const ink: CanvasNode = { id: newId("ink", taken()), type: "ink", x: b.x - pad, y: b.y - pad, width: b.width + 2 * pad, height: b.height + 2 * pad, path };
      commit({ ...doc, nodes: [...doc.nodes, ink] });
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const edgeEl = target.closest<SVGElement>("[data-edge]");
    if (edgeEl) {
      setEditingEdge(edgeEl.dataset.edge!);
      return;
    }
    const nodeEl = target.closest<HTMLElement>("[data-id]");
    if (nodeEl) {
      const n = byId.get(nodeEl.dataset.id!);
      if (n && ["sticky", "text", "shape", "group"].includes(n.type)) setEditing(n.id);
      return;
    }
    const n = createNode("sticky", world(e), { text: "" });
    addNodes([n], [], n.id);
  };

  const commitText = (id: string, text: string) => {
    setEditing(null);
    // Keep keyboard focus on the canvas so Tab / ⏎ continue the mindmap.
    window.setTimeout(() => root.current?.focus({ preventScroll: true }), 0);
    const n = byId.get(id);
    if (!n) return;
    const key = n.type === "group" ? "label" : "text";
    if ((n[key] ?? "") === text) return;
    commit({ ...doc, nodes: doc.nodes.map((x) => (x.id === id ? { ...x, [key]: text } : x)) });
  };

  // ---- keyboard ---------------------------------------------------------

  const frames = useMemo(() => frameOrder(doc.nodes), [doc.nodes]);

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
    if (mod && k === "d" && sel.size) {
      e.preventDefault();
      const d = duplicate(doc, sel);
      commit(d.doc);
      setSel(new Set(d.created));
      return;
    }
    if (mod) return;
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      if (edgeSel) {
        commit({ ...doc, edges: doc.edges.filter((x) => x.id !== edgeSel) });
        setEdgeSel(null);
      } else if (sel.size) {
        commit(removeNodes(doc, sel));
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
      return;
    }
    if (e.key.startsWith("Arrow") && sel.size) {
      e.preventDefault();
      const step = e.shiftKey ? 32 : 8;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      commit({ ...doc, nodes: doc.nodes.map((n) => (sel.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) });
      return;
    }
    if (k === "0") fit();
    else if (k === "+" || k === "=") setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1.2));
    else if (k === "-") setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1 / 1.2));
    else if (k === "k") setCardQuery("");
    else {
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
  const single = sel.size === 1 ? byId.get([...sel][0]) ?? null : null;
  const hiddenCount = doc.nodes.filter((n) => n.hidden).length;
  const selColorable = [...sel].map((id) => byId.get(id)).filter((n): n is CanvasNode => !!n && ["sticky", "shape", "group", "ink"].includes(n.type));
  const remaining = timer ? Math.max(0, Math.ceil((timer.ends - now) / 1000)) : 0;
  const votes = doc.nodes.filter((n) => (n.votes ?? 0) > 0).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));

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
    window.setTimeout(() => root.current?.focus({ preventScroll: true }), 0);
    const c = toWorld(view, size.w / 2, size.h / 2);
    const card: CanvasNode = { id: newId("card", taken()), type: "node_card", node_ref: n.id, x: snap(c.x - 160), y: snap(c.y - 60), width: 320, height: 120 };
    addNodes([card]);
  };

  // ---- render -----------------------------------------------------------

  const edgeColor = (e: CanvasEdge, selected: boolean) => (selected ? "#38BDF8" : colorOf(e.color) ?? "#5E6570");
  const g = gesture;

  // Edges are recomputed when the board, the selection or the zoom changes,
  // not on every pan frame.
  const kBucket = Math.round(view.k * 20) / 20;
  const edgeLayer = useMemo(
    () => (
      <>
              {doc.edges.map((e) => {
                const a = byId.get(e.fromNode);
                const b = byId.get(e.toNode);
                if (!a || !b || false) return null;
                const geo = edgePath(a, b, e);
                const selected = edgeSel === e.id;
                const c = edgeColor(e, selected);
                const m = `url(#arr-${c.slice(1)})`;
                return (
                  <g key={e.id}>
                    <path data-edge={e.id} d={geo.d} fill="none" stroke="transparent" strokeWidth={14 / kBucket} style={{ pointerEvents: "stroke", cursor: "pointer" }} />
                    <path d={geo.d} fill="none" stroke={c} strokeWidth={1.25 / kBucket} markerEnd={(e.toEnd ?? "arrow") === "arrow" ? m : undefined} markerStart={e.fromEnd === "arrow" ? m : undefined} />
                    {editingEdge === e.id ? (
                      <foreignObject x={geo.mid.x - 90} y={geo.mid.y - 14} width={180} height={28} style={{ pointerEvents: "all" }}>
                        <EdgeLabelEditor
                          initial={e.label ?? ""}
                          onDone={(label) => {
                            setEditingEdge(null);
                            window.setTimeout(() => root.current?.focus({ preventScroll: true }), 0);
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

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-6 border-b border-line px-6 text-steel">
          <div role="toolbar" aria-label="Canvas tools" className="flex items-center gap-5">
            {TOOLS.map((t) => (
              <button key={t.id} aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} onClick={() => setTool(t.id)} className={tool === t.id ? "text-bone" : "hover:text-bone"}>
                {t.label}
              </button>
            ))}
            <button onClick={() => setCardQuery("")} title="Live card for a task or note (K)" className="hover:text-bone">
              Card
            </button>
          </div>
          {tool === "shape" && (
            <span className="flex gap-3 text-[13px]">
              {SHAPES.map((s) => (
                <button key={s} aria-pressed={shapeKind === s} onClick={() => setShapeKind(s)} className={shapeKind === s ? "text-bone" : "text-dim hover:text-bone"}>
                  {s === "rect" ? "Box" : s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </span>
          )}
          {selColorable.length > 0 && tool === "select" && (
            <span className="flex items-center gap-1.5" role="radiogroup" aria-label="Colour">
              {Object.entries(PRESETS).map(([k, hex]) => (
                <button
                  key={k}
                  aria-label={`Colour ${k}`}
                  onClick={() => commit({ ...doc, nodes: doc.nodes.map((n) => (selColorable.some((s) => s.id === n.id) ? { ...n, color: k } : n)) })}
                  className="size-3 border border-transparent hover:border-bone"
                  style={{ background: hex }}
                />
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
          className="field focus-line relative min-h-0 flex-1 touch-none overflow-hidden outline-none"
          style={{
            cursor: g?.kind === "pan" ? "grabbing" : space.current ? "grab" : tool === "select" ? "default" : "crosshair",
            backgroundPosition: `${view.x}px ${view.y}px`,
            backgroundSize: `${40 * view.k}px ${40 * view.k}px`,
          }}
        >
          <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            {groups.map((n) => (
              <BoardNode key={n.id} node={n} selected={sel.has(n.id)} editing={editing === n.id} live={null} voting={false} onCommitText={commitText} onOpen={onOpen} />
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
                <path d={`M${anchor(byId.get(g.from)!, g.side).x} ${anchor(byId.get(g.from)!, g.side).y} L${g.now.x} ${g.now.y}`} stroke="#38BDF8" strokeWidth={1.25 / view.k} strokeDasharray={`${4 / view.k}`} fill="none" />
              )}
              {g?.kind === "ink" && <path d={g.points.map((q, i) => `${i ? "L" : "M"}${q.x} ${q.y}`).join(" ")} stroke="#F2F3F5" strokeWidth={2} fill="none" strokeLinecap="round" />}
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
                onOpen={onOpen}
              />
            ))}
            {single && !editing && tool === "select" && (
              <>
                {single.type !== "group" &&
                  SIDES.map((s) => {
                    const a = anchor(single, s);
                    return (
                      <span
                        key={s}
                        data-handle={s}
                        data-node={single.id}
                        title="Drag to connect"
                        className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border border-signal bg-void hover:bg-signal"
                        style={{ left: a.x, top: a.y, transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                      />
                    );
                  })}
                <span
                  data-handle="resize"
                  data-node={single.id}
                  className="absolute size-2 cursor-nwse-resize bg-bone"
                  style={{ left: single.x + single.width - 4, top: single.y + single.height - 4, transform: `scale(${1 / view.k})` }}
                />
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

      <aside aria-label="What agents read" className="flex w-[360px] shrink-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-10 pl-8">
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
        <pre className="selectable m-0 overflow-x-auto font-mono text-[11.5px] leading-[1.7] whitespace-pre text-[#A3A9B3]">{topology.mermaid}</pre>
        <div className="flex-1" />
        <button
          onClick={() => void navigator.clipboard.writeText(topology.mermaid).then(() => notify("Mermaid copied"))}
          className="h-11 shrink-0 rounded-sm border border-edge px-5 text-bone transition-colors duration-150 hover:border-steel"
        >
          Copy Mermaid
        </button>
      </aside>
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
