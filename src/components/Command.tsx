// One input for commands, capture and questions. The bottom line is always
// visible; typing or ⌘K opens the overlay, which turns the sentence into a
// plan (steps, conflicts, consequences). Nothing runs before "Run".
// Unknown input searches and navigates; a task is only planned with explicit
// intent ("+ …", "task …") or a sentence with a date or a known client.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type NodeSummary } from "../lib/api";
import { runAppAction, runPlan } from "../lib/execute";
import { cleanTitle } from "../lib/format";
import { plan, type Intent, type PlanNote } from "../lib/planner";
import { disambiguate, rank } from "../lib/fuzzy";
import { titleOf } from "./QuickSwitcher";
import { rankedTasks, useSlate } from "../lib/store";
import { Dot, PrimaryButton, TextAction } from "./ui";
// --- C2-work --- board actions with their shortcuts
import { runFirstWorkAction, WorkActionList } from "../work/WorkActionList";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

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
      <span className="font-mono text-[12px] text-steel">{kbd("⌘K")}</span>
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
  const { commandText, setCommandText, closeCommand, clients, priorities, scope, go, openDoc, openCanvas, blocks, conventions, recent, openSettings } = useSlate();
  const [running, setRunning] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const tasks = useMemo(() => rankedTasks(priorities), [priorities]);
  // --- conventions/ux --- every page of the vault, for titles and fuzzy navigation
  const [all, setAll] = useState<NodeSummary[]>([]);
  useEffect(() => {
    let live = true;
    api
      .listNodes({ limit: 10000 })
      .then((n) => live && setAll(n))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const pages = useMemo(() => all.map((n) => ({ id: n.id, title: titleOf(n), path: n.path, node: n })), [all]);
  const where = useMemo(() => disambiguate(pages), [pages]);

  // Time blocks of the day a planned task is due on (conflict check).
  const [dayBlocks, setDayBlocks] = useState<{ day: string; blocks: typeof blocks }>({ day: "", blocks: [] });
  const ctxBlocks = useMemo(() => [...blocks, ...dayBlocks.blocks], [blocks, dayBlocks]);
  const intent: Intent = useMemo(
    () => plan(commandText, { clients, tasks, scope, now: new Date(), pages, blocks: ctxBlocks, conventions: conventions?.conventions ?? null }),
    [commandText, clients, tasks, scope, pages, ctxBlocks, conventions],
  );
  const dueDay = intent.kind === "plan" && intent.steps[0]?.op === "create_task" ? (intent.steps[0].input.due_date ?? "").slice(0, 10) : "";
  useEffect(() => {
    if (!dueDay || dueDay === dayBlocks.day) return;
    let live = true;
    api
      .timeBlocks(dueDay)
      .then((b) => live && setDayBlocks({ day: dueDay, blocks: b.filter((x) => !blocks.some((y) => y.start === x.start && y.title === x.title)) }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [dueDay, dayBlocks.day, blocks]);
  const searchQuery = intent.kind === "search" || intent.kind === "open" ? intent.query : intent.kind === "plan" ? commandText : null;
  const found = useSearch(searchQuery);
  const listMode = intent.kind === "search" || intent.kind === "open";
  // Page names first (fuzzy over title and folder), then full-text hits.
  const results = useMemo(() => {
    if (intent.kind !== "open") return found;
    const byName = rank(intent.query, pages, recent, 8).map((m) => m.item.node);
    const seen = new Set(byName.map((n) => n.id));
    return [...byName, ...found.filter((n) => !seen.has(n.id))].slice(0, 10);
  }, [intent, pages, recent, found]);
  const recentPages = useMemo(() => {
    const byId = new Map(all.map((n) => [n.id, n]));
    return recent.map((id) => byId.get(id)).filter((n): n is NodeSummary => !!n).slice(0, 5);
  }, [all, recent]);
  const openHit = (n: NodeSummary) => {
    closeCommand();
    if (n.kind === "canvas") openCanvas(n.id);
    else void openDoc(n.id);
  };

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
    // --- C2-work --- `> action` runs a board action
    if (runFirstWorkAction(commandText)) return closeCommand();
    switch (intent.kind) {
      case "navigate":
        if (intent.screen === "settings") openSettings(intent.tab);
        else go(intent.screen);
        closeCommand();
        return;
      case "app":
        closeCommand();
        await runAppAction(intent.action);
        return;
      case "search":
      case "open": {
        const hit = results[cursor];
        if (hit) openHit(hit);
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
    `Angebot für ${clients[0]?.name ?? "Acme"} bis Freitag, 2 Stunden`,
    tops[0] ? `erledigt ${tops[0]}` : "go to work",
    "settings",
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
            className="focus-line flex-1 bg-transparent text-[20px] font-light tracking-[-0.01em] text-bone outline-none placeholder:text-steel focus-visible:outline-none"
          />
        </label>

        {/* --- C2-work --- */}
        {(intent.kind === "empty" || commandText.trim().startsWith(">") || intent.kind === "open" || intent.kind === "search") && (
          <WorkActionList query={commandText} onRun={closeCommand} />
        )}
        {intent.kind === "empty" && recentPages.length > 0 && (
          <div className="flex flex-col px-7 pt-5">
            <span className="pb-2 text-steel">Recent</span>
            {recentPages.map((r) => (
              <button key={r.id} onClick={() => openHit(r)} className="flex items-baseline gap-3 border-t border-line py-2.5 text-left text-soft hover:text-bone">
                <span className="truncate">{titleOf(r)}</span>
                <span className="truncate text-[13px] text-steel">{where.get(r.id)}</span>
              </button>
            ))}
          </div>
        )}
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
            <span className="pb-2 text-steel">{results.length ? (intent.kind === "open" ? "Go to" : "Results") : "No matches yet"}</span>
            <ul role="listbox" aria-label="Results">
              {results.map((r, i) => (
                <li key={r.id}>
                  <button
                    role="option"
                    aria-selected={i === cursor}
                    onMouseEnter={() => setCursor(i)}
                    onClick={() => openHit(r)}
                    className={`grid w-full grid-cols-[minmax(0,1fr)_auto] gap-6 border-t border-line py-3 text-left ${
                      i === cursor ? "text-bone" : "text-soft"
                    }`}
                  >
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex min-w-0 items-baseline gap-3 text-[15px]">
                        <span className="truncate">
                          {i === cursor && <span className="mr-2 text-signal">›</span>}
                          {titleOf(r)}
                        </span>
                        <span className="truncate text-[13px] text-steel">{where.get(r.id)}</span>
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
            {intent.kind === "open" && (
              <div className="flex items-baseline gap-4 border-t border-line pt-3 text-steel">
                <span>Not a page?</span>
                <TextAction onClick={() => setCommandText(`+ ${commandText.trim()}`)}>Create a task instead</TextAction>
                <span className="flex-1" />
                <span className="text-[13px]">Start with + or a date to capture</span>
              </div>
            )}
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
                  <TextAction key={r.id} onClick={() => openHit(r)} title={r.path}>
                    {titleOf(r)}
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
              <span className="text-steel">{kbd("Undo with ⌘Z until you quit")}</span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
