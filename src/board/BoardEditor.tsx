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
// 0 fit, ⇧2 zoom to selection, + − zoom, ⌘G / ⇧⌘G group, C comment,
// M minimap, ? shortcut help. Images: paste, drop or the Image tool.
// Mural features (comments, reactions, rotation, groups, export) live in
// mural.ts, Comments.tsx, Minimap.tsx and exporter.ts.
// Every change is saved (debounced) through `save_board`, which recomputes
// what agents read; the right column shows it live.
// --- process flow --- shared graph operations for pointer previews, drops and keyboard actions
import { FlowBar } from "./FlowBar";
import { FlowPicker, type FlowAction } from "./FlowPicker";
import { insertStep, opposite, reconnect, revealStep, splitEdge, type EdgeEnd } from "./processFlow";
import { Dock } from "./Dock"; // --- stage v4 ---
import { useStage } from "./stage"; // --- stage v4 ---
// --- guided workshop --- private desk beside the ordinary board
import { WorkshopDesk } from "./facilitation/WorkshopDesk";
import { scriptOf } from "./facilitation/workshop";
import { useBoardFacilitation } from "./facilitation/useBoardFacilitation"; // --- facilitation ---
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, inTauri, type BoardDoc, type CanvasDoc, type CanvasEdge, type CanvasNode, type Dash, type NodeSummary, type Side } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, Telemetry } from "../components/ui";
import { DRAG_MIME, IconPalette } from "./Library";
import { StyleBar } from "./StyleBar";
// --- canvas materials --- searchable objects and editable assemblies share one placement path
import { MATERIAL_MIME, MaterialPalette } from "./MaterialPalette";
import { materialById, placeMaterial, rememberMaterial } from "./materials";
import { shapeDef } from "./shapes";
// --- content --- templates v2, auto-layout, AI board actions, live agent edits
import { clearPrompt, placeTemplate, templateCanvas, type BoardTemplate, type TemplateMeta } from "./templates";
import { TemplatePicker } from "./templates/Picker";
import { layoutForKey } from "./layout";
import { ActionPreview, ArrangeMenu, layout as runBoardLayout, startCluster, Trail } from "./ai/Actions";
import { boardAi } from "./ai/api";
import { mergeBoards, useTrail } from "./ai/live";
import { useLiveBoard } from "./ai/useLive";
import { CommentComposer, CommentsPanel } from "./Comments";
import { Minimap } from "./Minimap";
import { ShortcutHelp } from "./Shortcuts";
import { exportBoard, type ExportFormat } from "./exporter";
import { MermaidImportDialog } from "./MermaidImportDialog"; // --- canvas-mermaid ---
import { installBench } from "./engine/bench"; // --- engine ---
import { benchEnabled } from "./engine/appBench"; // --- engine ---
// --- engine --- rendering engine v4: camera outside React, scene canvas, DOM only for live items
import { useBoardEngine } from "./engine/useBoardEngine";
import { ActiveLayer } from "./engine/ActiveLayer";
import { attachCameraInput } from "./engine/input";
import { releaseVelocity, zoomAround, type Camera } from "./engine/camera";
import { dashPattern } from "./engine/paint";
import type { Scene } from "./engine/scene";
import {
  addReply,
  addThread,
  alignNodes,
  angleTo,
  centerOf,
  deleteThread,
  distributeNodes,
  dropOrphanComments,
  expandGroups,
  getComments,
  groupNodes,
  groupOf,
  regroup,
  resizeRotated,
  setResolved,
  toggleReaction,
  ungroupNodes,
  type CommentThread,
} from "./mural";
import {
  PRESETS,
  alignGuides,
  anchor,
  besideSlot,
  bounds,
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
  nodeBox,
  removeNodes,
  snap,
  toWorld,
  visibleRect,
  type Box,
  type Point,
  type View,
} from "./model";
import { isMac, kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels, F11 stage
import { useSyncExternalStore } from "react"; // --- engine ---

type Tool = "select" | "hand" | "sticky" | "text" | "frame" | "shape" | "line" | "pen" | "table" | "icon" | "comment";
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "select", label: "Select", key: "V" },
  { id: "hand", label: "Hand", key: "H" },
  { id: "sticky", label: "Sticky", key: "S" },
  { id: "text", label: "Text", key: "T" },
  { id: "line", label: "Line", key: "L" },
  { id: "pen", label: "Pen", key: "P" },
  { id: "frame", label: "Frame", key: "F" },
  { id: "table", label: "Table", key: "B" },
  { id: "comment", label: "Comment", key: "C" },
];
type Placeable = "sticky" | "text" | "frame" | "shape" | "table" | "icon";
const SIZES: Record<Exclude<Placeable, "shape">, [number, number]> = { sticky: [200, 200], text: [280, 72], frame: [560, 360], table: [480, 160], icon: [96, 112] };
type Panel = "shapes" | "icons" | "templates" | "export" | "facilitate" | "arrange" | null; // --- content --- arrange

type Gesture =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number; samples: { t: number; x: number; y: number }[] }
  | { kind: "move"; start: Point; orig: Map<string, Point>; before: CanvasDoc; moved: boolean; dup?: boolean; refine?: string; sel0?: string[]; base?: Map<string, CanvasNode>; ports?: Map<string, CanvasEdge>; cands?: Box[] }
  | { kind: "resize"; id: string; start: Point; x: number; y: number; w: number; h: number; before: CanvasDoc }
  | { kind: "rotate"; id: string; c: Point; before: CanvasDoc }
  | { kind: "box"; start: Point; now: Point; add: boolean }
  | { kind: "connect"; from: string; side: Side; start: Point; now: Point }
  | { kind: "line"; start: Point; now: Point; from: string | null; fromSide?: Side }
  | { kind: "reconnect"; edge: CanvasEdge; end: EdgeEnd }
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

/** Snap `p` to the nearest side anchor of an item it is over (magnetic ends). --- engine --- candidates from the spatial index */
function magnet(scene: Scene, p: Point, skip: string | null, k: number): { p: Point; node: CanvasNode | null; side: Side | null } {
  const m = 24 / k;
  const hit = scene
    .query({ x: p.x - m, y: p.y - m, width: 2 * m, height: 2 * m })
    .filter((n) => n.id !== skip && n.type !== "group" && n.type !== "line" && n.type !== "ink" && p.x >= n.x - m && p.x <= n.x + n.width + m && p.y >= n.y - m && p.y <= n.y + n.height + m)
    .sort((a, b) => {
      const dist = (n: CanvasNode) => Math.hypot(Math.max(n.x - p.x, 0, p.x - n.x - n.width), Math.max(n.y - p.y, 0, p.y - n.y - n.height));
      return dist(a) - dist(b) || a.width * a.height - b.width * b.height;
    })[0];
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
  // --- process flow --- a new named step is local to its editor until accepted
  const [storedDoc, setDoc] = useState<CanvasDoc>(board.canvas);
  const [draft, setDraft] = useState<{ node: CanvasNode; edges: CanvasEdge[]; previous: string[] } | null>(null);
  const doc = useMemo(() => draft ? { ...storedDoc, nodes: [...storedDoc.nodes, draft.node], edges: [...storedDoc.edges, ...draft.edges] } : storedDoc, [storedDoc, draft]);
  const [topology, setTopology] = useState(board.topology);
  // --- engine --- the camera lives outside React (engine/camera.ts): input moves it and one
  // animation frame draws the scene; `view` is where it last came to rest (React state).
  const eng = useBoardEngine(doc, live, vaultPath);
  const cam: Camera = eng.camera;
  const view = eng.settled;
  /** Jump the camera (no animation). */
  const setView = useCallback((v: View | ((v: View) => View)) => cam.set(typeof v === "function" ? v(cam.target) : v), [cam]);
  /** Ease the camera there (~200 ms, ease-out). */
  const flyTo = useCallback((v: View | ((v: View) => View)) => cam.flyTo(typeof v === "function" ? v(cam.target) : v), [cam]);
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [flowAction, setFlowAction] = useState<FlowAction | null>(null);
  const [edgeSel, setEdgeSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingEdge, setEditingEdge] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  // --- canvas materials --- keep the palette choice separate from legacy shape creation
  const [materialId, setMaterialId] = useState("rect");
  const shapeKind = shapeDef(materialId).kind;
  const [iconName, setIconName] = useState("database");
  // --- stage v4 --- colour of new stickies and the full-screen stage
  const [stickyColor, setStickyColor] = useState("3");
  const stage = useStage((s) => s.on);
  const toggleStage = useStage((s) => s.toggle);
  const [pen, setPen] = useState<{ color: string; width: number; dash: Dash }>({ color: "", width: 2, dash: "solid" });
  const [panel, setPanel] = useState<Panel>(null);
  const [mermaidImportOpen, setMermaidImportOpen] = useState(false); // --- canvas-mermaid ---
  // --- engine --- the gesture in progress lives in a ref; React only hears what changes the cursor
  const gRef = useRef<Gesture | null>(null);
  const [gCursor, setGCursor] = useState<string | null>(null);
  const setGesture = (g: Gesture | null) => {
    gRef.current = g;
    setGCursor(g ? `${g.kind}${g.kind === "move" && g.moved ? (g.dup ? ":copy" : ":move") : ""}` : null);
  };
  const overlay = () => eng.renderer?.overlay;
  const setGuides = (gd: { xs: number[]; ys: number[] }) => {
    const o = overlay();
    if (o && (o.guides.xs.length || o.guides.ys.length || gd.xs.length || gd.ys.length)) o.guides = gd;
    cam.invalidate();
  };
  // --- facilitation --- present, timer, vote and private mode live in facilitation/ (useBoardFacilitation)
  const [cardQuery, setCardQuery] = useState<string | null>(null);
  const [saving, setSaving] = useState<"saved" | "dirty" | "saving">("saved");
  const [readAs, setReadAs] = useState<"markdown" | "mermaid">("markdown");
  const [barW, setBarW] = useState(560);
  const [me, setMe] = useState("Me");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ target?: string; at: Point } | null>(null);
  // --- conventions/ux --- the "What agents read" column can be closed (remembered);
  // closed by default on narrow windows.
  const [agentsOpen, setAgentsOpen] = useState(() => {
    try {
      const v = localStorage.getItem("us-board-agents");
      // --- stage v4 --- the board comes first: the column opens on request
      return v === "1";
    } catch {
      return false;
    }
  });
  const toggleAgents = () =>
    setAgentsOpen((v) => {
      try {
        localStorage.setItem("us-board-agents", v ? "0" : "1");
      } catch {
        /* per-session only */
      }
      return !v;
    });
  const [minimap, setMinimap] = useState(() => {
    try {
      return localStorage.getItem("us-minimap") !== "0";
    } catch {
      return true;
    }
  });
  const [help, setHelp] = useState(false);
  const [exporting, setExporting] = useState(false);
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
  docRef.current = storedDoc;
  // --- engine --- always the live camera
  const viewRef = useMemo(
    () => ({
      get current(): View {
        return cam.view;
      },
      set current(v: View) {
        cam.set(v);
      },
    }),
    [cam],
  );

  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const taken = () => new Set([...docRef.current.nodes.map((n) => n.id), ...docRef.current.edges.map((e) => e.id)]);

  // ---- persistence -------------------------------------------------------

  // --- guided workshop --- dependent actions need to receive a save failure
  const flush = useCallback(async (requireSaved = false) => {
    window.clearTimeout(saveTimer.current);
    const current = docRef.current;
    const text = JSON.stringify(current);
    if (text === lastSaved.current) return;
    setSaving("saving");
    try {
      // --- data safety --- base = the board as last loaded or saved: a change
      // on disk meanwhile (agent, sync) is merged per node instead of overwritten.
      const saved = await api.saveBoard(board.path, current, JSON.parse(lastSaved.current) as CanvasDoc);
      if (saved.conflict_copy) setError(`The board changed elsewhere at the same place; the other version is saved as ${saved.conflict_copy}.`);
      lastSaved.current = text;
      setTopology(saved.topology);
      onSaved(saved);
      setSaving(JSON.stringify(docRef.current) === text ? "saved" : "dirty");
    } catch (e) {
      setSaving("dirty");
      setError(errorMessage(e));
      if (requireSaved) throw e;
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

  // External change (agent, file edit, Doc → Canvas).
  // --- content --- merged into unsaved local edits (3-way per item) instead
  // of waiting, and what changed is outlined briefly (the agent draws live).
  const [trail, markTrail] = useTrail();
  const takeIncoming = useCallback(
    (b: BoardDoc) => {
      const incoming = JSON.stringify(b.canvas);
      if (incoming === lastSaved.current) {
        setTopology(b.topology);
        return;
      }
      const base = JSON.parse(lastSaved.current) as CanvasDoc;
      const dirty = JSON.stringify(docRef.current) !== lastSaved.current;
      const m = mergeBoards(base, docRef.current, b.canvas);
      lastSaved.current = incoming;
      setDoc(m.doc);
      docRef.current = m.doc;
      setTopology(b.topology);
      markTrail(m.changed);
      if (dirty) {
        // Local edits still to save: save the merge soon.
        setSaving("dirty");
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => void flush(), 500);
      }
    },
    [flush, markTrail],
  );
  useEffect(() => takeIncoming(board), [board, takeIncoming]);
  useLiveBoard(board.path, takeIncoming);

  const refocus = () => window.setTimeout(() => {
    const field = root.current;
    if (!field?.querySelector('textarea, input[autofocus], [role="dialog"] input, input[aria-label="Connector label"]')) field?.focus({ preventScroll: true });
  }, 0);

  // The name on new stickies, comments and reactions (app settings, default: the OS user).
  useEffect(() => {
    api
      .getDisplayName()
      .then((n) => n && setMe(n))
      .catch(() => {});
  }, []);

  // --- engine --- benchmark hook and first-paint mark (dev and debug builds only)
  useEffect(() => {
    if (!benchEnabled()) return;
    const el = root.current;
    if (!el) return;
    requestAnimationFrame(() => setTimeout(() => (window.__boardFirstPaint ??= performance.now()), 0));
    return installBench({ el, view: () => cam.view, setView: (v) => cam.set(v), doc: () => docRef.current, select: (ids) => setSel(new Set(ids)) });
  }, []);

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
      cam.setSize(el.clientWidth, el.clientHeight); // --- engine ---
      if (!fitted.current && el.clientWidth > 0) {
        fitted.current = true;
        // --- guided workshop --- a provenance link opens the actual source sticky
        const item = useSlate.getState().canvasItem;
        const source = item && docRef.current.nodes.find(n => n.id === item);
        if (source) setSel(new Set([source.id]));
        cam.set(source ? fitView(nodeBox(source), el.clientWidth, el.clientHeight, 140, 1.2) : fitView(bounds(docRef.current.nodes), el.clientWidth, el.clientHeight));
        if (item) useSlate.setState({ canvasItem: null });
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
  const fit = (nodes: CanvasNode[] = doc.nodes) => flyTo(fitView(bounds(nodes), size.w, size.h));
  const centre = () => toWorld(viewRef.current, size.w / 2, size.h / 2);
  const pasteAt = () => pointer.current ?? centre();

  // Wheel: pan, pinch / ⌘ zooms; WebKit pinch gestures. Native listeners so preventDefault works.
  // --- engine --- the input moves the camera only (engine/input.ts); nothing re-renders.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    // Panels on the canvas (comments, help) scroll themselves.
    return attachCameraInput(el, cam, (t) => !!(t as HTMLElement | null)?.closest?.("input, textarea, [data-overlay]"), () => !!gRef.current);
  }, [cam]);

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
      base.color = stickyColor;
      if (me && me !== "Me") base.author = me;
      if (fac.privateMode) base.hidden = true; // --- facilitation ---
    }
    return { ...base, ...extra };
  };

  const addNodes = (nodes: CanvasNode[], edges: CanvasEdge[] = [], edit?: string, base: CanvasDoc = docRef.current) => {
    // Frames go first so they stay behind what they contain.
    const frames = nodes.filter((n) => n.type === "group");
    const rest = nodes.filter((n) => n.type !== "group");
    if (edit && nodes.length === 1) {
      setDraft({ node: nodes[0], edges, previous: [...sel] });
      const v = cam.view;
      const pos = revealStep(nodes[0], v, size.w, size.h);
      if (pos.x !== v.x || pos.y !== v.y) cam.set({ ...v, ...pos });
    } else commit({ ...base, nodes: [...frames, ...base.nodes, ...rest], edges: [...base.edges, ...edges] });
    setSel(new Set(nodes.map((n) => n.id)));
    setEdgeSel(null);
    if (edit) setEditing(edit);
  };

  // --- canvas materials --- a single undo step, including ordinary connectors
  const insertMaterial = (id: string, p: Point) => {
    const m = materialById.get(id);
    if (!m) return;
    const used = taken();
    const { nodes, edges } = placeMaterial(m, p, prefix => {
      const next = newId(prefix, used);
      used.add(next);
      return next;
    });
    for (const n of nodes) if (n.type === "sticky") {
      if (fac.privateMode) n.hidden = true;
      if (me && me !== "Me" && nodes.length === 1) n.author = me;
    }
    const single = nodes.length === 1 ? nodes[0] : null;
    addNodes(nodes, edges, single && m.id !== "dot" ? single.id : undefined);
    if (m.family === "Walls") {
      setSel(new Set());
      flyTo(fitView(bounds(nodes), size.w, size.h, 80, 1));
    }
    rememberMaterial(m);
    setPanel(null);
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

  // --- process flow --- branch labels remain editable through the connector label editor.
  const processEdge = (src: CanvasNode, side: Side, to: string, toSide: Side): CanvasEdge => {
    const label = src.shape === "decision" ? (side === "right" ? "Yes" : side === "bottom" ? "No" : undefined) : undefined;
    return { id: newId("edge", taken()), fromNode: src.id, fromSide: side, toNode: to, toSide, label, style: { route: "elbow" } };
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
    if (src.shape === "decision") created.shape = "rect";
    addNodes([created], [processEdge(src, side, created.id, opposite[side])], created.id);
  };

  // --- content --- templates v2: place into free space, record the script,
  // and start typing in the first prompt sticky (open → pick → type).
  const insertTemplate = (t: BoardTemplate) => {
    setPanel(null);
    const ids = taken();
    const p = placeTemplate(docRef.current, t, centre(), (prefix) => {
      const n = newId(prefix, ids);
      ids.add(n);
      return n;
    });
    commit(p.doc);
    setSel(new Set(p.first ? [p.first] : []));
    setEdgeSel(null);
    flyTo(fitView(p.bounds, size.w, size.h, 64, 1));
    if (p.first) setEditing(p.first);
    else refocus();
  };
  const saveTemplate = async (meta: TemplateMeta, selection: boolean) => {
    try {
      const path = await boardAi.saveTemplate({ ...meta }, templateCanvas(docRef.current, selection ? sel : null, meta));
      notify(`Saved as a template: ${path}`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const actionCtx = { path: board.path, doc, sel, commit: (next: CanvasDoc) => commit(next), flush };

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
  // --- engine --- items on the scene canvas are hit geometrically through the
  // spatial index; live DOM items (editing, Markdown, live cards) by their element.

  /** What is under the pointer: an item (topmost) or else a connector. */
  const hitAt = (target: EventTarget | null, p: Point): { id?: string; edge?: string } => {
    const el = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-id]");
    if (el?.dataset.id) return { id: el.dataset.id };
    const k = cam.view.k;
    const n = eng.scene.hitNode(p, 4 / k);
    if (n && n.type !== "group") return { id: n.id };
    const ed = eng.scene.hitEdge(p, 10 / k, undefined, k);
    if (ed) return { edge: ed };
    return n ? { id: n.id } : {};
  };

  /** Clear the gesture previews on the canvas. */
  const clearPreviews = () => {
    const o = overlay();
    if (!o) return;
    o.marquee = null;
    o.connect = null;
    o.flowPreview = null;
    o.magnet = null;
    o.ink = null;
    o.guides = { xs: [], ys: [] };
    cam.invalidate();
  };

  /** Move items without a commit (the stash): the canvas and the DOM layer follow. */
  const stashNodes = (list: CanvasNode[], ports?: Map<string, CanvasEdge>) => {
    eng.scene.patch(list, ports);
    eng.stash.set(list);
    cam.invalidate();
  };

  /** The document with the stashed items in it (one write per gesture). */
  const withStash = (d: CanvasDoc): CanvasDoc => {
    const st = eng.stash.nodes;
    return st.size ? { ...d, nodes: d.nodes.map((n) => st.get(n.id) ?? n) } : d;
  };

  // --- process flow --- cancellation restores scene geometry before the next hit test.
  const cancelGesture = () => {
    const gesture = gRef.current;
    if (!gesture) return;
    const base = gesture.kind === "move" && gesture.dup ? gesture.before : docRef.current;
    eng.scene.patch([...eng.stash.nodes.keys()].flatMap(id => {
      const original = byId.get(id);
      return original ? [original] : [];
    }), gesture.kind === "move" && gesture.ports?.size ? new Map(base.edges.map(e => [e.id, e])) : undefined);
    eng.stash.clear();
    if (gesture.kind === "move" && gesture.dup) {
      setDoc(base);
      docRef.current = base;
      setSel(new Set(gesture.sel0));
    }
    if (gesture.kind === "pan") cam.set({ ...cam.view, x: gesture.vx, y: gesture.vy });
    clearPreviews();
    setGesture(null);
  };

  const insertionTarget = (node: CanvasNode) => {
    if (node.type !== "shape") return null;
    const k = cam.view.k;
    const id = eng.scene.hitEdge(centerOf(node), 12 / k, node.id, k);
    return id ? eng.scene.edgeGeo.get(id) : null;
  };

  const onPointerDown = (e: RPE<HTMLDivElement>) => {
    if (editing || editingEdge || gRef.current || e.button > 1) return;
    setPanel(null);
    setFlowAction(null);
    // Keep keyboard ownership through pointer capture, including when a handle unmounts.
    e.preventDefault();
    root.current?.focus({ preventScroll: true });
    const target = e.target as HTMLElement;
    const p = world(e);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointers (benchmark) have no capture */
    }
    cam.stop(); // --- engine --- a touch stops a slide or a flight

    if (e.button === 1 || space.current || tool === "hand") {
      setGesture({ kind: "pan", sx: e.clientX, sy: e.clientY, vx: cam.view.x, vy: cam.view.y, samples: [] });
      return;
    }
    const handle = target.closest<HTMLElement>("[data-handle]");
    if (handle) {
      const id = handle.dataset.node!;
      const h = handle.dataset.handle!;
      if (h === "from" || h === "to") {
        const edge = eng.scene.edgeGeo.get(handle.dataset.edge!)?.e;
        if (edge) setGesture({ kind: "reconnect", edge, end: h });
      } else if (h === "resize") {
        const n = byId.get(id)!;
        setGesture({ kind: "resize", id, start: p, x: n.x, y: n.y, w: n.width, h: n.height, before: doc });
      } else if (h === "rotate") {
        const n = byId.get(id)!;
        setGesture({ kind: "rotate", id, c: centerOf(n), before: doc });
      } else if (h === "end0" || h === "end1") setGesture({ kind: "lineEnd", id, end: h === "end0" ? 0 : 1, before: doc });
      else setGesture({ kind: "connect", from: id, side: h as Side, start: p, now: p });
      return;
    }
    if (tool === "pen") {
      setGesture({ kind: "ink", points: [p] });
      return;
    }
    if (tool === "comment") {
      e.preventDefault(); // --- conventions/ux --- the composer keeps the focus
      // On the item or connector under the pointer, else on the board here.
      const h = hitAt(target, p);
      setComposer({ target: h.id ?? h.edge, at: p });
      if (!e.shiftKey) setTool("select");
      return;
    }
    if (tool === "line") {
      const m = magnet(eng.scene, p, null, cam.view.k);
      setGesture({ kind: "line", start: m.node ? m.p : p, now: p, from: m.node?.id ?? null, fromSide: m.side ?? undefined });
      return;
    }
    if (tool !== "select") {
      // --- conventions/ux --- keep the browser from moving focus back to the
      // board on mousedown: the new item's editor must receive the typing.
      e.preventDefault();
      // --- canvas materials --- the library occupies the existing shape tool slot
      if (tool === "shape") {
        insertMaterial(materialId, p);
        if (!e.shiftKey) setTool("select");
        return;
      }
      const n = createNode(tool, p);
      addNodes([n], [], n.type === "group" || n.type === "table" ? undefined : n.id);
      if (!e.shiftKey) setTool("select");
      return;
    }
    const h = hitAt(target, p);
    if (h.edge) {
      setEdgeSel(h.edge);
      setSel(new Set());
      return;
    }
    if (h.id) {
      const id = h.id;
      const n = byId.get(id);
      if (fac.onItemPointer(n, e)) return; // --- facilitation --- a click votes during a voting session
      // A click selects the whole group; a second click on a member of the selected group picks that member.
      const gid = groupOf(n);
      const whole = gid ? expandGroups(doc.nodes, [id]) : null;
      let next = sel;
      if (e.shiftKey) {
        next = new Set(sel);
        const ids = whole ?? new Set([id]);
        if (next.has(id)) for (const x of ids) next.delete(x);
        else for (const x of ids) next.add(x);
      } else if (!sel.has(id)) next = whole ?? new Set([id]);
      const refine = !e.shiftKey && whole && sel.has(id) && sel.size > 1 && [...whole].every((x) => sel.has(x)) ? id : undefined;
      setSel(next);
      setEdgeSel(null);
      // Frames carry what sits inside them; locked items stay put.
      const moving = new Set([...next].filter((m) => !byId.get(m)?.locked));
      for (const m of [...moving]) if (byId.get(m)?.type === "group") for (const c of frameMembers(doc.nodes, m)) if (!byId.get(c)?.locked) moving.add(c);
      // ⌥-drag moves a copy (with the connectors among the copies).
      if (e.altKey && !fac.voteLive && moving.size) {
        const d = duplicate(doc, moving, 0, 0);
        const origCopy = new Map<string, Point>();
        for (const n of d.doc.nodes.slice(doc.nodes.length)) origCopy.set(n.id, { x: n.x, y: n.y });
        setDoc(d.doc);
        docRef.current = d.doc;
        setSel(new Set(d.created));
        setGesture({ kind: "move", start: p, orig: origCopy, before: doc, moved: false, dup: true, sel0: [...next] });
        return;
      }
      const orig = new Map<string, Point>();
      for (const m of moving) {
        const x = byId.get(m);
        if (x) orig.set(m, { x: x.x, y: x.y });
      }
      if (orig.size) setGesture({ kind: "move", start: p, orig, before: doc, moved: false, refine });
      else if (refine) setGesture({ kind: "move", start: p, orig, before: doc, moved: false, refine });
      return;
    }
    setEdgeSel(null);
    if (!e.shiftKey) setSel(new Set());
    setGesture({ kind: "box", start: p, now: p, add: e.shiftKey });
  };

  const onPointerMove = (e: RPE<HTMLDivElement>) => {
    const g = gRef.current;
    const p = world(e);
    pointer.current = p;
    const o = overlay();
    const k = cam.view.k;
    if (!g) {
      // Hover outline (drawn on the canvas).
      if (o && (e.target === e.currentTarget || (e.target as HTMLElement).tagName === "CANVAS")) {
        const id = eng.scene.hitNode(p, 4 / k)?.id ?? null;
        if (id !== o.hover) {
          o.hover = id;
          cam.invalidate();
        }
      }
      return;
    }
    if (g.kind === "pan") {
      g.samples.push({ t: performance.now(), x: e.clientX, y: e.clientY });
      if (g.samples.length > 12) g.samples.shift();
      cam.set({ ...cam.view, x: g.vx + e.clientX - g.sx, y: g.vy + e.clientY - g.sy });
    } else if (g.kind === "move") {
      let dx = snap(p.x - g.start.x);
      let dy = snap(p.y - g.start.y);
      if (!dx && !dy && !g.moved) return;
      if (!g.moved) {
        g.moved = true;
        setGesture(g);
        const ids = g.orig;
        g.ports = eng.scene.pinMovingPorts(ids);
        g.base = new Map(docRef.current.nodes.filter((n) => ids.has(n.id)).map((n) => [n.id, n]));
        // Snapping candidates once per drag (Excalidraw's SnapCache): what is in view and not moving.
        g.cands = eng.scene.query(visibleRect(cam.view, size.w, size.h, 0)).filter((n) => !ids.has(n.id) && n.type !== "line" && n.type !== "ink");
      }
      const base = g.base!;
      // Smart guides: line up with what is around (not with what moves).
      const moved: Box[] = [];
      for (const [id, oo] of g.orig) {
        const n = base.get(id);
        if (n) moved.push({ x: oo.x + dx, y: oo.y + dy, width: n.width, height: n.height });
      }
      const box = bounds(moved);
      if (box && !e.altKey) {
        const gd = alignGuides(box, g.cands ?? [], GUIDE_TOL / k);
        dx += gd.dx;
        dy += gd.dy;
        setGuides({ xs: gd.xs, ys: gd.ys });
      } else setGuides({ xs: [], ys: [] });
      const list: CanvasNode[] = [];
      for (const [id, oo] of g.orig) {
        const n = base.get(id);
        if (n) list.push({ ...n, x: oo.x + dx, y: oo.y + dy });
      }
      stashNodes(list, g.ports);
      const target = list.length === 1 && sel.size === 1 && !g.dup ? insertionTarget(list[0]) : null;
      if (o && target) {
        const node = list[0];
        const [incoming, outgoing] = splitEdge(target.e, target.a, node, target.b, "");
        o.flowPreview = { paths: [edgePath(target.a, node, incoming).d, edgePath(node, target.b, outgoing).d], caption: anchor(node, "top") };
      } else if (o) o.flowPreview = null;
    } else if (g.kind === "resize") {
      const n = byId.get(g.id);
      if (n) stashNodes([{ ...n, ...resizeRotated({ ...n, x: g.x, y: g.y }, g.start, p, g.w, g.h, snap) }]);
    } else if (g.kind === "rotate") {
      const n = byId.get(g.id);
      const deg = angleTo(g.c, p, e.shiftKey);
      if (n) stashNodes([{ ...n, rotation: deg || undefined }]);
    } else if (g.kind === "box") {
      g.now = p;
      if (o) o.marquee = { x: Math.min(g.start.x, p.x), y: Math.min(g.start.y, p.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) };
      cam.invalidate();
    } else if (g.kind === "reconnect") {
      const entry = eng.scene.edgeGeo.get(g.edge.id);
      if (!entry || !o) return;
      const fixed = g.end === "from" ? entry.b : entry.a;
      const m = magnet(eng.scene, p, fixed.id, k);
      o.magnet = m.node ? { box: m.node, p: m.p } : null;
      o.connect = m.node ? null : { from: g.end === "from" ? entry.geo.to : entry.geo.from, to: p, dashed: true };
      if (m.node && m.side) {
        const preview = reconnect(g.edge, g.end, m.node.id, m.side);
        o.flowPreview = { paths: [edgePath(g.end === "from" ? m.node : fixed, g.end === "from" ? fixed : m.node, preview).d] };
      } else o.flowPreview = null;
      cam.invalidate();
    } else if (g.kind === "connect" || g.kind === "line") {
      g.now = g.kind === "line" && e.shiftKey ? snap45(g.start, p) : p;
      const m = magnet(eng.scene, g.now, g.from, k);
      if (o) {
        o.flowPreview = null;
        const from = g.kind === "connect" ? byId.get(g.from) : null;
        const start = g.kind === "connect" ? (from ? anchor(from, g.side) : null) : g.start;
        o.connect = start ? { from: start, to: m.node ? m.p : g.now, dashed: g.kind === "connect" } : null;
        o.magnet = m.node ? { box: m.node, p: m.p } : null;
        if (g.kind === "connect" && from && m.node && m.side) {
          o.connect = null;
          o.flowPreview = { paths: [edgePath(from, m.node, { fromSide: g.side, toSide: m.side, style: { route: "elbow" } }).d] };
        }
      }
      cam.invalidate();
    } else if (g.kind === "lineEnd") {
      const n = byId.get(g.id);
      const ends = n && lineEnds(n);
      if (!n || !ends) return;
      const m = magnet(eng.scene, p, null, k);
      const q = m.node ? m.p : p;
      const [a, b] = g.end === 0 ? [q, ends[1]] : [ends[0], q];
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { x: _x, y: _y, width: _w, height: _h, points: _p, ...rest } = n;
      if (o) o.magnet = m.node ? { box: m.node, p: m.p } : null;
      stashNodes([lineNode(n.id, a, b, rest)]);
    } else if (g.kind === "ink") {
      const last = g.points[g.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5 / k) {
        g.points.push(p);
        if (o) o.ink = { points: g.points, color: pen.color ? PRESETS[pen.color] : eng.renderer!.P.bone, width: pen.width, dash: dashPattern(pen.dash, pen.width) };
        cam.invalidate();
      }
    }
  };


  const onPointerUp = (e: RPE<HTMLDivElement>) => {
    const g = gRef.current;
    setGesture(null);
    clearPreviews();
    if (!g) return;
    const p = world(e);
    if (g.kind === "pan") {
      // --- engine --- a released hand / Space drag keeps sliding (friction in camera.ts).
      const v = releaseVelocity(g.samples, performance.now());
      cam.fling(v.vx, v.vy);
      return;
    }
    if (g.kind === "move" && !g.moved) {
      // ⌥-click without a drag makes no copy; a click on a member of the selected group picks it.
      if (g.dup) {
        setDoc(g.before);
        docRef.current = g.before;
        setSel(new Set(g.sel0 ?? []));
      } else if (g.refine) setSel(new Set([g.refine]));
    }
    if (g.kind === "move" && g.dup && !g.moved) return;
    if (g.kind === "move" && g.moved) {
      // One write per drag: the stash goes into the document now.
      const moved = withStash(docRef.current);
      const d = g.ports?.size ? { ...moved, edges: moved.edges.map(e => {
        const pin = g.ports!.get(e.id);
        return pin ? { ...e, fromSide: e.fromSide ?? pin.fromSide, toSide: e.toSide ?? pin.toSide } : e;
      }) } : moved;
      const node = eng.stash.nodes.size === 1 && sel.size === 1 && !g.dup ? eng.stash.nodes.values().next().value : null;
      const target = node && insertionTarget(node);
      eng.stash.clear();
      commit(target && node ? insertStep(d, target.e, node, newId("edge", taken())) : d, g.before);
    } else if (g.kind === "reconnect") {
      const d = docRef.current;
      const edge = d.edges.find(ed => ed.id === g.edge.id);
      if (!edge) return;
      const fixed = g.end === "from" ? edge.toNode : edge.fromNode;
      const m = magnet(eng.scene, p, fixed, cam.view.k);
      if (m.node && m.side && (edge[g.end + "Node"] !== m.node.id || edge[g.end + "Side"] !== m.side)) {
        const next = reconnect(edge, g.end, m.node.id, m.side);
        commit({ ...d, edges: d.edges.map(ed => ed === edge ? next : ed) });
      }
    } else if (g.kind === "resize" || g.kind === "lineEnd" || g.kind === "rotate") {
      if (eng.stash.nodes.size) {
        const d = withStash(docRef.current);
        eng.stash.clear();
        commit(d, g.before);
      }
    } else if (g.kind === "box") {
      const r: Box = { x: Math.min(g.start.x, p.x), y: Math.min(g.start.y, p.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) };
      if (r.width < 4 && r.height < 4) return;
      const picked = eng.scene
        .query(r)
        .filter((n) => (n.type === "group" ? contains(r, n) && intersects(r, n) && r.width >= n.width * 0.9 : intersects(r, nodeBox(n))))
        .map((n) => n.id);
      setSel(expandGroups(doc.nodes, [...(g.add ? sel : []), ...picked]));
    } else if (g.kind === "connect") {
      const src = byId.get(g.from)!;
      // A click (no drag) on a side dot adds the next step beside it.
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < 4 / cam.view.k) {
        stepBeside(src, g.side);
        return;
      }
      const target = magnet(eng.scene, p, g.from, cam.view.k).node;
      if (target) {
        if (doc.edges.some((x) => x.fromNode === g.from && x.toNode === target.id)) return;
        commit({ ...doc, edges: [...doc.edges, processEdge(src, g.side, target.id, nearestSide(target, p))] });
      } else {
        const t: Placeable = src.type === "shape" || src.type === "text" ? src.type : "sticky";
        const created = createNode(t, p, { color: src.color, shape: src.shape, style: src.style, text: "" });
        if (src.shape === "decision") created.shape = "rect";
        addNodes([created], [processEdge(src, g.side, created.id, opposite[g.side])], created.id);
      }
    } else if (g.kind === "line") {
      const end = magnet(eng.scene, g.now, g.from, cam.view.k);
      if (Math.hypot(g.now.x - g.start.x, g.now.y - g.start.y) < 6 / cam.view.k) return;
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
    const target = document.elementFromPoint(e.clientX, e.clientY) ?? e.target;
    const h = hitAt(target, world(e));
    if (h.edge) {
      setEditingEdge(h.edge);
      return;
    }
    if (h.id) {
      const n = byId.get(h.id);
      if (n && !n.locked && ["sticky", "text", "shape", "group", "table", "icon", "line"].includes(n.type)) setEditing(n.id);
      else if (n?.type === "node_card" && n.node_ref && (target as HTMLElement | null)?.tagName === "CANVAS") onOpen(n.node_ref);
      return;
    }
    const n = createNode("sticky", world(e), { text: "" });
    addNodes([n], [], n.id);
  };

  const commitText = (id: string, text: string | null) => {
    setEditing(null);
    // Keep keyboard focus on the canvas so Tab / ⏎ continue the mindmap.
    refocus();
    if (draft?.node.id === id) {
      setDraft(null);
      const base = docRef.current;
      if (text === null || draft.edges.some(e => !base.nodes.some(n => n.id === e.fromNode))) {
        setSel(new Set(draft.previous));
        return;
      }
      commit({ ...base, nodes: [...base.nodes, { ...draft.node, text: text || undefined }], edges: [...base.edges, ...draft.edges] });
      return;
    }
    if (text === null) return;
    const n = byId.get(id);
    if (!n) return;
    const key = n.type === "group" ? "label" : "text";
    if ((n[key] ?? "") === text) return;
    // --- content --- a prompt sticky someone wrote on is a normal sticky
    commit({ ...doc, nodes: doc.nodes.map((x) => (x.id === id ? { ...clearPrompt(x, text), [key]: text || undefined } : x)) });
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
      return { ...n, id, x: n.x + dx, y: n.y + dy, votes: undefined, reactions: undefined };
    });
    const grouped = regroup(nodes, () => {
      const gid = newId("group", ids);
      ids.add(gid);
      return gid;
    });
    const edges = c.edges.map((e) => {
      const id = newId("edge", ids);
      ids.add(id);
      return { ...e, id, fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! };
    });
    addNodes(grouped, edges);
    return true;
  };

  const onPaste = (e: React.ClipboardEvent) => {
    if (editing || editingEdge || cardQuery !== null || composer) return;
    if ((e.target as HTMLElement).closest("input, textarea, [data-overlay]")) return;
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
    const created = paras.map((t, i) => createNode("sticky", { x: c.x + (i % 5) * 224, y: c.y + Math.floor(i / 5) * 224 }, { text: t.trim() }));
    addNodes(created);
  };

  // ---- comments, reactions, export ----------------------------------------

  const toggleMinimap = () =>
    setMinimap((v) => {
      try {
        localStorage.setItem("us-minimap", v ? "0" : "1");
      } catch {
        /* the toggle still works for this session */
      }
      return !v;
    });

  const threads = getComments(doc);

  const firstLine = (n: CanvasNode | undefined) => (n?.type === "group" ? n.label : n?.text ?? n?.label)?.split("\n")[0]?.trim() ?? "";

  const threadLabel = (t: CommentThread): string => {
    if (!t.target) return "On the board";
    const n = byId.get(t.target);
    if (n) {
      const name = firstLine(n);
      return `On ${name ? `“${name.slice(0, 48)}”` : n.type === "group" ? "a frame" : `a ${n.type.replace("_", " ")}`}`;
    }
    const ed = doc.edges.find((x) => x.id === t.target);
    if (ed) return `On the connector ${firstLine(byId.get(ed.fromNode))} → ${firstLine(byId.get(ed.toNode))}`;
    return "On a removed item";
  };

  const postComment = (text: string) => {
    if (!composer) return;
    const id = newId("comment", new Set([...taken(), ...threads.map((t) => t.id)]));
    commit(addThread(doc, { id, author: me, text, ...(composer.target ? { target: composer.target } : { x: Math.round(composer.at.x), y: Math.round(composer.at.y) }) }));
    setComposer(null);
    setActiveThread(id);
    refocus();
    notify("Comment added");
  };

  const focusThread = (t: CommentThread) => {
    setActiveThread(t.id);
    setCommentsOpen(true);
    const n = t.target ? byId.get(t.target) : null;
    const ed = t.target && !n ? doc.edges.find((x) => x.id === t.target) : null;
    let c: Point | null = n ? centerOf(nodeBox(n)) : t.x !== undefined ? { x: t.x, y: t.y ?? 0 } : null;
    if (ed) {
      const a = byId.get(ed.fromNode);
      const b = byId.get(ed.toNode);
      if (a && b) c = edgePath(a, b, ed).mid;
      setEdgeSel(ed.id);
      setSel(new Set());
    } else if (n) {
      setSel(new Set([n.id]));
      setEdgeSel(null);
    }
    // Keep the thread's item in view, left of the panel.
    const at = c;
    if (at) flyTo((v) => ({ ...v, x: (size.w - 340) / 2 - at.x * v.k, y: size.h / 2 - at.y * v.k }));
  };

  const runExport = async (format: ExportFormat, selection: boolean) => {
    setPanel(null);
    setExporting(true);
    try {
      await flush();
      const name = await exportBoard(format, {
        doc: docRef.current,
        selection: selection ? sel : null,
        markdown: topology.markdown,
        vault: vaultPath,
        live,
        title: doc.title ?? board.path.split("/").pop()?.replace(/\.canvas\.json$/, "") ?? "Board",
      });
      if (name) notify(`Exported ${name.split("/").pop()}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setExporting(false);
      refocus();
    }
  };

  // --- canvas-mermaid --- a parsed flowchart lands beside the board as one undo step
  const importMermaid = async (source: string) => {
    const imported = await api.parseBoardMermaid(source);
    const area = bounds(imported.nodes.map(nodeBox));
    if (!area) throw new Error("The flowchart has no items to import.");
    const base = docRef.current;
    const existing = bounds(base.nodes.map(nodeBox));
    const dx = existing ? existing.x + existing.width + 96 - area.x : 0;
    const dy = existing ? existing.y - area.y : 0;
    const used = taken();
    const ids = new Map<string, string>();
    const nodes = imported.nodes.map((node) => {
      const id = newId(node.type, used);
      used.add(id);
      ids.set(node.id, id);
      return { ...node, id, x: node.x + dx, y: node.y + dy };
    });
    const edges = imported.edges.map((edge) => {
      const id = newId("edge", used);
      used.add(id);
      return { ...edge, id, fromNode: ids.get(edge.fromNode)!, toNode: ids.get(edge.toNode)! };
    });
    addNodes(nodes, edges, undefined, base);
    flyTo(fitView({ ...area, x: area.x + dx, y: area.y + dy }, size.w, size.h, 96, 1));
    notify("Imported Mermaid flowchart");
  };

  // ---- keyboard ---------------------------------------------------------

  const frames = useMemo(() => frameOrder(doc.nodes), [doc.nodes]);

  const reorder = (where: "front" | "back") => {
    const picked = doc.nodes.filter((n) => sel.has(n.id));
    const rest = doc.nodes.filter((n) => !sel.has(n.id));
    commit({ ...doc, nodes: where === "front" ? [...rest, ...picked] : [...picked, ...rest] });
  };

  const zoomToSelection = () => {
    const b = bounds(selNodes.map(nodeBox));
    if (b) flyTo(fitView(b, size.w, size.h, 96, 2));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // --- conventions/ux --- while an item is edited, a key that reaches the
    // board belongs to its editor: move the focus there, never run a tool.
    if (editing && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      const ed = root.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit text"]');
      if (ed && document.activeElement !== ed) ed.focus();
      return;
    }
    if (editing || editingEdge || cardQuery !== null || composer) return;
    if ((e.target as HTMLElement).closest("input, textarea, select, [data-overlay]")) return;
    if ((e.target as HTMLElement).closest("button") && [" ", "Enter", "Tab"].includes(e.key)) return;
    if (help) {
      if (e.key === "Escape" || e.key === "?") setHelp(false);
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (gRef.current) {
      if (e.key === "Escape") { e.preventDefault(); cancelGesture(); }
      return;
    }
    if (!mod && !e.altKey && (k === "/" || (k === "j" && (edgeSel || single)))) {
      e.preventDefault();
      setFlowAction(k === "/" ? "find" : edgeSel ? (e.shiftKey ? "from" : "to") : e.shiftKey ? "insert" : "join");
      return;
    }
    if (e.key === "F6" && barRef.current) {
      e.preventDefault();
      barRef.current.querySelector<HTMLElement>("select,button")?.focus();
      return;
    }
    if (fac.onKey(e)) return; // --- facilitation --- present, timer, vote, laser, reactions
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
    if (mod && k === "g" && sel.size) {
      e.preventDefault();
      if (e.shiftKey) commit(ungroupNodes(doc, sel));
      else if (sel.size > 1) commit(groupNodes(doc, sel, newId("group", taken())));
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
    // --- content --- ⌥G tidy, ⌥F arrange in frames, ⌥M mind map, ⌥S stack, ⌥D spread, ⌥K cluster by topic
    const lay = layoutForKey(e);
    if (lay) {
      e.preventDefault();
      if (!runBoardLayout(actionCtx, lay)) notify(lay === "tidy" || lay === "stack" || lay === "spread" ? "Select two or more items first." : "Nothing to arrange.");
      return;
    }
    if (e.altKey && !mod && e.code === "KeyK") {
      e.preventDefault();
      void startCluster(actionCtx);
      return;
    }
    if (mod) return;
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      if (edgeSel) {
        commit(dropOrphanComments({ ...doc, edges: doc.edges.filter((x) => x.id !== edgeSel) }));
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
      if (single?.type === "shape") stepBeside(single, e.shiftKey ? "bottom" : "right");
      else mindmap("child");
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (edgeSel) { setEditingEdge(edgeSel); return; }
      if (tool === "shape") {
        const n = createNode("shape", centre());
        addNodes([n], [], n.id);
        setPanel(null); setTool("select"); return;
      }
      if (sel.size === 1 && e.shiftKey) setEditing([...sel][0]);
      else if (sel.size === 1) mindmap("sibling");
      return;
    }
    // --- stage v4 --- ⌃⌘F toggles the stage; Esc with nothing selected leaves it
    if ((e.ctrlKey && e.metaKey && k === "f") || (!isMac && e.key === "F11")) { // --- windows --- F11 there
      e.preventDefault();
      toggleStage();
      return;
    }
    if (e.key === "Escape") {
      if (stage && !sel.size && !edgeSel && tool === "select" && !panel) useStage.getState().set(false);
      setSel(new Set());
      setEdgeSel(null);
      setTool("select");
      setPanel(null);
      return;
    }
    if (e.key === "?") {
      setHelp(true);
      return;
    }
    if (e.shiftKey && e.code === "Digit2") {
      e.preventDefault();
      zoomToSelection();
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
    else if (k === "+" || k === "=") flyTo((v) => zoomAround(v, size.w / 2, size.h / 2, 1.2));
    else if (k === "-") flyTo((v) => zoomAround(v, size.w / 2, size.h / 2, 1 / 1.2));
    else if (k === "k") setCardQuery("");
    else if (k === "m") toggleMinimap();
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

  // --- facilitation --- presenting (animated camera), timer, voting sessions, private mode, laser, celebrate
  const fac = useBoardFacilitation({ doc, docRef, commit, view, viewRef, setView, size, root, me, sel, setSel, panel, setPanel, notify, refocus });

  // ---- derived ----------------------------------------------------------

  const selNodes = useMemo(() => [...sel].map((id) => byId.get(id)).filter((n): n is CanvasNode => !!n), [sel, byId]);
  const single = selNodes.length === 1 ? selNodes[0] : null;
  // Groups whose members are all selected get a dashed outline.
  const selGroups = useMemo(() => {
    const out: Box[] = [];
    const seen = new Set<string>();
    for (const n of selNodes) {
      const gid = groupOf(n);
      if (!gid || seen.has(gid)) continue;
      seen.add(gid);
      const members = doc.nodes.filter((x) => groupOf(x) === gid);
      if (members.every((m) => sel.has(m.id))) {
        const b = bounds(members.map(nodeBox));
        if (b) out.push(b);
      }
    }
    return out;
  }, [selNodes, doc.nodes, sel]);
  const selEdge = edgeSel ? doc.edges.find((e) => e.id === edgeSel) ?? null : null;
  // --- process flow --- keyboard actions target the same edge IDs and commit once.
  const pickFlowTarget = (id: string, extend: boolean) => {
    setFlowAction(null);
    refocus();
    const edge = eng.scene.edgeGeo.get(id);
    const node = byId.get(id);
    if (flowAction === "find") {
      setEdgeSel(edge ? id : null);
      setSel(node ? expandGroups(doc.nodes, [...(extend ? sel : []), id]) : new Set());
      const box = node ?? (edge ? { ...edge.geo.mid, width: 0, height: 0 } : null);
      if (box) cam.set({ ...cam.view, ...revealStep(box, cam.view, size.w, size.h) });
    } else if (flowAction === "insert" && single && edge && !single.locked && single.type === "shape") {
      const step = { ...single, x: snap(edge.geo.mid.x - single.width / 2), y: snap(edge.geo.mid.y - single.height / 2) };
      const d = { ...doc, nodes: doc.nodes.map(n => n.id === single.id ? step : n) };
      commit(insertStep(d, edge.e, step, newId("edge", taken())));
    } else if (flowAction === "join" && single && node && !doc.edges.some(e => e.fromNode === single.id && e.toNode === id)) {
      const [start, end] = facingSides(single, node);
      commit({ ...doc, edges: [...doc.edges, processEdge(single, start, id, end)] });
    } else if ((flowAction === "from" || flowAction === "to") && selEdge && node) {
      const fixed = byId.get(flowAction === "from" ? selEdge.toNode : selEdge.fromNode);
      if (fixed) {
        const next = reconnect(selEdge, flowAction, id, nearestSide(node, centerOf(fixed)));
        commit({ ...doc, edges: doc.edges.map(e => e.id === selEdge.id ? next : e) });
      }
    }
  };
  const votes = useMemo(() => doc.nodes.filter((n) => (n.votes ?? 0) > 0).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0)), [doc.nodes]); // --- engine --- memoised
  const g = gCursor; // --- engine --- the kind of gesture in progress (the gesture itself is in gRef)

  // --- engine --- what the canvas overlay pass draws from React state
  useLayoutEffect(() => {
    const o = eng.renderer?.overlay;
    if (!o) return;
    o.sel = sel;
    o.edgeSel = edgeSel;
    o.selGroups = g?.startsWith("move:") ? [] : selGroups;
    cam.invalidate();
  }, [eng.renderer, sel, edgeSel, selGroups, cam, g]);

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

  // Screen position of the style bar: above the selection.
  const selBox = selEdge
    ? (() => {
        const a = byId.get(selEdge.fromNode);
        const b = byId.get(selEdge.toNode);
        if (!a || !b) return null;
        const m = edgePath(a, b, selEdge).mid;
        return { x: m.x, y: m.y - 24, width: 0, height: 0 };
      })()
    : bounds(selNodes.map(nodeBox));
  const showBar = tool === "select" && !editing && !editingEdge && !g && (selEdge || selNodes.length > 0) && selBox && !fac.presenting;
  const barShown = !!showBar && !flowAction;
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el || !barShown) return;
    const measure = () => setBarW(el.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [barShown]);
  // High enough to leave the rotate handle (28 px above the item) free.
  const barLift = single && !selEdge && single.type !== "group" && single.type !== "line" && single.type !== "ink" ? 88 : 56;
  const barPos = (v: View) =>
    selBox
      ? { left: Math.max(8, Math.min(size.w - barW - 8, (selBox.x + selBox.width / 2) * v.k + v.x - barW / 2)), top: Math.max(8, selBox.y * v.k + v.y - barLift) }
      : { left: 0, top: 0 };
  const { left: barLeft, top: barTop } = barPos(cam.view);
  // --- engine --- the style bar follows the camera frame by frame (no React render)
  const barPosRef = useRef(barPos);
  barPosRef.current = barPos;
  useEffect(
    () =>
      cam.onFrame((v) => {
        const el = barRef.current;
        if (!el) return;
        const q = barPosRef.current(v);
        el.style.left = `${q.left}px`;
        el.style.top = `${q.top}px`;
      }),
    [cam],
  );

  const patchSelected = (patch: (n: CanvasNode) => CanvasNode) => commit({ ...doc, nodes: doc.nodes.map((n) => (sel.has(n.id) ? patch(n) : n)) });
  const patchEdge = (patch: (e: CanvasEdge) => CanvasEdge) => commit({ ...doc, edges: doc.edges.map((e) => (e.id === edgeSel ? patch(e) : e)) });


  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* --- guided workshop --- saved scripts reopen on their own board */}
        {scriptOf(doc) && (
          <WorkshopDesk path={board.path} doc={doc} current={() => docRef.current} commit={commit} flush={() => flush(true)} reload={takeIncoming}
            showCard={(id) => {
              const card = doc.nodes.find(n => n.node_ref === id);
              if (!card) return;
              setSel(new Set([card.id]));
              setView(fitView(nodeBox(card), size.w, size.h, 140, 1.2));
            }}
          />
        )}
        <div className="contents">
        {/* --- stage v4 --- tools live in the Dock at the bottom; the board actions float top right */}
        <div data-overlay="" className="absolute top-3 right-3 z-20 flex h-10 items-center gap-5 border border-rule px-4 whitespace-nowrap text-steel" style={{ background: "var(--stage-chrome)" }} onPointerDown={(e) => e.stopPropagation()}>
          <button aria-pressed={commentsOpen} onClick={() => setCommentsOpen(!commentsOpen)} title="Comments (C to add one)" className={commentsOpen ? "text-bone" : "hover:text-bone"}>
            Comments{threads.filter((t) => !t.resolved).length ? <span className="ml-1.5 font-mono text-[12px] text-bone">{threads.filter((t) => !t.resolved).length}</span> : null}
          </button>
          <button aria-expanded={panel === "export"} disabled={exporting} onClick={() => setPanel(panel === "export" ? null : "export")} className={`${panel === "export" ? "text-bone" : "hover:text-bone"} disabled:opacity-40`}>
            {exporting ? "Exporting…" : "Export ▾"}
          </button>
          {inTauri && board.path.endsWith(".canvas.json") && (
            <button onClick={() => { setPanel(null); setMermaidImportOpen(true); }} className="hover:text-bone">Import Mermaid</button>
          )}
          {/* --- content --- layout and synthesis */}
          <button aria-expanded={panel === "arrange"} onClick={() => setPanel(panel === "arrange" ? null : "arrange")} title="Tidy, cluster by topic, spec, backlog, summary" className={panel === "arrange" ? "text-bone" : "hover:text-bone"}>
            Arrange ▾
          </button>
          {fac.cluster /* --- facilitation --- */}
          {aside && (
            <button aria-pressed={agentsOpen} onClick={toggleAgents} title="Show or hide what agents read" className={agentsOpen ? "text-bone" : "hover:text-bone"}>
              Agents view
            </button>
          )}
          <button aria-pressed={stage} onClick={toggleStage} title={kbd("Stage: the board full screen without the app around it (⌃⌘F, Esc leaves)")} className={stage ? "text-bone" : "hover:text-bone"}>
            {stage ? "Leave stage" : "Stage"}
          </button>
        </div>
          {panel === "export" && (
            <ExportMenu workshop={!!scriptOf(doc)} hasSelection={sel.size > 0} onPick={(f, selection) => void runExport(f, selection)} />
          )}
          {mermaidImportOpen && (
            <MermaidImportDialog onImport={importMermaid} onClose={() => { setMermaidImportOpen(false); refocus(); }} />
          )}
          {/* --- content --- */}
          {panel === "arrange" && <ArrangeMenu {...actionCtx} onClose={() => setPanel(null)} />}
          {panel === "templates" && <TemplatePicker hasSelection={sel.size > 0} onPick={insertTemplate} onSave={saveTemplate} onClose={() => { setPanel(null); refocus(); }} />}
          <ActionPreview {...actionCtx} view={view} onShow={(nodes) => flyTo(fitView(bounds(nodes), size.w, size.h, 96, 1))} onOpen={(path) => onOpen(path)} />
          <Trail trail={trail} doc={doc} view={view} />
          {panel && panel !== "export" && panel !== "facilitate" && panel !== "arrange" && panel !== "templates" && (
            <div data-overlay="" className="absolute bottom-20 left-1/2 z-30 -translate-x-1/2">
              {panel === "shapes" && (
                <MaterialPalette
                  active={tool === "shape" ? materialId : null}
                  onClose={() => { setPanel(null); refocus(); }}
                  onPick={(k) => {
                    setMaterialId(k);
                    setTool("shape");
                    setPanel(null);
                    root.current?.focus({ preventScroll: true });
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
            </div>
          )}
          {!fac.presenting && (
            <Dock
              tool={tool}
              panel={panel}
              stickyColor={stickyColor}
              pen={pen}
              onTool={(t) => {
                setTool(t);
                // --- canvas materials --- the opening palette owns keyboard focus
                if (t !== "shape" && t !== "icon") { setPanel(null); refocus(); }
              }}
              onPanel={(p) => setPanel(p)}
              onStickyColor={(c) => {
                setStickyColor(c);
                setTool("sticky");
                refocus();
              }}
              onPen={setPen}
              onImage={() => void pickImage()}
              onCard={() => setCardQuery("")}
            />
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
          onPointerCancel={cancelGesture}
          onLostPointerCapture={cancelGesture}
          onBlur={() => { space.current = false; }}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => e.key === " " && (space.current = false)}
          onPaste={onPaste}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(MATERIAL_MIME) || e.dataTransfer.types.includes(DRAG_MIME) || e.dataTransfer.types.includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            const p = world(e);
            const item = e.dataTransfer.getData(DRAG_MIME);
            e.preventDefault();
            // --- canvas materials --- drag uses the same geometry and assigns fresh ids
            const material = e.dataTransfer.getData(MATERIAL_MIME);
            if (material) insertMaterial(material, p);
            else if (item) {
              const it = JSON.parse(item) as { kind: "shape" | "icon"; shape?: string; icon?: string };
              const n = it.kind === "shape" ? createNode("shape", p, { shape: it.shape, ...(() => { const [w, h] = shapeDef(it.shape).size; return { width: w, height: h, x: snap(p.x - w / 2), y: snap(p.y - h / 2) }; })() }) : createNode("icon", p, { icon: it.icon });
              addNodes([n], [], n.type === "shape" ? n.id : undefined);
              setPanel(null);
            } else if (e.dataTransfer.files.length) void importFiles([...e.dataTransfer.files], p);
          }}
          className="stage-field focus-line relative min-h-0 flex-1 touch-none overflow-hidden outline-none select-none"
          style={{
            cursor:
              g === "pan" || g === "rotate" ? "grabbing" : g === "move:copy" ? "copy" : g === "move:move" ? "move" : space.current || tool === "hand" ? "grab" : tool === "select" ? "default" : tool === "comment" ? "cell" : "crosshair",
            // --- engine --- the dot grid is drawn (and faded with zoom) on the scene canvas
            backgroundImage: "none",
          }}
        >
          {/* --- engine --- scene canvas: every item that is not live DOM (engine/renderer.ts) */}
          <canvas ref={eng.canvasRef} aria-hidden="true" className="absolute top-0 left-0" />
          {/* --- engine --- DOM layer under one camera transform, set per frame (engine/ActiveLayer.tsx) */}
          <div ref={eng.worldRef} className="absolute top-0 left-0 origin-top-left">
            <ActiveLayer
              scene={eng.scene}
              camera={cam}
              renderer={eng.renderer}
              stash={eng.stash}
              docVersion={doc}
              edges={doc.edges}
              live={live}
              sel={sel}
              editing={editing}
              editingEdge={editingEdge}
              selectedEdge={tool === "select" && !g && !fac.presenting ? selEdge : null}
              onStep={stepBeside}
              handlesFor={single && !editing && tool === "select" && !single.locked && (!g || g.startsWith("move") || g === "resize" || g === "rotate" || g === "lineEnd") ? single.id : null}
              voting={false}
              threads={threads}
              activeThread={activeThread}
              commentsOpen={commentsOpen}
              me={me}
              onCommitText={commitText}
              onCommitCells={commitCells}
              onOpen={onOpen}
              onReact={(id, key) => commit({ ...docRef.current, nodes: docRef.current.nodes.map((x) => (x.id === id ? toggleReaction(x, key, me) : x)) })}
              onFocusThread={focusThread}
              onEdgeLabel={(id, label) => {
                setEditingEdge(null);
                refocus();
                const d = docRef.current;
                const ed = d.edges.find((x) => x.id === id);
                if (ed && label !== (ed.label ?? "")) commit({ ...d, edges: d.edges.map((x) => (x.id === id ? { ...x, label: label || undefined } : x)) });
              }}
            />
            {fac.world /* --- facilitation --- hidden steps, vote marks */}
          </div>
          {flowAction && <FlowPicker doc={doc} action={flowAction}
            exclude={flowAction === "find" ? undefined : selEdge ? (flowAction === "from" ? selEdge.toNode : selEdge.fromNode) : single?.id}
            onPick={pickFlowTarget} onClose={() => { setFlowAction(null); refocus(); }} />}
          {barShown && (
            <div
              ref={barRef}
              className="absolute z-10"
              style={{ left: barLeft, top: barTop, width: "max-content", maxWidth: size.w - 16 }}
            >
              {/* --- process flow --- keep the diagram visible until extended formatting is requested */}
              <FlowBar key={selEdge?.id ?? single?.id} active={selNodes.length > 1 || single?.type === "shape" || !!selEdge} multi={selNodes.length > 1}
                decision={single?.shape === "decision"} edge={!!selEdge}
                onStep={side => single && stepBeside(single, side)} onConnect={() => setFlowAction("join")} onLabel={() => setEditingEdge(edgeSel)}>
              <StyleBar
                nodes={selNodes}
                edge={selEdge}
                onNodes={patchSelected}
                onEdge={patchEdge}
                onOrder={reorder}
                onDelete={() => {
                  commit(dropOrphanComments({ ...doc, edges: doc.edges.filter((x) => x.id !== edgeSel) }));
                  setEdgeSel(null);
                }}
                me={me}
                onAlign={(m) => commit({ ...doc, nodes: alignNodes(doc.nodes, sel, m) })}
                onDistribute={(a) => commit({ ...doc, nodes: distributeNodes(doc.nodes, sel, a) })}
                onGroup={(on) => commit(on ? groupNodes(doc, sel, newId("group", taken())) : ungroupNodes(doc, sel))}
                onReact={(key) => patchSelected((n) => toggleReaction(n, key, me))}
                onComment={() => {
                  const b = selEdge ? selBox : single ? nodeBox(single) : null;
                  if (b) setComposer({ target: selEdge?.id ?? single?.id, at: { x: b.x + b.width, y: b.y } });
                }}
              />
              </FlowBar>
            </div>
          )}
          {fac.overlay /* --- facilitation --- */}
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
          {minimap && !fac.presenting && <Minimap nodes={doc.nodes} camera={cam} onNavigate={(c) => setView((v) => ({ ...v, x: size.w / 2 - c.x * v.k, y: size.h / 2 - c.y * v.k }))} />}
          {composer && (
            <CommentComposer
              x={Math.max(8, Math.min(size.w - 296, composer.at.x * view.k + view.x + 8))}
              y={Math.max(8, Math.min(size.h - 150, composer.at.y * view.k + view.y))}
              label={composer.target ? threadLabel({ id: "", author: "", at: "", text: "", target: composer.target }) : "On the board"}
              onSend={postComment}
              onCancel={() => {
                setComposer(null);
                refocus();
              }}
            />
          )}
          {commentsOpen && (
            <div data-overlay="">
              <CommentsPanel
                threads={threads}
                active={activeThread}
                me={me}
                labelOf={threadLabel}
                onFocus={focusThread}
                onReply={(id, text) => commit(addReply(doc, id, { id: newId("reply", taken()), author: me, text }))}
                onResolve={(id, r) => commit(setResolved(doc, id, r))}
                onDelete={(id) => commit(deleteThread(doc, id))}
                onRename={(name) => {
                  if (!name.trim() || name.trim() === me) return;
                  api
                    .setDisplayName(name.trim())
                    .then(setMe)
                    .catch((e) => setError(errorMessage(e)));
                }}
                onClose={() => {
                  setCommentsOpen(false);
                  refocus();
                }}
              />
            </div>
          )}
          {help && (
            <div data-overlay="">
              <ShortcutHelp
                onClose={() => {
                  setHelp(false);
                  refocus();
                }}
              />
            </div>
          )}
          {!fac.presenting && (
            <div className="absolute right-4 bottom-4 z-10 flex h-8 items-stretch border border-rule bg-carbon font-mono text-[12px] text-steel" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              <button aria-pressed={minimap} onClick={toggleMinimap} title="Minimap (M)" className={`px-2.5 font-sans text-[13px] ${minimap ? "text-bone" : "hover:text-bone"}`}>
                Map
              </button>
              <button onClick={() => flyTo((v) => zoomAround(v, size.w / 2, size.h / 2, 1 / 1.2))} title="Zoom out (−)" aria-label="Zoom out" className="border-l border-line px-2.5 hover:text-bone">
                −
              </button>
              <button onClick={() => fit()} title={kbd("Fit the board (0) · ⇧2 zooms to the selection")} className="w-14 border-l border-line text-center text-bone hover:text-signal">
                <ZoomLabel camera={cam} />
              </button>
              <button onClick={() => flyTo((v) => zoomAround(v, size.w / 2, size.h / 2, 1.2))} title="Zoom in (+)" aria-label="Zoom in" className="border-l border-line px-2.5 hover:text-bone">
                +
              </button>
              <button onClick={() => setHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" className="border-l border-line px-2.5 hover:text-bone">
                ?
              </button>
            </div>
          )}
          {/* --- vault continuity --- defer incoming page links during a board save */}
          <span data-pending-save={saving !== "saved"} className="pointer-events-none absolute bottom-3 left-4 font-mono text-[11px] text-dim">{saving === "saved" ? "Saved" : saving === "saving" ? "Saving" : "Edited"}</span>
        </div>
      </div>

      {aside && agentsOpen && !stage && <aside aria-label="What agents read" className="flex w-[340px] shrink-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-8 pl-8 min-[1600px]:w-[380px]">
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
                onClick={() => flyTo(fitView(f, size.w, size.h, 48, 2))}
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
        <pre className="selectable m-0 overflow-x-auto font-mono text-[11.5px] leading-[1.7] whitespace-pre-wrap text-soft">{readAs === "markdown" ? topology.markdown || "" : topology.mermaid}</pre>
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

const EXPORTS: { f: ExportFormat; label: string; note: string }[] = [
  { f: "png", label: "PNG", note: "image, 2×" },
  { f: "svg", label: "SVG", note: "vector image" },
  { f: "pdf", label: "PDF", note: "one page per frame" },
  { f: "md", label: "Markdown", note: "what agents read" },
  { f: "json", label: "JSON Canvas", note: "the board file" },
  { f: "mmd", label: "Mermaid", note: "whole board as flowchart text" },
];

function ExportMenu({ workshop, hasSelection, onPick }: { workshop: boolean; hasSelection: boolean; onPick: (f: ExportFormat, selection: boolean) => void }) {
  const [selection, setSelection] = useState(hasSelection);
  return (
    <div role="menu" aria-label="Export" className="absolute top-14 right-3 z-30 w-72 border border-rule bg-carbon" onPointerDown={(e) => e.stopPropagation()}>
      {hasSelection && (
        <div role="radiogroup" aria-label="What to export" className="flex gap-5 border-b border-line px-4 py-2.5 text-[13px]">
          {[false, true].map((v) => (
            <button key={String(v)} role="radio" aria-checked={selection === v} onClick={() => setSelection(v)} className={`border-b pb-0.5 ${selection === v ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}>
              {v ? "Selection" : "Whole board"}
            </button>
          ))}
        </div>
      )}
      {EXPORTS.filter((x) => x.f !== "mmd" || inTauri).map((x) => (
        <button key={x.f} role="menuitem" onClick={() => onPick(x.f, selection && (x.f === "png" || x.f === "svg" || x.f === "pdf"))} className="flex w-full items-baseline justify-between gap-4 px-4 py-2 text-left hover:bg-graphite">
          <span className="text-bone">{x.label}</span>
          <span className="text-[12px] text-steel">{workshop && (x.f === "json" || x.f === "md") ? "public workshop wall" : x.f === "pdf" && selection ? "the selection on one page" : x.note}</span>
        </button>
      ))}
    </div>
  );
}

/** --- engine --- the zoom percentage, following the camera without re-rendering the editor. */
function ZoomLabel({ camera }: { camera: Camera }) {
  const pct = useSyncExternalStore(
    (f) => camera.onFrame(f),
    () => Math.round(camera.view.k * 100),
  );
  return <>{pct}%</>;
}
