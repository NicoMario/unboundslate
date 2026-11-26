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
import { Dock } from "./Dock"; // --- stage v4 ---
import { useStage } from "./stage"; // --- stage v4 ---
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, inTauri, type BoardDoc, type CanvasDoc, type CanvasEdge, type CanvasNode, type Dash, type NodeSummary, type Side } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, Telemetry } from "../components/ui";
import { BoardNode, dashArray } from "./BoardNode";
import { DRAG_MIME, IconPalette, ShapePalette } from "./Library";
import { StyleBar } from "./StyleBar";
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
import {
  addReply,
  addThread,
  alignNodes,
  angleTo,
  centerOf,
  corners,
  deleteThread,
  distributeNodes,
  dropOrphanComments,
  expandGroups,
  getComments,
  groupNodes,
  groupOf,
  reactionsOf,
  REACTIONS,
  regroup,
  resizeRotated,
  rotatePoint,
  rotationOf,
  setResolved,
  toggleReaction,
  ungroupNodes,
  type CommentThread,
} from "./mural";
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
  nodeBox,
  removeNodes,
  snap,
  toWorld,
  visibleRect,
  zoomAt,
  type Box,
  type Point,
  type View,
} from "./model";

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
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { kind: "move"; start: Point; orig: Map<string, Point>; before: CanvasDoc; moved: boolean; dup?: boolean; refine?: string; sel0?: string[] }
  | { kind: "resize"; id: string; start: Point; x: number; y: number; w: number; h: number; before: CanvasDoc }
  | { kind: "rotate"; id: string; c: Point; before: CanvasDoc }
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
  // --- stage v4 --- colour of new stickies and the full-screen stage
  const [stickyColor, setStickyColor] = useState("3");
  const stage = useStage((s) => s.on);
  const toggleStage = useStage((s) => s.toggle);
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

  const refocus = () => window.setTimeout(() => root.current?.focus({ preventScroll: true }), 0);

  // The name on new stickies, comments and reactions (app settings, default: the OS user).
  useEffect(() => {
    api
      .getDisplayName()
      .then((n) => n && setMe(n))
      .catch(() => {});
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
      // Panels on the canvas (comments, help) scroll themselves.
      if ((e.target as HTMLElement).closest?.("[data-overlay]")) return;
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
      base.color = stickyColor;
      if (me && me !== "Me") base.author = me;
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
    setView(fitView(p.bounds, size.w, size.h, 64, 1));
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
      const el = target.closest<HTMLElement | SVGElement>("[data-id], [data-edge]");
      const tid = el ? ((el as HTMLElement).dataset.id ?? (el as HTMLElement).dataset.edge) : undefined;
      setComposer({ target: tid, at: p });
      if (!e.shiftKey) setTool("select");
      return;
    }
    if (tool === "line") {
      const m = magnet(doc.nodes, p, null, view.k);
      setGesture({ kind: "line", start: m.node ? m.p : p, now: p, from: m.node?.id ?? null, fromSide: m.side ?? undefined });
      return;
    }
    if (tool !== "select") {
      // --- conventions/ux --- keep the browser from moving focus back to the
      // board on mousedown: the new item's editor must receive the typing.
      e.preventDefault();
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
      for (const m of [...moving]) for (const c of frameMembers(doc.nodes, m)) if (!byId.get(c)?.locked) moving.add(c);
      // ⌥-drag moves a copy (with the connectors among the copies).
      if (e.altKey && !voting && moving.size) {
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
      const cur = g.dup ? new Map(docRef.current.nodes.map((n) => [n.id, n])) : byId;
      const moved = [...g.orig.entries()].map(([id, o]) => {
        const n = cur.get(id)!;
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
      setDoc((d) => ({
        ...d,
        nodes: d.nodes.map((n) => (n.id === g.id ? { ...n, ...resizeRotated({ ...n, x: g.x, y: g.y }, g.start, p, g.w, g.h, snap) } : n)),
      }));
    } else if (g.kind === "rotate") {
      const deg = angleTo(g.c, p, e.shiftKey);
      setDoc((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === g.id ? { ...n, rotation: deg || undefined } : n)) }));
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
    } else if (g.kind === "resize" || g.kind === "lineEnd" || g.kind === "rotate") commit(docRef.current, g.before);
    else if (g.kind === "box") {
      const r: Box = { x: Math.min(g.start.x, p.x), y: Math.min(g.start.y, p.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) };
      if (r.width < 4 && r.height < 4) return;
      const picked = doc.nodes.filter((n) => (n.type === "group" ? contains(r, n) && intersects(r, n) && r.width >= n.width * 0.9 : intersects(r, nodeBox(n)))).map((n) => n.id);
      setSel(expandGroups(doc.nodes, [...(g.add ? sel : []), ...picked]));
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
    if (at) setView((v) => ({ ...v, x: (size.w - 340) / 2 - at.x * v.k, y: size.h / 2 - at.y * v.k }));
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

  // ---- keyboard ---------------------------------------------------------

  const frames = useMemo(() => frameOrder(doc.nodes), [doc.nodes]);

  const reorder = (where: "front" | "back") => {
    const picked = doc.nodes.filter((n) => sel.has(n.id));
    const rest = doc.nodes.filter((n) => !sel.has(n.id));
    commit({ ...doc, nodes: where === "front" ? [...rest, ...picked] : [...picked, ...rest] });
  };

  const zoomToSelection = () => {
    const b = bounds(selNodes.map(nodeBox));
    if (b) setView(fitView(b, size.w, size.h, 96, 2));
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
    if ((e.target as HTMLElement).closest("input, textarea, [data-overlay]")) return;
    if (help) {
      if (e.key === "Escape" || e.key === "?") setHelp(false);
      return;
    }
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
    // --- content --- ⌥T tidy, ⌥C arrange in frames, ⌥M mind map, ⌥S stack, ⌥D spread, ⌥K cluster by topic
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
      mindmap("child");
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (sel.size === 1 && e.shiftKey) setEditing([...sel][0]);
      else if (sel.size === 1) mindmap("sibling");
      return;
    }
    // --- stage v4 --- ⌃⌘F toggles the stage; Esc with nothing selected leaves it
    if (e.ctrlKey && e.metaKey && k === "f") {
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
    else if (k === "+" || k === "=") setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1.2));
    else if (k === "-") setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1 / 1.2));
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
  const shown = doc.nodes.filter((n) => sel.has(n.id) || intersects(visible, nodeBox(n)));
  const groups = shown.filter((n) => n.type === "group").sort((a, b) => b.width * b.height - a.width * a.height);
  const others = shown.filter((n) => n.type !== "group");
  // Far out, text is unreadable anyway: draw plain blocks (fast with thousands of nodes).
  const lod = view.k < 0.35 && others.length > 400;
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

  const edgeColor = (e: CanvasEdge, selected: boolean) => (selected ? "var(--color-signal)" : colorOf(e.color) ?? "var(--color-wire-dim)");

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
                    <rect x={geo.mid.x - e.label.length * 3.4 - 8} y={geo.mid.y - 10} width={e.label.length * 6.8 + 16} height={20} fill="var(--color-void)" />
                    <text x={geo.mid.x} y={geo.mid.y + 4} textAnchor="middle" fontSize={12} fill={selected ? "var(--color-bone)" : "var(--color-steel)"} fontFamily="Geist Variable, sans-serif">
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
    : bounds(selNodes.map(nodeBox));
  const showBar = tool === "select" && !editing && !g && (selEdge || selNodes.length > 0) && selBox && present === null;
  const barLeft = selBox ? Math.max(8, Math.min(size.w - barW - 8, (selBox.x + selBox.width / 2) * view.k + view.x - barW / 2)) : 0;
  // High enough to leave the rotate handle (28 px above the item) free.
  const barTop = selBox ? Math.max(8, selBox.y * view.k + view.y - (single && !selEdge && single.type !== "group" && single.type !== "line" && single.type !== "ink" ? 88 : 56)) : 0;

  const patchSelected = (patch: (n: CanvasNode) => CanvasNode) => commit({ ...doc, nodes: doc.nodes.map((n) => (sel.has(n.id) ? patch(n) : n)) });
  const patchEdge = (patch: (e: CanvasEdge) => CanvasEdge) => commit({ ...doc, edges: doc.edges.map((e) => (e.id === edgeSel ? patch(e) : e)) });



  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="contents">
        {/* --- stage v4 --- tools live in the Dock at the bottom; the board actions float top right */}
        <div data-overlay="" className="absolute top-3 right-3 z-20 flex h-10 items-center gap-5 border border-rule px-4 whitespace-nowrap text-steel" style={{ background: "var(--stage-chrome)" }} onPointerDown={(e) => e.stopPropagation()}>
          <button aria-pressed={commentsOpen} onClick={() => setCommentsOpen(!commentsOpen)} title="Comments (C to add one)" className={commentsOpen ? "text-bone" : "hover:text-bone"}>
            Comments{threads.filter((t) => !t.resolved).length ? <span className="ml-1.5 font-mono text-[12px] text-bone">{threads.filter((t) => !t.resolved).length}</span> : null}
          </button>
          <button aria-expanded={panel === "export"} disabled={exporting} onClick={() => setPanel(panel === "export" ? null : "export")} className={`${panel === "export" ? "text-bone" : "hover:text-bone"} disabled:opacity-40`}>
            {exporting ? "Exporting…" : "Export ▾"}
          </button>
          {voting && (
            <button aria-pressed onClick={() => setVoting(false)} title="Voting: click stickies to vote, ⌥-click takes a vote back. Click to stop." className="text-bone">
              Voting
            </button>
          )}
          {privateMode && (
            <button aria-pressed onClick={() => setPrivateMode(false)} title="New stickies stay hidden until revealed. Click to stop." className="text-bone">
              Private
            </button>
          )}
          {hiddenCount > 0 && (
            <button onClick={() => commit({ ...doc, nodes: doc.nodes.map((n) => (n.hidden ? { ...n, hidden: undefined } : n)) })} className="text-amber hover:text-bone">
              Reveal {hiddenCount}
            </button>
          )}
          {!!timer && remaining > 0 && <TimerControl remaining={remaining} running onStart={() => {}} onStop={() => setTimer(null)} />}
          {/* --- content --- layout and synthesis */}
          <button aria-expanded={panel === "arrange"} onClick={() => setPanel(panel === "arrange" ? null : "arrange")} title="Tidy, cluster by topic, spec, backlog, summary" className={panel === "arrange" ? "text-bone" : "hover:text-bone"}>
            Arrange ▾
          </button>
          <button aria-expanded={panel === "facilitate"} onClick={() => setPanel(panel === "facilitate" ? null : "facilitate")} title="Vote, private mode, timer" className={panel === "facilitate" ? "text-bone" : "hover:text-bone"}>
            Facilitate ▾
          </button>
          {aside && (
            <button aria-pressed={agentsOpen} onClick={toggleAgents} title="Show or hide what agents read" className={agentsOpen ? "text-bone" : "hover:text-bone"}>
              Agents view
            </button>
          )}
          <button aria-pressed={stage} onClick={toggleStage} title="Stage: the board full screen without the app around it (⌃⌘F, Esc leaves)" className={stage ? "text-bone" : "hover:text-bone"}>
            {stage ? "Leave stage" : "Stage"}
          </button>
        </div>
          {panel === "export" && (
            <ExportMenu hasSelection={sel.size > 0} onPick={(f, selection) => void runExport(f, selection)} />
          )}
          {panel === "facilitate" && (
            <div role="menu" aria-label="Facilitate" className="absolute top-14 right-3 z-30 w-80 border border-rule bg-carbon text-[14px]" onPointerDown={(e) => e.stopPropagation()}>
              <button
                role="menuitem"
                disabled={!frames.length}
                onClick={() => {
                  setPanel(null);
                  setPresent(0);
                  refocus();
                }}
                className="flex w-full items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 text-left hover:bg-graphite disabled:opacity-40"
              >
                <span className="text-bone">Present</span>
                <span className="text-[12px] text-steel">{frames.length ? `${frames.length} frames · ← →` : "needs frames"}</span>
              </button>
              <button role="menuitemcheckbox" aria-checked={voting} onClick={() => setVoting(!voting)} className="flex w-full items-baseline justify-between gap-4 px-4 py-2.5 text-left hover:bg-graphite">
                <span className={voting ? "text-bone" : "text-soft"}>Vote</span>
                <span className="text-[12px] text-steel">{voting ? "on · click stickies" : "click stickies to vote"}</span>
              </button>
              <button role="menuitemcheckbox" aria-checked={privateMode} onClick={() => setPrivateMode(!privateMode)} className="flex w-full items-baseline justify-between gap-4 border-t border-line px-4 py-2.5 text-left hover:bg-graphite">
                <span className={privateMode ? "text-bone" : "text-soft"}>Private mode</span>
                <span className="text-[12px] text-steel">{privateMode ? "on" : "stickies hidden until revealed"}</span>
              </button>
              <div className="flex items-baseline justify-between gap-4 border-t border-line px-4 py-2.5">
                <span className="text-soft">Timer</span>
                <span className="flex gap-3 font-mono text-[12px] text-steel">
                  {[3, 5, 10, 15].map((m) => (
                    <button
                      key={m}
                      role="menuitem"
                      onClick={() => {
                        setTimer({ ends: Date.now() + m * 60_000, total: m });
                        setPanel(null);
                      }}
                      className="hover:text-bone"
                    >
                      {m} min
                    </button>
                  ))}
                </span>
              </div>
            </div>
          )}
          {/* --- content --- */}
          {panel === "arrange" && <ArrangeMenu {...actionCtx} onClose={() => setPanel(null)} />}
          {panel === "templates" && <TemplatePicker hasSelection={sel.size > 0} onPick={insertTemplate} onSave={saveTemplate} onClose={() => { setPanel(null); refocus(); }} />}
          <ActionPreview {...actionCtx} view={view} onShow={(nodes) => setView(fitView(bounds(nodes), size.w, size.h, 96, 1))} onOpen={(path) => onOpen(path)} />
          <Trail trail={trail} doc={doc} view={view} />
          {panel && panel !== "export" && panel !== "facilitate" && panel !== "arrange" && panel !== "templates" && (
            <div data-overlay="" className="absolute bottom-20 left-1/2 z-30 -translate-x-1/2">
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
            </div>
          )}
          {present === null && (
            <Dock
              tool={tool}
              panel={panel}
              stickyColor={stickyColor}
              pen={pen}
              onTool={(t) => {
                setTool(t);
                if (t !== "shape" && t !== "icon") setPanel(null);
                refocus();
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
          className="stage-field focus-line relative min-h-0 flex-1 touch-none overflow-hidden outline-none select-none"
          style={{
            cursor: g?.kind === "pan" ? "grabbing" : g?.kind === "rotate" ? "grabbing" : g?.kind === "move" && g.moved ? (g.dup ? "copy" : "move") : space.current || tool === "hand" ? "grab" : tool === "select" ? "default" : tool === "comment" ? "cell" : "crosshair",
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
                  stroke="var(--color-signal)"
                  strokeWidth={1.25 / view.k}
                  strokeDasharray={`${4 / view.k}`}
                  fill="none"
                />
              )}
              {g?.kind === "line" && (
                <path d={`M${g.start.x} ${g.start.y} L${connectTarget?.node ? connectTarget.p.x : g.now.x} ${connectTarget?.node ? connectTarget.p.y : g.now.y}`} stroke="var(--color-signal)" strokeWidth={1.5 / view.k} fill="none" />
              )}
              {connectTarget?.node && (
                <>
                  <rect x={connectTarget.node.x - 3 / view.k} y={connectTarget.node.y - 3 / view.k} width={connectTarget.node.width + 6 / view.k} height={connectTarget.node.height + 6 / view.k} fill="none" stroke="var(--color-signal)" strokeWidth={1 / view.k} />
                  <circle cx={connectTarget.p.x} cy={connectTarget.p.y} r={5 / view.k} fill="var(--color-signal)" />
                </>
              )}
              {g?.kind === "ink" && (
                <path
                  d={g.points.map((q, i) => `${i ? "L" : "M"}${q.x} ${q.y}`).join(" ")}
                  stroke={pen.color ? PRESETS[pen.color] : "var(--color-bone)"}
                  strokeWidth={pen.width}
                  strokeDasharray={dashArray(pen.dash, pen.width)}
                  fill="none"
                  strokeLinecap="round"
                />
              )}
              {guides.xs.map((x) => (
                <line key={`gx${x}`} x1={x} x2={x} y1={visible.y} y2={visible.y + visible.height} stroke="var(--color-amber)" strokeWidth={1 / view.k} />
              ))}
              {guides.ys.map((y) => (
                <line key={`gy${y}`} y1={y} y2={y} x1={visible.x} x2={visible.x + visible.width} stroke="var(--color-amber)" strokeWidth={1 / view.k} />
              ))}
            </svg>
            {lod
              ? others.map((n) => (
                  <div
                    key={n.id}
                    data-id={n.id}
                    className={`absolute ${sel.has(n.id) ? "outline outline-1 outline-signal" : ""}`}
                    style={{ left: n.x, top: n.y, width: n.width, height: n.height, transform: rotationOf(n) ? `rotate(${rotationOf(n)}deg)` : undefined, background: n.type === "sticky" ? `color-mix(in srgb, ${colorOf(n.color) ?? "var(--color-steel)"} 22%, var(--color-carbon))` : "var(--color-graphite)" }}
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
                {single.type !== "line" &&
                  (() => {
                    const br = corners(single)[2];
                    return (
                      <span
                        data-handle="resize"
                        data-node={single.id}
                        className="absolute size-2 cursor-nwse-resize bg-bone hover:bg-signal"
                        style={{ left: br.x, top: br.y, transform: `translate(-50%, -50%) scale(${1 / view.k}) rotate(${rotationOf(single)}deg)` }}
                      />
                    );
                  })()}
                {single.type !== "line" &&
                  single.type !== "group" &&
                  single.type !== "ink" &&
                  (() => {
                    const c = centerOf(single);
                    const top = rotatePoint({ x: c.x, y: single.y - 28 / view.k }, c, rotationOf(single));
                    return (
                      <span
                        data-handle="rotate"
                        data-node={single.id}
                        title="Drag to rotate · ⇧ snaps to 15°"
                        className="absolute size-2.5 cursor-grab rounded-full border border-bone bg-void hover:bg-bone"
                        style={{ left: top.x, top: top.y, transform: `translate(-50%, -50%) scale(${1 / view.k})` }}
                      />
                    );
                  })()}
              </>
            )}
            {selGroups.map((b, i) => (
              <div
                key={i}
                aria-hidden="true"
                className="pointer-events-none absolute border border-dashed border-signal/70"
                style={{ left: b.x - 8 / view.k, top: b.y - 8 / view.k, width: b.width + 16 / view.k, height: b.height + 16 / view.k, borderWidth: 1 / view.k }}
              />
            ))}
            {!lod &&
              others.map((n) => {
                const rs = n.reactions ? reactionsOf(n) : [];
                if (!rs.length) return null;
                const b = nodeBox(n);
                return (
                  <div
                    key={`r-${n.id}`}
                    className="absolute flex origin-top-left gap-px"
                    style={{ left: b.x, top: b.y + b.height + 6, transform: view.k > 1 ? `scale(${1 / view.k})` : undefined }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {rs.map(([key, who]) => {
                      const mine = who.includes(me);
                      return (
                        <button
                          key={key}
                          title={`${REACTIONS.find((x) => x.key === key)?.label}: ${who.join(", ")}`}
                          onClick={() => commit({ ...docRef.current, nodes: docRef.current.nodes.map((x) => (x.id === n.id ? toggleReaction(x, key, me) : x)) })}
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
            {threads.map((t) => {
              if (t.resolved) return null;
              const n = t.target ? byId.get(t.target) : null;
              const ed = t.target && !n ? doc.edges.find((x) => x.id === t.target) : null;
              let p: Point | null = null;
              if (n) {
                const b = nodeBox(n);
                p = { x: b.x + b.width, y: b.y };
              } else if (ed) {
                const a = byId.get(ed.fromNode);
                const b = byId.get(ed.toNode);
                if (a && b) p = edgePath(a, b, ed).mid;
              } else if (!t.target) p = { x: t.x ?? 0, y: t.y ?? 0 };
              if (!p || !intersects(visible, { x: p.x, y: p.y, width: 1, height: 1 })) return null;
              const count = 1 + (t.replies?.length ?? 0);
              return (
                <button
                  key={t.id}
                  data-comment={t.id}
                  title={`${t.author}: ${t.text}`}
                  aria-label={`Comment by ${t.author}, ${count} message${count === 1 ? "" : "s"}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    focusThread(t);
                  }}
                  className={`absolute flex h-5 min-w-5 origin-bottom-left items-center justify-center rounded-[2px] rounded-bl-none border px-1 font-mono text-[11px] ${activeThread === t.id && commentsOpen ? "border-signal bg-graphite text-bone" : "border-edge bg-graphite text-bone hover:border-signal"}`}
                  style={{ left: p.x - 2 / view.k, top: p.y - 20 / view.k, transform: `scale(${1 / view.k})`, transformOrigin: "0 100%" }}
                >
                  {count}
                </button>
              );
            })}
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
          {minimap && present === null && <Minimap nodes={doc.nodes} view={view} size={size} onNavigate={(c) => setView((v) => ({ ...v, x: size.w / 2 - c.x * v.k, y: size.h / 2 - c.y * v.k }))} />}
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
          {present === null && (
            <div className="absolute right-4 bottom-4 z-10 flex h-8 items-stretch border border-rule bg-carbon font-mono text-[12px] text-steel" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              <button aria-pressed={minimap} onClick={toggleMinimap} title="Minimap (M)" className={`px-2.5 font-sans text-[13px] ${minimap ? "text-bone" : "hover:text-bone"}`}>
                Map
              </button>
              <button onClick={() => setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1 / 1.2))} title="Zoom out (−)" aria-label="Zoom out" className="border-l border-line px-2.5 hover:text-bone">
                −
              </button>
              <button onClick={() => fit()} title="Fit the board (0) · ⇧2 zooms to the selection" className="w-14 border-l border-line text-center text-bone hover:text-signal">
                {Math.round(view.k * 100)}%
              </button>
              <button onClick={() => setView((v) => zoomAt(v, size.w / 2, size.h / 2, 1.2))} title="Zoom in (+)" aria-label="Zoom in" className="border-l border-line px-2.5 hover:text-bone">
                +
              </button>
              <button onClick={() => setHelp(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" className="border-l border-line px-2.5 hover:text-bone">
                ?
              </button>
            </div>
          )}
          <span className="pointer-events-none absolute bottom-3 left-4 font-mono text-[11px] text-dim">{saving === "saved" ? "Saved" : saving === "saving" ? "Saving" : "Edited"}</span>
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
];

function ExportMenu({ hasSelection, onPick }: { hasSelection: boolean; onPick: (f: ExportFormat, selection: boolean) => void }) {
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
      {EXPORTS.map((x) => (
        <button key={x.f} role="menuitem" onClick={() => onPick(x.f, selection && (x.f === "png" || x.f === "svg" || x.f === "pdf"))} className="flex w-full items-baseline justify-between gap-4 px-4 py-2 text-left hover:bg-graphite">
          <span className="text-bone">{x.label}</span>
          <span className="text-[12px] text-steel">{x.f === "pdf" && selection ? "the selection on one page" : x.note}</span>
        </button>
      ))}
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
