// Board actions in the ⌘K command line (Work screen, board open): every
// action with its shortcut. An empty line lists all of them; `>` filters
// to actions only and ⏎ runs the first match.
import { matchActions, useWorkActions } from "./workActions";

export function WorkActionList({ query, onRun }: { query: string; onRun: () => void }) {
  const run = useWorkActions((s) => s.run);
  if (!run) return null;
  const q = query.trim();
  const list = matchActions(q);
  if (!list.length || (q && !q.startsWith(">") && q.length < 3)) return null;
  return (
    <div className="flex flex-col px-7 pt-5 pb-3">
      <span className="pb-2 text-steel">Board actions{q.startsWith(">") ? "" : " · type > to filter"}</span>
      <ul aria-label="Board actions" className={`grid grid-cols-2 gap-x-8 ${q ? "" : "max-h-[300px] overflow-y-auto"}`}>
        {list.map((a, i) => (
          <li key={a.id}>
            <button
              onClick={() => {
                onRun();
                // After the overlay closes, so the board has the keyboard again.
                window.setTimeout(() => run(a.id), 0);
              }}
              className={`flex w-full items-baseline justify-between gap-4 border-t border-line py-2 text-left hover:text-bone ${i === 0 && q.startsWith(">") ? "text-bone" : "text-soft"}`}
            >
              <span className="truncate">{a.label}</span>
              <span className="shrink-0 font-mono text-[12px] text-steel">{a.keys}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** ⏎ on `> …` in the command line: run the first matching board action. */
export function runFirstWorkAction(query: string): boolean {
  const run = useWorkActions.getState().run;
  if (!run || !query.trim().startsWith(">")) return false;
  const a = matchActions(query)[0];
  if (!a) return false;
  window.setTimeout(() => run(a.id), 0);
  return true;
}
