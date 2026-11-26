// --- content --- Bridge to the board actions in Rust (src-tauri/src/app_board_ai.rs).
import { invoke } from "@tauri-apps/api/core";
import type { AgentAction, CanvasEdge, CanvasNode } from "../../lib/api";

export interface ClusterGroup {
  label: string;
  terms: string[];
  members: string[];
  frame: string;
}

export interface ClusterPlan {
  method: string;
  groups: ClusterGroup[];
  frames: CanvasNode[];
  moves: { id: string; x: number; y: number }[];
  skipped: string[];
  millis: number;
}

export type NotesKind = "spec" | "backlog" | "checklist" | "summary" | "markdown";

export interface PlannedNote {
  path: string;
  title: string;
  source?: string;
}

export interface NotesResult {
  kind: NotesKind;
  board: string;
  dry_run: boolean;
  created: PlannedNote[];
  linked: number;
  markdown?: string;
}

export interface SavedTemplate {
  path: string;
  meta: Record<string, unknown>;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export const boardAi = {
  clusterPlan: (path: string, targets: string[], k?: number | null, method?: string | null) => invoke<ClusterPlan>("board_cluster_plan", { path, targets, k: k ?? null, method: method ?? null }),
  notes: (path: string, kind: NotesKind, targets: string[], dryRun: boolean, title?: string | null) =>
    invoke<{ result: NotesResult; action: AgentAction | null }>("board_notes", { path, kind, targets, title: title ?? null, dryRun }),
  summary: (path: string) => invoke<string>("board_summary", { path }),
  templates: () => invoke<SavedTemplate[]>("board_templates"),
  saveTemplate: (meta: Record<string, unknown>, canvas: unknown) => invoke<string>("save_board_template", { meta, canvas }),
};
