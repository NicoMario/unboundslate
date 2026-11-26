// Card order on the board: a fractional index string in the `rank:`
// frontmatter key. A drop writes a key strictly between its new neighbours,
// so no other card is renumbered (one line in one file per drop).
//
// Keys use the digits 0-9A-Za-z (ASCII order = sort order) and always start
// with a letter, so YAML never reads them as numbers. Cards that were never
// placed have no rank; they get a *virtual* key from their priority (higher
// first) and id, in the same key space, so a card can be dropped between two
// unplaced cards and still only its own file changes.
// The midpoint algorithm follows rocicorp/fractional-indexing (CC0),
// after David Greenspan, "Implementing Fractional Indexing" (2020).
import type { WorkItem } from "../lib/api";

export const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** Every key is above this one, so it starts with a letter. */
const FLOOR = "A";

function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`rank ${a} is not below ${b}`);
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

/** A key strictly between `a` and `b` (either may be missing). */
export function keyBetween(a: string | null | undefined, b: string | null | undefined): string {
  const lo = a && a > FLOOR ? a : FLOOR;
  const hi = b ?? null;
  if (hi !== null && hi <= lo) {
    // Bad data (equal or out-of-order neighbours): place just above `a`.
    return lo + "V";
  }
  return midpoint(lo, hi);
}

const clean = (s: string) => [...s].filter((c) => DIGITS.includes(c)).join("");

function base62(n: number, width: number): string {
  let out = "";
  for (let i = 0; i < width; i++) {
    out = DIGITS[n % 62] + out;
    n = Math.floor(n / 62);
  }
  return out;
}

/** The stored rank of an item, if any. */
export function storedRank(i: WorkItem): string | null {
  const r = i.fields?.rank;
  return typeof r === "string" && r.trim() ? r.trim() : null;
}

/** Sort key of an unplaced card: priority (higher first), then id. */
export function virtualRank(i: WorkItem): string {
  const score = Math.max(0, Math.min(2000, i.effective_score || 0));
  return `U${base62(238327 - Math.round(score * 100), 3)}${clean(i.task.id)}V`;
}

export function rankOf(i: WorkItem): string {
  return storedRank(i) ?? virtualRank(i);
}

export function byRank(a: WorkItem, b: WorkItem): number {
  const x = rankOf(a);
  const y = rankOf(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * The rank to write when `item` lands between `prev` and `next`, or null when
 * its current key already sorts there (then only the column value changes).
 */
export function rankForDrop(item: WorkItem, prev: WorkItem | undefined, next: WorkItem | undefined): string | null {
  const lo = prev ? rankOf(prev) : null;
  const hi = next ? rankOf(next) : null;
  const own = rankOf(item);
  if ((lo === null || own > lo) && (hi === null || own < hi)) return null;
  return keyBetween(lo, hi);
}
