// Byte fidelity: opening and saving a note without edits changes 0 bytes, and
// editing one block changes only that block.
//
// How it works:
//   - Parsing records the source span of every top-level block (the marked
//     token it came from) and the text between blocks (the "gaps": blank
//     lines, trailing spaces, CRLF).
//   - The editor's top-level nodes are bound to those spans by identity.
//     ProseMirror keeps untouched nodes as the same objects across
//     transactions (and undo restores the original objects), so "untouched"
//     is an identity check.
//   - Saving writes untouched blocks and gaps verbatim. An edited block is
//     serialized, and the edit is mapped into the block's original text
//     (diff of the serializer's output before and after the edit), so the
//     rest of the block keeps its spelling: `*` bullets, `__strong__`,
//     escapes, autolinks, padding. Every patched block is re-parsed and
//     compared with the edited node; if they differ, the plain serializer
//     output is used instead.
//   - Tables are patched per row and per cell (tables.ts style), so an edit in
//     one cell leaves the other rows' padding alone.
import { Extension, commands as coreCommands, type Editor, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { patchTable } from "./tables";

// ---------------------------------------------------------------------------
// Source maps

export interface Unit {
  /** Span in the original body (UTF-16 offsets, original line endings). */
  start: number;
  end: number;
  /** The block's original text, LF line endings. */
  text: string;
  /** Node JSON as parsed (one token can yield several nodes). */
  json: JSONContent[];
  /** The editor nodes bound to this unit. */
  nodes: PMNode[];
  /** An empty paragraph made from extra blank lines (has no text of its own). */
  blank: boolean;
  /** Serializer output for the original nodes (lazy). */
  rendered?: string;
}

export interface SourceMap {
  body: string;
  units: Unit[];
  /** gaps[i] is the original text before unit i; gaps[units.length] the tail. */
  gaps: string[];
  /** The body uses CRLF line endings. */
  crlf: boolean;
  /** Reference link definitions (`[x]: url`), appended when validating a block. */
  defs: string[];
}

type Token = { type: string; raw: string; [k: string]: unknown };
type Internals = {
  activeParseLexer: unknown;
  createLexer(): { lex(src: string): Token[] };
  parseToken(token: Token, implicit: boolean): JSONContent | JSONContent[] | null;
  createImplicitEmptyParagraphsFromSpace(token: Token, prev: number, next: number): JSONContent[];
};

const TRAILING_BLANK_LINES = /\n[^\S\n]*(?:\n[^\S\n]*)+$/;

/** Same as @tiptap/markdown's extractAbsorbedBlankLines (not exported). */
function absorbBlankLines(tokens: Token[]): Token[] {
  return tokens.flatMap((token, index) => {
    if (token.type === "space" || tokens[index + 1]?.type === "space") return [token];
    const m = (token.raw || "").match(TRAILING_BLANK_LINES);
    if (!m) return [token];
    return [{ ...token, raw: token.raw.slice(0, -m[0].length) }, { type: "space", raw: m[0] }];
  });
}

/** Maps offsets in the LF-normalized text back to the original text. */
function offsetMap(src: string, norm: string): (i: number) => number {
  if (src.length === norm.length) return (i) => i;
  const map = new Int32Array(norm.length + 1);
  let j = 0;
  for (let i = 0; i < norm.length; i++) {
    map[i] = j;
    j += src.charCodeAt(j) === 13 && src.charCodeAt(j + 1) === 10 ? 2 : 1;
  }
  map[norm.length] = j;
  return (i) => map[i];
}

/** Textareas normalize newlines to LF. Preserve the surrounding source bytes
 * on each input, including mixed line endings outside the edited span. */
export function applySourceInput(previous: string, value: string): string {
  if (!previous.includes("\r")) return value;
  const normalized = previous.replace(/\r\n?/g, "\n");
  if (value === normalized) return previous;
  const originalOffset = offsetMap(previous, normalized);
  const newline = previous.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  return diffSegments(normalized, value).map(segment =>
    segment.eq
      ? previous.slice(originalOffset(segment.a0), originalOffset(segment.a1))
      : value.slice(segment.b0, segment.b1).replace(/\n/g, newline)
  ).join("");
}

/**
 * Parses Markdown exactly like MarkdownManager.parse and records where each
 * top-level node came from. `map` is null when the tokens do not cover the
 * source (never seen; the editor then falls back to plain serialization).
 */
export function parseWithSource(manager: MarkdownManager, src: string): { doc: JSONContent; map: SourceMap | null } {
  const m = manager as unknown as Internals;
  const norm = src.replace(/\r\n?/g, "\n");
  const previous = m.activeParseLexer;
  const lexer = m.createLexer();
  m.activeParseLexer = lexer;
  try {
    const tokens = absorbBlankLines(lexer.lex(norm));
    const nonSpace: number[] = [];
    tokens.forEach((t, i) => t.type !== "space" && nonSpace.push(i));
    const content: JSONContent[] = [];
    const spans: { start: number; end: number; json: JSONContent[]; blank: boolean }[] = [];
    const defs: string[] = [];
    let offset = 0;
    let covered = true;
    let prevNonSpace = -1;
    let ptr = 0;
    tokens.forEach((token, index) => {
      const raw = token.raw ?? "";
      if (norm.startsWith(raw, offset)) {
        /* contiguous */
      } else covered = false;
      while (ptr < nonSpace.length && nonSpace[ptr] < index) prevNonSpace = nonSpace[ptr++];
      if (token.type === "space") {
        const nodes = m.createImplicitEmptyParagraphsFromSpace(token, prevNonSpace, nonSpace[ptr] ?? -1);
        // Place each blank paragraph after a pair of newlines inside the run.
        const nl: number[] = [];
        for (let i = 0; i < raw.length; i++) if (raw[i] === "\n") nl.push(i);
        nodes.forEach((n, j) => {
          const at = offset + (nl[2 * j + 1] !== undefined ? nl[2 * j + 1] + 1 : raw.length);
          spans.push({ start: at, end: at, json: [n], blank: true });
        });
        content.push(...nodes);
      } else {
        const parsed = m.parseToken(token, true);
        const nodes = parsed === null ? [] : Array.isArray(parsed) ? parsed : [parsed];
        if (token.type === "def") defs.push(raw.replace(/\s+$/, ""));
        if (nodes.length) {
          // Trailing newlines and blank lines belong to the gap; trailing
          // spaces on the last line stay (marked keeps them in the text).
          const text = raw.replace(/(?:\n[ \t]*)*$/, "");
          spans.push({ start: offset, end: offset + text.length, json: nodes, blank: false });
          content.push(...nodes);
        }
      }
      offset += raw.length;
    });
    const doc: JSONContent = { type: "doc", content };
    if (!covered || offset !== norm.length) return { doc, map: null };
    const toOrig = offsetMap(src, norm);
    const units: Unit[] = spans.map((s) => ({
      start: toOrig(s.start),
      end: toOrig(s.end),
      text: norm.slice(s.start, s.end),
      json: s.json,
      nodes: [],
      blank: s.blank,
    }));
    const gaps: string[] = [];
    let last = 0;
    for (const u of units) {
      gaps.push(src.slice(last, u.start));
      last = u.end;
    }
    gaps.push(src.slice(last));
    const crlfCount = (src.match(/\r\n/g) ?? []).length;
    const lfCount = (src.match(/\n/g) ?? []).length;
    return { doc, map: { body: src, units, gaps, crlf: crlfCount > 0 && crlfCount * 2 >= lfCount, defs } };
  } finally {
    m.activeParseLexer = previous;
  }
}

/** Source maps of parse results, keyed by the returned document JSON. */
const parsedMaps = new WeakMap<object, SourceMap>();

// Route every MarkdownManager.parse through parseWithSource (same output), so
// content set with `contentType: "markdown"` comes with its source map.
const managerProto = MarkdownManager.prototype as unknown as { parse: (md: string) => JSONContent };
managerProto.parse = function (this: MarkdownManager, markdown: string) {
  const { doc, map } = parseWithSource(this, markdown);
  if (map) parsedMaps.set(doc, map);
  return doc;
};

export function sourceMapOf(doc: JSONContent): SourceMap | null {
  return parsedMaps.get(doc) ?? null;
}

// ---------------------------------------------------------------------------
// Diff (Myers, O((N+M)·D), with a cap on D)

interface Seg {
  eq: boolean;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

export function diffSegments(a: string, b: string, maxD = 1200): Seg[] {
  let p = 0;
  const minLen = Math.min(a.length, b.length);
  while (p < minLen && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < minLen - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  const segs: Seg[] = [];
  const push = (eq: boolean, a0: number, a1: number, b0: number, b1: number) => {
    if (a0 === a1 && b0 === b1) return;
    const last = segs[segs.length - 1];
    if (last && last.eq === eq) {
      last.a1 = a1;
      last.b1 = b1;
    } else segs.push({ eq, a0, a1, b0, b1 });
  };
  push(true, 0, p, 0, p);
  const A = a.slice(p, a.length - s);
  const B = b.slice(p, b.length - s);
  const middle = myers(A, B, maxD);
  if (!middle) push(false, p, a.length - s, p, b.length - s);
  else for (const m of middle) push(m.eq, m.a0 + p, m.a1 + p, m.b0 + p, m.b1 + p);
  push(true, a.length - s, a.length, b.length - s, b.length);
  return segs;
}

function myers(a: string, b: string, maxD: number): Seg[] | null {
  const n = a.length;
  const m = b.length;
  if (!n && !m) return [];
  if (!n || !m) return [{ eq: false, a0: 0, a1: n, b0: 0, b1: m }];
  const max = Math.min(n + m, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a.charCodeAt(x) === b.charCodeAt(y)) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break outer;
      }
    }
  }
  if (found < 0) return null;
  // Backtrack into single-step operations, then merge.
  const ops: Seg[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const V = trace[d];
    const at = (k: number) => V[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ eq: true, a0: x - 1, a1: x, b0: y - 1, b1: y });
      x--;
      y--;
    }
    if (x === prevX) ops.push({ eq: false, a0: x, a1: x, b0: prevY, b1: y });
    else ops.push({ eq: false, a0: prevX, a1: x, b0: y, b1: y });
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push({ eq: true, a0: x - 1, a1: x, b0: y - 1, b1: y });
    x--;
    y--;
  }
  ops.reverse();
  const out: Seg[] = [];
  for (const o of ops) {
    const last = out[out.length - 1];
    if (last && last.eq === o.eq && last.a1 === o.a0 && last.b1 === o.b0) {
      last.a1 = o.a1;
      last.b1 = o.b1;
    } else out.push({ ...o });
  }
  return out;
}

/**
 * Applies the edit `before → after` (two serializer outputs) to `source`, the
 * text the user's file had for `before`. Returns candidate texts, most
 * conservative first.
 */
export function mapEdit(source: string, before: string, after: string): string[] {
  let p = 0;
  const minLen = Math.min(before.length, after.length);
  while (p < minLen && before.charCodeAt(p) === after.charCodeAt(p)) p++;
  let s = 0;
  while (s < minLen - p && before.charCodeAt(before.length - 1 - s) === after.charCodeAt(after.length - 1 - s)) s++;
  const segs = diffSegments(before, source);
  const out: string[] = [];
  const build = (a0: number, a1: number, b0: number, b1: number) => {
    if (b0 > b1) return;
    const text = source.slice(0, b0) + after.slice(a0, after.length - (before.length - a1)) + source.slice(b1);
    if (!out.includes(text)) out.push(text);
  };
  // Positions in `before` → positions in `source`, for the region [p, a1).
  const a1 = before.length - s;
  const sk = mapPos(segs, p, "start", "keep");
  const ek = mapPos(segs, a1, "end", "keep");
  const st = mapPos(segs, p, "start", "take");
  const et = mapPos(segs, a1, "end", "take");
  // Keep source-only text (escapes, markers) next to the edit, then take it.
  if (sk.b <= ek.b) build(sk.a, ek.a, sk.b, ek.b);
  else {
    build(sk.a, ek.a, ek.b, ek.b);
    build(sk.a, ek.a, sk.b, sk.b);
  }
  build(sk.a, et.a, sk.b, et.b);
  build(st.a, ek.a, st.b, ek.b);
  build(st.a, et.a, st.b, et.b);
  return out;
}

/**
 * Coarser fallback: when `source` and `before` have the same lines count and
 * so does `after`, replace only the lines the edit changed.
 */
export function lineEdit(source: string, before: string, after: string): string[] {
  const s = source.split("\n");
  const b = before.split("\n");
  const a = after.split("\n");
  if (s.length !== b.length || a.length !== b.length) return [];
  return [s.map((line, i) => (a[i] === b[i] ? line : a[i])).join("\n")];
}

/**
 * Maps a position in `a` to `b`. Strictly inside a changed segment, the
 * region grows to cover the whole segment. At a boundary next to text that
 * only `b` has, "keep" leaves that text outside the region, "take" inside.
 */
function mapPos(segs: Seg[], pos: number, role: "start" | "end", prefer: "keep" | "take"): { a: number; b: number } {
  let lo = Infinity;
  let hi = -Infinity;
  for (const g of segs) {
    if (pos < g.a0 || pos > g.a1) continue;
    if (!g.eq && g.a0 < pos && pos < g.a1) return role === "start" ? { a: g.a0, b: g.b0 } : { a: g.a1, b: g.b1 };
    if (g.eq) {
      const b = g.b0 + (pos - g.a0);
      lo = Math.min(lo, b);
      hi = Math.max(hi, b);
    } else if (g.a0 === g.a1) {
      lo = Math.min(lo, g.b0);
      hi = Math.max(hi, g.b1);
    } else {
      const b = pos === g.a0 ? g.b0 : g.b1;
      lo = Math.min(lo, b);
      hi = Math.max(hi, b);
    }
  }
  if (lo === Infinity) return { a: pos, b: pos };
  const late = (role === "start") === (prefer === "keep");
  return { a: pos, b: late ? hi : lo };
}

// ---------------------------------------------------------------------------
// Serialization

interface Item {
  /** Original unit index, or -1 for a new block. */
  u: number;
  nodes: PMNode[];
  /** Kept verbatim. */
  keep: boolean;
  /** New or re-typed block: the gaps next to it must be blank lines. */
  loose: boolean;
}

export interface FidelityState {
  map: SourceMap | null;
  /** Editor node → unit index. */
  index: WeakMap<PMNode, number>;
  /** Serialized text of nodes that are not kept verbatim (cache). */
  cache: WeakMap<PMNode, string>;
  /** Patched text of edited units, keyed by the first edited node. */
  patched: WeakMap<PMNode, { u: number; text: string }>;
  /** Counters for tests and the vault script. */
  stats: { patched: number; direct: number; fallback: number; lossy: number };
  /** Source map of the initial content, bound on first use. */
  pending: SourceMap | "none" | null;
}

export function emptyState(): FidelityState {
  return { map: null, index: new WeakMap(), cache: new WeakMap(), patched: new WeakMap(), stats: { patched: 0, direct: 0, fallback: 0, lossy: 0 }, pending: null };
}

/** Binds the current document's top-level nodes to a source map. */
export function bind(state: FidelityState, map: SourceMap | null, doc: PMNode, schema: Schema): void {
  state.map = map;
  state.pending = null;
  state.index = new WeakMap();
  state.cache = new WeakMap();
  state.patched = new WeakMap();
  if (!map) return;
  const total = map.units.reduce((n, u) => n + u.json.length, 0);
  let i = 0;
  const aligned = total === doc.childCount;
  for (let ui = 0; ui < map.units.length; ui++) {
    const unit = map.units[ui];
    unit.nodes = unit.json.map((j) => {
      const child = aligned ? doc.child(i) : null;
      i++;
      // The doc was built from this JSON; still verify the type.
      if (child && child.type.name === j.type) return child;
      return schema.nodeFromJSON(j);
    });
    unit.rendered = undefined;
    for (const n of unit.nodes) state.index.set(n, ui);
  }
}

const hasBlank = (g: string) => /\n[ \t]*\r?\n/.test(g);
const isSpace = (g: string) => /^\s*$/.test(g);

export interface Serializer {
  manager: MarkdownManager;
  schema: Schema;
  /** Optional per-type patchers (tables). */
  patchers?: Record<string, (source: string, before: PMNode, after: PMNode, render: (nodes: PMNode[]) => string) => string | null>;
}

function render(ser: Serializer, nodes: PMNode[]): string {
  return ser.manager.serialize({ type: "doc", content: nodes.map((n) => n.toJSON()) });
}

/** True when `text` parses back to exactly `nodes`. */
export function parsesTo(ser: Serializer, text: string, nodes: PMNode[], defs: string[] = []): boolean {
  const used = defs.filter((d) => {
    const label = /^\s*\[([^\]]+)\]:/.exec(d)?.[1];
    return label ? text.toLowerCase().includes(`[${label.toLowerCase()}]`) : false;
  });
  const src = used.length ? `${text}\n\n${used.join("\n")}` : text;
  let json: JSONContent;
  try {
    json = ser.manager.parse(src);
  } catch {
    return false;
  }
  const content = (json.content ?? []).slice(0, (json.content?.length ?? 0) - used.length);
  if (content.length !== nodes.length) return false;
  try {
    return content.every((c, i) => ser.schema.nodeFromJSON(c).eq(nodes[i]));
  } catch {
    return false;
  }
}

/** Text for an edited unit: the edit applied to the original source when that re-parses correctly. */
function patchUnit(ser: Serializer, state: FidelityState, unit: Unit, nodes: PMNode[]): string {
  unit.rendered ??= render(ser, unit.nodes);
  const before = unit.rendered;
  const after = render(ser, nodes);
  if (after === before) return unit.text;
  const defs = state.map?.defs ?? [];
  const special = nodes.length === 1 && unit.nodes.length === 1 ? ser.patchers?.[nodes[0].type.name] : undefined;
  if (special && unit.nodes[0].type === nodes[0].type) {
    const t = special(unit.text, unit.nodes[0], nodes[0], (ns) => render(ser, ns));
    if (t !== null && parsesTo(ser, t, nodes, defs)) {
      state.stats.patched++;
      return t;
    }
  }
  if (unit.text === before) {
    state.stats.direct++;
    return after;
  }
  for (const candidate of [...mapEdit(unit.text, before, after), ...lineEdit(unit.text, before, after)])
    if (parsesTo(ser, candidate, nodes, defs)) {
      state.stats.patched++;
      return candidate;
    }
  state.stats.fallback++;
  if (!parsesTo(ser, after, nodes, defs)) state.stats.lossy++;
  return after;
}

const sameTypes = (a: PMNode[], b: PMNode[]) => a.length === b.length && a.every((n, i) => n.type === b[i].type && (n.type.name !== "heading" || n.attrs.level === b[i].attrs.level));

/** The body Markdown for `doc`: untouched blocks verbatim, edited blocks patched. */
export function serialize(ser: Serializer, state: FidelityState, doc: PMNode): string {
  const map = state.map;
  if (!map) {
    const md = render(ser, childrenOf(doc));
    return md ? `${md}\n` : "";
  }
  const units = map.units;
  const children = childrenOf(doc);
  const used = new Uint8Array(units.length);
  const items: Item[] = [];

  // 1. Runs of nodes that belong to the same original unit.
  for (let i = 0; i < children.length; ) {
    const c = children[i];
    const u = state.index.get(c);
    if (u === undefined || used[u]) {
      items.push({ u: -1, nodes: [c], keep: false, loose: true });
      i++;
      continue;
    }
    const run = [c];
    let j = i + 1;
    while (j < children.length && state.index.get(children[j]) === u && run.length < units[u].nodes.length) run.push(children[j++]);
    const unit = units[u];
    used[u] = 1;
    const keep = run.length === unit.nodes.length && run.every((n, k) => n === unit.nodes[k]);
    items.push({ u, nodes: run, keep, loose: false });
    i = j;
  }

  // 2. New nodes between two anchors take over the units that disappeared
  //    there (an edited block is a new node object), when the types match.
  for (let i = 0; i < items.length; ) {
    if (items[i].u >= 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < items.length && items[j].u < 0) j++;
    const left = i > 0 ? items[i - 1].u : -1;
    const right = j < items.length ? items[j].u : units.length;
    if (left < right) {
      const absent: number[] = [];
      for (let k = left + 1; k < right; k++) if (!used[k]) absent.push(k);
      let a = 0;
      let f = i;
      // Pair from the left, then from the right.
      while (f < j && a < absent.length) {
        const unit = units[absent[a]];
        const span = unit.nodes.length;
        const group = items.slice(f, f + span).map((it) => it.nodes[0]);
        if (unit.blank || group.length !== span || !sameTypes(group, unit.nodes)) break;
        items.splice(f, span, { u: absent[a], nodes: group, keep: false, loose: false });
        used[absent[a]] = 1;
        j -= span - 1;
        f++;
        a++;
      }
      let b = absent.length - 1;
      let r = j - 1;
      while (r >= f && b >= a) {
        const unit = units[absent[b]];
        if (unit.blank || unit.nodes.length !== 1 || !sameTypes([items[r].nodes[0]], unit.nodes)) break;
        items[r] = { u: absent[b], nodes: items[r].nodes, keep: false, loose: false };
        used[absent[b]] = 1;
        r--;
        b--;
      }
      // A typed-into blank line keeps its position but needs blank lines around it.
      while (f <= r && a <= b && units[absent[a]].blank && items[f].nodes[0].type.name === "paragraph") {
        items[f] = { u: absent[a], nodes: items[f].nodes, keep: false, loose: true };
        used[absent[a]] = 1;
        f++;
        a++;
      }
    }
    i = j;
  }

  // 3. Text of every item, and the gaps between them.
  const nl = map.crlf ? (s: string) => s.replace(/\r?\n/g, "\r\n") : (s: string) => s;
  const gapUsed = new Uint8Array(map.gaps.length);
  const takeGap = (g: number): string | null => {
    if (g < 0 || g >= map.gaps.length) return null;
    const text = map.gaps[g];
    if (!isSpace(text)) {
      if (gapUsed[g]) return null;
      gapUsed[g] = 1;
    }
    return text;
  };
  const between = (x: Item, y: Item): string => {
    if (x.u >= 0 && y.u === x.u + 1 && !x.loose && !y.loose) {
      const g = takeGap(y.u);
      if (g !== null) return g;
    }
    // Into an original block: the gap that preceded it, if it is a blank line.
    // Into a new block: a plain blank line.
    if (y.u >= 0) {
      for (const g of [y.u, x.u >= 0 ? x.u + 1 : -1]) {
        if (g < 0 || !hasBlank(map.gaps[g] ?? "")) continue;
        const t = takeGap(g);
        if (t !== null) return t;
      }
    }
    return nl("\n\n");
  };
  const textOf = (it: Item): string => {
    if (it.keep) return map.body.slice(units[it.u].start, units[it.u].end);
    if (it.u >= 0 && !units[it.u].blank) {
      const first = it.nodes[0];
      const unit = units[it.u];
      const hit = state.patched.get(first);
      const text = hit && hit.u === it.u && it.nodes.length === 1 ? hit.text : patchUnit(ser, state, unit, it.nodes);
      if (it.nodes.length === 1) state.patched.set(first, { u: it.u, text });
      return withEndings(map.body.slice(unit.start, unit.end), text, nl);
    }
    return nl(
      it.nodes
        .map((n) => {
          let t = state.cache.get(n);
          if (t === undefined) {
            t = n.type.name === "paragraph" && n.childCount === 0 ? "" : render(ser, [n]);
            state.cache.set(n, t);
          }
          return t;
        })
        .join("\n\n"),
    );
  };

  const out: string[] = [];
  out.push(takeGap(0) ?? "");
  items.forEach((it, k) => {
    if (k > 0) out.push(between(items[k - 1], it));
    out.push(textOf(it));
  });
  let tail = map.gaps[units.length] ?? "";
  if (!map.body && out.some(Boolean) && !tail) tail = nl("\n");
  out.push(tail);
  return out.join("");
}

/** Gives an edited block the line endings its original lines had. */
function withEndings(original: string, text: string, nl: (s: string) => string): string {
  const ends = original.match(/\r?\n/g);
  if (!ends) return nl(text);
  if (!original.includes("\r")) return text;
  const lines = text.split("\n");
  if (lines.length - 1 === ends.length) return lines.map((l, i) => (i < ends.length ? l + ends[i] : l)).join("");
  return ends.filter((e) => e === "\r\n").length * 2 >= ends.length ? text.replace(/\n/g, "\r\n") : text;
}

function childrenOf(doc: PMNode): PMNode[] {
  const out: PMNode[] = [];
  doc.forEach((c) => out.push(c));
  return out;
}

// ---------------------------------------------------------------------------
// Editor extension

declare module "@tiptap/core" {
  interface Storage {
    fidelity: FidelityState;
  }
}

/**
 * Keeps the source map of the loaded Markdown and makes `editor.getMarkdown()`
 * source-preserving. Must come after the Markdown extension.
 */
export const Fidelity = Extension.create<{ patchers?: Serializer["patchers"] }, FidelityState>({
  name: "fidelity",

  addOptions() {
    return { patchers: { table: patchTable } };
  },

  addStorage() {
    return emptyState();
  },

  addCommands() {
    return {
      // Same as the Markdown extension's setContent, plus the source map.
      setContent:
        (content, options) =>
        (props) => {
          const md = this.editor.markdown;
          const isMarkdown = (options as { contentType?: string } | undefined)?.contentType === "markdown" && typeof content === "string";
          if (!isMarkdown || !md) return coreCommands.setContent(content, options)(props);
          const { doc, map } = parseWithSource(md, content as string);
          const ok = coreCommands.setContent(doc, options)(props);
          if (ok && props.dispatch) bind(this.storage, map, props.tr.doc, this.editor.schema);
          return ok;
        },
    };
  },

  onBeforeCreate() {
    // Runs after the Markdown extension turned the initial Markdown into JSON.
    const editor = this.editor;
    const content = editor.options.content;
    let map = content && typeof content === "object" ? sourceMapOf(content as JSONContent) : null;
    // An empty note parses to no content and stays a string.
    if (!map && typeof content === "string" && editor.options.contentType === "markdown" && editor.markdown) map = parseWithSource(editor.markdown, content).map;
    this.storage.pending = map ?? "none";
    const fallback = editor.getMarkdown;
    editor.getMarkdown = () => (editor.markdown ? serializeEditor(editor) : fallback());
  },

  onTransaction({ transaction }) {
    // The first transaction sees the initial document as `before`.
    if (this.storage.pending) bindPending(this.editor, transaction.before);
  },
});

function bindPending(editor: Editor, doc: PMNode) {
  const state = editor.storage.fidelity;
  const pending = state.pending;
  state.pending = null;
  bind(state, pending && pending !== "none" ? pending : null, doc, editor.schema);
}

export function serializeEditor(editor: Editor): string {
  const state = editor.storage.fidelity;
  if (state.pending) bindPending(editor, editor.state.doc);
  const ser: Serializer = {
    manager: editor.markdown!,
    schema: editor.schema,
    patchers: editor.extensionManager.extensions.find((e) => e.name === "fidelity")?.options.patchers,
  };
  return serialize(ser, state, editor.state.doc);
}
