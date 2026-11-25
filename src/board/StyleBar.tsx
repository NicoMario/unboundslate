// Contextual style bar above the selection: colour, fill, stroke width and
// dash, text size and alignment, shape, arrowheads, connector route, table
// rows and columns, layer order, lock. Only what applies to the selection is shown.
import type { ReactNode } from "react";
import type { CanvasEdge, CanvasNode, Dash, EdgeStyle, NodeStyle } from "../lib/api";
import { PRESETS } from "./model";
import { SHAPES } from "./shapes";

interface Props {
  nodes: CanvasNode[];
  edge: CanvasEdge | null;
  onNodes: (patch: (n: CanvasNode) => CanvasNode) => void;
  onEdge: (patch: (e: CanvasEdge) => CanvasEdge) => void;
  onOrder: (where: "front" | "back") => void;
  onDelete: () => void;
}

const WIDTHS = [1, 2, 4, 6];
const DASHES: Dash[] = ["solid", "dashed", "dotted"];
const SIZES: [string, number][] = [
  ["S", 12],
  ["M", 15],
  ["L", 20],
  ["XL", 28],
];

function Group({ children, label }: { children: ReactNode; label: string }) {
  return (
    <span role="group" aria-label={label} className="flex items-center gap-1.5 border-l border-line pl-3 first:border-l-0 first:pl-0">
      {children}
    </span>
  );
}

function Btn({ on, label, onClick, children }: { on?: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={`flex h-6 min-w-6 items-center justify-center px-1 text-[12px] ${on ? "bg-graphite text-bone" : "text-steel hover:text-bone"}`}
    >
      {children}
    </button>
  );
}

function LinePreview({ width, dash }: { width: number; dash: Dash }) {
  return (
    <svg width={22} height={10} aria-hidden="true">
      <line x1={2} y1={5} x2={20} y2={5} stroke="currentColor" strokeWidth={Math.min(width, 5)} strokeLinecap="round" strokeDasharray={dash === "dashed" ? "5 3" : dash === "dotted" ? "0.1 3.5" : undefined} />
    </svg>
  );
}

export function StyleBar({ nodes, edge, onNodes, onEdge, onOrder, onDelete }: Props) {
  const types = new Set(nodes.map((n) => n.type));
  const first = nodes[0];
  const st: NodeStyle = first?.style ?? {};
  const has = (...t: string[]) => t.some((x) => types.has(x as CanvasNode["type"]));
  const only = (...t: string[]) => nodes.length > 0 && [...types].every((x) => t.includes(x));
  const setStyle = (patch: Partial<NodeStyle>) => onNodes((n) => ({ ...n, style: { ...(n.style ?? {}), ...patch } }));
  const es: EdgeStyle = edge?.style ?? {};
  const setEdgeStyle = (patch: Partial<EdgeStyle>) => onEdge((e) => ({ ...e, style: { ...(e.style ?? {}), ...patch } }));

  if (edge) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-rule bg-carbon px-3 py-1.5" onPointerDown={(e) => e.stopPropagation()}>
        <Group label="Colour">
          {Object.entries(PRESETS).map(([k, hex]) => (
            <button key={k} aria-label={`Colour ${k}`} onClick={() => onEdge((e) => ({ ...e, color: k }))} className={`size-3.5 border ${edge.color === k ? "border-bone" : "border-transparent"}`} style={{ background: hex }} />
          ))}
          <Btn label="Default colour" on={!edge.color} onClick={() => onEdge((e) => ({ ...e, color: undefined }))}>
            —
          </Btn>
        </Group>
        <Group label="Route">
          {(["curved", "straight", "elbow"] as const).map((r) => (
            <Btn key={r} label={`${r} connector`} on={(es.route ?? "curved") === r} onClick={() => setEdgeStyle({ route: r })}>
              {r === "curved" ? "Curved" : r === "straight" ? "Straight" : "Elbow"}
            </Btn>
          ))}
        </Group>
        <Group label="Width">
          {WIDTHS.map((w) => (
            <Btn key={w} label={`Width ${w}`} on={(es.width ?? 1) === w} onClick={() => setEdgeStyle({ width: w })}>
              <LinePreview width={w} dash="solid" />
            </Btn>
          ))}
        </Group>
        <Group label="Line style">
          {DASHES.map((d) => (
            <Btn key={d} label={`${d} line`} on={(es.dash ?? "solid") === d} onClick={() => setEdgeStyle({ dash: d })}>
              <LinePreview width={1.5} dash={d} />
            </Btn>
          ))}
        </Group>
        <Group label="Arrowheads">
          <Btn label="Arrow at start" on={edge.fromEnd === "arrow"} onClick={() => onEdge((e) => ({ ...e, fromEnd: e.fromEnd === "arrow" ? "none" : "arrow" }))}>
            ←
          </Btn>
          <Btn label="Arrow at end" on={(edge.toEnd ?? "arrow") === "arrow"} onClick={() => onEdge((e) => ({ ...e, toEnd: (e.toEnd ?? "arrow") === "arrow" ? "none" : "arrow" }))}>
            →
          </Btn>
        </Group>
        <Group label="Remove">
          <Btn label="Delete connector" onClick={onDelete}>
            Delete
          </Btn>
        </Group>
      </div>
    );
  }

  if (!first) return null;
  const strokeable = has("shape", "line", "ink", "group", "icon");
  const fillable = has("shape", "group");
  const textual = has("sticky", "text", "shape", "table", "icon", "line");
  const table = only("table") && nodes.length === 1 ? first : null;
  const cols = table ? Math.max(...(table.cells ?? [[""]]).map((r) => r.length)) : 0;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-rule bg-carbon px-3 py-1.5" onPointerDown={(e) => e.stopPropagation()}>
      {has("sticky", "shape", "group", "ink", "line", "icon") && (
        <Group label="Colour">
          {Object.entries(PRESETS).map(([k, hex]) => (
            <button
              key={k}
              aria-label={`Colour ${k}`}
              onClick={() => onNodes((n) => ({ ...n, color: k }))}
              className={`size-3.5 border ${first.color === k ? "border-bone" : "border-transparent"}`}
              style={{ background: hex }}
            />
          ))}
          <Btn label="No colour" on={!first.color} onClick={() => onNodes((n) => ({ ...n, color: undefined }))}>
            —
          </Btn>
        </Group>
      )}
      {fillable && (
        <Group label="Fill">
          <Btn label="Transparent" on={st.fill === "none"} onClick={() => setStyle({ fill: "none" })}>
            None
          </Btn>
          <Btn label="Tinted fill" on={!st.fill} onClick={() => setStyle({ fill: undefined })}>
            Tint
          </Btn>
          {first.color && (
            <Btn label="Solid fill in the colour" on={st.fill === first.color} onClick={() => setStyle({ fill: first.color })}>
              Solid
            </Btn>
          )}
        </Group>
      )}
      {strokeable && (
        <>
          <Group label="Stroke width">
            {WIDTHS.map((w) => (
              <Btn key={w} label={`Stroke ${w}`} on={(st.strokeWidth ?? (has("ink") ? 2 : 1)) === w} onClick={() => setStyle({ strokeWidth: w })}>
                <LinePreview width={w} dash="solid" />
              </Btn>
            ))}
          </Group>
          <Group label="Stroke style">
            {DASHES.map((d) => (
              <Btn key={d} label={`${d} stroke`} on={(st.dash ?? "solid") === d} onClick={() => setStyle({ dash: d })}>
                <LinePreview width={1.5} dash={d} />
              </Btn>
            ))}
          </Group>
        </>
      )}
      {only("line") && (
        <Group label="Arrowheads">
          <Btn label="Arrow at start" on={first.fromEnd === "arrow"} onClick={() => onNodes((n) => ({ ...n, fromEnd: n.fromEnd === "arrow" ? "none" : "arrow" }))}>
            ←
          </Btn>
          <Btn label="Arrow at end" on={(first.toEnd ?? "arrow") === "arrow"} onClick={() => onNodes((n) => ({ ...n, toEnd: (n.toEnd ?? "arrow") === "arrow" ? "none" : "arrow" }))}>
            →
          </Btn>
        </Group>
      )}
      {textual && (
        <Group label="Text">
          {SIZES.map(([l, px]) => (
            <Btn key={l} label={`Text size ${l}`} on={st.fontSize === px} onClick={() => setStyle({ fontSize: px })}>
              {l}
            </Btn>
          ))}
          <Btn label="Bold" on={!!st.bold} onClick={() => setStyle({ bold: !st.bold })}>
            <span className="font-semibold">B</span>
          </Btn>
          {(["left", "center", "right"] as const).map((a) => (
            <Btn key={a} label={`Align ${a}`} on={(st.align ?? (has("shape") ? "center" : "left")) === a} onClick={() => setStyle({ align: a })}>
              {a === "left" ? "⇤" : a === "center" ? "↔" : "⇥"}
            </Btn>
          ))}
        </Group>
      )}
      {only("shape") && (
        <Group label="Shape">
          <select
            aria-label="Shape"
            value={first.shape ?? "rect"}
            onChange={(e) => onNodes((n) => ({ ...n, shape: e.target.value }))}
            className="h-6 border border-rule bg-void px-1 text-[12px] text-bone outline-none"
          >
            {SHAPES.map((s) => (
              <option key={s.kind} value={s.kind}>
                {s.label} · {s.role}
              </option>
            ))}
          </select>
        </Group>
      )}
      {table && (
        <Group label="Table">
          <Btn label="Add row" onClick={() => onNodes((n) => ({ ...n, cells: [...(n.cells ?? []), Array(cols).fill("")], height: n.height + 40 }))}>
            + Row
          </Btn>
          <Btn label="Add column" onClick={() => onNodes((n) => ({ ...n, cells: (n.cells ?? [[""]]).map((r) => [...r, ...Array(Math.max(0, cols - r.length)).fill(""), ""]), width: n.width + 140 }))}>
            + Column
          </Btn>
          <Btn label="Remove last row" onClick={() => onNodes((n) => ((n.cells?.length ?? 0) > 1 ? { ...n, cells: n.cells!.slice(0, -1), height: Math.max(48, n.height - 40) } : n))}>
            − Row
          </Btn>
          <Btn label="Remove last column" onClick={() => onNodes((n) => (cols > 1 ? { ...n, cells: n.cells!.map((r) => r.slice(0, cols - 1)), width: Math.max(96, n.width - 140) } : n))}>
            − Column
          </Btn>
        </Group>
      )}
      <Group label="Arrange">
        <Btn label="Bring to front (⌘])" onClick={() => onOrder("front")}>
          Front
        </Btn>
        <Btn label="Send to back (⌘[)" onClick={() => onOrder("back")}>
          Back
        </Btn>
        <Btn label={first.locked ? "Unlock" : "Lock position"} on={!!first.locked} onClick={() => onNodes((n) => ({ ...n, locked: !first.locked || undefined }))}>
          {first.locked ? "Locked" : "Lock"}
        </Btn>
      </Group>
    </div>
  );
}
