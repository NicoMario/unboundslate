// Calendar (read-only until Phase 5): one day of time blocks on an hour grid.
import { useEffect, useState } from "react";
import { api, errorMessage, type TimeBlock } from "../lib/api";
import { addDays, cleanTitle, dayLabel, isoDate, parseLocal, startOfDay, timeOf } from "../lib/format";
import { useSlate } from "../lib/store";
import { useNow } from "../lib/useNow";
import { TextAction } from "../components/ui";

const FIRST = 7;
const LAST = 20;
const HOUR = 56;

export function Calendar() {
  const { openDoc, setError, blocks: todayBlocks } = useSlate();
  const now = useNow(60_000);
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);
  const isToday = isoDate(day) === isoDate(now);

  useEffect(() => {
    let live = true;
    api
      .timeBlocks(isoDate(day))
      .then((b) => live && setBlocks(b))
      .catch((e) => setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [day, todayBlocks, setError]);

  const hours = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i);
  const y = (d: Date) => (d.getHours() + d.getMinutes() / 60 - FIRST) * HOUR;
  const planned = blocks.reduce((s, b) => s + b.minutes, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[88px] shrink-0 items-end justify-between border-b border-line px-12 pb-5">
        <div className="flex items-baseline gap-6">
          <h1 className="m-0 text-[40px] font-light tracking-[-0.035em]">{isToday ? "Today" : dayLabel(day)}</h1>
          <span className="text-steel">
            {isToday && `${dayLabel(day)} · `}
            {blocks.length} {blocks.length === 1 ? "block" : "blocks"} · {+(planned / 60).toFixed(1)} h planned
          </span>
        </div>
        <div className="flex gap-6">
          <TextAction muted onClick={() => setDay(addDays(day, -1))}>
            Previous
          </TextAction>
          <TextAction muted onClick={() => setDay(startOfDay(new Date()))} disabled={isToday}>
            Today
          </TextAction>
          <TextAction muted onClick={() => setDay(addDays(day, 1))}>
            Next
          </TextAction>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-12 py-6">
        <div className="relative ml-16 max-w-[980px]" style={{ height: (LAST - FIRST) * HOUR + 1 }}>
          {hours.map((h) => (
            <div key={h} className="absolute right-0 left-0 border-t border-line" style={{ top: (h - FIRST) * HOUR }}>
              <span className="absolute -top-2 -left-16 font-mono text-[12px] text-steel">{String(h).padStart(2, "0")}:00</span>
            </div>
          ))}
          {isToday && now.getHours() >= FIRST && now.getHours() < LAST && (
            <div aria-hidden="true" className="absolute right-0 left-0 h-px bg-signal" style={{ top: y(now) }}>
              <span className="absolute -top-[3px] -left-[3px] size-[7px] rounded-full bg-signal" />
            </div>
          )}
          {blocks.map((b, i) => {
            const s = parseLocal(b.start)!;
            const e = parseLocal(b.end)!;
            const live = isToday && s <= now && now < e;
            const past = isToday ? e <= now : day < startOfDay(now);
            const height = Math.max(28, ((e.getTime() - s.getTime()) / 3_600_000) * HOUR - 2);
            const compact = height < 64;
            return (
              <button
                key={`${b.source_id}-${i}`}
                onClick={() => b.task && void openDoc(b.task.id)}
                className={`absolute right-0 left-3 flex border-l-2 px-4 text-left ${compact ? "flex-row items-center gap-4" : "flex-col gap-1 py-2.5"} ${
                  live ? "border-signal bg-graphite" : past ? "border-edge bg-carbon text-steel" : "border-bone bg-carbon"
                } hover:bg-graphite`}
                style={{ top: Math.max(0, y(s)) + 1, height }}
              >
                <span className="font-mono text-[12px] text-steel">
                  {timeOf(b.start)} – {timeOf(b.end)}
                </span>
                <span className="truncate">
                  {cleanTitle(b.title)}
                  {b.task?.client && <span className="text-steel"> · {b.task.client}</span>}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-8 ml-16 text-steel">
          Blocks are read from <span className="font-mono text-[13px]">type: event</span> notes in the vault. Two-way Google
          Calendar sync and drag-and-drop time-blocking follow in Phase 5.
        </p>
      </div>
    </div>
  );
}
