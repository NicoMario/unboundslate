// Multi-device sync (src-tauri/src/core/sync): types and IPC calls.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type BackendConfig =
  | { kind: "folder"; path: string }
  | { kind: "webdav"; url: string; username: string }
  | { kind: "s3"; endpoint: string; region: string; bucket: string; prefix: string; access_key_id: string; path_style: boolean }
  | { kind: "git"; url: string; branch: string };

export type BackendKind = BackendConfig["kind"];

export interface SyncReport {
  at: string;
  uploaded: string[];
  downloaded: string[];
  merged: string[];
  trashed: string[];
  conflicts: string[];
  notes: string[];
  errors: string[];
  devices: number;
}

export interface DeviceView {
  id: string;
  name: string;
  last_seen: string | null;
  this_device: boolean;
}

export interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  backend_kind: BackendKind | null;
  backend_label: string | null;
  backend: BackendConfig | null;
  store_id: string | null;
  device_id: string | null;
  device_name: string | null;
  last_sync: string | null;
  last_attempt: string | null;
  last_error: string | null;
  /** Local changes not yet synced (the offline queue). */
  pending: number;
  pending_paths: string[];
  conflicts: number;
  files: number;
  devices: DeviceView[];
  interval_minutes: number;
  last_report: SyncReport | null;
  running: boolean;
}

export interface SideView {
  device_name: string;
  this_device: boolean;
  deleted: boolean;
}

export interface ConflictView {
  id: string;
  path: string;
  kind: "content" | "binary" | "delete_edit";
  at: string;
  detail: string;
  hunks: number;
  mine: SideView;
  theirs: SideView;
  in_place: "mine" | "theirs";
  copy_path: string | null;
}

export interface ConflictVersions {
  id: string;
  path: string;
  binary: boolean;
  mine: string | null;
  theirs: string | null;
  current: string | null;
}

export interface SetupRequest {
  backend: BackendConfig;
  secret?: string | null;
  mode: "create" | "join";
  passphrase?: string | null;
  recovery_key?: string | null;
  device_name?: string | null;
}

export interface SetupResult {
  store_id: string;
  device_id: string;
  recovery_key: string | null;
}

export type Choice = "mine" | "theirs" | "both";

export const syncApi = {
  status: () => invoke<SyncStatus>("sync_status"),
  setup: (request: SetupRequest) => invoke<SetupResult>("sync_setup", { request }),
  now: () => invoke<SyncReport>("sync_now"),
  conflicts: () => invoke<ConflictView[]>("sync_conflicts"),
  versions: (id: string) => invoke<ConflictVersions>("sync_conflict_versions", { id }),
  resolve: (id: string, choice: Choice) => invoke<ConflictView>("sync_resolve", { id, choice }),
  disable: (forget: boolean) => invoke("sync_disable", { forget }),
  resume: () => invoke("sync_resume"),
};

export function onSyncStatus(handler: () => void): Promise<UnlistenFn> {
  return listen("sync-status", () => handler());
}

/** One line for a finished run. */
export function reportSummary(r: SyncReport): string {
  const parts = [
    r.uploaded.length && `${r.uploaded.length} sent`,
    r.downloaded.length && `${r.downloaded.length} received`,
    r.merged.length && `${r.merged.length} merged`,
    r.trashed.length && `${r.trashed.length} moved to trash`,
    r.conflicts.length && `${r.conflicts.length} conflict${r.conflicts.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Everything in sync";
}

/** The default backend form values per kind. */
export function emptyBackend(kind: BackendKind): BackendConfig {
  switch (kind) {
    case "folder":
      return { kind, path: "" };
    case "webdav":
      return { kind, url: "", username: "" };
    case "s3":
      return { kind, endpoint: "https://s3.eu-central-1.amazonaws.com", region: "eu-central-1", bucket: "", prefix: "unboundslate", access_key_id: "", path_style: true };
    case "git":
      return { kind, url: "", branch: "main" };
  }
}

/** What is missing before a setup can be sent (null = complete). */
export function missingField(b: BackendConfig, secret: string): string | null {
  switch (b.kind) {
    case "folder":
      return b.path.trim() ? null : "Choose a folder";
    case "webdav":
      if (!/^https?:\/\//.test(b.url.trim())) return "Enter the WebDAV URL";
      if (!b.username.trim()) return "Enter the user name";
      return secret ? null : "Enter the password";
    case "s3":
      if (!/^https?:\/\//.test(b.endpoint.trim())) return "Enter the endpoint URL";
      if (!b.bucket.trim()) return "Enter the bucket";
      if (!b.access_key_id.trim()) return "Enter the access key id";
      return secret ? null : "Enter the secret access key";
    case "git":
      return b.url.trim() ? null : "Enter the repository URL";
  }
}
