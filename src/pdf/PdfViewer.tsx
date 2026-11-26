// PDF viewer with a non-destructive annotation layer (pdf.js).
//
// The PDF is never modified. Highlights, ink strokes and notes are stored in
// `<asset>.annotations.json` in PDF points (origin top-left), written through
// `save_annotations`, which also rewrites the `## Extracted Highlights &
// Annotations` block of every note that embeds the PDF.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
// The legacy build carries polyfills (Promise.withResolvers, …) so the viewer
// also runs in the WebKit of older macOS versions.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "./textLayer.css";
import { assetUrl, errorMessage, type Annotation, type AnnotationLayer, type NodeSummary, type Rect } from "../lib/api";
import { useSlate } from "../lib/store";
import { mergeLineRects, newAnnotationId, simplifyStroke, strokePath } from "./geometry";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type Tool = "select" | "highlight" | "pen" | "note";

export const HIGHLIGHT_COLORS = [
  { id: "amber", hex: "#F5A524", label: "Amber" },
  { id: "green", hex: "#10B981", label: "Green" },
  { id: "cyan", hex: "#38BDF8", label: "Cyan" },
] as const;

const INK_COLOR = "#38BDF8";
const TOOL_KEYS: Record<string, Tool> = { v: "select", h: "highlight", p: "pen", n: "note" };

interface PageSize {
  width: number;
  height: number;
}

export interface ViewerState {
  layer: AnnotationLayer;
  selected: string | null;
}

interface Props {
  asset: NodeSummary;
  /** Controlled annotation state, shared with the annotation list. */
  layer: AnnotationLayer | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Persist a new layer; `label` names the change for Undo. */
  onChange: (next: AnnotationLayer, label: string, select?: string, undoable?: boolean) => void;
}

export function PdfViewer({ asset, layer, selected, onSelect, onChange }: Props) {
  const info = useSlate((s) => s.info);
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("highlight");
  const [color, setColor] = useState<string>(HIGHLIGHT_COLORS[0].hex);
  const [zoom, setZoom] = useState<number | null>(null); // null = fit width
  const [width, setWidth] = useState(800);
  const scroller = useRef<HTMLDivElement>(null);

  // Load the document.
  useEffect(() => {
    let live = true;
    setDoc(null);
    setError(null);
    // Fetch the bytes ourselves: the Tauri asset protocol serves plain GETs,
    // so pdf.js never needs range requests or XHR on a custom scheme.
    let task: pdfjs.PDFDocumentLoadingTask | null = null;
    fetch(assetUrl(info?.vault_path ?? "", asset.path))
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
        return r.arrayBuffer();
      })
      .then((buf) => {
        if (!live) return null;
        task = pdfjs.getDocument({
          data: new Uint8Array(buf),
          cMapUrl: "/pdfjs/cmaps/",
          standardFontDataUrl: "/pdfjs/standard_fonts/",
          wasmUrl: "/pdfjs/wasm/",
        });
        return task.promise;
      })
      .then(async (d) => {
        if (!d) return;
        const s: PageSize[] = [];
        for (let i = 1; i <= d.numPages; i++) {
          const vp = (await d.getPage(i)).getViewport({ scale: 1 });
          s.push({ width: vp.width, height: vp.height });
        }
        if (live) {
          setSizes(s);
          setDoc(d);
        }
      })
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [asset.path, info?.vault_path]);

  // Fit width follows the column.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const maxWidth = sizes.reduce((m, s) => Math.max(m, s.width), 612);
  const fit = Math.max(0.5, Math.min(2.5, (width - 112) / maxWidth));
  const scale = zoom ?? fit;

  // Keyboard: V H P N switch tools, Delete removes the selected annotation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const next = TOOL_KEYS[e.key.toLowerCase()];
      if (next) {
        setTool(next);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && selected && layer) {
        e.preventDefault();
        onChange({ ...layer, annotations: layer.annotations.filter((a) => a.id !== selected) }, "Removed annotation");
        onSelect(null);
      }
      if (e.key === "Escape") onSelect(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, layer, onChange, onSelect]);

  // Highlight: turn the text selection into one annotation per page.
  const commitSelection = useCallback(() => {
    if (tool !== "highlight" || !layer) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (!text) return;
    const pages = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-page]") ?? [])];
    const added: Annotation[] = [];
    for (const pageEl of pages) {
      const box = pageEl.getBoundingClientRect();
      const rects: Rect[] = [];
      for (const r of range.getClientRects()) {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (r.width < 1 || cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) continue;
        rects.push({ x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, width: r.width / scale, height: r.height / scale });
      }
      if (!rects.length) continue;
      const page = Number(pageEl.dataset.page);
      const textLayer = pageEl.querySelector(".textLayer");
      const pageText = textLayer && range.intersectsNode(textLayer) ? clippedText(range, textLayer) : text;
      added.push({
        id: newAnnotationId("hl"),
        kind: "highlight",
        page,
        rects: mergeLineRects(rects),
        color,
        text: pageText || text,
        created_at: localStamp(),
      });
    }
    sel.removeAllRanges();
    if (!added.length) return;
    onChange(
      { ...layer, annotations: [...layer.annotations, ...added] },
      added.length === 1 ? `Highlighted on page ${added[0].page}` : `Highlighted on ${added.length} pages`,
      added[added.length - 1].id,
    );
  }, [tool, layer, color, scale, onChange]);

  const addInk = useCallback(
    (page: number, points: [number, number][]) => {
      if (!layer || points.length < 2) return;
      const pts = simplifyStroke(points, 0.6);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const bbox: Rect = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
      const a: Annotation = { id: newAnnotationId("ink"), kind: "ink", page, rects: [bbox], path: strokePath(pts), color: INK_COLOR, created_at: localStamp() };
      onChange({ ...layer, annotations: [...layer.annotations, a] }, `Drew on page ${page}`, a.id);
    },
    [layer, onChange],
  );

  // Agent highlights arrive with their passage only; pages report where it is.
  const placeFound = useCallback(
    (found: { id: string; rects: Rect[] }[]) => {
      if (!layer) return;
      const byId = new Map(found.map((f) => [f.id, f.rects]));
      const next = { ...layer, annotations: layer.annotations.map((a) => (byId.has(a.id) && !a.rects?.length ? { ...a, rects: byId.get(a.id) } : a)) };
      onChange(next, "Placed highlights", undefined, false);
    },
    [layer, onChange],
  );

  const addNote = useCallback(
    (page: number, x: number, y: number) => {
      if (!layer) return;
      const a: Annotation = { id: newAnnotationId("note"), kind: "margin_note", page, rects: [{ x, y, width: 14, height: 14 }], note: "", created_at: localStamp() };
      onChange({ ...layer, annotations: [...layer.annotations, a] }, `Added a note on page ${page}`, a.id);
    },
    [layer, onChange],
  );

  const byPage = useMemo(() => {
    const m = new Map<number, Annotation[]>();
    for (const a of layer?.annotations ?? []) m.set(a.page, [...(m.get(a.page) ?? []), a]);
    return m;
  }, [layer]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-6 border-b border-line px-14 py-3">
        <div role="toolbar" aria-label="Annotation tools" className="flex items-center gap-6">
          {(
            [
              ["select", "Select", "V"],
              ["highlight", "Highlight", "H"],
              ["pen", "Pen", "P"],
              ["note", "Note", "N"],
            ] as const
          ).map(([id, label, key]) => (
            <button
              key={id}
              aria-pressed={tool === id}
              onClick={() => setTool(id)}
              title={`${label} (${key})`}
              className={`-mb-[13px] border-b pb-3 transition-colors duration-150 ${tool === id ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}
            >
              {label}
            </button>
          ))}
          {tool === "highlight" && (
            <span className="flex items-center gap-2 pl-2" role="radiogroup" aria-label="Highlight colour">
              {HIGHLIGHT_COLORS.map((c) => (
                <button
                  key={c.id}
                  role="radio"
                  aria-checked={color === c.hex}
                  aria-label={c.label}
                  title={c.label}
                  onClick={() => setColor(c.hex)}
                  className={`size-3.5 border ${color === c.hex ? "border-bone" : "border-transparent"}`}
                  style={{ background: c.hex }}
                />
              ))}
            </span>
          )}
        </div>
        <div className="flex items-center gap-4 font-mono text-[12px] text-steel">
          <span>{sizes.length ? `${sizes.length} ${sizes.length === 1 ? "page" : "pages"}` : ""}</span>
          <button aria-label="Zoom out" className="hover:text-bone" onClick={() => setZoom(Math.max(0.5, +(scale - 0.1).toFixed(2)))}>
            −
          </button>
          <button className="w-12 text-center hover:text-bone" title="Fit width" onClick={() => setZoom(null)}>
            {Math.round(scale * 100)}%
          </button>
          <button aria-label="Zoom in" className="hover:text-bone" onClick={() => setZoom(Math.min(3, +(scale + 0.1).toFixed(2)))}>
            +
          </button>
        </div>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-void px-14 py-8" onMouseUp={commitSelection}>
        {error && <p className="text-amber">Could not open the PDF: {error}</p>}
        {!error && !doc && <p className="text-steel">Opening…</p>}
        <div className="flex flex-col items-center gap-6">
          {doc &&
            sizes.map((size, i) => (
              <Page
                key={i}
                doc={doc}
                number={i + 1}
                size={size}
                scale={scale}
                tool={tool}
                annotations={byPage.get(i + 1) ?? []}
                selected={selected}
                onSelect={onSelect}
                onInk={addInk}
                onNote={addNote}
                onPlace={placeFound}
              />
            ))}
        </div>
      </div>
    </div>
  );
}

/**
 * A DOM range over the passage in a page's text layer. Whitespace and case
 * are ignored, because pdf.js splits lines into spans without spaces.
 */
export function findPassage(container: Node, passage: string): Range | null {
  const chars: { node: Text; offset: number }[] = [];
  let flat = "";
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const t = n.data;
    for (let i = 0; i < t.length; i++) {
      if (/\s/.test(t[i])) continue;
      chars.push({ node: n, offset: i });
      flat += t[i].toLowerCase();
    }
  }
  const needle = passage.replace(/\s+/g, "").toLowerCase();
  const at = needle ? flat.indexOf(needle) : -1;
  if (at < 0) return null;
  const start = chars[at];
  const end = chars[at + needle.length - 1];
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  return range;
}

/** The part of a selection that lies inside one page's text layer. */
function clippedText(range: Range, container: Node): string {
  const r = range.cloneRange();
  if (!container.contains(range.startContainer)) r.setStart(container, 0);
  if (!container.contains(range.endContainer)) r.setEnd(container, container.childNodes.length);
  return r.toString().replace(/\s+/g, " ").trim();
}

function localStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ---------------------------------------------------------------------------

interface PageProps {
  doc: pdfjs.PDFDocumentProxy;
  number: number;
  size: PageSize;
  scale: number;
  tool: Tool;
  annotations: Annotation[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onInk: (page: number, points: [number, number][]) => void;
  onNote: (page: number, x: number, y: number) => void;
  /** Rectangles found for highlights that only carry their passage (made by agents). */
  onPlace: (found: { id: string; rects: Rect[] }[]) => void;
}

function Page({ doc, number, size, scale, tool, annotations, selected, onSelect, onInk, onNote, onPlace }: PageProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(number <= 2);
  const [stroke, setStroke] = useState<[number, number][] | null>(null);
  const strokeRef = useRef<[number, number][] | null>(null);
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const onPlaceRef = useRef(onPlace);
  onPlaceRef.current = onPlace;
  const unplacedKey = annotations.filter((a) => a.kind === "highlight" && !a.rects?.length).map((a) => a.id).join();

  // Render lazily when the page scrolls near the viewport.
  useEffect(() => {
    const el = root.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setVisible(true), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: pdfjs.RenderTask | null = null;
    let textLayer: pdfjs.TextLayer | null = null;
    void (async () => {
      const page = await doc.getPage(number);
      if (cancelled || !canvas.current || !text.current) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale });
      const c = canvas.current;
      c.width = Math.floor(viewport.width * dpr);
      c.height = Math.floor(viewport.height * dpr);
      c.style.width = `${viewport.width}px`;
      c.style.height = `${viewport.height}px`;
      renderTask = page.render({ canvas: c, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      text.current.replaceChildren();
      textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text.current, viewport });
      await Promise.all([renderTask.promise.catch(() => {}), textLayer.render().catch(() => {})]);
      if (cancelled || !text.current || !root.current) return;
      const unplaced = annotationsRef.current.filter((a) => a.kind === "highlight" && !a.rects?.length && a.text);
      if (!unplaced.length) return;
      const box = root.current.getBoundingClientRect();
      const found = unplaced.flatMap((a) => {
        const range = findPassage(text.current!, a.text!);
        if (!range) return [];
        const rects = [...range.getClientRects()]
          .filter((r) => r.width >= 1)
          .map((r) => ({ x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, width: r.width / scale, height: r.height / scale }));
        return rects.length ? [{ id: a.id, rects: mergeLineRects(rects) }] : [];
      });
      if (found.length) onPlaceRef.current(found);
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [doc, number, scale, visible, unplacedKey]);

  const toPoint = (e: ReactPointerEvent | PointerEvent): [number, number] => {
    const box = root.current!.getBoundingClientRect();
    return [(e.clientX - box.left) / scale, (e.clientY - box.top) / scale];
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (tool === "pen" && e.button === 0) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      strokeRef.current = [toPoint(e)];
      setStroke(strokeRef.current);
    } else if (tool === "note" && e.button === 0) {
      const [x, y] = toPoint(e);
      onNote(number, x - 7, y - 7);
    }
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!strokeRef.current) return;
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    strokeRef.current = [...strokeRef.current, ...events.map((ev) => toPoint(ev))];
    setStroke(strokeRef.current);
  };
  const onPointerUp = () => {
    if (!strokeRef.current) return;
    onInk(number, strokeRef.current);
    strokeRef.current = null;
    setStroke(null);
  };

  const drawing = tool === "pen" || tool === "note";

  return (
    <div
      ref={root}
      data-page={number}
      className="pdf-page relative shrink-0 bg-white"
      style={
        {
          width: size.width * scale,
          height: size.height * scale,
          "--total-scale-factor": scale,
          "--scale-round-x": "1px",
          "--scale-round-y": "1px",
        } as React.CSSProperties
      }
    >
      <canvas ref={canvas} className="absolute inset-0" aria-hidden="true" />
      <svg
        className="absolute inset-0 z-[1]"
        width={size.width * scale}
        height={size.height * scale}
        viewBox={`0 0 ${size.width} ${size.height}`}
        style={{ pointerEvents: "none", mixBlendMode: "multiply" }}
        aria-hidden="true"
      >
        {annotations
          .filter((a) => a.kind === "highlight")
          .flatMap((a) =>
            (a.rects ?? []).map((r, i) => (
              <rect key={`${a.id}-${i}`} x={r.x} y={r.y} width={r.width} height={r.height} fill={a.color ?? HIGHLIGHT_COLORS[0].hex} fillOpacity={0.38} />
            )),
          )}
      </svg>
      <div ref={text} className={`textLayer ${tool === "highlight" ? "tool-highlight" : ""}`} style={{ pointerEvents: drawing ? "none" : undefined }} />
      <svg
        className="absolute inset-0 z-[3]"
        width={size.width * scale}
        height={size.height * scale}
        viewBox={`0 0 ${size.width} ${size.height}`}
        style={{ pointerEvents: drawing ? "all" : "none", cursor: tool === "pen" ? "crosshair" : tool === "note" ? "cell" : undefined, touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {annotations.map((a) => {
          const isSel = a.id === selected;
          const pick = (e: React.MouseEvent) => {
            e.stopPropagation();
            onSelect(a.id);
          };
          if (a.kind === "ink" && a.path)
            return (
              <g key={a.id} data-ann={a.id} style={{ pointerEvents: "stroke", cursor: "pointer" }} onClick={pick}>
                <path d={a.path} fill="none" stroke="transparent" strokeWidth={10} />
                <path d={a.path} fill="none" stroke={a.color ?? INK_COLOR} strokeWidth={isSel ? 2.4 : 1.6} strokeLinecap="round" strokeLinejoin="round" />
              </g>
            );
          if (a.kind === "highlight")
            return (a.rects ?? []).map((r, i) => (
              <rect
                key={`${a.id}-${i}`}
                data-ann={i === 0 ? a.id : undefined}
                x={r.x}
                y={r.y}
                width={r.width}
                height={r.height}
                fill="transparent"
                stroke={isSel ? "var(--color-void)" : "none"}
                strokeWidth={0.8}
                style={{ pointerEvents: tool === "select" ? "all" : "none", cursor: "pointer" }}
                onClick={pick}
              />
            ));
          const r = a.rects?.[0];
          if (!r) return null;
          return (
            <g key={a.id} data-ann={a.id} style={{ pointerEvents: "all", cursor: "pointer" }} onClick={pick}>
              <rect x={r.x} y={r.y} width={14} height={14} fill="var(--color-amber)" stroke={isSel ? "var(--color-void)" : "none"} strokeWidth={1} />
              <path d={`M${r.x + 3.5} ${r.y + 5}h7M${r.x + 3.5} ${r.y + 8}h5`} stroke="var(--color-void)" strokeWidth={1} />
            </g>
          );
        })}
        {stroke && <path d={strokePath(stroke)} fill="none" stroke={INK_COLOR} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
      <span className="absolute -left-10 top-0 font-mono text-[11px] text-dim">{number}</span>
    </div>
  );
}
