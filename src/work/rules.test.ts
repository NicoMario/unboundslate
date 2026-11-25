import { describe, expect, test } from "vitest";
import { actionText, conditionText, makeAction, triggerText } from "./rules";

describe("automation rules in words", () => {
  test("composer text becomes typed actions", () => {
    expect(makeAction("set_status", "In Progress")).toEqual({ kind: "set_status", value: "in_progress" });
    expect(makeAction("add_tag", "#shipped")).toEqual({ kind: "add_tag", value: "shipped" });
    expect(makeAction("set_field", "story_points = 3")).toEqual({ kind: "set_field", field: "story_points", value: 3 });
    expect(makeAction("set_field", "assignee: dana")).toEqual({ kind: "set_field", field: "assignee", value: "dana" });
    expect(makeAction("set_field", "assignee =")).toEqual({ kind: "set_field", field: "assignee", value: null });
    expect(makeAction("set_field", "no equals sign")).toBeNull();
    expect(makeAction("move_to_folder", "/archive/2026/")).toEqual({ kind: "move_to_folder", folder: "archive/2026" });
    expect(makeAction("create_from_template", "Decision record | Decide {{task}}")).toEqual({ kind: "create_from_template", template: "Decision record", title: "Decide {{task}}" });
    expect(makeAction("append_checklist", "  ")).toBeNull();
  });

  test("rules read as one sentence", () => {
    expect(triggerText({ kind: "status_changed", to: "in_progress" })).toBe("status changes to In progress");
    expect(triggerText({ kind: "pr_merged" })).toBe("a linked PR is merged");
    expect(actionText({ kind: "append_checklist", text: "Release note" })).toBe("add checklist item “Release note”");
    expect(actionText({ kind: "set_field", field: "assignee", value: null })).toBe("set assignee to nothing");
    expect(conditionText({ client: "Acme Corp", tag: "bug" })).toBe("if client is Acme Corp and tagged bug");
    expect(conditionText({})).toBe("");
  });
});
