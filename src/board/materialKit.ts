import type { Kit } from "./templates/kit";
import { shapeDef } from "./shapes";

export function diagramShape(k: Kit, kind: string, label: string, x: number, y: number, w?: number, h?: number) {
  const def = shapeDef(kind);
  const id = k.shape(kind, label, x, y, w ?? def.size[0], h ?? def.size[1]);
  const style = def.group === "system" ? { fill: "#D7E7E3", stroke: "#61857E" }
    : kind === "decision" ? { fill: "#F3DDA9", stroke: "#99753C" }
    : { fill: "#E8E3D9", stroke: "#887F70" };
  const n = k.nodes[k.nodes.length - 1];
  n.color = style.stroke;
  n.style = { fill: style.fill, strokeWidth: 1.5 };
  return id;
}

export type PaperFormat = "idea" | "quote" | "observation";
const papers: Record<PaperFormat, [number, number, string]> = {
  idea: [208, 184, "3"], quote: [336, 168, "6"], observation: [336, 208, "4"],
};
export function note(k: Kit, type: PaperFormat, text: string, x: number, y: number) {
  const [w, h, color] = papers[type];
  const id = k.sticky(text, x, y, { w, h, color, prompt: false });
  const n = k.nodes[k.nodes.length - 1];
  n.paperFormat = type;
  if (type === "idea") n.style = { bold: true };
  return id;
}
