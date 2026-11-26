// --- history --- Re-anchoring of inline comments (TextQuoteSelector-like):
// the same algorithm as core/comments.rs, on the editor's plain text.
// Shared cases: src-tauri/tests/anchor-cases.json.

export interface Anchor {
  quote: string;
  prefix: string;
  suffix: string;
  hint?: number | null;
  block_id?: string | null;
}

export interface Match {
  start: number;
  end: number;
  exact: boolean;
}

const CONTEXT = 32;

function normalize(text: string): { n: string; map: number[] } {
  let n = "";
  const map: number[] = [];
  let space = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (/\s/.test(c)) {
      if (!space) {
        n += " ";
        map.push(i);
      }
      space = true;
    } else {
      n += c;
      map.push(i);
      space = false;
    }
  }
  return { n, map };
}

const norm = (s: string) => normalize(s).n;

function findAll(hay: string, needle: string, from: number, to: number, cap: number): number[] {
  const out: number[] = [];
  if (!needle || needle.length > hay.length) return out;
  let i = hay.indexOf(needle, from);
  while (i >= 0 && i <= to && out.length < cap) {
    out.push(i);
    i = hay.indexOf(needle, i + 1);
  }
  return out;
}

function commonSuffix(a: string, b: string): number {
  let k = 0;
  while (k < a.length && k < b.length && a[a.length - 1 - k] === b[b.length - 1 - k]) k++;
  return k;
}

function commonPrefix(a: string, b: string): number {
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return k;
}

/** 1 − Levenshtein distance / longer length. */
export function similarity(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Array<number>(b.length + 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    cur[0] = i + 1;
    for (let j = 0; j < b.length; j++) cur[j + 1] = Math.min(prev[j] + (a[i] === b[j] ? 0 : 1), prev[j + 1] + 1, cur[j] + 1);
    [prev, cur] = [cur, prev];
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

/** Find `anchor` in `text` (exact, then fuzzy). null = orphaned. */
export function locate(text: string, anchor: Anchor): Match | null {
  const { n, map } = normalize(text);
  const q = norm(anchor.quote).trim();
  if (!q || !n) return null;
  const p = norm(anchor.prefix ?? "");
  const s = norm(anchor.suffix ?? "");
  const hint = anchor.hint ?? 0;
  const back = (ns: number, ne: number, exact: boolean): Match => ({ start: map[ns], end: map[ne - 1] + 1, exact });
  const ctx = (start: number, end: number) => commonSuffix(n.slice(0, start), p) + commonPrefix(n.slice(end), s);
  const hits = findAll(n, q, 0, n.length, 1000);
  if (hits.length) {
    let best = hits[0];
    let bestScore = -1;
    let bestDist = Infinity;
    for (const h of hits) {
      const sc = ctx(h, h + q.length);
      const dist = Math.abs(map[h] - hint);
      if (sc > bestScore || (sc === bestScore && dist < bestDist)) {
        best = h;
        bestScore = sc;
        bestDist = dist;
      }
    }
    return back(best, best + q.length, true);
  }
  const reach = q.length * 2 + 64;
  let best: [number, number, number] | null = null;
  const consider = (a0: number, b0: number, min: number, bonus: number) => {
    let a = a0;
    let b = b0;
    while (a < b && n[a] === " ") a++;
    while (b > a && n[b - 1] === " ") b--;
    if (b <= a) return;
    const sim = similarity(n.slice(a, b), q);
    if (sim >= min && (!best || sim + bonus > best[0])) best = [sim + bonus, a, b];
  };
  const pt = p.slice(Math.max(0, p.length - 24)).trim();
  const sh = s.slice(0, 24).trim();
  if (pt.length >= 3 && sh.length >= 3) {
    for (const ps of findAll(n, pt, 0, n.length, 50)) {
      const a = ps + pt.length;
      const ss = findAll(n, sh, a, a + reach, 1)[0];
      if (ss !== undefined) consider(a, ss, 0.4, 0.1);
    }
  }
  if (q.length >= 8) {
    for (const k0 of [16, 10, 6]) {
      const k = Math.min(k0, Math.floor(q.length / 2));
      if (k < 4) continue;
      const head = q.slice(0, k);
      const tail = q.slice(q.length - k);
      for (const h of findAll(n, head, 0, n.length, 50)) {
        const t = findAll(n, tail, h + k, h + reach, 1)[0];
        if (t !== undefined) consider(h, t + k, 0.6, 0);
      }
      if (best) break;
    }
  }
  const found = best as [number, number, number] | null;
  return found ? back(found[1], found[2], false) : null;
}

/** An anchor for `text.slice(start, end)`. */
export function makeAnchor(text: string, start: number, end: number): Anchor {
  return {
    quote: text.slice(start, end).slice(0, 2000),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
    hint: start,
  };
}
