// --- history --- The comments column of a note: threads in page order,
// replies, resolve / reopen, the passage they are on, and threads whose
// text is gone ("orphaned", kept). Every change has Undo.
import { useEffect, useMemo, useRef, useState } from "react";
import { useSlate } from "../lib/store";
import { errorMessage } from "../lib/api";
import { TextAction } from "../components/ui";
import { authorLabel, commentsApi, type Located, type Thread } from "../history/api";
import { useComments } from "./store";
import { commentOnSelection, revealThread } from "./editorComments";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

function when(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return same ? hm : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${hm}`;
}

function Composer({ placeholder, onSubmit, onCancel, autoFocus, label }: { placeholder: string; onSubmit: (t: string) => Promise<void>; onCancel?: () => void; autoFocus?: boolean; label: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(text.trim());
      setText("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <textarea
        autoFocus={autoFocus}
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          }
          if (e.key === "Escape") {
            e.stopPropagation();
            onCancel?.();
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        className="selectable w-full resize-none border-b border-edge bg-transparent py-1 text-[14px] text-bone outline-none placeholder:text-dim focus:border-signal"
      />
      <span className="flex items-baseline gap-4 text-[13px]">
        <TextAction onClick={() => void submit()} disabled={!text.trim() || busy}>
          {label} <span className="font-mono text-[11px] text-dim">{kbd("⌘⏎")}</span>
        </TextAction>
        {onCancel && (
          <TextAction muted onClick={onCancel}>
            Cancel
          </TextAction>
        )}
      </span>
    </div>
  );
}

function ThreadView({ noteId, l, active }: { noteId: string; l: Located; active: boolean }) {
  const { pushUndo, setError } = useSlate();
  const { load, setActive } = useComments();
  const [replying, setReplying] = useState(false);
  const t: Thread = l.thread;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const run = async (f: () => Promise<unknown>) => {
    try {
      await f();
      await load(noteId);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const resolve = (resolved: boolean) =>
    run(async () => {
      await commentsApi.resolve(noteId, t.id, resolved);
      pushUndo({ label: resolved ? "Resolve comment" : "Reopen comment", undo: () => run(() => commentsApi.resolve(noteId, t.id, !resolved)) }, resolved ? "Resolved the thread" : "Reopened the thread");
    });
  const remove = (comment: string | null) =>
    run(async () => {
      const before = await commentsApi.remove(noteId, t.id, comment);
      pushUndo({ label: "Delete comment", undo: () => run(() => commentsApi.restore(before)) }, comment ? "Deleted the reply" : "Deleted the thread");
    });
  const quote = l.found ?? t.anchor.quote;
  return (
    <div
      ref={ref}
      data-testid="comment-thread"
      onClick={() => {
        setActive(t.id);
        if (l.state !== "orphaned") revealThread(t.id);
      }}
      className={`flex flex-col gap-3 border-t border-line py-4 pl-3 ${active ? "border-l border-l-signal" : "border-l border-l-transparent"} ${t.status === "resolved" ? "opacity-70" : ""}`}
    >
      <span className={`line-clamp-2 font-serif text-[14px] italic leading-snug ${l.state === "orphaned" ? "text-dim line-through" : "text-steel"}`} title={quote}>
        “{quote}”
      </span>
      {l.state === "fuzzy" && <span className="text-[12px] text-dim">The passage was edited; the comment followed it.</span>}
      {l.state === "orphaned" && <span className="text-[12px] text-amber">The commented text is no longer in the page. The thread is kept.</span>}
      {t.comments.map((c, i) => (
        <div key={c.id} className="group flex flex-col gap-0.5">
          <span className="flex items-baseline justify-between gap-3 text-[12px]">
            <span className={c.author.kind === "you" ? "text-soft" : "text-signal"}>{authorLabel(c.author)}</span>
            <span className="flex items-baseline gap-3">
              <TextAction muted className="text-[12px] opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={(e) => (e.stopPropagation(), void remove(i === 0 ? null : c.id))} aria-label={i === 0 ? "Delete thread" : "Delete reply"}>
                Delete
              </TextAction>
              <span className="font-mono text-dim">{when(c.at)}</span>
            </span>
          </span>
          <p className="selectable m-0 text-[14px] leading-relaxed whitespace-pre-wrap text-bone">{c.text}</p>
        </div>
      ))}
      {replying ? (
        <div onClick={(e) => e.stopPropagation()}>
          <Composer autoFocus label="Reply" placeholder="Reply" onCancel={() => setReplying(false)} onSubmit={(text) => run(() => commentsApi.reply(noteId, t.id, text)).then(() => setReplying(false))} />
        </div>
      ) : (
        <span className="flex items-baseline gap-5 text-[13px]" onClick={(e) => e.stopPropagation()}>
          {t.status === "open" && (
            <TextAction muted onClick={() => setReplying(true)}>
              Reply
            </TextAction>
          )}
          <TextAction muted onClick={() => void resolve(t.status === "open")}>
            {t.status === "open" ? "Resolve" : "Reopen"}
          </TextAction>
          {t.status === "resolved" && t.resolved_by && <span className="text-[12px] text-dim">resolved by {authorLabel(t.resolved_by)}</span>}
        </span>
      )}
    </div>
  );
}

export function CommentsPanel({ noteId }: { noteId: string }) {
  const { located, active, draft, cancelDraft, load, showResolved, setShowResolved } = useComments();
  const { pushUndo, setError, notify } = useSlate();
  useEffect(() => {
    void load(noteId);
  }, [noteId, load]);
  const { anchored, orphaned, resolved } = useMemo(() => {
    const open = located.filter((l) => l.thread.status === "open");
    return {
      anchored: open.filter((l) => l.state !== "orphaned").sort((a, b) => (a.start ?? 0) - (b.start ?? 0)),
      orphaned: open.filter((l) => l.state === "orphaned"),
      resolved: located.filter((l) => l.thread.status === "resolved"),
    };
  }, [located]);
  const add = async (text: string) => {
    if (!draft) return;
    try {
      const t = await commentsApi.add(noteId, draft, text);
      cancelDraft();
      await load(noteId);
      useComments.getState().setActive(t.id);
      pushUndo(
        {
          label: "Add comment",
          undo: async () => {
            await commentsApi.remove(noteId, t.id, null);
            await load(noteId);
          },
        },
        "Comment added",
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="flex min-h-0 flex-col" data-testid="comments-panel">
      <span className="flex items-baseline justify-between pb-3 text-steel">
        <span>Comments</span>
        <span className="font-mono text-[12px]">{anchored.length + orphaned.length}</span>
      </span>
      {draft ? (
        <div className="flex flex-col gap-3 border-t border-line py-4 pl-3 border-l border-l-signal" data-testid="comment-draft">
          <span className="line-clamp-3 font-serif text-[14px] italic leading-snug text-steel">“{draft.quote}”</span>
          <Composer autoFocus label="Comment" placeholder="Add a comment" onCancel={cancelDraft} onSubmit={add} />
        </div>
      ) : (
        <TextAction
          muted
          className="self-start border-t border-line py-3 text-left text-[13px] w-full"
          onClick={() => {
            if (!commentOnSelection()) notify(kbd("Select text in the page first, then ⌘⌥M or Comment."));
          }}
        >
          Comment on the selection <span className="font-mono text-[11px] text-dim">{kbd("⌘⌥M")}</span>
        </TextAction>
      )}
      <div className="flex flex-col">
        {anchored.map((l) => (
          <ThreadView key={l.thread.id} noteId={noteId} l={l} active={active === l.thread.id} />
        ))}
        {orphaned.length > 0 && (
          <>
            <span className="border-t border-line pt-4 pb-1 text-[12px] text-dim">Text no longer in the page · {orphaned.length}</span>
            {orphaned.map((l) => (
              <ThreadView key={l.thread.id} noteId={noteId} l={l} active={active === l.thread.id} />
            ))}
          </>
        )}
        {!anchored.length && !orphaned.length && !draft && <p className="border-t border-line py-3 text-[13px] text-steel">No open comments. Comments are stored next to the note, never in its Markdown.</p>}
        {resolved.length > 0 && (
          <TextAction muted className="mt-2 self-start border-t border-line py-3 text-left text-[13px] w-full" onClick={() => setShowResolved(!showResolved)} aria-expanded={showResolved}>
            {showResolved ? "▾" : "▸"} Resolved · {resolved.length}
          </TextAction>
        )}
        {showResolved && resolved.map((l) => <ThreadView key={l.thread.id} noteId={noteId} l={l} active={active === l.thread.id} />)}
      </div>
    </div>
  );
}
