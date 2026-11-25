// Typed bridge to the Rust core (Tauri commands + events).
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface NodeSummary {
  id: string;
  path: string;
  kind: "markdown" | "canvas" | "asset";
  title: string;
  node_type: string;
  client: string | null;
  project: string | null;
  status: string | null;
  priority_score: number | null;
  due_date: string | null;
  duration_minutes: number | null;
  gcal_event_id: string | null;
  github_issue_url: string | null;
  tags: string[];
  snippet?: string;
  score?: number;
}

export interface NodeFilter {
  client?: string | null;
  project?: string | null;
  node_type?: string | null;
  status?: string | null;
  tag?: string | null;
  kind?: string | null;
  limit?: number | null;
}

export type SearchMode = "hybrid" | "fulltext" | "semantic";

export interface LinkRef {
  source_id: string;
  source_title: string;
  source_path: string;
  target: string;
  target_id: string | null;
  target_title: string | null;
  heading: string | null;
  block_id: string | null;
  kind: string;
  line: number | null;
}

export interface Transclusion {
  target: string;
  target_id: string | null;
  heading: string | null;
  block_id: string | null;
  content: string | null;
}

export interface TopologyNode {
  id: string;
  label: string;
  kind: string;
  cluster: string | null;
  node_ref?: string;
  votes?: number;
}

export interface Topology {
  canvas_id: string | null;
  title: string | null;
  clusters: { id: string; label: string; kind: string; parent: string | null; members: string[] }[];
  nodes: TopologyNode[];
  edges: { from: string; to: string; label: string | null; directed: boolean }[];
  mermaid: string;
}

export interface NodeContext {
  node: NodeSummary;
  frontmatter: Record<string, unknown>;
  body: string;
  outgoing: LinkRef[];
  backlinks: LinkRef[];
  transclusions: Transclusion[];
  unlinked_mentions: NodeSummary[];
  open_blockers: string[];
  canvas_topology?: Topology;
}

export interface NodeDocument {
  context: NodeContext;
  raw: string | null;
}

export interface IndexStats {
  nodes: number;
  notes: number;
  tasks: number;
  canvases: number;
  links: number;
  unresolved_links: number;
  annotation_layers: number;
}

export interface McpStatus {
  running: boolean;
  url: string | null;
  sse_url: string | null;
  error: string | null;
}

export interface AppInfo {
  version: string;
  vault_path: string;
  vault_name: string;
  is_demo: boolean;
  stats: IndexStats;
  mcp: McpStatus;
  api_token: string;
  stdio_command: string;
  recent_vaults: string[];
}

export interface ClientInfo {
  name: string;
  node_count: number;
  open_tasks: number;
  tier: string | null;
}

export interface ImportReport {
  notes: number;
  canvases: number;
  attachments: number;
  skipped: string[];
  errors: [string, string][];
}

export interface ScoreBreakdown {
  manual: number;
  client_tier: number;
  deadline: number;
  leverage: number;
  blocked_penalty: number;
}

export interface PrioritizedTask {
  task: NodeSummary;
  effective_score: number;
  breakdown: ScoreBreakdown;
  blocked_by: string[];
  days_until_due: number | null;
}

export interface ClientPriorities {
  client: string;
  tier: string | null;
  open_tasks: number;
  top_score: number;
  tasks: PrioritizedTask[];
}

export interface TimeBlock {
  /** Local time, `YYYY-MM-DDTHH:MM`. */
  start: string;
  end: string;
  minutes: number;
  title: string;
  task: NodeSummary | null;
  gcal_event_id: string | null;
  source_id: string;
}

export interface Relation {
  type: string;
  target: string;
}

export interface TaskInput {
  id?: string;
  title?: string;
  node_type?: string;
  client?: string;
  project?: string;
  status?: string;
  priority_score?: number;
  due_date?: string;
  duration_minutes?: number;
  github_issue_url?: string;
  gcal_event_id?: string;
  tags?: string[];
  relations?: Relation[];
  body?: string;
  append?: string;
  folder?: string;
}

export interface OutlineHeading {
  level: number;
  text: string;
  line: number;
}

export interface Outline {
  node: NodeSummary;
  headings: OutlineHeading[];
  blocks: { id: string; text: string; line: number }[];
}

export interface GraphNode extends NodeSummary {
  degree: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  /** `link`, `embed` or `relation:<type>`. */
  kind: string;
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type AnnotationKind = "highlight" | "ink" | "margin_note" | "text_callout";

/** A rectangle in PDF points, origin top-left of the page. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Annotation {
  id: string;
  kind: AnnotationKind;
  /** 1-based page number. */
  page: number;
  rects?: Rect[];
  /** SVG path data in PDF points (ink). */
  path?: string;
  color?: string;
  text?: string;
  note?: string;
  ocr_text?: string;
  author?: string;
  created_at?: string;
}

export interface AnnotationLayer {
  version: number;
  asset: string;
  annotations: Annotation[];
}

export interface SavedAnnotations {
  layer: AnnotationLayer;
  markdown: string;
  /** Ids of the notes whose highlight block was rewritten. */
  updated_notes: string[];
}

export type VaultEvent =
  | { kind: "indexed"; path: string; id: string; node_type: string }
  | { kind: "removed"; path: string }
  | { kind: "scan_complete"; indexed: number; removed: number; errors: number }
  | { kind: "error"; path: string; message: string };

export const inTauri = isTauri();

export const api = {
  appInfo: () => invoke<AppInfo>("get_app_info"),
  openVault: (path: string) => invoke<AppInfo>("open_vault", { path }),
  openDemoVault: () => invoke<AppInfo>("open_demo_vault"),
  rescan: () => invoke("rescan_vault"),
  listNodes: (filter?: NodeFilter) => invoke<NodeSummary[]>("list_nodes", { filter }),
  search: (query: string, filter?: NodeFilter, mode?: SearchMode) =>
    invoke<NodeSummary[]>("search_nodes", { query, filter, mode }),
  getNode: (reference: string) => invoke<NodeDocument>("get_node", { reference }),
  saveNodeRaw: (path: string, raw: string) => invoke<string>("save_node_raw", { path, raw }),
  createNote: (title: string, folder?: string, nodeType?: string) =>
    invoke<NodeSummary>("create_note", { title, folder, nodeType }),
  listClients: () => invoke<ClientInfo[]>("list_clients"),
  clientPriorities: (client?: string | null) => invoke<ClientPriorities[]>("client_priorities", { client: client ?? null }),
  timeBlocks: (date?: string) => invoke<TimeBlock[]>("time_blocks", { date: date ?? null }),
  upsertTask: (input: TaskInput) => invoke<NodeSummary>("upsert_task", { input }),
  trashNode: (path: string) => invoke<string>("trash_node", { path }),
  restoreNode: (trashPath: string, path: string) => invoke<string | null>("restore_node", { trashPath, path }),
  noteOutline: (reference: string) => invoke<Outline>("note_outline", { reference }),
  resolveEmbed: (inner: string) => invoke<Transclusion>("resolve_embed", { inner }),
  knowledgeGraph: (client?: string | null) => invoke<KnowledgeGraph>("knowledge_graph", { client: client ?? null }),
  getAnnotations: (asset: string) => invoke<AnnotationLayer>("get_annotations", { asset }),
  saveAnnotations: (layer: AnnotationLayer) => invoke<SavedAnnotations>("save_annotations", { layer }),
  importVault: (source: string, format: "obsidian" | "onenote", dest?: string) =>
    invoke<ImportReport>("import_vault", { source, format, dest }),
};

/**
 * URL of a vault file for the webview (Tauri asset protocol). The browser
 * preview overrides it through `window.__US_ASSET_URL__`.
 */
export function assetUrl(vaultPath: string, relPath: string): string {
  const override = (globalThis as { __US_ASSET_URL__?: (p: string) => string }).__US_ASSET_URL__;
  if (override) return override(relPath);
  return convertFileSrc(`${vaultPath.replace(/\/+$/, "")}/${relPath}`);
}

export function onVaultEvent(handler: (event: VaultEvent) => void): Promise<UnlistenFn> {
  return listen<VaultEvent>("vault-event", (e) => handler(e.payload));
}

export function onMcpStatus(handler: () => void): Promise<UnlistenFn> {
  return listen("mcp-status", () => handler());
}

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return JSON.stringify(e);
}
