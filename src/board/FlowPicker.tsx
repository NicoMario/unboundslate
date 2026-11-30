import { useMemo, useState } from "react";
import type { CanvasDoc } from "../lib/api";

export type FlowAction = "find" | "join" | "insert" | "from" | "to";
const titles: Record<FlowAction, string> = { find: "Find a shape or connector", join: "Connect to shape", insert: "Insert into connector", from: "Move connector start to", to: "Move connector end to" };

/** Keyboard equivalent of pointing at a shape, a branch or a return path. */
export function FlowPicker({ doc, action, exclude, onPick, onClose }: {
  doc: CanvasDoc; action: FlowAction; exclude?: string; onPick: (id: string, extend: boolean) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const options = useMemo(() => {
    const labels = new Map(doc.nodes.map(n => [n.id, n.text || n.label || n.id]));
    const nodes = action === "insert" ? [] : doc.nodes.filter(n => n.id !== exclude && n.type !== "ink" && n.type !== "line" && n.type !== "group")
      .map(n => ({ id: n.id, label: labels.get(n.id)! }));
    const edges = action === "insert" || action === "find" ? doc.edges.filter(e => e.fromNode !== exclude && e.toNode !== exclude)
      .map(e => ({ id: e.id, label: [labels.get(e.fromNode), e.label, labels.get(e.toNode)].filter(Boolean).join(" → ") })) : [];
    return [...nodes, ...edges];
  }, [doc, action, exclude]);
  const rows = options.filter(o => o.label.toLowerCase().includes(query.toLowerCase())).slice(0, 12);
  return <div data-overlay role="dialog" aria-label={titles[action]} className="absolute left-1/2 top-16 z-30 w-80 -translate-x-1/2 border border-rule bg-carbon p-2"
    onPointerDown={e => e.stopPropagation()} onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setIndex(Math.max(0, Math.min(rows.length - 1, index + (e.key === "ArrowDown" ? 1 : -1))));
      }
      if (e.key === "Enter" && !e.nativeEvent.isComposing && rows[index]) { e.preventDefault(); onPick(rows[index].id, e.shiftKey); }
    }}>
    <input autoFocus aria-label={titles[action]} placeholder={titles[action]} value={query}
      onChange={e => { setQuery(e.target.value); setIndex(0); }}
      className="w-full border-b border-signal bg-transparent px-2 py-1 text-bone outline-none" />
    {rows.map((row, i) => <button key={row.id} type="button" aria-current={i === index} onClick={e => onPick(row.id, e.shiftKey)}
      className={`block w-full truncate px-2 py-1 text-left text-sm ${i === index ? "bg-graphite text-signal" : "text-soft"}`}>{row.label}</button>)}
    {!rows.length && <p className="px-2 py-1 text-sm text-steel">No matches</p>}
  </div>;
}
