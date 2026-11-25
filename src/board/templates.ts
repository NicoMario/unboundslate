// Ready-made boards: frames, stickies, shapes, tables and connectors placed
// around an origin. Every frame carries `template` so agents know what the
// areas mean ("SWOT · Threats"), not just where they are.
import type { CanvasEdge, CanvasNode } from "../lib/api";

export interface TemplateResult {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface Template {
  id: string;
  name: string;
  description: string;
  build: (x: number, y: number, id: (prefix: string) => string) => TemplateResult;
}

type B = { nodes: CanvasNode[]; edges: CanvasEdge[]; id: (p: string) => string; template: string };

function frame(b: B, label: string, x: number, y: number, w: number, h: number, color?: string): string {
  const id = b.id("frame");
  b.nodes.push({ id, type: "group", label, x, y, width: w, height: h, color, template: b.template });
  return id;
}
function sticky(b: B, text: string, x: number, y: number, color = "3", w = 200, h = 136): string {
  const id = b.id("sticky");
  b.nodes.push({ id, type: "sticky", text, x, y, width: w, height: h, color });
  return id;
}
function text(b: B, t: string, x: number, y: number, w = 320, h = 56, fontSize?: number): string {
  const id = b.id("text");
  b.nodes.push({ id, type: "text", text: t, x, y, width: w, height: h, style: fontSize ? { fontSize } : undefined });
  return id;
}
function shape(b: B, kind: string, t: string, x: number, y: number, w = 192, h = 88, color?: string): string {
  const id = b.id("shape");
  b.nodes.push({ id, type: "shape", shape: kind, text: t, x, y, width: w, height: h, color });
  return id;
}
function link(b: B, from: string, to: string, label?: string, fromSide?: CanvasEdge["fromSide"], toSide?: CanvasEdge["toSide"]): void {
  // Process charts use right-angled connectors; mind maps stay curved.
  b.edges.push({ id: b.id("edge"), fromNode: from, toNode: to, label, fromSide, toSide, style: b.template === "Brainstorm" ? undefined : { route: "elbow" } });
}
function make(template: string, id: (p: string) => string, fill: (b: B) => void): TemplateResult {
  const b: B = { nodes: [], edges: [], id, template };
  fill(b);
  return { nodes: b.nodes, edges: b.edges };
}

function columns(template: string, labels: string[], colors: string[], hint: string[]) {
  return (x: number, y: number, id: (p: string) => string) =>
    make(template, id, (b) => {
      labels.forEach((l, i) => {
        const fx = x + i * 344;
        frame(b, l, fx, y, 320, 640, colors[i]);
        if (hint[i]) sticky(b, hint[i], fx + 60, y + 32, colors[i] ?? "3");
      });
    });
}

function quadrants(template: string, labels: [string, string, string, string], colors: string[], axes?: [string, string]) {
  return (x: number, y: number, id: (p: string) => string) =>
    make(template, id, (b) => {
      labels.forEach((l, i) => frame(b, l, x + (i % 2) * 504, y + Math.floor(i / 2) * 384, 480, 360, colors[i]));
      if (axes) {
        text(b, axes[0], x, y + 776, 984, 40);
        text(b, axes[1], x - 248, y + 340, 224, 40);
      }
    });
}

export const TEMPLATES: Template[] = [
  {
    id: "kanban",
    name: "Kanban",
    description: "Backlog, to do, doing, done",
    build: columns("Kanban", ["Backlog", "To do", "Doing", "Done"], ["", "3", "5", "4"], ["", "Add a card", "", ""]),
  },
  {
    id: "retro",
    name: "Retrospective",
    description: "What went well, what to improve, ideas, actions",
    build: columns("Retrospective", ["Went well", "To improve", "Ideas", "Actions"], ["4", "1", "5", "3"], ["", "", "", ""]),
  },
  {
    id: "swot",
    name: "SWOT",
    description: "Strengths, weaknesses, opportunities, threats",
    build: quadrants("SWOT", ["Strengths", "Weaknesses", "Opportunities", "Threats"], ["4", "1", "5", "2"]),
  },
  {
    id: "impact-effort",
    name: "Impact / effort",
    description: "Prioritise: quick wins first",
    build: quadrants("Impact / effort matrix", ["Quick wins (high impact, low effort)", "Big bets (high impact, high effort)", "Fill-ins (low impact, low effort)", "Money pit (low impact, high effort)"], ["4", "5", "3", "1"], ["Effort → higher to the right", "Impact ↑ higher at the top"]),
  },
  {
    id: "stakeholders",
    name: "Stakeholder map",
    description: "Influence and interest",
    build: quadrants("Stakeholder map", ["Keep satisfied (high influence, low interest)", "Manage closely (high influence, high interest)", "Monitor (low influence, low interest)", "Keep informed (low influence, high interest)"], ["2", "1", "", "5"], ["Interest → higher to the right", "Influence ↑ higher at the top"]),
  },
  {
    id: "bmc",
    name: "Business Model Canvas",
    description: "The nine building blocks",
    build: (x, y, id) =>
      make("Business Model Canvas", id, (b) => {
        const w = 280;
        const g = 16;
        frame(b, "Key partners", x, y, w, 600);
        frame(b, "Key activities", x + (w + g), y, w, 292);
        frame(b, "Key resources", x + (w + g), y + 308, w, 292);
        frame(b, "Value propositions", x + 2 * (w + g), y, w, 600, "3");
        frame(b, "Customer relationships", x + 3 * (w + g), y, w, 292);
        frame(b, "Channels", x + 3 * (w + g), y + 308, w, 292);
        frame(b, "Customer segments", x + 4 * (w + g), y, w, 600, "5");
        frame(b, "Cost structure", x, y + 616, (5 * w + 4 * g) / 2 - g / 2, 280, "1");
        frame(b, "Revenue streams", x + (5 * w + 4 * g) / 2 + g / 2, y + 616, (5 * w + 4 * g) / 2 - g / 2, 280, "4");
      }),
  },
  {
    id: "empathy",
    name: "Empathy map",
    description: "Says, thinks, does, feels",
    build: (x, y, id) =>
      make("Empathy map", id, (b) => {
        ["Says", "Thinks", "Does", "Feels"].forEach((l, i) => frame(b, l, x + (i % 2) * 504, y + Math.floor(i / 2) * 384, 480, 360));
        shape(b, "actor", "User", x + 444, y + 300, 96, 128, "5");
        frame(b, "Pains", x, y + 768, 480, 240, "1");
        frame(b, "Gains", x + 504, y + 768, 480, 240, "4");
      }),
  },
  {
    id: "journey",
    name: "Customer journey",
    description: "Stages × actions, thoughts, feelings, pain points",
    build: (x, y, id) =>
      make("Customer journey", id, (b) => {
        const f = frame(b, "Customer journey", x, y, 1088, 456);
        void f;
        b.nodes.push({
          id: b.id("table"),
          type: "table",
          label: "Journey",
          x: x + 24,
          y: y + 24,
          width: 1040,
          height: 408,
          cells: [
            ["", "Discover", "Consider", "Buy", "Use", "Recommend"],
            ["Actions", "", "", "", "", ""],
            ["Touchpoints", "", "", "", "", ""],
            ["Thoughts", "", "", "", "", ""],
            ["Feelings", "", "", "", "", ""],
            ["Pain points", "", "", "", "", ""],
            ["Opportunities", "", "", "", "", ""],
          ],
        });
      }),
  },
  {
    id: "flowchart",
    name: "Flowchart",
    description: "Start, steps, a decision, end",
    build: (x, y, id) =>
      make("Flowchart", id, (b) => {
        const s = shape(b, "terminator", "Start", x, y + 12, 176, 64, "4");
        const a = shape(b, "rect", "Step 1", x + 256, y, 192, 88);
        const d = shape(b, "decision", "Check?", x + 528, y - 12, 176, 112, "3");
        const yes = shape(b, "rect", "Step 2", x + 784, y, 192, 88);
        const e = shape(b, "terminator", "End", x + 1056, y + 12, 176, 64, "4");
        const no = shape(b, "rect", "Fix", x + 528, y + 200, 176, 88, "1");
        link(b, s, a, undefined, "right", "left");
        link(b, a, d, undefined, "right", "left");
        link(b, d, yes, "yes", "right", "left");
        link(b, yes, e, undefined, "right", "left");
        link(b, d, no, "no", "bottom", "top");
        link(b, no, a, undefined, "left", "bottom");
      }),
  },
  {
    id: "swimlanes",
    name: "Swimlanes",
    description: "A process across roles",
    build: (x, y, id) =>
      make("Swimlane process", id, (b) => {
        ["Customer", "Sales", "Operations"].forEach((l, i) => frame(b, l, x, y + i * 224, 1280, 208));
        const a = shape(b, "terminator", "Places order", x + 48, y + 72, 192, 64, "4");
        const s1 = shape(b, "rect", "Check order", x + 336, y + 284, 192, 88);
        const d = shape(b, "decision", "Approved?", x + 624, y + 272, 176, 112, "3");
        const o = shape(b, "rect", "Ship", x + 896, y + 508, 192, 88);
        const c = shape(b, "terminator", "Receives goods", x + 1056, y + 72, 192, 64, "4");
        link(b, a, s1, undefined, "bottom", "left");
        link(b, s1, d, undefined, "right", "left");
        link(b, d, o, "yes", "bottom", "left");
        link(b, o, c, undefined, "top", "bottom");
        link(b, d, a, "no", "top", "right");
      }),
  },
  {
    id: "architecture",
    name: "System architecture",
    description: "Users, services, data, external systems",
    build: (x, y, id) =>
      make("System architecture", id, (b) => {
        frame(b, "Clients", x, y, 280, 400);
        frame(b, "Platform", x + 320, y, 560, 400, "5");
        frame(b, "Data", x + 920, y, 280, 400);
        const u = shape(b, "actor", "User", x + 92, y + 48, 96, 128);
        const app = shape(b, "rect", "Web app", x + 44, y + 248, 192, 88);
        const api = shape(b, "service", "API", x + 360, y + 72, 208, 96);
        const worker = shape(b, "rounded", "Worker", x + 632, y + 72, 208, 96);
        const ext = shape(b, "cloud", "Payment provider", x + 480, y + 232, 208, 128);
        const db = shape(b, "database", "Postgres", x + 988, y + 48, 144, 120);
        const store = shape(b, "database", "Object store", x + 988, y + 232, 144, 120);
        link(b, u, app, "uses", "bottom", "top");
        link(b, app, api, "HTTPS", "right", "left");
        link(b, api, worker, "jobs", "right", "left");
        link(b, api, ext, "charges", "bottom", "left");
        link(b, api, db, "SQL", "top", "top");
        link(b, worker, store, "files", "right", "left");
      }),
  },
  {
    id: "brainstorm",
    name: "Brainstorm",
    description: "A topic in the middle, ideas around it",
    build: (x, y, id) =>
      make("Brainstorm", id, (b) => {
        const c = shape(b, "rounded", "Topic", x + 400, y + 260, 240, 112, "5");
        const pos = [
          [80, 40],
          [400, 0],
          [720, 40],
          [80, 480],
          [400, 520],
          [720, 480],
        ];
        pos.forEach(([px, py]) => link(b, c, sticky(b, "", x + px, y + py, "3")));
      }),
  },
  {
    id: "roadmap",
    name: "Roadmap",
    description: "Quarters with outcomes",
    build: (x, y, id) =>
      make("Roadmap", id, (b) => {
        ["Q1", "Q2", "Q3", "Q4"].forEach((q, i) => frame(b, q, x + i * 344, y, 320, 480));
        const line = b.id("line");
        b.nodes.push({ id: line, type: "line", x, y: y + 512, width: 1352, height: 4, points: [[0, 0], [1352, 0]], toEnd: "arrow", text: "Time", style: { strokeWidth: 2 } });
      }),
  },
  {
    id: "agenda",
    name: "Meeting agenda",
    description: "Topics, owners, time, outcome",
    build: (x, y, id) =>
      make("Meeting agenda", id, (b) => {
        frame(b, "Agenda", x, y, 832, 392);
        b.nodes.push({
          id: b.id("table"),
          type: "table",
          label: "Agenda",
          x: x + 24,
          y: y + 24,
          width: 784,
          height: 248,
          cells: [
            ["Topic", "Owner", "Minutes", "Outcome"],
            ["", "", "10", ""],
            ["", "", "20", ""],
            ["", "", "15", ""],
          ],
        });
        frame(b, "Decisions", x, y + 416, 400, 280, "4");
        frame(b, "Action items", x + 432, y + 416, 400, 280, "3");
      }),
  },
];
