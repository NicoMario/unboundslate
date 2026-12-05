// --- onboarding ---
// Full-window first launch (and Settings → Vault → New vault… / Open another
// folder…): where the files live, the conventions of an existing folder, and
// optional settings. Design v3: hairlines, one bright action per step, no
// cards, no greeting. Docs: docs/onboarding.md.
import { VaultCompatibility } from "./VaultCompatibility";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { conventionsApi, errorMessage } from "../lib/api";
import type { ConventionsProposal } from "../lib/conventions";
import { useSlate, type OnboardingStep } from "../lib/store";
import { setThemeChoice, themeChoice, type ThemeChoice } from "../lib/theme";
import { chooseFolder, homeFrom, nameProblem, shortAccount, switchVault, syncSentence, tildePath, vaultsApi, type FolderInfo, type LocationSuggestion } from "../lib/vaults";
import { Mark } from "../components/TopBar";
import { PrimaryButton, TextAction } from "../components/ui";
import { titleBarInset } from "../lib/platform"; // --- windows --- no traffic-light inset there

type Start = "new" | "existing" | "demo";

const START: { id: Start; title: string; detail: string }[] = [
  { id: "new", title: "New empty vault", detail: "Start from zero: one folder in a place you choose, with a single “Start here” note." },
  { id: "existing", title: "Open an existing folder", detail: "An Obsidian vault or any folder of Markdown files. Nothing in it is changed." },
  { id: "demo", title: "Try with sample data", detail: "A fictional agency with made-up clients and projects, to look around. Kept apart from your files." },
];

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "system", label: "Match macOS" },
];

/** Steps shown in the top line for the path taken. */
function pathOf(start: Start, entry: OnboardingStep): { id: OnboardingStep; label: string }[] {
  const first = entry === "where" ? [{ id: "where" as const, label: "Location" }] : [];
  if (start === "new") return [...first, { id: "new", label: "New vault" }, { id: "extras", label: "Optional" }];
  if (start === "existing") return [...first, { id: "open", label: "Folder" }, { id: "conventions", label: "Conventions" }, { id: "extras", label: "Optional" }];
  return [...first, { id: "extras", label: "Optional" }];
}

/** Rows that behave as one radio group: ↑↓ move, Tab enters at the selected one. */
function RadioRows<T extends string>({ label, value, onChange, rows }: { label: string; value: T | null; onChange: (v: T) => void; rows: { id: T; title: ReactNode; detail?: ReactNode; meta?: ReactNode }[] }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, rows.findIndex((r) => r.id === value));
  const onKey = (e: KeyboardEvent, i: number) => {
    const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = (i + d + rows.length) % rows.length;
    onChange(rows[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col border-t border-line">
      {rows.map((r, i) => {
        const on = r.id === value;
        return (
          <button
            key={r.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="radio"
            aria-checked={on}
            tabIndex={i === index ? 0 : -1}
            onClick={() => onChange(r.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={`grid grid-cols-[minmax(0,300px)_minmax(0,1fr)] items-baseline gap-6 border-b border-line py-3.5 pr-4 text-left transition-colors duration-150 focus-visible:bg-graphite focus-visible:outline-none ${
              on ? "text-bone shadow-[inset_2px_0_0_var(--color-bone)]" : "text-steel hover:text-bone"
            }`}
          >
            <span className="truncate pl-4 text-[15px]">{r.title}</span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-[13px] leading-snug text-steel">{r.detail}</span>
              {r.meta && <span className="font-mono text-[12px] leading-snug break-all text-dim">{r.meta}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,200px)_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5">
      <span className="text-steel">{label}</span>
      <div className="min-w-0 text-soft">{children}</div>
    </div>
  );
}

/** `code` in evidence sentences as mono text. */
function code(text: string) {
  return text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <span key={i} className="font-mono text-[13px] text-bone">{part}</span> : part));
}

const input = "focus-line selectable w-full border-b border-edge bg-transparent py-1 text-[15px] text-bone outline-none focus:border-signal";

function count(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
}

/** The preview build can open a step directly: preview.html?screen=onboarding&step=new */
function devStep(): OnboardingStep | null {
  if (!import.meta.env.DEV) return null;
  const s = new URLSearchParams(location.search).get("step");
  return s === "where" || s === "new" || s === "open" || s === "conventions" || s === "extras" ? s : null;
}

export function Onboarding() {
  const { onboarding, info, startOnboarding, finishOnboarding, openSettings, openDoc, notify } = useSlate();
  const entry = useRef<OnboardingStep>(devStep() ?? onboarding?.step ?? "where").current;
  const [step, setStep] = useState<OnboardingStep>(entry);
  const [start, setStart] = useState<Start>(entry === "open" || entry === "conventions" ? "existing" : entry === "extras" ? "demo" : "new");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const cancellable = onboarding?.cancellable ?? false;

  // New vault
  const [locations, setLocations] = useState<LocationSuggestion[] | null>(null);
  const [name, setName] = useState("UnboundSlate");
  const [where, setWhere] = useState<string>("documents");
  const [custom, setCustom] = useState<LocationSuggestion | null>(null);
  // Existing folder
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [proposal, setProposal] = useState<ConventionsProposal | null>(null);
  const [created, setCreated] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(themeChoice);

  useEffect(() => {
    vaultsApi
      .locations()
      .then((l) => {
        setLocations(l.suggestions);
        setName((n) => n || l.default_name);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const home = useMemo(() => homeFrom(locations ?? []), [locations]);

  const go = (next: OnboardingStep) => {
    setError(null);
    setStep(next);
    startOnboarding(next, { cancellable });
  };
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  // An existing folder: ask for it right away (once per entry into the step).
  const asked = useRef(false);
  const pick = async () => {
    setError(null);
    const dir = await chooseFolder("Open a folder as your vault", folder?.path);
    if (!dir) return;
    try {
      setFolder(await vaultsApi.inspect(dir));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const toOpen = () => {
    asked.current = false;
    go("open");
  };
  useEffect(() => {
    if (step === "open" && !folder && !asked.current && !devStep()) {
      asked.current = true;
      void pick();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Conventions of the folder just opened (the same scan as Settings → Conventions).
  useEffect(() => {
    if (step !== "conventions") return;
    setProposal(null);
    conventionsApi
      .detect()
      .then((p) => {
        if (p.exists) go("extras"); // confirmed before: nothing to ask
        else setProposal(p);
      })
      .catch((e) => setError(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const steps = pathOf(start, entry);
  const index = steps.findIndex((s) => s.id === step);
  const back = (): (() => void) | null => {
    if (busy) return null;
    if (step === "new" || step === "open") return entry === step ? (cancellable ? () => finishOnboarding(() => undefined) : null) : () => go("where");
    if (step === "where" && cancellable) return () => finishOnboarding(() => undefined);
    return null; // the vault is open now; the rest is optional
  };
  const onBack = back();

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && onBack) {
        e.preventDefault();
        onBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const choices: LocationSuggestion[] = [...(locations ?? []), ...(custom ? [custom] : [])];
  const target = choices.find((c) => c.id === where) ?? choices[0];
  const problem = nameProblem(name);
  const newPath = target ? `${tildePath(target.parent, home)}/${name.trim()}` : "";

  const chooseCustom = async () => {
    const dir = await chooseFolder("Choose where the vault folder is created", target?.parent);
    if (!dir) return;
    const loc = await vaultsApi.detectLocation(dir).catch(() => null);
    setCustom({ id: "custom", parent: dir, label: loc ? loc.name : "Folder you chose", account: loc?.account ?? null, hint: loc ? loc.hint : "On this Mac, unless a sync app watches that folder.", provider: loc?.provider ?? null });
    setWhere("custom");
  };

  const create = () =>
    run(async () => {
      if (!target || problem) return;
      await switchVault({ kind: "create", parent: target.parent, name: name.trim() });
      setCreated(true);
      go("extras");
    });
  const openFolder = () =>
    run(async () => {
      if (!folder) return;
      await switchVault({ kind: "open", path: folder.path });
      go("conventions");
    });
  const openDemo = () =>
    run(async () => {
      await switchVault({ kind: "demo" });
      go("extras");
    });
  const applyConventions = () =>
    run(async () => {
      if (!proposal) return;
      await conventionsApi.save(proposal.proposed);
      await useSlate.getState().loadConventions();
      await useSlate.getState().refresh();
      notify("Conventions applied · notes re-indexed, no file changed");
      go("extras");
    });
  const finish = (then?: () => void) =>
    finishOnboarding(
      then ??
        (created
          ? () => void openDoc("Start here")
          : () => {
              useSlate.getState().go("today");
            }),
    );

  // ------------------------------------------------------------------ steps
  let title = "";
  let lead: ReactNode = null;
  let body: ReactNode = null;
  let primary: ReactNode = null;
  let secondary: ReactNode = null;

  if (step === "where") {
    title = "Where should your files live?";
    lead = "UnboundSlate works on a normal folder of Markdown files. Put it where you want it, also in iCloud Drive, Google Drive, OneDrive or Dropbox to have it on your other devices.";
    body = (
      <>
        {info?.missing_vault && (
          <p className="m-0 mb-6 text-amber">
            The vault at <span className="font-mono text-[13px]">{tildePath(info.missing_vault, home)}</span> was not found. Open it again once it is back, or choose another place.
          </p>
        )}
        <RadioRows label="How to start" value={start} onChange={setStart} rows={START.map((s) => ({ id: s.id, title: s.title, detail: s.detail }))} />
      </>
    );
    primary = (
      <PrimaryButton disabled={busy} onClick={() => (start === "new" ? go("new") : start === "existing" ? toOpen() : void openDemo())}>
        {busy ? "Opening" : start === "demo" ? "Open sample data" : "Continue"}
      </PrimaryButton>
    );
  } else if (step === "new") {
    title = "A new, empty vault";
    lead = "A folder with one “Start here” note that explains where things go. Choose a synced place to have the vault on your other devices; the search index stays on this Mac.";
    body = (
      <div className="flex flex-col gap-8">
        <label className="grid grid-cols-[minmax(0,200px)_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5">
          <span className="text-steel">Name</span>
          <span className="flex flex-col gap-1.5">
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !problem && void create()} spellCheck={false} autoComplete="off" aria-invalid={!!problem} />
            {problem && name !== "" && <span className="text-[13px] text-amber">{problem}</span>}
          </span>
        </label>
        <div className="flex flex-col">
          <div className="flex items-baseline justify-between pb-2">
            <span className="text-steel">Location</span>
            <TextAction muted onClick={() => void chooseCustom()}>
              Choose folder…
            </TextAction>
          </div>
          {locations === null ? (
            <span className="border-t border-line py-3.5 text-steel">Looking for iCloud Drive, Google Drive, OneDrive and Dropbox on this Mac…</span>
          ) : (
            <RadioRows
              label="Location"
              value={target?.id ?? null}
              onChange={setWhere}
              rows={choices.map((c) => ({
                id: c.id,
                title: (
                  <>
                    {c.label}
                    {c.account && <span className="text-steel"> · {shortAccount(c.account)}</span>}
                  </>
                ),
                meta: tildePath(c.parent, home),
                detail: c.hint,
              }))}
            />
          )}
        </div>
        {target && !problem && (
          <p className="m-0 text-steel">
            Creates <span className="selectable font-mono text-[12px] break-all text-soft">{newPath}</span>
          </p>
        )}
      </div>
    );
    primary = (
      <PrimaryButton disabled={busy || !!problem || !target} onClick={() => void create()}>
        {busy ? "Creating" : "Create vault"}
      </PrimaryButton>
    );
  } else if (step === "open") {
    title = "Open an existing folder";
    lead = "For example an Obsidian vault. Your notes are read as they are and never rewritten; the app keeps its own settings in one hidden folder, .unboundslate.";
    body = folder ? (
      <div className="flex flex-col">
        <Row label="Folder">
          <span className="selectable font-mono text-[13px] break-all text-bone">{folder.display}</span>
        </Row>
        <Row label="Contains">
          {count(folder.markdown_files, "Markdown file")}, {count(folder.other_files, "other file")}, {count(folder.folders, "folder")}
          {folder.truncated ? " (counted the first 50,000)" : ""}
        </Row>
        <Row label="Compatibility"><VaultCompatibility key={folder.path} path={folder.path} /></Row>
        <Row label="Kind">{folder.unboundslate ? "Opened with UnboundSlate before" : folder.obsidian ? "Obsidian vault (its .obsidian settings are left alone)" : "A plain folder"}</Row>
        <Row label="Sync">{folder.location ? `${syncSentence(folder.location)} The search index stays on this Mac.` : "Keep this folder in place if a sync service already mirrors it."}</Row>
        {folder.not_downloaded > 0 && (
          <Row label="Not downloaded yet">
            <span className="text-amber">
              {count(folder.not_downloaded, "file is", "files are")} online only. They are left alone until your sync app downloads them; opening the folder does not download anything.
            </span>
          </Row>
        )}
        {folder.markdown_files === 0 && folder.other_files === 0 && <Row label="Empty">This folder is empty. You can still open it, or go back and create a new vault with a “Start here” note.</Row>}
      </div>
    ) : (
      <p className="m-0 text-steel">No folder chosen yet.</p>
    );
    primary = folder ? (
      <PrimaryButton disabled={busy || !folder.exists} onClick={() => void openFolder()}>
        {busy ? "Opening and indexing" : "Open this folder"}
      </PrimaryButton>
    ) : (
      <PrimaryButton onClick={() => void pick()}>Choose folder…</PrimaryButton>
    );
    secondary = folder && (
      <TextAction muted onClick={() => void pick()}>
        Choose another folder…
      </TextAction>
    );
  } else if (step === "conventions") {
    title = "How does this folder name things?";
    lead = "A scan of frontmatter, folders and file names. The app reads your notes through these rules; no file is rewritten for them. Change them any time under Settings → Conventions.";
    const differs = !!proposal && JSON.stringify(proposal.proposed) !== JSON.stringify(proposal.current);
    const e = proposal?.effect;
    body = !proposal ? (
      <p className="m-0 text-steel">Reading frontmatter, folders and file names…</p>
    ) : (
      <div className="flex flex-col">
        {proposal.evidence.length ? (
          proposal.evidence.map((ev, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,200px)_minmax(0,1fr)] gap-6 border-t border-line py-2.5">
              <span className="font-mono text-[12px] text-steel">{ev.field}</span>
              <span className="text-soft">{code(ev.text)}</span>
            </div>
          ))
        ) : (
          <span className="border-t border-line py-2.5 text-steel">Nothing beyond the app’s own conventions; the defaults fit this folder.</span>
        )}
        {differs && e && (
          <div className="border-t border-line py-3 text-soft">
            With these rules: {count(e.clients_after.length, "client")} ({e.clients_before.length} now), {e.notes_with_client_after} notes with a client, {e.checkbox_tasks} checkbox tasks from {e.checkbox_notes} notes
            {e.statuses_mapped ? `, ${e.statuses_mapped} statuses mapped` : ""}.
          </div>
        )}
        {differs && e && e.clients_after.length > 0 && (
          <div className="border-t border-line py-2.5 text-steel">
            Clients: <span className="text-soft">{e.clients_after.slice(0, 12).join(", ")}</span>
            {e.clients_after.length > 12 && ` and ${e.clients_after.length - 12} more`}
          </div>
        )}
      </div>
    );
    primary = differs ? (
      <PrimaryButton disabled={busy} onClick={() => void applyConventions()}>
        {busy ? "Applying" : "Apply conventions"}
      </PrimaryButton>
    ) : (
      <PrimaryButton disabled={!proposal} onClick={() => go("extras")}>
        Continue
      </PrimaryButton>
    );
    secondary = differs && (
      <TextAction muted onClick={() => go("extras")} disabled={busy}>
        Skip, use the defaults
      </TextAction>
    );
  } else {
    title = "A few optional settings";
    lead = "All of them can be changed later in Settings.";
    const claude = info ? `claude mcp add unboundslate -- ${info.stdio_command}` : "";
    const loc = info?.location;
    body = (
      <div className="flex flex-col">
        <Row label="Appearance">
          <span role="radiogroup" aria-label="Appearance" className="flex flex-wrap gap-x-7 gap-y-2">
            {THEMES.map((t) => (
              <button
                key={t.id}
                role="radio"
                aria-checked={theme === t.id}
                onClick={() => {
                  setThemeChoice(t.id);
                  setTheme(t.id);
                }}
                className={`-mb-px border-b transition-colors duration-150 ${theme === t.id ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}
              >
                {t.label}
              </button>
            ))}
          </span>
        </Row>
        <Row label="Connect an agent">
          <span className="flex flex-col gap-2">
            <span>Claude Code, Cursor or any MCP client can read and change this vault. Every change is logged and can be undone.</span>
            <span className="flex items-baseline gap-6">
              <code className="selectable min-w-0 flex-1 font-mono text-[12px] leading-relaxed break-all text-soft">{claude}</code>
              <TextAction onClick={() => void navigator.clipboard.writeText(claude).then(() => notify("Command copied"))} aria-label="Copy the Claude Code command">
                Copy
              </TextAction>
            </span>
          </span>
        </Row>
        <Row label="Sync">
          <span className="flex flex-col gap-2">
            <span>{loc ? `${syncSentence(loc)} The search index and write lock stay on this Mac.` : info?.is_demo ? "The sample data stays on this Mac." : "Any sync service already watching this folder can keep syncing it in place."}</span>
            <span>
              <TextAction onClick={() => finish(() => openSettings("sync"))}>Sync with GitHub…</TextAction>
            </span>
          </span>
        </Row>
      </div>
    );
    primary = (
      <PrimaryButton onClick={() => finish()}>
        Start
      </PrimaryButton>
    );
  }

  return (
    <div className="flex h-full flex-col bg-void">
      <header data-tauri-drag-region className={`flex h-14 shrink-0 items-stretch border-b border-line pr-12 ${titleBarInset}`}>
        <div data-tauri-drag-region className="flex w-[72px] items-center">
          <Mark />
        </div>
        <nav aria-label="Setup steps" className="flex items-center gap-8" data-tauri-drag-region>
          {steps.map((s, i) => (
            <span key={s.id} aria-current={s.id === step ? "step" : undefined} className={s.id === step ? "text-bone" : i < index ? "text-steel" : "text-dim"}>
              {s.label}
            </span>
          ))}
        </nav>
        <div data-tauri-drag-region className="flex-1" />
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex w-full max-w-[920px] flex-col gap-8 px-12 pt-12 pb-10">
          <div className="flex flex-col gap-4">
            <h1 ref={heading} tabIndex={-1} style={{ outline: "none" }} className="m-0 text-[40px] font-light tracking-[-0.035em]">
              {title}
            </h1>
            <p className="m-0 max-w-[680px] leading-relaxed text-soft">{lead}</p>
          </div>
          <div>{body}</div>
        </div>
      </main>
      <footer className="flex shrink-0 items-center gap-8 border-t border-rule px-12 py-6">
        {primary}
        {secondary}
        {onBack && (
          <TextAction muted onClick={onBack}>
            Back
          </TextAction>
        )}
        {error && (
          <span role="alert" className="min-w-0 flex-1 text-amber">
            {error}
          </span>
        )}
      </footer>
    </div>
  );
}
