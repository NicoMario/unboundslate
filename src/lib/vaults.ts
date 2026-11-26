// --- onboarding ---
// Vault management: where a new vault can live (cloud folders on this Mac),
// create / open / switch vaults, recent vaults and the cloud health of the
// open vault. Rust: src-tauri/src/app_onboarding.rs, core/cloud.rs.
import { invoke } from "@tauri-apps/api/core";
import { api, type AppInfo } from "./api";

export interface SyncLocation {
  provider: "icloud" | "google_drive" | "onedrive" | "dropbox" | "box" | "file_provider" | "network" | string;
  name: string;
  account: string | null;
  root: string;
  hint: string;
}

export interface LocationSuggestion {
  id: string;
  /** The folder the vault folder is created in. */
  parent: string;
  label: string;
  account: string | null;
  hint: string;
  provider: string | null;
}

export interface Locations {
  suggestions: LocationSuggestion[];
  default_name: string;
}

export interface FolderInfo {
  path: string;
  display: string;
  exists: boolean;
  markdown_files: number;
  other_files: number;
  folders: number;
  obsidian: boolean;
  unboundslate: boolean;
  location: SyncLocation | null;
  not_downloaded: number;
  truncated: boolean;
}

export interface RecentVault {
  path: string;
  display: string;
  name: string;
  exists: boolean;
  location: SyncLocation | null;
  current: boolean;
  /** The fictional sample data. */
  is_demo: boolean;
}

export interface ConflictCopy {
  path: string;
  original: string | null;
  reason: string;
}

export interface CloudHealth {
  location: SyncLocation | null;
  state_dir: string;
  state_in_vault: boolean;
  conflicts: ConflictCopy[];
  not_downloaded: string[];
  temp_files: string[];
  truncated: boolean;
}

export const vaultsApi = {
  locations: () => invoke<Locations>("onboarding_locations"),
  inspect: (path: string) => invoke<FolderInfo>("inspect_folder", { path }),
  detectLocation: (path: string) => invoke<SyncLocation | null>("detect_location", { path }),
  create: (parent: string, name: string) => invoke<AppInfo>("create_vault", { parent, name }),
  recent: () => invoke<RecentVault[]>("recent_vaults"),
  forget: (path: string) => invoke<AppInfo>("forget_recent_vault", { path }),
  reveal: (path?: string) => invoke<void>("reveal_vault", { path: path ?? null }),
  health: () => invoke<CloudHealth>("cloud_health"),
};

/** Native folder dialog; `null` when cancelled. */
export async function chooseFolder(title: string, defaultPath?: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const dir = await open({ directory: true, title, defaultPath });
  return typeof dir === "string" ? dir : null;
}

/**
 * After the open vault changed: drop everything that belonged to the old one
 * (open page, canvas, selection, Undo, history, recent pages) and load the
 * new one.
 */
export async function afterVaultSwitch(): Promise<void> {
  // Loaded on use: keeps the label helpers below free of the store (unit tests).
  const { useSlate } = await import("./store");
  useSlate.setState({ doc: null, canvasId: null, taskId: null, undoStack: [], history: [], historyIndex: -1, recent: [], scope: null, conventionsHint: null });
  try {
    localStorage.removeItem("us-scope");
    localStorage.removeItem("us-recent");
  } catch {
    /* per-viewer convenience only */
  }
  const s = useSlate.getState();
  void s.loadConventions();
  await s.refresh();
}

export type VaultChoice = { kind: "open"; path: string } | { kind: "create"; parent: string; name: string } | { kind: "demo" };

/** Open, create or open the sample vault, then reset the UI for it. */
export async function switchVault(choice: VaultChoice): Promise<AppInfo> {
  const info = choice.kind === "open" ? await api.openVault(choice.path) : choice.kind === "create" ? await vaultsApi.create(choice.parent, choice.name) : await api.openDemoVault();
  await afterVaultSwitch();
  return info;
}

// ---------------------------------------------------------------------------
// Labels

/** "alex.morgan@…" for long accounts; short ones unchanged. */
export function shortAccount(account: string | null | undefined, max = 26): string | null {
  if (!account) return null;
  if (account.length <= max) return account;
  const at = account.indexOf("@");
  if (at > 0 && at <= max - 2) return `${account.slice(0, at + 1)}…`;
  return `${account.slice(0, max - 1)}…`;
}

/** "Google Drive · alex.morgan@example.com" */
export function locationLabel(l: { name?: string; label?: string; account: string | null }): string {
  const name = "label" in l && l.label ? l.label : (l as SyncLocation).name;
  const acc = shortAccount(l.account);
  return acc ? `${name} · ${acc}` : name;
}

/** "Synced by Google Drive (alex@…) to your other devices." */
export function syncSentence(l: SyncLocation): string {
  if (l.provider === "network") return l.hint;
  const acc = shortAccount(l.account);
  return `Synced by ${l.name}${acc ? ` (${acc})` : ""} to your other devices.`;
}

/** `~/…` for paths in the home folder (the home is taken from a known suggestion). */
export function tildePath(path: string, home: string | null): string {
  if (home && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`;
  return path;
}

/** The home folder, derived from the "Documents" suggestion (…/Documents). */
export function homeFrom(suggestions: LocationSuggestion[]): string | null {
  const docs = suggestions.find((s) => s.id === "documents");
  return docs ? docs.parent.replace(/\/Documents$/, "") : null;
}

/** Problems with a vault name before it reaches the file system. */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "Give the vault a name.";
  if (n.startsWith(".")) return "A name cannot start with a dot (the folder would be hidden).";
  if (/[/:]/.test(n)) return "A name cannot contain / or :.";
  if (n.length > 120) return "At most 120 characters.";
  return null;
}
