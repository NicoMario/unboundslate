// Browser preview of the UI without the Tauri shell: mocks the IPC bridge
// with fixtures captured from the demo vault (src/dev/fixtures.json), so the
// screens can be rendered and screenshotted in any browser.
//   npm run dev  →  http://localhost:1420/preview.html?screen=today&now=2026-11-25T09:40
// Writes (Run, Save, drag on the board) change the in-memory fixtures only.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import fixtures from "./fixtures.json";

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
    case "trash_node":
      return ".unboundslate/trash/preview";
    case "save_node_raw":
      return "ok";
    default:
      return null;
  }
});

await import("../main");
