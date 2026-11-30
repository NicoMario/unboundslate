import { describe, expect, it } from "vitest";
import {
  addContributions,
  applyGroups,
  causes,
  changed,
  contributions,
  newScript,
  publicExport,
  publicWall,
  snapshot,
  type Proposal,
} from "./workshop";
import type { CanvasDoc } from "../../lib/api";
import { castVote, sessions, startSession } from "./model";

function fixture() {
  const doc = addContributions(
    { version: "1", nodes: [], edges: [], workshopScript: newScript() },
    Array.from({ length: 12 }, (_, i) => "Beobachtung " + i).join("\n"),
  );
  const cards = contributions(doc);
  const p: Proposal = {
    source: "MCP · reviewer",
    kind: "group",
    rows: [
      { label: "Unterlagen", members: cards.slice(0, 6).map((n) => n.id) },
      { label: "Fristen", members: cards.slice(6).map((n) => n.id) },
    ],
    before: cards.map(snapshot),
  };
  return { doc, p };
}
describe("guided workshop", () => {
  it("leaves discarded proposals untouched and applies only reviewed objects after a human edit", () => {
    const { doc, p } = fixture();
    const edited = { ...doc, nodes: doc.nodes.map((n, i) => (i === 0 ? { ...n, text: "Menschliche Korrektur" } : n)) };
    expect(causes(edited).groups).toEqual([]);
    expect(changed(edited, p, doc.nodes[0].id)).toBe(true);
    expect(() => applyGroups(edited, p, p.rows)).toThrow();
    const next = applyGroups(edited, p, [{ ...p.rows[0], members: p.rows[0].members.slice(1) }]);
    expect(causes(next).groups[0].members).toEqual(p.rows[0].members.slice(1));
    expect(contributions(next)[0]).toEqual(edited.nodes[0]);
    expect(causes(next).loose.length).toBe(7);
  });
  it("keeps the same ballots and twelve original stickies across step revisits", () => {
    const { doc, p } = fixture();
    const grouped = applyGroups(doc, p, p.rows);
    const ids = causes(grouped).groups.map((g) => g.id);
    const v = startSession(
      grouped,
      { topic: "Priorisieren", votesPerPerson: 2, onlyStickies: false, anonymous: true, scope: [], causes: ids },
      "Moderation",
    );
    const first = castVote(v.doc, v.id, ids[0], "v1", 1)!;
    const second = castVote(first, v.id, ids[1], "v1", 1)!;
    const revisit: CanvasDoc = { ...second, workshopScript: { ...newScript(), current: "collect", vote: v.id } };
    expect(publicWall(revisit).groups.map((g) => g.votes)).toEqual([1, 1]);
    expect(sessions(revisit)).toHaveLength(1);
    expect(contributions(revisit)).toHaveLength(12);
  });
  it("projects no private notes, hidden stickies, rejected drafts or participant ballots into public exports", () => {
    const { doc, p } = fixture();
    const script = newScript();
    script.steps.forEach((s) => (s.notes = "PRIVATE-MARKER"));
    const d = {
      ...doc,
      workshopScript: script,
      outline: [{ notes: "PRIVATE-MARKER" }],
      workshopDraft: { owner: "PRIVATE-MARKER" },
      workshopProposal: p,
      nodes: [...doc.nodes, { ...doc.nodes[0], id: "hidden", text: "PRIVATE-MARKER", hidden: true }],
    };
    for (const output of [publicWall(d), publicExport(d)]) {
      expect(JSON.stringify(output)).not.toMatch(/PRIVATE-MARKER|reviewer/);
      expect(JSON.stringify(output)).toContain("Beobachtung 11");
    }
  });
});
