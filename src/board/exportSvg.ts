// The board rendered as a standalone SVG (whole board, the selection or one
// frame per page), drawn from the data rather than the DOM, so it works for
// PNG (rasterised in the webview), SVG files and the vector PDF (svg2pdf in
// Rust). Text is wrapped here because SVG does not wrap; measuring is
// injected so the logic stays testable.
import type { CanvasDoc, CanvasEdge, CanvasNode } from "../lib/api";
import { bounds, colorOf, edgePath, frameOrder, intersects, nodeBox, type Box } from "./model";
import { getComments, reactionsOf, REACTIONS, rotationOf } from "./mural";
import { shapeInk, shapeLabel } from "./shapeLabel";
import { shapeDef } from "./shapes";
import { INK, INK_SOFT, paperOf, stickyLayout } from "./stage"; // --- stage v4 ---

export type Measure = (text: string, fontSize: number, weight?: number) => number;

export interface SvgOptions {
  measure: Measure;
  /** Inner markup of an icon drawn in a 24 × 24 box. */
  iconBody?: (name: string) => string | null;
  /** href (data URL) for an image file. */
  imageHref?: (file: string) => string | undefined;
  /** Title of the note a live card shows. */
  liveTitle?: (ref: string) => string | undefined;
  /** Extra CSS (embedded @font-face) for PNG and SVG files. */
  css?: string;
  pad?: number;
  background?: string;
  /** Draw comment pins (count of open threads). */
  comments?: boolean;
  /** Theme colours as hex (an exported file has no CSS variables). Dark by default. */
  palette?: Partial<ExportPalette>;
}

/** The tokens an export draws with; the exporter fills them from the current theme. */
export interface ExportPalette {
  void: string;
  carbon: string;
  graphite: string;
  line: string;
  rule: string;
  bone: string;
  soft: string;
  steel: string;
  wire: string;
  wireDim: string;
  signal: string;
}

export const DARK_PALETTE: ExportPalette = {
  void: "#050607",
  carbon: "#0C0E11",
  graphite: "#16191E",
  line: "#1B1F25",
  rule: "#23272E",
  bone: "#F2F3F5",
  soft: "#C9CDD4",
  steel: "#8A919C",
  wire: "#3A414C",
  wireDim: "#5E6570",
  signal: "#38BDF8",
};

const FONT = "Geist Variable, Geist, Helvetica Neue, Helvetica, Arial, sans-serif";
const MONO = "Geist Mono Variable, Menlo, monospace";
// The palette of the render in progress (renderSvg is synchronous).
let P: ExportPalette = DARK_PALETTE;

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** `a` mixed into `b` by `t` (0..1), both #rrggbb. */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => {
    const x = h.replace("#", "");
    const f = x.length === 3 ? x.split("").map((c) => c + c).join("") : x.slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
  };
  const [ar, ag, ab] = p(a);
  const [br, bg, bb] = p(b);
  const m = (x: number, y: number) => Math.round(x * t + y * (1 - t)).toString(16).padStart(2, "0");
  return `#${m(ar, br)}${m(ag, bg)}${m(ab, bb)}`;
}

/** Break text into lines that fit `width`; explicit newlines are kept, long words are split. */
export function wrapText(text: string, width: number, size: number, measure: Measure, weight = 300): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (let w of words) {
      while (measure(w, size, weight) > width && w.length > 1) {
        // Split a word that is wider than the box.
        let cut = w.length - 1;
        while (cut > 1 && measure(w.slice(0, cut), size, weight) > width) cut--;
        if (line) {
          out.push(line);
          line = "";
        }
        out.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      const next = line ? `${line} ${w}` : w;
      if (line && measure(next, size, weight) > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/** Plain text of a Markdown text item. */
export function plainMarkdown(s: string): string {
  return s
    .split("\n")
    .map((l) =>
      l
        .replace(/^#{1,6}\s+/, "")
        .replace(/^\s*[-*+]\s+\[( |x)\]\s+/i, "")
        .replace(/^\s*[-*+]\s+/, "· ")
        .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, "$1$2")
        .replace(/\*([^*]+)\*|_([^_]+)_/g, "$1$2")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/!?\[\[([^\]|#]+)(?:[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_m, a, b) => b ?? a)
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"),
    )
    .join("\n");
}

function textBlock(lines: string[], x: number, y: number, size: number, color: string, opts: { anchor?: "start" | "middle" | "end"; weight?: number; family?: string; lh?: number } = {}): string {
  const lh = size * (opts.lh ?? 1.35);
  const a = opts.anchor ?? "start";
  return lines
    .map((l, i) => (l ? `<text x="${r1(x)}" y="${r1(y + size + i * lh - size * 0.22)}" font-family="${opts.family ?? FONT}" font-size="${size}" font-weight="${opts.weight ?? 300}" fill="${color}" text-anchor="${a}">${esc(l)}</text>` : ""))
    .join("");
}

function fitLines(text: string, width: number, height: number, size: number, measure: Measure, weight = 300): string[] {
  const lines = wrapText(text, Math.max(8, width), size, measure, weight);
  const max = Math.max(1, Math.floor(height / (size * 1.35)));
  if (lines.length <= max) return lines;
  const cut = lines.slice(0, max);
  cut[max - 1] = `${cut[max - 1].replace(/\s*\S{0,3}$/, "")}…`;
  return cut;
}

function dash(d: string | undefined, w: number): string {
  if (d === "dashed") return ` stroke-dasharray="${6 * w} ${4 * w}"`;
  if (d === "dotted") return ` stroke-dasharray="0.1 ${3 * w}" stroke-linecap="round"`;
  return "";
}

function nodeSvg(n: CanvasNode, o: SvgOptions, markers: Set<string>): string {
  const st = n.style ?? {};
  const color = colorOf(n.color);
  const fill = st.fill && st.fill !== "none" ? colorOf(st.fill) ?? st.fill : null;
  const { x, y, width: w, height: h } = n;
  const text = n.type === "group" ? n.label ?? "" : n.text ?? "";
  const tColor = st.textColor ? colorOf(st.textColor) ?? st.textColor : P.bone;
  const weight = st.bold ? 500 : 300;
  const align = (st.align ?? "left") as "left" | "center" | "right";
  const anchorOf = (a: string) => (a === "center" ? "middle" : a === "right" ? "end" : "start");
  const ax = (left: number, inner: number) => (align === "center" ? left + inner / 2 : align === "right" ? left + inner : left);
  let s = "";
  switch (n.type) {
    case "group": {
      const stroke = st.stroke ? colorOf(st.stroke) ?? st.stroke : P.rule;
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill ? mix(fill, P.void, 0.1) : "none"}" stroke="${stroke}" stroke-width="${st.strokeWidth ?? 1}"${dash(st.dash, st.strokeWidth ?? 1)}/>`;
      if (color) s += `<rect x="${x}" y="${y - 19}" width="8" height="8" fill="${color}"/>`;
      s += textBlock([text || "Frame"], x + (color ? 14 : 0), y - 28, 14, P.steel);
      break;
    }
    case "sticky": {
      // --- stage v4 --- paper sticky with ink, text fitted like on the board
      const L = stickyLayout(n, false);
      const { pad, size } = L;
      const foot = [n.author, n.tags?.length ? `#${n.tags.join(" #")}` : ""].filter(Boolean).join(" · ");
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${n.prompt ? mix(paperOf(n.color), o.background ?? P.void, 0.72) : paperOf(n.color)}"/>`;
      if (n.hidden) s += textBlock(["Private until revealed"], x + w / 2, y + pad + L.areaH / 2 - 7, 14, INK_SOFT, { anchor: "middle" });
      else {
        const ink = st.textColor ? tColor : n.prompt ? INK_SOFT : INK;
        const top = (L.areaH - L.lines.length * size * 1.25) / 2;
        s += `<svg x="${x + pad}" y="${y + pad}" width="${Math.max(1, L.innerW)}" height="${Math.max(1, L.areaH)}">`;
        s += textBlock(L.lines, ax(0, L.innerW), top + size * .17, size, ink, { anchor: anchorOf(align), weight: L.weight, lh: 1.25 }) + "</svg>";
      }
      if (foot) s += textBlock([foot], x + pad, y + h - pad - 12, 11, INK_SOFT, { weight: 400 });
      if (n.votes) s += textBlock(["●".repeat(Math.min(n.votes, 9))], x + w - pad, y + h - pad - 12, 11, INK, { anchor: "end", family: MONO });
      break;
    }
    case "text": {
      const size = st.fontSize ?? 16;
      s += textBlock(fitLines(plainMarkdown(text || "Text"), w, h, size, o.measure, weight), ax(x, w), y, size, tColor, { anchor: anchorOf(align), weight });
      break;
    }
    case "shape": {
      const def = shapeDef(n.shape);
      const stroke = st.stroke ? colorOf(st.stroke) ?? st.stroke : color ?? P.wire;
      const sw = st.strokeWidth ?? 1;
      const bg = st.fill === "none" ? "none" : fill ?? (color ? mix(color, P.carbon, 0.1) : P.carbon);
      s += `<g transform="translate(${x} ${y})"><path d="${def.path(w, h)}" fill="${bg}" stroke="${stroke}" stroke-width="${sw}"${dash(st.dash, sw)} stroke-linejoin="round"/>`;
      if (def.detail) s += `<path d="${def.detail(w, h)}" fill="none" stroke="${stroke}" stroke-width="${sw}"/>`;
      s += "</g>";
      const L = shapeLabel(n);
      const align = st.align ?? "center";
      const tx = align === "left" ? 0 : align === "right" ? L.width : L.width / 2;
      const top = (L.height - L.lines.length * L.size * 1.25) / 2;
      s += `<svg x="${x + L.left}" y="${y + L.top}" width="${L.width}" height="${L.height}">`;
      s += textBlock(L.lines, tx, top + L.size * .17, L.size, st.textColor ? tColor : shapeInk(n.shape, fill, P.bone), { anchor: anchorOf(align), weight: L.weight, lh: 1.25 }) + "</svg>";
      break;
    }
    case "table": {
      const cells = n.cells?.length ? n.cells : [[""]];
      const cols = Math.max(...cells.map((r) => r.length));
      const cw = w / cols;
      const rh = h / cells.length;
      const size = st.fontSize ?? 13;
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${P.carbon}" stroke="${P.rule}"/><rect x="${x}" y="${y}" width="${w}" height="${r1(rh)}" fill="${P.graphite}"/>`;
      for (let c = 1; c < cols; c++) s += `<line x1="${r1(x + c * cw)}" y1="${y}" x2="${r1(x + c * cw)}" y2="${y + h}" stroke="${P.line}"/>`;
      for (let r = 1; r < cells.length; r++) s += `<line x1="${x}" y1="${r1(y + r * rh)}" x2="${x + w}" y2="${r1(y + r * rh)}" stroke="${P.line}"/>`;
      cells.forEach((row, r) =>
        Array.from({ length: cols }, (_, c) => {
          const v = row[c] ?? "";
          if (v) s += textBlock(fitLines(v, cw - 20, rh - 10, size, o.measure), x + c * cw + 10, y + r * rh + 5, size, r ? P.soft : P.bone);
        }),
      );
      break;
    }
    case "icon": {
      const c = st.stroke ? colorOf(st.stroke) ?? st.stroke : color ?? P.bone;
      const size = Math.max(16, Math.min(w, h - (text ? 28 : 0)) * 0.8);
      const body = o.iconBody?.(n.icon ?? "");
      if (body)
        s += `<g transform="translate(${r1(x + (w - size) / 2)} ${y}) scale(${r1((size / 24) * 1000) / 1000})" fill="none" stroke="${c}" stroke-width="${st.strokeWidth ?? 1.5}" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
      if (text) s += textBlock([text], x + w / 2, y + size + 4, 13, P.soft, { anchor: "middle" });
      break;
    }
    case "line": {
      const pts = n.points ?? [];
      const c = st.stroke ? colorOf(st.stroke) ?? st.stroke : color ?? P.steel;
      const sw = st.strokeWidth ?? 1.5;
      markers.add(c);
      const d = pts.map(([px, py], i) => `${i ? "L" : "M"}${r1(x + px)} ${r1(y + py)}`).join(" ");
      const m = `url(#m${c.replace("#", "")})`;
      s += `<path d="${d}" fill="none" stroke="${c}" stroke-width="${sw}"${dash(st.dash, sw)} stroke-linecap="round"${(n.toEnd ?? "arrow") === "arrow" ? ` marker-end="${m}"` : ""}${n.fromEnd === "arrow" ? ` marker-start="${m}"` : ""}/>`;
      if (text && pts.length) {
        const a = pts[Math.floor((pts.length - 1) / 2)];
        const b = pts[Math.ceil((pts.length - 1) / 2)];
        s += textBlock([text], x + (a[0] + b[0]) / 2, y + (a[1] + b[1]) / 2 - 8, 12, P.steel, { anchor: "middle" });
      }
      break;
    }
    case "ink": {
      const sw = st.strokeWidth ?? 2;
      const c = color ?? (st.stroke ? colorOf(st.stroke) ?? st.stroke : P.bone);
      s += `<path transform="translate(${x} ${y})" d="${n.path ?? ""}" fill="none" stroke="${c}" stroke-width="${sw}"${dash(st.dash, sw)} stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    }
    case "node_card": {
      const title = (n.node_ref && o.liveTitle?.(n.node_ref)) ?? n.label ?? n.node_ref ?? "Card";
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${P.carbon}" stroke="${P.rule}"/><rect x="${x}" y="${y}" width="2" height="${h}" fill="${P.signal}"/>`;
      s += textBlock(fitLines(title, w - 32, h - 24, 15, o.measure), x + 16, y + 12, 15, P.bone);
      break;
    }
    case "file": {
      const href = n.file ? o.imageHref?.(n.file) : undefined;
      if (href) {
        s += `<image x="${x}" y="${y}" width="${w}" height="${h}" href="${esc(href)}" preserveAspectRatio="xMidYMid meet"/>`;
        break;
      }
      const name = (n.file ?? "").split("/").pop()?.replace(/\.md$/, "") ?? "";
      const sub = n.subpath?.replace(/^#\^?/, "");
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${P.carbon}" stroke="${P.rule}"/><rect x="${x}" y="${y}" width="2" height="${h}" fill="${P.signal}"/>`;
      s += textBlock([`↪ ${name}${sub ? ` › ${sub}` : ""}`], x + 16, y + 8, 11, P.steel, { family: MONO, weight: 400 });
      break;
    }
    case "link": {
      s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${P.carbon}" stroke="${P.rule}"/>`;
      s += textBlock([n.label ?? n.url ?? ""], x + 16, y + h / 2 - 20, 15, P.bone);
      s += textBlock([n.url ?? ""], x + 16, y + h / 2 + 2, 11, P.steel, { family: MONO, weight: 400 });
      break;
    }
  }
  const deg = rotationOf(n);
  if (deg) s = `<g transform="rotate(${deg} ${r1(x + w / 2)} ${r1(y + h / 2)})">${s}</g>`;
  // Reactions under the item (not rotated, like on the board).
  const rs = reactionsOf(n);
  if (rs.length) {
    const b = nodeBox(n);
    const label = rs.map(([k, who]) => `${REACTIONS.find((x) => x.key === k)?.glyph ?? k} ${who.length}`).join("   ");
    s += textBlock([label], b.x, b.y + b.height + 4, 11, P.steel, { family: MONO, weight: 400 });
  }
  return s;
}

function edgeSvg(e: CanvasEdge, a: CanvasNode, b: CanvasNode, markers: Set<string>): string {
  const geo = edgePath(a, b, e);
  const c = colorOf(e.color) ?? P.wireDim;
  const w = e.style?.width ?? 1.25;
  markers.add(c);
  const m = `url(#m${c.replace("#", "")})`;
  let s = `<path d="${geo.d}" fill="none" stroke="${c}" stroke-width="${w}"${dash(e.style?.dash, w)} stroke-linecap="round" stroke-linejoin="round"${(e.toEnd ?? "arrow") === "arrow" ? ` marker-end="${m}"` : ""}${e.fromEnd === "arrow" ? ` marker-start="${m}"` : ""}/>`;
  if (e.label) {
    const lw = e.label.length * 6.8 + 16;
    s += `<rect x="${r1(geo.mid.x - lw / 2)}" y="${r1(geo.mid.y - 10)}" width="${r1(lw)}" height="20" fill="${P.void}"/>`;
    s += `<text x="${r1(geo.mid.x)}" y="${r1(geo.mid.y + 4)}" text-anchor="middle" font-size="12" font-family="${FONT}" fill="${P.steel}">${esc(e.label)}</text>`;
  }
  return s;
}

/** The nodes to draw: everything, or the selection (whole frames bring their contents). */
export function pickNodes(doc: CanvasDoc, ids: Set<string> | null): CanvasNode[] {
  if (!ids || !ids.size) return doc.nodes;
  return doc.nodes.filter((n) => ids.has(n.id));
}

/** Render `nodes` (in board order) and the connectors among them into an SVG of `area`. */
export function renderSvg(doc: CanvasDoc, nodes: CanvasNode[], area: Box, o: SvgOptions): string {
  P = { ...DARK_PALETTE, ...o.palette };
  const pad = o.pad ?? 32;
  const vx = Math.floor(area.x - pad);
  const vy = Math.floor(area.y - pad);
  const vw = Math.ceil(area.width + 2 * pad);
  const vh = Math.ceil(area.height + 2 * pad);
  const ids = new Set(nodes.map((n) => n.id));
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const markers = new Set<string>();
  const frames = nodes.filter((n) => n.type === "group").sort((a, b) => b.width * b.height - a.width * a.height);
  const rest = nodes.filter((n) => n.type !== "group");
  let body = frames.map((n) => nodeSvg(n, o, markers)).join("");
  for (const e of doc.edges) {
    const a = byId.get(e.fromNode);
    const b = byId.get(e.toNode);
    if (a && b && ids.has(a.id) && ids.has(b.id)) body += edgeSvg(e, a, b, markers);
  }
  body += rest.map((n) => nodeSvg(n, o, markers)).join("");
  if (o.comments) {
    for (const t of getComments(doc)) {
      if (t.resolved) continue;
      const n = t.target ? byId.get(t.target) : null;
      if (t.target && (!n || !ids.has(n.id))) continue;
      const p = n ? { x: nodeBox(n).x + nodeBox(n).width, y: nodeBox(n).y } : { x: t.x ?? 0, y: t.y ?? 0 };
      body += `<rect x="${r1(p.x - 2)}" y="${r1(p.y - 18)}" width="20" height="20" fill="${P.bone}"/>`;
      body += `<text x="${r1(p.x + 8)}" y="${r1(p.y - 4)}" text-anchor="middle" font-size="11" font-family="${MONO}" fill="${P.void}">${1 + (t.replies?.length ?? 0)}</text>`;
    }
  }
  const defs = [...markers]
    .map((c) => `<marker id="m${c.replace("#", "")}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 z" fill="${c}"/></marker>`)
    .join("");
  const css = o.css ? `<style>${o.css}</style>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">` +
    `<defs>${css}${defs}</defs><rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${o.background ?? P.void}"/>${body}</svg>`
  );
}

/** The area an export covers: the picked nodes, their labels and reactions included. */
export function exportArea(nodes: CanvasNode[]): Box | null {
  const b = bounds(nodes.map((n) => {
    const box = nodeBox(n);
    // Frame labels sit above the frame, reactions below an item.
    if (n.shape === "actor") return { ...box, height: box.height + n.height * .26 + (reactionsOf(n).length ? 22 : 0) };
    return n.type === "group" ? { ...box, y: box.y - 32, height: box.height + 32 } : reactionsOf(n).length ? { ...box, height: box.height + 22 } : box;
  }));
  return b;
}

/** Whole board or selection as one SVG. */
export function boardToSvg(doc: CanvasDoc, ids: Set<string> | null, o: SvgOptions): string | null {
  const nodes = pickNodes(doc, ids);
  const area = exportArea(nodes);
  return area ? renderSvg(doc, nodes, area, o) : null;
}

/** One page per frame in presenting order (or the whole board when it has none), for PDF. */
export function framePages(doc: CanvasDoc, o: SvgOptions): string[] {
  const frames = frameOrder(doc.nodes);
  if (!frames.length) {
    const all = boardToSvg(doc, null, o);
    return all ? [all] : [];
  }
  return frames.map((f) => {
    const area = { x: f.x, y: f.y - 32, width: f.width, height: f.height + 32 };
    const inside = doc.nodes.filter((n) => n.id === f.id || (n.type !== "group" && intersects(f, nodeBox(n))) || (n.type === "group" && n.id !== f.id && intersects(f, n) && n.width * n.height < f.width * f.height));
    return renderSvg(doc, inside, area, o);
  });
}
