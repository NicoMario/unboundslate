import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Column } from "./columns";
import type { DraftCard } from "./boardCapture";

export function BoardPasteReview({ initial, columns, people, ownerColumn, inbox, onSave, onClose }: {
  initial: DraftCard[]; columns: Column[]; people: string[]; ownerColumn: boolean; inbox?: string;
  onSave: (rows: DraftCard[]) => Promise<void>; onClose: () => void;
}) {
  const [rows, setRows] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = dialog.current!; el.showModal(); return () => el.close(); }, []);
  const edit = (i: number, patch: Partial<DraftCard>) => setRows((r) => r.map((row, k) => k === i ? { ...row, ...patch } : row));
  const chosen = rows.filter((r) => r.include);
  const field = "min-w-0 w-full border-b border-rule bg-transparent px-1 py-1 text-bone focus:border-signal";
  return createPortal(<dialog ref={dialog} aria-labelledby="paste-heading" onCancel={(e) => { e.preventDefault(); if (!saving) onClose(); }}
    onKeyDown={(e) => e.stopPropagation()} className="fixed inset-0 m-auto w-[min(760px,92vw)] max-h-[82vh] overflow-hidden rounded-[2px] border border-edge bg-carbon p-0 text-bone shadow-[var(--sticky-shadow)] backdrop:bg-black/35">
    <form className="flex max-h-[82vh] flex-col" onSubmit={async (e) => {
      e.preventDefault(); if (saving) return;
      setSaving(true); setError("");
      try { await onSave(chosen); onClose(); } catch (err) { setSaving(false); setError(String(err)); }
    }}>
      <header className="border-b border-rule px-5 py-4">
        <h2 id="paste-heading" className="text-xl font-medium">Review pasted cards</h2>
        <p className="mt-1 text-sm text-steel">{inbox || "One task note per selected line"} · one undo</p>
      </header>
      <fieldset disabled={saving} className="min-h-0 overflow-auto px-5">
        <datalist id="paste-assignees">{people.map((p) => <option key={p}>{p}</option>)}</datalist>
        <div className="sticky top-0 z-10 grid grid-cols-[24px_minmax(0,1fr)_22%_20%] gap-2 border-b border-rule bg-carbon py-2 text-xs text-steel">
          <span/><span>Title</span><span>{inbox ? "Note" : "Column"}</span><span>Assignee</span>
        </div>
        {rows.map((r, i) => <div key={i} className={`grid grid-cols-[24px_minmax(0,1fr)_22%_20%] items-center gap-2 border-b border-line py-2 ${r.include ? "" : "opacity-60"}`}>
          <input type="checkbox" aria-label={`Include line ${i + 1}`} checked={r.include} onChange={(e) => edit(i, { include: e.target.checked })}/>
          <input className={field} disabled={!r.include} aria-label={`Title for line ${i + 1}`} required value={r.title} onChange={(e) => edit(i, { title: e.target.value })}/>
          {inbox ? <span className="truncate text-steel">{inbox}</span> : <select disabled={!r.include} className={field} aria-label={`Column for line ${i + 1}`} value={r.column} onChange={(e) => edit(i, { column: e.target.value, ...(ownerColumn ? { assignee: e.target.value } : {}) })}>{columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select>}
          <input disabled={!r.include} readOnly={ownerColumn && !inbox} className={field} aria-label={`Assignee for line ${i + 1}`} list="paste-assignees" placeholder="Unassigned" value={ownerColumn && !inbox ? r.column : r.assignee} onChange={(e) => edit(i, { assignee: e.target.value })}/>
        </div>)}
      </fieldset>
      {error && <p role="alert" className="px-5 pt-2 text-amber">{error}</p>}
      <footer className="flex items-center justify-end gap-5 border-t border-rule px-5 py-3">
        <button type="button" disabled={saving} onClick={onClose} className="text-steel">Cancel</button>
        <button type="submit" disabled={saving || !chosen.length || chosen.some((r) => !r.title.trim())} className="rounded-[2px] bg-bone px-3 py-1.5 text-carbon disabled:opacity-50">{saving ? "Saving…" : `Create ${chosen.length} cards`}</button>
      </footer>
    </form>
  </dialog>, document.body);
}
