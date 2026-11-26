// --- history --- Version history of a board (Canvas screen): timeline and
// a readable item-level diff (added, removed, moved, edited items and links).
import { useEffect, useState } from "react";
import { useSlate } from "../lib/store";
import { errorMessage } from "../lib/api";
import { TextAction } from "../components/ui";
import { authorLabel, historyApi } from "./api";
import { dayLabel, timeLabel, useHistory } from "./store";
import { diffBoards, type BoardDiff } from "./boardDiff";
import { BoardChanges, HistoryTimeline } from "./HistoryPanel";

export function BoardHistory({ path, title, onClose, onRestored }: { path: string; title: string; onClose: () => void; onRestored: () => void }) {
  const { versions, selected, text, load, compare, setCompare } = useHistory();
  const { pushUndo, setError } = useSlate();
  const [diff, setDiff] = useState<BoardDiff | null>(null);
  const v = versions.find((x) => x.id === selected);
  useEffect(() => {
    let live = true;
    if (!v) {
      setDiff(null);
      return;
    }
    const idx = versions.indexOf(v);
    const prev = versions[idx + 1];
    void (async () => {
      try {
        const sel = await text(v.id);
        const other = compare === "previous" ? (prev ? await text(prev.id) : "{}") : await historyApi.get(path, versions.find((x) => x.current)?.id ?? v.id).catch(() => sel);
        if (live) setDiff(compare === "previous" ? diffBoards(other, sel) : diffBoards(sel, other));
      } catch (e) {
        if (live) setError(errorMessage(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [v, versions, compare, text, path, setError]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  async function restore() {
    if (!v) return;
    try {
      const r = await historyApi.restore(path, v.id);
      pushUndo(
        {
          label: `Restore ${title}`,
          undo: async () => {
            await historyApi.undoRestore(path, r.previous, r.raw);
            await load(path);
            onRestored();
          },
        },
        `Restored the board as of ${dayLabel(v.at_ms).toLowerCase()} ${timeLabel(v.at_ms)}`,
      );
      await load(path);
      onRestored();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <aside aria-label="Board history" data-testid="board-history" className="absolute top-0 right-0 bottom-0 z-30 flex w-[380px] flex-col border-l border-line bg-void">
      <div className="flex items-baseline justify-between border-b border-line px-6 py-3">
        <span className="text-bone">History</span>
        <TextAction muted onClick={onClose}>
          Close <span className="font-mono text-[11px] text-dim">esc</span>
        </TextAction>
      </div>
      <div className="max-h-[42%] min-h-[160px] overflow-y-auto px-6 pt-4">
        <HistoryTimeline path={path} compact />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-t border-line px-6 py-4">
        {v && (
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-bone">
              {dayLabel(v.at_ms)} <span className="telemetry">{timeLabel(v.at_ms)}</span> <span className="text-steel">· {authorLabel(v.author)}</span>
            </span>
            {!v.current && (
              <TextAction className="shrink-0" onClick={() => void restore()}>
                Restore
              </TextAction>
            )}
          </span>
        )}
        <span className="flex gap-4 text-[13px]" role="radiogroup" aria-label="Compare with">
          {(["current", "previous"] as const).map((c) => (
            <button key={c} role="radio" aria-checked={compare === c} onClick={() => setCompare(c)} className={compare === c ? "text-bone" : "text-steel hover:text-bone"}>
              {c === "current" ? "Compared with now" : "Changes in this version"}
            </button>
          ))}
        </span>
        {diff && <BoardChanges diff={diff} />}
      </div>
    </aside>
  );
}
