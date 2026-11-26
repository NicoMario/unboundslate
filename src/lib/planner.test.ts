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
    expect(p.notes[0]).toEqual({ tone: "ok", text: "No conflicts with your open tasks or time blocks." });
    expect(p.notes.at(-1)?.text).toContain("clients/globex-retail/tasks/prepare-workshop-agenda.md");
  });
  it("flags past due dates and duplicates", () => {
    const p = plan("Deploy EU cluster 2026-11-01", ctx);
    if (p.kind !== "plan") throw new Error("expected plan");
    const warns = p.notes.filter((n) => n.tone === "warn").map((n) => n.text).join(" ");
    expect(warns).toContain("in the past");
    expect(warns).toContain("exists already");
  });
  it("uses the client scope when the sentence names none", () => {
    const p = plan("task write summary", { ...ctx, scope: "Acme Corp" });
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

describe("intent", () => {
  const pages = [
    { id: "p1", title: "Datenschutzregeln", path: "Datenschutzregeln.md" },
    { id: "p2", title: "00 Übersicht", path: "20 Kunden/Nordwind/00 Übersicht.md" },
    { id: "p3", title: "2026-11-22 – Ablage", path: "20 Kunden/Nordwind/05 Meetings/2026-11-22 – Ablage.md" },
  ];
  const c = { ...ctx, pages };
  it("never plans a task for a page title or unknown words", () => {
    for (const q of ["Datenschutzregeln", "00 Übersicht", "2026-11-22 – Ablage", "settings sync stuff", "Set up monitoring", "dark mode"])
      expect(plan(q, c).kind, q).not.toBe("plan");
    expect(plan("Datenschutzregeln", c)).toMatchObject({ kind: "open", query: "Datenschutzregeln" });
  });
  it("plans a task with explicit intent, a date or a known client", () => {
    expect(plan("+ Datenschutzregeln", c).kind).toBe("plan");
    expect(plan("task Datenschutzregeln prüfen", c).kind).toBe("plan");
    expect(plan("Angebot für Acme bis Freitag erstellen, 2 Stunden", c)).toMatchObject({ kind: "plan", steps: [{ input: { title: "Angebot erstellen", client: "Acme Corp", due_date: "2026-11-27", duration_minutes: 120 } }] });
    expect(plan("Rückruf morgen um 10 Uhr", c)).toMatchObject({ kind: "plan", steps: [{ input: { due_date: "2026-11-26T10:00" } }] });
  });
  it("reaches settings and app commands by name", () => {
    expect(plan("settings", c)).toMatchObject({ kind: "navigate", screen: "settings" });
    expect(plan("sync", c)).toMatchObject({ kind: "navigate", screen: "settings", tab: "sync" });
    expect(plan("conventions", c)).toMatchObject({ kind: "navigate", screen: "settings", tab: "conventions" });
    expect(plan("einstellungen", c)).toMatchObject({ kind: "navigate", screen: "settings" });
    expect(plan("undo", c)).toMatchObject({ kind: "app", action: "undo" });
    expect(plan("help", c)).toMatchObject({ kind: "app", action: "quick_switcher" });
    // --- github sync ---
    expect(plan("sync now", c)).toMatchObject({ kind: "app", action: "git_sync" });
    expect(plan("git sync", c)).toMatchObject({ kind: "app", action: "git_sync" });
  });
  it("understands German status changes", () => {
    expect(plan("erledigt webhook", c)).toMatchObject({ kind: "plan", steps: [{ op: "set_status", id: "task-gh-142", to: "done" }] });
    expect(plan("webhook erledigt", c)).toMatchObject({ kind: "plan", steps: [{ to: "done" }] });
    expect(plan("starte deploy eu", c)).toMatchObject({ kind: "plan", steps: [{ to: "in_progress" }] });
  });
  it("reports real conflicts", () => {
    const blocks = [{ start: "2026-11-26T09:30", end: "2026-11-26T11:00", minutes: 90, title: "Acme weekly sync", task: null, gcal_event_id: null, source_id: "e" }];
    const p = plan("Call Dana tomorrow 10:00 30m", { ...c, blocks });
    if (p.kind !== "plan") throw new Error("expected plan");
    expect(p.notes.some((n) => n.tone === "warn" && n.text.includes("Overlaps “Acme weekly sync” 09:30–11:00"))).toBe(true);
    const sat = plan("Inventur 28.11.", c);
    if (sat.kind !== "plan") throw new Error("expected plan");
    expect(sat.notes.some((n) => n.tone === "warn" && n.text.includes("Saturday"))).toBe(true);
    expect(sat.notes.some((n) => n.tone === "info" && n.text.startsWith("No client"))).toBe(true);
  });
  it("writes where the vault's conventions say", () => {
    const conventions = { placement: { client: "20 Kunden/{client}/", tasks: "20 Kunden/{client}/06 Aufgaben/", meetings: "", notes: "01 Inbox/", tasks_no_client: "01 Inbox/", meetings_no_client: "" }, file_names: "title", meeting_file_name: "" } as never;
    const p = plan("Angebot für Acme morgen", { ...c, conventions });
    if (p.kind !== "plan") throw new Error("expected plan");
    expect(p.notes.at(-1)?.text).toContain("20 Kunden/Acme Corp/06 Aufgaben/Angebot.md");
  });
});

describe("matchTask", () => {
  it("finds tasks by issue number, words and substrings", () => {
    expect(matchTask("142", tasks)?.task.id).toBe("task-gh-142");
    expect(matchTask("the eu deploy", tasks)?.task.id).toBe("task-deploy-eu");
    expect(matchTask("nothing like this", tasks)).toBeNull();
  });
});
