// Unit tests for the machine-checked project rules (scripts/ci/rules.mjs).
// A rule that cries wolf costs every contributor time, so the false-positive
// cases matter as much as the hits.
import { describe, expect, it } from "vitest";
import { lineProblems, outsideComments, sizeLabel, titleProblems } from "./rules.mjs";

const rules = (file, text) => lineProblems(file, text).map((p) => p.rule);
const cp = (n) => String.fromCharCode(n);

describe("lineProblems", () => {
  it("accepts synthetic data and common look-alikes", () => {
    for (const text of [
      'const owner = "alex.morgan@slatehouse.example";',
      "ssh: git@github.com:acme/notes.git",
      'remote = "https://x-access-token:abc@github.com/acme/notes.git"',
      "icon: 128x128@2x.png",
      'import x from "@tauri-apps/api";',
      'home = Path::new("/Users/alex/Library");',
      "C:\\Users\\alex\\Dropbox",
      "see https://www.businesswire.com/news/home/20241008/en",
      'key = "AKIAIOSFODNN7EXAMPLE"',
      "calendar: team@group.calendar.google.com",
      "TMP is C:\\Users\\RUNNER~1\\AppData",
      "fixture-1@example.invalid",
    ])
      expect(rules("src/x.ts", text), text).toEqual([]);
  });

  it("finds real addresses and personal home paths", () => {
    expect(rules("docs/a.md", "Mail me at jane.doe@gmail.com")).toEqual(["private-data"]); // guard:allow fixture for the rule under test
    expect(rules("src/a.ts", 'const v = "/Users/jdoe/Vaults/Work";')).toEqual(["private-data"]); // guard:allow fixture for the rule under test
    expect(rules("src/a.ts", 'const v = "C:\\\\Users\\\\jdoe\\\\Vault";')).toEqual(["private-data"]); // guard:allow fixture for the rule under test
    expect(rules("src/a.ts", "path: /home/jdoe/notes")).toEqual(["private-data"]); // guard:allow fixture for the rule under test
  });

  it("finds secrets", () => {
    expect(rules("src/a.ts", `token = "ghp_${"a".repeat(36)}"`)).toEqual(["secret"]);
    expect(rules("src/a.ts", `key = "sk-ant-${"b".repeat(30)}"`)).toEqual(["secret"]);
    expect(rules("src/a.ts", "-----BEGIN OPENSSH PRIVATE KEY-----")).toEqual(["secret"]); // guard:allow fixture for the rule under test
    expect(rules("src/a.ts", `aws = "AKIA${"Q".repeat(16)}"`)).toEqual(["secret"]);
  });

  it("finds Trojan Source characters and conflict markers", () => {
    expect(rules("src/a.ts", `const ok = true; ${cp(0x202e)}// reversed`)).toEqual(["bidi-control"]);
    expect(rules("src/a.ts", "<<<<<<< HEAD")).toEqual(["conflict-marker"]);
    expect(rules("src/a.ts", ">>>>>>> feature")).toEqual(["conflict-marker"]);
    expect(rules("src/a.ts", "=======")).toEqual(["conflict-marker"]);
    expect(rules("docs/a.md", "====== heading underline")).toEqual([]);
  });

  it("forbids tldraw and Playwright as dependencies", () => {
    expect(rules("package.json", '    "tldraw": "^3.0.0",')).toEqual(["forbidden-dependency"]);
    expect(rules("package.json", '    "@playwright/test": "^1.50.0",')).toEqual(["forbidden-dependency"]);
    expect(rules("docs/research/tldraw.md", "tldraw is a whiteboard SDK")).toEqual([]);
  });

  it("honours the guard:allow marker", () => {
    expect(rules("src/a.ts", `const fake = "ghp_${"a".repeat(36)}"; // guard:allow test fixture for the scanner`)).toEqual([]);
  });
});

describe("titleProblems", () => {
  it("accepts the project's commit style", () => {
    for (const t of [
      "Canvas: snap sticky notes to the grid",
      "Brand: introduce a repository cover from the U-Node kit",
      "Integrate Canvas workshops, process drawing and Work planning",
      "CI/CD: one required check for every pull request",
      "Deps: bump vite from 7.2.0 to 7.3.1",
      'Revert "Canvas: snap sticky notes to the grid and keep them there while zooming"',
    ])
      expect(titleProblems(t), t).toEqual([]);
  });

  it("explains what is wrong", () => {
    expect(titleProblems("Update README.md")).toHaveLength(1);
    expect(titleProblems("feat: add grid")).toHaveLength(1);
    expect(titleProblems("fix(canvas): grid")).toHaveLength(1);
    expect(titleProblems("WIP: Canvas grid")).toHaveLength(1);
    expect(titleProblems("add a grid to the canvas")).toHaveLength(1);
    expect(titleProblems("Canvas: snap sticky notes to the grid.")).toHaveLength(1);
    expect(titleProblems("Fix")).toHaveLength(1);
    expect(titleProblems(`Canvas: ${"x".repeat(80)}`)).toHaveLength(1);
  });
});

describe("sizeLabel", () => {
  it("buckets changed lines", () => {
    expect([0, 9, 10, 49, 50, 199, 200, 499, 500].map(sizeLabel)).toEqual([
      "size: XS",
      "size: XS",
      "size: S",
      "size: S",
      "size: M",
      "size: M",
      "size: L",
      "size: L",
      "size: XL",
    ]);
  });
});

describe("outsideComments", () => {
  it("keeps only the answer around template hints", () => {
    expect(outsideComments("<!-- none / which tool and for what -->").trim()).toBe("");
    expect(outsideComments("<!-- hint --> Claude Code for the tests").trim()).toBe("Claude Code for the tests");
    expect(outsideComments("none <!-- hint -->").trim()).toBe("none");
    expect(outsideComments("Copilot <!-- unclosed").trim()).toBe("Copilot");
    expect(outsideComments("a <!-- x --> b <!-- y --> c")).toBe("a  b  c");
  });
});
