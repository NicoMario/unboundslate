import { expect, test } from "vitest";
import { pageUrl, parsePageLink, resolveVault } from "./pageLinks";

test("round trips filenames, sections, spaces and reserved characters", () => {
  const page = { vault: "Workshop", file: "Notes/Café #1 & plan.md", heading: "Review & decide" };
  expect(parsePageLink(pageUrl(page.vault, page.file, page.heading))).toEqual(page);
  expect(parsePageLink("obsidian://open?vault=Workshop&file=Notes%2FPlan%23Review").heading).toBe("Review");
});

test("only opens a page in one previously opened vault", () => {
  const page = parsePageLink(pageUrl("Workshop", "Plan.md"));
  expect(() => resolveVault(page, [])).toThrow();
  expect(() => resolveVault(page, [{ name: "Workshop", path: "one" }, { name: "Workshop", path: "two" }])).toThrow();
  for (const file of ["../Plan", "/Plans/Plan", ".git/config", "C:\\Plans"]) {
    expect(() => parsePageLink(pageUrl("Workshop", file))).toThrow();
  }
  expect(() => parsePageLink("obsidian://new?vault=Workshop&file=Plan")).toThrow();
});
