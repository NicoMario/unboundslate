// --- content --- Browser-preview mocks for the board actions (the real ones
// run in Rust). Clustering here groups by sticky colour; that is enough to
// show the preview. `?board=feedback` opens a synthetic feedback wall.
import type { CanvasDoc, CanvasNode } from "../lib/api";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const TOPICS: [string, string[]][] = [
  ["3", ["Invoice totals are confusing", "Discount codes fail at checkout", "Pricing page lacks a monthly plan", "Refund took three weeks", "Billing email arrives late", "Subscription price went up"]],
  ["5", ["Onboarding tutorial is too long", "Signup asks for too much", "Setup checklist helps a lot", "Welcome email is helpful", "Walkthrough skips the import"]],
  ["1", ["Dashboard loading is slow", "Search lag on big accounts", "Export times out", "App crash on save", "Reports take a minute to load", "Speed got worse in May"]],
  ["4", ["Support chat answers fast", "Ticket response time is long", "Helpdesk hotline unclear", "Escalation path unknown"]],
  ["6", ["Mobile app lacks offline mode", "Push notifications too noisy", "Tablet layout is cramped", "Android widget wanted"]],
];

export function feedbackWall(): CanvasDoc {
  const nodes: CanvasNode[] = [];
  let i = 0;
  // Shuffled across the wall, as after a silent brainstorm.
  const all = TOPICS.flatMap(([c, ts]) => ts.map((t) => ({ c, t })));
  const order = all.map((_, k) => (k * 7) % all.length);
  for (const k of order) {
    const { c, t } = all[k];
    nodes.push({ id: `s${i}`, type: "sticky", text: t, color: c, x: (i % 7) * 232 + ((i * 37) % 23), y: Math.floor(i / 7) * 232 + ((i * 53) % 29), width: 200, height: 200, author: ["Alex", "Sam", "Kim"][i % 3] });
    i++;
  }
  return { version: "1.0", title: "Feedback wall", nodes, edges: [] };
}

function clusterByColour(c: CanvasDoc, targets: string[]) {
  const t0 = performance.now();
  const stickies = c.nodes.filter((n) => n.type === "sticky" && n.text && !n.prompt && (!targets.length || targets.includes(n.id)));
  const groups = new Map<string, CanvasNode[]>();
  for (const s of stickies) groups.set(s.color ?? "", [...(groups.get(s.color ?? "") ?? []), s]);
  const right = Math.max(...c.nodes.map((n) => n.x + n.width));
  const top = Math.min(...c.nodes.map((n) => n.y));
  const label: Record<string, [string, string[]]> = {
    "3": ["Pricing · Invoice", ["pricing", "invoice", "billing"]],
    "5": ["Onboarding · Setup", ["onboarding", "setup", "signup"]],
    "1": ["Loading · Slow", ["loading", "slow", "speed"]],
    "4": ["Support · Response", ["support", "response", "ticket"]],
    "6": ["Mobile · Offline", ["mobile", "offline", "tablet"]],
  };
  let x = right + 160;
  const frames: CanvasNode[] = [];
  const moves: { id: string; x: number; y: number }[] = [];
  const out = [...groups].sort((a, b) => b[1].length - a[1].length).map(([col, m], gi) => {
    const cols = Math.ceil(Math.sqrt(m.length));
    const rows = Math.ceil(m.length / cols);
    const w = 64 + cols * 200 + (cols - 1) * 24;
    const h = 64 + rows * 200 + (rows - 1) * 24;
    const id = `cluster-${gi + 1}`;
    const [l, terms] = label[col] ?? [`Group ${gi + 1}`, []];
    frames.push({ id, type: "group", label: l, x, y: top, width: w, height: h, cluster: { terms, method: "lexical (TF-IDF + k-means)" } });
    m.forEach((s, i) => moves.push({ id: s.id, x: x + 32 + (i % cols) * 224, y: top + 32 + Math.floor(i / cols) * 224 }));
    x += w + 96;
    return { label: l, terms, members: m.map((s) => s.id), frame: id };
  });
  return { method: "lexical (TF-IDF + k-means)", groups: out, frames, moves, skipped: [], millis: Math.round(performance.now() - t0) + 4 };
}

export function contentMock(cmd: string, a: Any, params: URLSearchParams, boardOf: (path: string) => CanvasDoc | undefined, setBoard: (path: string, c: CanvasDoc) => void): unknown {
  switch (cmd) {
    case "get_board": {
      if (params.get("board") !== "feedback") return undefined;
      const g = globalThis as Any;
      g.__US_FEEDBACK__ ??= feedbackWall();
      g.__US_FEEDBACK_ID__ = a.reference;
      return { path: "boards/feedback-wall.canvas.json", id: a.reference, canvas: g.__US_FEEDBACK__, topology: { canvas_id: null, title: "Feedback wall", clusters: [], nodes: [], edges: [], mermaid: "flowchart LR", markdown: "" }, doc: null };
    }
    case "save_board":
      if (a.path === "boards/feedback-wall.canvas.json") {
        (globalThis as Any).__US_FEEDBACK__ = a.canvas;
        return { path: a.path, id: (globalThis as Any).__US_FEEDBACK_ID__, canvas: a.canvas, topology: { canvas_id: null, title: "Feedback wall", clusters: [], nodes: [], edges: [], mermaid: "flowchart LR", markdown: "" }, doc: null };
      }
      return undefined;
    case "board_cluster_plan": {
      const c = a.path === "boards/feedback-wall.canvas.json" ? (globalThis as Any).__US_FEEDBACK__ : boardOf(a.path);
      return clusterByColour(c, a.targets ?? []);
    }
    case "board_notes": {
      const c: CanvasDoc = (a.path === "boards/feedback-wall.canvas.json" ? (globalThis as Any).__US_FEEDBACK__ : boardOf(a.path)) ?? { version: "1.0", nodes: [], edges: [] };
      const stickies = c.nodes.filter((n) => n.type === "sticky" && n.text && !n.prompt && (!a.targets?.length || a.targets.includes(n.id)));
      const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const title = c.title ?? "Board";
      const result =
        a.kind === "backlog"
          ? { kind: a.kind, board: a.path, dry_run: a.dryRun, created: stickies.map((s) => ({ path: `tasks/${slug(s.text!)}.md`, title: s.text, source: s.id })), linked: stickies.length }
          : { kind: a.kind, board: a.path, dry_run: a.dryRun, created: [{ path: `notes/${slug(title)}-${a.kind}.md`, title: `${title} ${a.kind}` }], linked: a.kind === "checklist" ? stickies.length : 0, markdown: `# ${title} · ${a.kind}\n\n${stickies.slice(0, 8).map((s) => `- ${s.text}`).join("\n")}\n` };
      if (!a.dryRun && a.kind === "backlog") setBoard(a.path, { ...c, nodes: c.nodes.map((n) => (stickies.includes(n) ? { ...n, links: [{ kind: "task", id: `task-${n.id}`, path: `tasks/${slug(n.text!)}.md` }] } : n)) });
      return { result, action: a.dryRun ? null : { id: "act-content", summary: `Made ${result.created.length} notes from the board “${title}”` } };
    }
    case "board_summary":
      return "# Summary\n";
    case "board_templates":
      return (globalThis as Any).__US_TEMPLATES__ ?? [];
    case "save_board_template": {
      const g = globalThis as Any;
      const path = `templates/boards/${String(a.meta?.name ?? "template").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.canvas.json`;
      g.__US_TEMPLATES__ = [...(g.__US_TEMPLATES__ ?? []), { path, meta: a.meta, nodes: a.canvas.nodes, edges: a.canvas.edges }];
      return path;
    }
  }
  return undefined;
}
