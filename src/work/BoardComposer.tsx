// "+ Add card" composer at the end of a Board v4 column. ⏎ creates the card
// and keeps the composer open for the next one; Esc closes. The line uses
// the quick-capture grammar (dates, durations, @client, #tag, !priority)
// plus `@person` for a known assignee and `^date` for the due date. Pasting
// several lines offers one card per line.
import { useEffect, useRef, useState } from "react";
import { api, type Capture } from "../lib/api";
import { shortDate } from "../lib/format";
import { composerTokens, pasteLines } from "./boardModel";

export function BoardComposer({
  people,
  clients,
  scope,
  hint,
  onCreate,
  onClose,
}: {
  people: string[];
  clients: string[];
  scope: string | null;
  /** What the column and lane give every new card ("To do · Acme"). */
  hint: string;
  onCreate: (lines: string[]) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [many, setMany] = useState<string[] | null>(null);
  const [cap, setCap] = useState<{ c: Capture; assignee: string | null } | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    if (!text.trim()) {
      setCap(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      const tok = composerTokens(text, people, clients);
      api
        .parseCapture(tok.text, scope)
        .then((c) => live && setCap({ c, assignee: tok.assignee }))
        .catch(() => live && setCap(null));
    }, 90);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [text, people, clients, scope]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onCreate([t]);
    setText("");
    setCap(null);
  };

  const parts = cap
    ? [
        cap.c.client && `${cap.c.client}`,
        cap.assignee && `@${cap.assignee}`,
        cap.c.due_date && `due ${shortDate(cap.c.due_date)}`,
        cap.c.priority_score && `priority ${cap.c.priority_score}`,
        ...cap.c.tags.map((t) => `#${t}`),
      ].filter(Boolean)
    : [];

  return (
    <div data-nodrag className="flex flex-col gap-1.5 rounded-[2px] border border-signal bg-graphite px-3 py-2.5">
      {many ? (
        <div className="flex flex-col gap-2 text-[13px]">
          <span className="text-bone">
            Create {many.length} cards, one per line?
          </span>
          <span className="max-h-24 overflow-hidden text-steel">{many.slice(0, 4).join(" · ")}{many.length > 4 ? " …" : ""}</span>
          <span className="flex gap-4">
            <button
              autoFocus
              onClick={() => {
                onCreate(many);
                setMany(null);
                setText("");
                ref.current?.focus();
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setMany(null);
                  ref.current?.focus();
                }
              }}
              className="text-bone underline decoration-edge underline-offset-4 hover:decoration-bone"
            >
              Create {many.length} <span className="font-mono text-[11px] text-steel">⏎</span>
            </button>
            <button
              onClick={() => {
                setText(many.join(" "));
                setMany(null);
                ref.current?.focus();
              }}
              className="text-steel hover:text-bone"
            >
              Keep as one
            </button>
          </span>
        </div>
      ) : (
        <textarea
          ref={ref}
          value={text}
          rows={2}
          aria-label="New card"
          placeholder="Title, then @person #tag ^fri"
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const lines = pasteLines(e.clipboardData.getData("text/plain"));
            if (lines.length > 1) {
              e.preventDefault();
              setMany(lines);
            }
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          className="focus-line selectable w-full resize-none bg-transparent text-[15px] leading-5 text-bone outline-none placeholder:text-dim"
        />
      )}
      <span className="flex min-w-0 items-baseline gap-2 font-mono text-[11px] text-dim">
        <span className="min-w-0 truncate">{parts.length ? parts.join(" · ") : hint}</span>
        <span className="flex-1" />
        <span className="shrink-0">⏎ add · esc</span>
      </span>
    </div>
  );
}
