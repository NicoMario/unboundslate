import { useEffect, useRef, useState } from "react";
import type { Column } from "./columns";
import { meetingLines, parseDraft, type DraftCard } from "./boardCapture";
import { BoardPasteReview } from "./BoardPasteReview";

export function BoardComposer({ people, clients, scope, hint, column, columns, owner, ownerColumn, inbox, onCreate, onClose }: {
  people: string[]; clients: string[]; scope: string | null; hint: string; column: string;
  columns: Column[]; owner: string; ownerColumn: boolean; inbox?: string;
  onCreate: (rows: DraftCard[]) => Promise<void>; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<DraftCard[] | null>(null);
  const [hintText, setHintText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    let live = true;
    setHintText("");
    if (!text.trim()) return;
    const timer = setTimeout(async () => {
      const d = await parseDraft(text, column, people, clients, scope, owner).catch(() => null);
      if (live && d?.capture) setHintText([d.assignee && `@${d.assignee}`, d.capture.client, d.capture.due_date, ...d.capture.tags.map((t) => `#${t}`)].filter(Boolean).join(" · "));
    }, 90);
    return () => { live = false; clearTimeout(timer); };
  }, [text, column, people, clients, scope, owner]);
  return <div data-nodrag className="flex flex-col gap-1 rounded-[2px] border border-signal bg-graphite px-3 py-2">
    <textarea ref={ref} value={text} rows={2} aria-label="New card" placeholder="Title, then @person #tag ^fri"
      onChange={(e) => setText(e.target.value)} readOnly={loading}
      onPaste={async (e) => {
        const raw = e.clipboardData.getData("text/plain");
        const lines = meetingLines(raw);
        if (lines.length < 2) return;
        e.preventDefault(); setLoading(true); setError("");
        try {
          setRows(await Promise.all(lines.map(async (l) => ({
            ...await parseDraft(l.title, column, people, clients, scope, owner), include: l.include,
          }))));
        } catch (err) { setText(raw); setError(String(err)); } finally { setLoading(false); }
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); onClose(); }
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        const title = text.trim();
        if (!title || loading) return;
        setText(""); setError("");
        void onCreate([{ title, column, assignee: owner, include: true }]).catch(() => setText((draft) => draft || title));
      }} className="selectable w-full resize-none bg-transparent leading-5 text-bone outline-none placeholder:text-dim"/>
    <span className="flex justify-between gap-2 font-mono text-[11px] text-steel"><span className="truncate">{loading ? "Reading lines…" : hintText || hint}</span><span className="shrink-0">↵ add · esc</span></span>
    {error && <span role="alert" className="text-amber">{error}</span>}
    {rows && <BoardPasteReview initial={rows} ownerColumn={ownerColumn} columns={columns} people={people} inbox={inbox}
      onSave={async (chosen) => { await onCreate(chosen); setText(""); }}
      onClose={() => { setRows(null); requestAnimationFrame(() => ref.current?.focus({ preventScroll: true })); }}/>}
  </div>;
}
