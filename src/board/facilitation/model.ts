// Facilitation data on a board (pure functions, no React).
//
// Stored as open JSON Canvas extensions next to `nodes` (other tools keep
// them untouched; the Rust topology in core/canvas_facilitation.rs reads
// them for agents):
//   outline:        [{frame, notes?, hidden?}]   presenting order + notes
//   votingSessions: [{id, topic, votesPerPerson, scope, anonymous,
//                     onlyStickies, startedAt, endedAt?, by?, votes, results?}]
// Ballots are keyed by voter (`votes[item][voter] = n`), so the same data
// works when several people vote from their own devices later; on one Mac
// "Next voter" hands the laptop on.
import type { CanvasDoc, CanvasNode } from "../../lib/api";
import { frameOrder } from "../model";

export interface OutlineEntry {
  frame: string;
  notes?: string;
  hidden?: boolean;
}

export interface OutlineStep extends OutlineEntry {
  node: CanvasNode;
  label: string;
}

export interface StoredResult {
  node: string;
  label: string;
  votes: number;
  voters: number;
}

export interface VotingSession {
  id: string;
  topic: string;
  votesPerPerson: number;
  /** Frame ids; empty = the whole board. */
  scope: string[];
  anonymous: boolean;
  onlyStickies: boolean;
  /** Guided cause vote on these frame ids. */
  causes?: string[];
  startedAt: string;
  endedAt?: string;
  by?: string;
  /** item id → voter key → votes. */
  votes: Record<string, Record<string, number>>;
  results?: StoredResult[];
}

export interface VoteResult {
  node: string;
  label: string;
  votes: number;
  voters: number;
  /** Named sessions only. */
  by: string[];
  exists: boolean;
}

// ---- labels ----------------------------------------------------------------

/** One-line label of an item as people and agents read it. */
export function itemLabel(n: CanvasNode | undefined): string {
  if (!n) return "Deleted item";
  if (n.hidden) return "Private note";
  const raw = (n.text ?? n.label ?? (n.cells?.[0]?.join(" · ") || "") ?? "").trim() || (n.file ?? "").split("/").pop() || (n.icon ? `Icon ${n.icon}` : "") || (n.type === "group" ? "Frame" : n.type);
  const line = raw.split("\n").find((l) => l.trim()) ?? raw;
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

const localIso = (d = new Date()) => {
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

// ---- outline ---------------------------------------------------------------

export function storedOutline(doc: CanvasDoc): OutlineEntry[] {
  const raw = doc.outline;
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is OutlineEntry => !!e && typeof e === "object" && typeof (e as OutlineEntry).frame === "string");
}

/** Presenting order: stored steps (existing frames), then the other frames in reading order. */
export function resolveOutline(doc: CanvasDoc): OutlineStep[] {
  const frames = frameOrder(doc.nodes);
  const byId = new Map(frames.map((f) => [f.id, f]));
  const seen = new Set<string>();
  const out: OutlineStep[] = [];
  for (const e of storedOutline(doc)) {
    const f = byId.get(e.frame);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    out.push({ frame: f.id, notes: e.notes, hidden: e.hidden, node: f, label: itemLabel(f) });
  }
  for (const f of frames) if (!seen.has(f.id)) out.push({ frame: f.id, node: f, label: itemLabel(f) });
  return out;
}

function writeOutline(doc: CanvasDoc, steps: OutlineEntry[]): CanvasDoc {
  const outline = steps.map((s) => {
    const e: OutlineEntry = { frame: s.frame };
    if (s.notes?.trim()) e.notes = s.notes;
    if (s.hidden) e.hidden = true;
    return e;
  });
  return { ...doc, outline };
}

/** Move the step at `from` to index `to`. */
export function moveStep(doc: CanvasDoc, from: number, to: number): CanvasDoc {
  const steps: OutlineEntry[] = resolveOutline(doc);
  if (from < 0 || from >= steps.length || to < 0 || to >= steps.length || from === to) return doc;
  const [s] = steps.splice(from, 1);
  steps.splice(to, 0, s);
  return writeOutline(doc, steps);
}

export function patchStep(doc: CanvasDoc, frame: string, patch: Partial<Omit<OutlineEntry, "frame">>): CanvasDoc {
  return writeOutline(
    doc,
    resolveOutline(doc).map((s) => (s.frame === frame ? { ...s, ...patch } : s)),
  );
}

export const hiddenSteps = (doc: CanvasDoc) => resolveOutline(doc).filter((s) => s.hidden);

// ---- private mode ----------------------------------------------------------

export const hiddenStickies = (doc: CanvasDoc) => doc.nodes.filter((n) => n.hidden).length;

/** Reveal every private item; without authors the author names are removed for good. */
export function revealPrivate(doc: CanvasDoc, withAuthors: boolean): CanvasDoc {
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      if (!n.hidden) return n;
      const next: CanvasNode = { ...n, hidden: undefined };
      if (!withAuthors) delete next.author;
      return next;
    }),
  };
}

// ---- voting sessions -------------------------------------------------------

export function sessions(doc: CanvasDoc): VotingSession[] {
  const raw = doc.votingSessions;
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is VotingSession => !!s && typeof s === "object" && typeof (s as VotingSession).id === "string").map((s) => ({ ...s, votes: s.votes ?? {}, scope: s.scope ?? [] }));
}

export const liveSession = (doc: CanvasDoc) => sessions(doc).find((s) => !s.endedAt) ?? null;

function writeSessions(doc: CanvasDoc, list: VotingSession[]): CanvasDoc {
  return { ...doc, votingSessions: list };
}

export interface SessionOptions {
  topic: string;
  votesPerPerson: number;
  scope: string[];
  anonymous: boolean;
  onlyStickies: boolean;
  /** Guided cause vote on these frame ids. */
  causes?: string[];
}

export function startSession(doc: CanvasDoc, o: SessionOptions, by: string, now = new Date()): { doc: CanvasDoc; id: string } {
  const list = sessions(doc).map((s) => (s.endedAt ? s : endInList(doc, s, now)));
  let i = list.length + 1;
  while (list.some((s) => s.id === `vote-${i}`)) i++;
  const id = `vote-${i}`;
  const s: VotingSession = {
    id,
    topic: o.topic.trim() || "Vote",
    votesPerPerson: Math.max(1, Math.min(99, Math.round(o.votesPerPerson))),
    scope: o.scope,
    anonymous: o.anonymous,
    onlyStickies: o.onlyStickies,
    ...(o.causes ? { causes: o.causes } : {}),
    startedAt: localIso(now),
    by,
    votes: {},
  };
  return { doc: writeSessions(doc, [...list, s]), id };
}

const VOTABLE = new Set(["sticky", "text", "shape", "icon", "file", "node_card", "table", "link"]);

/** Whether `n` can receive votes in session `s`. */
export function eligible(doc: CanvasDoc, s: VotingSession, n: CanvasNode): boolean {
  if (s.causes) return n.type === "group" && s.causes.includes(n.id);
  if (s.onlyStickies ? n.type !== "sticky" : !VOTABLE.has(n.type)) return false;
  if (!s.scope.length) return true;
  const cx = n.x + n.width / 2;
  const cy = n.y + n.height / 2;
  return s.scope.some((fid) => {
    const f = doc.nodes.find((x) => x.id === fid);
    return !!f && cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height;
  });
}

export function votesUsed(s: VotingSession, voter: string): number {
  let used = 0;
  for (const b of Object.values(s.votes)) used += b[voter] ?? 0;
  return used;
}

export function votesOn(s: VotingSession, node: string, voter?: string): number {
  const b = s.votes[node];
  if (!b) return 0;
  return voter ? b[voter] ?? 0 : Object.values(b).reduce((a, c) => a + c, 0);
}

export function totals(s: VotingSession): { votes: number; voters: number } {
  const voters = new Set<string>();
  let votes = 0;
  for (const b of Object.values(s.votes))
    for (const [k, c] of Object.entries(b))
      if (c > 0) {
        votes += c;
        voters.add(k);
      }
  return { votes, voters: voters.size };
}

/**
 * Add (`delta` 1) or take back (-1) a vote of `voter` on `node`. Returns
 * null when the voter has no votes left, the item has none of theirs, or
 * the item cannot be voted on.
 */
export function castVote(doc: CanvasDoc, sessionId: string, node: string, voter: string, delta: 1 | -1): CanvasDoc | null {
  const list = sessions(doc);
  const s = list.find((x) => x.id === sessionId);
  const n = doc.nodes.find((x) => x.id === node);
  if (!s || s.endedAt || !n || !eligible(doc, s, n)) return null;
  const mine = votesOn(s, node, voter);
  if (delta > 0 && votesUsed(s, voter) >= s.votesPerPerson) return null;
  if (delta < 0 && mine <= 0) return null;
  const ballot = { ...(s.votes[node] ?? {}) };
  const next = mine + delta;
  if (next > 0) ballot[voter] = next;
  else delete ballot[voter];
  const votes = { ...s.votes };
  if (Object.keys(ballot).length) votes[node] = ballot;
  else delete votes[node];
  return writeSessions(
    doc,
    list.map((x) => (x.id === sessionId ? { ...x, votes } : x)),
  );
}

/** Ranked results: most votes first, then more voters, then label. */
export function tally(doc: CanvasDoc, s: VotingSession): VoteResult[] {
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const stored = new Map((s.results ?? []).map((r) => [r.node, r]));
  const ids = new Set([...Object.keys(s.votes), ...stored.keys()]);
  const out: VoteResult[] = [];
  for (const id of ids) {
    const b = s.votes[id];
    const n = byId.get(id);
    const named = b ? Object.entries(b).filter(([, c]) => c > 0).map(([k]) => k) : [];
    const votes = b ? Object.values(b).reduce((a, c) => a + c, 0) : stored.get(id)?.votes ?? 0;
    if (!votes) continue;
    out.push({
      node: id,
      label: n ? itemLabel(n) : `${stored.get(id)?.label ?? "Item"} (deleted)`,
      votes,
      voters: b ? named.length : stored.get(id)?.voters ?? 0,
      by: s.anonymous ? [] : named,
      exists: !!n,
    });
  }
  return out.sort((a, b) => b.votes - a.votes || b.voters - a.voters || a.label.localeCompare(b.label));
}

function endInList(doc: CanvasDoc, s: VotingSession, now: Date): VotingSession {
  return { ...s, endedAt: localIso(now), results: tally(doc, s).map((r) => ({ node: r.node, label: r.label, votes: r.votes, voters: r.voters })) };
}

/** End a session and freeze its results (labels survive deleted items). */
export function endSession(doc: CanvasDoc, id: string, now = new Date()): CanvasDoc {
  return writeSessions(
    doc,
    sessions(doc).map((s) => (s.id === id && !s.endedAt ? endInList(doc, s, now) : s)),
  );
}

export function deleteSession(doc: CanvasDoc, id: string): CanvasDoc {
  return writeSessions(
    doc,
    sessions(doc).filter((s) => s.id !== id),
  );
}

/** The key under which the n-th voter's ballots are stored. */
export function voterKey(s: VotingSession, index: number, me: string): string {
  if (s.anonymous) return `v${index}`;
  return index <= 1 ? me : `Voter ${index}`;
}

/** Results as Markdown (pasted into notes or placed on the board). */
export function resultsMarkdown(doc: CanvasDoc, s: VotingSession): string {
  const r = tally(doc, s);
  const t = r.reduce((a, x) => a + x.votes, 0);
  const voters = s.endedAt ? Math.max(totals(s).voters, ...r.map((x) => x.voters), 0) : totals(s).voters;
  const scope = s.scope.length ? `in ${s.scope.map((f) => itemLabel(doc.nodes.find((n) => n.id === f))).join(", ")}` : "whole board";
  const facts = [`${s.votesPerPerson} vote${s.votesPerPerson === 1 ? "" : "s"} per person`, scope, s.onlyStickies ? "stickies only" : null, s.anonymous ? "anonymous" : null, `${t} vote${t === 1 ? "" : "s"} from ${voters} voter${voters === 1 ? "" : "s"}`].filter(Boolean);
  const lines = [`## Vote: ${s.topic}`, "", `${facts.join(" · ")}.`, ""];
  r.forEach((x, i) => lines.push(`${i + 1}. ${x.label} — ${x.votes} vote${x.votes === 1 ? "" : "s"}${x.by.length ? ` (${x.by.join(", ")})` : ""}`));
  if (!r.length) lines.push("No votes.");
  return lines.join("\n");
}
