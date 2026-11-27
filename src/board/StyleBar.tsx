// Contextual style bar above the selection: colour, fill, stroke width and
// dash, text size and alignment, shape, arrowheads, connector route, table
// rows and columns, layer order, lock, alignment and distribution, groups,
// rotation, reactions, tags and comments. Only what applies to the selection is shown.
import { useState, type ReactNode } from "react";
import type { CanvasEdge, CanvasNode, Dash, EdgeStyle, NodeStyle } from "../lib/api";
import { PRESETS } from "./model";
import { SHAPES } from "./shapes";
import { groupOf, REACTIONS, rotationOf, type Align } from "./mural";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

interface Props {
  nodes: CanvasNode[];
  edge: CanvasEdge | null;
  onNodes: (patch: (n: CanvasNode) => CanvasNode) => void;
  onEdge: (patch: (e: CanvasEdge) => CanvasEdge) => void;
  onOrder: (where: "front" | "back") => void;
  onDelete: () => void;
  /** Mural: align, distribute, group, react, comment. */
  me?: string;
  onAlign?: (mode: Align) => void;
  onDistribute?: (axis: "horizontal" | "vertical") => void;
  onGroup?: (group: boolean) => void;
  onReact?: (key: string) => void;
  onComment?: () => void;
}

/** Hairline glyphs for alignment and distribution (14 × 14). */
function AlignGlyph({ mode }: { mode: Align | "dh" | "dv" }) {
  const bars: Record<string, string> = {
    left: "M2 1 V13 M4 3 H12 M4 9 H9",
    center: "M7 1 V13 M3 3 H11 M4.5 9 H9.5",
    right: "M12 1 V13 M2 3 H10 M5 9 H10",
    top: "M1 2 H13 M3 4 V12 M9 4 V9",
    middle: "M1 7 H13 M3 3 V11 M9 4.5 V9.5",
    bottom: "M1 12 H13 M3 2 V10 M9 5 V10",
    dh: "M1 1 V13 M13 1 V13 M5 4 V10 M9 4 V10",
    dv: "M1 1 H13 M1 13 H13 M4 5 H10 M4 9 H10",
  };
  return (
    <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
      <path d={bars[mode]} stroke="currentColor" strokeWidth={1.25} fill="none" strokeLinecap="square" />
    </svg>
  );
}

function TagsField({ tags, onDone }: { tags: string[]; onDone: (tags: string[]) => void }) {
  const [v, setV] = useState(tags.map((t) => `#${t}`).join(" "));
  const commit = () => {
    const next = [...new Set(v.split(/[\s,]+/).map((t) => t.replace(/^#/, "").trim()).filter(Boolean))];
    if (next.join(" ") !== tags.join(" ")) onDone(next);
  };
  return (
    <input
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      placeholder="#tag"
      aria-label="Sticky tags"
      spellCheck={false}
      className="selectable h-6 w-28 border border-rule bg-void px-1.5 font-mono text-[11px] text-bone outline-none placeholder:text-dim focus:border-signal"
    />
  );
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

export function StyleBar({ nodes, edge, onNodes, onEdge, onOrder, onDelete, me = "", onAlign, onDistribute, onGroup, onReact, onComment }: Props) {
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
        {onComment && (
          <Group label="Comment">
            <Btn label="Comment on this connector" onClick={onComment}>
              Comment
            </Btn>
          </Group>
        )}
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
      {nodes.length >= 2 && onAlign && (
        <Group label="Align">
          {(["left", "center", "right", "top", "middle", "bottom"] as Align[]).map((m) => (
            <Btn key={m} label={`Align ${m}`} onClick={() => onAlign(m)}>
              <AlignGlyph mode={m} />
            </Btn>
          ))}
          {nodes.length >= 3 && onDistribute && (
            <>
              <Btn label="Distribute horizontally" onClick={() => onDistribute("horizontal")}>
                <AlignGlyph mode="dh" />
              </Btn>
              <Btn label="Distribute vertically" onClick={() => onDistribute("vertical")}>
                <AlignGlyph mode="dv" />
              </Btn>
            </>
          )}
        </Group>
      )}
      {only("sticky") && nodes.length === 1 && (
        <Group label="Tags">
          <TagsField key={first.id} tags={first.tags ?? []} onDone={(tags) => onNodes((n) => ({ ...n, tags: tags.length ? tags : undefined }))} />
        </Group>
      )}
      {onReact && nodes.length === 1 && first.type !== "group" && (
        <Group label="React">
          {REACTIONS.map((r) => {
            const who = ((first.reactions ?? {}) as Record<string, string[]>)[r.key] ?? [];
            return (
              <Btn key={r.key} label={`${r.label}${who.length ? ` (${who.join(", ")})` : ""}`} on={who.includes(me)} onClick={() => onReact(r.key)}>
                <span className="font-mono">{r.glyph}</span>
                {who.length > 0 && <span className="ml-1 font-mono text-[11px] text-steel">{who.length}</span>}
              </Btn>
            );
          })}
        </Group>
      )}
      {(onComment || onGroup) && (
        <Group label="Collaborate">
          {onComment && nodes.length === 1 && (
            <Btn label="Comment on this item (C)" onClick={onComment}>
              Comment
            </Btn>
          )}
          {onGroup && nodes.length >= 2 && !(groupOf(first) && nodes.every((n) => groupOf(n) === groupOf(first))) && (
            <Btn label={kbd("Group (⌘G)")} onClick={() => onGroup(true)}>
              Group
            </Btn>
          )}
          {onGroup && nodes.some((n) => groupOf(n)) && (
            <Btn label={kbd("Ungroup (⇧⌘G)")} onClick={() => onGroup(false)}>
              Ungroup
            </Btn>
          )}
        </Group>
      )}
      {nodes.length === 1 && rotationOf(first) !== 0 && (
        <Group label="Rotation">
          <Btn label={`Rotated ${rotationOf(first)}°, click to reset`} onClick={() => onNodes((n) => ({ ...n, rotation: undefined }))}>
            <span className="font-mono">{rotationOf(first)}°</span>
          </Btn>
        </Group>
      )}
      <Group label="Arrange">
        <Btn label={kbd("Bring to front (⌘])")} onClick={() => onOrder("front")}>
          Front
        </Btn>
        <Btn label={kbd("Send to back (⌘[)")} onClick={() => onOrder("back")}>
          Back
        </Btn>
        <Btn label={first.locked ? "Unlock" : "Lock position"} on={!!first.locked} onClick={() => onNodes((n) => ({ ...n, locked: !first.locked || undefined }))}>
          {first.locked ? "Locked" : "Lock"}
        </Btn>
      </Group>
    </div>
  );
}
