// Typed bridge to the calendar commands (src-tauri/src/app_calendar.rs).
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { NodeSummary } from "./api";

export interface CalEvent {
  id: string;
  path: string;
  title: string;
  /** `YYYY-MM-DDTHH:MM`, or `YYYY-MM-DD` for all-day events (end = last day). */
  start: string;
  end: string;
  all_day: boolean;
  minutes: number;
  /** `event` (Google or for Google), `block` (time block for a task), `legacy` (a `blocks:` entry). */
  kind: "event" | "block" | "legacy";
  task: NodeSummary | null;
  client: string | null;
  location: string | null;
  meet_url: string | null;
  attendees: string[];
  color: string | null;
  gcal_event_id: string | null;
  account: string | null;
  calendar: string | null;
  recurring: boolean;
  free: boolean;
  description: string;
  meeting_note: string | null;
  pending: "insert" | "patch" | "delete" | null;
}

export interface CalendarRef {
  id: string;
  summary: string;
  primary: boolean;
  color: string | null;
  access_role: string | null;
  selected: boolean;
}

export interface WorkingHours {
  start: string;
  end: string;
  days: number[];
}

export interface QueuedOp {
  account: string;
  calendar: string;
  event_id: string;
  op: "insert" | "patch" | "delete";
  title: string;
  queued_at: string;
  attempts: number;
  last_error: string | null;
}

export interface CalSyncReport {
  created: string[];
  updated: string[];
  removed: string[];
  pushed: string[];
  conflicts: string[];
  errors: string[];
  offline: boolean;
  full_resync: boolean;
  queued: number;
}

export interface Target {
  account: string;
  calendar: string;
}

export interface CalendarStatus {
  client_id: string | null;
  has_client_secret: boolean;
  accounts: { email: string; connected: boolean; calendars: CalendarRef[]; last_sync: string | null }[];
  block_target: Target | null;
  working_hours: WorkingHours;
  buffer_minutes: number;
  min_block_minutes: number;
  max_block_minutes: number;
  domains: Record<string, string>;
  interval_minutes: number;
  queue: QueuedOp[];
  last_report: CalSyncReport | null;
  syncing: boolean;
  keychain_service: string;
}

export interface CalendarSettings {
  client_id?: string | null;
  client_secret?: string | null;
  block_target?: Target | null;
  working_hours?: WorkingHours | null;
  buffer_minutes?: number | null;
  min_block_minutes?: number | null;
  max_block_minutes?: number | null;
  domains?: Record<string, string> | null;
  selected?: Record<string, string[]> | null;
}

export interface ProposedBlock {
  task_id: string;
  title: string;
  client: string | null;
  start: string;
  end: string;
  minutes: number;
  part: number;
  parts: number;
  reason: string;
  late: boolean;
}

export interface Plan {
  from: string;
  days: number;
  blocks: ProposedBlock[];
  skipped: { task_id: string; title: string; reason: string }[];
  free_minutes: number;
  planned_minutes: number;
  busy_minutes: number;
}

export interface AppliedPlan {
  paths: string[];
  action_id: string | null;
  summary: string;
}

export const calendarApi = {
  status: () => invoke<CalendarStatus>("calendar_status"),
  saveSettings: (settings: CalendarSettings) => invoke<CalendarStatus>("calendar_save_settings", { settings }),
  connect: () => invoke<CalendarStatus>("calendar_connect"),
  disconnect: (email: string) => invoke<CalendarStatus>("calendar_disconnect", { email }),
  sync: () => invoke<CalSyncReport>("calendar_sync"),
  events: (from: string, to: string) => invoke<CalEvent[]>("calendar_events", { from, to }),
  createBlock: (task: string, start: string, minutes?: number | null) => invoke<string>("calendar_create_block", { task, start, minutes: minutes ?? null }),
  moveEvent: (id: string, start: string, end: string) => invoke<NodeSummary>("calendar_move_event", { id, start, end }),
  deleteEvent: (id: string) => invoke<string>("calendar_delete_event", { id }),
  propose: (from: string, days: number, client?: string | null) => invoke<Plan>("calendar_propose", { from, days, client: client ?? null }),
  applyPlan: (blocks: { task_id: string; start: string; minutes: number }[]) => invoke<AppliedPlan>("calendar_apply_plan", { blocks }),
  undo: (id: string) => invoke<void>("calendar_undo", { id }),
  meetingNote: (event: string) => invoke<NodeSummary>("calendar_meeting_note", { event }),
};

export function onCalendarSync(handler: (r: CalSyncReport) => void): Promise<UnlistenFn> {
  return listen<CalSyncReport>("calendar-sync", (e) => handler(e.payload));
}

/** One-line summary of a sync run. */
export function syncSummary(r: CalSyncReport): string {
  if (r.offline) return `Offline · ${r.queued} ${r.queued === 1 ? "change" : "changes"} queued`;
  if (r.errors.length) return `Calendar: ${r.errors[0]}`;
  const n = r.created.length + r.updated.length + r.removed.length;
  const parts = [];
  if (n) parts.push(`${n} pulled`);
  if (r.pushed.length) parts.push(`${r.pushed.length} pushed`);
  if (r.conflicts.length) parts.push(`${r.conflicts.length} ${r.conflicts.length === 1 ? "conflict" : "conflicts"}`);
  return parts.length ? `Calendar: ${parts.join(", ")}` : "Calendar in sync";
}
