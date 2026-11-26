// --- history --- Item-level diff of two boards (JSON Canvas / .canvas.json):
// which items and connections were added, removed, moved, resized or
// edited, in words a person reads, instead of a JSON line diff.

type Any = Record<string, unknown>;

export interface BoardChange {
  kind: "added" | "removed" | "changed";
  what: "item" | "connection";
  id: string;
  /** Short name of the item: its text, label, file or type. */
  label: string;
  /** For "changed": what changed ("moved", "text", "color" …). */
  details: { field: string; before?: string; after?: string }[];
}

export interface BoardDiff {
  changes: BoardChange[];
  counts: { added: number; removed: number; changed: number };
  /** Board-level fields that changed (title, viewport …). */
  board: string[];
}

const short = (s: unknown, n = 60) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function nodeLabel(n: Any): string {
  return short(n.text ?? n.label ?? n.file ?? n.url ?? n.type ?? n.id);
}

const val = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

function parse(text: string): Any | null {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Any) : null;
  } catch {
    return null;
  }
}

export function isBoard(path: string): boolean {
  return /\.canvas(\.json)?$/i.test(path);
}

/** Diff of two board files; null when either is not a board. */
export function diffBoards(beforeText: string, afterText: string): BoardDiff | null {
  const a = parse(beforeText);
  const b = parse(afterText);
  if (!a || !b) return null;
  const nodesA = (Array.isArray(a.nodes) ? a.nodes : []) as Any[];
  const nodesB = (Array.isArray(b.nodes) ? b.nodes : []) as Any[];
  const edgesA = (Array.isArray(a.edges) ? a.edges : []) as Any[];
  const edgesB = (Array.isArray(b.edges) ? b.edges : []) as Any[];
  const changes: BoardChange[] = [];
  const byId = (l: Any[]) => new Map(l.map((x) => [String(x.id), x]));
  const na = byId(nodesA);
  const nb = byId(nodesB);
  const label = new Map([...na, ...nb].map(([id, n]) => [id, nodeLabel(n)]));
  for (const [id, n] of nb) {
    const o = na.get(id);
    if (!o) {
      changes.push({ kind: "added", what: "item", id, label: nodeLabel(n), details: [] });
      continue;
    }
    const details: BoardChange["details"] = [];
    if (o.x !== n.x || o.y !== n.y) details.push({ field: "moved", before: `${o.x}, ${o.y}`, after: `${n.x}, ${n.y}` });
    if (o.width !== n.width || o.height !== n.height) details.push({ field: "resized", before: `${o.width} × ${o.height}`, after: `${n.width} × ${n.height}` });
    const keys = new Set([...Object.keys(o), ...Object.keys(n)].filter((k) => !["id", "x", "y", "width", "height"].includes(k)));
    for (const k of keys) {
      if (val(o[k]) !== val(n[k])) details.push({ field: k, before: short(val(o[k]), 120), after: short(val(n[k]), 120) });
    }
    if (details.length) changes.push({ kind: "changed", what: "item", id, label: nodeLabel(n), details });
  }
  for (const [id, n] of na) if (!nb.has(id)) changes.push({ kind: "removed", what: "item", id, label: nodeLabel(n), details: [] });
  const ea = byId(edgesA);
  const eb = byId(edgesB);
  const edgeLabel = (e: Any) => short(`${label.get(String(e.fromNode)) ?? e.fromNode} → ${label.get(String(e.toNode)) ?? e.toNode}${e.label ? ` (${e.label})` : ""}`, 90);
  for (const [id, e] of eb) {
    const o = ea.get(id);
    if (!o) changes.push({ kind: "added", what: "connection", id, label: edgeLabel(e), details: [] });
    else {
      const details = [...new Set([...Object.keys(o), ...Object.keys(e)])]
        .filter((k) => k !== "id" && val(o[k]) !== val(e[k]))
        .map((k) => ({ field: k, before: short(val(o[k])), after: short(val(e[k])) }));
      if (details.length) changes.push({ kind: "changed", what: "connection", id, label: edgeLabel(e), details });
    }
  }
  for (const [id, e] of ea) if (!eb.has(id)) changes.push({ kind: "removed", what: "connection", id, label: edgeLabel(e), details: [] });
  const board = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== "nodes" && k !== "edges" && val(a[k]) !== val(b[k]));
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const c of changes) counts[c.kind]++;
  const order = { removed: 0, changed: 1, added: 2 };
  changes.sort((x, y) => order[x.kind] - order[y.kind] || (x.what === y.what ? 0 : x.what === "item" ? -1 : 1));
  return { changes, counts, board };
}
