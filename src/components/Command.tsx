// One input for commands, capture and questions. The bottom line is always
// visible; typing or ⌘K opens the overlay, which turns the sentence into a
// plan (steps, conflicts, consequences). Nothing runs before "Run".
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type NodeSummary } from "../lib/api";
import { runAppAction, runPlan } from "../lib/execute";
import { cleanTitle } from "../lib/format";
import { plan, type Intent, type PlanNote } from "../lib/planner";
import { rankedTasks, useSlate } from "../lib/store";
import { Dot, PrimaryButton, TextAction } from "./ui";

export function CommandLine() {
  const { openCommand, commandOpen } = useSlate();
  return (
    <label className="flex h-[72px] shrink-0 items-center gap-4 border-t border-rule px-12">
      <span className="text-[18px] text-signal" aria-hidden="true">
        ›
      </span>
      <input
        aria-label="Command"
        placeholder="Type a task, a question or a command"
        value=""
        tabIndex={commandOpen ? -1 : 0}
        onChange={(e) => openCommand(e.target.value)}
        onFocus={() => !commandOpen && openCommand()}
        className="flex-1 bg-transparent text-[16px] text-bone outline-none placeholder:text-steel focus-visible:outline-none"
      />
      <span className="font-mono text-[12px] text-steel">⌘K</span>
    </label>
  );
}

function useSearch(query: string | null) {
  const [results, setResults] = useState<NodeSummary[]>([]);
  const scope = useSlate((s) => s.scope);
  useEffect(() => {
    if (!query || query.trim().length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api
        .search(query, { client: scope, limit: 8 }, "hybrid")
        .then((r) => live && setResults(r))
        .catch(() => live && setResults([]));
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [query, scope]);
  return results;
}

const NOTE_TONE: Record<PlanNote["tone"], "verified" | "amber" | "steel"> = { ok: "verified", warn: "amber", info: "steel" };

export function CommandOverlay() {
  const { commandText, setCommandText, closeCommand, clients, priorities, scope, go, openDoc } = useSlate();
  const [running, setRunning] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const tasks = useMemo(() => rankedTasks(priorities), [priorities]);

  const intent: Intent = useMemo(
    () => plan(commandText, { clients, tasks, scope, now: new Date() }),
    [commandText, clients, tasks, scope],
  );
  const searchQuery = intent.kind === "search" || intent.kind === "open" ? intent.query : intent.kind === "plan" ? commandText : null;
  const results = useSearch(searchQuery);
  const listMode = intent.kind === "search" || intent.kind === "open";

  useEffect(() => setCursor(0), [commandText]);
  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, []);

  async function submit() {
    if (running) return;
    switch (intent.kind) {
      case "navigate":
        go(intent.screen);
        closeCommand();
        return;
      case "app":
        closeCommand();
        await runAppAction(intent.action);
        return;
      case "search":
      case "open": {
        const hit = results[cursor];
        if (hit) {
          closeCommand();
          await openDoc(hit.id);
        }
        return;
      }
      case "plan": {
        setRunning(true);
        const ok = await runPlan(intent.steps);
        setRunning(false);
        if (ok) closeCommand();
        return;
      }
    }
  }

  const tops = tasks.slice(0, 2).map((t) => cleanTitle(t.task.title).toLowerCase());
  const hints = [
    `Draft offer for ${clients[0]?.name ?? "a client"} fri 2h`,
    tops[0] ? `start ${tops[0]}` : "go to work",
    "find webhook",
    "import obsidian",
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-void/88"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeCommand();
      }}
    >
      <section
        role="dialog"
        aria-label="Command"
        className="mx-auto mt-24 flex w-[880px] max-w-[calc(100%-96px)] flex-col rounded-sm border border-edge bg-carbon"
      >
        <label className="flex items-center gap-4 border-b border-rule px-7 py-6">
          <span className="text-[22px] text-signal" aria-hidden="true">
            ›
          </span>
          <input
            ref={inputRef}
            aria-label="Command"
            value={commandText}
            placeholder="Type a task, a question or a command"
            onChange={(e) => setCommandText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeCommand();
              } else if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              } else if (listMode && e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, Math.max(0, results.length - 1)));
              } else if (listMode && e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              }
            }}
            className="flex-1 bg-transparent text-[20px] font-light tracking-[-0.01em] text-bone outline-none placeholder:text-steel focus-visible:outline-none"
          />
        </label>

        {intent.kind === "empty" && (
          <div className="flex flex-col gap-3.5 px-7 py-6">
            <span className="text-steel">Try</span>
            <div className="flex flex-wrap gap-x-10 gap-y-2 text-[15px] text-soft">
              {hints.map((h) => (
                <button key={h} onClick={() => setCommandText(h)} className="hover:text-bone">
                  {h}
                </button>
              ))}
            </div>
          </div>
        )}

        {(intent.kind === "navigate" || intent.kind === "app") && (
          <div className="flex items-center justify-between px-7 py-5">
            <span className="text-[16px]">{intent.label}</span>
            <span className="font-mono text-[12px] text-steel">⏎</span>
          </div>
        )}

        {listMode && (
          <div className="flex flex-col px-7 pt-5 pb-4">
            <span className="pb-2 text-steel">{results.length ? "Results" : "No matches yet"}</span>
            <ul role="listbox" aria-label="Results">
              {results.map((r, i) => (
                <li key={r.id}>
                  <button
                    role="option"
                    aria-selected={i === cursor}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => {
                      closeCommand();
                      void openDoc(r.id);
                    }}
                    className={`grid w-full grid-cols-[minmax(0,1fr)_auto] gap-6 border-t border-line py-3 text-left ${
                      i === cursor ? "text-bone" : "text-soft"
                    }`}
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="truncate text-[15px]">
                        {i === cursor && <span className="mr-2 text-signal">›</span>}
                        {r.title}
                      </span>
                      {r.snippet && (
                        <span className="truncate text-[13px] text-steel">{r.snippet.replace(/[[\]]/g, "")}</span>
                      )}
                    </span>
                    <span className="text-steel">{r.client ?? r.node_type}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {intent.kind === "plan" && (
          <>
            <div className="flex justify-between px-7 pt-5 pb-2 text-steel">
              <span>
                Plan · {intent.steps.length} {intent.steps.length === 1 ? "step" : "steps"}
              </span>
              <span>Nothing changes until you run it</span>
            </div>
            <ol className="px-7">
              {intent.steps.map((s, i) => (
                <li key={i} className="grid grid-cols-[44px_minmax(0,1fr)_auto] gap-2 border-t border-line py-4.5">
                  <span className="pt-0.5 font-mono text-[12px] text-steel">{String(i + 1).padStart(2, "0")}</span>
                  <span className="flex flex-col gap-1.5">
                    <span className="text-[16px]">{s.label}</span>
                    <span className="text-steel">{s.detail}</span>
                  </span>
                  <span className="text-steel">{s.target}</span>
                </li>
              ))}
            </ol>
            <div className="mx-7 flex flex-col gap-2 border-t border-line py-4">
              {intent.notes.map((n, i) => (
                <span key={i} className={`flex gap-3 leading-relaxed ${n.tone === "info" ? "text-steel" : "text-soft"}`}>
                  <span className="mt-[7px]">
                    <Dot tone={NOTE_TONE[n.tone]} />
                  </span>
                  {n.text}
                </span>
              ))}
            </div>
            {results.length > 0 && (
              <div className="mx-7 flex flex-wrap items-baseline gap-x-6 gap-y-1 border-t border-line py-3 text-steel">
                <span>Or open</span>
                {results.slice(0, 3).map((r) => (
                  <TextAction
                    key={r.id}
                    onClick={() => {
                      closeCommand();
                      void openDoc(r.id);
                    }}
                  >
                    {r.title}
                  </TextAction>
                ))}
              </div>
            )}
            <div className="flex items-center gap-6 border-t border-rule px-7 pt-5 pb-6">
              <PrimaryButton onClick={() => void submit()} disabled={running} className="h-[46px] px-6">
                {running ? "Running" : `Run ${intent.steps.length} ${intent.steps.length === 1 ? "step" : "steps"}`}
                <span className="ml-2 font-mono text-[12px]">⏎</span>
              </PrimaryButton>
              <TextAction muted onClick={closeCommand}>
                Cancel
              </TextAction>
              <span className="flex-1" />
              <span className="text-steel">Undo with ⌘Z until you quit</span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
