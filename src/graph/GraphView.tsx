// Knowledge graph: d3-force physics drawn on a 2D canvas (scales to
// thousands of nodes), with local / global scope, kind filters and a path
// search between two notes. Colour follows the tokens: Bone notes, Steel
// tasks, Verified done, Amber blocker edges, Signal for focus and paths.
import { useEffect, useMemo, useRef, useState } from "react";
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { api, errorMessage, type GraphNode, type KnowledgeGraph } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { PrimaryButton, Tabs, Telemetry } from "../components/ui";
import { cssColor, useTheme } from "../lib/theme";
import { filterGraph, kindOf, localGraph, orphans, shortestPath, type Kind } from "./graph";

type SimNode = GraphNode & SimulationNodeDatum & { r: number };
type SimLink = SimulationLinkDatum<SimNode> & { kind: string };

// Canvas-drawn, so colours are read from the theme tokens (styles.css) and
// refreshed when the theme changes.
const TOKENS = { bone: "bone", soft: "soft", steel: "steel", dim: "wire-dim", edge: "wire", rule: "rule", faint: "faint", signal: "signal", amber: "amber", verified: "verified" } as const;
const COLORS: Record<keyof typeof TOKENS, string> = {
  bone: "#F2F3F5",
  soft: "#C9CDD4",
  steel: "#8A919C",
  dim: "#5E6570",
  edge: "#3A414C",
  rule: "#23272E",
  faint: "#15181d",
  signal: "#38BDF8",
  amber: "#F5A524",
  verified: "#34D399",
};
let colorsFor = "";
function syncColors() {
  const theme = document.documentElement.dataset.theme ?? "dark";
  if (theme === colorsFor) return;
  colorsFor = theme;
  for (const [k, token] of Object.entries(TOKENS)) {
    const v = cssColor(token);
    if (v) COLORS[k as keyof typeof TOKENS] = v;
  }
}

const KINDS: { id: Kind; label: string }[] = [
  { id: "note", label: "Notes" },
  { id: "task", label: "Tasks" },
  { id: "canvas", label: "Boards" },
  { id: "asset", label: "Files" },
];

function nodeColor(n: GraphNode): string {
  const k = kindOf(n);
  if (n.status === "done") return COLORS.verified;
  if (k === "task") return COLORS.steel;
  if (k === "asset" || k === "canvas") return COLORS.soft;
  return COLORS.bone;
}

export function GraphView({ centerId, onOpen }: { centerId: string | null; onOpen: (id: string) => void }) {
  const { scope, setError } = useSlate();
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null);
  const [scopeMode, setScopeMode] = useState<"global" | "local">(centerId ? "local" : "global");
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(["note", "task", "canvas", "asset"]));
  const [hideDone, setHideDone] = useState(false);
  const [selected, setSelected] = useState<string | null>(centerId);
  // Picking a page in the tree re-centres the graph on it.
  useEffect(() => setSelected(centerId), [centerId]);
  const [hover, setHover] = useState<string | null>(null);
  const [pathTo, setPathTo] = useState("");

  useEffect(() => {
    let live = true;
    api
      .knowledgeGraph(scope)
      .then((g) => live && setGraph(g))
      .catch((e) => setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [scope, setError]);

  const shown = useMemo(() => {
    if (!graph) return null;
    const f = filterGraph(graph, kinds, hideDone);
    return scopeMode === "local" && centerId && f.nodes.some((n) => n.id === centerId) ? localGraph(f, centerId, 2) : f;
  }, [graph, kinds, hideDone, scopeMode, centerId]);

  const byId = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const target = useMemo(() => {
    const q = pathTo.trim().toLowerCase();
    if (!q || !shown) return null;
    return shown.nodes.find((n) => n.title.toLowerCase() === q) ?? shown.nodes.find((n) => n.title.toLowerCase().includes(q)) ?? null;
  }, [pathTo, shown]);
  const path = useMemo(() => (shown && selected && target ? shortestPath(shown.edges, selected, target.id) : null), [shown, selected, target]);

  const sel = selected ? byId.get(selected) ?? null : null;
  const lonely = shown ? orphans(shown).length : 0;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_320px]">
      <main className="flex min-h-0 min-w-0 flex-col">
        <div className="flex items-end justify-between gap-8 px-14 pt-10 pb-6">
          <div className="flex gap-14">
            <Telemetry value={shown?.nodes.length ?? "–"} label="nodes" size="md" />
            <Telemetry value={shown?.edges.length ?? "–"} label="links" size="md" />
            <Telemetry value={lonely} label="not linked" size="md" tone={lonely ? "amber" : undefined} />
          </div>
          <div className="flex items-center gap-7">
            {centerId && (
              <Tabs
                label="Graph scope"
                value={scopeMode}
                onChange={setScopeMode}
                options={[
                  { id: "local", label: "This page" },
                  { id: "global", label: "Whole vault" },
                ]}
              />
            )}
          </div>
        </div>
        <div className="flex items-center gap-6 border-y border-line px-14 py-3 text-steel">
          <span className="text-dim">Show</span>
          {KINDS.map((k) => (
            <button
              key={k.id}
              aria-pressed={kinds.has(k.id)}
              onClick={() => {
                const next = new Set(kinds);
                if (next.has(k.id)) next.delete(k.id);
                else next.add(k.id);
                setKinds(next);
              }}
              className={`transition-colors duration-150 ${kinds.has(k.id) ? "text-bone" : "text-dim line-through decoration-edge"} hover:text-signal`}
            >
              {k.label}
            </button>
          ))}
          <span className="mx-1 h-3 w-px bg-rule" aria-hidden="true" />
          <button aria-pressed={hideDone} onClick={() => setHideDone(!hideDone)} className={`${hideDone ? "text-bone" : "text-steel"} hover:text-signal`}>
            Hide done
          </button>
        </div>
        {shown ? (
          <ForceCanvas
            graph={shown}
            selected={selected}
            hover={hover}
            path={path}
            onHover={setHover}
            onSelect={setSelected}
            onOpen={onOpen}
          />
        ) : (
          <p className="px-14 py-10 text-steel">Loading the graph…</p>
        )}
      </main>

      <aside aria-label="Graph details" className="flex min-h-0 flex-col gap-8 overflow-y-auto border-l border-line py-10 pr-12 pl-8">
        {sel ? (
          <div className="flex flex-col gap-4">
            <span className="text-steel">{[sel.node_type, sel.client, sel.status].filter(Boolean).join(" · ")}</span>
            <span className="text-[22px] leading-tight font-light tracking-[-0.02em]">{cleanTitle(sel.title)}</span>
            <span className="font-mono text-[12px] text-steel">
              {sel.degree} {sel.degree === 1 ? "connection" : "connections"} · {sel.path}
            </span>
            <PrimaryButton onClick={() => onOpen(sel.id)} className="mt-2 h-10 self-start px-5 text-[14px]">
              Open
            </PrimaryButton>
          </div>
        ) : (
          <p className="text-steel">Click a node to see it here. Double-click opens it. Drag to move, scroll to zoom.</p>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-steel">Path to</span>
          <input
            value={pathTo}
            onChange={(e) => setPathTo(e.target.value)}
            list="graph-titles"
            aria-label="Find a path to"
            disabled={!sel}
            className="selectable border-b border-rule bg-transparent py-2 text-bone outline-none focus-line focus:border-signal disabled:opacity-40"
          />
          <datalist id="graph-titles">
            {shown?.nodes.map((n) => <option key={n.id} value={n.title} />)}
          </datalist>
          {sel && target && (
            <div className="flex flex-col pt-2">
              {path ? (
                path.map((id, i) => (
                  <button
                    key={id}
                    onClick={() => setSelected(id)}
                    className={`flex items-baseline gap-3 border-t border-line py-2 text-left hover:text-signal ${i === path.length - 1 ? "border-b" : ""}`}
                  >
                    <span className="w-5 shrink-0 font-mono text-[11px] text-dim">{i}</span>
                    <span className="truncate">{cleanTitle(byId.get(id)?.title ?? id)}</span>
                  </button>
                ))
              ) : (
                <span className="text-amber">No connection between these two.</span>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------

interface CanvasProps {
  graph: KnowledgeGraph;
  selected: string | null;
  hover: string | null;
  path: string[] | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
}

function ForceCanvas({ graph, selected, hover, path, onHover, onSelect, onOpen }: CanvasProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sim = useRef<Simulation<SimNode, SimLink> | null>(null);
  const nodes = useRef<SimNode[]>([]);
  const links = useRef<SimLink[]>([]);
  const view = useRef({ x: 0, y: 0, k: 1 });
  const props = useRef({ selected, hover, path });
  props.current = { selected, hover, path };
  const frame = useRef(0);

  function fit() {
    const c = canvas.current;
    if (!c || !nodes.current.length) return;
    const xs = nodes.current.map((n) => n.x ?? 0);
    const ys = nodes.current.map((n) => n.y ?? 0);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(2, Math.max(0.25, Math.min((c.clientWidth - 160) / Math.max(1, x1 - x0), (c.clientHeight - 120) / Math.max(1, y1 - y0))));
    view.current = { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k };
  }

  const draw = () => {
    syncColors();
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(paint);
  };

  function paint() {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    const { x, y, k } = view.current;
    const { selected: sel, hover: hov, path: pth } = props.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (c.clientWidth / 2 + x), dpr * (c.clientHeight / 2 + y));

    const focus = hov ?? sel;
    const near = new Set<string>();
    if (focus) {
      near.add(focus);
      for (const l of links.current) {
        const s = (l.source as SimNode).id;
        const t = (l.target as SimNode).id;
        if (s === focus) near.add(t);
        if (t === focus) near.add(s);
      }
    }
    const onPath = new Set(pth ?? []);
    const pathEdge = (a: string, b: string) => {
      if (!pth) return false;
      const i = pth.indexOf(a);
      return i >= 0 && (pth[i + 1] === b || pth[i - 1] === b);
    };

    // Edges
    for (const l of links.current) {
      const s = l.source as SimNode;
      const t = l.target as SimNode;
      const isPath = pathEdge(s.id, t.id);
      const lit = focus && (s.id === focus || t.id === focus);
      ctx.beginPath();
      ctx.moveTo(s.x!, s.y!);
      ctx.lineTo(t.x!, t.y!);
      ctx.lineWidth = (isPath ? 1.6 : 1) / k;
      ctx.setLineDash(l.kind === "embed" ? [3 / k, 3 / k] : []);
      ctx.strokeStyle = isPath ? COLORS.signal : l.kind.startsWith("relation:block") ? COLORS.amber : lit ? COLORS.steel : focus ? COLORS.faint : COLORS.rule;
      ctx.globalAlpha = l.kind.startsWith("relation:block") && focus && !lit && !isPath ? 0.3 : 1;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Nodes
    for (const n of nodes.current) {
      const dimmed = !onPath.has(n.id) && ((focus && !near.has(n.id)) || (pth && !near.has(n.id)));
      ctx.beginPath();
      ctx.arc(n.x!, n.y!, n.r, 0, Math.PI * 2);
      ctx.fillStyle = n.id === sel || onPath.has(n.id) ? COLORS.signal : nodeColor(n);
      ctx.globalAlpha = dimmed ? 0.22 : 1;
      ctx.fill();
      if (n.id === hov) {
        ctx.lineWidth = 1 / k;
        ctx.strokeStyle = COLORS.signal;
        ctx.beginPath();
        ctx.arc(n.x!, n.y!, n.r + 3 / k, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Labels: hubs always, everything when zoomed in, plus the focus area.
    ctx.font = `${11 / k}px "Geist Variable", ui-sans-serif, sans-serif`;
    ctx.textBaseline = "middle";
    for (const n of nodes.current) {
      const show = n.degree >= 4 || k > 1.5 || near.has(n.id) || onPath.has(n.id);
      if (!show) continue;
      const dimmed = !onPath.has(n.id) && ((focus && !near.has(n.id)) || pth);
      ctx.fillStyle = n.id === focus || onPath.has(n.id) ? COLORS.bone : dimmed ? COLORS.dim : COLORS.steel;
      ctx.globalAlpha = dimmed ? 0.5 : 1;
      ctx.fillText(cleanTitle(n.title).slice(0, 40), n.x! + n.r + 5 / k, n.y!);
    }
    ctx.globalAlpha = 1;
  }

  // (Re)build the simulation when the graph changes, keeping positions.
  useEffect(() => {
    const old = new Map(nodes.current.map((n) => [n.id, n]));
    nodes.current = graph.nodes.map((n) => {
      const prev = old.get(n.id);
      return { ...n, r: 3 + Math.sqrt(n.degree) * 1.7, x: prev?.x, y: prev?.y, vx: prev?.vx, vy: prev?.vy };
    });
    const ids = new Set(nodes.current.map((n) => n.id));
    links.current = graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => ({ source: e.from, target: e.to, kind: e.kind }));
    sim.current?.stop();
    sim.current = forceSimulation<SimNode, SimLink>(nodes.current)
      .force("link", forceLink<SimNode, SimLink>(links.current).id((d) => d.id).distance(72).strength(0.4))
      .force("charge", forceManyBody<SimNode>().strength(-280).distanceMax(600))
      .force("center", forceCenter(0, 0).strength(0.05))
      .force("collide", forceCollide<SimNode>((d) => d.r + 6))
      .alpha(1)
      .on("tick", draw);
    // Lay the graph out before showing it (seeded with the old positions):
    // no jitter, and the result is fitted into view at once.
    sim.current.stop();
    sim.current.tick(Math.min(old.size ? 120 : 300, Math.ceil(120_000 / Math.max(1, nodes.current.length))));
    fit();
    draw();
    return () => {
      sim.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph]);

  const theme = useTheme();
  useEffect(draw, [selected, hover, path, theme]);

  // Canvas size follows the element.
  useEffect(() => {
    const el = wrap.current;
    const c = canvas.current;
    if (!el || !c) return;
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      c.width = el.clientWidth * dpr;
      c.height = el.clientHeight * dpr;
      draw();
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const box = canvas.current!.getBoundingClientRect();
    const { x, y, k } = view.current;
    return [(e.clientX - box.left - box.width / 2 - x) / k, (e.clientY - box.top - box.height / 2 - y) / k] as const;
  };
  const hit = (e: { clientX: number; clientY: number }) => {
    const [wx, wy] = toWorld(e);
    let best: SimNode | null = null;
    let bestD = Infinity;
    for (const n of nodes.current) {
      const d = Math.hypot(n.x! - wx, n.y! - wy);
      if (d < Math.max(n.r + 4 / view.current.k, 6 / view.current.k) && d < bestD) {
        best = n;
        bestD = d;
      }
    }
    return best;
  };

  const drag = useRef<{ node: SimNode | null; x: number; y: number; moved: boolean } | null>(null);

  return (
    <div ref={wrap} className="field relative min-h-0 flex-1 overflow-hidden">
      <canvas
        ref={canvas}
        className="absolute inset-0 h-full w-full"
        role="img"
        aria-label={`Knowledge graph with ${graph.nodes.length} nodes and ${graph.edges.length} links`}
        style={{ cursor: hover ? "pointer" : drag.current ? "grabbing" : "grab", touchAction: "none" }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const node = hit(e);
          drag.current = { node, x: e.clientX, y: e.clientY, moved: false };
          if (node) {
            node.fx = node.x;
            node.fy = node.y;
            sim.current?.alphaTarget(0.2).restart();
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) {
            const n = hit(e);
            if ((n?.id ?? null) !== hover) onHover(n?.id ?? null);
            return;
          }
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) d.moved = true;
          if (d.node) {
            const [wx, wy] = toWorld(e);
            d.node.fx = wx;
            d.node.fy = wy;
          } else if (d.moved) {
            view.current.x += e.movementX;
            view.current.y += e.movementY;
            draw();
          }
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d?.node) {
            d.node.fx = null;
            d.node.fy = null;
            sim.current?.alphaTarget(0);
          }
          if (d && !d.moved) onSelect(d.node?.id ?? null);
        }}
        onPointerLeave={() => onHover(null)}
        onDoubleClick={(e) => {
          const n = hit(e);
          if (n) onOpen(n.id);
        }}
        onWheel={(e) => {
          const box = canvas.current!.getBoundingClientRect();
          const v = view.current;
          const k = Math.min(4, Math.max(0.25, v.k * Math.exp(-e.deltaY * 0.0015)));
          // Zoom around the pointer.
          const px = e.clientX - box.left - box.width / 2;
          const py = e.clientY - box.top - box.height / 2;
          v.x = px - ((px - v.x) * k) / v.k;
          v.y = py - ((py - v.y) * k) / v.k;
          v.k = k;
          draw();
        }}
      />
    </div>
  );
}

