// Guided sessions use ordinary stickies, cause frames, votingSessions and live vault cards.
import type { CanvasDoc, CanvasNode } from "../../lib/api";
import { sessions, votesOn } from "./model";

export const QUESTION = "Warum dauern unsere Freigaben so lange?";
export type Phase = "collect" | "group" | "vote" | "close";
export interface Step {
  phase: Phase;
  title: string;
  minutes: number;
  action: string;
  notes: string;
}
export interface Script {
  steps: Step[];
  current: Phase | null;
  endsAt: number | null;
  vote?: string;
  voter?: number;
}
export interface Cause {
  label: string;
  members: string[];
}
export interface Snapshot {
  id: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Proposal {
  source: string;
  kind: "group" | "action";
  rows: Cause[];
  before: Snapshot[];
}
export interface RecordLink {
  id: string;
  path: string;
  title: string;
  cause: string;
  sources: string[];
}
export interface Results {
  decision: RecordLink;
  task: RecordLink;
  owner: string;
}
export interface Draft {
  decision: string;
  task: string;
  owner: string;
  decisionTitle: string;
  taskTitle: string;
}

export function newScript(): Script {
  return {
    current: null,
    endsAt: null,
    steps: [
      {
        phase: "collect",
        title: "Beobachtungen sammeln",
        minutes: 8,
        action: "Was passierte bei der letzten verzögerten Freigabe?",
        notes: "Nach einem konkreten Fall fragen. Pro Beitrag eine Beobachtung festhalten.",
      },
      {
        phase: "group",
        title: "Nach Ursache gruppieren",
        minutes: 7,
        action: "Welche Beobachtungen haben dieselbe Ursache?",
        notes: "Gruppierung auf der Wand prüfen. Die Gruppe benennt die Ursachen in ihren eigenen Worten.",
      },
      {
        phase: "vote",
        title: "Priorisieren",
        minutes: 5,
        action: "Welche zwei Ursachen sollen wir zuerst angehen?",
        notes: "Reihum zwei Punkte vergeben. Bei Gleichstand gemeinsam entscheiden.",
      },
      {
        phase: "close",
        title: "Maßnahmen beschließen",
        minutes: 10,
        action: "Was entscheiden wir heute, und wer übernimmt die nächste Aufgabe?",
        notes: "Entscheidung und Auftrag vorlesen. Die verantwortliche Person bestätigt die Übernahme.",
      },
    ],
  };
}

export function scriptOf(doc: CanvasDoc): Script | undefined {
  const s = doc.workshopScript as Script | undefined;
  if (!s || !Array.isArray(s.steps) || s.steps.length !== 4) return;
  const phases = new Set(["collect", "group", "vote", "close"]);
  if (
    !s.steps.every(
      (step) =>
        step &&
        phases.delete(step.phase) &&
        typeof step.title === "string" &&
        typeof step.notes === "string" &&
        typeof step.action === "string" &&
        Number.isFinite(step.minutes) &&
        step.minutes > 0,
    )
  )
    return;
  return s;
}
export const contributions = (doc: CanvasDoc) => doc.nodes.filter((n) => n.type === "sticky" && !n.prompt && !n.hidden && n.text?.trim());
export function snapshot(n: CanvasNode): Snapshot {
  const { id, x, y, width, height } = n;
  return { id, text: n.text ?? "", x, y, width, height };
}

export function changed(doc: CanvasDoc, p: Proposal, id: string) {
  const n = doc.nodes.find((n) => n.id === id);
  const was = p.before.find((n) => n.id === id);
  return (
    !n ||
    !was ||
    n.hidden ||
    n.prompt ||
    n.locked ||
    n.type !== "sticky" ||
    Object.entries(snapshot(n)).some(([k, v]) => was[k as keyof Snapshot] !== v)
  );
}

export function causes(doc: CanvasDoc) {
  const frames = doc.nodes.filter((n) => n.type === "group").sort((a, b) => a.width * a.height - b.width * b.height);
  const groups = frames.map((f) => ({ id: f.id, label: f.label || "Ursache", members: [] as string[] }));
  const loose: string[] = [];
  for (const n of contributions(doc)) {
    const x = n.x + n.width / 2,
      y = n.y + n.height / 2;
    const i = frames.findIndex(
      (f) => f.width * f.height > n.width * n.height && x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height,
    );
    (groups[i]?.members ?? loose).push(n.id);
  }
  return { groups: groups.filter((g) => g.members.length), loose };
}

export function addContributions(doc: CanvasDoc, text: string) {
  const lines = text
    .split(/\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const cards = contributions(doc);
  const bottom = Math.max(0, ...doc.nodes.filter((n) => n.type === "group").map((n) => n.y + n.height + 64));
  const nodes: CanvasNode[] = lines.map((line, i) => {
    const k = i + cards.length;
    return {
      id: crypto.randomUUID(),
      type: "sticky",
      text: line,
      x: (k % 4) * 260,
      y: bottom + Math.floor(k / 4) * 150,
      width: 236,
      height: 126,
      color: "5",
    };
  });
  return { ...doc, nodes: [...doc.nodes, ...nodes] };
}

/** Apply only reviewed members. Positions and text are optimistic preconditions. */
export function applyGroups(doc: CanvasDoc, p: Proposal, rows: Cause[]) {
  const frames: CanvasNode[] = [];
  const moves = new Map<string, { x: number; y: number }>();
  let x = Math.max(0, ...doc.nodes.map((n) => n.x + n.width)) + 80;
  for (const row of rows) {
    const members = row.members.map((id) => {
      if (changed(doc, p, id) || moves.has(id)) throw Error("Ein Beitrag wurde geändert. Bitte die Vorschau erneut prüfen.");
      return doc.nodes.find((n) => n.id === id)!;
    });
    if (!members.length) continue;
    const cols = Math.ceil(Math.sqrt(members.length));
    const w = Math.max(...members.map((n) => n.width)) + 20,
      h = Math.max(...members.map((n) => n.height)) + 20;
    const frame: CanvasNode = {
      id: crypto.randomUUID(),
      type: "group",
      label: row.label,
      x,
      y: 0,
      width: cols * w + 44,
      height: Math.ceil(members.length / cols) * h + 64,
    };
    frames.push(frame);
    members.forEach((n, i) => moves.set(n.id, { x: x + 32 + (i % cols) * w, y: 48 + Math.floor(i / cols) * h }));
    x += frame.width + 64;
  }
  return { ...doc, nodes: [...frames, ...doc.nodes.map((n) => (moves.has(n.id) ? { ...n, ...moves.get(n.id) } : n))] };
}

export interface WallCard {
  id: string;
  text: string;
  votes: number;
}
export interface WallGroup {
  id: string;
  label: string;
  votes: number;
  cards: WallCard[];
}
export interface PublicWall {
  title: string;
  step: string;
  action: string;
  endsAt: number | null;
  groups: WallGroup[];
  results: string[];
}
export function publicWall(doc: CanvasDoc): PublicWall {
  const script = scriptOf(doc)!;
  const step = script.steps.find((s) => s.phase === script.current);
  const vote = sessions(doc).find((v) => v.id === script.vote);
  const { groups, loose } = causes(doc);
  const byId = new Map(contributions(doc).map((n) => [n.id, n]));
  const result = doc.workshopResults as Results | undefined;
  return {
    title: doc.title || QUESTION,
    step: step?.title ?? "Vorbereitung",
    action: step?.action ?? "",
    endsAt: script.endsAt,
    groups: [...groups, ...(loose.length ? [{ id: "", label: groups.length ? "Noch offen" : "Beobachtungen", members: loose }] : [])].map(
      (g) => ({
        id: g.id,
        label: g.label,
        votes: vote ? votesOn(vote, g.id) : 0,
        cards: g.members.map((id) => ({ id, text: byId.get(id)!.text!, votes: vote ? votesOn(vote, id) : 0 })),
      }),
    ),
    results: result ? [result.decision.title, result.task.title + " · " + result.owner] : [],
  };
}

/** Public JSON/Markdown deliberately contain only the material shown to the room. */
export function publicExport(doc: CanvasDoc) {
  const wall = publicWall(doc);
  const ids = new Set(wall.groups.flatMap((g) => [g.id, ...g.cards.map((c) => c.id)]));
  const nodes = doc.nodes
    .filter((n) => ids.has(n.id) || (n.type === "node_card" && !n.hidden))
    .map((n) => {
      const { id, type, x, y, width, height, text, label, color, node_ref } = n;
      return { id, type, x, y, width, height, text, label, color, node_ref };
    });
  return {
    canvas: {
      version: doc.version,
      title: wall.title,
      nodes,
      edges: doc.edges
        .filter((e) => ids.has(e.fromNode) && ids.has(e.toNode))
        .map(({ id, fromNode, toNode, label }) => ({ id, fromNode, toNode, label })),
    },
    markdown: [`# ${wall.title}`, ...wall.groups.flatMap((g) => [`## ${g.label}`, ...g.cards.map((c) => `- ${c.text}`)]), ...wall.results].join(
      "\n\n",
    ),
  };
}
