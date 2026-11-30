import { invoke } from "@tauri-apps/api/core";
import type { NodeSummary, WorkItem } from "../../lib/api";
import type { WorkingHours } from "../../lib/calendarApi";
import { cycleOf } from "../cycles";
import { byRank } from "../rank";

export type Queue = "Cycle" | "Backlog" | "Inbox" | "Deferred";
export type Ref = Pick<NodeSummary, "id" | "path" | "title"> & { milestone: boolean };
export interface LinkNode {
  task: Ref;
  blocked_by: string[];
  blocks: string[];
  outside_scope: boolean;
  status: string | null;
}
export interface Commitment {
  task: Ref;
  estimate_minutes: number | null;
  credited_minutes: number;
  unfunded_minutes: number;
  blocked: boolean;
  milestone_paths: string[][];
}
export interface Report {
  cycle: { key: string; path: string; id: string };
  scope_option: { task: Ref; from: string; to: string; relief_minutes: number; balance_after_minutes: number } | null;
  commitments: Commitment[];
  dependencies: Record<string, LinkNode>;
  calendar: {
    working_minutes: number;
    busy_minutes: number;
    booked_minutes: number;
    has_calendar_data: boolean;
    sources: string[];
    working_hours: WorkingHours;
    settings_source: string;
  };
  estimate_minutes: number;
  other_client_estimate_minutes: number;
  credited_minutes: number;
  free_minutes: number;
  unestimated_count: number;
  balance_minutes: number;
  forecast: "overbooked" | "open" | "fits";
}
export interface Edit {
  id: string;
  fields: Record<string, string | number | null>;
}
export interface Review {
  files: { path: string; title: string; revision: string; diff: string }[];
  review: string;
}
export const planning = {
  cycles: () => invoke<NodeSummary[]>("planning_cycles"),
  report: (cycle: string, client: string | null) => invoke<Report>("cycle_plan", { query: { cycle, client } }),
  review: (edits: Edit[]) => invoke<Review>("edit_plan", { edits, reviewed: null }),
  apply: (edits: Edit[], reviewed: string) => invoke<{ action_id: string | null }>("edit_plan", { edits, reviewed }),
};

export function queueOf(w: WorkItem): Queue | null {
  if (w.done || w.checkbox || !["task", "subtask", "story", "bug", "milestone"].includes(w.task.node_type)) return null;
  if (cycleOf(w)) return "Cycle";
  if (w.fields?.triage === "deferred") return "Deferred";
  if (w.fields?.triage === "backlog" || (w.task.status === "backlog" && !w.fields?.triage)) return "Backlog";
  return "Inbox";
}
export function queueItems(work: WorkItem[], queue: Queue, key?: string) {
  return work.filter((w) => queueOf(w) === queue && (queue !== "Cycle" || cycleOf(w) === key)).sort(byRank);
}
export function hours(minutes: number) {
  const absolute = Math.abs(minutes);
  const h = Math.floor(absolute / 60),
    m = absolute % 60;
  return [h || !m ? h + " h" : "", m ? m + " min" : ""].filter(Boolean).join(" ");
}
