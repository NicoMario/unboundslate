// Shape catalogue: outlines as SVG paths for any size, the group a shape is
// offered in, and what it means in a process chart (the Rust topology uses
// the same roles, see `shape_role` in canvas.rs).

export interface ShapeDef {
  kind: string;
  label: string;
  group: "basic" | "flow" | "system";
  /** Meaning in a process chart. */
  role: string;
  /** Default size. */
  size: [number, number];
  /** Outline path for a w × h box (several sub-paths allowed). */
  path: (w: number, h: number) => string;
  /** Extra detail strokes without fill (cylinder rim, document fold, ...). */
  detail?: (w: number, h: number) => string;
}

const r = (n: number) => Math.round(n * 10) / 10;

function rounded(w: number, h: number, rad: number): string {
  const k = Math.min(rad, w / 2, h / 2);
  return `M${k} 0 H${r(w - k)} Q${w} 0 ${w} ${k} V${r(h - k)} Q${w} ${h} ${r(w - k)} ${h} H${k} Q0 ${h} 0 ${r(h - k)} V${k} Q0 0 ${k} 0 Z`;
}

function star(w: number, h: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? 0.4 : 1;
    pts.push(`${r(w / 2 + (Math.cos(a) * w * rad) / 2)} ${r(h / 2 + (Math.sin(a) * h * rad) / 2)}`);
  }
  return `M${pts.join(" L")} Z`;
}

export const SHAPES: ShapeDef[] = [
  { kind: "rect", label: "Activity", group: "flow", role: "process", size: [208, 96], path: (w, h) => `M0 0 H${w} V${h} H0 Z` },
  { kind: "rounded", label: "Rounded", group: "basic", role: "process", size: [208, 96], path: (w, h) => rounded(w, h, 14) },
  { kind: "circle", label: "Circle", group: "basic", role: "connector", size: [120, 120], path: (w, h) => `M${w / 2} 0 A${w / 2} ${h / 2} 0 1 1 ${w / 2} ${h} A${w / 2} ${h / 2} 0 1 1 ${w / 2} 0 Z` },
  { kind: "triangle", label: "Triangle", group: "basic", role: "marker", size: [140, 120], path: (w, h) => `M${w / 2} 0 L${w} ${h} L0 ${h} Z` },
  { kind: "star", label: "Star", group: "basic", role: "marker", size: [130, 124], path: star },
  { kind: "arrow", label: "Block arrow", group: "basic", role: "marker", size: [200, 96], path: (w, h) => `M0 ${r(h * 0.28)} H${r(w * 0.66)} V0 L${w} ${h / 2} L${r(w * 0.66)} ${h} V${r(h * 0.72)} H0 Z` },
  {
    kind: "callout",
    label: "Callout",
    group: "basic",
    role: "comment",
    size: [208, 120],
    path: (w, h) => `M0 0 H${w} V${r(h * 0.78)} H${r(w * 0.36)} L${r(w * 0.18)} ${h} V${r(h * 0.78)} H0 Z`,
  },
  { kind: "terminator", label: "Start / end", group: "flow", role: "start/end", size: [208, 72], path: (w, h) => rounded(w, h, h / 2) },
  { kind: "decision", label: "Decision", group: "flow", role: "decision", size: [288, 144], path: (w, h) => `M${w / 2} 0 L${w} ${h / 2} L${w / 2} ${h} L0 ${h / 2} Z` },
  { kind: "parallelogram", label: "Input / output", group: "flow", role: "input/output", size: [208, 88], path: (w, h) => `M${r(w * 0.16)} 0 H${w} L${r(w * 0.84)} ${h} H0 Z` },
  {
    kind: "document",
    label: "Document",
    group: "flow",
    role: "document",
    size: [192, 112],
    path: (w, h) => `M0 0 H${w} V${r(h * 0.82)} C${r(w * 0.75)} ${r(h * 0.66)} ${r(w * 0.5)} ${r(h * 1.08)} ${r(w * 0.25)} ${r(h * 0.92)} C${r(w * 0.12)} ${r(h * 0.86)} 0 ${r(h * 0.86)} 0 ${r(h * 0.86)} Z`,
  },
  {
    kind: "service",
    label: "Subprocess",
    group: "flow",
    role: "predefined process",
    size: [208, 96],
    path: (w, h) => `M0 0 H${w} V${h} H0 Z`,
    detail: (w, h) => `M12 0 V${h} M${w - 12} 0 V${h}`,
  },
  { kind: "hexagon", label: "Preparation", group: "flow", role: "preparation", size: [208, 96], path: (w, h) => `M${r(w * 0.14)} 0 H${r(w * 0.86)} L${w} ${h / 2} L${r(w * 0.86)} ${h} H${r(w * 0.14)} L0 ${h / 2} Z` },
  { kind: "trapezoid", label: "Manual step", group: "flow", role: "manual operation", size: [208, 88], path: (w, h) => `M0 0 H${w} L${r(w * 0.84)} ${h} H${r(w * 0.16)} Z` },
  {
    kind: "database",
    label: "Database",
    group: "system",
    role: "data store",
    size: [144, 120],
    path: (w, h) => `M0 12 A${w / 2} 12 0 0 1 ${w} 12 V${h - 12} A${w / 2} 12 0 0 1 0 ${h - 12} Z`,
    detail: (w) => `M0 12 A${w / 2} 12 0 0 0 ${w} 12`,
  },
  {
    kind: "cloud",
    label: "External system",
    group: "system",
    role: "external system",
    size: [208, 128],
    path: (w, h) =>
      `M${r(w * 0.25)} ${r(h * 0.9)} C${r(w * 0.02)} ${r(h * 0.9)} ${r(w * 0.02)} ${r(h * 0.5)} ${r(w * 0.22)} ${r(h * 0.5)} C${r(w * 0.2)} ${r(h * 0.18)} ${r(w * 0.52)} ${r(h * 0.08)} ${r(w * 0.6)} ${r(h * 0.3)} C${r(w * 0.72)} ${r(h * 0.12)} ${r(w * 0.94)} ${r(h * 0.28)} ${r(w * 0.86)} ${r(h * 0.5)} C${r(w * 1.02)} ${r(h * 0.55)} ${r(w * 0.98)} ${r(h * 0.92)} ${r(w * 0.78)} ${r(h * 0.9)} Z`,
  },
  {
    kind: "actor",
    label: "Person",
    group: "system",
    role: "actor",
    size: [96, 128],
    path: (w, h) => `M${w / 2} 0 A${r(w * 0.2)} ${r(h * 0.15)} 0 1 1 ${w / 2} ${r(h * 0.3)} A${r(w * 0.2)} ${r(h * 0.15)} 0 1 1 ${w / 2} 0 Z M${r(w * 0.08)} ${h} C${r(w * 0.08)} ${r(h * 0.45)} ${r(w * 0.92)} ${r(h * 0.45)} ${r(w * 0.92)} ${h} Z`,
  },
  { kind: "delay", label: "Wait", group: "flow", role: "delay", size: [224, 104],
    path: (w, h) => `M0 0 H${w-h/2} A${h/2} ${h/2} 0 0 1 ${w-h/2} ${h} H0 Z` },
  { kind: "handoff", label: "Handoff", group: "flow", role: "handoff", size: [232, 104],
    path: (w, h) => `M0 0 H${w*.86} L${w} ${h/2} L${w*.86} ${h} H0 L${w*.12} ${h/2} Z` },
  { kind: "component", label: "Service", group: "system", role: "service", size: [224, 104],
    path: (w, h) => `M10 0 H${w} V${h} H10 V${h*.73} H0 V${h*.58} H10 V${h*.42} H0 V${h*.27} H10 Z`,
    detail: (_, h) => `M10 ${h*.27} H20 V${h*.42} H10 M10 ${h*.58} H20 V${h*.73} H10` },
  { kind: "queue", label: "Message queue", group: "system", role: "queue", size: [224, 88],
    path: (w, h) => rounded(w, h, 6),
    detail: (w, h) => `M${w*.86} 0 V${h} M${w*.92} 0 V${h}` },
];

export const SHAPE_BY_KIND = new Map(SHAPES.map((s) => [s.kind, s]));

export function shapeDef(kind: string | undefined): ShapeDef {
  return SHAPE_BY_KIND.get(kind ?? "rect") ?? SHAPES[0];
}

export const SHAPE_GROUPS: { id: ShapeDef["group"]; label: string }[] = [
  { id: "basic", label: "Basic" },
  { id: "flow", label: "Process" },
  { id: "system", label: "Systems" },
];
