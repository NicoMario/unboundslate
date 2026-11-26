// @vitest-environment jsdom
// Local acceptance run of the editor's byte fidelity against real vault
// copies. It never writes to the vaults and prints numbers only (no note
// content). Skipped unless US_FIDELITY_VAULTS lists one or more folders:
//
//   US_FIDELITY_VAULTS=/path/a:/path/b npx vitest run scripts/editor-fidelity.vault.test.ts
//
// Checks per note:
//   1. open → save without edits: the saved file equals the file on disk.
//   2. type one character in the middle top-level block: exactly one byte is
//      inserted (so nothing outside that block changes), and the saved text
//      parses back to the edited document.
import { describe, expect, test } from "vitest";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { baseExtensions, documentExtensions, joinFrontmatter, splitFrontmatter } from "../src/editor/schema";
import { parseWithSource } from "../src/editor/fidelity";

const roots = (process.env.US_FIDELITY_VAULTS ?? "").split(":").filter(Boolean);
const LEGACY = process.env.US_FIDELITY_LEGACY === "1";

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    if (f.startsWith(".")) return [];
    const p = join(d, f);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return [];
    if (st.isDirectory()) return walk(p);
    return st.isFile() && p.endsWith(".md") ? [p] : [];
  });
}

function makeEditor(body: string): Editor {
  return new Editor({
    extensions: LEGACY ? [...baseExtensions(), Markdown.configure({ indentation: { style: "space", size: 2 } })] : documentExtensions(),
    content: body,
    contentType: "markdown",
  });
}

function save(ed: Editor, frontmatter: string): string {
  // The pre-fidelity save path trimmed the body and added one newline.
  if (LEGACY) return frontmatter + ed.getMarkdown().replace(/\s+$/, "") + "\n";
  return joinFrontmatter(frontmatter, ed.getMarkdown());
}

/** Middle of the first plain text run (no link or code mark) of a textblock. */
function textMiddle(n: import("@tiptap/pm/model").Node, start: number): number | null {
  let at: number | null = null;
  n.forEach((c, o) => {
    if (at === null && c.isText && !c.marks.some((m) => m.type.name === "link" || m.type.name === "code"))
      at = start + o + Math.floor((c.text?.length ?? 0) / 2);
  });
  return at;
}

/** A text position in the middle of the middle top-level block, or null. */
function middlePosition(ed: Editor): { pos: number; index: number } | null {
  const all = textPositions(ed);
  return all.length ? all[Math.floor(all.length / 2)] : null;
}

/** One text position per top-level block that has editable text. */
function textPositions(ed: Editor): { pos: number; index: number }[] {
  const candidates: { pos: number; index: number }[] = [];
  ed.state.doc.forEach((child, offset, index) => {
    let best: number | null = null;
    if (child.isTextblock) {
      if (child.type.name !== "codeBlock") best = textMiddle(child, offset + 1);
    } else
      child.descendants((n, p) => {
        if (best !== null) return false;
        if (n.isTextblock) {
          if (n.type.name !== "codeBlock") best = textMiddle(n, offset + 1 + p + 1);
          return false;
        }
        return true;
      });
    if (best !== null) candidates.push({ pos: best, index });
  });
  return candidates;
}

/**
 * Inserts "x" at `at` in `ed`, checks, and puts the original state back (the
 * original node objects, so the source binding stays intact).
 * Returns [block-local, re-parses to the edited doc].
 */
function editOnce(ed: Editor, raw: string, at: { pos: number; index: number }): [boolean, boolean] {
  const { frontmatter } = splitFrontmatter(raw);
  const original = ed.state;
  const map = ed.storage.fidelity.map;
  let span: [number, number] | null = null;
  let child = 0;
  for (const u of map?.units ?? []) {
    if (at.index >= child && at.index < child + u.json.length) span = [frontmatter.length + u.start, frontmatter.length + u.end];
    child += u.json.length;
  }
  ed.view.dispatch(ed.state.tr.insertText("x", at.pos));
  const edited = save(ed, frontmatter);
  let p = 0;
  while (p < raw.length && raw[p] === edited[p]) p++;
  let s = 0;
  while (s < raw.length - p && s < edited.length - p && raw[raw.length - 1 - s] === edited[edited.length - 1 - s]) s++;
  const local = !!span && p >= span[0] && raw.length - s <= span[1];
  const reparsed = ed.schema.nodeFromJSON(ed.markdown!.parse(splitFrontmatter(edited).body));
  const same = reparsed.eq(ed.state.doc);
  ed.view.updateState(original);
  return [local, same];
}

describe.skipIf(!roots.length || process.env.US_FIDELITY_ALL !== "1")("every block of every real note", () => {
  test("one-character edit in each block", () => {
    const report: Record<string, unknown> = {};
    for (const root of roots) {
      const r = { notes: 0, edits: 0, local: 0, sameDoc: 0, leaks: [] as string[], wrong: [] as string[] };
      for (const file of walk(root)) {
        r.notes++;
        const raw = readFileSync(file, "utf8");
        const ed = makeEditor(splitFrontmatter(raw).body);
        ed.getMarkdown(); // binds the source map to the initial document
        const positions = textPositions(ed);
        for (const at of positions) {
          const [local, same] = editOnce(ed, raw, at);
          r.edits++;
          if (local) r.local++;
          else if (r.leaks.length < 40) r.leaks.push(`${file.slice(root.length)} #${at.index}`);
          if (same) r.sameDoc++;
          else if (r.wrong.length < 40) r.wrong.push(`${file.slice(root.length)} #${at.index}`);
        }
        ed.destroy();
      }
      report[root] = r;
    }
    const out = process.env.US_FIDELITY_REPORT;
    if (out) writeFileSync(out.replace(/\.json$/, "-all.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(Object.fromEntries(Object.entries(report).map(([k, v]) => [k.split("/").slice(-1)[0], { ...(v as object), leaks: undefined, wrong: undefined }]))));
    for (const v of Object.values(report)) {
      const r = v as { edits: number; local: number; sameDoc: number };
      expect(r.local).toBe(r.edits);
      expect(r.sameDoc).toBe(r.edits);
    }
  }, 3_600_000);
});

describe.skipIf(!roots.length)("real vault fidelity", () => {
  test("open/save and one-character edits", () => {
    const report: Record<string, unknown> = {};
    for (const root of roots) {
      const files = walk(root);
      const r = { notes: files.length, unchanged: 0, changedNoop: 0, editByteExact: 0, editLocal: 0, editLeaks: 0, editSkipped: 0, editWrongDoc: 0, patched: 0, direct: 0, fallback: 0, lossy: 0, noopExamples: [] as string[], leakExamples: [] as string[], wrongExamples: [] as string[] };
      for (const file of files) {
        const name = file.slice(root.length);
        const raw = readFileSync(file, "utf8");
        const { frontmatter, body } = splitFrontmatter(raw);
        const ed = makeEditor(body);
        if (save(ed, frontmatter) === raw) r.unchanged++;
        else {
          r.changedNoop++;
          if (r.noopExamples.length < 60) r.noopExamples.push(name);
        }
        const mid = middlePosition(ed);
        if (mid === null) {
          r.editSkipped++;
          ed.destroy();
          continue;
        }
        // The original source span of the edited top-level block.
        const map = parseWithSource(ed.markdown!, body).map;
        let span: [number, number] | null = null;
        if (map) {
          let child = 0;
          for (const u of map.units) {
            if (mid.index >= child && mid.index < child + u.json.length) span = [frontmatter.length + u.start, frontmatter.length + u.end];
            child += u.json.length;
          }
        }
        ed.view.dispatch(ed.state.tr.insertText("x", mid.pos));
        const edited = save(ed, frontmatter);
        let p = 0;
        while (p < raw.length && p < edited.length && raw[p] === edited[p]) p++;
        let s = 0;
        while (s < raw.length - p && s < edited.length - p && raw[raw.length - 1 - s] === edited[edited.length - 1 - s]) s++;
        const removed = raw.length - p - s;
        const added = edited.length - p - s;
        if (removed === 0 && added === 1) r.editByteExact++;
        // Only that block's bytes differ: the changed range lies inside its original span.
        if (span && p >= span[0] && raw.length - s <= span[1]) r.editLocal++;
        else {
          r.editLeaks++;
          if (r.leakExamples.length < 60) r.leakExamples.push(`${name} (-${removed} +${added})`);
        }
        const check = makeEditor(splitFrontmatter(edited).body);
        if (JSON.stringify(check.state.doc.toJSON()) !== JSON.stringify(ed.state.doc.toJSON())) {
          r.editWrongDoc++;
          if (r.wrongExamples.length < 60) r.wrongExamples.push(name);
        }
        if (!LEGACY) {
          const st = ed.storage.fidelity.stats;
          r.patched += st.patched;
          r.direct += st.direct;
          r.fallback += st.fallback;
          r.lossy += st.lossy;
        }
        check.destroy();
        ed.destroy();
      }
      report[root] = r;
    }
    const out = process.env.US_FIDELITY_REPORT;
    if (out) writeFileSync(out, JSON.stringify(report, null, 2));
    const summary = Object.fromEntries(
      Object.entries(report).map(([k, v]) => {
        const { noopExamples: _a, leakExamples: _b, wrongExamples: _c, ...rest } = v as Record<string, unknown>;
        return [k.split("/").slice(-1)[0], rest];
      }),
    );
    console.log(JSON.stringify(summary, null, 2));
    if (!LEGACY)
      for (const v of Object.values(report)) {
        const r = v as { changedNoop: number; editLeaks: number; editWrongDoc: number };
        expect(r.changedNoop).toBe(0);
        expect(r.editLeaks).toBe(0);
        expect(r.editWrongDoc).toBe(0);
      }
  }, 1_200_000);
});
