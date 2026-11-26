// --- history --- Rendering of a NoteDiff: inline (old and new lines one
// below the other) or side by side, word marks inside changed lines,
// unchanged stretches folded ("4,812 unchanged lines · show").
import { Fragment, useState, type CSSProperties } from "react";
import type { DiffLine, NoteDiff, Part } from "./diff";
import "./history.css";

const fmt = (n: number) => n.toLocaleString("en-US");
/** Lines of one hunk rendered before "show more". */
const PAGE = 400;

function Parts({ parts, kind }: { parts: Part[]; kind: DiffLine["type"] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.mark ? (
          <mark key={i} className={kind === "del" ? "us-diff-word-del" : "us-diff-word-ins"}>
            {p.text}
          </mark>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
      {parts.length === 0 && "​"}
    </>
  );
}

const SIGN = { ctx: " ", del: "−", ins: "+" } as const;

function Line({ line }: { line: DiffLine }) {
  return (
    <div className={`us-diff-line us-diff-${line.type}`}>
      <span className="us-diff-no">{line.a ?? ""}</span>
      <span className="us-diff-no">{line.b ?? ""}</span>
      <span className="us-diff-sign" aria-hidden="true">
        {SIGN[line.type]}
      </span>
      <span className="us-diff-text">
        {line.type !== "ctx" && <span className="sr-only">{line.type === "del" ? "removed: " : "added: "}</span>}
        <Parts parts={line.parts} kind={line.type} />
      </span>
    </div>
  );
}

/** Side by side: pair the deleted and inserted lines of each change. */
function splitRows(lines: DiffLine[]): [DiffLine | null, DiffLine | null][] {
  const rows: [DiffLine | null, DiffLine | null][] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type === "ctx") {
      rows.push([lines[i], lines[i]]);
      i++;
      continue;
    }
    const del: DiffLine[] = [];
    const ins: DiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") del.push(lines[i++]);
    while (i < lines.length && lines[i].type === "ins") ins.push(lines[i++]);
    for (let k = 0; k < Math.max(del.length, ins.length); k++) rows.push([del[k] ?? null, ins[k] ?? null]);
  }
  return rows;
}

function Half({ line, side }: { line: DiffLine | null; side: "a" | "b" }) {
  if (!line) return <div className="us-diff-line us-diff-half us-diff-empty" />;
  return (
    <div className={`us-diff-line us-diff-half us-diff-${line.type}`}>
      <span className="us-diff-no">{side === "a" ? line.a : line.b}</span>
      <span className="us-diff-text">
        <Parts parts={line.parts} kind={line.type} />
      </span>
    </div>
  );
}

function SplitRow({ row }: { row: [DiffLine | null, DiffLine | null] }) {
  const [a, b] = row;
  return (
    <div className="us-diff-row">
      <Half line={a && a.type !== "ins" ? a : null} side="a" />
      <Half line={b && b.type !== "del" ? b : null} side="b" />
    </div>
  );
}

export function DiffView({ diff, mode, style, compact }: { diff: NoteDiff; mode: "inline" | "split"; style?: CSSProperties; /** No line numbers (narrow columns). */ compact?: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (diff.identical) return <p className="text-steel">No differences: this version is the same as the file now.</p>;
  const gap = (key: string, hidden: DiffLine[]) => {
    if (!hidden.length) return null;
    if (open.has(key)) return mode === "inline" ? hidden.map((l, k) => <Line key={`${key}-${k}`} line={l} />) : hidden.map((l, k) => <SplitRow key={`${key}-${k}`} row={[l, l]} />);
    return (
      <button key={key} type="button" className="us-diff-gap" onClick={() => setOpen(new Set([...open, key]))}>
        {fmt(hidden.length)} unchanged {hidden.length === 1 ? "line" : "lines"} · show
      </button>
    );
  };
  // Very long hunks (a rewrite) render in pages, so the first paint stays fast.
  const body = (key: string, lines: DiffLine[]) => {
    const limit = open.has(`${key}+`) ? Infinity : PAGE;
    const shown = lines.length > limit ? lines.slice(0, limit) : lines;
    return (
      <>
        {mode === "inline" ? shown.map((l, k) => <Line key={k} line={l} />) : splitRows(shown).map((r, k) => <SplitRow key={k} row={r} />)}
        {shown.length < lines.length && (
          <button type="button" className="us-diff-gap" onClick={() => setOpen(new Set([...open, `${key}+`]))}>
            {fmt(lines.length - shown.length)} more lines of this change · show
          </button>
        )}
      </>
    );
  };
  return (
    <div className={`us-diff us-diff-${mode}${compact ? " us-diff-compact" : ""} selectable`} style={style} data-testid="history-diff">
      {diff.hunks.map((h, i) => (
        <Fragment key={i}>
          {gap(`g${i}`, h.hidden)}
          {body(`h${i}`, h.lines)}
        </Fragment>
      ))}
      {gap("tail", diff.tailLines)}
    </div>
  );
}
