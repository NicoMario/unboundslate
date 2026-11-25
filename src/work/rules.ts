// Plain-language view of automation rules (the sentence a rule reads as)
// and the composer's text-to-action parsing. Pure, unit-tested.
import type { AutomationAction, AutomationRule, AutomationTrigger } from "../lib/api";
import { statusLabel } from "../lib/format";

export const TRIGGERS: { kind: AutomationTrigger["kind"]; label: string }[] = [
  { kind: "status_changed", label: "status changes to" },
  { kind: "task_created", label: "a task is created" },
  { kind: "due_passed", label: "the due date passes" },
  { kind: "pr_merged", label: "a linked PR is merged" },
  { kind: "issue_closed", label: "the GitHub issue is closed" },
];

export function triggerText(t: AutomationTrigger): string {
  if (t.kind === "status_changed") return t.to ? `status changes to ${statusLabel(t.to)}` : "status changes";
  return TRIGGERS.find((x) => x.kind === t.kind)?.label ?? t.kind;
}

export function actionText(a: AutomationAction): string {
  switch (a.kind) {
    case "set_status":
      return `set status ${statusLabel(a.value)}`;
    case "add_tag":
      return `add tag ${a.value}`;
    case "append_checklist":
      return `add checklist item “${a.text}”`;
    case "set_field":
      return `set ${a.field} to ${a.value === null ? "nothing" : String(a.value)}`;
    case "move_to_folder":
      return `move to ${a.folder}`;
    case "create_from_template":
      return `create “${a.title ?? "Follow-up: {{task}}"}” from ${a.template}`;
  }
}

export function conditionText(c: AutomationRule["conditions"]): string {
  const parts = [c.client && `client is ${c.client}`, c.tag && `tagged ${c.tag}`, c.type && `type is ${c.type}`].filter(Boolean);
  return parts.length ? `if ${parts.join(" and ")}` : "";
}

/** Turn the composer's action kind + text into an action. */
export function makeAction(kind: AutomationAction["kind"], text: string): AutomationAction | null {
  const v = text.trim();
  if (!v) return null;
  switch (kind) {
    case "set_status":
      return { kind, value: v.toLowerCase().replace(/[\s-]+/g, "_") };
    case "add_tag":
      return { kind, value: v.replace(/^#/, "") };
    case "append_checklist":
      return { kind, text: v };
    case "move_to_folder":
      return { kind, folder: v.replace(/^\/+|\/+$/g, "") };
    case "create_from_template": {
      const [template, title] = v.split("|").map((s) => s.trim());
      return { kind, template, title: title || null };
    }
    case "set_field": {
      const m = /^([^=:]+)[=:](.*)$/.exec(v);
      if (!m) return null;
      const raw = m[2].trim();
      const value = raw === "" ? null : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw === "true" ? true : raw === "false" ? false : raw;
      return { kind, field: m[1].trim(), value };
    }
  }
}

