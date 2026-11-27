// Comments on a board: the threads panel (reply, resolve, show resolved,
// the name you comment as), the composer that opens where a comment is
// dropped, and the pins with their message count.
import { useEffect, useRef, useState } from "react";
import type { CommentThread } from "./mural";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const when = (at: string) => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}. ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function Message({ author, at, text }: { author: string; at: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="flex justify-between gap-3 text-[12px] text-steel">
        <span className="truncate text-soft">{author || "Someone"}</span>
        <span className="shrink-0 font-mono text-[11px]">{when(at)}</span>
      </span>
      <span className="selectable leading-snug whitespace-pre-wrap text-bone">{text}</span>
    </div>
  );
}

/** Multi-line field: ⏎ sends, ⇧⏎ breaks the line, Esc cancels. */
export function CommentField({ placeholder, onSend, onCancel, autoFocus }: { placeholder: string; onSend: (text: string) => void; onCancel?: () => void; autoFocus?: boolean }) {
  const [v, setV] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  // Focus after the click that opened the field has finished (it focuses the canvas).
  useEffect(() => {
    if (!autoFocus) return;
    ref.current?.focus();
    const t = window.setTimeout(() => ref.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [autoFocus]);
  return (
    <textarea
      ref={ref}
      value={v}
      rows={2}
      onChange={(e) => setV(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          if (v.trim()) {
            onSend(v);
            setV("");
          }
        }
        if (e.key === "Escape") onCancel?.();
      }}
      placeholder={placeholder}
      aria-label={placeholder}
      spellCheck={false}
      className="selectable focus-line w-full resize-none border border-rule bg-void px-3 py-2 text-[14px] leading-snug text-bone outline-none placeholder:text-dim focus:border-signal"
    />
  );
}

interface PanelProps {
  threads: CommentThread[];
  active: string | null;
  me: string;
  labelOf: (t: CommentThread) => string;
  onFocus: (t: CommentThread) => void;
  onReply: (id: string, text: string) => void;
  onResolve: (id: string, resolved: boolean) => void;
  onDelete: (id: string) => void;
  onRename: (name: string) => void;
  onClose: () => void;
}

export function CommentsPanel({ threads, active, me, labelOf, onFocus, onReply, onResolve, onDelete, onRename, onClose }: PanelProps) {
  const [showResolved, setShowResolved] = useState(false);
  const [naming, setNaming] = useState(false);
  const open = threads.filter((t) => !t.resolved);
  const resolved = threads.length - open.length;
  const list = showResolved ? threads : open;
  return (
    <div
      role="complementary"
      aria-label="Comments"
      className="absolute top-0 right-0 bottom-0 z-20 flex w-[340px] flex-col border-l border-rule bg-carbon"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-5">
        <span className="flex items-baseline gap-3">
          <span className="text-bone">Comments</span>
          <span className="font-mono text-[12px] text-steel">
            {open.length} open{resolved ? ` · ${resolved} resolved` : ""}
          </span>
        </span>
        <button onClick={onClose} aria-label="Close comments" className="text-steel hover:text-bone">
          Close
        </button>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-2.5 text-[12px] text-steel">
        {naming ? (
          <input
            autoFocus
            defaultValue={me}
            aria-label="Your name"
            onBlur={(e) => {
              setNaming(false);
              onRename(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setNaming(false);
            }}
            className="focus-line min-w-0 flex-1 border-b border-signal bg-transparent text-bone outline-none"
          />
        ) : (
          <button onClick={() => setNaming(true)} title="The name on your stickies, comments and reactions" className="truncate text-left hover:text-bone">
            As <span className="text-soft">{me}</span>
          </button>
        )}
        {resolved > 0 && (
          <button aria-pressed={showResolved} onClick={() => setShowResolved(!showResolved)} className={showResolved ? "text-bone" : "hover:text-bone"}>
            Show resolved
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!list.length && <p className="px-5 py-6 leading-relaxed text-steel">No open comments. Press C, then click an item or the board to start a thread.</p>}
        {list.map((t) => (
          <div key={t.id} className={`flex flex-col gap-3 border-b border-line px-5 py-4 ${active === t.id ? "bg-graphite" : ""} ${t.resolved ? "opacity-60" : ""}`}>
            <button onClick={() => onFocus(t)} className="truncate text-left text-[12px] text-steel hover:text-signal">
              {labelOf(t)}
            </button>
            <Message author={t.author} at={t.at} text={t.text} />
            {(t.replies ?? []).map((r) => (
              <div key={r.id} className="border-l border-rule pl-3">
                <Message author={r.author} at={r.at} text={r.text} />
              </div>
            ))}
            {active === t.id && !t.resolved && <CommentField placeholder="Reply" autoFocus onSend={(text) => onReply(t.id, text)} />}
            <div className="flex gap-4 text-[12px] text-steel">
              {active !== t.id && !t.resolved && (
                <button onClick={() => onFocus(t)} className="hover:text-bone">
                  Reply
                </button>
              )}
              <button onClick={() => onResolve(t.id, !t.resolved)} className="hover:text-verified">
                {t.resolved ? "Reopen" : "Resolve"}
              </button>
              <button onClick={() => onDelete(t.id)} className="hover:text-bone">
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Composer at the spot where a comment was dropped (screen coordinates). */
export function CommentComposer({ x, y, label, onSend, onCancel }: { x: number; y: number; label: string; onSend: (text: string) => void; onCancel: () => void }) {
  return (
    <div className="absolute z-30 flex w-72 flex-col gap-2 border border-rule bg-carbon p-3" style={{ left: x, top: y }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <span className="truncate text-[12px] text-steel">{label}</span>
      <CommentField placeholder="Comment" autoFocus onSend={onSend} onCancel={onCancel} />
      <span className="flex justify-between text-[11px] text-dim">
        <span>{kbd("⏎ to post · ⇧⏎ new line")}</span>
        <button onClick={onCancel} className="text-steel hover:text-bone">
          Cancel
        </button>
      </span>
    </div>
  );
}
