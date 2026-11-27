// --- github sync ---
// Settings → Sync → GitHub: the vault as a plain Git repository on GitHub.
// Connect (Keychain token, device flow, gh CLI, pasted token) → choose or
// create the repository → status, conflicts, Sync now. See docs/sync.md.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { errorMessage, inTauri } from "../lib/api";
import { useSlate } from "../lib/store";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels
import { Dot, PrimaryButton, SecondaryButton, TextAction } from "../components/ui";
import {
  clock,
  conflictToast,
  gitReportSummary,
  gitSyncApi,
  onGitSyncStatus,
  validRepoName,
  type DeviceStart,
  type GitConnection,
  type GitSyncStatus,
  type RepoInfo,
  type SetupChoice,
} from "../lib/gitsync";

const field = "focus-line selectable min-w-0 border-b border-rule bg-transparent py-1.5 text-bone outline-none placeholder:text-dim focus:border-signal";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[220px_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5">
      <span className="text-steel">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

export function GitSync() {
  const { setError } = useSlate();
  const [st, setSt] = useState<GitSyncStatus | null>(null);
  const [conn, setConn] = useState<GitConnection | null>(null);

  const loadStatus = () => gitSyncApi.status().then(setSt).catch((e) => setError(errorMessage(e)));
  const loadConn = () => gitSyncApi.connection().then(setConn).catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void loadStatus();
    void loadConn();
    const t = window.setInterval(() => void loadStatus(), 15000);
    const off = inTauri ? onGitSyncStatus(() => void loadStatus()) : null;
    return () => {
      window.clearInterval(t);
      void off?.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!st || !conn) return null;

  return (
    <section aria-label="GitHub" className="flex flex-col gap-4" data-testid="gitsync">
      <Header st={st} conn={conn} reload={loadStatus} />
      {st.configured ? (
        <Status st={st} conn={conn} reload={loadStatus} />
      ) : conn.connected && conn.login ? (
        <Choose conn={conn} onDone={() => void Promise.all([loadStatus(), loadConn()])} />
      ) : (
        <Connect conn={conn} onConnected={() => void loadConn()} />
      )}
    </section>
  );
}

function Header({ st, conn, reload }: { st: GitSyncStatus; conn: GitConnection; reload: () => Promise<void> }) {
  const { setError, notify, refresh } = useSlate();
  const [busy, setBusy] = useState(false);
  const running = busy || st.running;
  const tone = !st.configured ? (conn.connected ? "signal" : "steel") : !st.enabled ? "steel" : st.last_error || st.conflicts.length ? "amber" : running ? "signal" : "verified";
  const headline = !st.configured
    ? conn.connected && conn.login
      ? `Connected as ${conn.login} · choose a repository`
      : "Not connected · the vault stays on this Mac"
    : !st.enabled
      ? "GitHub sync paused"
      : running
        ? "Syncing with GitHub"
        : st.last_error
          ? `Last sync failed ${clock(st.last_attempt)} · changes are committed here and go out with the next sync`
          : `Synced ${clock(st.last_sync)} · ${st.waiting} waiting · ${st.conflicts.length} conflict${st.conflicts.length === 1 ? "" : "s"}`;

  const syncNow = async () => {
    setBusy(true);
    try {
      const r = await gitSyncApi.now();
      const warn = conflictToast(r);
      notify(warn ?? `GitHub: ${gitReportSummary(r)}`, warn ? "error" : "info");
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      setError(errorMessage(e));
      await reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-end justify-between gap-8">
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-2.5 text-steel">
          <Dot tone={tone} />
          {headline}
        </span>
        <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">GitHub</h2>
        <p className="m-0 max-w-[720px] leading-relaxed text-steel">
          The vault as a private GitHub repository: plain Markdown with full history, readable on github.com, in Claude Code and on your other
          Macs. Changes are committed and pushed by themselves. Unlike the encrypted sync below, GitHub can read these files.
        </p>
      </div>
      {st.configured && (
        <SecondaryButton onClick={() => void syncNow()} disabled={running || !st.enabled} className="h-10 px-5 text-[14px]">
          {running ? "Syncing" : "Sync now"}
        </SecondaryButton>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 1: connect

function Connect({ conn, onConnected }: { conn: GitConnection; onConnected: () => void }) {
  const { setError, notify } = useSlate();
  const [device, setDevice] = useState<DeviceStart | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const done = (login: string | null) => {
    notify(`GitHub connected as ${login ?? "you"}. The token is in the macOS Keychain.`);
    setDevice(null);
    onConnected();
  };

  const poll = (interval: number) => {
    timer.current = window.setTimeout(async () => {
      try {
        const r = await gitSyncApi.devicePoll();
        if (r.status === "done") done(r.login);
        else if (r.status === "pending") poll(r.interval ?? interval);
        else {
          setDevice(null);
          setError(r.status === "denied" ? "GitHub sign-in was cancelled." : "The code expired. Start the sign-in again.");
        }
      } catch (e) {
        setDevice(null);
        setError(errorMessage(e));
      }
    }, interval * 1000);
  };

  const signIn = async () => {
    setBusy(true);
    try {
      const d = await gitSyncApi.deviceStart();
      setDevice(d);
      poll(d.interval);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const run = async (f: () => Promise<string | null>) => {
    setBusy(true);
    try {
      done(await f());
      setToken("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (device) {
    return (
      <div className="flex flex-col gap-4 border-y border-line py-6" data-testid="gitsync-device">
        <span className="text-steel">Enter this code on github.com</span>
        <code className="selectable font-mono text-[40px] leading-none font-light tracking-[0.08em] text-bone">{device.user_code}</code>
        <p className="m-0 max-w-[720px] leading-relaxed text-steel">
          The page <span className="font-mono text-[13px] text-soft">{device.verification_uri}</span> opened in your browser. Paste the code there and
          approve UnboundSlate; this section continues by itself. The code is valid for {Math.round(device.expires_in / 60)} minutes.
        </p>
        <div className="flex gap-6">
          <TextAction
            onClick={() => {
              void navigator.clipboard.writeText(device.user_code);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy the code"}
          </TextAction>
          <TextAction onClick={() => void gitSyncApi.open(device.verification_uri)}>Open github.com/login/device</TextAction>
          <TextAction
            muted
            onClick={() => {
              window.clearTimeout(timer.current);
              setDevice(null);
            }}
          >
            Cancel
          </TextAction>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col border-b border-line" data-testid="gitsync-connect">
      {conn.error && (
        <Row label="Stored token">
          <span className="text-amber">{conn.error}</span>
          <span className="text-[12px] text-steel">Connect again below; the new token replaces the old one in the Keychain.</span>
        </Row>
      )}
      {(conn.device_flow || conn.gh_cli) && (
        <Row label="Connect">
          <div className="flex flex-wrap items-center gap-6">
            {conn.device_flow && (
              <PrimaryButton onClick={() => void signIn()} disabled={busy} className="h-10 px-5 text-[14px]">
                Sign in with GitHub
              </PrimaryButton>
            )}
            {conn.gh_cli &&
              (conn.device_flow ? (
                <TextAction onClick={() => void run(gitSyncApi.useGh)} disabled={busy}>
                  Use the GitHub CLI login
                </TextAction>
              ) : (
                <PrimaryButton onClick={() => void run(gitSyncApi.useGh)} disabled={busy} className="h-10 px-5 text-[14px]">
                  Use the GitHub CLI login
                </PrimaryButton>
              ))}
          </div>
          <span className="text-[12px] text-steel">
            {conn.device_flow ? "Shows a code to enter on github.com; no password goes through UnboundSlate. " : ""}
            {conn.gh_cli ? "gh is installed and logged in on this Mac; its token is checked and copied into the Keychain. " : ""}
          </span>
        </Row>
      )}
      <Row label={conn.device_flow || conn.gh_cli ? "Or paste a token" : "Personal access token"}>
        <div className="flex items-baseline gap-6">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="github_pat_…"
            aria-label="GitHub token"
            className={`${field} flex-1 font-mono text-[13px]`}
          />
          <TextAction onClick={() => void run(() => gitSyncApi.setToken(token.trim()))} disabled={busy || !token.trim()}>
            Connect
          </TextAction>
        </div>
        <span className="text-[12px] leading-relaxed text-steel">
          <TextAction className="text-[12px]" onClick={() => void gitSyncApi.open(conn.pat_url)}>
            Create a token on github.com
          </TextAction>{" "}
          opens the form with the permissions filled in (Contents and Administration: read and write, Issues for the issue sync). Choose
          “All repositories” or the vault’s repository. The token is checked and kept only in the macOS Keychain, never in a file or in git.
        </span>
      </Row>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 2: choose the repository

type Mode = "adopt" | "create" | "existing" | "url";

function Choose({ conn, onDone }: { conn: GitConnection; onDone: () => void }) {
  const { setError, notify, refresh } = useSlate();
  const d = conn.detect;
  const [mode, setMode] = useState<Mode>(d.remote_url ? "adopt" : "create");
  const [name, setName] = useState(d.suggested_name);
  const [repos, setRepos] = useState<RepoInfo[] | null>(null);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode === "existing" && repos === null) gitSyncApi.repos().then(setRepos).catch((e) => setError(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const choice: SetupChoice | null =
    mode === "adopt"
      ? { mode: "adopt" }
      : mode === "create"
        ? validRepoName(name.trim())
          ? { mode: "create", name: name.trim(), private: true }
          : null
        : mode === "existing"
          ? picked
            ? { mode: "existing", full_name: picked }
            : null
          : url.trim()
            ? { mode: "url", url: url.trim(), branch: null }
            : null;

  const go = async () => {
    if (!choice) return;
    setBusy(true);
    try {
      const r = await gitSyncApi.setup(choice);
      const warn = conflictToast(r);
      notify(warn ?? `GitHub sync is on · ${gitReportSummary(r)}`, warn ? "error" : "info");
      await refresh();
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const option = (id: Mode, label: string, hint: ReactNode) => (
    <button
      key={id}
      role="radio"
      aria-checked={mode === id}
      onClick={() => setMode(id)}
      className={`grid grid-cols-[220px_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3 text-left transition-colors duration-150 focus-visible:bg-graphite focus-visible:outline-none ${
        mode === id ? "text-bone shadow-[inset_2px_0_0_var(--color-bone)]" : "text-steel hover:text-bone"
      }`}
    >
      <span className="pl-4 text-[15px]">{label}</span>
      <span className="text-[13px] text-steel">{hint}</span>
    </button>
  );

  const shown = (repos ?? []).filter((r) => r.full_name.toLowerCase().includes(filter.trim().toLowerCase())).slice(0, 12);

  return (
    <div className="flex flex-col gap-5" data-testid="gitsync-choose">
      <div role="radiogroup" aria-label="Repository" className="flex flex-col border-b border-line">
        {d.remote_url &&
          option(
            "adopt",
            "This folder’s repository",
            <>
              The vault is already a Git repository with <span className="font-mono text-[12px] text-soft">{d.github_repo ?? d.remote_url}</span>
              {d.branch ? ` on ${d.branch}` : ""}. Keep it; local and remote changes are merged, nothing is force-pushed.
            </>,
          )}
        {option("create", "Create a private repository", `On ${conn.login}’s account, named after the vault folder. The first sync commits the vault and pushes it.`)}
        {option("existing", "Use an existing repository", "One of your repositories. If it has content, it is pulled and merged with the vault first.")}
        {option("url", "Another Git URL", "SSH (git@github.com:…) with your own keys, or another host.")}
      </div>

      <div className="flex flex-col border-b border-line">
        {mode === "create" && (
          <Row label="Repository name">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[13px] text-steel">{conn.login}/</span>
              <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Repository name" className={`${field} flex-1 font-mono text-[13px]`} />
            </div>
            <span className="text-[12px] text-steel">{validRepoName(name.trim()) ? "Private · only you can see it until you add people on github.com." : "Letters, digits, . _ - only."}</span>
          </Row>
        )}
        {mode === "existing" && (
          <Row label="Repository">
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" aria-label="Filter repositories" className={field} />
            {repos === null ? (
              <span className="text-[13px] text-steel">Loading your repositories…</span>
            ) : (
              <div role="listbox" aria-label="Your repositories" className="flex flex-col pt-1">
                {shown.map((r) => (
                  <button
                    key={r.full_name}
                    role="option"
                    aria-selected={picked === r.full_name}
                    onClick={() => setPicked(r.full_name)}
                    className={`flex items-baseline justify-between gap-6 py-1.5 text-left ${picked === r.full_name ? "text-bone" : "text-soft hover:text-bone"}`}
                  >
                    <span className="font-mono text-[13px]">{r.full_name}</span>
                    <span className="text-[12px] text-steel">
                      {r.private ? "private" : "public"} · {r.empty ? "empty" : `pushed ${clock(r.pushed_at)}`}
                    </span>
                  </button>
                ))}
                {!shown.length && <span className="text-[13px] text-steel">No repository matches.</span>}
              </div>
            )}
            {repos?.find((r) => r.full_name === picked && !r.private) && <span className="text-[12px] text-amber">This repository is public: everyone could read the vault.</span>}
          </Row>
        )}
        {mode === "url" && (
          <Row label="Remote URL">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="git@github.com:you/notes.git" aria-label="Remote URL" className={`${field} font-mono text-[13px]`} />
            <span className="text-[12px] text-steel">SSH uses the keys in ~/.ssh and your SSH agent; nothing is stored by UnboundSlate.</span>
          </Row>
        )}
        {d.cloud && (
          <Row label={`In ${d.cloud}`}>
            <span className="text-amber">This vault is also synced by {d.cloud}.</span>
            <span className="text-[12px] text-steel">
              {d.cloud} would copy the .git folder between Macs as well, which can break the repository. Use one of the two: GitHub sync for a vault in a
              local folder (recommended here), or {d.cloud} alone.
            </span>
          </Row>
        )}
        <Row label="What gets committed">
          <span className="text-soft">Every note, board, annotation and attachment, plus conventions, automations, folds and the agent log.</span>
          <span className="text-[12px] text-steel">
            Not the search index, locks, temp files, the trash or .DS_Store (a managed block in .gitignore). Files over 95 MB stay on this Mac.
          </span>
        </Row>
      </div>

      <div className="flex items-center gap-6">
        <PrimaryButton onClick={() => void go()} disabled={busy || !choice || !d.git_available}>
          {busy ? "Setting up" : mode === "create" ? "Create and sync" : "Start syncing"}
        </PrimaryButton>
        <span className="text-steel">{d.git_available ? "Runs git init if needed, writes .gitignore, commits, pulls and merges, then pushes." : "Git is missing: run xcode-select --install in Terminal."}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 3: status

function Status({ st, conn, reload }: { st: GitSyncStatus; conn: GitConnection; reload: () => Promise<void> }) {
  const { setError, notify, openDoc } = useSlate();
  const [confirm, setConfirm] = useState(false);
  const r = st.last_report;
  const act = async (f: () => Promise<unknown>, message?: string) => {
    try {
      await f();
      if (message) notify(message);
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="flex flex-col border-b border-line" data-testid="gitsync-status">
      <Row label="Repository">
        {st.web_url ? (
          <TextAction className="self-start truncate font-mono text-[13px]" onClick={() => void gitSyncApi.open(st.web_url!)}>
            {st.repo ?? st.web_url} ↗
          </TextAction>
        ) : (
          <span className="truncate font-mono text-[13px] text-bone">{st.remote_url}</span>
        )}
        <span className="text-[12px] text-steel">
          Branch {st.branch} · {conn.login ? `connected as ${conn.login}` : "SSH or credential helper"} · plain files, history on GitHub
        </span>
      </Row>
      <Row label="State">
        <span className="flex items-baseline gap-8">
          <span>
            <span className="telemetry text-[28px]">{st.waiting}</span> <span className="text-[12px] text-steel">changed, not committed</span>
          </span>
          <span>
            <span className="telemetry text-[28px]">{st.ahead}</span> <span className="text-[12px] text-steel">to push</span>
          </span>
          <span>
            <span className="telemetry text-[28px]">{st.behind}</span> <span className="text-[12px] text-steel">to pull</span>
          </span>
        </span>
        {st.waiting_paths.length > 0 && <span className="truncate font-mono text-[12px] text-steel">{st.waiting_paths.slice(0, 4).join("  ")}</span>}
        <span className="text-[12px] text-steel">
          {st.idle_minutes} min after you stop editing, every {st.interval_minutes} min, when you quit, and on Sync now ({kbd("⌘K")} “sync now”).
        </span>
      </Row>
      {(r || st.last_error) && (
        <Row label="Last run">
          {st.last_error ? <span className="text-amber">{st.last_error}</span> : r && <span className="text-soft">{gitReportSummary(r)} · {clock(r.at)}</span>}
          {r &&
            [...r.notes, ...r.skipped_large.map((p) => `${p}: over 95 MB, kept on this Mac only`), ...r.trashed.map((p) => `${p}: removed on GitHub, a copy is in the vault trash`)]
              .slice(0, 4)
              .map((n) => (
                <span key={n} className="text-[12px] text-steel">
                  {n}
                </span>
              ))}
        </Row>
      )}
      {st.conflicts.length > 0 && (
        <Row label="Conflicts">
          {st.conflicts.map((c) => (
            <div key={c.path + c.at} className="flex flex-col gap-1 border-b border-line pb-2.5 last:border-b-0" data-testid="gitsync-conflict">
              <span className="flex items-baseline gap-3">
                <Dot tone="amber" />
                <span className="truncate text-bone">{c.path}</span>
                <span className="text-[12px] text-steel">{c.kind === "binary" ? "binary" : c.kind === "delete_edit" ? "deleted vs changed" : "same lines"} · {clock(c.at)}</span>
              </span>
              <span className="text-[13px] text-steel">{c.detail}</span>
              <span className="flex gap-6 text-[13px]">
                <TextAction onClick={() => void openDoc(c.path)}>Open yours</TextAction>
                {c.copy_path && <TextAction onClick={() => void openDoc(c.copy_path!)}>Open the GitHub version</TextAction>}
                <TextAction muted onClick={() => void act(() => gitSyncApi.dismiss(c.path))}>
                  Dismiss
                </TextAction>
              </span>
            </div>
          ))}
          <span className="text-[12px] text-steel">Nothing was lost: take what you need from the copy into your note, then delete the copy. Deleting it closes the conflict on every Mac.</span>
        </Row>
      )}
      <Row label="History">
        <span className="text-soft">Every sync is a commit; see a note’s history on github.com (History) or with git log in the vault.</span>
        <span className="text-[12px] text-steel">A history view per note inside UnboundSlate is planned.</span>
      </Row>
      <div className="flex gap-6 border-t border-line py-3">
        {st.enabled ? (
          <TextAction muted onClick={() => void act(() => gitSyncApi.setEnabled(false), "GitHub sync paused.")}>
            Pause
          </TextAction>
        ) : (
          <TextAction onClick={() => void act(() => gitSyncApi.setEnabled(true), "GitHub sync resumed.")}>Resume</TextAction>
        )}
        {confirm ? (
          <>
            <TextAction onClick={() => void act(() => gitSyncApi.disconnect(), "Disconnected from GitHub. The files and the .git folder are unchanged.").then(() => setConfirm(false))}>
              Disconnect; keep the files and .git
            </TextAction>
            <TextAction muted onClick={() => setConfirm(false)}>
              Cancel
            </TextAction>
          </>
        ) : (
          <TextAction muted onClick={() => setConfirm(true)}>
            Disconnect
          </TextAction>
        )}
      </div>
    </div>
  );
}
