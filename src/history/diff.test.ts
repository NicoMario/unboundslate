// --- history ---
import { describe, expect, it } from "vitest";
import { diffSeq, diffText } from "./diff";
import { diffBoards } from "./boardDiff";

/** Apply the ops to `a` and check they rebuild `b`. */
function rebuild(a: number[], b: number[]) {
  const ops = diffSeq(a, b);
  const out: number[] = [];
  for (const o of ops) {
    if (o.kind === "equal") out.push(...a.slice(o.a0, o.a1));
    if (o.kind === "ins") out.push(...b.slice(o.b0, o.b1));
  }
  return { out, ops };
}

export function bigNote(lines = 5000, seed = 7): string {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const words = ["Acme", "Globex", "budget", "approved", "rollout", "SSO", "decision", "review", "the", "and", "for", "Nordlicht", "pilot", "contract", "timeline"];
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    if (i % 40 === 0) out.push(`## Section ${i / 40}`);
    else if (i % 7 === 0) out.push("");
    else out.push(`- ${Array.from({ length: 14 }, () => words[Math.floor(rnd() * words.length)]).join(" ")} (${i})`);
  }
  return out.join("\n");
}

describe("diffSeq", () => {
  it("rebuilds the target for random sequences", () => {
    let s = 1;
    const rnd = (n: number) => ((s = (s * 48271) % 2147483647) % n);
    for (let t = 0; t < 200; t++) {
      const a = Array.from({ length: rnd(40) }, () => rnd(5));
      const b = Array.from({ length: rnd(40) }, () => rnd(5));
      expect(rebuild(a, b).out).toEqual(b);
    }
  });
  it("is minimal on a simple case", () => {
    const { ops } = rebuild([1, 2, 3, 4], [1, 3, 4, 5]);
    expect(ops.filter((o) => o.kind !== "equal").reduce((n, o) => n + (o.a1 - o.a0) + (o.b1 - o.b0), 0)).toBe(2);
  });
});

describe("diffText", () => {
  it("marks changed words inside changed lines", () => {
    const d = diffText("# Plan\n\nThe budget is approved for Q1.\nEnd", "# Plan\n\nThe budget is finally approved for Q2.\nEnd");
    expect(d.added).toBe(1);
    expect(d.removed).toBe(1);
    const del = d.hunks[0].lines.find((l) => l.type === "del")!;
    const ins = d.hunks[0].lines.find((l) => l.type === "ins")!;
    expect(del.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Q1"]);
    expect(ins.parts.filter((p) => p.mark).map((p) => p.text.trim())).toEqual(["finally", "Q2"]);
    expect(ins.parts.map((p) => p.text).join("")).toBe("The budget is finally approved for Q2.");
  });
  it("hides unchanged lines between hunks", () => {
    const a = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
    const b = a.replace("line 10\n", "line ten\n").replace("line 90\n", "line ninety\n");
    const d = diffText(a, b, 3);
    expect(d.hunks).toHaveLength(2);
    expect(d.hunks[0].skipped).toBe(7);
    expect(d.hunks[1].skipped).toBe(73);
    expect(d.tail).toBe(6);
    expect(diffText(a, a).identical).toBe(true);
  });
  it("diffs a 5,000-line note in well under 100 ms", () => {
    const a = bigNote();
    const lines = a.split("\n");
    for (let i = 13; i < lines.length; i += 125) lines[i] = lines[i].replace("budget", "revised budget");
    lines.splice(2500, 0, "- a new line in the middle");
    const b = lines.join("\n");
    diffText(a, b); // warm up
    const times: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t = performance.now();
      const d = diffText(a, b);
      times.push(performance.now() - t);
      expect(d.added).toBeGreaterThan(20);
    }
    times.sort((x, y) => x - y);
    console.log(`diff of a 5,000-line note (${(a.length / 1024).toFixed(0)} KB, ${b.split("\n").length} lines): median ${times[2].toFixed(1)} ms, max ${times[4].toFixed(1)} ms`);
    expect(times[2]).toBeLessThan(100);
  });
  it("stays fast when everything changed", () => {
    const a = bigNote(5000, 1);
    const b = bigNote(5000, 2);
    const t = performance.now();
    diffText(a, b);
    const ms = performance.now() - t;
    console.log(`diff of two unrelated 5,000-line notes: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1500);
  });
});

describe("diffBoards", () => {
  it("lists items and connections in words", () => {
    const a = JSON.stringify({ nodes: [{ id: "a", type: "text", text: "Kickoff", x: 0, y: 0, width: 200, height: 100 }, { id: "b", type: "text", text: "Pilot", x: 300, y: 0, width: 200, height: 100 }], edges: [{ id: "e1", fromNode: "a", toNode: "b" }] });
    const b = JSON.stringify({ nodes: [{ id: "a", type: "text", text: "Kickoff with Globex", x: 40, y: 0, width: 200, height: 100, color: "4" }, { id: "c", type: "text", text: "Rollout", x: 600, y: 0, width: 200, height: 100 }], edges: [] });
    const d = diffBoards(a, b)!;
    expect(d.counts).toEqual({ added: 1, removed: 2, changed: 1 });
    const changed = d.changes.find((c) => c.kind === "changed")!;
    expect(changed.details.map((x) => x.field)).toEqual(["moved", "text", "color"]);
    expect(d.changes.find((c) => c.what === "connection")!.label).toBe("Kickoff with Globex → Pilot");
    expect(diffBoards("not json", b)).toBeNull();
  });
});
