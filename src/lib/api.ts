// Typed bridge to the Rust core (Tauri commands + events).
import { invoke, isTauri } from "@tauri-apps/api/core";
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
  importVault: (source: string, format: "obsidian" | "onenote", dest?: string) =>
    invoke<ImportReport>("import_vault", { source, format, dest }),
};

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
