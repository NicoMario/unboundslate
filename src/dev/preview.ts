// Browser preview of the UI without the Tauri shell: mocks the IPC bridge
// with fixtures captured from the demo vault (src/dev/fixtures.json), so the
// screens can be rendered and screenshotted in any browser.
//   npm run dev  →  http://localhost:1420/preview.html?screen=today&now=2026-11-25T09:40
// Writes (Run, Save, drag on the board) change the in-memory fixtures only.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import fixtures from "./fixtures.json";
import samplePdf from "./acme-rfp.pdf?url";
import { plan } from "../lib/planner";

type Any = Record<string, any>;
const fx = fixtures as unknown as Any;
const params = new URLSearchParams(location.search);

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
localStorage.setItem("us-screen", params.get("screen") ?? "today");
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

// Vault files: only the sample PDF exists in the preview.
(globalThis as Any).__US_ASSET_URL__ = (path: string) => (path.endsWith(".pdf") ? samplePdf : `/${path}`);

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
  switch (cmd) {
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
      };
    case "list_clients":
      return fx.clients;
    case "client_priorities":
      return a.client ? fx.priorities.filter((g: Any) => lower(g.client) === lower(a.client)) : fx.priorities;
    case "time_blocks":
      return blocksFor(a.date ?? "2026-11-25");
    case "list_nodes":
      return nodes().filter((n) => !a.filter?.client || lower(n.client) === lower(a.filter.client));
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
      if (hit) {
        Object.assign(hit.task, Object.fromEntries(Object.entries(input).filter(([k, v]) => k !== "id" && v !== undefined)));
        return hit.task;
      }
      const task = { id: `task-${Date.now()}`, path: `tasks/${Date.now()}.md`, kind: "markdown", title: input.title, node_type: "task", client: input.client ?? null, project: null, status: input.status ?? "todo", priority_score: input.priority_score ?? null, due_date: input.due_date ?? null, duration_minutes: input.duration_minutes ?? null, gcal_event_id: null, github_issue_url: null, tags: input.tags ?? [] };
      return task;
    }
    case "get_board": {
      const big = Number(params.get("bigboard") ?? 0);
      if (big) {
        const nodes = Array.from({ length: big }, (_, i) => ({ id: `n${i}`, type: i % 3 ? "sticky" : "shape", x: (i % 60) * 260, y: Math.floor(i / 60) * 200, width: 208, height: 144, text: `Item ${i}`, color: String((i % 6) + 1) }));
        const edges = Array.from({ length: big - 1 }, (_, i) => ({ id: `e${i}`, fromNode: `n${i}`, toNode: `n${i + 1}` })).filter((_, i) => i % 60 !== 59);
        const n0 = nodes_canvas();
        return { path: n0.path, id: n0.id, canvas: { version: "1.0", title: "Load test", nodes, edges }, topology: { canvas_id: null, title: "Load test", clusters: [], nodes: [], edges: [], mermaid: "flowchart LR" }, doc: null };
      }
      const n = resolve(a.reference);
      const ctx = n && fx.docs[n.id]?.context;
      if (!n || n.kind !== "canvas") throw `not a canvas: ${a.reference}`;
      fx.boards ??= {};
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
    case "get_annotations":
      return fx.annotations?.[a.asset] ?? { version: 1, asset: a.asset, annotations: [] };
    case "save_annotations":
      fx.annotations[a.layer.asset] = a.layer;
      return { layer: a.layer, markdown: "", updated_notes: ["acme-rfp-review"] };
    case "trash_node":
      return ".unboundslate/trash/preview";
    case "save_node_raw": {
      const n = nodes().find((x) => x.path === a.path);
      if (n) fx.docs[n.id].raw = a.raw;
      (globalThis as Any).__US_LAST_SAVE__ = a.raw;
      return n?.id ?? "ok";
    }
    default:
      return null;
  }
});

if (params.get("window") === "capture") {
  document.body.classList.add("capture");
  await import("../capture/main");
} else await import("../main");
