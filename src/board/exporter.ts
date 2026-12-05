// Board export in the webview: PNG, SVG, PDF, Markdown, JSON Canvas and Mermaid.
// The SVG comes from exportSvg.ts; PNG rasterises it on a canvas; PDF goes
// to svg2pdf in Rust (vector, one page per frame). The desktop app saves
// through the system save dialog; the browser preview downloads the file
// (and builds a raster PDF itself, as it has no Rust side).
import { publicExport, scriptOf } from "./facilitation/workshop";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { save } from "@tauri-apps/plugin-dialog";
import geistUrl from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import { api, assetUrl, inTauri, type CanvasDoc, type NodeSummary } from "../lib/api";
import { boardToSvg, framePages, type ExportPalette, type Measure, type SvgOptions } from "./exportSvg";
import { cssColor } from "../lib/theme";
import { ICONS } from "./icons";

export type ExportFormat = "png" | "svg" | "pdf" | "md" | "json" | "mmd";

let ctx: CanvasRenderingContext2D | null = null;
/** Text width with the app font (Geist is loaded in the document). */
export const measure: Measure = (text, size, weight = 300) => {
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * size * 0.55;
  ctx.font = `${weight} ${size}px "Geist Variable", Helvetica, sans-serif`;
  return ctx.measureText(text).width;
};

const iconCache = new Map<string, string | null>();
/** Children of a lucide icon's SVG (24 × 24 box), rendered once off-screen. */
export function iconBody(name: string): string | null {
  if (iconCache.has(name)) return iconCache.get(name)!;
  const Icon = ICONS[name];
  let body: string | null = null;
  if (Icon) {
    const host = document.createElement("div");
    const root = createRoot(host);
    flushSync(() => root.render(createElement(Icon, { size: 24 })));
    body = host.querySelector("svg")?.innerHTML ?? null;
    root.unmount();
  }
  iconCache.set(name, body);
  return body;
}

async function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

let fontCss: Promise<string> | null = null;
/** Geist embedded as a data URL, so rasterised and saved SVGs keep the typeface. */
function embeddedFont(): Promise<string> {
  fontCss ??= fetch(geistUrl)
    .then((r) => r.blob())
    .then(toDataUrl)
    .then((u) => `@font-face{font-family:"Geist Variable";font-weight:100 900;src:url(${u}) format("woff2");}`)
    .catch(() => "");
  return fontCss;
}

/** Images on the board as data URLs (an SVG file and a rasterised SVG cannot load vault URLs). */
async function inlineImages(doc: CanvasDoc, vault: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const files = [...new Set(doc.nodes.filter((n) => n.type === "file" && n.file && /\.(png|jpe?g|gif|webp|svg)$/i.test(n.file)).map((n) => n.file!))];
  await Promise.all(
    files.map(async (f) => {
      try {
        const url = (globalThis as { __US_ASSET_URL__?: (p: string) => string }).__US_ASSET_URL__?.(f) ?? assetUrl(vault, f);
        out.set(f, url.startsWith("data:") ? url : await toDataUrl(await (await fetch(url)).blob()));
      } catch {
        /* a missing image is left out */
      }
    }),
  );
  return out;
}

async function options(doc: CanvasDoc, vault: string, live: Map<string, NodeSummary>, withFont: boolean): Promise<SvgOptions> {
  const images = await inlineImages(doc, vault);
  return {
    measure,
    iconBody,
    imageHref: (f) => images.get(f),
    liveTitle: (r) => live.get(r)?.title,
    css: withFont ? await embeddedFont() : undefined,
    palette: themePalette(),
    background: getComputedStyle(document.documentElement).getPropertyValue("--stage").trim() || undefined,
  };
}

/** The export is drawn in the theme the board is shown in (light or dark). */
function themePalette(): Partial<ExportPalette> {
  const tokens: Record<keyof ExportPalette, string> = {
    void: "void",
    carbon: "carbon",
    graphite: "graphite",
    line: "line",
    rule: "rule",
    bone: "bone",
    soft: "soft",
    steel: "steel",
    wire: "wire",
    wireDim: "wire-dim",
    signal: "signal",
  };
  const out: Partial<ExportPalette> = {};
  for (const [k, t] of Object.entries(tokens)) {
    const v = cssColor(t);
    if (/^#[0-9a-f]{6}$/i.test(v)) out[k as keyof ExportPalette] = v;
  }
  return out;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not render the board image"));
    img.src = src;
  });
}

/** Rasterise an SVG at `scale` (capped so the canvas stays within WebKit's limits). */
export async function svgToCanvas(svg: string, scale = 2): Promise<HTMLCanvasElement> {
  const m = /width="(\d+)" height="(\d+)"/.exec(svg);
  const w = Number(m?.[1] ?? 800);
  const h = Number(m?.[2] ?? 600);
  const k = Math.min(scale, 8192 / w, 8192 / h, Math.sqrt(40e6 / (w * h)));
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = await loadImage(url);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const canvasBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Export failed"))), type, q));

/**
 * A minimal PDF with one JPEG page per image (the preview's fallback for
 * the vector PDF of the desktop app). Page size in points = image size / scale.
 */
export function rasterPdf(pages: { jpeg: Uint8Array; width: number; height: number; scale: number }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    parts.push(u);
    len += u.length;
  };
  const obj = (id: number, body: (Uint8Array | string)[]) => {
    offsets[id] = len;
    push(`${id} 0 obj\n`);
    body.forEach(push);
    push("\nendobj\n");
  };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const n = pages.length;
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, [`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`]);
  pages.forEach((p, i) => {
    const id = 3 + i * 3;
    const w = +(p.width / p.scale).toFixed(2);
    const h = +(p.height / p.scale).toFixed(2);
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(id, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`]);
    obj(id + 1, [`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, "\nendstream"]);
    obj(id + 2, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
  });
  const xref = len;
  const count = 3 + n * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function bytesToBase64(b: Uint8Array): Promise<string> {
  const u = await toDataUrl(new Blob([b as BlobPart]));
  return u.slice(u.indexOf(",") + 1);
}

const MIME: Record<ExportFormat, string> = { png: "image/png", svg: "image/svg+xml", pdf: "application/pdf", md: "text/markdown", json: "application/json", mmd: "text/plain" };
const LABEL: Record<ExportFormat, string> = { png: "PNG image", svg: "SVG image", pdf: "PDF", md: "Markdown", json: "JSON Canvas", mmd: "Mermaid flowchart" };

/** Save through the dialog (desktop) or download (preview). Returns the place it went, or null when cancelled. */
async function deliver(name: string, format: ExportFormat, data: Uint8Array | string): Promise<string | null> {
  if (inTauri && !(globalThis as { __US_PREVIEW__?: boolean }).__US_PREVIEW__) {
    const path = await save({ defaultPath: name, filters: [{ name: LABEL[format], extensions: [format === "json" ? "canvas.json" : format] }] });
    if (!path) return null;
    if (typeof data === "string") await api.writeExportFile(path, data, false);
    else await api.writeExportFile(path, await bytesToBase64(data), true);
    return path;
  }
  const blob = new Blob([typeof data === "string" ? data : (data as BlobPart)], { type: MIME[format] });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  (globalThis as { __US_LAST_EXPORT__?: unknown }).__US_LAST_EXPORT__ = { name, format, size: blob.size, text: typeof data === "string" ? data : undefined };
  return name;
}

export interface ExportInput {
  doc: CanvasDoc;
  /** Selection to export; null or empty for the whole board. */
  selection: Set<string> | null;
  markdown: string;
  vault: string;
  live: Map<string, NodeSummary>;
  title: string;
}

/** Export the board; resolves to the saved file name, or null when cancelled. */
export async function exportBoard(format: ExportFormat, i: ExportInput): Promise<string | null> {
  const base = (i.title || "Board").replace(/[\\/:*?"<>|]+/g, "-").trim() || "Board";
  if (scriptOf(i.doc)) {
    const wall = publicExport(i.doc);
    i = { ...i, doc: wall.canvas, markdown: wall.markdown };
  }
  const part = i.selection?.size ? " (selection)" : "";
  if (format === "md") return deliver(`${base}.md`, format, i.markdown);
  if (format === "json") return deliver(`${base}.canvas.json`, format, JSON.stringify(i.doc, null, 2) + "\n");
  if (format === "mmd") {
    const source = await api.exportBoardMermaid(i.doc);
    return deliver(`${base}.mmd`, format, source);
  }
  if (format === "pdf") {
    const o = await options(i.doc, i.vault, i.live, false);
    const pages = i.selection?.size ? [boardToSvg(i.doc, i.selection, o)].filter((s): s is string => !!s) : framePages(i.doc, o);
    if (!pages.length) throw new Error("The board is empty");
    if (inTauri && !(globalThis as { __US_PREVIEW__?: boolean }).__US_PREVIEW__) {
      const path = await save({ defaultPath: `${base}${part}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (!path) return null;
      await api.exportBoardPdf(path, pages);
      return path;
    }
    // Preview: raster pages (the desktop app writes vector PDF).
    const css = await embeddedFont();
    const scale = 2;
    const out = [];
    for (const svg of pages) {
      const c = await svgToCanvas(svg.replace("<defs>", `<defs><style>${css}</style>`), scale);
      const jpeg = new Uint8Array(await (await canvasBlob(c, "image/jpeg", 0.92)).arrayBuffer());
      out.push({ jpeg, width: c.width, height: c.height, scale: c.width / Number(/width="(\d+)"/.exec(svg)?.[1] ?? c.width) });
    }
    return deliver(`${base}${part}.pdf`, format, rasterPdf(out));
  }
  const o = await options(i.doc, i.vault, i.live, true);
  const svg = boardToSvg(i.doc, i.selection, o);
  if (!svg) throw new Error("Nothing to export");
  if (format === "svg") return deliver(`${base}${part}.svg`, format, svg);
  const c = await svgToCanvas(svg, 2);
  return deliver(`${base}${part}.png`, format, new Uint8Array(await (await canvasBlob(c, "image/png")).arrayBuffer()));
}
