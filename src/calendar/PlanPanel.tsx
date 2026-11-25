// A proposed smart schedule: review it, then Run (writes the blocks) or Discard.
import type { Plan } from "../lib/calendarApi";
import { cleanTitle, duration, parseLocal, timeOf } from "../lib/format";
import { PrimaryButton, Telemetry, TextAction } from "../components/ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function PlanPanel({
  plan,
  running,
  applied,
  onRun,
  onDiscard,
  onUndo,
}: {
  plan: Plan;
  running: boolean;
  /** Summary of the run plan, once it was written. */
  applied: string | null;
  onRun: () => void;
  onDiscard: () => void;
  onUndo: () => void;
}) {
  const [pv, pu] = duration(plan.planned_minutes);
  const [fv, fu] = duration(Math.max(0, plan.free_minutes - plan.planned_minutes));
  const multiDay = plan.days > 1;
  return (
    <aside aria-label="Plan" className="flex w-[380px] shrink-0 flex-col border-l border-line">
      <div className="px-8 pt-5 pb-4">
        <div>{applied ? "Scheduled" : "Plan"}</div>
        <p className="m-0 pt-1 text-[13px] leading-snug text-steel">
          {applied ?? "Nothing is written until you run it. Undo removes every block again, on Google too."}
        </p>
      </div>
      <div className="grid grid-cols-3 border-y border-line px-8 py-4">
        <Telemetry size="md" value={plan.blocks.length} label={plan.blocks.length === 1 ? "block" : "blocks"} />
        <div className="border-l border-line pl-5">
          <Telemetry size="md" value={pv} unit={pu} label="planned" />
        </div>
        <div className="border-l border-line pl-5">
          <Telemetry size="md" value={fv} unit={fu} label="left free" />
        </div>
      </div>
      <ol className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-0">
        {plan.blocks.map((b) => {
          const d = parseLocal(b.start)!;
          return (
            <li key={`${b.task_id}-${b.start}`} className="flex gap-5 border-b border-line px-8 py-3">
              <span className="w-[116px] shrink-0 font-mono text-[12px] leading-5 text-steel">
                {multiDay && `${DAYS[d.getDay()]} `}
                {timeOf(b.start)}–{timeOf(b.end)}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate">
                  {cleanTitle(b.title)}
                  {b.parts > 1 && <span className="text-steel"> {b.part}/{b.parts}</span>}
                </span>
                <span className={`text-[12px] ${b.late ? "text-amber" : "text-steel"}`}>{b.late ? `After the deadline · ${b.reason}` : b.reason}</span>
              </span>
            </li>
          );
        })}
        {plan.skipped.length > 0 && (
          <li className="px-8 pt-5 pb-2 text-[13px] text-steel">Not scheduled</li>
        )}
        {plan.skipped.map((s) => (
          <li key={s.task_id} className="flex flex-col gap-0.5 px-8 py-2">
            <span className="truncate text-soft">{cleanTitle(s.title)}</span>
            <span className={`text-[12px] ${s.reason.startsWith("Blocked") ? "text-amber" : "text-steel"}`}>{s.reason}</span>
          </li>
        ))}
        {!plan.blocks.length && <li className="px-8 py-5 text-steel">No free slot fits an open task in this range.</li>}
      </ol>
      <div className="flex items-center gap-6 border-t border-line px-8 py-5">
        {applied ? (
          <>
            <TextAction onClick={onUndo}>Undo</TextAction>
            <TextAction muted onClick={onDiscard}>
              Close
            </TextAction>
          </>
        ) : (
          <>
            <PrimaryButton onClick={onRun} disabled={running || !plan.blocks.length}>
              {running ? "Running…" : "Run"}
            </PrimaryButton>
            <TextAction muted onClick={onDiscard}>
              Discard
            </TextAction>
          </>
        )}
      </div>
    </aside>
  );
}
