// --- github sync ---
// "The vault is a Git repository" (src-tauri/src/core/gitsync, app_gitsync.rs):
// types and IPC calls. See docs/sync.md, section "GitHub: the vault as a Git repository".
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type GitConflictKind = "content" | "binary" | "delete_edit";

export interface GitConflict {
  path: string;
  kind: GitConflictKind;
  copy_path: string | null;
  at: string;
  detail: string;
}

export interface GitSyncReport {
  at: string;
  committed: string[];
  received: string[];
  merged: string[];
  conflicts: GitConflict[];
  pushed: number;
  skipped_large: string[];
  trashed: string[];
  notes: string[];
}

export interface GitSyncStatus {
  configured: boolean;
  enabled: boolean;
  remote_url: string | null;
  repo: string | null;
  web_url: string | null;
  branch: string | null;
  last_sync: string | null;
  last_attempt: string | null;
  last_error: string | null;
  ahead: number;
  behind: number;
  waiting: number;
  waiting_paths: string[];
  conflicts: GitConflict[];
  last_report: GitSyncReport | null;
  interval_minutes: number;
  idle_minutes: number;
  running: boolean;
  is_repo: boolean;
}

export interface GitDetect {
  is_repo: boolean;
  branch: string | null;
  remote_url: string | null;
  github_repo: string | null;
  has_commits: boolean;
  git_available: boolean;
  /** The cloud service that syncs the vault folder ("iCloud Drive"), if any. */
  cloud: string | null;
  suggested_name: string;
}

export interface GitConnection {
  connected: boolean;
  login: string | null;
  error: string | null;
  device_flow: boolean;
  gh_cli: boolean;
  pat_url: string;
  detect: GitDetect;
}

export interface RepoInfo {
  full_name: string;
  private: boolean;
  html_url: string;
  clone_url: string;
  ssh_url: string;
  default_branch: string | null;
  empty: boolean;
  pushed_at: string | null;
}

export interface DeviceStart {
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
}

export interface DevicePollResult {
  status: "pending" | "done" | "denied" | "expired";
  login: string | null;
  interval: number | null;
}

export type SetupChoice =
  | { mode: "create"; name: string; private: boolean }
  | { mode: "existing"; full_name: string }
  | { mode: "adopt" }
  | { mode: "url"; url: string; branch: string | null };

export const gitSyncApi = {
  connection: () => invoke<GitConnection>("gitsync_connection"),
  setToken: (token: string) => invoke<string | null>("github_set_token", { token }),
  useGh: () => invoke<string>("gitsync_use_gh"),
  deviceStart: () => invoke<DeviceStart>("gitsync_device_start"),
  devicePoll: () => invoke<DevicePollResult>("gitsync_device_poll"),
  repos: () => invoke<RepoInfo[]>("gitsync_repos"),
  setup: (choice: SetupChoice) => invoke<GitSyncReport>("gitsync_setup", { choice }),
  status: () => invoke<GitSyncStatus>("gitsync_status"),
  now: () => invoke<GitSyncReport>("gitsync_now"),
  disconnect: () => invoke("gitsync_disconnect"),
  setEnabled: (enabled: boolean) => invoke("gitsync_set_enabled", { enabled }),
  dismiss: (path: string) => invoke("gitsync_dismiss", { path }),
  open: (url: string) => invoke("gitsync_open", { url }),
};

/** Fired after every run (payload: the report, or null while starting / on errors). */
export function onGitSyncStatus(handler: (report: GitSyncReport | null) => void): Promise<UnlistenFn> {
  return listen<GitSyncReport | null>("gitsync-status", (e) => handler(e.payload ?? null));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line for a finished run. */
export function gitReportSummary(r: GitSyncReport): string {
  const parts = [
    r.committed.length && `${plural(r.committed.length, "file")} committed`,
    r.pushed && `${plural(r.pushed, "commit")} pushed`,
    r.received.length && `${plural(r.received.length, "file")} received`,
    r.merged.length && `${r.merged.length} merged`,
    r.conflicts.length && plural(r.conflicts.length, "conflict"),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Everything in sync";
}

/** The toast for a run that found conflicts (null when there were none). */
export function conflictToast(r: GitSyncReport | null): string | null {
  if (!r || !r.conflicts.length) return null;
  const c = r.conflicts[0];
  const what = c.copy_path ? `the version from GitHub is in “${c.copy_path}”` : c.detail;
  return r.conflicts.length === 1
    ? `GitHub sync: ${c.path} changed on both sides; your version stays, ${what}.`
    : `GitHub sync: ${r.conflicts.length} files changed on both sides; your versions stay, the others are kept as conflict copies (Settings → Sync).`;
}

/** “12 Nov 09:40”, or the time only for today. */
export function clock(iso: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return today ? time : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}`;
}

/** A valid GitHub repository name (what the create form accepts). */
export function validRepoName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== "." && name !== "..";
}
