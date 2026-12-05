// Browser-preview mocks for Board v4 (C2-work): board settings and saved
// views (in memory), field edits and new tasks that show up in the work
// items, and `?board=rich` for a fuller synthetic board (fictional names).
type Any = Record<string, any>;

const params = new URLSearchParams(location.search);
let prefs: Any = {};
const views = new Map<string, Any>();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function item(fx: Any, id: string, title: string, o: Any): Any {
  const base = fx.work[0];
  const due = o.due ?? null;
  const today = new Date("2026-11-25T12:00");
  const days = due ? Math.round((new Date(`${due}T12:00`).getTime() - today.getTime()) / 864e5) : null;
  return {
    ...base,
    task: { ...base.task, id, title, path: `clients/${slug(o.client ?? "internal")}/tasks/${slug(title)}.md`, client: o.client ?? null, status: o.status ?? "todo", due_date: due, tags: o.tags ?? [], priority_score: o.prio ?? 50, github_issue_url: o.gh ? `https://github.com/acme/event-platform/issues/${o.gh}` : null, node_type: o.type ?? "task" },
    parent: o.parent ?? null,
    blocked_by: [],
    blocks: [],
    done: o.status === "done",
    effective_score: o.score ?? 50,
    days_until_due: days,
    assignee: o.who ?? null,
    story_points: o.pt ?? null,
    checklist: o.check ? { done: o.check[0], total: o.check[1] } : null,
    cover: null,
    repeat: null,
    milestone: false,
    github_prs: o.pr ? [{ number: o.pr, title: "Pull request", state: o.prState ?? "open", url: "" }] : [],
    fields: { ...(o.who ? { assignee: o.who } : {}) },
    checkbox: o.cb ? { note_id: "n-kickoff", note_title: "Nordlicht kickoff", note_path: "clients/nordlicht/2026-11-20 Kickoff.md", line: o.cb, text: title } : null,
    schedule: null,
  };
}

/** Adds synthetic cards for screenshots (`?board=rich`). */
export function enrichBoard(fx: Any) {
  if (params.get("board") !== "rich" || fx.__boardRich) return;
  fx.__boardRich = true;
  const add = [
    item(fx, "rich-1", "Draft rollout plan for the EU region", { client: "Acme Corp", status: "todo", who: "alex.morgan", due: "2026-11-24", tags: ["ops"], pt: 3, score: 88, gh: 151 }),
    item(fx, "rich-2", "Review data processing agreement", { client: "Acme Corp", status: "review", who: "dana", due: "2026-11-25", tags: ["legal"], check: [3, 5], score: 80 }),
    item(fx, "rich-3", "Load test checkout under 2k rps", { client: "Globex Retail", status: "in_progress", who: "alex", due: "2026-11-27", tags: ["perf"], pt: 5, pr: 212, score: 72 }),
    item(fx, "rich-4", "Write onboarding guide for store managers", { client: "Globex Retail", status: "backlog", who: "dana", due: "2026-12-09", tags: ["docs"], pt: 2, score: 40 }),
    item(fx, "rich-5", "Export inventory snapshots nightly", { client: "Globex Retail", status: "todo", due: "2026-12-04", tags: ["data"], pt: 3, score: 55 }),
    item(fx, "rich-6", "Map Nordlicht fleet data to the new schema", { client: "Nordlicht Energie", status: "in_progress", who: "alex.morgan", due: "2026-11-26", tags: ["data", "api"], pt: 8, check: [1, 4], score: 77 }),
    item(fx, "cb:n-kickoff:3", "Clarify NAS access with the IT team", { client: "Nordlicht Energie", status: "todo", due: "2026-11-28", cb: 3, score: 70 }),
    item(fx, "rich-8", "Kickoff notes sent", { client: "Nordlicht Energie", status: "done", due: "2026-11-20", score: 0 }),
    item(fx, "rich-9", "Dashboard for turbine uptime", { client: "Nordlicht Energie", status: "backlog", who: "alex", tags: ["ui"], pt: 5, score: 35 }),
    item(fx, "rich-10", "Rotate API keys for the staging cluster", { client: "Acme Corp", status: "in_progress", who: "alex", due: "2026-11-23", tags: ["security"], pt: 1, score: 90, pr: 160, prState: "merged" }),
    item(fx, "rich-11", "Accessibility pass on the event page", { client: "Acme Corp", status: "backlog", who: "dana", tags: ["ui"], pt: 3, score: 30 }),
    item(fx, "rich-12", "Price list for the support retainer", { client: "Globex Retail", status: "review", who: "alex", due: "2026-12-01", tags: ["sales"], score: 60 }),
  ];
  fx.work.push(...add);
  const checkbox = add.find((w) => w.checkbox)!.checkbox;
  const source = { ...fx.nodes[0], id: checkbox.note_id, title: checkbox.note_title, path: checkbox.note_path, node_type: "meeting", client: "Nordlicht Energie" };
  const body = `# ${source.title}\n\n- [ ] ${checkbox.text}\n`;
  fx.nodes.push(source);
  fx.docs[source.id] = { raw: body, context: { node: source, body, frontmatter: {}, outgoing: [], backlinks: [], open_blockers: [], related: [], transclusions: [], unlinked_mentions: [] } };
  // Two cycles; two open cards still sit in the ended one (rollover).
  const node0 = (fx.nodes as Any[]).find((n) => n.kind === "markdown");
  for (const key of ["2026-11-09", "2026-11-23"]) fx.nodes.push({ ...node0, id: `cycle-${key}`, path: `cycles/${key}.md`, title: key, node_type: "note", client: null });
  const cycle = (id: string, key: string) => {
    const w = (fx.work as Any[]).find((x) => x.task.id === id);
    if (w) w.fields = { ...w.fields, cycle: key };
  };
  for (const id of ["rich-3", "rich-6", "task-gh-142", "rich-2", "rich-8"]) cycle(id, "2026-11-23");
  for (const id of ["rich-5", "rich-12"]) cycle(id, "2026-11-09");
}

const receipts = new Map<string, () => void>();

export function boardMock(cmd: string, a: Any, fx: Any): unknown {
  switch (cmd) {
    case "undo_agent_action": {
      const undo = receipts.get(a.id);
      if (!undo) return undefined;
      undo();
      receipts.delete(a.id);
      return { id: a.id, undone_at: new Date().toISOString() };
    }
    case "work_board_batch": {
      const before = new Map<string, Any | undefined>();
      const documents = new Map<string, Any | undefined>();
      const undo = () => {
        fx.work = fx.work.filter((w: Any) => !before.has(w.task.id)).concat([...before.values()].filter(Boolean));
        for (const [id, doc] of documents) {
          if (doc) fx.docs[id] = doc;
          else { delete fx.docs[id]; fx.nodes = fx.nodes.filter((n: Any) => n.id !== id); }
        }
      };
      const tasks = [];
      try {
        for (const edit of a.edits) {
          if (edit.kind === "append") {
            let n = fx.nodes.find((n: Any) => n.path === edit.inbox);
            if (!n) {
              n = { ...fx.nodes[0], id: crypto.randomUUID(), path: edit.inbox, title: edit.inbox, node_type: "note" };
              fx.nodes.push(n);
            }
            if (!documents.has(n.id)) documents.set(n.id, structuredClone(fx.docs[n.id]));
            const doc = fx.docs[n.id] ??= { context: { node: n, body: "", outgoing: [], backlinks: [] } };
            doc.context.body += `\n- [ ] ${edit.text}`;
            const line = doc.context.body.split("\n").length;
            const id = `cb:${n.id}:${line}`;
            const w = item(fx, id, edit.text, {});
            w.checkbox = { note_id: n.id, note_path: n.path, note_title: n.title, line, text: edit.text };
            before.set(id, undefined);
            fx.work.push(w);
            continue;
          }
          const input = edit.kind === "tick" ? { id: edit.id, status: edit.done ? "done" : "todo" } : edit.input;
          let w = input.id && fx.work.find((w: Any) => w.task.id === input.id);
          if (input.id && !w) throw new Error(`Missing task ${input.id}`);
          if (!w) {
            w = item(fx, crypto.randomUUID(), input.title, {});
            fx.work.push(w);
            before.set(w.task.id, undefined);
          } else if (!before.has(w.task.id)) before.set(w.task.id, structuredClone(w));
          if (edit.kind === "tick" && w.checkbox) {
            const { note_id, line } = w.checkbox;
            const doc = fx.docs[note_id];
            if (doc) {
              if (!documents.has(note_id)) documents.set(note_id, structuredClone(doc));
              const original = doc.context.body;
              const lines = original.split("\n");
              lines[line - 1] = lines[line - 1].replace(/\[[ xX]\]/, edit.done ? "[x]" : "[ ]");
              doc.context.body = lines.join("\n");
              doc.raw = doc.raw?.replace(original, () => doc.context.body);
            }
          }
          Object.assign(w.task, input);
          w.done = ["done", "closed", "cancelled"].includes(w.task.status);
          boardMock("update_fields", { reference: w.task.id, fields: edit.fields ?? {} }, fx);
          tasks.push(w.task);
        }
      } catch (err) { undo(); throw err; }
      const action = crypto.randomUUID();
      receipts.set(action, undo);
      return { tasks, action };
    }
    case "work_board_prefs":
      return { ...(params.get("density") ? { density: params.get("density") } : {}), ...(params.get("lanes") ? { lanes: params.get("lanes") } : {}), ...prefs };
    case "patch_work_board_prefs":
      prefs = { ...prefs, ...a.patch };
      return prefs;
    case "save_work_board_prefs":
      prefs = a.prefs;
      return prefs;
    case "work_views":
      return [...views.values()];
    case "save_work_view": {
      const v = { name: a.name, slug: slug(a.name), view: a.view };
      views.set(v.slug, v);
      return v;
    }
    case "delete_work_view":
      views.delete(a.slug);
      return null;
    case "update_fields": {
      const w = (fx.work as Any[]).find((x) => x.task.id === a.reference);
      if (!w) return undefined;
      w.fields = { ...(w.fields ?? {}) };
      for (const [k, v] of Object.entries(a.fields as Any)) {
        if (v === null) delete w.fields[k];
        else w.fields[k] = v;
        if (k === "assignee") w.assignee = v;
      }
      return w.task;
    }
    case "upsert_task": {
      const input = a.input as Any;
      if (input.id) return undefined;
      const w = item(fx, `task-new-${Date.now()}-${Math.round(Math.random() * 1e4)}`, input.title, { client: input.client, status: input.status, due: input.due_date ? String(input.due_date).slice(0, 10) : null, tags: input.tags, prio: input.priority_score, score: input.priority_score ?? 40 });
      fx.work.push(w);
      return w.task;
    }
    case "trash_node": {
      fx.work = (fx.work as Any[]).filter((w) => w.task.path !== a.path);
      return `.unboundslate/trash/${a.path}`;
    }
  }
  return undefined;
}
