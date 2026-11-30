import { describe, expect, test } from "vitest";
import type { WorkItem } from "../lib/api";
import { DEFAULT_CONFIG, type BoardConfig } from "./columns";
import {
  applyChange,
  cellCards,
  checkboxLine,
  composerTokens,
  dropRank,
  dueTone,
  EMPTY_BOARD_FILTER,
  inherited,
  isMe,
  laneKeys,
  matchesBoard,
  moveChange,
  pasteLines,
  withOverlay,
} from "./boardModel";
import { byRank, DIGITS, keyBetween, rankForDrop, rankOf, virtualRank } from "./rank";
import { normalizePrefs } from "./boardPrefs";
import { currentCycle, cyclesFrom, nextCycleStart, rollover } from "./cycles";

function item(id: string, o: Partial<WorkItem> & { status?: string; tags?: string[]; client?: string | null; due?: string | null; score?: number; rank?: string } = {}): WorkItem {
  return {
    task: { id, path: `${id}.md`, kind: "markdown", title: id, node_type: "task", client: o.client === undefined ? "Acme" : o.client, project: null, status: o.status ?? "todo",
      priority_score: null, due_date: o.due ?? null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: o.tags ?? [] },
    start_date: null, parent: o.parent ?? null, blocked_by: [], blocks: [], done: o.done ?? false, effective_score: o.score ?? 50,
    breakdown: { manual: 50, client_tier: 50, deadline: 0, leverage: 0, blocked_penalty: 0 }, days_until_due: o.days_until_due ?? null, schedule: null,
    assignee: o.assignee ?? null, fields: { ...(o.fields ?? {}), ...(o.rank ? { rank: o.rank } : {}) },
  };
}

const cfg = (o: Partial<BoardConfig> = {}): BoardConfig => ({ ...DEFAULT_CONFIG, ...o });

describe("rank (fractional index)", () => {
  test("keys sort between their neighbours and start with a letter", () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    const c = keyBetween(a, b);
    const d = keyBetween(null, a);
    expect([d, a, c, b]).toEqual([d, a, c, b].slice().sort());
    for (const k of [a, b, c, d]) expect(k[0]).toMatch(/[A-Za-z]/);
    // Many inserts at the same spot stay ordered and short enough.
    let lo = a;
    const hi = b;
    for (let i = 0; i < 200; i++) {
      const m = keyBetween(lo, hi);
      expect(m > lo && m < hi).toBe(true);
      lo = m;
    }
    expect(lo.length).toBeLessThan(60);
    let top = a;
    for (let i = 0; i < 200; i++) {
      const m = keyBetween(null, top);
      expect(m < top && m[0] >= "A").toBe(true);
      top = m;
    }
    expect([...lo].every((ch) => DIGITS.includes(ch))).toBe(true);
  });

  test("unplaced cards sort by priority, a drop lands exactly where it was dropped", () => {
    const hi = item("hi", { score: 90 });
    const mid = item("mid", { score: 50 });
    const lo = item("lo", { score: 10 });
    expect([lo, hi, mid].sort(byRank).map((i) => i.task.id)).toEqual(["hi", "mid", "lo"]);
    expect(virtualRank(hi) < virtualRank(mid)).toBe(true);
    // Drop "lo" between "hi" and "mid": only its own key changes.
    const cell = [hi, mid, lo];
    const r = dropRank(lo, cell, 1)!;
    const moved = applyChange(lo, { fields: { rank: r } });
    expect([hi, mid, moved].sort(byRank).map((i) => i.task.id)).toEqual(["hi", "lo", "mid"]);
    // To the end: below every other card.
    const end = dropRank(hi, cell, 2)!;
    expect([applyChange(hi, { fields: { rank: end } }), mid, lo].sort(byRank).map((i) => i.task.id)).toEqual(["mid", "lo", "hi"]);
    // Already in place: nothing to write.
    expect(rankForDrop(mid, hi, lo)).toBeNull();
    expect(rankOf(item("x", { rank: "Bx" }))).toBe("Bx");
  });
});

describe("board model", () => {
  test("filter: text, facets, mine, due", () => {
    const a = item("Deploy cluster", { assignee: "dana", tags: ["ops"], days_until_due: -1 });
    const b = item("Write docs", { assignee: "alex.morgan", client: "Globex", days_until_due: 5 });
    const f = EMPTY_BOARD_FILTER;
    expect(matchesBoard(a, { ...f, text: "deploy" })).toBe(true);
    expect(matchesBoard(b, { ...f, text: "deploy" })).toBe(false);
    expect(matchesBoard(a, { ...f, tag: "OPS" })).toBe(true);
    expect(matchesBoard(b, { ...f, client: "globex" })).toBe(true);
    expect(matchesBoard(a, { ...f, due: "overdue" })).toBe(true);
    expect(matchesBoard(b, { ...f, due: "week" })).toBe(true);
    expect(matchesBoard(b, { ...f, mine: true }, "Alex Morgan")).toBe(true);
    expect(matchesBoard(a, { ...f, mine: true }, "Alex Morgan")).toBe(false);
    expect(isMe("AM", "Alex Morgan")).toBe(true);
    expect(matchesBoard(a, { ...f, assignee: "" })).toBe(false);
    expect(matchesBoard(item("unassigned"), { ...f, assignee: "" })).toBe(true);
    const fromNote = { ...a, checkbox: { note_id: "n1", note_path: "notes/Weekly.md", note_title: "Weekly review", text: "Deploy cluster", line: 4 } };
    expect(matchesBoard(fromNote, { ...f, text: "Weekly deploy" })).toBe(true);
  });

  test("due chip tones", () => {
    expect(dueTone(item("a", { due: "2026-11-20", days_until_due: -5 }))).toBe("alert");
    expect(dueTone(item("b", { due: "2026-11-26", days_until_due: 1 }))).toBe("amber");
    expect(dueTone(item("c", { due: "2026-12-26", days_until_due: 31 }))).toBe("steel");
    expect(dueTone(item("d", { due: "2026-11-20", done: true }))).toBe("verified");
    expect(dueTone(item("e"))).toBeNull();
  });

  test("a drop into another lane changes the lane's value; one change per card", () => {
    const i = item("a", { status: "todo", client: "Acme", rank: "M" });
    const ch = moveChange(i, cfg(), "todo", "in_progress", { lanes: "client", fromLane: "Acme", toLane: "Globex", rank: null })!;
    expect(ch.task).toEqual({ status: "in_progress", client: "Globex" });
    expect(ch.taskBefore).toEqual({ status: "todo", client: "Acme" });
    expect(ch.fields).toBeUndefined();
    // A reorder in the same cell writes only the rank.
    const re = moveChange(i, cfg(), "todo", "todo", { rank: "N" })!;
    expect(re.task).toBeUndefined();
    expect(re.fields).toEqual({ rank: "N" });
    expect(re.fieldsBefore).toEqual({ rank: "M" });
    expect(moveChange(i, cfg(), "todo", "todo", {})).toBeNull();
    // Assignee lanes write the frontmatter field.
    const as = moveChange(i, cfg(), "todo", "todo", { lanes: "assignee", fromLane: "", toLane: "dana" })!;
    expect(as.fields).toEqual({ assignee: "dana" });
  });

  test("cells, lanes and the optimistic overlay", () => {
    const items = [item("b", { rank: "C" }), item("a", { rank: "B" }), item("c", { client: "Globex", status: "review" })];
    expect(cellCards(items, cfg(), "todo", "none", "").map((i) => i.task.id)).toEqual(["a", "b"]);
    expect(laneKeys(items, "client", () => "")).toEqual(["Acme", "Globex"]);
    const over = withOverlay(items, { pending: { a: { patches: [{ task: { status: "review" } }] } }, added: [item("new")] });
    expect(over.find((i) => i.task.id === "a")!.task.status).toBe("review");
    expect(over.map((i) => i.task.id)).toContain("new");
    expect(applyChange(items[0], { task: { status: "done" } }).done).toBe(true);
    expect(applyChange(items[0], { fields: { assignee: "dana" } }).assignee).toBe("dana");
  });

  test("capture on the board: ^date, @person, paste, inbox line, inherited values", () => {
    const t = composerTokens("Ship banner @dana #ui ^fri @Acme", ["dana", "alex"], ["Acme Corp"]);
    expect(t.assignee).toBe("dana");
    expect(t.text).toBe("Ship banner #ui due fri @Acme");
    expect(composerTokens("Call ^2026-12-01", [], []).text).toBe("Call due 2026-12-01");
    expect(composerTokens("Call ^12-24", [], []).text).toBe("Call due 24.12.");
    expect(pasteLines("- [ ] one\n* two\n\n3. three\n")).toEqual(["one", "two", "three"]);
    expect(checkboxLine({ title: "Call Globex", due_date: "2026-12-01T10:00", tags: ["sales"] }, "dana")).toBe("Call Globex [assignee:: dana] [due:: 2026-12-01] #sales");
    expect(inherited(cfg(), "in_progress", "client", "Globex")).toEqual({ task: { status: "in_progress", client: "Globex" }, fields: {} });
    expect(inherited(cfg({ groupBy: "assignee" }), "dana", "priority", "high")).toEqual({ task: { priority_score: 70 }, fields: { assignee: "dana" } });
  });

  test("board settings from a hand-edited file never break the board", () => {
    const p = normalizePrefs({ density: "compact", collapsed: ["todo", 3], wip: { review: 2, x: -1 }, lanes: "bogus", capture: { mode: "checkbox" } });
    expect(p.density).toBe("compact");
    expect(p.collapsed).toEqual(["todo"]);
    expect(p.wip).toEqual({ review: 2 });
    expect(p.lanes).toBe("none");
    expect(p.capture).toEqual({ mode: "checkbox", inbox: "Inbox.md" });
    expect(normalizePrefs(null).density).toBe("comfortable");
  });
});

describe("cycles", () => {
  test("files in cycles/ are 14-day cycles; rollover is a dry-run list of one-field changes", () => {
    const node = (path: string) => ({ ...item("n").task, id: path, path });
    const cycles = cyclesFrom([node("cycles/2026-11-09.md"), node("cycles/2026-11-23.md"), node("notes/2026-11-23.md")]);
    expect(cycles.map((c) => c.key)).toEqual(["2026-11-09", "2026-11-23"]);
    const now = new Date("2026-11-25T10:00:00");
    const cur = currentCycle(cycles, now)!;
    expect(cur.key).toBe("2026-11-23");
    expect(nextCycleStart(now)).toBe("2026-11-23");
    const open = item("open", { fields: { cycle: "2026-11-09" } });
    const done = item("done", { done: true, fields: { cycle: "2026-11-09" } });
    const plan = rollover([open, done, item("other")], cycles, cur);
    expect(plan.map((c) => [c.item.task.id, c.fields, c.fieldsBefore])).toEqual([["open", { cycle: "2026-11-23" }, { cycle: "2026-11-09" }]]);
    expect(matchesBoard(applyChange(open, plan[0]), { ...EMPTY_BOARD_FILTER, cycle: "2026-11-23" })).toBe(true);
  });
});

test("a meeting paste keeps context and finished lines available for review", async () => {
  const { meetingLines } = await import("./boardCapture");
  expect(meetingLines("# Weekly review\r\nContext\r\n- [ ] Draft brief\r\n- [x] Confirm date\r\n2. Share notes")).toEqual([
    { title: "# Weekly review", include: false }, { title: "Context", include: false },
    { title: "Draft brief", include: true }, { title: "Confirm date", include: false }, { title: "Share notes", include: true },
  ]);
});
