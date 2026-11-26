// --- github sync ---
import { describe, expect, it } from "vitest";
import { conflictToast, gitReportSummary, validRepoName, type GitSyncReport } from "./gitsync";

const report = (patch: Partial<GitSyncReport>): GitSyncReport => ({
  at: "2026-11-26T09:40:00+01:00",
  committed: [],
  received: [],
  merged: [],
  conflicts: [],
  pushed: 0,
  skipped_large: [],
  trashed: [],
  notes: [],
  ...patch,
});

describe("git sync", () => {
  it("summarises a run in one line", () => {
    expect(gitReportSummary(report({}))).toBe("Everything in sync");
    expect(gitReportSummary(report({ committed: ["a.md", "b.md"], pushed: 1, received: ["c.md"] }))).toBe("2 files committed · 1 commit pushed · 1 file received");
  });
  it("toasts conflicts only, naming the copy", () => {
    expect(conflictToast(report({}))).toBeNull();
    expect(conflictToast(null)).toBeNull();
    const one = conflictToast(report({ conflicts: [{ path: "notes/plan.md", kind: "content", copy_path: "notes/plan (conflict github 2026-11-26 0940).md", at: "", detail: "" }] }));
    expect(one).toContain("notes/plan (conflict github 2026-11-26 0940).md");
    expect(one).toContain("your version stays");
  });
  it("accepts GitHub repository names", () => {
    expect(validRepoName("unboundslate-research-notes")).toBe(true);
    expect(validRepoName("has space")).toBe(false);
    expect(validRepoName("..")).toBe(false);
    expect(validRepoName("")).toBe(false);
  });
});
