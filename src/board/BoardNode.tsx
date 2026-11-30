// Visuals of one canvas node in world coordinates. Hairlines and tokens:
// frames are outlines with a label, stickies are tinted cards with a colour
// rule, shapes are outlined forms from the shape catalogue, tables are
// hairline grids, live cards carry a Signal rule. `style` (stroke width,
// dash, fill, text size, alignment) applies wherever it makes sense.
import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { api, assetUrl, type CanvasNode, type Dash, type NodeSummary, type Transclusion } from "../lib/api";
import { cleanTitle, shortDate, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { MarkdownView } from "../components/MarkdownView";
import { colorOf } from "./model";
import { rotationOf } from "./mural";
import { shapeInk, shapeLabel } from "./shapeLabel";
import { shapeDef } from "./shapes";
import { ICONS } from "./icons";
import { INK, INK_SOFT, paperOf, stickyLayout } from "./stage"; // --- stage v4 ---

interface Props {
  node: CanvasNode;
  selected: boolean;
  editing: boolean;
  live: NodeSummary | null;
  voting: boolean;
  onCommitText: (id: string, text: string | null) => void;
  onCommitCells: (id: string, cells: string[][]) => void;
  onOpen: (reference: string) => void;
}

export function dashArray(dash: Dash | undefined, width: number): string | undefined {
  if (dash === "dashed") return `${6 * width} ${4 * width}`;
  if (dash === "dotted") return `0.1 ${3 * width}`;
  return undefined;
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|heic)$/i;

function textStyle(n: CanvasNode, base: number): CSSProperties {
  const s = n.style ?? {};
  return {
    fontSize: s.fontSize ?? base,
    textAlign: s.align ?? undefined,
    color: s.textColor ? colorOf(s.textColor) ?? s.textColor : undefined,
    fontWeight: s.bold ? 500 : undefined,
  };
}

export const BoardNode = memo(function BoardNode({ node: n, selected, editing, live, voting, onCommitText, onCommitCells, onOpen }: Props) {
  const color = colorOf(n.color);
  const text = n.type === "group" ? n.label ?? "" : n.text ?? "";
  const base = "absolute";
  const deg = rotationOf(n);
  const style: CSSProperties = { left: n.x, top: n.y, width: n.width, height: n.height, ...(deg ? { transform: `rotate(${deg}deg)` } : null) };
  const ring = selected ? "outline outline-1 outline-offset-2 outline-signal" : "hover:outline hover:outline-1 hover:outline-offset-2 hover:outline-edge";
  const st = n.style ?? {};
  const fill = st.fill && st.fill !== "none" ? colorOf(st.fill) ?? st.fill : null;

  if (n.type === "group") {
    const stroke = st.stroke ? colorOf(st.stroke) ?? st.stroke : null;
    return (
      <div
        data-id={n.id}
        className={`${base} ${selected ? "border-signal" : stroke ? "" : "border-rule"}`}
        style={{
          ...style,
          borderWidth: st.strokeWidth ?? 1,
          borderStyle: st.dash === "dashed" ? "dashed" : st.dash === "dotted" ? "dotted" : "solid",
          borderColor: selected ? undefined : stroke ?? undefined,
          background: fill ? `color-mix(in srgb, ${fill} 10%, transparent)` : undefined,
        }}
      >
        <div className="absolute -top-7 left-0 flex max-w-full items-center gap-2 text-[14px] whitespace-nowrap">
          {color && <span aria-hidden="true" className="size-2 shrink-0" style={{ background: color }} />}
          {editing ? (
            <Editor initial={text} single onDone={(t) => onCommitText(n.id, t)} className="text-bone" />
          ) : (
            <span className={`truncate ${selected ? "text-bone" : "text-steel"}`}>{text || "Frame"}</span>
          )}
          {n.locked && <span className="text-[11px] text-dim">locked</span>}
        </div>
      </div>
    );
  }

  if (n.type === "sticky") {
    // --- stage v4 --- paper stickies: solid paper colour, dark ink, text fitted to the note
    const hidden = n.hidden === true;
    // --- engine --- the same layout the canvas scene draws (stage.ts stickyLayout)
    const L = stickyLayout(n, voting);
    const { pad, footer } = L;
    const sticky = textStyle(n, L.size);
    return (
      <div
        data-id={n.id}
        data-sticky=""
        className={`${base} flex flex-col ${selected ? "outline outline-2 outline-offset-[3px] outline-signal" : ""}`}
        // --- content --- a template's example sticky reads as a prompt: faded paper, softer ink, no lift
        style={{ ...style, padding: pad, background: n.prompt ? `color-mix(in srgb, ${paperOf(n.color)} 72%, var(--stage))` : paperOf(n.color), color: INK, boxShadow: n.prompt ? "none" : "var(--sticky-shadow)" }}
      >
        {editing ? (
          <Editor initial={text} onDone={(t) => onCommitText(n.id, t)} className="flex-1 leading-[1.25] caret-current" style={{ ...sticky, color: sticky.color ?? INK }}
            draftStyle={value => {
              const draft = stickyLayout({ ...n, text: value }, voting);
              return { fontSize: draft.size, paddingTop: Math.max(0, (draft.areaH - Math.max(1, draft.lines.length) * draft.size * 1.25) / 2) };
            }} />
        ) : hidden ? (
          <span className="flex flex-1 items-center justify-center text-[14px]" style={{ color: INK_SOFT }}>
            Private until revealed
          </span>
        ) : (
          <span className="flex flex-1 items-center overflow-hidden leading-[1.25]" style={{ ...sticky, color: sticky.color ?? (n.prompt ? INK_SOFT : INK), justifyContent: st.align === "center" ? "center" : undefined }}>
            <span className="w-full" style={{ textAlign: st.align ?? "left" }}>
              {L.lines.map((l, i) => (
                <span key={i} className="block whitespace-pre">
                  {l || "\u00a0"}
                </span>
              ))}
            </span>
          </span>
        )}
        {footer ? (
          <span className="flex h-5 shrink-0 items-end justify-between text-[11px] leading-none" style={{ color: INK_SOFT }}>
            <span className="truncate">{n.author ?? ""}{n.tags?.length ? `${n.author ? " · " : ""}#${n.tags.join(" #")}` : ""}</span>
            {(n.votes || voting) && (
              <span className="flex shrink-0 items-center gap-[3px]" aria-label={`${n.votes ?? 0} votes`}>
                {n.votes ? Array.from({ length: Math.min(n.votes, 9) }, (_, i) => <span key={i} className="size-[7px] rounded-full" style={{ background: INK }} />) : <span>vote</span>}
                {(n.votes ?? 0) > 9 && <span className="ml-1 font-mono">{n.votes}</span>}
              </span>
            )}
          </span>
        ) : null}
      </div>
    );
  }

  if (n.type === "text") {
    return (
      <div data-id={n.id} className={`${base} ${selected ? ring : "hover:outline hover:outline-1 hover:outline-dashed hover:outline-rule"}`} style={style}>
        {editing ? (
          <Editor initial={text} onDone={(t) => onCommitText(n.id, t)} className="h-full leading-snug text-bone" style={textStyle(n, 16)} />
        ) : (
          <div className="board-text h-full overflow-hidden" style={{ ...textStyle(n, 16), fontWeight: st.bold ? 500 : 300 }}>
            <MarkdownView body={text || "Text"} transclusions={[]} onOpen={onOpen} />
          </div>
        )}
      </div>
    );
  }

  if (n.type === "shape") {
    const def = shapeDef(n.shape);
    const stroke = selected ? "var(--color-signal)" : st.stroke ? colorOf(st.stroke) ?? st.stroke : color ?? "var(--color-wire)";
    const sw = st.strokeWidth ?? 1;
    const bg = st.fill === "none" ? "none" : fill ?? (color ? `color-mix(in srgb, ${color} 10%, var(--color-carbon))` : "var(--color-carbon)");
    const L = shapeLabel(n);
    return (
      <div data-id={n.id} className={base} style={style}>
        <svg className="absolute inset-0 overflow-visible" width={n.width} height={n.height} viewBox={`0 0 ${n.width} ${n.height}`} aria-hidden="true">
          <path d={def.path(n.width, n.height)} fill={bg} stroke={stroke} strokeWidth={sw} strokeDasharray={dashArray(st.dash, sw)} strokeLinecap="round" strokeLinejoin="round" />
          {def.detail && <path d={def.detail(n.width, n.height)} fill="none" stroke={stroke} strokeWidth={sw} />}
        </svg>
        <div className="absolute flex flex-col justify-center overflow-hidden leading-[1.25]" style={{ left: L.left, top: L.top, width: L.width, height: L.height, ...textStyle(n, L.size), color: st.textColor ? colorOf(st.textColor) ?? st.textColor : shapeInk(n.shape, fill, "var(--color-bone)"), textAlign: st.align ?? "center" }}>
          {editing ? (
            <Editor initial={text} process onDone={(t) => onCommitText(n.id, t)} className="w-full leading-[1.25]" style={{ textAlign: st.align ?? "center" }} draftStyle={value => {
              const draft = shapeLabel({ ...n, text: value });
              return { fontSize: draft.size, height: L.height, paddingTop: Math.max(0, (L.height - Math.max(1, draft.lines.length) * draft.size * 1.25) / 2) };
            }} />
          ) : L.lines.map((line, i) => <span key={i} className="block whitespace-pre">{line || "\u00a0"}</span>)}
        </div>
      </div>
    );
  }

  if (n.type === "table") return <TableNode n={n} ring={ring} rotate={style.transform} editing={editing} onCommit={(cells) => onCommitCells(n.id, cells)} />;

  if (n.type === "icon") {
    const Icon = ICONS[n.icon ?? ""] ?? null;
    const c = st.stroke ? colorOf(st.stroke) ?? st.stroke : color ?? "var(--color-bone)";
    const size = Math.max(16, Math.min(n.width, n.height - (text || editing ? 28 : 0)) * 0.8);
    return (
      <div data-id={n.id} className={`${base} flex flex-col items-center justify-start gap-1 ${ring}`} style={style}>
        {Icon ? <Icon size={size} color={c} strokeWidth={st.strokeWidth ?? 1.5} aria-label={n.icon} /> : <span className="text-amber">{n.icon}</span>}
        {editing ? (
          <Editor initial={text} single onDone={(t) => onCommitText(n.id, t)} className="w-full text-center text-[13px] text-bone" />
        ) : (
          text && <span className="max-w-[160%] truncate text-center text-[13px] text-soft" style={textStyle(n, 13)}>{text}</span>
        )}
      </div>
    );
  }

  if (n.type === "line") {
    const pts = n.points ?? [];
    const c = selected ? "var(--color-signal)" : st.stroke ? colorOf(st.stroke) ?? st.stroke : color ?? "var(--color-steel)";
    const sw = st.strokeWidth ?? 1.5;
    const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
    const mid = pts.length ? pts[Math.floor((pts.length - 1) / 2)] : [0, 0];
    const midB = pts.length ? pts[Math.ceil((pts.length - 1) / 2)] : [0, 0];
    const mk = `line-${n.id}`;
    return (
      <svg data-id={n.id} className={`${base} overflow-visible`} style={{ ...style, pointerEvents: "none" }} viewBox={`0 0 ${n.width} ${n.height}`}>
        <defs>
          <marker id={mk} viewBox="0 0 8 8" refX="7" refY="4" markerWidth={8} markerHeight={8} orient="auto-start-reverse" markerUnits="userSpaceOnUse">
            <path d="M0 0 L8 4 L0 8 z" fill={c} />
          </marker>
        </defs>
        <path d={d} fill="none" stroke="transparent" strokeWidth={14} style={{ pointerEvents: "stroke", cursor: "move" }} data-id={n.id} />
        <path
          d={d}
          fill="none"
          stroke={c}
          strokeWidth={sw}
          strokeDasharray={dashArray(st.dash, sw)}
          strokeLinecap="round"
          markerEnd={(n.toEnd ?? "arrow") === "arrow" ? `url(#${mk})` : undefined}
          markerStart={n.fromEnd === "arrow" ? `url(#${mk})` : undefined}
        />
        {(text || editing) && (
          <foreignObject x={(mid[0] + midB[0]) / 2 - 90} y={(mid[1] + midB[1]) / 2 - 14} width={180} height={28} style={{ pointerEvents: "all" }} data-id={n.id}>
            {editing ? (
              <Editor initial={text} single onDone={(t) => onCommitText(n.id, t)} className="h-full w-full border border-signal bg-void px-2 text-center text-[12px] text-bone" />
            ) : (
              <div className="flex h-full items-center justify-center">
                <span className="bg-void px-2 text-[12px] text-steel">{text}</span>
              </div>
            )}
          </foreignObject>
        )}
      </svg>
    );
  }

  if (n.type === "node_card") {
    return (
      <div data-id={n.id} className={`${base} flex flex-col gap-1.5 border border-rule border-l-signal bg-carbon px-4 py-3 ${ring}`} style={{ ...style, borderLeftWidth: 2 }}>
        {live ? (
          <>
            <span className="flex justify-between font-mono text-[11px] text-steel">
              <span>{live.node_type}</span>
              <span className={live.status === "blocked" ? "text-amber" : ""}>{live.status ? statusLabel(live.status) : ""}</span>
            </span>
            <button onDoubleClick={() => onOpen(live.id)} className="line-clamp-2 text-left text-[15px] leading-snug text-bone">
              {cleanTitle(live.title)}
            </button>
            <span className="mt-auto flex justify-between font-mono text-[11px] text-steel">
              <span>{live.client ?? ""}</span>
              <span>{live.due_date ? `due ${shortDate(live.due_date)}` : ""}</span>
            </span>
          </>
        ) : (
          <span className="text-amber">Missing node {n.node_ref}</span>
        )}
      </div>
    );
  }

  if (n.type === "file" && n.file && IMAGE.test(n.file)) return <ImageNode n={n} ring={ring} rotate={style.transform} />;
  if (n.type === "file") return <FileCard n={n} style={style} ring={ring} onOpen={onOpen} />;

  if (n.type === "link") {
    return (
      <div data-id={n.id} className={`${base} flex flex-col justify-center gap-1 border border-rule bg-carbon px-4 ${ring}`} style={style}>
        <span className="truncate text-bone">{n.label ?? n.url}</span>
        <span className="truncate font-mono text-[11px] text-steel">{n.url}</span>
      </div>
    );
  }

  if (n.type === "ink") {
    const sw = st.strokeWidth ?? 2;
    return (
      <svg data-id={n.id} className={`${base} overflow-visible ${ring}`} style={style} viewBox={`0 0 ${n.width} ${n.height}`}>
        <path d={n.path ?? ""} fill="none" stroke={color ?? (st.stroke ? colorOf(st.stroke) ?? st.stroke : "var(--color-bone)")} strokeWidth={sw} strokeDasharray={dashArray(st.dash, sw)} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return null;
});

function ImageNode({ n, ring, rotate }: { n: CanvasNode; ring: string; rotate?: CSSProperties["transform"] }) {
  const vault = useSlate((s) => s.info?.vault_path ?? "");
  const [failed, setFailed] = useState(false);
  return (
    <div data-id={n.id} className={`absolute flex items-center justify-center bg-carbon ${ring}`} style={{ left: n.x, top: n.y, width: n.width, height: n.height, transform: rotate }}>
      {failed ? (
        <span className="text-[13px] text-amber">Missing image {n.file}</span>
      ) : (
        <img src={assetUrl(vault, n.file!)} alt={n.label ?? n.file} draggable={false} onError={() => setFailed(true)} className="pointer-events-none h-full w-full object-contain" />
      )}
    </div>
  );
}

/** Hairline grid; the first row is the header. Editing shows a field per cell (Tab moves on). */
function TableNode({ n, ring, rotate, editing, onCommit }: { n: CanvasNode; ring: string; rotate?: CSSProperties["transform"]; editing: boolean; onCommit: (cells: string[][]) => void }) {
  const cells = n.cells?.length ? n.cells : [[""]];
  const cols = Math.max(...cells.map((r) => r.length));
  const [draft, setDraft] = useState(cells);
  const committed = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing) {
      setDraft(cells);
      committed.current = false;
      window.setTimeout(() => rootRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus(), 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const finish = () => {
    if (committed.current) return;
    committed.current = true;
    onCommit(draft);
  };
  const st = n.style ?? {};
  return (
    <div
      ref={rootRef}
      data-id={n.id}
      className={`absolute overflow-hidden border border-rule bg-carbon ${ring}`}
      style={{ left: n.x, top: n.y, width: n.width, height: n.height, transform: rotate, display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" }}
      onBlur={(e) => {
        if (editing && !e.currentTarget.contains(e.relatedTarget as Node)) finish();
      }}
    >
      {(editing ? draft : cells).flatMap((row, r) =>
        Array.from({ length: cols }, (_, c) => {
          const v = row[c] ?? "";
          const head = r === 0;
          const cls = `min-w-0 overflow-hidden border-line px-2.5 py-1.5 leading-snug ${c ? "border-l" : ""} ${r ? "border-t" : ""} ${head ? "bg-graphite text-bone" : "text-soft"}`;
          return editing ? (
            <textarea
              key={`${r}-${c}`}
              value={v}
              onChange={(e) => setDraft(draft.map((rw, i) => (i === r ? Array.from({ length: cols }, (_, j) => (j === c ? e.target.value : rw[j] ?? "")) : rw)))}
              onPointerDown={(e) => e.stopPropagation()}
              onFocus={(e) => {
                const t = e.currentTarget;
                window.setTimeout(() => t.select(), 0);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
                  e.preventDefault();
                  finish();
                }
              }}
              aria-label={`Cell ${r + 1}, ${c + 1}`}
              spellCheck={false}
              className={`${cls} selectable resize-none bg-transparent outline-none focus:bg-void`}
              style={{ fontSize: st.fontSize ?? 13 }}
            />
          ) : (
            <div key={`${r}-${c}`} className={`${cls} whitespace-pre-wrap`} style={{ fontSize: st.fontSize ?? 13 }}>
              {v}
            </div>
          );
        }),
      )}
    </div>
  );
}

/** A live card for a note, a section (`#Heading`) or a block (`#^id`). */
function FileCard({ n, style, ring, onOpen }: { n: CanvasNode; style: CSSProperties; ring: string; onOpen: (r: string) => void }) {
  const ref = `${n.file ?? ""}${n.subpath ?? ""}`;
  const [t, setT] = useState<Transclusion | null>(null);
  useEffect(() => {
    let live = true;
    if (!n.file || /\.(png|jpe?g|gif|webp|svg|pdf)$/i.test(n.file)) return;
    api
      .resolveEmbed(ref)
      .then((r) => live && setT(r))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ref, n.file]);
  const name = (n.file ?? "").split("/").pop()?.replace(/\.md$/, "") ?? "";
  const sub = n.subpath?.replace(/^#\^?/, "");
  return (
    <div data-id={n.id} className={`absolute flex flex-col overflow-hidden border border-rule border-l-signal bg-carbon ${ring}`} style={{ ...style, borderLeftWidth: 2 }}>
      <button onDoubleClick={() => onOpen(ref)} className="shrink-0 truncate border-b border-line px-4 py-2 text-left font-mono text-[11px] text-steel hover:text-signal">
        ↪ {name}
        {sub ? ` › ${sub}` : ""}
      </button>
      <div className="board-file min-h-0 flex-1 overflow-hidden px-4 py-2">
        {t?.content ? <MarkdownView body={t.content} transclusions={[]} onOpen={onOpen} /> : <span className="text-[13px] text-steel">{t && !t.target_id ? "Missing file" : n.file?.endsWith(".pdf") ? "PDF" : ""}</span>}
      </div>
    </div>
  );
}

/** In-place text editor: ⏎ (single line) or ⌘⏎ / Esc / blur commits. */
function Editor({ initial, onDone, className, single, style, process, draftStyle }: { initial: string; onDone: (t: string | null) => void; className: string; single?: boolean; process?: boolean; style?: CSSProperties; draftStyle?: (value: string) => CSSProperties }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
    // --- conventions/ux --- the pointer-up of the placing click can take the
    // focus back to the board; take it again on the next frame.
    const raf = requestAnimationFrame(() => {
      if (ref.current && document.activeElement !== ref.current) ref.current.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <textarea
      ref={ref}
      value={v}
      rows={single ? 1 : undefined}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); done.current = true; onDone(null); return; }
        if (e.key === "Enter" && (single || (process && !e.shiftKey) || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          commit();
        }
      }}
      spellCheck={false}
      aria-label="Edit text"
      style={draftStyle ? { ...style, overflowY: "auto", scrollbarWidth: "none", ...draftStyle(v) } : style}
      className={`selectable resize-none bg-transparent outline-none ${single ? "w-64" : "w-full"} ${className}`}
    />
  );
}
