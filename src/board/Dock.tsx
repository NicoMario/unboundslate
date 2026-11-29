// The tool dock of the board stage (design v4): one quiet bar at the bottom
// centre of the board instead of a row of eleven words at the top. Icons with
// the key in the tooltip, hairline dividers between groups, the active tool
// in Bone on Graphite. The sticky tool opens a row of paper colours, the pen
// its colours and widths; shapes, icons and templates open their palettes
// above the dock (rendered by the editor).
import type { ReactNode } from "react";
import { Frame, Hand, ImagePlus, LayoutTemplate, MessageSquare, MousePointer2, PenLine, Shapes, Spline, Square, StickyNote, Table2, Type, SquareCheck } from "lucide-react";
import { PAPER } from "./stage";
import { PRESETS } from "./model";
import type { Dash } from "../lib/api";

export type DockTool = "select" | "hand" | "sticky" | "text" | "frame" | "shape" | "line" | "pen" | "table" | "icon" | "comment";
export type DockPanel = "shapes" | "icons" | "templates" | null;

interface Props {
  tool: DockTool;
  panel: DockPanel | string | null;
  stickyColor: string;
  pen: { color: string; width: number; dash: Dash };
  onTool: (t: DockTool) => void;
  onPanel: (p: DockPanel) => void;
  onStickyColor: (c: string) => void;
  onPen: (p: { color: string; width: number; dash: Dash }) => void;
  onImage: () => void;
  onCard: () => void;
}

function Btn({ label, keys, active, onClick, children, expanded }: { label: string; keys?: string; active?: boolean; onClick: () => void; children: ReactNode; expanded?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      aria-expanded={expanded}
      title={keys ? `${label}  ${keys}` : label}
      onClick={onClick}
      className={`group relative flex size-10 items-center justify-center transition-colors duration-150 ${active ? "bg-graphite text-bone" : "text-steel hover:text-bone"}`}
    >
      {children}
      {active && <span aria-hidden="true" className="absolute bottom-0 left-1/2 h-px w-4 -translate-x-1/2 bg-signal" />}
    </button>
  );
}

const Sep = () => <span aria-hidden="true" className="mx-1 h-6 w-px bg-rule" />;

export function Dock({ tool, panel, stickyColor, pen, onTool, onPanel, onStickyColor, onPen, onImage, onCard }: Props) {
  const ic = { size: 18, strokeWidth: 1.5 } as const;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex flex-col items-center gap-2" data-overlay="">
      {tool === "sticky" && (
        <div role="radiogroup" aria-label="Sticky colour" className="pointer-events-auto flex items-center gap-1.5 border border-rule px-2.5 py-2" style={{ background: "var(--stage-chrome)" }} onPointerDown={(e) => e.stopPropagation()}>
          {["3", "2", "1", "6", "5", "4"].map((k) => (
            <button
              key={k}
              role="radio"
              aria-checked={stickyColor === k}
              aria-label={`Sticky colour ${k}`}
              onClick={() => onStickyColor(k)}
              className={`size-6 transition-transform duration-150 ${stickyColor === k ? "scale-110 outline outline-1 outline-offset-2 outline-bone" : "hover:scale-110"}`}
              style={{ background: PAPER[k] }}
            />
          ))}
        </div>
      )}
      {tool === "pen" && (
        <div aria-label="Pen" className="pointer-events-auto flex items-center gap-2 border border-rule px-2.5 py-1.5" style={{ background: "var(--stage-chrome)" }} onPointerDown={(e) => e.stopPropagation()}>
          {["", ...Object.keys(PRESETS)].map((k) => (
            <button key={k || "default"} aria-label={k ? `Pen colour ${k}` : "Pen colour ink"} aria-pressed={pen.color === k} onClick={() => onPen({ ...pen, color: k })} className={`size-5 ${pen.color === k ? "outline outline-1 outline-offset-2 outline-bone" : ""}`} style={{ background: k ? PRESETS[k] : "var(--color-bone)" }} />
          ))}
          <Sep />
          {[1, 2, 4, 8].map((w) => (
            <button key={w} aria-label={`Pen width ${w}`} aria-pressed={pen.width === w} onClick={() => onPen({ ...pen, width: w })} className={`flex size-7 items-center justify-center ${pen.width === w ? "bg-graphite" : ""}`}>
              <span className="rounded-full bg-bone" style={{ width: Math.max(2, w + 1), height: Math.max(2, w + 1) }} />
            </button>
          ))}
          <Sep />
          {(["solid", "dashed"] as const).map((d) => (
            <button key={d} aria-pressed={pen.dash === d} onClick={() => onPen({ ...pen, dash: d })} className={`px-1.5 text-[13px] ${pen.dash === d ? "text-bone" : "text-steel hover:text-bone"}`}>
              {d === "solid" ? "Solid" : "Dashed"}
            </button>
          ))}
        </div>
      )}
      <div role="toolbar" aria-label="Canvas tools" className="pointer-events-auto flex items-center border border-rule px-1 py-1" style={{ background: "var(--stage-chrome)" }} onPointerDown={(e) => e.stopPropagation()}>
        <Btn label="Select" keys="V" active={tool === "select"} onClick={() => onTool("select")}>
          <MousePointer2 {...ic} />
        </Btn>
        <Btn label="Hand" keys="H or Space" active={tool === "hand"} onClick={() => onTool("hand")}>
          <Hand {...ic} />
        </Btn>
        <Sep />
        <Btn label="Sticky" keys="S" active={tool === "sticky"} onClick={() => onTool("sticky")}>
          <StickyNote {...ic} />
        </Btn>
        <Btn label="Text" keys="T" active={tool === "text"} onClick={() => onTool("text")}>
          <Type {...ic} />
        </Btn>
        <Btn label="Object library" keys="R" active={tool === "shape"} expanded={panel === "shapes"} onClick={() => { onTool("shape"); onPanel(panel === "shapes" ? null : "shapes"); }}>
          <Square {...ic} />
        </Btn>
        <Btn label="Line and arrow" keys="L" active={tool === "line"} onClick={() => onTool("line")}>
          <Spline {...ic} />
        </Btn>
        <Btn label="Pen" keys="P" active={tool === "pen"} onClick={() => onTool("pen")}>
          <PenLine {...ic} />
        </Btn>
        <Sep />
        <Btn label="Frame" keys="F" active={tool === "frame"} onClick={() => onTool("frame")}>
          <Frame {...ic} />
        </Btn>
        <Btn label="Table" keys="B" active={tool === "table"} onClick={() => onTool("table")}>
          <Table2 {...ic} />
        </Btn>
        <Btn label="Icons" keys="I" active={tool === "icon"} expanded={panel === "icons"} onClick={() => { onTool("icon"); onPanel(panel === "icons" ? null : "icons"); }}>
          <Shapes {...ic} />
        </Btn>
        <Btn label="Image (or paste / drop one)" onClick={onImage}>
          <ImagePlus {...ic} />
        </Btn>
        <Btn label="Live card for a task or note" keys="K" onClick={onCard}>
          <SquareCheck {...ic} />
        </Btn>
        <Sep />
        <Btn label="Templates" active={panel === "templates"} expanded={panel === "templates"} onClick={() => onPanel(panel === "templates" ? null : "templates")}>
          <LayoutTemplate {...ic} />
        </Btn>
        <Btn label="Comment" keys="C" active={tool === "comment"} onClick={() => onTool("comment")}>
          <MessageSquare {...ic} />
        </Btn>
      </div>
    </div>
  );
}
