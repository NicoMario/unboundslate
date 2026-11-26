// Vault conventions (core/conventions.rs): the vault's own vocabulary mapped onto
// the core model. The Rust core applies them when indexing; the UI shows
// them in Settings and uses the placement rules to say where a new task or
// page will be written.

export interface Placement {
  client: string;
  tasks: string;
  meetings: string;
  notes: string;
  tasks_no_client: string;
  meetings_no_client: string;
}

export interface Conventions {
  version: number;
  client_fields: string[];
  client_types: string[];
  client_name_fields: string[];
  client_folders: string[];
  ignore: string[];
  placeholders: string[];
  statuses: Record<string, string>;
  checkbox_tasks: boolean;
  write_client_field: string;
  placement: Placement;
  file_names: "slug" | "title";
  meeting_file_name: string;
}

export interface ConventionsProposal {
  exists: boolean;
  current: Conventions;
  proposed: Conventions;
  changes: { field: string; before: unknown; after: unknown }[];
  evidence: { field: string; text: string }[];
  effect: {
    clients_before: string[];
    clients_after: string[];
    notes_with_client_before: number;
    notes_with_client_after: number;
    checkbox_tasks: number;
    checkbox_notes: number;
    statuses_mapped: number;
  };
  examples: Record<string, string>;
}

export interface ConventionsState {
  conventions: Conventions;
  /** The user confirmed them (a conventions file exists). */
  exists: boolean;
}

export const CORE_STATUSES = ["backlog", "todo", "in_progress", "review", "blocked", "done", "cancelled"];

export function slugify(s: string): string {
  return (
    s
      .trim()
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "untitled"
  );
}

/** A readable file name (same rules as `file_safe` in core/conventions.rs). */
export function fileSafe(title: string): string {
  const s = title
    .replace(/[/\\:*?"<>|#^[\]]/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .replace(/^\.+/, "")
    .trim();
  return [...s].slice(0, 120).join("").trim() || "Untitled";
}

const DEFAULT_PLACEMENT: Placement = {
  client: "clients/{client-slug}/",
  tasks: "clients/{client-slug}/tasks/",
  meetings: "clients/{client-slug}/meetings/",
  notes: "notes/",
  tasks_no_client: "tasks/",
  meetings_no_client: "meetings/",
};

/** Folder for a new note of `kind` (`task`, `meeting`, else a page). */
export function folderFor(c: Conventions | null, kind: string, client: string | null | undefined): string {
  const p = c?.placement ?? DEFAULT_PLACEMENT;
  const has = !!client?.trim();
  const pattern =
    kind === "task" ? (has ? p.tasks : p.tasks_no_client) : kind === "meeting" ? (has ? p.meetings : p.meetings_no_client) : has ? p.client : p.notes;
  return pattern
    .replace("{client-slug}", slugify(client ?? ""))
    .replace("{client}", fileSafe(client ?? ""))
    .replace(/^\/+|\/+$/g, "");
}

/** File name (with `.md`) of a new note. */
export function fileNameFor(c: Conventions | null, kind: string, title: string, date = new Date()): string {
  if (kind === "meeting" && c?.meeting_file_name?.trim()) {
    const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return `${fileSafe(c.meeting_file_name.replace("{date}", d).replace("{slug}", slugify(title)).replace("{title}", fileSafe(title)))}.md`;
  }
  return `${c?.file_names === "title" ? fileSafe(title) : slugify(title)}.md`;
}

export function pathFor(c: Conventions | null, kind: string, client: string | null | undefined, title: string): string {
  const folder = folderFor(c, kind, client);
  return `${folder ? `${folder}/` : ""}${fileNameFor(c, kind, title)}`;
}
