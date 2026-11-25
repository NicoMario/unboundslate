// Fuzzy matching for the quick switcher (⌘O / ⌘P): titles first, then the
// folder path, word starts and initials count most ("kc" → "Projekt-Übersicht"),
// umlauts match their base letters ("ubersicht" → "Übersicht").

export interface Candidate {
  id: string;
  title: string;
  path: string;
}

export interface Match<T extends Candidate> {
  item: T;
  score: number;
}

/** Lowercase, NFC, without diacritics; keeps the length of the NFC string. */
export function fold(s: string): string {
  return [...s.normalize("NFC").toLowerCase()].map((c) => c.normalize("NFD").replace(/\p{M}/gu, "") || c).join("");
}

const isBoundary = (t: string, i: number) => i === 0 || /[\s\-_/.·–—()[\]]/.test(t[i - 1]) || (/\d/.test(t[i]) !== /\d/.test(t[i - 1]));

/**
 * Score of `q` as a subsequence of `t` (both folded); null when it does not
 * match. Word starts, runs of consecutive letters and an early start win.
 */
export function subsequenceScore(q: string, t: string): number | null {
  if (!q) return 0;
  // A plain substring is the best case.
  const at = t.indexOf(q);
  if (at >= 0) return 100 + (isBoundary(t, at) ? 60 : 0) + (at === 0 ? 40 : 0) - Math.min(at, 30) + q.length * 4;
  let score = 0;
  let pos = 0;
  let prev = -2;
  for (const c of q) {
    if (c === " ") continue;
    // Prefer the next occurrence at a word start, else the next one at all.
    let i = -1;
    for (let j = pos; j < t.length; j++) {
      if (t[j] === c && isBoundary(t, j)) {
        i = j;
        break;
      }
    }
    const any = t.indexOf(c, pos);
    if (any < 0) return null;
    if (i < 0 || (any === prev + 1 && any < i)) i = any;
    score += isBoundary(t, i) ? 12 : i === prev + 1 ? 6 : 1;
    prev = i;
    pos = i + 1;
  }
  return score;
}

/** Rank candidates for a query; every space-separated word must match the title or the path. */
export function rank<T extends Candidate>(query: string, items: T[], recent: string[] = [], limit = 50): Match<T>[] {
  const q = fold(query.trim());
  const words = q.split(/\s+/).filter(Boolean);
  const recentRank = new Map(recent.map((id, i) => [id, i]));
  if (!words.length) return [];
  const out: Match<T>[] = [];
  for (const item of items) {
    const title = fold(item.title);
    const path = fold(item.path.replace(/\.(md|markdown|canvas\.json)$/, ""));
    let total = 0;
    let ok = true;
    for (const w of words) {
      const ts = subsequenceScore(w, title);
      const ps = subsequenceScore(w, path);
      const best = Math.max(ts === null ? -1 : ts * 2, ps === null ? -1 : ps);
      if (best < 0) {
        ok = false;
        break;
      }
      total += best;
    }
    if (!ok) continue;
    // The whole query as typed against the title, then recency and short titles.
    const whole = subsequenceScore(q, title);
    if (whole !== null && words.length > 1) total += whole;
    if (title === q) total += 400;
    const r = recentRank.get(item.id);
    if (r !== undefined) total += 40 - r;
    total -= Math.min(20, title.length / 8);
    out.push({ item, score: total });
  }
  out.sort((a, b) => b.score - a.score || a.item.path.localeCompare(b.item.path));
  return out.slice(0, limit);
}

/**
 * The shortest folder suffix that tells pages with the same title apart
 * ("Nordlicht Verwaltung › 05 Meetings"), or the parent folder for unique ones.
 */
export function disambiguate<T extends Candidate>(items: T[]): Map<string, string> {
  const byTitle = new Map<string, T[]>();
  for (const n of items) {
    const k = fold(n.title);
    byTitle.set(k, [...(byTitle.get(k) ?? []), n]);
  }
  const out = new Map<string, string>();
  for (const group of byTitle.values()) {
    const dirs = group.map((n) => n.path.split("/").slice(0, -1));
    if (group.length === 1) {
      out.set(group[0].id, dirs[0].slice(-1).join(" › "));
      continue;
    }
    group.forEach((n, i) => {
      const own = dirs[i];
      let k = 1;
      while (k < own.length && dirs.some((d, j) => j !== i && d.slice(-k).join("/") === own.slice(-k).join("/"))) k++;
      out.set(n.id, own.slice(-k).join(" › ") || "Vault root");
    });
  }
  return out;
}
