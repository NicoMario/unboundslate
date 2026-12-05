import { VaultReview } from "../components/VaultReview";
// Today: one next step. The "Now" task comes from the running time block,
// else from the priority engine; the sequence is today's time blocks.
import { useMemo } from "react";
import { isCheckbox, type PrioritizedTask, type TimeBlock } from "../lib/api";
import { cleanTitle, daysLabel, duePhrase, duration, parseLocal, timeOf } from "../lib/format";
import { rankedTasks, useSlate } from "../lib/store";
import { useNow } from "../lib/useNow";
import { Dot, PrimaryButton, Telemetry, TextAction } from "../components/ui";

/** Working day used for "free time" (local hours). */
const DAY_START = 9;
const DAY_END = 17;

interface NowPick {
  task: PrioritizedTask;
  block: TimeBlock | null;
  reason: "block" | "next-block" | "priority";
}

function pickNow(tasks: PrioritizedTask[], blocks: TimeBlock[], now: Date, later: string[]): NowPick | null {
  const byId = new Map(tasks.map((t) => [t.task.id, t]));
  const current = blocks.find((b) => parseLocal(b.start)! <= now && now < parseLocal(b.end)!);
  if (current?.task && byId.has(current.task.id) && !later.includes(current.task.id)) {
    return { task: byId.get(current.task.id)!, block: current, reason: "block" };
  }
  const top = tasks.find((t) => !later.includes(t.task.id) && !t.blocked_by.length) ?? tasks.find((t) => !later.includes(t.task.id));
  if (top) {
    const block = blocks.find((b) => b.task?.id === top.task.id && parseLocal(b.end)! > now) ?? null;
    return { task: top, block, reason: block ? "next-block" : "priority" };
  }
  return null;
}

export function Today() {
  const { priorities, blocks, scope, later, focus, startFocus, stopFocus, pushLater, openDoc, updateTask, go, conventions, conventionsHint, openSettings, info } = useSlate();
  const now = useNow(15_000);
  const all = useMemo(() => rankedTasks(priorities), [priorities]);
  const scopedBlocks = useMemo(
    () => (scope ? blocks.filter((b) => !b.task || b.task.client?.toLowerCase() === scope.toLowerCase()) : blocks),
    [blocks, scope],
  );
  const pick = pickNow(all, scopedBlocks, now, later);

  // Telemetry
  const current = scopedBlocks.find((b) => parseLocal(b.start)! <= now && now < parseLocal(b.end)!);
  const next = scopedBlocks.find((b) => parseLocal(b.start)! > now);
  const minsLeft = current ? (parseLocal(current.end)!.getTime() - now.getTime()) / 60_000 : null;
  const minsUntil = next ? (parseLocal(next.start)!.getTime() - now.getTime()) / 60_000 : null;
  const scheduledIds = new Set(scopedBlocks.map((b) => b.task?.id).filter(Boolean));
  const todayCount = all.filter((t) => (t.days_until_due !== null && t.days_until_due <= 0) || scheduledIds.has(t.task.id)).length;
  const planned = scopedBlocks.reduce((s, b) => s + b.minutes, 0);
  const free = Math.max(0, (DAY_END - DAY_START) * 60 - planned);
  const attention = all.filter(
    (t) => (t.days_until_due !== null && t.days_until_due < 0) || (t.blocked_by.length > 0 && (t.days_until_due ?? 99) <= 7),
  );

  const [blockValue, blockUnit] = minsLeft !== null ? duration(minsLeft) : minsUntil !== null ? duration(minsUntil) : ["–", ""];
  const blockLabel =
    minsLeft !== null ? "left in this block" : minsUntil !== null ? "until your next block" : "no more blocks today";
  // --- conventions/ux --- the unit comes with the value (30 min, not 30 h)
  const [plannedValue, plannedUnit] = duration(planned);
  const [freeValue, freeUnit] = duration(free);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <section aria-label="Summary" className="grid h-[152px] shrink-0 grid-cols-4 border-b border-line px-12">
        <Telemetry value={blockValue} unit={blockUnit} label={blockLabel} />
        <div className="flex border-l border-line pl-8">
          <Telemetry value={todayCount} label={todayCount === 1 ? "priority today" : "priorities today"} />
        </div>
        <div className="flex border-l border-line pl-8">
          <Telemetry value={plannedValue} unit={plannedUnit} label={`planned, ${freeValue} ${freeUnit} left free`} />
        </div>
        <div className="flex border-l border-line pl-8">
          {attention.length ? (
            <button onClick={() => go("work")} className="text-left" title={attention.map((t) => t.task.title).join("\n")}>
              <Telemetry value={attention.length} tone="amber" label={attention.length === 1 ? "thing needs your attention" : "things need your attention"} />
            </button>
          ) : (
            <Telemetry value={0} label="things need your attention" />
          )}
        </div>
      </section>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-label="Now" className="flex min-w-0 flex-col gap-8 overflow-y-auto px-12 py-11">
          <VaultReview />
          {pick ? (
            <NowPanel
              pick={pick}
              all={all}
              focusing={focus?.taskId === pick.task.task.id ? focus.startedAt : null}
              now={now}
              onStart={async () => {
                const t = pick.task.task;
                // A checkbox in a note has no "in progress"; focus starts without touching the file.
                if (t.status !== "in_progress" && !isCheckbox(t)) await updateTask(t, { status: "in_progress" }, `Started “${cleanTitle(t.title)}”`);
                startFocus(t.id);
              }}
              onDone={async () => {
                const t = pick.task.task;
                stopFocus();
                await updateTask(t, { status: "done" }, isCheckbox(t) ? `Ticked “${cleanTitle(t.title)}”` : `Done: “${cleanTitle(t.title)}”`);
              }}
              onStop={stopFocus}
              onOpen={() => void openDoc(pick.task.task.id)}
              onLater={() => pushLater(pick.task.task.id)}
            />
          ) : (
            <div className="flex flex-col gap-6">
              <span className="text-steel">Now</span>
              <h1 className="m-0 text-[68px] leading-none font-light tracking-[-0.045em]">Nothing open.</h1>
              {/* --- conventions/ux --- say why, and what to do with a real vault */}
              {later.length ? (
                <p className="m-0 max-w-[620px] leading-relaxed text-steel">
                  You pushed {later.length === 1 ? "the only open task" : `all ${later.length} open tasks`} to later. They are back tomorrow, or on Work now.
                </p>
              ) : conventionsHint ? (
                <div className="flex max-w-[640px] flex-col gap-4">
                  <p className="m-0 leading-relaxed text-soft">
                    {info?.vault_name ?? "This vault"} has {conventionsHint.text.replace(/ found$/, "")} that are not tasks yet. Confirm how the vault names clients and action items, and they
                    show up here, on Work and for agents. No note is changed.
                  </p>
                  <span>
                    <TextAction onClick={() => openSettings("conventions")}>Review the conventions</TextAction>
                  </span>
                </div>
              ) : conventions?.exists && !conventions.conventions.checkbox_tasks ? (
                <p className="m-0 max-w-[620px] leading-relaxed text-steel">
                  Open checkboxes in your notes do not count as tasks in this vault.{" "}
                  <TextAction onClick={() => openSettings("conventions")}>Turn them on in Settings</TextAction> or type a task with a date in the line below.
                </p>
              ) : (
                <p className="m-0 max-w-[620px] leading-relaxed text-steel">
                  Type a task with a date or a client in the line below, for example “Angebot für {scope ?? "Acme"} bis Freitag, 2 Stunden”, or start with + to capture anything. A
                  <span className="font-mono text-[13px] text-soft"> - [ ] </span>line in a note counts too.
                </p>
              )}
            </div>
          )}
        </section>

        <Sequence blocks={scopedBlocks} now={now} />
      </div>
    </div>
  );
}

function NowPanel({
  pick,
  all,
  focusing,
  now,
  onStart,
  onStop,
  onOpen,
  onLater,
  onDone,
}: {
  pick: NowPick;
  all: PrioritizedTask[];
  focusing: number | null;
  now: Date;
  onStart: () => void;
  onStop: () => void;
  onOpen: () => void;
  onLater: () => void;
  onDone: () => void;
}) {
  const scope = useSlate((s) => s.scope);
  const { task: t, block } = pick;
  const node = t.task;
  const waiting = all.filter((o) => o.blocked_by.includes(node.title));
  const rank = all.findIndex((o) => o.task.id === node.id) + 1;

  const reasons: { text: string; value: string; tone?: "amber" }[] = [];
  const due = duePhrase(t.days_until_due, node.due_date);
  if (due) reasons.push({ text: due, value: daysLabel(t.days_until_due), tone: (t.days_until_due ?? 1) < 0 ? "amber" : undefined });
  if (t.blocked_by.length) reasons.push({ text: `Blocked by ${t.blocked_by.join(", ")}`, value: "waiting", tone: "amber" });
  if (waiting.length)
    reasons.push({
      text: `Unblocks ${waiting.map((w) => cleanTitle(w.task.title)).join(", ")}`,
      value: `${waiting.length} ${waiting.length === 1 ? "task" : "tasks"} waiting`,
    });
  // --- conventions/ux --- a checkbox task says where it is written
  if (t.checkbox) reasons.push({ text: `Open item in “${cleanTitle(t.checkbox.note_title)}”`, value: `line ${t.checkbox.line}` });
  reasons.push({
    text: rank === 1 ? (scope ? `Highest priority for ${scope}` : "Highest priority across all clients") : `Priority ${rank} of ${all.length}`,
    value: `rank ${rank} of ${all.length}`,
  });

  const label =
    pick.reason === "block"
      ? `Now · ${timeOf(block!.start)} – ${timeOf(block!.end)}`
      : pick.reason === "next-block"
        ? `Next · ${timeOf(block!.start)} – ${timeOf(block!.end)}`
        : "Next · highest priority";
  const elapsed = focusing ? Math.floor((now.getTime() - focusing) / 60_000) : 0;

  return (
    <>
      <div className="flex items-center gap-2.5 text-steel">
        <Dot tone={pick.reason === "block" || focusing ? "signal" : "steel"} />
        {label}
        {node.client && ` · ${node.client}`}
      </div>
      {/* --- conventions/ux --- action items are sentences: long titles get smaller type */}
      <h1
        className={`m-0 max-w-[900px] font-light tracking-[-0.045em] ${cleanTitle(node.title).length > 90 ? "text-[36px] leading-tight" : cleanTitle(node.title).length > 48 ? "text-[48px] leading-[1.05]" : "text-[68px] leading-none"}`}
      >
        {cleanTitle(node.title)}
      </h1>
      <ol className="m-0 flex max-w-[760px] list-none flex-col p-0">
        {reasons.slice(0, 3).map((r, i) => (
          <li
            key={i}
            className={`grid grid-cols-[48px_minmax(0,1fr)_auto] border-t border-line py-3.5 text-[16px] ${i === Math.min(reasons.length, 3) - 1 ? "border-b" : ""}`}
          >
            <span className="pt-[3px] font-mono text-[12px] text-steel">{String(i + 1).padStart(2, "0")}</span>
            <span className={r.tone === "amber" ? "text-amber" : ""}>{r.text}</span>
            <span className="font-mono text-[12px] text-steel">{r.value}</span>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-7">
        {focusing ? (
          <PrimaryButton onClick={onStop}>
            Stop focus <span className="ml-2 font-mono text-[12px]">{elapsed} min</span>
          </PrimaryButton>
        ) : (
          <PrimaryButton onClick={onStart}>Start focus</PrimaryButton>
        )}
        <TextAction onClick={onOpen}>{t.checkbox ? "Open note" : "Open"}</TextAction>
        <TextAction onClick={onDone}>{t.checkbox ? "Tick" : "Done"}</TextAction>
        <TextAction muted onClick={onLater}>
          Later
        </TextAction>
      </div>
    </>
  );
}

function Sequence({ blocks, now }: { blocks: TimeBlock[]; now: Date }) {
  const { info, go, openDoc } = useSlate();
  const last = blocks[blocks.length - 1];
  return (
    <aside aria-label="Sequence" className="flex min-h-0 flex-col overflow-y-auto border-l border-line py-11 pr-12 pl-10">
      <div className="pb-6 text-steel">Sequence</div>
      {blocks.length ? (
        <ol className="relative m-0 flex list-none flex-col gap-[30px] p-0 pl-7">
          <span aria-hidden="true" className="absolute top-1.5 bottom-1.5 left-1 w-px bg-rule" />
          {blocks.map((b, i) => {
            const start = parseLocal(b.start)!;
            const end = parseLocal(b.end)!;
            const live = start <= now && now < end;
            const past = end <= now;
            return (
              <li key={`${b.source_id}-${i}`} className="relative flex flex-col gap-1">
                <span
                  aria-hidden="true"
                  className={`absolute top-1 -left-7 size-[9px] rounded-full ${
                    live ? "bg-signal" : past ? "border border-edge bg-void" : "border border-steel bg-void"
                  }`}
                />
                <span className={`font-mono text-[13px] ${live ? "text-signal" : "text-steel"}`}>{timeOf(b.start)}</span>
                <button
                  onClick={() => b.task && void openDoc(b.task.id)}
                  disabled={!b.task}
                  className={`text-left text-[16px] ${past ? "text-steel" : "text-bone"} enabled:hover:text-signal`}
                >
                  {cleanTitle(b.title)}
                  {b.task?.client && <span className="text-steel"> · {b.task.client}</span>}
                </button>
              </li>
            );
          })}
          {last && (
            <li className="relative flex flex-col gap-1">
              <span aria-hidden="true" className="absolute top-1 -left-7 size-[9px] rounded-full border border-edge bg-void" />
              <span className="font-mono text-[13px] text-steel">{timeOf(last.end)}</span>
              <span className="text-[16px] text-steel">Done for today</span>
            </li>
          )}
        </ol>
      ) : (
        <p className="m-0 leading-relaxed text-steel">
          {/* --- calendar --- */}
          No time blocks today. Drag tasks into the Calendar or let it plan your day; Google Calendar events appear here too.
        </p>
      )}
      <div className="flex-1" />
      <p className="m-0 pt-8 leading-relaxed text-steel">
        {info?.mcp.running ? (
          <>
            Agents can read and update this vault over MCP at{" "}
            <span className="font-mono text-[13px]">{info.mcp.url?.replace(/^https?:\/\//, "")}</span>.{" "}
          </>
        ) : (
          <>The MCP server is not running. </>
        )}
        <button onClick={() => go("agents")} className="text-bone hover:text-signal">
          Connect an agent
        </button>
      </p>
    </aside>
  );
}
