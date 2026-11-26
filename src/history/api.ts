// --- history --- Typed bridge to the history, comments and extension
// commands (src-tauri/src/app_history.rs).
import { invoke } from "@tauri-apps/api/core";
import type { Anchor } from "../comments/anchor";

export interface Author {
  kind: "you" | "agent" | "extension" | "external" | "git";
  name?: string | null;
}

export interface VersionInfo {
  id: string;
  at: string;
  at_ms: number;
  source: "local" | "git";
  author: Author;
  reason: "save" | "close" | "found" | "changed" | "before_agent" | "agent" | "restore" | "commit";
  size: number;
  hash: string;
  message?: string | null;
  path: string;
  current: boolean;
}

export interface Restored {
  path: string;
  version: string;
  previous: string;
  raw: string;
}

export interface CommentAuthor {
  kind: "you" | "agent" | "extension";
  name?: string | null;
}

export interface Comment {
  id: string;
  author: CommentAuthor;
  at: string;
  text: string;
  edited_at?: string | null;
}

export interface Thread {
  id: string;
  anchor: Anchor;
  status: "open" | "resolved";
  created_at: string;
  comments: Comment[];
  resolved_at?: string | null;
  resolved_by?: CommentAuthor | null;
  orphaned?: boolean;
}

export interface CommentFile {
  version: number;
  note_id: string;
  path: string;
  threads: Thread[];
}

export interface Located {
  thread: Thread;
  state: "exact" | "fuzzy" | "orphaned";
  start?: number | null;
  end?: number | null;
  line?: number | null;
  found?: string | null;
}

export interface CommandDef {
  id: string;
  title: string;
  description?: string | null;
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  api: number;
  description?: string | null;
  author?: string | null;
  main: string;
  capabilities: string[];
  contributes: { commands: CommandDef[] };
}

export interface ExtensionInfo {
  id: string;
  manifest: Manifest | null;
  hash: string;
  state: "enabled" | "disabled" | "needs_approval" | "changed" | "invalid";
  problems: string[];
  granted: string[];
  requested_new: string[];
  bundled: boolean;
  frame_url: string | null;
  /** Browser preview only: the code, framed with `srcdoc`. */
  code?: string | null;
}

export interface ApplyResult {
  dry_run: boolean;
  raw?: string;
  would_change?: { path: string; change: string; diff: string }[];
  outcome?: { id: string; raw: string; merged: boolean; conflict_copy?: string | null };
  logged?: { id: string; summary: string } | null;
}

export const historyApi = {
  list: (path: string) => invoke<VersionInfo[]>("history_list", { path }),
  get: (path: string, version: string) => invoke<string>("history_get", { path, version }),
  restore: (path: string, version: string) => invoke<Restored>("history_restore", { path, version }),
  close: (path: string) => invoke<void>("history_close", { path }),
  undoRestore: (path: string, previous: string, restored: string) => invoke<void>("history_undo_restore", { path, previous, restored }),
};

export const commentsApi = {
  get: (note: string) => invoke<{ file: CommentFile; located: Located[] }>("comments_get", { note }),
  add: (note: string, anchor: Anchor, text: string) => invoke<Thread>("comments_add", { note, anchor, text }),
  reply: (note: string, thread: string, text: string) => invoke<Thread>("comments_reply", { note, thread, text }),
  resolve: (note: string, thread: string, resolved: boolean) => invoke<Thread>("comments_resolve", { note, thread, resolved }),
  edit: (note: string, thread: string, comment: string, text: string) => invoke<Thread>("comments_edit", { note, thread, comment, text }),
  remove: (note: string, thread: string, comment?: string | null) => invoke<CommentFile>("comments_delete", { note, thread, comment: comment ?? null }),
  restore: (file: CommentFile) => invoke<void>("comments_restore", { file }),
};

export const extensionsApi = {
  list: () => invoke<ExtensionInfo[]>("extensions_list"),
  approve: (id: string, hash: string) => invoke<ExtensionInfo>("extension_approve", { id, hash }),
  setEnabled: (id: string, enabled: boolean) => invoke<ExtensionInfo>("extension_set_enabled", { id, enabled }),
  applyEdit: (id: string, path: string, body: string, base: string, dryRun: boolean) => invoke<ApplyResult>("extension_apply_edit", { id, path, body, base, dryRun }),
};

/** "you", the agent's name, "Sync / outside the app", the commit author. */
export function authorLabel(a: Author | CommentAuthor): string {
  switch (a.kind) {
    case "you":
      return a.name ? a.name : "You";
    case "agent":
      return a.name ?? "Agent";
    case "extension":
      return `Extension ${a.name ?? ""}`.trim();
    case "external":
      return "Outside the app";
    case "git":
      return a.name ?? "Git";
  }
}

export const REASON_LABEL: Record<VersionInfo["reason"], string> = {
  save: "edited",
  close: "closed",
  found: "as found on disk",
  changed: "changed outside the app",
  before_agent: "before agent",
  agent: "agent write",
  restore: "restored",
  commit: "commit",
};
