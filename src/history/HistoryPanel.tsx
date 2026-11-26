// --- history --- Version history of the open note or board: the timeline
// (right column) and the diff of the selected version (main column), with
// Restore as a new, undoable save and Copy.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSlate } from "../lib/store";
import { api, errorMessage } from "../lib/api";
import { PrimaryButton, TextAction } from "../components/ui";
import { authorLabel, historyApi, REASON_LABEL, type VersionInfo } from "./api";
import { dayLabel, sizeLabel, timeLabel, useHistory } from "./store";
import { diffText, type NoteDiff } from "./diff";
import { diffBoards, isBoard, type BoardDiff } from "./boardDiff";
import { DiffView } from "./DiffView";

function sourceTag(v: VersionInfo) {
  return v.source === "git" ? "commit" : REASON_LABEL[v.reason] ?? v.reason;
}

/** The list of versions, grouped by day, newest first. */
export function HistoryTimeline({ path, compact = false }: { path: string; compact?: boolean }) {
  const { versions, selected, select, loading, error, load } = useHistory();
  useEffect(() => {
    void load(path);
  }, [path, load]);
  const groups = useMemo(() => {
    const out: { day: string; items: VersionInfo[] }[] = [];
    for (const v of versions) {
      const day = dayLabel(v.at_ms);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(v);
      else out.push({ day, items: [v] });
    }
    return out;
  }, [versions]);
  const commits = versions.filter((v) => v.source === "git").length;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = versions.findIndex((v) => v.id === selected);
    const next = versions[Math.max(0, Math.min(versions.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      select(next.id);
      document.getElementById(`ver-${next.id}`)?.focus();
    }
  };
  return (
    <div className="flex min-h-0 flex-col" data-testid="history-timeline">
      <span className="flex items-baseline justify-between pb-3 text-steel">
        <span>Versions</span>
        <span className="font-mono text-[12px]">
          {versions.length - commits}
          {commits ? ` · ${commits} ${commits === 1 ? "commit" : "commits"}` : ""}
        </span>
      </span>
      {error && <span className="text-amber text-[13px]">{error}</span>}
      {!loading && versions.length === 0 && (
        <p className="border-t border-line py-3 text-[13px] text-steel">No versions yet. A snapshot is taken when this page is edited, and before every agent write.</p>
      )}
      <div role="listbox" aria-label="Versions" className="flex flex-col" onKeyDown={onKey}>
        {groups.map((g) => (
          <div key={g.day} className="flex flex-col">
            <span className="border-t border-line pt-3 pb-1 font-mono text-[11px] text-dim">{g.day}</span>
            {g.items.map((v) => {
              const on = v.id === selected;
              return (
                <button
                  key={v.id}
                  id={`ver-${v.id}`}
                  role="option"
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  onClick={() => select(v.id)}
                  className={`grid grid-cols-[44px_minmax(0,1fr)] items-baseline gap-x-2 py-1.5 text-left transition-colors duration-150 ${on ? "bg-carbon text-bone" : "text-soft hover:text-bone"}`}
                >
                  <span className={`pl-1 font-mono text-[12px] ${on ? "text-bone" : "text-steel"}`}>{timeLabel(v.at_ms)}</span>
                  <span className="flex min-w-0 items-baseline justify-between gap-2">
                    <span className="truncate">{authorLabel(v.author)}</span>
                    {v.current ? <span className="shrink-0 font-mono text-[11px] text-verified">now</span> : !compact && <span className="shrink-0 truncate text-[12px] text-dim">{sourceTag(v)}</span>}
                  </span>
                  {(v.message || compact) && <span />}
                  {v.message && <span className="truncate pr-1 text-[12px] text-dim">{v.message}</span>}
                  {compact && !v.message && <span className="truncate text-[12px] text-dim">{sourceTag(v)}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <p className="mt-4 border-t border-line pt-3 text-[12px] leading-relaxed text-dim">
        Kept on this Mac, outside the note: every snapshot for 7 days, then one per day for 90 days.
      </p>
    </div>
  );
}

interface Loaded {
  id: string;
  older: string;
  newer: string;
  ms: number;
  text: NoteDiff | null;
  board: BoardDiff | null;
}

/** Hook: the diff of the selected version against the file now (or the version before it). */
function useSelectedDiff(currentText: string | null) {
  const { versions, selected, compare, text, path } = useHistory();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const v = versions.find((x) => x.id === selected);
    if (!v || !path) {
      setLoaded(null);
      return;
    }
    const idx = versions.indexOf(v);
    const prev = versions.slice(idx + 1).find((x) => x.source === v.source) ?? versions[idx + 1];
    void (async () => {
      try {
        const sel = await text(v.id);
        const [older, newer] = compare === "previous" ? [prev ? await text(prev.id) : "", sel] : [sel, currentText ?? (await api.getNode(path).then((n) => n.raw ?? "").catch(() => ""))];
        if (!live) return;
        const t0 = performance.now();
        const board = isBoard(path) ? diffBoards(older, newer) : null;
        const d = board ? null : diffText(older, newer);
        setLoaded({ id: v.id, older, newer, ms: performance.now() - t0, text: d, board });
        setErr(null);
      } catch (e) {
        if (live) setErr(errorMessage(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [versions, selected, compare, text, path, currentText]);
  return { loaded, err };
}

/** Main column: the diff of the selected version, Restore and Copy. */
export function HistoryMain({ noteId, path, title, current, onClose, onRestored }: { noteId: string; path: string; title: string; current: string | null; onClose: () => void; onRestored?: () => void }) {
  const { versions, selected, compare, setCompare, mode, setMode, load } = useHistory();
  const { pushUndo, setError, openDoc, notify } = useSlate();
  const { loaded, err } = useSelectedDiff(current);
  const v = versions.find((x) => x.id === selected);
  const [busy, setBusy] = useState(false);
  const rendered = useRef(0);
  const t0 = useRef(0);
  if (loaded && rendered.current !== loaded.ms) t0.current = performance.now();
  // Measure compute + render of the diff (shown under the diff, read by the perf check).
  useLayoutEffect(() => {
    if (!loaded) return;
    rendered.current = loaded.ms;
    const total = loaded.ms + (performance.now() - t0.current);
    (globalThis as { __US_DIFF_MS__?: number }).__US_DIFF_MS__ = total;
  }, [loaded]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target as HTMLElement | null)?.closest?.("input,textarea,[contenteditable=true]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function restore() {
    if (!v) return;
    setBusy(true);
    try {
      const r = await historyApi.restore(path, v.id);
      pushUndo(
        {
          label: `Restore ${title}`,
          undo: async () => {
            await historyApi.undoRestore(path, r.previous, r.raw);
            await load(path);
            if (onRestored) onRestored();
            else await openDoc(noteId);
          },
        },
        `Restored the version of ${dayLabel(v.at_ms).toLowerCase()} ${timeLabel(v.at_ms)}`,
      );
      await load(path);
      if (onRestored) onRestored();
      else await openDoc(noteId);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!loaded) return;
    const text = compare === "previous" ? loaded.newer : loaded.older;
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied this version");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const stats = loaded?.text ? `+${loaded.text.added} −${loaded.text.removed} lines` : loaded?.board ? `+${loaded.board.counts.added} −${loaded.board.counts.removed} ~${loaded.board.counts.changed} items` : "";
  return (
    <main className="flex min-w-0 flex-col overflow-y-auto" aria-label="Version history">
      <div className="flex flex-col gap-5 px-8 pt-10 pb-6 min-[1280px]:px-14">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-steel">
              History · <TextAction muted onClick={onClose}>back to the page</TextAction> <span className="font-mono text-[12px] text-dim">esc</span>
            </span>
            <h1 className="m-0 text-[28px] leading-tight font-light tracking-[-0.03em] min-[1280px]:text-[32px]">
              {v ? (
                <>
                  {dayLabel(v.at_ms)} <span className="telemetry">{timeLabel(v.at_ms)}</span>
                </>
              ) : (
                "No version selected"
              )}
            </h1>
            {v && (
              <span className="text-[13px] text-dim">
                <span className={v.author.kind === "agent" || v.author.kind === "extension" ? "text-signal" : "text-soft"}>{authorLabel(v.author)}</span>
                {" · "}
                {sourceTag(v)}
                {v.size ? ` · ${sizeLabel(v.size)}` : ""}
                {v.message ? ` · ${v.message}` : ""}
                {stats ? ` · ${stats}` : ""}
              </span>
            )}
          </div>
          {v && !v.current && (
            <PrimaryButton onClick={() => void restore()} disabled={busy || !loaded} className="mt-2 h-10 shrink-0 px-5 text-[14px]">
              {busy ? "Restoring" : "Restore this version"}
            </PrimaryButton>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 text-[13px]">
          <span className="flex gap-4" role="radiogroup" aria-label="Compare with">
            {(["current", "previous"] as const).map((c) => (
              <button key={c} role="radio" aria-checked={compare === c} onClick={() => setCompare(c)} className={compare === c ? "text-bone" : "text-steel hover:text-bone"}>
                {c === "current" ? "Compared with now" : "Changes in this version"}
              </button>
            ))}
          </span>
          {!isBoard(path) && (
            <span className="flex gap-4" role="radiogroup" aria-label="Layout">
              {(["inline", "split"] as const).map((m) => (
                <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={mode === m ? "text-bone" : "text-steel hover:text-bone"}>
                  {m === "inline" ? "Inline" : "Side by side"}
                </button>
              ))}
            </span>
          )}
          <span className="flex-1" />
          {loaded && <TextAction muted onClick={() => void copy()}>Copy</TextAction>}
        </div>
      </div>
      <div className="flex-1 px-8 pb-16 min-[1280px]:px-14">
        {err && <p className="text-amber">{err}</p>}
        {loaded?.text && (
          <>
            {mode === "split" && (
              <div className="grid grid-cols-2 pb-2 font-mono text-[11px] text-dim">
                <span className="pl-[44px]">{compare === "previous" ? "before" : "this version"}</span>
                <span className="pl-[44px]">{compare === "previous" ? "this version" : "now"}</span>
              </div>
            )}
            <DiffView key={`${loaded.id}-${compare}`} diff={loaded.text} mode={mode} />
          </>
        )}
        {loaded?.board && <BoardChanges diff={loaded.board} />}
        {!loaded && !err && v && <p className="text-steel">Loading…</p>}
      </div>
    </main>
  );
}

const KIND_LABEL = { added: "Added", removed: "Removed", changed: "Changed" } as const;

export function BoardChanges({ diff }: { diff: BoardDiff }) {
  if (!diff.changes.length && !diff.board.length) return <p className="text-steel">No differences in items or connections.</p>;
  return (
    <div className="flex flex-col border-t border-line" data-testid="board-diff">
      {diff.changes.map((c) => (
        <div key={`${c.what}-${c.id}`} className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-4 border-b border-line py-2.5">
          <span className={`text-[13px] ${c.kind === "added" ? "text-verified" : c.kind === "removed" ? "text-amber" : "text-steel"}`}>
            {KIND_LABEL[c.kind]} {c.what === "connection" ? "link" : ""}
          </span>
          <span className="flex min-w-0 flex-col gap-1">
            <span className={`truncate ${c.kind === "removed" ? "text-steel line-through" : "text-bone"}`}>{c.label || c.id}</span>
            {c.details.map((d, i) => (
              <span key={i} className="truncate font-mono text-[12px] text-dim">
                {d.field}: {d.before ? <span className="text-amber">{d.before}</span> : "—"} → {d.after ? <span className="text-verified">{d.after}</span> : "—"}
              </span>
            ))}
          </span>
        </div>
      ))}
      {diff.board.length > 0 && <span className="py-2.5 font-mono text-[12px] text-dim">board: {diff.board.join(", ")}</span>}
    </div>
  );
}
