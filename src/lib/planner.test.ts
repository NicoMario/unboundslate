import { describe, expect, it } from "vitest";
import type { ClientInfo, PrioritizedTask } from "./api";
import { extract, matchTask, plan, type PlannerContext } from "./planner";

const clients: ClientInfo[] = [
  { name: "Acme Corp", node_count: 10, open_tasks: 4, tier: "A" },
  { name: "Globex Retail", node_count: 5, open_tasks: 3, tier: "B" },
];

function task(id: string, title: string, extra: Partial<PrioritizedTask["task"]> = {}, blocked_by: string[] = []): PrioritizedTask {
  return {
    task: {
      id,
      path: `tasks/${id}.md`,
      kind: "markdown",
      title,
      node_type: "task",
      client: "Acme Corp",
      project: null,
      status: "todo",
      priority_score: 50,
      due_date: null,
      duration_minutes: null,
      gcal_event_id: null,
      github_issue_url: null,
      tags: [],
      ...extra,
    },
    effective_score: 60,
    breakdown: { manual: 50, client_tier: 100, deadline: 20, leverage: 0, blocked_penalty: 0 },
    blocked_by,
    days_until_due: null,
  };
}

const tasks = [
  task("task-gh-142", "GH-142 Webhook ingestion pipeline", { status: "in_progress", github_issue_url: "https://github.com/acme/x/issues/142" }),
  task("task-deploy-eu", "Deploy EU cluster", {}, ["GH-142 Webhook ingestion pipeline"]),
];

// Tuesday, 25 Nov 2026, 08:10
const ctx: PlannerContext = { clients, tasks, scope: null, now: new Date(2026, 10, 25, 8, 10) };

describe("extract", () => {
  it("reads client, weekday, duration, priority and tags", () => {
    const x = extract("Draft offer for Acme Corp fri 2h p1 #sales", ctx);
    expect(x).toMatchObject({ rest: "Draft offer", client: "Acme Corp", due: "2026-11-27", minutes: 120, priority: 90, tags: ["sales"] });
  });
  it("understands relative and absolute dates", () => {
    expect(extract("call tomorrow", ctx).due).toBe("2026-11-26");
    expect(extract("call today", ctx).due).toBe("2026-11-25");
    expect(extract("call in 3 days", ctx).due).toBe("2026-11-28");
    expect(extract("call next week", ctx).due).toBe("2026-11-30");
    expect(extract("call next fri", ctx).due).toBe("2026-12-04");
    expect(extract("call tue", ctx).due).toBe("2026-12-01");
    expect(extract("call 3 Dec", ctx).due).toBe("2026-12-03");
    expect(extract("call 2.1.", ctx).due).toBe("2027-01-02");
    expect(extract("call 2026-12-24", ctx).due).toBe("2026-12-24");
  });
  it("matches a client by first word with for/@ and keeps unknown @clients", () => {
    expect(extract("review @globex 30m", ctx)).toMatchObject({ client: "Globex Retail", minutes: 30, rest: "review" });
    expect(extract("intro call @initech", ctx)).toMatchObject({ unknownClient: "initech", rest: "intro call" });
  });
});

describe("plan", () => {
  it("turns a sentence into a create-task plan", () => {
    const p = plan("Add task: prepare workshop agenda for Globex Retail tomorrow 90m", ctx);
    expect(p.kind).toBe("plan");
    if (p.kind !== "plan") return;
    expect(p.steps[0]).toMatchObject({
      op: "create_task",
      input: { title: "Prepare workshop agenda", client: "Globex Retail", due_date: "2026-11-26", duration_minutes: 90, status: "todo" },
    });
    expect(p.notes[0]).toEqual({ tone: "ok", text: "No conflicts." });
  });
  it("flags past due dates and duplicates", () => {
    const p = plan("Deploy EU cluster 2026-11-01", ctx);
    if (p.kind !== "plan") throw new Error("expected plan");
    expect(p.notes.filter((n) => n.tone === "warn")).toHaveLength(2);
  });
  it("uses the client scope when the sentence names none", () => {
    const p = plan("write summary", { ...ctx, scope: "Acme Corp" });
    if (p.kind !== "plan") throw new Error("expected plan");
    expect(p.steps[0]).toMatchObject({ input: { client: "Acme Corp" } });
  });
  it("plans status changes with consequences", () => {
    const p = plan("done webhook", ctx);
    if (p.kind !== "plan") throw new Error("expected plan");
    expect(p.steps[0]).toMatchObject({ op: "set_status", id: "task-gh-142", from: "in_progress", to: "done" });
    expect(p.notes.some((n) => n.text.includes("Unblocks Deploy EU cluster"))).toBe(true);
    const start = plan("start deploy eu", ctx);
    if (start.kind !== "plan") throw new Error("expected plan");
    expect(start.notes[0].tone).toBe("warn");
    expect(plan("move #142 to review", ctx)).toMatchObject({ kind: "plan", steps: [{ to: "review" }] });
  });
  it("routes navigation, app actions, questions and open", () => {
    expect(plan("work", ctx)).toMatchObject({ kind: "navigate", screen: "work" });
    expect(plan("go to calendar", ctx)).toMatchObject({ kind: "navigate", screen: "calendar" });
    expect(plan("import obsidian", ctx)).toMatchObject({ kind: "app", action: "import_obsidian" });
    expect(plan("import trello", ctx)).toMatchObject({ kind: "app", action: "import_trello" });
    expect(plan("import calendar", ctx)).toMatchObject({ kind: "app", action: "import_ics" });
    expect(plan("Import Notion export", ctx)).toMatchObject({ kind: "app", action: "import_notion" });
    expect(plan("import …", ctx)).toMatchObject({ kind: "app", action: "import" });
    expect(plan("What is blocking the pilot?", ctx)).toMatchObject({ kind: "search", query: "What is blocking the pilot" });
    expect(plan("open rfp review", ctx)).toMatchObject({ kind: "open", query: "rfp review" });
    expect(plan("   ", ctx)).toEqual({ kind: "empty" });
  });
});

describe("matchTask", () => {
  it("finds tasks by issue number, words and substrings", () => {
    expect(matchTask("142", tasks)?.task.id).toBe("task-gh-142");
    expect(matchTask("the eu deploy", tasks)?.task.id).toBe("task-deploy-eu");
    expect(matchTask("nothing like this", tasks)).toBeNull();
  });
});
