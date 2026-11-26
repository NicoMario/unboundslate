// --- history --- Diffs for the version history: a line diff (Myers, after
// trimming the common start and end) with word-level marks inside changed
// regions, grouped into hunks with context. Pure functions, no DOM.

export type Op = { kind: "equal" | "del" | "ins"; a0: number; a1: number; b0: number; b1: number };

/**
 * Myers' O(ND) diff of two integer sequences. Returns ops over index
 * ranges; when more than `maxD` edits would be needed the middle is
 * reported as one delete + insert (fast and still correct).
 */
export function diffSeq(a: ArrayLike<number>, b: ArrayLike<number>, maxD = 2000): Op[] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const ops: Op[] = [];
  if (s > 0) ops.push({ kind: "equal", a0: 0, a1: s, b0: 0, b1: s });
  ops.push(...middle(a, b, s, ea, s, eb, maxD));
  if (ea < a.length) ops.push({ kind: "equal", a0: ea, a1: a.length, b0: eb, b1: b.length });
  return merge(ops);
}

function middle(a: ArrayLike<number>, b: ArrayLike<number>, as: number, ae: number, bs: number, be: number, maxD: number): Op[] {
  const n = ae - as;
  const m = be - bs;
  if (n === 0 && m === 0) return [];
  if (n === 0) return [{ kind: "ins", a0: as, a1: as, b0: bs, b1: be }];
  if (m === 0) return [{ kind: "del", a0: as, a1: ae, b0: bs, b1: bs }];
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  const limit = Math.min(max, maxD);
  for (let d = 0; d <= limit; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[as + x] === b[bs + y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return [{ kind: "del", a0: as, a1: ae, b0: bs, b1: bs }, { kind: "ins", a0: ae, a1: ae, b0: bs, b1: be }];
  // Backtrack.
  const out: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const t = trace[d];
    const at = (k: number) => t[k + d + 1];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      out.push({ kind: "equal", a0: as + x - 1, a1: as + x, b0: bs + y - 1, b1: bs + y });
      x--;
      y--;
    }
    if (x === prevX) out.push({ kind: "ins", a0: as + x, a1: as + x, b0: bs + y - 1, b1: bs + y });
    else out.push({ kind: "del", a0: as + x - 1, a1: as + x, b0: bs + y, b1: bs + y });
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    out.push({ kind: "equal", a0: as + x - 1, a1: as + x, b0: bs + y - 1, b1: bs + y });
    x--;
    y--;
  }
  return out.reverse();
}

function merge(ops: Op[]): Op[] {
  const out: Op[] = [];
  for (const o of ops) {
    const last = out[out.length - 1];
    if (last && last.kind === o.kind && last.a1 === o.a0 && last.b1 === o.b0) {
      last.a1 = o.a1;
      last.b1 = o.b1;
    } else out.push({ ...o });
  }
  return out;
}

/** Map strings to integers (equal strings, equal ids). */
function intern(items: string[], table: Map<string, number>): Int32Array {
  const out = new Int32Array(items.length);
  for (let i = 0; i < items.length; i++) {
    let id = table.get(items[i]);
    if (id === undefined) {
      id = table.size;
      table.set(items[i], id);
    }
    out[i] = id;
  }
  return out;
}

export interface Part {
  text: string;
  /** Changed words (deleted on a del line, inserted on an ins line). */
  mark: boolean;
}

export interface DiffLine {
  type: "ctx" | "del" | "ins";
  /** 1-based line numbers in the old (a) and new (b) text. */
  a?: number;
  b?: number;
  parts: Part[];
}

export interface Hunk {
  /** Unchanged lines hidden before this hunk. */
  skipped: number;
  /** The hidden unchanged lines (for "show"). */
  hidden: DiffLine[];
  lines: DiffLine[];
}

export interface NoteDiff {
  hunks: Hunk[];
  /** Unchanged lines after the last hunk. */
  tail: number;
  tailLines: DiffLine[];
  added: number;
  removed: number;
  identical: boolean;
}

const TOKEN = /\n|[\p{L}\p{N}_]+|[^\S\n]+|./gu;

/** Word-level marks for a block of deleted and inserted lines. */
function wordMarks(del: string[], ins: string[]): { del: Part[][]; ins: Part[][] } {
  const ta = del.join("\n").match(TOKEN) ?? [];
  const tb = ins.join("\n").match(TOKEN) ?? [];
  const plain = () => ({ del: del.map((t) => [{ text: t, mark: false }]), ins: ins.map((t) => [{ text: t, mark: false }]) });
  if (ta.length + tb.length > 20000) return plain();
  const table = new Map<string, number>();
  const ops = diffSeq(intern(ta, table), intern(tb, table), 1500);
  const markA = new Uint8Array(ta.length);
  const markB = new Uint8Array(tb.length);
  for (const o of ops) {
    if (o.kind === "del") markA.fill(1, o.a0, o.a1);
    if (o.kind === "ins") markB.fill(1, o.b0, o.b1);
  }
  // A rewrite rather than an edit: word marks would cover everything; show the lines plainly.
  const words = (t: string[], m: Uint8Array) => t.reduce((n, x, i) => n + (x.trim() && m[i] ? 1 : 0), 0) / Math.max(1, t.filter((x) => x.trim()).length);
  if (words(ta, markA) > 0.6 && words(tb, markB) > 0.6) return plain();
  const split = (tokens: string[], marks: Uint8Array): Part[][] => {
    const lines: Part[][] = [[]];
    tokens.forEach((t, i) => {
      if (t === "\n") {
        lines.push([]);
        return;
      }
      const line = lines[lines.length - 1];
      const mark = marks[i] === 1 && t.trim() !== "";
      const last = line[line.length - 1];
      if (last && last.mark === mark) last.text += t;
      else line.push({ text: t, mark });
    });
    return lines;
  };
  return { del: split(ta, markA), ins: split(tb, markB) };
}

/** Line diff of two texts with word marks, in hunks with `context` lines. */
export function diffText(oldText: string, newText: string, context = 3): NoteDiff {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  const table = new Map<string, number>();
  const ops = diffSeq(intern(a, table), intern(b, table));
  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (o.kind === "equal") {
      for (let k = 0; k < o.a1 - o.a0; k++) lines.push({ type: "ctx", a: o.a0 + k + 1, b: o.b0 + k + 1, parts: [{ text: a[o.a0 + k], mark: false }] });
      continue;
    }
    // A change region: consecutive del/ins ops.
    let j = i;
    const dels: [number, number][] = [];
    const inss: [number, number][] = [];
    while (j < ops.length && ops[j].kind !== "equal") {
      if (ops[j].kind === "del") dels.push([ops[j].a0, ops[j].a1]);
      else inss.push([ops[j].b0, ops[j].b1]);
      j++;
    }
    const dl = dels.flatMap(([s, e]) => a.slice(s, e).map((t, k) => ({ t, n: s + k + 1 })));
    const il = inss.flatMap(([s, e]) => b.slice(s, e).map((t, k) => ({ t, n: s + k + 1 })));
    const marks = dl.length && il.length ? wordMarks(dl.map((x) => x.t), il.map((x) => x.t)) : null;
    dl.forEach((x, k) => lines.push({ type: "del", a: x.n, parts: marks ? marks.del[k] ?? [] : [{ text: x.t, mark: false }] }));
    il.forEach((x, k) => lines.push({ type: "ins", b: x.n, parts: marks ? marks.ins[k] ?? [] : [{ text: x.t, mark: false }] }));
    removed += dl.length;
    added += il.length;
    i = j - 1;
  }
  // Group into hunks.
  const show = new Uint8Array(lines.length);
  lines.forEach((l, i) => {
    if (l.type !== "ctx") show.fill(1, Math.max(0, i - context), Math.min(lines.length, i + context + 1));
  });
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let hidden = 0;
  for (let i = 0; i < lines.length; i++) {
    if (show[i]) {
      if (!cur) {
        cur = { skipped: hidden, hidden: lines.slice(i - hidden, i), lines: [] };
        hunks.push(cur);
      }
      cur.lines.push(lines[i]);
      hidden = 0;
    } else {
      cur = null;
      hidden++;
    }
  }
  return { hunks, tail: hidden, tailLines: lines.slice(lines.length - hidden), added, removed, identical: added === 0 && removed === 0 };
}
