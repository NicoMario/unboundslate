// In-memory counterparts of the desktop IPC for a guided workshop.
import { endSession } from "../board/facilitation/model";
import { causes, scriptOf, type Results } from "../board/facilitation/workshop";
import type { CanvasDoc } from "../lib/api";
type Any = Record<string, any>;

export function guidedMock(cmd: string, a: Any, fx: Any): unknown {
  if (cmd === "create_board") {
    const id = crypto.randomUUID(),
      path = "boards/" + id + ".canvas.json";
    const n = { id, path, title: a.title, client: a.client, kind: "canvas", node_type: "canvas", tags: [] };
    const topology = { canvas_id: id, title: a.title, clusters: [], nodes: [], edges: [], mermaid: "flowchart LR", markdown: "" };
    fx.nodes.push(n);
    fx.docs[id] = { context: { node: n, canvas_topology: topology } };
    return ((fx.boards ??= {})[id] = {
      id,
      path,
      canvas: { version: "1.0", id, title: a.title, client: a.client, nodes: [], edges: [] },
      topology,
      doc: null,
    });
  }
  if (!["board_cluster_plan", "workshop_review", "workshop_finish"].includes(cmd)) return undefined;
  const board = Object.values(fx.boards ?? {}).find((b) => (b as Any).path === a.path) as Any | undefined;
  if (!board || !scriptOf(board.canvas)) return undefined;
  const doc = board.canvas as CanvasDoc;
  if (cmd === "board_cluster_plan") {
    const rows = new Map<string, string[]>();
    for (const n of doc.nodes.filter((n) => a.targets.includes(n.id))) {
      const label = n.text!.trim().split(/[\s:]+/)[0];
      rows.set(label, [...(rows.get(label) ?? []), n.id]);
    }
    return {
      method: "Preview · erstes Wort",
      groups: [...rows].map(([label, members]) => ({ label, members })),
      frames: [],
      moves: [],
      skipped: [],
      millis: 0,
    };
  }
  if (cmd === "workshop_review") {
    if (JSON.stringify(doc) !== JSON.stringify(a.base)) throw Error("Die Wand wurde geändert.");
    board.canvas = structuredClone(a.next);
    return board;
  }
  if (doc.workshopResults) return doc.workshopResults;
  const groups = causes(doc).groups;
  const record = (kind: string) => {
    const s = a.input[kind],
      g = groups.find((g) => g.id === s.cause);
    if (!g || g.label !== s.label || JSON.stringify(g.members) !== JSON.stringify(s.sources)) throw Error("Ursache geändert.");
    return {
      id: board.id + "-" + kind,
      path: (kind === "task" ? "tasks/" : "notes/") + s.title + ".md",
      title: s.title,
      cause: s.cause,
      sources: g.members,
    };
  };
  const result: Results = { decision: record("decision"), task: record("task"), owner: a.input.owner };
  if (a.dryRun) return result;
  const script = scriptOf(doc)!;
  const next = structuredClone(script.vote ? endSession(doc,script.vote) : doc);
  next.workshopScript = {...script,endsAt:null};
  for (const k of ["decision", "task"] as const) {
    const r = result[k],
      task = k === "task";
    const n = {
      ...fx.nodes[0],
      id: r.id,
      path: r.path,
      title: r.title,
      kind: "markdown",
      node_type: task ? "task" : "note",
      client: doc.client,
      status: task ? "todo" : null,
      tags: [k, "workshop"],
    };
    const body = [
      "# " + r.title,
      "[[ " + doc.title + " ]]",
      "## Ursprungsbeiträge",
      ...r.sources.map((id) => "- " + doc.nodes.find((n) => n.id === id)?.text + " — [[" + board.path + "#^" + id + "]]"),
    ].join("\n\n");
    const fm = { id: n.id, title: n.title, type: n.node_type, ...(task ? { assignee: result.owner, status: n.status } : {}) };
    fx.nodes.push(n);
    fx.docs[n.id] = {
      raw: body,
      context: {
        node: n,
        frontmatter: fm,
        body,
        backlinks: [],
        outgoing: [],
        related: [],
        open_blockers: [],
        transclusions: [],
        unlinked_mentions: [],
      },
    };
    if (task)
      fx.work.push({
        ...fx.work[0],
        task: n,
        done: false,
        fields: fm,
        assignee: result.owner,
        blocked_by: [],
        blocks: [],
        schedule: null,
        github_prs: [],
        checklist: null,
        parent: null,
      });
    next.nodes.push({
      id: crypto.randomUUID(),
      type: "node_card",
      node_ref: n.id,
      text: n.title,
      x: Math.max(...doc.nodes.map((n) => n.x + n.width)) + 80,
      y: task ? 170 : 0,
      width: 340,
      height: 142,
    });
    for (const node of next.nodes.filter((n) => r.sources.includes(n.id)))
      node.links = [...(node.links ?? []), { kind: k, id: r.id, path: r.path }];
  }
  board.canvas = { ...next, workshopResults: result };
  return result;
}
