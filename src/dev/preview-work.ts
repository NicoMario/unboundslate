// Browser-preview mocks for the Trello / Jira work commands (checklists,
// recurrence, automation rules, GitHub issue creation). Imported by
// preview.ts; state lives in memory only.
import coverUrl from "../../src-tauri/resources/demo-vault/assets/eu-region.svg?url";

type Any = Record<string, any>;

// The demo's cover image is a vault file; serve it from the source tree.
{
  let inner: ((p: string) => string) | undefined;
  Object.defineProperty(globalThis, "__US_ASSET_URL__", {
    configurable: true,
    set(fn: (p: string) => string) {
      inner = fn;
    },
    get() {
      return (p: string) => (p.endsWith("eu-region.svg") ? coverUrl : inner ? inner(p) : `/${p}`);
    },
  });
}

const rules: Any[] = [
  { id: "r-demo-merged", name: "Merged PR closes the task", enabled: true, trigger: { kind: "pr_merged" }, conditions: {}, actions: [{ kind: "set_status", value: "done" }] },
  {
    id: "r-demo-shipped",
    name: "Done Acme work is shipped",
    enabled: true,
    trigger: { kind: "status_changed", to: "done" },
    conditions: { client: "Acme Corp" },
    actions: [
      { kind: "add_tag", value: "shipped" },
      { kind: "append_checklist", text: "Mention in the weekly client update" },
    ],
  },
  { id: "r-demo-late", name: "Flag late work", enabled: false, trigger: { kind: "due_passed" }, conditions: {}, actions: [{ kind: "add_tag", value: "late" }] },
];

const runs: Any[] = [
  { at: "2026-11-25T08:35:02", rule_id: "r-demo-merged", rule: "Merged PR closes the task", node_id: "task-sso", node_title: "SSO integration with Azure AD", trigger: "PR #158 merged", summary: "Merged PR closes the task on “SAML metadata endpoint”: set status done", action_id: "act-auto-1", error: null },
  { at: "2026-11-24T17:00:00", rule_id: "recurrence", rule: "Recurrence", node_id: "task-weekly-review", node_title: "Weekly review", trigger: "status → done", summary: "Next “Weekly review” due 2026-11-28T16:00", action_id: "act-auto-0", error: null },
];

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

/** A small subset of core/recurrence.rs, enough for the preview. */
function previewRepeat(rule: string, due: string | null) {
  const r = rule.trim().toLowerCase();
  const base = new Date(`${(due ?? "2026-11-25").slice(0, 10)}T12:00`);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  let m = /^every (\d+|other)? ?(day|week|month|year)s?$/.exec(r) ?? (/^(daily|weekly|monthly|yearly)$/.exec(r) ? [r, "1", r.replace("ly", "").replace("dai", "day")] : null);
  if (m) {
    const n = m[1] === "other" ? 2 : Number(m[1] ?? 1) || 1;
    const unit = m[2];
    const d = new Date(base);
    if (unit === "day") d.setDate(d.getDate() + n);
    if (unit === "week") d.setDate(d.getDate() + 7 * n);
    if (unit === "month") d.setMonth(d.getMonth() + n);
    if (unit === "year") d.setFullYear(d.getFullYear() + n);
    return { ok: true, description: `Every ${n === 1 ? unit : `${n} ${unit}s`}`, completion_based: false, next_due: iso(d), error: null };
  }
  m = /^every (\w+)$/.exec(r);
  const day = m ? DAYS.findIndex((x) => x.startsWith(m![1].slice(0, 3))) : -1;
  if (day >= 0) {
    const d = new Date(base);
    do d.setDate(d.getDate() + 1);
    while ((d.getDay() + 6) % 7 !== day);
    return { ok: true, description: `Every ${DAYS[day][0].toUpperCase()}${DAYS[day].slice(1)}`, completion_based: false, next_due: iso(d), error: null };
  }
  m = /^after completion (\d+) (day|week)s?$/.exec(r);
  if (m) {
    const d = new Date("2026-11-25T12:00");
    d.setDate(d.getDate() + Number(m[1]) * (m[2] === "week" ? 7 : 1));
    return { ok: true, description: `${m[1]} ${m[2]}s after completion`, completion_based: true, next_due: iso(d), error: null };
  }
  return { ok: false, description: null, completion_based: false, next_due: null, error: `\`repeat: ${rule}\` is not understood` };
}

function checklistOf(fx: Any, ref: string) {
  const id = Object.keys(fx.docs).find((k) => k === ref || fx.docs[k].context.node.title === ref);
  const body: string = id ? fx.docs[id].context.body : "";
  const items: Any[] = [];
  body.split("\n").forEach((line, i) => {
    const m = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (m) items.push({ index: items.length, text: m[2].trim(), done: m[1] !== " ", line: i + 1 });
  });
  return { id, body, items };
}

/** Returns `undefined` for commands it does not know. */
export function workMock(cmd: string, a: Any, fx: Any): unknown {
  switch (cmd) {
    case "checklist_items":
      return checklistOf(fx, a.reference).items;
    case "checklist_edit": {
      const { id, body, items } = checklistOf(fx, a.reference);
      if (!id) throw `not found: ${a.reference}`;
      const lines = body.split("\n");
      const op = a.op as Any;
      if (op.op === "toggle") {
        const it = items[op.index];
        lines[it.line - 1] = lines[it.line - 1].replace(/\[[ xX]\]/, it.done ? "[ ]" : "[x]");
      } else if (op.op === "add") {
        const last = items.at(-1);
        lines.splice(last ? last.line : lines.length, 0, `- [ ] ${op.text}`);
      } else if (op.op === "remove") lines.splice(items[op.index].line - 1, 1);
      fx.docs[id].context.body = lines.join("\n");
      const next = checklistOf(fx, id);
      const w = (fx.work as Any[]).find((x) => x.task.id === id);
      if (w) w.checklist = { done: next.items.filter((x: Any) => x.done).length, total: next.items.length };
      return { task: fx.docs[id].context.node, items: next.items, before: body };
    }
    case "parse_repeat":
      return previewRepeat(String(a.rule), a.due ?? null);
    case "list_automations":
      return { rules };
    case "save_automation": {
      const rule = { ...a.rule, id: a.rule.id || `r-${Date.now().toString(16).slice(-8)}` };
      const i = rules.findIndex((r) => r.id === rule.id);
      if (i >= 0) rules[i] = rule;
      else rules.push(rule);
      return rule;
    }
    case "delete_automation": {
      const i = rules.findIndex((r) => r.id === a.id);
      if (i < 0) throw `automation \`${a.id}\` not found`;
      return rules.splice(i, 1)[0];
    }
    case "automation_runs":
      return runs;
    case "github_create_issue":
      throw "Creating GitHub issues needs the desktop app";
    default:
      return undefined;
  }
}
