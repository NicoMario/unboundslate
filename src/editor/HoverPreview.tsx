// Page preview on hover (Obsidian's core plugin, Notion's link previews):
// resting on a wikilink or an embed's title for 300 ms shows the linked note,
// section or block in a hairline popover; with ⌘ held it shows at once.
// Moving into the popover keeps it open; Esc or leaving closes it.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, errorMessage, type Transclusion } from "../lib/api";
import { MarkdownView } from "../components/MarkdownView";
import { cleanTitle } from "../lib/format";
import type { LinkHover } from "./host";

export const HOVER_DELAY_MS = 300;
const HIDE_DELAY_MS = 180;
const WIDTH = 440;

const cache = new Map<string, Promise<Transclusion>>();

/** The preview's content, cached for 30 s so moving over a link again is instant. */
function load(reference: string): Promise<Transclusion> {
  let p = cache.get(reference);
  if (!p) {
    p = api.resolveEmbed(reference);
    cache.set(reference, p);
    p.catch(() => cache.delete(reference));
    window.setTimeout(() => cache.delete(reference), 30_000);
  }
  return p;
}

interface Shown {
  reference: string;
  rect: DOMRect;
}

/** State machine of the preview; `onHover` goes into the editor host. */
export function useHoverPreview() {
  const [shown, setShown] = useState<Shown | null>(null);
  const pending = useRef<LinkHover | null>(null);
  const showTimer = useRef<number | undefined>(undefined);
  const hideTimer = useRef<number | undefined>(undefined);

  const show = useCallback((h: LinkHover) => {
    window.clearTimeout(showTimer.current);
    pending.current = null;
    setShown({ reference: h.reference, rect: h.rect });
  }, []);

  const onHover = useCallback(
    (h: LinkHover | null) => {
      window.clearTimeout(showTimer.current);
      if (!h) {
        pending.current = null;
        hideTimer.current = window.setTimeout(() => setShown(null), HIDE_DELAY_MS);
        return;
      }
      window.clearTimeout(hideTimer.current);
      if (h.immediate) return show(h);
      pending.current = h;
      showTimer.current = window.setTimeout(() => pending.current && show(pending.current), HOVER_DELAY_MS);
    },
    [show],
  );

  useEffect(() => {
    // ⌘ pressed while resting on a link: show now. Esc closes.
    const key = (e: KeyboardEvent) => {
      if ((e.key === "Meta" || e.key === "Control") && pending.current) show(pending.current);
      if (e.key === "Escape") setShown(null);
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      window.clearTimeout(showTimer.current);
      window.clearTimeout(hideTimer.current);
    };
  }, [show]);

  const keep = useCallback(() => window.clearTimeout(hideTimer.current), []);
  const leave = useCallback(() => {
    hideTimer.current = window.setTimeout(() => setShown(null), HIDE_DELAY_MS);
  }, []);
  return { shown, onHover, keep, leave, close: () => setShown(null) };
}

export function HoverPreview({ shown, onOpen, keep, leave, close }: { shown: Shown | null; onOpen: (r: string) => void; keep: () => void; leave: () => void; close: () => void }) {
  const [data, setData] = useState<{ ref: string; t: Transclusion | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!shown) return;
    let live = true;
    load(shown.reference)
      .then((t) => live && setData({ ref: shown.reference, t, error: null }))
      .catch((e) => live && setData({ ref: shown.reference, t: null, error: errorMessage(e) }));
    return () => {
      live = false;
    };
  }, [shown]);
  if (!shown) return null;
  const r = shown.rect;
  const below = window.innerHeight - r.bottom > 260 || r.top < 260;
  const left = Math.max(12, Math.min(r.left, window.innerWidth - WIDTH - 12));
  const style: React.CSSProperties = below ? { left, top: r.bottom + 6 } : { left, bottom: window.innerHeight - r.top + 6 };
  const current = data && data.ref === shown.reference ? data : null;
  const [target, sub] = shown.reference.split("#");
  // The note's own `# Title` repeats the header line.
  const content = current?.t?.content?.replace(/^\s*#\s+(.+)\n+/, (m, h: string) => (h.trim().toLowerCase() === target.trim().toLowerCase() ? "" : m));
  return createPortal(
    <div role="dialog" aria-label={`Preview of ${target}`} className="hover-preview" style={style} onMouseEnter={keep} onMouseLeave={leave}>
      <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2">
        <span className="truncate text-[13px] text-steel">
          {cleanTitle(target)}
          {sub ? ` › ${sub.replace(/^\^/, "")}` : ""}
        </span>
        <button
          type="button"
          className="shrink-0 text-[13px] text-soft hover:text-bone"
          onClick={() => {
            close();
            onOpen(shown.reference);
          }}
        >
          Open
        </button>
      </div>
      <div className="hover-preview-body prose-slate">
        {!current ? (
          <p className="text-dim">Loading…</p>
        ) : current.error ? (
          <p className="text-amber">{current.error}</p>
        ) : !current.t?.target_id ? (
          <p className="text-steel">“{target}” does not exist yet. Click the link to create it.</p>
        ) : content == null || !content.trim() ? (
          <p className="text-steel">{content == null && sub ? `No section “${sub}” in this note.` : "Empty page."}</p>
        ) : (
          <MarkdownView body={content.length > 6000 ? `${content.slice(0, 6000)}\n\n…` : content} transclusions={[]} onOpen={(ref) => { close(); onOpen(ref); }} />
        )}
      </div>
    </div>,
    document.body,
  );
}
