// Settings: everything that configures the vault and the app, reachable from
// the top bar (⌘,). Tabs: Vault · Conventions · Agents · Sync · Import · Calendar ·
// Vault health · Appearance.
// Conventions map the vault's own vocabulary (customer:, Kunden/<name>/,
// German statuses, - [ ] action items) onto the core model; the app
// proposes them from a scan and applies them only after Apply (plan → apply).
import { useEffect, useMemo, useState } from "react";
import { api, conventionsApi, errorMessage, type IndexProblem } from "../lib/api";
import { calendarApi, type CalendarStatus } from "../lib/calendarApi";
import { CORE_STATUSES, type Conventions, type ConventionsProposal } from "../lib/conventions";
import { useSlate } from "../lib/store";
import { setThemeChoice, themeChoice, type ThemeChoice } from "../lib/theme";
import { PrimaryButton, Tabs, TextAction } from "../components/ui";
import { Agents } from "./Agents";
import { Sync } from "./Sync";
// --- github sync ---
import { GitSync } from "./GitSync";
import { ImportSection } from "./Import";
import { Settings as CalendarSettings } from "../calendar/Settings";
// --- onboarding ---
import { VaultTab, CloudHealthSection } from "./VaultSettings";
import { PlatformSection } from "./PlatformInfo"; // --- windows ---
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const TABS = [
  { id: "vault", label: "Vault" }, // --- onboarding ---
  { id: "conventions", label: "Conventions" },
  { id: "agents", label: "Agents" },
  { id: "sync", label: "Sync" },
  { id: "import", label: "Import" },
  { id: "calendar", label: "Calendar" },
  { id: "health", label: "Vault health" },
  { id: "appearance", label: "Appearance" },
];

export function SettingsScreen() {
  const { settingsTab, openSettings, info } = useSlate();
  const tab = TABS.some((t) => t.id === settingsTab) ? settingsTab : "conventions";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-5 px-12 pt-8">
        <div className="flex items-baseline justify-between gap-6">
          <h1 className="m-0 text-[40px] font-light tracking-[-0.035em]">Settings</h1>
          <span className="truncate font-mono text-[12px] text-steel" title={info?.vault_path}>
            {info?.vault_path}
          </span>
        </div>
        <Tabs label="Settings" value={tab} options={TABS} onChange={(t) => openSettings(t)} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {tab === "vault" && <VaultTab />}
        {tab === "conventions" && <ConventionsView />}
        {tab === "agents" && <Agents />}
        {tab === "sync" && (
          <div className="flex max-w-[1100px] flex-col gap-16 px-12 py-10">
            {/* --- github sync --- */}
            <GitSync />
            <Sync />
          </div>
        )}
        {tab === "import" && (
          <div className="max-w-[1100px] px-12 py-10">
            <ImportSection />
          </div>
        )}
        {tab === "calendar" && <CalendarTab />}
        {tab === "health" && <HealthTab />}
        {tab === "appearance" && <AppearanceTab />}
      </div>
    </div>
  );
}

function CalendarTab() {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  useEffect(() => {
    calendarApi.status().then(setStatus).catch(() => setStatus(null));
  }, []);
  return <div className="max-w-[1100px] px-12 py-10">{status ? <CalendarSettings status={status} onChange={setStatus} /> : <p className="text-steel">Loading the calendar settings…</p>}</div>;
}

/** Files the index could not read as they are (frontmatter, encoding, skipped). */
const THEMES: { id: ThemeChoice; label: string; hint: string }[] = [
  { id: "dark", label: "Dark", hint: "Void and Bone. The default." },
  { id: "light", label: "Light", hint: "The same grid on paper: ink text, hairlines, one dark primary button." },
  { id: "system", label: "Match macOS", hint: "Follows System Settings → Appearance, also when it changes during the day." },
];

function AppearanceTab() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice);
  return (
    <div className="flex max-w-[760px] flex-col px-12 py-10">
      <p className="m-0 mb-6 leading-relaxed text-soft">This Mac only; it is not stored in the vault and does not sync.</p>
      <div role="radiogroup" aria-label="Appearance" className="flex flex-col border-t border-line">
        {THEMES.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={choice === t.id}
            onClick={() => {
              setThemeChoice(t.id);
              setChoice(t.id);
            }}
            className={`grid grid-cols-[160px_minmax(0,1fr)] items-baseline border-b border-line py-3 text-left transition-colors duration-150 focus-visible:bg-graphite focus-visible:outline-none ${
              choice === t.id ? "text-bone shadow-[inset_2px_0_0_var(--color-bone)]" : "text-steel hover:text-bone"
            }`}
          >
            <span className="pl-4 text-[15px]">{t.label}</span>
            <span className="text-[13px] text-steel">{t.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function HealthTab() {
  const { openDoc, info } = useSlate();
  const [problems, setProblems] = useState<IndexProblem[] | null>(null);
  useEffect(() => {
    api.indexProblems().then(setProblems).catch(() => setProblems([]));
  }, []);
  const s = info?.stats;
  return (
    <div className="flex max-w-[1100px] flex-col gap-8 px-12 py-10">
      <p className="m-0 max-w-[760px] leading-relaxed text-soft">
        {s ? `${s.nodes} files indexed, ${s.links} links, ${s.unresolved_links} unresolved. ` : ""}
        {problems === null ? "Checking…" : problems.length ? `${problems.length} ${problems.length === 1 ? "file was" : "files were"} not read as they are. The files are unchanged; fix them in any editor.` : "Every file was read as it is."}
      </p>
      {problems && problems.length > 0 && (
        <div className="flex flex-col">
          {problems.map((p, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_110px] gap-6 border-t border-line py-2.5">
              <span className="flex min-w-0 flex-col gap-1">
                <button onClick={() => void openDoc(p.path)} title={p.path} className="truncate text-left text-bone hover:text-signal">
                  {p.path}
                </button>
                <span className="text-[13px] text-steel">{p.message}</span>
              </span>
              <span className="text-steel">{p.kind}</span>
            </div>
          ))}
        </div>
      )}
      {/* --- onboarding --- conflict copies, online-only files, leftover temp files */}
      <CloudHealthSection />
      <PlatformSection /> {/* --- windows --- OCR, secrets, shortcuts of this platform */}
    </div>
  );
}

/** `code` in evidence sentences as mono text. */
function code(text: string) {
  return text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <span key={i} className="font-mono text-[13px] text-bone">{part}</span> : part));
}

const list = (v: string[]) => v.join(", ");
const parseList = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[minmax(0,260px)_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5">
      <span className="flex flex-col gap-1">
        <span>{label}</span>
        {hint && <span className="text-[13px] leading-snug text-steel">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

const input = "focus-line selectable w-full border-b border-edge bg-transparent py-1 text-bone outline-none focus:border-signal";

/** The conventions in effect, the detected proposal with evidence, and Apply. */
function ConventionsView() {
  const { conventions, loadConventions, refresh, setError, pushUndo } = useSlate();
  const [proposal, setProposal] = useState<ConventionsProposal | null>(null);
  const [draft, setDraft] = useState<Conventions | null>(null);
  const [busy, setBusy] = useState<"scan" | "apply" | null>(null);

  const scan = async () => {
    setBusy("scan");
    try {
      const p = await conventionsApi.detect();
      setProposal(p);
      setDraft(structuredClone(p.exists ? p.current : p.proposed));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    void scan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changed = useMemo(() => !!draft && !!proposal && JSON.stringify(draft) !== JSON.stringify(proposal.current), [draft, proposal]);
  const apply = async () => {
    if (!draft || !proposal) return;
    setBusy("apply");
    const before = proposal.current;
    const existed = proposal.exists;
    try {
      await conventionsApi.save(draft);
      await loadConventions();
      await refresh();
      pushUndo(
        {
          label: "Change the vault conventions",
          undo: async () => {
            await conventionsApi.save(before);
            await useSlate.getState().loadConventions();
          },
        },
        existed ? "Conventions updated · notes re-indexed, no file changed" : "Conventions applied · notes re-indexed, no file changed",
      );
      await scan();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (!proposal || !draft)
    return <p className="px-12 py-10 text-steel">{busy === "scan" ? "Reading the vault’s frontmatter, folders and file names…" : "No conventions loaded."}</p>;

  const set = (patch: Partial<Conventions>) => setDraft({ ...draft, ...patch });
  const setPlacement = (k: keyof Conventions["placement"], v: string) => setDraft({ ...draft, placement: { ...draft.placement, [k]: v } });
  const e = proposal.effect;
  const useProposal = () => setDraft(structuredClone(proposal.proposed));
  const proposalDiffers = JSON.stringify(proposal.proposed) !== JSON.stringify(proposal.current);

  return (
    <div className="flex max-w-[1100px] flex-col gap-10 px-12 py-10">
      <section className="flex flex-col gap-3">
        <span className="text-steel">{conventions?.exists ? "Confirmed for this vault" : "Not confirmed yet · the app uses its own defaults"}</span>
        <p className="m-0 max-w-[760px] leading-relaxed text-soft">
          How this vault names clients, folders, statuses and tasks. The app reads your notes through these rules when it indexes them; your files are never rewritten for it.
          New notes, tasks and meetings follow the placement rules below, for you and for agents.
        </p>
      </section>

      <section aria-label="What the scan found" className="flex flex-col">
        <div className="flex items-baseline justify-between pb-2">
          <span className="text-steel">What the scan found</span>
          <TextAction muted onClick={() => void scan()} disabled={busy !== null}>
            {busy === "scan" ? "Scanning" : "Scan again"}
          </TextAction>
        </div>
        {proposal.evidence.length ? (
          proposal.evidence.map((ev, i) => (
            <div key={i} className="grid grid-cols-[180px_minmax(0,1fr)] gap-6 border-t border-line py-2.5">
              <span className="font-mono text-[12px] text-steel">{ev.field}</span>
              <span className="text-soft">{code(ev.text)}</span>
            </div>
          ))
        ) : (
          <span className="border-t border-line py-2.5 text-steel">Nothing beyond the app’s own conventions.</span>
        )}
        {proposalDiffers && (
          <div className="flex items-baseline gap-6 border-t border-line py-3">
            <span className="text-soft">
              With these rules: {e.clients_after.length} {e.clients_after.length === 1 ? "client" : "clients"} ({e.clients_before.length} now), {e.notes_with_client_after} notes with a client,{" "}
              {e.checkbox_tasks} checkbox tasks from {e.checkbox_notes} notes{e.statuses_mapped ? `, ${e.statuses_mapped} statuses mapped` : ""}.
            </span>
            <TextAction onClick={useProposal}>Use the proposal</TextAction>
          </div>
        )}
        {e.clients_after.length > 0 && (
          <div className="border-t border-line py-2.5 text-steel">
            Clients: <span className="text-soft">{e.clients_after.slice(0, 12).join(", ")}</span>
            {e.clients_after.length > 12 && ` and ${e.clients_after.length - 12} more`}
          </div>
        )}
      </section>

      <section aria-label="Clients" className="flex flex-col">
        <span className="pb-2 text-steel">Clients</span>
        <Field label="Client fields" hint="Frontmatter keys that name a note’s client, first match wins">
          <input className={input} value={list(draft.client_fields)} onChange={(ev) => set({ client_fields: parseList(ev.target.value) })} />
        </Field>
        <Field label="Client note types" hint="type: values of the note that is the client itself">
          <input className={input} value={list(draft.client_types)} onChange={(ev) => set({ client_types: parseList(ev.target.value) })} />
        </Field>
        <Field label="Name fields on client notes" hint="Else the folder or the title">
          <input className={input} value={list(draft.client_name_fields)} onChange={(ev) => set({ client_name_fields: parseList(ev.target.value) })} />
        </Field>
        <Field label="Client folders" hint="Every note below belongs to that client; one {client} per pattern">
          <input className={input} value={list(draft.client_folders)} onChange={(ev) => set({ client_folders: parseList(ev.target.value) })} placeholder="Kunden/{client}/" />
        </Field>
        <Field label="Not counted" hint="Template folders (ending in /) and _* for names starting with _">
          <input className={input} value={list(draft.ignore)} onChange={(ev) => set({ ignore: parseList(ev.target.value) })} />
        </Field>
        <Field label="Placeholder values" hint="Values that mean “not filled in”">
          <input className={input} value={list(draft.placeholders)} onChange={(ev) => set({ placeholders: parseList(ev.target.value) })} />
        </Field>
      </section>

      <section aria-label="Tasks and statuses" className="flex flex-col">
        <span className="pb-2 text-steel">Tasks and statuses</span>
        <Field label="Open checkboxes are tasks" hint="- [ ] lines in notes appear in Today and Work; ticking one changes only the box">
          <span className="flex items-center gap-3">
            <input type="checkbox" checked={draft.checkbox_tasks} onChange={(ev) => set({ checkbox_tasks: ev.target.checked })} className="size-4 accent-signal" />
            <span className="text-soft">{draft.checkbox_tasks ? "On" : "Off"}</span>
          </span>
        </Field>
        <Field label="Status words" hint={`word = ${CORE_STATUSES.join(" | ")}, one per line`}>
          <textarea
            className={`${input} min-h-[84px] resize-y font-mono text-[13px]`}
            value={Object.entries(draft.statuses)
              .map(([k, v]) => `${k} = ${v}`)
              .join("\n")}
            onChange={(ev) =>
              set({
                statuses: Object.fromEntries(
                  ev.target.value
                    .split("\n")
                    .map((l) => l.split("=").map((x) => x.trim()))
                    .filter(([k, v]) => k && v),
                ),
              })
            }
          />
        </Field>
      </section>

      <section aria-label="New notes" className="flex flex-col">
        <span className="pb-2 text-steel">Where new notes go</span>
        <Field label="Client notes">
          <input className={input} value={draft.placement.client} onChange={(ev) => setPlacement("client", ev.target.value)} />
        </Field>
        <Field label="Client tasks">
          <input className={input} value={draft.placement.tasks} onChange={(ev) => setPlacement("tasks", ev.target.value)} />
        </Field>
        <Field label="Client meetings">
          <input className={input} value={draft.placement.meetings} onChange={(ev) => setPlacement("meetings", ev.target.value)} />
        </Field>
        <Field label="Without a client" hint="Notes, tasks and meetings">
          <input
            className={input}
            value={draft.placement.notes}
            onChange={(ev) => setDraft({ ...draft, placement: { ...draft.placement, notes: ev.target.value, tasks_no_client: ev.target.value, meetings_no_client: ev.target.value } })}
          />
        </Field>
        <Field label="File names">
          <span className="flex gap-6">
            {(["title", "slug"] as const).map((f) => (
              <button key={f} type="button" aria-pressed={draft.file_names === f} onClick={() => set({ file_names: f })} className={draft.file_names === f ? "text-bone" : "text-steel hover:text-bone"}>
                {f === "title" ? "As the title (Angebot nachfassen.md)" : "Slug (angebot-nachfassen.md)"}
              </button>
            ))}
          </span>
        </Field>
        <Field label="Meeting file names" hint="{date}, {title}, {slug}; empty: like other notes">
          <input className={input} value={draft.meeting_file_name} onChange={(ev) => set({ meeting_file_name: ev.target.value })} />
        </Field>
        <Field label="Client key in new notes">
          <input className={input} value={draft.write_client_field} onChange={(ev) => set({ write_client_field: ev.target.value.trim() })} />
        </Field>
        {Object.keys(proposal.examples).length > 0 && (
          <div className="flex flex-col gap-1 border-t border-line py-3 text-steel">
            <span>Examples with the proposal</span>
            {Object.entries(proposal.examples).map(([k, v]) => (
              <span key={k} className="font-mono text-[12px] text-soft">
                {k} → {v}
              </span>
            ))}
          </div>
        )}
      </section>

      <div className="flex items-center gap-6 border-t border-rule pt-6">
        <PrimaryButton onClick={() => void apply()} disabled={busy !== null || (!changed && conventions?.exists === true)}>
          {busy === "apply" ? "Applying" : conventions?.exists ? "Apply changes" : "Apply conventions"}
        </PrimaryButton>
        <span className="text-steel">{kbd("Writes .unboundslate/conventions.json and re-indexes. No note is changed; ⌘Z restores the previous rules.")}</span>
      </div>
    </div>
  );
}
