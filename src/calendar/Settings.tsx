// Google Calendar connection and scheduling settings (Calendar → Settings).
import { useEffect, useState } from "react";
import { errorMessage } from "../lib/api";
import { calendarApi, syncSummary, type CalendarStatus, type CalendarSettings } from "../lib/calendarApi";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, TextAction } from "../components/ui";

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const field = "focus-line selectable min-w-0 border-b border-rule bg-transparent py-1.5 text-bone outline-none placeholder:text-dim focus:border-signal";

function Row({ label, children, note }: { label: string; children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[220px_minmax(0,1fr)] items-start gap-6 border-t border-line py-4">
      <span className="pt-1.5 text-steel">{label}</span>
      <div className="flex min-w-0 flex-col gap-2">
        {children}
        {note && <p className="m-0 text-[13px] leading-relaxed text-steel">{note}</p>}
      </div>
    </div>
  );
}

export function Settings({ status, onChange }: { status: CalendarStatus; onChange: (s: CalendarStatus) => void }) {
  const { setError, notify } = useSlate();
  const [clientId, setClientId] = useState(status.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [hours, setHours] = useState(status.working_hours);
  const [buffer, setBuffer] = useState(status.buffer_minutes);
  const [maxBlock, setMaxBlock] = useState(status.max_block_minutes);
  const [domains, setDomains] = useState(Object.entries(status.domains).map(([d, c]) => `${d} = ${c}`).join("\n"));
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => setClientId(status.client_id ?? ""), [status.client_id]);

  const save = async (patch: CalendarSettings, label = "Saved") => {
    setBusy("save");
    try {
      onChange(await calendarApi.saveSettings(patch));
      notify(label);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const connect = async () => {
    setBusy("connect");
    try {
      if (clientId.trim() !== (status.client_id ?? "") || secret.trim()) {
        await calendarApi.saveSettings({ client_id: clientId.trim(), client_secret: secret.trim() || null });
        setSecret("");
      }
      notify("Finish the sign-in in your browser");
      const s = await calendarApi.connect();
      onChange(s);
      notify(`Connected ${s.accounts[s.accounts.length - 1]?.email ?? "Google Calendar"}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const toggleCalendar = (email: string, id: string) => {
    const selected: Record<string, string[]> = {};
    for (const a of status.accounts) {
      const ids = a.calendars.filter((c) => c.selected).map((c) => c.id);
      selected[a.email] = a.email === email ? (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]) : ids;
    }
    void save({ selected }, "Calendar selection saved");
  };

  const parsedDomains = () =>
    Object.fromEntries(
      domains
        .split("\n")
        .map((l) => l.split("=").map((x) => x.trim()))
        .filter((p) => p.length === 2 && p[0] && p[1]),
    );

  const targets = status.accounts.flatMap((a) => a.calendars.filter((c) => c.access_role === "owner" || c.access_role === "writer").map((c) => ({ account: a.email, calendar: c.primary ? "primary" : c.id, label: `${a.email} · ${c.primary ? "primary" : c.summary}` })));
  const targetValue = status.block_target ? `${status.block_target.account}|${status.block_target.calendar}` : "";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-12 py-8">
      <div className="flex max-w-[980px] flex-col">
        <div className="flex items-end justify-between gap-8 pb-6">
          <div className="flex flex-col gap-2">
            <span className="flex items-center gap-2.5 text-steel">
              <Dot tone={status.accounts.some((a) => a.connected) ? "verified" : "steel"} />
              {status.accounts.length
                ? `${status.accounts.length} ${status.accounts.length === 1 ? "account" : "accounts"} · syncs every ${status.interval_minutes} min and when the app gets focus`
                : "Not connected"}
              {status.last_report && ` · ${syncSummary(status.last_report)}`}
            </span>
            <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">Google Calendar</h2>
            <p className="m-0 max-w-[720px] leading-relaxed text-steel">
              Events become notes in <span className="font-mono text-[13px]">calendar/</span> that agents can read; moving or editing
              them here changes them on Google. You use your own OAuth client, so no third party sees your calendar. Create one as
              described in <span className="font-mono text-[13px]">docs/calendar.md</span>: Google Cloud project, Google Calendar API
              on, OAuth client of type Desktop app.
            </p>
          </div>
          <PrimaryButton onClick={() => void connect()} disabled={busy !== null || !clientId.trim()} className="h-10 px-5 text-[14px]">
            {busy === "connect" ? "Waiting for the browser" : status.accounts.length ? "Add an account" : "Connect Google"}
          </PrimaryButton>
        </div>

        <Row label="OAuth client ID" note="Ends with .apps.googleusercontent.com. Stored in the vault settings (.unboundslate/calendar.json).">
          <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="1234567890-abc.apps.googleusercontent.com" aria-label="OAuth client ID" className={`${field} font-mono text-[13px]`} />
        </Row>
        <Row label="Client secret" note="Google issues one for desktop clients; it is kept in the macOS Keychain, never in the vault.">
          <div className="flex items-center gap-5">
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={status.has_client_secret ? "Stored in the Keychain. Paste a new one to replace it" : "Optional"} aria-label="Client secret" className={`${field} flex-1`} />
            <TextAction onClick={() => void save({ client_id: clientId.trim(), client_secret: secret.trim() || null }).then(() => setSecret(""))} disabled={busy !== null}>
              Save
            </TextAction>
          </div>
        </Row>

        {status.accounts.map((a) => (
          <Row key={a.email} label={a.email}>
            <div className="flex items-center gap-5 text-[13px]">
              <span className="flex items-center gap-2">
                <Dot tone={a.connected ? "verified" : "amber"} />
                {a.connected ? "Signed in" : "Sign in again"}
              </span>
              {a.last_sync && <span className="font-mono text-steel">last sync {a.last_sync.slice(0, 16).replace("T", " ")}</span>}
              <TextAction muted onClick={() => void calendarApi.disconnect(a.email).then(onChange).catch((e) => setError(errorMessage(e)))}>
                Disconnect
              </TextAction>
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {a.calendars.map((c) => (
                <li key={c.id}>
                  <label className="flex items-center gap-3 py-1.5">
                    <input type="checkbox" checked={c.selected} onChange={() => toggleCalendar(a.email, c.id)} className="peer sr-only" />
                    <span aria-hidden="true" className={`inline-block size-3 border ${c.selected ? "border-bone bg-bone" : "border-edge"} peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-signal`} />
                    <span aria-hidden="true" className="inline-block size-[7px]" style={{ background: c.color ?? "var(--color-steel)" }} />
                    <span>{c.summary}</span>
                    <span className="text-[12px] text-steel">{c.primary ? "primary · " : ""}{c.access_role}</span>
                  </label>
                </li>
              ))}
            </ul>
          </Row>
        ))}

        <Row label="Time blocks go to" note="Dragging a task into the calendar or running a plan writes the block here. Local only keeps it in the vault.">
          <select
            value={targetValue}
            onChange={(e) => {
              const [account, calendar] = e.target.value.split("|");
              void save({ block_target: e.target.value ? { account, calendar } : { account: "", calendar: "" } });
            }}
            aria-label="Calendar for time blocks"
            className={`${field} w-[420px] bg-void`}
          >
            <option value="">Local only</option>
            {targets.map((t) => (
              <option key={`${t.account}|${t.calendar}`} value={`${t.account}|${t.calendar}`}>
                {t.label}
              </option>
            ))}
          </select>
        </Row>

        <Row label="Working hours" note="The smart schedule only plans inside these hours, keeping the buffer free around meetings.">
          <div className="flex flex-wrap items-center gap-6">
            <input type="time" value={hours.start} onChange={(e) => setHours({ ...hours, start: e.target.value })} aria-label="Start of the working day" className={`${field} w-[90px] font-mono text-[13px]`} />
            <span className="text-steel">to</span>
            <input type="time" value={hours.end} onChange={(e) => setHours({ ...hours, end: e.target.value })} aria-label="End of the working day" className={`${field} w-[90px] font-mono text-[13px]`} />
            <span className="flex gap-3">
              {DAY_LABELS.map((d, i) => {
                const on = hours.days.includes(i + 1);
                return (
                  <button
                    key={d}
                    aria-pressed={on}
                    onClick={() => setHours({ ...hours, days: on ? hours.days.filter((x) => x !== i + 1) : [...hours.days, i + 1].sort() })}
                    className={`border-b pb-0.5 ${on ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}
                  >
                    {d}
                  </button>
                );
              })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-[13px] text-steel">
            <label className="flex items-center gap-3">
              Buffer
              <input type="number" min={0} max={120} value={buffer} onChange={(e) => setBuffer(Number(e.target.value))} className={`${field} w-[56px] font-mono`} /> min
            </label>
            <label className="flex items-center gap-3">
              Longest block
              <input type="number" min={30} max={480} step={15} value={maxBlock} onChange={(e) => setMaxBlock(Number(e.target.value))} className={`${field} w-[56px] font-mono`} /> min
            </label>
            <TextAction onClick={() => void save({ working_hours: hours, buffer_minutes: buffer, max_block_minutes: maxBlock })} disabled={busy !== null}>
              Save
            </TextAction>
          </div>
        </Row>

        <Row label="Clients by e-mail domain" note={<>One per line, <span className="font-mono">acme.example = Acme Corp</span>. Client notes can also list <span className="font-mono">domains</span> in their frontmatter. Meeting notes and their action items go to that client.</>}>
          <textarea value={domains} onChange={(e) => setDomains(e.target.value)} rows={3} aria-label="Domain to client mapping" className={`${field} resize-y font-mono text-[13px]`} />
          <span>
            <TextAction onClick={() => void save({ domains: parsedDomains() })} disabled={busy !== null}>
              Save
            </TextAction>
          </span>
        </Row>

        <Row label="Waiting to be sent" note={`Changes made offline stay in .unboundslate/calendar-queue.json until Google answers. Keychain service: ${status.keychain_service}.`}>
          {status.queue.length ? (
            <ul className="m-0 flex list-none flex-col p-0">
              {status.queue.map((q) => (
                <li key={`${q.event_id}-${q.op}`} className="flex gap-4 py-1 text-[13px]">
                  <span className="w-14 font-mono text-steel">{q.op}</span>
                  <span className="truncate">{q.title}</span>
                  {q.last_error && <span className="truncate text-amber">{q.last_error}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <span className="pt-1.5 text-steel">Nothing. Everything is on Google.</span>
          )}
        </Row>
      </div>
    </div>
  );
}
