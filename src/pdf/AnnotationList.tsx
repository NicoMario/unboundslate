// Right column next to the PDF: every annotation in page order, editable
// notes, and where agents read the extracted Markdown.
import { useEffect, useRef, useState } from "react";
import type { Annotation, AnnotationLayer, NodeDocument } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { TextAction } from "../components/ui";

const KIND_LABEL: Record<Annotation["kind"], string> = {
  highlight: "Highlight",
  ink: "Pen",
  margin_note: "Note",
  text_callout: "Callout",
};

interface Props {
  doc: NodeDocument;
  layer: AnnotationLayer | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (next: AnnotationLayer, label: string) => void;
  onOpen: (reference: string) => void;
}

export function AnnotationList({ doc, layer, selected, onSelect, onChange, onOpen }: Props) {
  const embedders = doc.context.backlinks.filter((l) => l.kind === "embed");
  // Strokes recognized together are listed once, under their first stroke.
  const grouped = new Set((layer?.annotations ?? []).flatMap((a) => a.ocr_of ?? []));
  const items = [...(layer?.annotations ?? [])].filter((a) => !grouped.has(a.id)).sort((a, b) => a.page - b.page || (a.rects?.[0]?.y ?? 0) - (b.rects?.[0]?.y ?? 0));
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector(`[data-annotation="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  /** A click in the list brings the annotation into view in the PDF. */
  const pick = (id: string) => {
    const next = id === selected ? null : id;
    onSelect(next);
    if (next) document.querySelector(`[data-page] [data-ann="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const update = (a: Annotation, patch: Partial<Annotation>, label: string) => {
    if (!layer) return;
    onChange({ ...layer, annotations: layer.annotations.map((x) => (x.id === a.id ? { ...x, ...patch } : x)) }, label);
  };
  const remove = (a: Annotation) => {
    if (!layer) return;
    const gone = new Set([a.id, ...(a.ocr_of ?? [])]);
    onChange({ ...layer, annotations: layer.annotations.filter((x) => !gone.has(x.id)) }, `Removed ${KIND_LABEL[a.kind].toLowerCase()}`);
    onSelect(null);
  };

  return (
    <aside aria-label="Annotations" className="flex min-h-0 flex-col gap-8 overflow-y-auto border-l border-line py-10 pr-12 pl-8">
      <div ref={listRef} className="flex flex-col">
        <span className="flex justify-between pb-2 text-steel">
          Annotations <span className="font-mono text-[12px]">{items.length}</span>
        </span>
        {items.length === 0 && <span className="border-t border-line py-2.5 text-steel">Select text to highlight it.</span>}
        {items.map((a, i) => (
          <Row
            key={a.id}
            a={a}
            first={i === 0 || items[i - 1].page !== a.page}
            last={i === items.length - 1}
            selected={a.id === selected}
            onSelect={() => pick(a.id)}
            onNote={(note) => update(a, { note: note || undefined }, "Edited note")}
            onRemove={() => remove(a)}
          />
        ))}
      </div>

      <div className="flex flex-col">
        <span className="pb-2 text-steel">Agents read it in</span>
        {embedders.length ? (
          embedders.map((l, i) => (
            <button
              key={l.source_id}
              onClick={() => onOpen(l.source_id)}
              className={`flex justify-between gap-3 border-t border-line py-2.5 text-left hover:text-signal ${i === embedders.length - 1 ? "border-b" : ""}`}
            >
              <span className="truncate">{cleanTitle(l.source_title)}</span>
              <span className="shrink-0 text-steel">Extracted highlights</span>
            </button>
          ))
        ) : (
          <span className="border-t border-line py-2.5 text-steel">
            No note embeds this PDF yet. Embed it with <code className="font-mono text-[12px] text-soft">![[{doc.context.node.path}]]</code> and its highlights appear there as Markdown.
          </span>
        )}
      </div>
    </aside>
  );
}

function Row({
  a,
  first,
  last,
  selected,
  onSelect,
  onNote,
  onRemove,
}: {
  a: Annotation;
  first: boolean;
  last: boolean;
  selected: boolean;
  onSelect: () => void;
  onNote: (note: string) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState(a.note ?? "");
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(a.note ?? ""), [a.note]);
  // A new note pin opens straight into its text field.
  useEffect(() => {
    if (!(selected && a.kind === "margin_note" && !a.note)) return;
    // After the pointer events on the page have settled.
    const t = window.setTimeout(() => area.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [selected, a.kind, a.note]);
  const swatch = a.kind === "margin_note" ? "var(--color-amber)" : a.color ?? "var(--color-amber)";

  return (
    <div data-annotation={a.id} className={`flex flex-col border-t border-line ${last ? "border-b" : ""} ${selected ? "bg-carbon" : ""}`}>
      {first && <span className="pt-2.5 font-mono text-[11px] text-dim">Page {a.page}</span>}
      <button onClick={onSelect} className="flex items-baseline gap-3 py-2.5 text-left">
        <span aria-hidden="true" className="inline-block size-2 shrink-0 translate-y-[-1px]" style={{ background: swatch }} />
        <span className="min-w-0 flex-1">
          {a.text ? (
            <span className={`block text-soft ${selected ? "" : "line-clamp-3"}`}>“{a.text}”</span>
          ) : a.kind === "ink" && a.ocr_text ? (
            <span className="block text-soft">{a.ocr_text}</span>
          ) : (
            <span className="block text-steel">
              {a.kind === "ink" && a.ocr_hash ? "Handwriting, not readable" : KIND_LABEL[a.kind]}
              {a.ocr_of?.length ? ` · ${a.ocr_of.length + 1} strokes` : ""}
            </span>
          )}
          {(a.author || (a.kind === "highlight" && !a.rects?.length)) && (
            <span className="mt-1 block text-[12px] text-steel">
              {a.author ? `by ${a.author}` : ""}
              {a.author && a.kind === "highlight" && !a.rects?.length ? " · " : ""}
              {a.kind === "highlight" && !a.rects?.length ? "placed when its page is shown" : ""}
            </span>
          )}
          {!selected && (a.note || (a.ocr_text && a.kind !== "ink")) && <span className="mt-1 block truncate text-steel">{a.note || a.ocr_text}</span>}
        </span>
      </button>
      {selected && (
        <div className="flex flex-col gap-2 pb-3 pl-5">
          <textarea
            ref={area}
            value={draft}
            rows={2}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => draft !== (a.note ?? "") && onNote(draft.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
            aria-label="Note"
            placeholder={a.kind === "ink" ? "What does it say? Agents read this as the note." : "Add a note"}
            className="selectable w-full resize-none border border-rule bg-void px-2.5 py-2 text-[13px] text-bone outline-none focus:border-signal"
          />
          {a.ocr_text && <span className="text-[12px] text-steel">Recognized on this Mac: {a.ocr_text}</span>}
          <div className="flex justify-end">
            <TextAction muted onClick={onRemove} className="text-[13px]">
              Remove
            </TextAction>
          </div>
        </div>
      )}
    </div>
  );
}
