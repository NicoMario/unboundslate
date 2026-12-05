import { fileManager } from "../lib/platform";
// Embedded files in a note: images with a resize handle (width stored
// Obsidian-style as `![[shot.png|400]]`), PDFs as a first-page preview that
// opens the viewer, other files as a hairline row with "Show in Finder".
import { useEffect, useRef, useState } from "react";
import { assetUrl, errorMessage } from "../lib/api";
import { editorFiles, sizeOf } from "./files";
export { sizeOf };
// Only the URL string: pdf.js itself loads when the first PDF preview renders.
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|heic|avif|bmp)$/i;
export const PDF_FILE = /\.pdf$/i;
export const VIDEO_FILE = /\.(mp4|mov|mkv|ogv|webm)$/i;

interface ImageProps {
  src: string;
  alt: string;
  alias: string | null;
  /** Store a new width (`null` = natural size). */
  onResize: (width: number | null) => void;
  editable: boolean;
}

export function ImageEmbed({ src, alt, alias, onResize, editable }: ImageProps) {
  const size = sizeOf(alias);
  const [live, setLive] = useState<number | null>(null);
  const [broken, setBroken] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const width = live ?? size?.width ?? null;

  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const img = box.current?.querySelector("img");
    const max = box.current?.parentElement?.getBoundingClientRect().width ?? 2000;
    if (!img) return;
    const x0 = e.clientX;
    const w0 = img.getBoundingClientRect().width;
    let w = w0;
    const move = (ev: PointerEvent) => {
      w = Math.round(Math.min(max, Math.max(48, w0 + ev.clientX - x0)));
      setLive(w);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("is-resizing-image");
      setLive(null);
      if (Math.abs(w - w0) >= 2) onResize(w);
    };
    document.body.classList.add("is-resizing-image");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (broken) return <span className="text-amber">Image not readable: {alt}</span>;
  return (
    <span ref={box} className="image-embed" style={width ? { width: `${width}px` } : undefined}>
      <img
        src={src}
        alt={alt}
        draggable={false}
        onError={() => setBroken(true)}
        style={size?.height && !live ? { height: `${size.height}px`, objectFit: "contain" } : undefined}
      />
      {editable && (
        <span
          className="image-resize"
          role="slider"
          aria-label="Resize image"
          aria-valuenow={width ?? undefined}
          title={width ? `${width} px · double-click for the natural size` : "Drag to resize"}
          onPointerDown={start}
          onDoubleClick={(e) => {
            e.preventDefault();
            onResize(null);
          }}
        />
      )}
      {live !== null && <span className="image-size font-mono">{live}</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// PDF: first page as a picture, rendered once per file and session.

const thumbs = new Map<string, Promise<{ url: string; pages: number }>>();

async function renderThumb(url: string): Promise<{ url: string; pages: number }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
  const task = pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()), cMapUrl: "/pdfjs/cmaps/", standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/" });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = (180 * Math.min(2, window.devicePixelRatio || 1)) / base.width;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    await page.render({ canvas, viewport: vp }).promise;
    return { url: canvas.toDataURL("image/png"), pages: doc.numPages };
  } finally {
    void task.destroy();
  }
}

export function pdfThumb(url: string) {
  let p = thumbs.get(url);
  if (!p) {
    p = renderThumb(url);
    p.catch(() => thumbs.delete(url));
    thumbs.set(url, p);
  }
  return p;
}

export function PdfCard({ src, name, onOpen }: { src: string; name: string; onOpen: () => void }) {
  const [thumb, setThumb] = useState<{ url: string; pages: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    pdfThumb(src)
      .then((t) => live && setThumb(t))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [src]);
  return (
    <span role="button" tabIndex={0} className="pdf-card" onClick={onOpen} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()} title={`Open ${name} in the viewer`}>
      <span className="pdf-thumb">{thumb ? <img src={thumb.url} alt={`First page of ${name}`} draggable={false} /> : <span className="pdf-thumb-empty" />}</span>
      <span className="flex min-w-0 flex-col gap-1.5 text-left">
        <span className="truncate text-bone">{name}</span>
        <span className="font-mono text-[12px] text-steel">{error ? "Preview not available" : thumb ? `PDF · ${thumb.pages} ${thumb.pages === 1 ? "page" : "pages"}` : "PDF"}</span>
        <span className="text-[13px] text-soft">Open viewer · highlight and annotate →</span>
      </span>
    </span>
  );
}

/** A file the app does not display (Word, ZIP, …): name, type and Show in Finder. */
export function FileCard({ path, onError }: { path: string; onError: (m: string) => void }) {
  const name = path.split("/").pop() ?? path;
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toUpperCase() ?? "FILE";
  return (
    <span className="file-card">
      <span className="font-mono text-[11px] text-steel">{ext}</span>
      <span className="min-w-0 flex-1 truncate text-bone">{name}</span>
      <button type="button" className="text-[13px] text-soft hover:text-bone" onClick={() => void editorFiles.revealAttachment(path).catch((e) => onError(errorMessage(e)))}>
        Show in {fileManager}
      </button>
    </span>
  );
}

export function VideoEmbed({ vaultPath, path }: { vaultPath: string; path: string }) {
  return <video controls preload="metadata" src={assetUrl(vaultPath, path)} className="max-h-[420px] max-w-full" />;
}
