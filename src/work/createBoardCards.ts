import type { WorkItem } from "../lib/api";
import { useSlate } from "../lib/store";
import { cellCards, checkboxLine, inherited, type LaneBy } from "./boardModel";
import { parseDraft, type DraftCard } from "./boardCapture";
import type { BoardConfig } from "./columns";
import { keyBetween, rankOf } from "./rank";
import { saveGesture, useWorkOverlay, withOverlay, type BoardEdit } from "./workStore";

interface Destination {
  cfg: BoardConfig; column: string; lane: string; lanes: LaneBy; before?: string;
  people: string[]; clients: string[]; scope: string | null; cycle?: string | null; inbox?: string;
}

export function createBoardCards(rows: DraftCard[], d: Destination) {
  const work = withOverlay(useSlate.getState().work, useWorkOverlay.getState());
  const slots = new Map<string, { low: string | null; high: string | null }>();
  const plans = rows.map((row) => {
    const lane = d.lanes === "assignee" ? row.assignee.trim() : d.lane;
    const cell = JSON.stringify([row.column, lane]);
    let slot = slots.get(cell);
    if (!slot) {
      const cards = cellCards(work, d.cfg, row.column, d.lanes, lane);
      const k = row.column === d.column && lane === d.lane && d.before ? cards.findIndex((c) => c.task.id === d.before) : cards.length;
      if (k < 0) throw new Error("The insertion point moved. Choose the position again.");
      slot = { low: k ? rankOf(cards[k - 1]) : null, high: cards[k] ? rankOf(cards[k]) : null };
      slots.set(cell, slot);
    }
    const rank = keyBetween(slot.low, slot.high);
    slot.low = rank;
    const inherit = inherited(d.cfg, row.column, d.lanes, lane);
    const fields = { ...inherit.fields, rank, ...(d.cycle ? { cycle: d.cycle } : {}) };
    const temp: WorkItem = {
      task: { id: `pending:${crypto.randomUUID()}`, path: "", kind: "markdown", node_type: "task", title: row.title, client: inherit.task.client ?? d.scope,
        project: null, status: inherit.task.status ?? "todo", priority_score: inherit.task.priority_score ?? null, due_date: row.capture?.due_date ?? null,
        duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: inherit.task.tags ?? [] },
      done: inherit.task.status === "done", start_date: null, parent: null, blocked_by: [], blocks: [], effective_score: 0,
      breakdown: { manual: 0, client_tier: 0, deadline: 0, leverage: 0, blocked_penalty: 0 },
      days_until_due: null, schedule: null, assignee: row.assignee || null, fields,
    };
    return { row, temp, inherit, fields };
  });
  const temps = new Set(plans.map((p) => p.temp));
  useWorkOverlay.setState((s) => ({ added: [...s.added, ...temps] }));
  const label = rows.length === 1 ? `Add “${rows[0].title}”` : `Add ${rows.length} cards`;
  return saveGesture(async () => Promise.all(plans.map(async ({ row, inherit, fields }): Promise<BoardEdit> => {
    const draft = row.capture ? row : await parseDraft(row.title, row.column, d.people, d.clients, d.scope, row.assignee);
    const cap = draft.capture!;
    const assignee = d.cfg.groupBy === "assignee" && !d.inbox ? row.column : draft.assignee.trim();
    if (d.inbox) return { kind: "append", inbox: d.inbox, text: checkboxLine({ ...cap, title: draft.title }, assignee) };
    return { kind: "task", input: {
      title: draft.title.trim(), client: inherit.task.client ?? cap.client ?? d.scope ?? undefined,
      status: inherit.task.status ?? "todo", due_date: cap.due_date ?? undefined, duration_minutes: cap.duration_minutes ?? undefined,
      priority_score: inherit.task.priority_score ?? cap.priority_score ?? undefined, tags: [...new Set([...cap.tags, ...(inherit.task.tags ?? [])])],
      ...(d.lanes === "parent" && d.lane ? { relations: [{ type: "parent", target: d.lane }] } : {}),
    }, fields: { ...fields, assignee: assignee || null } };
  })), label, () => useWorkOverlay.setState((s) => ({ added: s.added.filter((c) => !temps.has(c)) })));
}
