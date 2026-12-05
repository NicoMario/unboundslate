// Browser preview of the UI without the Tauri shell: mocks the IPC bridge
// with fixtures captured from the demo vault (src/dev/fixtures.json), so the
// screens can be rendered and screenshotted in any browser.
//   npm run dev  →  http://localhost:1420/preview.html?screen=today&now=2026-11-25T09:40
// Writes (Run, Save, drag on the board) change the in-memory fixtures only.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import fixtures from "./fixtures.json";
import importFixtureData from "./import-fixtures.json";
import samplePdf from "./acme-rfp.pdf?url";
import { plan } from "../lib/planner";
// --- work (Trello/Jira) ---
import { workMock } from "./preview-work";
// --- calendar ---
import { planningMock } from "./preview-planning"; // --- work planning ---
import { calendarMock, loadCalendarFixture } from "./calendarMock";
// --- onboarding ---
import { onboardingInfo, onboardingMock, onboardingPreview } from "./preview-onboarding";
import { contentMock } from "./preview-content"; // --- content ---
// --- github sync ---
import { gitSyncMock } from "./gitsyncMock";
// --- engine ---
import { syntheticBoard } from "../board/engine/synth";
import { editorMock } from "./editorMock"; // --- editor ---
// --- history ---
import { historyMock } from "./historyMock";
// --- C2-work --- Board v4 settings, views, field edits; ?board=rich
import { boardMock, enrichBoard } from "./preview-board";
import { guidedMock } from "./preview-guided"; // --- guided workshop ---
import { workshopBoard } from "./preview-workshop"; // --- C1-facilitation ---

type Any = Record<string, any>;
// ?fixtures=<url> loads other fixtures (e.g. generated from a real vault copy).
const fixturesUrl = new URLSearchParams(location.search).get("fixtures");
const fx = (fixturesUrl ? await (await fetch(fixturesUrl)).json() : fixtures) as unknown as Any;
const importFixtures = importFixtureData as unknown as Any;
const params = new URLSearchParams(location.search);

// --- work planning --- accept a copied planning vault through the existing fixture loader.
if (params.get("view") === "planning") localStorage.setItem("us-work-view", "planning");
if (fixturesUrl) loadCalendarFixture(fx);

// Optional fixed clock: ?now=YYYY-MM-DDTHH:MM (local time).
const nowParam = params.get("now");
if (nowParam) {
  const RealDate = Date;
  const offset = new RealDate(nowParam).getTime() - RealDate.now();
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [string]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  (globalThis as Any).Date = FixedDate;
}
// --- onboarding --- ?screen=onboarding shows the first launch; ?tab= opens a Settings tab
localStorage.setItem("us-screen", onboardingPreview ? "today" : params.get("screen") ?? "today");
if (params.get("tab")) localStorage.setItem("us-settings-tab", params.get("tab")!);
// --- github sync --- ?settings=<tab> also opens that Settings tab
if (params.get("settings")) localStorage.setItem("us-settings-tab", params.get("settings")!);
if (params.get("scope")) localStorage.setItem("us-scope", params.get("scope")!);
else localStorage.removeItem("us-scope");

const lower = (s: unknown) => String(s ?? "").toLowerCase();
const nodes = () => fx.nodes as Any[];
const resolve = (ref: string) =>
  nodes().find((n) => n.id === ref || lower(n.title) === lower(ref) || n.path === ref || lower(n.title).includes(lower(ref)));

function blocksFor(date: string) {
  const out: Any[] = [];
  for (const n of nodes().filter((n) => n.node_type === "event")) {
    for (const b of fx.docs[n.id]?.context.frontmatter.blocks ?? []) {
      if (!String(b.start).startsWith(date)) continue;
      const task = b.task ? resolve(b.task) ?? null : null;
      const minutes = (new Date(b.end).getTime() - new Date(b.start).getTime()) / 60000;
      out.push({ start: b.start, end: b.end, minutes, title: b.title ?? task?.title ?? "Time block", task, gcal_event_id: b.gcal_event_id ?? null, source_id: n.id });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

// Agent activity and the semantic model (Agents screen).
const agentLog: Any[] = [
  { id: "act-4", at: "2026-11-25T09:40:12", tool: "external_edit", agent: "External edit during claude-code session", summary: "External edit: modified clients/acme-corp/architecture-workshop.md", files: [{ path: "clients/acme-corp/architecture-workshop.md", change: "modified", changed_since: false }], undone_at: null, undoable: true, external: true, approximate: false, reviewed_at: null },
  { id: "act-3", at: "2026-11-25T09:32:10", tool: "annotate_pdf", agent: "claude-code", summary: "Highlighted “Inventory updates are polled every 5 minutes from the ERP.” on page 2 of acme-rfp.pdf", files: [{ path: "assets/acme-rfp.pdf.annotations.json", change: "modified", changed_since: false }, { path: "clients/acme-corp/rfp-review.md", change: "modified", changed_since: false }], undone_at: null, undoable: true },
  { id: "act-2", at: "2026-11-25T09:30:44", tool: "edit_canvas", agent: "claude-code", summary: "Edited board “Architecture Workshop”: 3 added, 2 connected", files: [{ path: "clients/acme-corp/architecture-workshop.canvas.json", change: "modified", changed_since: true }], undone_at: null, undoable: false },
  { id: "act-1", at: "2026-11-25T09:28:02", tool: "write_note", agent: "cursor", summary: "Created note “SSO decision”", files: [{ path: "clients/acme-corp/sso-decision.md", change: "created", changed_since: false }], undone_at: null, undoable: true },
  { id: "act-0", at: "2026-11-24T17:05:19", tool: "upsert_task", agent: "n8n", summary: "Updated task “Deploy EU cluster”", files: [{ path: "clients/acme-corp/tasks/deploy-eu-cluster.md", change: "modified", changed_since: false }], undone_at: "2026-11-24T17:20:00", undoable: false },
];
const agentSettings: Any = {
  tokens: [{ name: "Acme agent", token: "us_previewacme", write: ["clients/acme-corp/**"], read_only: false, created: "2026-11-24T10:00:00" }],
  obsidian_canvas_writes: false,
  external_capture: "session",
};
const semantic: Any = { available: true, installed: params.get("semantic") === "on", active: params.get("semantic") === "on", busy: false, model: "embeddinggemma-300m-q", download_mb: 330, embedded: 640, total: 640, error: null };

// Vault files: only the sample PDF exists in the preview.
const pastedAssets = new Map<string, string>();
const previewFolds = new Map<string, string[]>();
(globalThis as Any).__US_ASSET_URL__ = (path: string) => (path.endsWith(".pdf") ? samplePdf : pastedAssets.get(path) ?? `/${path}`);
// --- data safety --- headless tests: another program changes a note on "disk".
(globalThis as Any).__US_EXTERNAL_EDIT__ = (path: string, raw: string) => {
  const n = nodes().find((x) => x.path === path);
  if (n) fx.docs[n.id].raw = raw;
};

const nodes_canvas = () => nodes().find((n) => n.kind === "canvas")!;
const bodyOf = (n: Any) => String(fx.docs[n.id]?.context.body ?? "");

function outline(n: Any) {
  const headings: Any[] = [];
  const blocks: Any[] = [];
  bodyOf(n)
    .split("\n")
    .forEach((line, i) => {
      const h = /^(#{1,6})\s+(.+)$/.exec(line);
      if (h) headings.push({ level: h[1].length, text: h[2].trim(), line: i + 1 });
      const b = /\s\^([A-Za-z0-9-]+)\s*$/.exec(line);
      if (b) blocks.push({ id: b[1], text: line.slice(0, b.index).replace(/^\s*([-*+]|\d+\.)\s+/, "").trim(), line: i + 1 });
    });
  return { node: n, headings, blocks };
}

function resolveEmbed(inner: string) {
  const [left] = inner.split("|");
  const [target, sub] = left.split("#");
  const n = resolve(target.trim());
  const base = { target: target.trim(), target_id: n?.id ?? null, heading: null as string | null, block_id: null as string | null, content: null as string | null };
  if (!n) return base;
  const body = bodyOf(n);
  if (sub?.startsWith("^")) {
    const id = sub.slice(1);
    const line = body.split("\n").find((l) => l.trimEnd().endsWith(`^${id}`));
    return { ...base, block_id: id, content: line ? line.replace(/\s\^[A-Za-z0-9-]+\s*$/, "").replace(/^\s*([-*+]|\d+\.)\s+/, "") : null };
  }
  if (sub) {
    const lines = body.split("\n");
    const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s+/, "").trim().toLowerCase() === sub.trim().toLowerCase());
    if (start < 0) return { ...base, heading: sub };
    const level = /^#+/.exec(lines[start])![0].length;
    let end = start + 1;
    while (end < lines.length && !(/^#{1,6}\s/.test(lines[end]) && /^#+/.exec(lines[end])![0].length <= level)) end++;
    return { ...base, heading: sub, content: lines.slice(start + 1, end).join("\n").trim() };
  }
  return { ...base, content: n.kind === "asset" ? null : body };
}

function graph(client: string | null) {
  const all = nodes();
  const edges: Any[] = [];
  for (const n of all)
    for (const l of fx.docs[n.id]?.context.outgoing ?? [])
      if (l.target_id && l.target_id !== n.id && !edges.some((e) => e.from === n.id && e.to === l.target_id && e.kind === l.kind))
        edges.push({ from: n.id, to: l.target_id, kind: l.kind });
  let keep = new Set(all.map((n) => n.id));
  if (client) {
    const own = new Set(all.filter((n) => lower(n.client) === lower(client)).map((n) => n.id));
    keep = new Set(own);
    for (const e of edges) {
      if (own.has(e.from)) keep.add(e.to);
      if (own.has(e.to)) keep.add(e.from);
    }
  }
  const kept = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const degree = (id: string) => new Set(kept.flatMap((e) => (e.from === id ? [e.to] : e.to === id ? [e.from] : []))).size;
  return { nodes: all.filter((n) => keep.has(n.id)).map((n) => ({ ...n, degree: degree(n.id) })), edges: kept };
}

(globalThis as Any).isTauri = true;
mockWindows("main");
mockIPC((cmd, args) => {
  const a = (args ?? {}) as Any;
  if (cmd.startsWith("plugin:event|")) return 0;
  // --- guided workshop --- same entry points as the native desk
  const guided = guidedMock(cmd, a, fx);
  if (guided !== undefined) return guided;
  // --- work planning --- in-memory review, capacity and undo
  const decision = planningMock(cmd, a, fx, blocksFor);
  if (decision !== undefined) return decision;
  // --- calendar ---
  const cal = calendarMock(cmd, a, fx, blocksFor);
  if (cal !== undefined) return cal;
  // --- onboarding ---
  const ob = onboardingMock(cmd, a);
  if (ob !== undefined) return ob;
  const ed = editorMock(cmd, a, fx); // --- editor ---
  if (ed !== undefined) return ed;
  // --- history ---
  const hi = historyMock(cmd, a, fx);
  if (hi !== undefined) return hi;
  // --- C2-work ---
  enrichBoard(fx);
  const bd = boardMock(cmd, a, fx);
  if (bd !== undefined) return bd;
  // --- content --- board actions and the feedback wall
  const boardOf = (path: string) => { const n = nodes().find((x) => x.path === path); return n && (fx.boards?.[n.id]?.canvas ?? fx.canvases?.[n.id]); };
  const ct = contentMock(cmd, a, params, boardOf, (path, canvas) => { const n = nodes().find((x) => x.path === path); if (n) (fx.boards ??= {})[n.id] = { ...(fx.boards?.[n.id] ?? { path: n.path, id: n.id, topology: fx.docs[n.id].context.canvas_topology, doc: null }), canvas }; });
  if (ct !== undefined) return ct;
  switch (cmd) {
    // --- vault continuity --- the preview uses only in-memory demo pages
    case "pending_proposals": return [];
    case "page_link_target": {
      const match = nodes().find(n => n.path === a.file || n.path === a.file + ".md");
      if (!match) throw Error("Page not found");
      return match.id;
    }
    case "create_weekly_review": {
      const id = crypto.randomUUID();
      const page = { ...nodes()[0], id, title: "Weekly review", path: "databases/" + id + ".md", client: a.client, node_type: "database" };
      const properties = ["due_date", "status", "client"].map(key => ({ key, name: key, type: "text" }));
      const views = ["Due or overdue", "No due date", "All open"].map(name => ({ name, kind: "list" }));
      const items = (fx.work as Any[]).filter(w => !w.done && (!a.client || w.task.client === a.client));
      const data: Any = {};
      for (const [i, view] of views.entries()) {
        const rows = items.filter(w => i === 2 || (i === 0 ? w.days_until_due != null && w.days_until_due <= 6 : !w.task.due_date))
          .map(w => ({ ...w.task, values: w.task, checkbox: w.checkbox }));
        data[view.name] = { database: page, def: { source: { work: true }, properties, views }, view, rows, groups: [], errors: {}, markdown: "" };
      }
      data[""] = data[views[0].name];
      (fx.databases ??= {})[id] = data;
      nodes().push(page);
      fx.docs[id] = { ...structuredClone(fx.docs[nodes()[0].id]), context: { ...fx.docs[nodes()[0].id]?.context, node: page } };
      return page;
    }
    case "review_databases": return nodes().filter(n => n.node_type === "database");
    case "get_app_info":
      return {
        version: "preview",
        vault_path: "~/Demo Vault",
        vault_name: "Demo Vault",
        is_demo: true,
        stats: fx.stats,
        mcp: { running: true, url: "http://127.0.0.1:4317/mcp", sse_url: "http://127.0.0.1:4317/sse", error: null },
        api_token: "preview-token",
        stdio_command: 'unboundslate mcp --vault "~/Demo Vault"',
        recent_vaults: [],
        ...onboardingInfo(), // --- onboarding ---
      };
    case "list_clients":
      return fx.clients;
    case "client_priorities":
      return a.client ? fx.priorities.filter((g: Any) => lower(g.client) === lower(a.client)) : fx.priorities;
    case "time_blocks":
      return blocksFor(a.date ?? "2026-11-25");
    case "list_nodes": {
      // --- performance --- paging like the backend
      const all = nodes().filter((n) => !a.filter?.client || lower(n.client) === lower(a.filter.client));
      const from = a.filter?.offset ?? 0;
      return a.filter?.limit ? all.slice(from, from + a.filter.limit) : all.slice(from);
    }
    case "related_nodes":
      return fx.docs[resolve(a.reference)?.id ?? ""]?.context.related ?? [];
    case "search_nodes":
      return nodes()
        .filter((n) => lower(n.title).includes(lower(a.query)) || lower(fx.docs[n.id]?.context.body).includes(lower(a.query)))
        .slice(0, 8);
    case "get_node": {
      const n = resolve(a.reference);
      if (!n) throw `not found: ${a.reference}`;
      return fx.docs[n.id];
    }
    case "upsert_task": {
      const input = a.input as Any;
      const all = fx.priorities.flatMap((g: Any) => g.tasks);
      const hit = input.id && all.find((t: Any) => t.task.id === input.id);
      // --- conventions/ux --- work items follow (checkbox ticks show on Work too)
      for (const w of (fx.work as Any[]).filter((w) => w.task.id === input.id)) {
        Object.assign(w.task, Object.fromEntries(Object.entries(input).filter(([k, v]) => k !== "id" && v !== undefined)));
        if (input.status) w.done = ["done", "closed", "cancelled"].includes(input.status);
      }
      if (input.id && String(input.id).startsWith("cb:")) {
        for (const g of fx.priorities as Any[]) g.tasks = g.tasks.filter((t: Any) => !(t.task.id === input.id && input.status === "done"));
        const w = (fx.work as Any[]).find((x) => x.task.id === input.id);
        if (w && input.status !== "done" && !fx.priorities.some((g: Any) => g.tasks.some((t: Any) => t.task.id === input.id))) {
          const g = fx.priorities.find((x: Any) => lower(x.client) === lower(w.task.client ?? "(no client)"));
          g?.tasks.push({ task: w.task, effective_score: w.effective_score, breakdown: w.breakdown, blocked_by: [], days_until_due: w.days_until_due, checkbox: w.checkbox });
        }
        return w?.task ?? null;
      }
      if (hit) {
        Object.assign(hit.task, Object.fromEntries(Object.entries(input).filter(([k, v]) => k !== "id" && v !== undefined)));
        return hit.task;
      }
      const task = { id: `task-${Date.now()}`, path: `tasks/${Date.now()}.md`, kind: "markdown", title: input.title, node_type: "task", client: input.client ?? null, project: null, status: input.status ?? "todo", priority_score: input.priority_score ?? null, due_date: input.due_date ?? null, duration_minutes: input.duration_minutes ?? null, gcal_event_id: null, github_issue_url: null, tags: input.tags ?? [] };
      return task;
    }
    case "doc_board": {
      // The preview has one board: show it for every page.
      const n = nodes_canvas();
      return fx.boards?.[n.id] ?? { path: n.path, id: n.id, canvas: fx.canvases?.[n.id], topology: fx.docs[n.id].context.canvas_topology, doc: a.note };
    }
    case "get_board": {
      const big = Number(params.get("bigboard") ?? 0);
      if (big) {
        // --- engine --- &mix=1: the benchmark mix (engine/synth.ts); without it the old uniform grid
        const canvas = syntheticBoard(big, params.get("mix") === "1");
        const n0 = nodes_canvas();
        (window as Any).__boardArrived = performance.now();
        return { path: n0.path, id: n0.id, canvas, topology: { canvas_id: null, title: "Load test", clusters: [], nodes: [], edges: [], mermaid: "flowchart LR" }, doc: null };
      }
      const n = resolve(a.reference);
      const ctx = n && fx.docs[n.id]?.context;
      if (!n || n.kind !== "canvas") throw `not a canvas: ${a.reference}`;
      fx.boards ??= {};
      // --- C1-facilitation --- ?board=workshop (or workshop-live) shows a workshop board
      if (params.get("board")?.startsWith("workshop") && !fx.boards[n.id]) fx.boards[n.id] = workshopBoard(n.path, n.id, { live: params.get("board") === "workshop-live" });
      return fx.boards[n.id] ?? { path: n.path, id: n.id, canvas: fx.canvases?.[n.id], topology: ctx.canvas_topology, doc: null };
    }
    case "save_board": {
      const n = nodes().find((x) => x.path === a.path);
      const prev = n && (fx.boards?.[n.id] ?? { path: n.path, id: n.id, topology: fx.docs[n.id].context.canvas_topology, doc: null });
      const b = { ...prev, canvas: a.canvas };
      if (n) (fx.boards ??= {})[n.id] = b;
      return b;
    }
    case "work_items":
      return (fx.work as Any[]).filter((w) => !a.client || lower(w.task.client) === lower(a.client));
    case "parse_capture":
    case "capture_task": {
      const intent = plan(String(a.text), { clients: fx.clients, tasks: [], scope: a.scope ?? null, now: new Date() });
      const step = intent.kind === "plan" ? intent.steps[0] : null;
      const input = step && step.op === "create_task" ? step.input : null;
      const cap = {
        title: input?.title ?? "",
        client: input?.client ?? null,
        unknown_client: null,
        due_date: input?.due_date ?? null,
        duration_minutes: input?.duration_minutes ?? null,
        priority_score: input?.priority_score ?? null,
        tags: input?.tags ?? [],
        path: `${input?.client ? `clients/${String(input.client).toLowerCase().replace(/[^a-z0-9]+/g, "-")}/tasks` : "tasks"}/${String(input?.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`,
        warnings: intent.kind === "plan" ? intent.notes.filter((n) => n.tone === "warn").map((n) => n.text) : [],
      };
      if (cmd === "parse_capture") return cap;
      return { id: `task-${Date.now()}`, path: cap.path, kind: "markdown", title: cap.title, node_type: "task", client: cap.client, project: null, status: "todo", priority_score: cap.priority_score, due_date: cap.due_date, duration_minutes: cap.duration_minutes, gcal_event_id: null, github_issue_url: null, tags: cap.tags };
    }
    case "github_status":
      return { has_token: true, repos: [{ repo: "acme/event-platform", client: "Acme Corp", project: "Event Platform" }], last_sync: { "acme/event-platform": "2026-11-25T08:35:00Z" }, interval_minutes: 5 };
    case "github_sync":
      return { created: [], updated: ["clients/acme-corp/tasks/gh-142-webhook-pipeline.md"], pushed: [], conflicts: [], errors: [] };
    case "note_outline": {
      const n = resolve(a.reference);
      if (!n) throw `not found: ${a.reference}`;
      return outline(n);
    }
    case "resolve_embed":
      return resolveEmbed(String(a.inner));
    case "knowledge_graph":
      return graph(a.client ?? null);
    case "get_annotations": {
      const layer = fx.annotations?.[a.asset] ?? { version: 1, asset: a.asset, annotations: [] };
      // An agent highlight that carries its passage only (the viewer places it).
      if (a.asset.endsWith("acme-rfp.pdf") && !layer.annotations.some((x: Any) => x.id === "hl-agent") && params.get("agenthl") !== "off") {
        layer.annotations.push({ id: "hl-agent", kind: "highlight", page: 2, color: "#38BDF8", text: "Inventory updates are polled every 5 minutes from the ERP.", note: "Too slow for live stock levels", author: "claude-code", created_at: "2026-11-25T09:32:10" });
      }
      return layer;
    }
    case "save_annotations":
      fx.annotations[a.layer.asset] = a.layer;
      return { layer: a.layer, markdown: "", updated_notes: ["acme-rfp-review"] };
    case "query_database": {
      const db = fx.databases?.[a.database];
      if (!db) throw `“${a.database}” is not a database`;
      return structuredClone(db[a.view ?? ""] ?? db[""]);
    }
    case "set_row_values": {
      // Update the row in every captured view of that database.
      for (const v of Object.values(fx.databases?.[a.database] ?? {}) as Any[]) for (const r of v.rows) if (r.id === a.row) Object.assign(r.values, a.values);
      return resolve(a.row) ?? null;
    }
    case "add_row": {
      const row = { id: `row-${Date.now()}`, path: "preview.md", title: a.title, values: { ...(a.values ?? {}) }, checklist: null, cover: null };
      for (const v of Object.values(fx.databases?.[a.database] ?? {}) as Any[]) {
        v.rows.push(row);
        const g = v.groups?.find((x: Any) => x.value === (a.values?.[v.view.group_by] ?? null));
        g?.rows.push(v.rows.length - 1);
      }
      return { ...nodes()[0], id: row.id, title: a.title };
    }
    case "save_database_def": {
      for (const v of Object.values(fx.databases?.[a.database] ?? {}) as Any[]) v.def = a.def;
      return resolve(a.database);
    }
    case "list_templates":
      return nodes().filter((n) => n.node_type === "template");
    case "index_problems":
      return fx.index_problems ?? [];
    case "create_from_template":
    case "update_fields":
      return resolve(a.template ?? a.reference) ?? null;
    case "agent_activity":
      return agentLog;
    // --- agent tooling --- review inbox
    case "review_actions": {
      const f = a.filter ?? {};
      return agentLog.filter(
        (x) =>
          (!f.agent || String(x.agent ?? "").toLowerCase().includes(String(f.agent).toLowerCase())) &&
          (!f.tool || x.tool === f.tool) &&
          (!f.path || x.files.some((file: Any) => file.path.toLowerCase().includes(String(f.path).toLowerCase().replace(/\*+/g, "")))) &&
          (!f.state || f.state === "all" || (f.state === "unreviewed" ? !x.undone_at && !x.reviewed_at : f.state === "reviewed" ? !!x.reviewed_at : !!x.undone_at)),
      );
    }
    case "agent_action_diff": {
      const act = agentLog.find((x) => x.id === a.id);
      if (!act) throw `agent action \`${a.id}\` not found`;
      return act.files.map((file: Any) => {
        const before = file.change === "created" ? null : `# ${file.path.split("/").pop()}\n\nFrankfurt region, two zones.\nOwner: Dana\n`;
        const after = file.change === "removed" ? null : `# ${file.path.split("/").pop()}\n\nFrankfurt region, three zones.\nOwner: Dana\nReviewed by the security team.\n`;
        const diff = before === null ? after!.split("\n").filter(Boolean).map((l) => `+ ${l}`).join("\n") : "  # " + file.path.split("/").pop() + "\n  \n- Frankfurt region, two zones.\n+ Frankfurt region, three zones.\n  Owner: Dana\n+ Reviewed by the security team.\n";
        return { path: file.path, change: file.change, before, after, diff, changed_since: file.changed_since, approximate: !!act.approximate };
      });
    }
    case "mark_reviewed": {
      for (const id of a.ids) {
        const act = agentLog.find((x) => x.id === id);
        if (act) act.reviewed_at = a.reviewed === false ? null : "2026-11-25T09:45:00";
      }
      return agentLog.filter((x) => a.ids.includes(x.id));
    }
    case "agent_settings":
      return agentSettings;
    case "save_agent_settings":
      Object.assign(agentSettings, { obsidian_canvas_writes: a.obsidianCanvasWrites, external_capture: a.externalCapture });
      return agentSettings;
    case "create_agent_token": {
      const t = { name: a.name || "Scoped agent", token: `us_preview${agentSettings.tokens.length}`, write: a.write, read_only: a.readOnly, created: "2026-11-25T09:50:00" };
      agentSettings.tokens.push(t);
      return t;
    }
    case "delete_agent_token":
      agentSettings.tokens = agentSettings.tokens.filter((t: Any) => t.token !== a.token);
      return true;
    case "undo_agent_action": {
      const act = agentLog.find((x) => x.id === a.id);
      if (!act) throw `agent action \`${a.id}\` not found`;
      if (!act.undoable && !a.force) throw "changed since the agent wrote them";
      act.undone_at = "2026-11-25T09:41:00";
      act.undoable = false;
      return act;
    }
    case "link_mention":
      return resolve(a.source) ?? null;
    case "semantic_status":
      return semantic;
    case "install_semantic_model":
      Object.assign(semantic, { installed: true, active: true, embedded: 412, total: 640 });
      return semantic;
    case "save_asset_bytes": {
      const rel = `assets/${String(a.name).replace(/[^\w.-]+/g, "-")}`;
      const mime = /\.(m4a)$/i.test(rel) ? "audio/mp4" : /\.(webm)$/i.test(rel) ? "audio/webm" : "image/png";
      pastedAssets.set(rel, `data:${mime};base64,${a.data}`);
      return rel;
    }
    case "import_asset":
      throw "Choosing files needs the desktop app";
    case "trash_node": {
      // --- conventions/ux --- the page leaves the tree until Undo
      const i = nodes().findIndex((x) => x.path === a.path);
      if (i >= 0) (fx.trashed ??= {})[a.path] = nodes().splice(i, 1)[0];
      return ".unboundslate/trash/preview";
    }
    case "restore_node": {
      const n = fx.trashed?.[a.path];
      if (n) nodes().push(n);
      return n?.id ?? null;
    }
    case "create_note": {
      const dir = a.folder ? `${String(a.folder).replace(/\/+$/, "")}/` : "";
      const id = `note-${Date.now()}`;
      const n = { id, path: `${dir}${a.title}.md`, kind: "markdown", title: a.title, node_type: "note", client: null, project: null, status: null, priority_score: null, due_date: null, duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: [] };
      nodes().push(n);
      fx.docs[id] = { context: { node: n, frontmatter: {}, body: `# ${a.title}\n`, outgoing: [], backlinks: [], transclusions: [], unlinked_mentions: [], related: [], open_blockers: [] }, raw: `# ${a.title}\n` };
      return n;
    }
    case "save_node_raw": {
      // --- data safety --- like the backend: never overwrite a change made since `base`.
      const n = nodes().find((x) => x.path === a.path);
      const onDisk = n ? fx.docs[n.id].raw : null;
      if (n && a.base != null && onDisk != null && onDisk !== a.base && onDisk !== a.raw) {
        const copy = String(a.path).replace(/\.md$/, " (conflict editor preview).md");
        (globalThis as Any).__US_CONFLICT_COPY__ = { path: copy, raw: a.raw };
        return { id: n.id, raw: onDisk, merged: false, conflict_copy: copy };
      }
      if (n) fx.docs[n.id].raw = a.raw;
      (globalThis as Any).__US_LAST_SAVE__ = a.raw;
      return { id: n?.id ?? "ok", raw: a.raw, merged: false };
    }
    // --- canvas (Mural) ---
    case "get_display_name":
      (globalThis as Any).__US_PREVIEW__ = true;
      return ((globalThis as Any).__US_NAME__ ??= "Robin Meyer");
    case "set_display_name":
      return ((globalThis as Any).__US_NAME__ = String(a.name ?? "").trim() || "Robin Meyer");
    case "write_export_file":
    case "export_board_pdf":
      return null;
    // --- import ---
    case "import_preview": {
      const p = importFixtures[a.format as string];
      if (!p) throw `The preview has no sample for ${a.format}; the desktop app reads any file`;
      const dest = (a.dest as string | null) || p.dest;
      return { ...p, dest, files: p.files.map((f: Any) => ({ ...f, path: f.path.replace(p.dest, dest) })) };
    }
    case "import_run": {
      const p = importFixtures[a.format as string];
      if (!p) throw "Imports need the desktop app";
      const created = p.files.filter((f: Any) => !f.conflict).map((f: Any) => f.path);
      const count = (k: string) => p.files.filter((f: Any) => f.kind === k && !f.conflict).length;
      return { notes: created.length - count("asset") - count("canvas"), canvases: count("canvas"), attachments: count("asset"), skipped: [], errors: [], created, warnings: p.warnings };
    }
    case "import_undo":
      return (a.paths as string[]).length;
    // --- sync ---
    // Multi-device sync (Agents → Sync across devices). ?sync=off shows the setup form.
    case "sync_status":
    case "sync_setup":
    case "sync_now":
    case "sync_conflicts":
    case "sync_conflict_versions":
    case "sync_resolve":
    case "sync_disable":
    case "sync_resume": {
      const sy: Any = ((globalThis as Any).__US_SYNC__ ??= {
        configured: params.get("sync") !== "off",
        enabled: true,
        conflicts: [
          { id: "conf-1", path: "clients/acme-corp/rfp-review.md", kind: "content", at: "2026-11-25T08:31:12Z", detail: "2 places changed on both Studio and MacBook Air; Studio's version is in the file", hunks: 2, mine: { device_name: "Studio", this_device: true, deleted: false }, theirs: { device_name: "MacBook Air", this_device: false, deleted: false }, in_place: "mine", copy_path: null },
          { id: "conf-2", path: "clients/acme-corp/architecture-workshop.canvas.json", kind: "content", at: "2026-11-25T08:31:12Z", detail: "1 place changed on both Studio and MacBook Air; Studio's version is in the file", hunks: 1, mine: { device_name: "Studio", this_device: true, deleted: false }, theirs: { device_name: "MacBook Air", this_device: false, deleted: false }, in_place: "mine", copy_path: null },
          { id: "conf-3", path: "assets/acme-logo.png", kind: "binary", at: "2026-11-24T17:02:40Z", detail: "changed on both Mac mini and Studio; the newer one (Mac mini) is in place, the other is assets/acme-logo (conflict Studio 2026-11-24 1802).png", hunks: 1, mine: { device_name: "Studio", this_device: true, deleted: false }, theirs: { device_name: "Mac mini", this_device: false, deleted: false }, in_place: "theirs", copy_path: "assets/acme-logo (conflict Studio 2026-11-24 1802).png" },
        ],
      });
      const status = () => ({
        configured: sy.configured,
        enabled: sy.enabled,
        backend_kind: sy.configured ? "folder" : null,
        backend_label: sy.configured ? "Folder ~/Library/Mobile Documents/com~apple~CloudDocs/UnboundSlate" : null,
        backend: sy.configured ? { kind: "folder", path: "~/Library/Mobile Documents/com~apple~CloudDocs/UnboundSlate" } : null,
        store_id: sy.configured ? "7f3a9c2e41d0b685" : null,
        device_id: sy.configured ? "a41c09e2d7f3" : null,
        device_name: "Studio",
        last_sync: sy.configured ? "2026-11-25T08:38:04Z" : null,
        last_attempt: sy.configured ? "2026-11-25T08:38:04Z" : null,
        last_error: null,
        pending: sy.configured ? 2 : 0,
        pending_paths: sy.configured ? ["clients/acme-corp/tasks/deploy-eu-cluster.md", "notes/weekly-review.md"] : [],
        conflicts: sy.conflicts.length,
        files: 214,
        devices: sy.configured
          ? [
              { id: "a41c09e2d7f3", name: "Studio", last_seen: "2026-11-25T08:38:04Z", this_device: true },
              { id: "c2e81f0a9b44", name: "MacBook Air", last_seen: "2026-11-25T08:31:12Z", this_device: false },
              { id: "f09d3b7c1e25", name: "Mac mini", last_seen: "2026-11-24T17:02:40Z", this_device: false },
            ]
          : [],
        interval_minutes: 5,
        last_report: sy.configured ? { at: "2026-11-25T08:38:04Z", uploaded: ["a", "b", "c"], downloaded: ["d", "e", "f", "g", "h"], merged: ["clients/acme-corp/sso-decision.md"], trashed: [], conflicts: [], notes: ["clients/acme-corp/sso-decision.md: kept frontmatter `due_date`: removed on one device, changed on the other"], errors: [], devices: 3 } : null,
        running: false,
      });
      switch (cmd) {
        case "sync_status":
          return status();
        case "sync_conflicts":
          return sy.conflicts;
        case "sync_conflict_versions": {
          const c = sy.conflicts.find((x: Any) => x.id === a.id);
          if (!c) throw `open sync conflict \`${a.id}\` not found`;
          if (c.kind === "binary") return { id: c.id, path: c.path, binary: true, mine: null, theirs: null, current: null };
          if (c.path.endsWith(".canvas.json"))
            return { id: c.id, path: c.path, binary: false, mine: '{\n  "id": "n4",\n  "type": "sticky",\n  "text": "Webhooks retry 3x, then dead-letter queue",\n  "x": 640\n}', theirs: '{\n  "id": "n4",\n  "type": "sticky",\n  "text": "Webhooks retry 5x with backoff",\n  "x": 640\n}', current: null };
          return {
            id: c.id,
            path: c.path,
            binary: false,
            mine: "## Open questions\n\n- Inventory updates are polled every 5 minutes; we propose webhooks.\n- SSO via Okta, SCIM in phase 2.\n\n## Budget\n\nFixed price 48k, two milestones.\n",
            theirs: "## Open questions\n\n- Inventory updates are polled every 5 minutes; we propose a streaming feed.\n- SSO via Okta, SCIM in phase 2.\n\n## Budget\n\nFixed price 52k, three milestones.\n",
            current: null,
          };
        }
        case "sync_resolve": {
          const c = sy.conflicts.find((x: Any) => x.id === a.id);
          if (!c) throw `open sync conflict \`${a.id}\` not found`;
          sy.conflicts = sy.conflicts.filter((x: Any) => x.id !== a.id);
          return c;
        }
        case "sync_setup":
          sy.configured = true;
          sy.conflicts = [];
          return { store_id: "7f3a9c2e41d0b685", device_id: "a41c09e2d7f3", recovery_key: a.request?.mode === "create" ? "K7Q2-9XHM-3VTB-W8RA-1PZN-6CDG-Y4JE-0FSK-T2MV-H9QB-5NXW-R3AE-8GZC-P6DJ" : null };
        case "sync_now":
          return { at: "2026-11-25T08:40:00Z", uploaded: ["clients/acme-corp/tasks/deploy-eu-cluster.md", "notes/weekly-review.md"], downloaded: [], merged: [], trashed: [], conflicts: [], notes: [], errors: [], devices: 3 };
        case "sync_disable":
          if (a.forget) sy.configured = false;
          else sy.enabled = false;
          return null;
        default:
          sy.enabled = true;
          return null;
      }
    }
    // --- pages (Notion/OneNote) ---
    case "database_row": {
      const n = resolve(a.note);
      for (const [dbId, views] of Object.entries(fx.databases ?? {}) as [string, Any][]) {
        const v = views[""];
        const row = v?.rows.find((r: Any) => r.id === n?.id);
        if (row) return { database: v.database ?? resolve(dbId), def: v.def, row, errors: v.errors ?? {} };
      }
      return null;
    }
    case "move_note": {
      const n = resolve(a.reference);
      if (!n) throw `not found: ${a.reference}`;
      const from = n.path;
      const file = from.split("/").pop();
      n.path = a.folder ? `${String(a.folder).replace(/\/+$/, "")}/${file}` : file;
      return { node: n, from, updated: [] };
    }
    case "get_folds":
      return previewFolds.get(resolve(a.note)?.id ?? a.note) ?? [];
    case "set_folds":
      previewFolds.set(resolve(a.note)?.id ?? a.note, a.keys);
      return null;
    case "template_body": {
      const t = resolve(a.template);
      const raw = String(fx.docs[t?.id]?.raw ?? "").replace(/^---\n[\s\S]*?\n---\n/, "");
      const d = new Date();
      const p = (x: number) => String(x).padStart(2, "0");
      const values: Record<string, string> = {
        title: a.title ?? "",
        date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
        time: `${p(d.getHours())}:${p(d.getMinutes())}`,
        weekday: d.toLocaleDateString("en", { weekday: "long" }),
        client: a.client ?? "",
      };
      return raw
        .replace(/^\s*# .*\{\{title\}\}.*\n+/, "")
        .replace(/\{\{(\w+)\}\}/g, (_: string, k: string) => values[k] ?? "")
        .trimEnd() + "\n";
    }
    // --- conventions/ux ---
    case "get_conventions": {
      const off = params.get("conventions") === "off";
      const c = fx.conventions ?? fx.conventionsProposal?.current ?? null;
      return { conventions: off ? fx.conventionsProposal?.current ?? c : c, exists: !off && !!fx.conventions };
    }
    case "detect_conventions": {
      const p = fx.conventionsProposal;
      if (!p) throw "The preview fixtures have no conventions scan; regenerate them with scripts/gen-fixtures.mjs";
      return params.get("conventions") === "off" ? { ...p, exists: false } : { ...p, exists: !!fx.conventions, current: fx.conventions ?? p.current };
    }
    case "save_conventions":
      fx.conventions = a.conventions;
      return { conventions: a.conventions, exists: true };
    case "set_checkbox": {
      const w = (fx.work as Any[]).find((x) => x.task.id === a.id);
      if (!w) throw `\`${a.id}\` is not a checkbox task`;
      w.done = !!a.done;
      w.task.status = a.done ? "done" : "todo";
      return { id: a.id, path: w.task.path, done: !!a.done, changed: true, line_before: "", line_after: "" };
    }
    case "rename_note": {
      const n = resolve(a.reference);
      if (!n) throw `not found: ${a.reference}`;
      const from = n.path;
      const dir = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
      n.path = `${dir}${String(a.title).replace(/[/\\:*?"<>|#^[\]]/g, " ").trim()}.md`;
      n.title = a.title;
      if (fx.docs[n.id]) fx.docs[n.id].context.node = n;
      return { node: n, from, to: n.path, updated: [] };
    }
    // --- work (Trello/Jira) ---
    default:
      // --- github sync ---
      if (cmd.startsWith("gitsync_")) return gitSyncMock(cmd, a, params);
      return workMock(cmd, a, fx) ?? null;
  }
});

if (params.get("window") === "capture") {
  document.body.classList.add("capture");
  await import("../capture/main");
} else await import("../main");
