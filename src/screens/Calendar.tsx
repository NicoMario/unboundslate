// Calendar: week and day view of Google events and time blocks on a hairline
// hour grid. Drag a task from the backlog into a slot to time-block it, move or
// resize blocks and events, click an event for its meeting note, and let the
// smart schedule propose a plan (Plan → Run → Undo).
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { errorMessage, inTauri, type WorkItem } from "../lib/api";
import { calendarApi, onCalendarSync, syncSummary, type CalEvent, type CalendarStatus, type Plan } from "../lib/calendarApi";
import { at, isoWeek, visibleDays, weekStart, type CalView, type GridGeometry } from "../lib/calendarModel";
import { addDays, dayLabel, duration, isoDate, parseLocal, startOfDay } from "../lib/format";
import { useSlate } from "../lib/store";
import { useNow } from "../lib/useNow";
import { PrimaryButton, TextAction } from "../components/ui";
import { Grid, type DropPreview, type Hit } from "../calendar/Grid";
import { Backlog } from "../calendar/Backlog";
import { PlanPanel } from "../calendar/PlanPanel";
import { Settings } from "../calendar/Settings";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FOCUS_SYNC_MS = 60_000;
let lastFocusSync = 0;

/** Sync when the app comes back to the foreground (Google cannot push to a local app). */
if (typeof window !== "undefined" && inTauri) {
  window.addEventListener("focus", () => {
    if (Date.now() - lastFocusSync < FOCUS_SYNC_MS) return;
    lastFocusSync = Date.now();
    void calendarApi.sync().catch(() => {});
  });
}

interface Grab {
  item: WorkItem;
  x0: number;
  y0: number;
  x: number;
  y: number;
  active: boolean;
}

export function Calendar() {
  const { work, blocks: todayBlocks, scope, openDoc, setError, notify, pushUndo, refresh } = useSlate();
  const now = useNow(60_000);
  const [view, setView] = useState<CalView>(() => (localStorage.getItem("us-cal-view") as CalView | null) ?? "week");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [settings, setSettings] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [applied, setApplied] = useState<{ id: string | null; summary: string } | null>(null);
  const [running, setRunning] = useState(false);
  const [tick, setTick] = useState(0);
  const [grab, setGrab] = useState<Grab | null>(null);
  const hitRef = useRef<((x: number, y: number) => Hit | null) | null>(null);

  const weekend = useMemo(() => {
    const mon = weekStart(anchor);
    return [5, 6].filter((i) => events.some((e) => !e.all_day && e.start.startsWith(isoDate(addDays(mon, i)))));
  }, [anchor, events]);
  const days = useMemo(() => visibleDays(anchor, view, weekend), [anchor, view, weekend]);
  const from = isoDate(view === "day" ? anchor : weekStart(anchor));
  const to = isoDate(view === "day" ? anchor : addDays(weekStart(anchor), 6));

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    calendarApi
      .events(from, to)
      .then((e) => live && setEvents(e))
      .catch((e) => setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [from, to, todayBlocks, work, tick, setError]);

  useEffect(() => {
    calendarApi.status().then(setStatus).catch(() => {});
    const off = onCalendarSync((r) => {
      reload();
      void calendarApi.status().then(setStatus).catch(() => {});
      if (r.conflicts.length) notify(r.conflicts[0]);
    });
    return () => void off.then((f) => f());
  }, [reload, notify]);

  const scoped = useMemo(
    () => (scope ? events.filter((e) => !e.client || e.client.toLowerCase() === scope.toLowerCase()) : events),
    [events, scope],
  );

  const planned = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) {
      if (!e.task || e.all_day) continue;
      const end = parseLocal(e.end)!;
      if (end <= now) continue;
      m.set(e.task.id, (m.get(e.task.id) ?? 0) + e.minutes);
    }
    return m;
  }, [events, now]);

  const backlog = useMemo(
    () =>
      work
        .filter((w) => !w.done && !["epic", "story", "initiative", "project"].includes(w.task.node_type))
        .sort((a, b) => Number(a.blocked_by.length > 0) - Number(b.blocked_by.length > 0) || b.effective_score - a.effective_score),
    [work],
  );

  // Hours shown: 07–20, stretched to fit early or late events.
  const geometry: GridGeometry = useMemo(() => {
    let first = 7;
    let last = 20;
    for (const e of scoped) {
      if (e.all_day) continue;
      const s = parseLocal(e.start)!;
      const en = parseLocal(e.end)!;
      first = Math.min(first, s.getHours());
      last = Math.max(last, en.getHours() + (en.getMinutes() ? 1 : 0));
    }
    return { first, last: Math.min(24, last), hour: 56 };
  }, [scoped]);

  // --- Drag a task from the backlog into the grid ---------------------------
  const onGrab = (e: ReactPointerEvent, item: WorkItem) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setGrab({ item, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false });
  };

  useEffect(() => {
    if (!grab) return;
    const move = (e: PointerEvent) =>
      setGrab((g) => g && { ...g, x: e.clientX, y: e.clientY, active: g.active || Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 5 });
    const up = (e: PointerEvent) => {
      const g = grab;
      setGrab(null);
      if (!g.active) {
        void openDoc(g.item.task.id);
        return;
      }
      const hit = hitRef.current?.(e.clientX, e.clientY);
      if (hit) void createBlock(g.item, hit);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [grab?.item.task.id, grab?.active]);

  const hit = grab?.active ? hitRef.current?.(grab.x, grab.y) ?? null : null;
  const drop: DropPreview | null = grab && hit ? { day: hit.day, minutes: hit.minutes, length: grab.item.task.duration_minutes ?? 60, title: grab.item.task.title } : null;

  const createBlock = async (item: WorkItem, h: Hit) => {
    const start = at(h.day, h.minutes);
    try {
      const path = await calendarApi.createBlock(item.task.id, start, item.task.duration_minutes ?? 60);
      const [v, u] = duration(item.task.duration_minutes ?? 60);
      pushUndo({ label: `Time block for “${item.task.title}”`, undo: async () => void (await calendarApi.deleteEvent(path)) }, `Blocked ${v} ${u} at ${start.slice(11)} for “${item.task.title}”`);
      reload();
      void refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  // --- Move / resize, open --------------------------------------------------
  const onMove = async (ev: CalEvent, start: string, end: string) => {
    const before = { start: ev.start, end: ev.end };
    setEvents((list) => list.map((x) => (x.id === ev.id ? { ...x, start, end } : x)));
    try {
      await calendarApi.moveEvent(ev.id, start, end);
      pushUndo({ label: `Move “${ev.title}”`, undo: async () => void (await calendarApi.moveEvent(ev.id, before.start, before.end)) }, `Moved “${ev.title}” to ${start.slice(11)}–${end.slice(11)}`);
      reload();
      void refresh();
    } catch (e) {
      setError(errorMessage(e));
      reload();
    }
  };

  const onOpen = async (ev: CalEvent) => {
    try {
      if (ev.task) return void (await openDoc(ev.task.id));
      if (ev.kind === "legacy") return;
      const note = await calendarApi.meetingNote(ev.id);
      await openDoc(note.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  // --- Smart schedule -----------------------------------------------------------
  const propose = async () => {
    const today = startOfDay(new Date());
    let start: Date;
    let n: number;
    if (view === "day") {
      start = anchor < today ? today : anchor;
      n = 1;
    } else {
      const mon = weekStart(anchor);
      start = mon < today ? today : mon;
      n = Math.round((addDays(mon, 4).getTime() - start.getTime()) / 86_400_000) + 1;
      if (n < 1) {
        // A past week: plan the rest of this one.
        setAnchor(today);
        start = today;
        n = Math.max(1, 5 - ((today.getDay() + 6) % 7));
      }
    }
    try {
      setApplied(null);
      setPlan(await calendarApi.propose(isoDate(start), n, scope));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const run = async () => {
    if (!plan) return;
    setRunning(true);
    try {
      const r = await calendarApi.applyPlan(plan.blocks.map((b) => ({ task_id: b.task_id, start: b.start, minutes: b.minutes })));
      setApplied({ id: r.action_id, summary: r.summary });
      if (r.action_id) {
        const id = r.action_id;
        pushUndo({ label: r.summary, undo: async () => void (await calendarApi.undo(id)) }, r.summary);
      }
      reload();
      void refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRunning(false);
    }
  };

  const undoRun = async () => {
    if (!applied?.id) return;
    try {
      await calendarApi.undo(applied.id);
      useSlate.setState((s) => ({ undoStack: s.undoStack.filter((u) => u.label !== applied.summary) }));
      notify(`Undone: ${applied.summary}`);
      setPlan(null);
      setApplied(null);
      reload();
      void refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const syncNow = async () => {
    try {
      const r = await calendarApi.sync();
      notify(syncSummary(r), r.errors.length ? "error" : "info");
      setStatus(await calendarApi.status());
      reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  // --- Header -------------------------------------------------------------------
  const isToday = view === "day" && isoDate(anchor) === isoDate(now);
  const title = view === "day" ? (isToday ? "Today" : dayLabel(anchor)) : `Week ${isoWeek(anchor)}`;
  const first = days[0];
  const lastDay = days[days.length - 1];
  const range =
    view === "day"
      ? isToday
        ? dayLabel(anchor)
        : `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`
      : `${first.getDate()}${first.getMonth() !== lastDay.getMonth() ? ` ${MONTHS[first.getMonth()]}` : ""} – ${lastDay.getDate()} ${MONTHS[lastDay.getMonth()]}`;
  const shown = scoped.filter((e) => days.some((d) => e.start.slice(0, 10) === isoDate(d)) && !e.all_day);
  const meetings = shown.filter((e) => e.kind === "event").length;
  const blockedMin = shown.filter((e) => e.kind !== "event").reduce((s, e) => s + e.minutes, 0);
  const [bv, bu] = duration(blockedMin);
  const connected = !!status?.accounts.length;
  const queued = status?.queue.length ?? 0;
  const lastSync = status?.accounts.map((a) => a.last_sync).filter(Boolean).sort().pop();
  const step = (n: number) => setAnchor(addDays(anchor, view === "day" ? n : 7 * n));
  const switchView = (v: CalView) => {
    localStorage.setItem("us-cal-view", v);
    setView(v);
    setPlan(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[88px] shrink-0 items-end justify-between border-b border-line px-12 pb-5">
        <div className="flex items-baseline gap-6">
          <h1 className="m-0 text-[40px] font-light tracking-[-0.035em]">{settings ? "Calendar settings" : title}</h1>
          {!settings && (
            <span className="text-steel">
              {range} · {meetings} {meetings === 1 ? "meeting" : "meetings"} · {bv} {bu} time-blocked
            </span>
          )}
        </div>
        <div className="flex items-center gap-8">
          {!settings && (
            <>
              <span className="flex gap-5" role="tablist" aria-label="Range">
                {(["day", "week"] as CalView[]).map((v) => (
                  <button key={v} role="tab" aria-selected={view === v} onClick={() => switchView(v)} className={`border-b pb-0.5 ${view === v ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}>
                    {v === "day" ? "Day" : "Week"}
                  </button>
                ))}
              </span>
              <span className="flex gap-5">
                <TextAction muted onClick={() => step(-1)} aria-label="Previous">
                  Previous
                </TextAction>
                <TextAction muted onClick={() => setAnchor(startOfDay(new Date()))}>
                  Today
                </TextAction>
                <TextAction muted onClick={() => step(1)} aria-label="Next">
                  Next
                </TextAction>
              </span>
            </>
          )}
          <span className="flex gap-5">
            {connected && !settings && (
              <TextAction muted onClick={() => void syncNow()} title={status?.last_report ? syncSummary(status.last_report) : undefined}>
                {status?.syncing ? "Syncing" : queued ? `${queued} queued` : lastSync ? `Synced ${lastSync.slice(11, 16)}` : "Sync"}
              </TextAction>
            )}
            <TextAction muted={!settings} onClick={() => setSettings(!settings)}>
              {settings ? "Done" : connected ? "Settings" : "Connect Google"}
            </TextAction>
          </span>
          {!settings && !plan && (
            <PrimaryButton onClick={() => void propose()} className="h-10 px-5 text-[14px]">
              {view === "day" ? "Plan day" : "Plan week"}
            </PrimaryButton>
          )}
        </div>
      </div>

      {settings && status ? (
        <Settings status={status} onChange={setStatus} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <Backlog items={backlog} planned={planned} onGrab={onGrab} onOpen={(w) => void openDoc(w.task.id)} />
          <Grid
            days={days}
            events={scoped}
            plan={applied ? null : plan?.blocks ?? null}
            now={now}
            geometry={geometry}
            drop={drop}
            hitRef={hitRef}
            onMove={(ev, s, e) => void onMove(ev, s, e)}
            onOpen={(ev) => void onOpen(ev)}
          />
          {plan && (
            <PlanPanel
              plan={plan}
              running={running}
              applied={applied?.summary ?? null}
              onRun={() => void run()}
              onDiscard={() => {
                setPlan(null);
                setApplied(null);
              }}
              onUndo={() => void undoRun()}
            />
          )}
        </div>
      )}

      {grab?.active && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 flex max-w-[260px] items-center gap-3 border border-edge bg-carbon px-3 py-2 text-[13px]"
          style={{ left: grab.x + 12, top: grab.y + 8 }}
        >
          <span className="truncate">{grab.item.task.title}</span>
          <span className="font-mono text-steel">{duration(grab.item.task.duration_minutes ?? 60).join(" ")}</span>
        </div>
      )}
    </div>
  );
}
