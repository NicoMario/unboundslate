// --- history --- The shared re-anchoring cases (also run by core/comments.rs).
import { describe, expect, it } from "vitest";
import cases from "../../src-tauri/tests/anchor-cases.json";
import { locate, makeAnchor } from "./anchor";

function marked(s: string): { text: string; range: [number, number] | null } {
  const a = s.indexOf("«");
  const b = s.indexOf("»");
  const text = s.replace(/[«»]/g, "");
  return { text, range: a >= 0 && b > a ? [a, b - 1] : null };
}

describe("comment anchors", () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      const before = marked(c.before);
      const anchor = makeAnchor(before.text, before.range![0], before.range![1]);
      const after = marked(c.after);
      const m = locate(after.text, anchor);
      if (c.expect === "orphaned") {
        expect(m).toBeNull();
        return;
      }
      expect(m).not.toBeNull();
      expect(m!.exact).toBe(c.expect === "exact");
      expect([m!.start, m!.end]).toEqual(after.range);
    });
  }
});
