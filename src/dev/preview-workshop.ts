// --- C1-facilitation --- a synthetic client workshop board for the preview
// (`preview.html?screen=canvas&board=workshop`): five frames as the steps of
// a 60-minute session, stickies by invented people (Acme / Globex), an
// outline with notes and a hidden step, and an ended voting session.
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const S = (id: string, text: string, x: number, y: number, color: string, author: string, extra: Any = {}) => ({ id, type: "sticky", text, x, y, width: 200, height: 200, color, author, ...extra });

export function workshopBoard(path: string, id: string, opts: { live?: boolean } = {}): Any {
  const nodes = [
    { id: "f-welcome", type: "group", label: "Welcome and goals", x: 0, y: 0, width: 960, height: 560 },
    { id: "f-problem", type: "group", label: "Frame the problem", x: 1080, y: 0, width: 960, height: 560 },
    { id: "f-ideas", type: "group", label: "Ideas: onboarding in 2027", x: 0, y: 680, width: 1440, height: 640 },
    { id: "f-cluster", type: "group", label: "Themes", x: 1560, y: 680, width: 960, height: 640 },
    { id: "f-next", type: "group", label: "Next steps", x: 0, y: 1440, width: 960, height: 560 },
    { id: "t-goal", type: "text", text: "# Acme × Globex onboarding workshop\nToday: one shared picture, three ideas to try in Q1.", x: 64, y: 72, width: 820, height: 140 },
    S("w1", "Introductions: name, role, one word for today", 64, 280, "3", "Alex Morgan"),
    S("w2", "Agenda: 60 minutes, five steps", 296, 280, "5", "Alex Morgan"),
    S("w3", "Ground rules: one idea per sticky", 528, 280, "4", "Alex Morgan"),
    S("p1", "New customers wait 9 days for their first report", 1144, 96, "1", "Sam Rivera"),
    S("p2", "Three tools, no single owner", 1376, 96, "2", "Jordan Lee"),
    S("p3", "Support answers the same five questions", 1608, 96, "1", "Sam Rivera"),
    S("i1", "Guided setup in the first session", 64, 776, "3", "Jordan Lee"),
    S("i2", "Self-service report templates", 296, 776, "3", "Sam Rivera"),
    S("i3", "One onboarding owner per account", 528, 776, "2", "Priya Shah"),
    S("i4", "Weekly office hours", 760, 776, "5", "Alex Morgan"),
    S("i5", "Sample data on day one", 992, 776, "4", "Priya Shah"),
    S("i6", "Short videos inside the app", 1224, 776, "6", "Jordan Lee"),
    S("i7", "Checklist the customer can see", 64, 1024, "3", "Sam Rivera"),
    S("i8", "Fewer fields at sign-up", 296, 1024, "4", "Priya Shah"),
    S("i9", "Ask about goals before setup", 528, 1024, "1", "Alex Morgan", { hidden: true }),
    S("i10", "Pair new admins with a buddy", 760, 1024, "5", "Jordan Lee", { hidden: true }),
    S("c1", "Faster first value", 1624, 776, "3", "Alex Morgan"),
    S("c2", "Clear ownership", 1856, 776, "2", "Alex Morgan"),
    S("n1", "Pilot guided setup with two customers", 64, 1536, "4", "Priya Shah"),
  ];
  const canvas: Any = {
    version: "1.0",
    id: "acme-onboarding-workshop",
    title: "Onboarding workshop",
    client: "acme-corp",
    nodes,
    edges: [],
    outline: [
      { frame: "f-welcome", notes: "Welcome everyone, 5 min.\nGoal: three ideas to try in Q1." },
      { frame: "f-problem", notes: "Ask Sam for the 9-day number first." },
      { frame: "f-ideas", notes: "Private mode on, timer 10 min.\nOne idea per sticky; quantity first." },
      { frame: "f-cluster", notes: "Cluster in pairs, then vote: 3 votes each.", hidden: true },
      { frame: "f-next" },
    ],
    votingSessions: [
      {
        id: "vote-1",
        topic: "Which problem hurts most?",
        votesPerPerson: 2,
        scope: ["f-problem"],
        anonymous: true,
        onlyStickies: true,
        startedAt: "2026-11-26T09:20:00",
        endedAt: "2026-11-26T09:24:00",
        by: "Alex Morgan",
        votes: { p1: { v1: 1, v2: 1, v3: 2 }, p2: { v1: 1, v4: 1 }, p3: { v2: 1, v4: 1 } },
        results: [
          { node: "p1", label: "New customers wait 9 days for their first report", votes: 4, voters: 3 },
          { node: "p2", label: "Three tools, no single owner", votes: 2, voters: 2 },
          { node: "p3", label: "Support answers the same five questions", votes: 2, voters: 2 },
        ],
      },
    ],
  };
  if (opts.live)
    canvas.votingSessions.push({
      id: "vote-2",
      topic: "What should we try first?",
      votesPerPerson: 3,
      scope: ["f-ideas"],
      anonymous: true,
      onlyStickies: true,
      startedAt: "2026-11-26T09:48:00",
      by: "Alex Morgan",
      votes: { i1: { v1: 1, v2: 1 }, i5: { v2: 2 }, i3: { v3: 1 } },
    });
  const topology = { canvas_id: canvas.id, title: canvas.title, client: canvas.client, clusters: [], nodes: [], edges: [], mermaid: "flowchart LR", markdown: "" };
  return { path, id, canvas, topology, doc: null };
}
