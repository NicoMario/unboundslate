// Visuals of one canvas node in world coordinates. Hairlines and tokens:
// frames are outlines with a label, stickies are Carbon cards with a colour
// rule, shapes are outlined forms, live cards carry a Signal rule.
import { memo, useEffect, useRef, useState } from "react";
import { api, type CanvasNode, type NodeSummary, type Transclusion } from "../lib/api";
import { cleanTitle, shortDate, statusLabel } from "../lib/format";
import { MarkdownView } from "../components/MarkdownView";
import { colorOf } from "./model";

interface Props {
  node: CanvasNode;
  selected: boolean;
  editing: boolean;
  live: NodeSummary | null;
  voting: boolean;
  onCommitText: (id: string, text: string) => void;
  onOpen: (reference: string) => void;
}

const SHAPE_LABEL: Record<string, string> = { database: "Database", decision: "Decision", actor: "Actor", service: "Service", circle: "Circle", rect: "Box" };

export const BoardNode = memo(function BoardNode({ node: n, selected, editing, live, voting, onCommitText, onOpen }: Props) {
  const color = colorOf(n.color);
  const text = n.type === "group" ? n.label ?? "" : n.text ?? "";
  const base = "absolute";
  const style = { left: n.x, top: n.y, width: n.width, height: n.height };
  const ring = selected ? "outline outline-1 outline-offset-2 outline-signal" : "";

  if (n.type === "group") {
    return (
      <div data-id={n.id} className={`${base} border ${selected ? "border-signal" : "border-rule"}`} style={style}>
        <div className="absolute -top-7 left-0 flex max-w-full items-center gap-2 text-[14px] whitespace-nowrap">
          {color && <span aria-hidden="true" className="size-2 shrink-0" style={{ background: color }} />}
          {editing ? (
            <Editor initial={text} single onDone={(t) => onCommitText(n.id, t)} className="text-bone" />
          ) : (
            <span className={`truncate ${selected ? "text-bone" : "text-steel"}`}>{text || "Frame"}</span>
          )}
        </div>
      </div>
    );
  }

  if (n.type === "sticky") {
    const hidden = n.hidden === true;
    return (
      <div
        data-id={n.id}
        className={`${base} flex flex-col border-t-2 px-4 pt-3 pb-2.5 ${ring}`}
        style={{ ...style, borderTopColor: color ?? "#5E6570", background: `color-mix(in srgb, ${color ?? "#8A919C"} 9%, #0C0E11)` }}
      >
        {editing ? (
          <Editor initial={text} onDone={(t) => onCommitText(n.id, t)} className="flex-1 text-[15px] leading-snug text-bone" />
        ) : hidden ? (
          <span className="flex flex-1 items-center justify-center text-[13px] text-dim">Private until revealed</span>
        ) : (
          <span className="flex-1 overflow-hidden text-[15px] leading-snug whitespace-pre-wrap text-bone">{text}</span>
        )}
        <span className="flex items-center justify-between font-mono text-[11px] text-steel">
          <span className="truncate">{n.author ?? ""}</span>
          {(n.votes || voting) && <span className={n.votes ? "text-bone" : "text-dim"}>{"●".repeat(Math.min(n.votes ?? 0, 9)) || "vote"}{(n.votes ?? 0) > 9 ? ` ${n.votes}` : ""}</span>}
        </span>
      </div>
    );
  }

  if (n.type === "text") {
    return (
      <div data-id={n.id} className={`${base} ${selected ? ring : "hover:outline hover:outline-1 hover:outline-dashed hover:outline-rule"}`} style={style}>
        {editing ? (
          <Editor initial={text} onDone={(t) => onCommitText(n.id, t)} className="h-full text-[16px] leading-snug text-bone" />
        ) : (
          <div className="h-full overflow-hidden">
            <MarkdownView body={text || "Text"} transclusions={[]} onOpen={onOpen} />
          </div>
        )}
      </div>
    );
  }

  if (n.type === "shape") {
    const kind = n.shape ?? "rect";
    const stroke = selected ? "#38BDF8" : color ?? "#3A414C";
    return (
      <div data-id={n.id} className={`${base} flex items-center justify-center`} style={style}>
        <ShapeOutline kind={kind} w={n.width} h={n.height} stroke={stroke} />
        <div className="relative z-[1] flex max-w-[86%] flex-col items-center gap-0.5 text-center">
          {editing ? (
            <Editor initial={text} onDone={(t) => onCommitText(n.id, t)} className="w-full text-center text-[14px] text-bone" />
          ) : (
            <span className="text-[14px] leading-snug text-bone">{text || SHAPE_LABEL[kind]}</span>
          )}
          {kind !== "rect" && <span className="font-mono text-[10px] text-dim">{SHAPE_LABEL[kind] ?? kind}</span>}
        </div>
      </div>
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
    return (
      <svg data-id={n.id} className={`${base} overflow-visible ${ring}`} style={style} viewBox={`0 0 ${n.width} ${n.height}`}>
        <path d={n.path ?? ""} fill="none" stroke={color ?? "#F2F3F5"} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return null;
});

function ShapeOutline({ kind, w, h, stroke }: { kind: string; w: number; h: number; stroke: string }) {
  const common = { fill: "#0C0E11", stroke, strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const };
  return (
    <svg className="absolute inset-0 overflow-visible" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {kind === "database" ? (
        <>
          <path d={`M0 10 A${w / 2} 10 0 0 1 ${w} 10 V${h - 10} A${w / 2} 10 0 0 1 0 ${h - 10} Z`} {...common} />
          <path d={`M0 10 A${w / 2} 10 0 0 0 ${w} 10`} fill="none" stroke={stroke} strokeWidth={1} />
        </>
      ) : kind === "decision" ? (
        <path d={`M${w / 2} 0 L${w} ${h / 2} L${w / 2} ${h} L0 ${h / 2} Z`} {...common} />
      ) : kind === "actor" || kind === "circle" ? (
        <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} {...common} />
      ) : kind === "service" ? (
        <>
          <rect x={0} y={0} width={w} height={h} {...common} />
          <path d={`M10 0 V${h} M${w - 10} 0 V${h}`} stroke={stroke} strokeWidth={1} />
        </>
      ) : (
        <rect x={0} y={0} width={w} height={h} {...common} />
      )}
    </svg>
  );
}

/** A live card for a note, a section (`#Heading`) or a block (`#^id`). */
function FileCard({ n, style, ring, onOpen }: { n: CanvasNode; style: React.CSSProperties; ring: string; onOpen: (r: string) => void }) {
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
function Editor({ initial, onDone, className, single }: { initial: string; onDone: (t: string) => void; className: string; single?: boolean }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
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
        if (e.key === "Escape" || (e.key === "Enter" && (single || e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          commit();
        }
      }}
      spellCheck={false}
      aria-label="Edit text"
      className={`selectable resize-none bg-transparent outline-none ${single ? "w-64" : "w-full"} ${className}`}
    />
  );
}
