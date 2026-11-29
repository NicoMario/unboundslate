// --- content --- The template kit: one set of measures and builders so every
// template looks like the others on the v4 stage. A template is a heading
// (name and purpose), frames with generous gaps, a quiet hint inside each
// frame and faded "prompt" stickies that read as examples. Frames carry the
// template name (`template`) so agents know what an area means; prompt
// stickies carry `prompt: true` and lose it when someone writes on them.
import type { CanvasEdge, CanvasNode, Side } from "../../lib/api";

/** Space between frames (room for the frame label above each one). */
export const GAP = 48;
/** Inner padding of a frame. */
export const PAD = 32;
/** Prompt sticky size. */
export const P = 160;
/** Height of a hint line inside a frame. */
export const HINT = 64;
/** Where the frames start below the heading. */
export const TOP = 136;

export type Category = "Brainstorm & ideation" | "Strategy" | "Retrospective" | "Research" | "Process & mapping" | "Planning" | "Icebreakers";
export const CATEGORIES: Category[] = ["Brainstorm & ideation", "Strategy", "Retrospective", "Research", "Process & mapping", "Planning", "Icebreakers"];

/** One step of the facilitation script (what a later workshop autopilot runs). */
export interface Step {
  title: string;
  minutes: number;
  /** What the facilitator says or does. */
  prompt: string;
  /** Frame the step works in (its label). */
  frame?: string;
  /** How people work in this step. */
  mode?: "silent" | "private" | "discuss" | "vote" | "cluster" | "present";
}

export interface TemplateResult {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface BoardTemplate {
  id: string;
  name: string;
  category: Category;
  /** One sentence: what the group gets out of it. */
  purpose: string;
  /** Total minutes of the script. */
  minutes: number;
  /** Recommended group size. */
  group: [number, number];
  steps: Step[];
  /** Search words besides the name. */
  keywords?: string[];
  /** Attribution for a template based on someone else's published work, shown in the picker. */
  credit?: string;
  build: (x: number, y: number, id: (prefix: string) => string) => TemplateResult;
  /** Vault path of a template the user saved. */
  path?: string;
  /** Kept for the old palette. */
  description?: string;
}

interface AreaOpts {
  color?: string;
  hint?: string;
  prompts?: string[];
  promptColor?: string;
  /** Prompt sticky size (default P). */
  size?: number;
}

/** Builder for one template, in template coordinates (origin top left). */
export class Kit {
  nodes: CanvasNode[] = [];
  edges: CanvasEdge[] = [];
  constructor(
    private template: string,
    private gen: (prefix: string) => string,
  ) {}

  text(t: string, x: number, y: number, w: number, h: number, fontSize = 16, bold = false): string {
    const id = this.gen("text");
    this.nodes.push({ id, type: "text", text: t, x, y, width: w, height: h, style: { fontSize, ...(bold ? { bold: true } : {}) } });
    return id;
  }

  /** The template's name and what it is for, above the frames. */
  heading(name: string, purpose: string, width: number) {
    this.text(name, 0, 0, Math.max(480, Math.min(width, 960)), 48, 32);
    this.text(purpose, 0, 56, Math.max(480, Math.min(width, 960)), 28, 16);
  }

  frame(label: string, x: number, y: number, w: number, h: number, color?: string): string {
    const id = this.gen("frame");
    this.nodes.push({ id, type: "group", label, x, y, width: w, height: h, color: color || undefined, template: this.template });
    return id;
  }

  sticky(text: string, x: number, y: number, o: { color?: string; size?: number; w?: number; h?: number; prompt?: boolean } = {}): string {
    const id = this.gen("sticky");
    const s = o.size ?? P;
    this.nodes.push({ id, type: "sticky", text, x, y, width: o.w ?? s, height: o.h ?? s, color: o.color ?? "3", ...(o.prompt === false ? {} : { prompt: true }) });
    return id;
  }

  /** A frame with a hint and faded example stickies laid out in rows. */
  area(label: string, x: number, y: number, w: number, h: number, o: AreaOpts = {}): string {
    const id = this.frame(label, x, y, w, h, o.color);
    let top = y + PAD;
    if (o.hint) {
      this.text(o.hint, x + PAD, top, w - 2 * PAD, HINT - 16, 15);
      top += HINT;
    }
    const s = o.size ?? P;
    let px = x + PAD;
    for (const p of o.prompts ?? []) {
      if (px + s > x + w - PAD) {
        px = x + PAD;
        top += s + 16;
      }
      this.sticky(p, px, top, { color: o.promptColor ?? o.color ?? "3", size: s });
      px += s + 16;
    }
    return id;
  }

  shape(kind: string, t: string, x: number, y: number, w: number, h: number, color?: string): string {
    const id = this.gen("shape");
    this.nodes.push({ id, type: "shape", shape: kind, text: t, x, y, width: w, height: h, color });
    return id;
  }

  icon(name: string, caption: string, x: number, y: number, size = 96): string {
    const id = this.gen("icon");
    this.nodes.push({ id, type: "icon", icon: name, text: caption, x, y, width: size, height: size + 16 });
    return id;
  }

  table(label: string, cells: string[][], x: number, y: number, w: number, h: number): string {
    const id = this.gen("table");
    this.nodes.push({ id, type: "table", label, cells, x, y, width: w, height: h });
    return id;
  }

  line(x: number, y: number, dx: number, dy: number) {
    this.nodes.push({ id: this.gen("line"), type: "line", x, y, width: Math.max(1, Math.abs(dx)), height: Math.max(1, Math.abs(dy)), points: [[Math.max(0, -dx), Math.max(0, -dy)], [Math.max(0, dx), Math.max(0, dy)]] });
  }

  link(from: string, to: string, o: { label?: string; fromSide?: Side; toSide?: Side; curved?: boolean } = {}) {
    this.edges.push({ id: this.gen("edge"), fromNode: from, toNode: to, label: o.label, fromSide: o.fromSide, toSide: o.toSide, style: o.curved ? undefined : { route: "elbow" } });
  }

  /** The result moved to (x, y). */
  at(x: number, y: number): TemplateResult {
    return { nodes: this.nodes.map((n) => ({ ...n, x: n.x + x, y: n.y + y })), edges: this.edges };
  }
}

/** Shorthand: a template whose `build` runs `fill` on a fresh kit. */
export function tpl(meta: Omit<BoardTemplate, "build">, fill: (k: Kit) => void): BoardTemplate {
  return {
    ...meta,
    description: meta.purpose,
    build: (x, y, id) => {
      const k = new Kit(meta.name, id);
      fill(k);
      return k.at(x, y);
    },
  };
}

/** Equal columns of areas under a heading. */
export function columns(k: Kit, cols: { label: string; color?: string; hint?: string; prompts?: string[] }[], w = 400, h = 640, top = TOP) {
  cols.forEach((c, i) => k.area(c.label, i * (w + GAP), top, w, h, { color: c.color, hint: c.hint, prompts: c.prompts }));
}

/** A 2 × 2 grid of areas, optionally with axis captions left and below. */
export function quadrants(
  k: Kit,
  q: { label: string; color?: string; hint?: string; prompts?: string[] }[],
  o: { w?: number; h?: number; axisY?: string; axisX?: string; top?: number } = {},
) {
  const w = o.w ?? 520;
  const h = o.h ?? 400;
  const top = o.top ?? TOP;
  const left = o.axisY ? 200 : 0;
  q.forEach((c, i) => k.area(c.label, left + (i % 2) * (w + GAP), top + Math.floor(i / 2) * (h + GAP), w, h, { color: c.color, hint: c.hint, prompts: c.prompts }));
  if (o.axisY) k.text(o.axisY, 0, top, 168, 64, 15);
  if (o.axisX) k.text(o.axisX, left, top + 2 * h + GAP + 24, 2 * w + GAP, 32, 15);
}
