// Typed bridge to the Rust core (Tauri commands + events).
import "./webBridge"; // --- web --- installs the browser IPC bridge before `inTauri` is read
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { joinVaultFile } from "./platform"; // --- windows ---
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Conventions, ConventionsProposal, ConventionsState } from "./conventions"; // --- conventions/ux ---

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
  /** Frontmatter title, else the first H1, else the file name (fidelity). */
  display_title?: string;
  /** display_title plus the folder when several notes show the same title. */
  label?: string;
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
  // --- performance --- paging (lists have no silent row cap any more)
  offset?: number | null;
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
  edges: { from: string; to: string; label: string | null; directed: boolean; style?: string; drawn?: boolean }[];
  mermaid: string;
  /** The board described in Markdown for language models. */
  markdown: string;
}

export interface NodeContext {
  node: NodeSummary;
  frontmatter: Record<string, unknown>;
  body: string;
  outgoing: LinkRef[];
  backlinks: LinkRef[];
  transclusions: Transclusion[];
  unlinked_mentions: NodeSummary[];
  /** Notes about the same thing (semantic search), not already linked. */
  related?: NodeSummary[];
  open_blockers: string[];
  canvas_topology?: Topology;
  /** --- data safety --- set when the note holds likely secrets (API keys, passwords). */
  secrets_warning?: string;
}

/** --- data safety --- result of `save_node_raw`. */
export interface SaveOutcome {
  id: string;
  /** The note as it is on disk now. */
  raw: string;
  /** A change made on disk meanwhile was merged in. */
  merged: boolean;
  /** The editor's version, saved next to the note because it overlapped a change on disk. */
  conflict_copy?: string;
}

export interface NodeDocument {
  // --- vault continuity --- desktop document origin and encoding status
  vault_path?: string;
  encoding_read_only?: boolean;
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
  /** Files that could not be read as they are (see `api.indexProblems`). */
  index_problems?: number;
}

/** Something about a vault file that could not be read as-is (fidelity). */
export interface IndexProblem {
  path: string;
  kind: "frontmatter" | "encoding" | "skipped";
  message: string;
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
  // --- onboarding ---
  /** No vault chosen yet: the app shows the onboarding. */
  needs_onboarding?: boolean;
  /** The configured vault folder was not found at launch. */
  missing_vault?: string | null;
  /** The sync client or network volume the vault lives in. */
  location?: import("./vaults").SyncLocation | null;
  /** Where index and write lock live (outside the vault for synced folders). */
  state_dir?: string;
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
  /** Planned start `YYYY-MM-DD`; empty string clears it. */
  start_date?: string;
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
  // --- performance --- set when the graph was sampled to `max_nodes`
  total_nodes?: number;
  total_edges?: number;
  sampled?: boolean;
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
  /** Other strokes recognized together with this one. */
  ocr_of?: string[];
  ocr_hash?: string;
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

export type CanvasNodeType = "text" | "file" | "link" | "group" | "sticky" | "shape" | "node_card" | "ink" | "table" | "icon" | "line";
export type Side = "top" | "right" | "bottom" | "left";

/** JSON Canvas 1.0 node plus UnboundSlate extensions; unknown keys are kept. */
export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  color?: string;
  shape?: string;
  node_ref?: string;
  author?: string;
  votes?: number;
  tags?: string[];
  /** Private mode: content hidden until revealed. */
  hidden?: boolean;
  /** Ink: SVG path in node-local coordinates. */
  path?: string;
  /** Table cells, row by row; the first row is the header. */
  cells?: string[][];
  /** Icon name (see board/icons.ts). */
  icon?: string;
  /** Line: points relative to x / y. */
  points?: [number, number][];
  fromEnd?: "none" | "arrow";
  toEnd?: "none" | "arrow";
  style?: NodeStyle;
  locked?: boolean;
  /** Template a frame belongs to (read by agents). */
  template?: string;
  // --- content --- a template's faded example sticky; links to notes made from it
  prompt?: boolean;
  links?: { kind: string; id: string; path: string }[];
  [key: string]: unknown;
}

export type Dash = "solid" | "dashed" | "dotted";

export interface NodeStyle {
  stroke?: string;
  strokeWidth?: number;
  dash?: Dash;
  fill?: string;
  textColor?: string;
  fontSize?: number;
  align?: "left" | "center" | "right";
  bold?: boolean;
}

export interface EdgeStyle {
  dash?: Dash;
  width?: number;
  route?: "curved" | "straight" | "elbow";
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: Side;
  toNode: string;
  toSide?: Side;
  fromEnd?: "none" | "arrow";
  toEnd?: "none" | "arrow";
  label?: string;
  color?: string;
  style?: EdgeStyle;
  [key: string]: unknown;
}

export interface CanvasDoc {
  version: string;
  id?: string;
  title?: string;
  client?: string;
  project?: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  [key: string]: unknown;
}

export interface BoardDoc {
  path: string;
  id: string;
  canvas: CanvasDoc;
  topology: Topology;
  /** Note this board mirrors (Doc ↔ Canvas). */
  doc: string | null;
  /** --- data safety --- the other version, kept as its own board after a conflicting save. */
  conflict_copy?: string;
}

export interface Schedule {
  /** First planned day `YYYY-MM-DD`. */
  start: string;
  /** Last planned day (inclusive). */
  end: string;
  days: number;
  /** Days it can slip without delaying a deadline or the plan. */
  slack: number;
  critical: boolean;
  /** Cannot finish by its due date. */
  late: boolean;
  cycle?: boolean;
}

export interface WorkItem {
  task: NodeSummary;
  start_date: string | null;
  /** Id of the parent item. */
  parent: string | null;
  /** Ids of open items that block this one. */
  blocked_by: string[];
  /** Ids of open items this one blocks. */
  blocks: string[];
  done: boolean;
  effective_score: number;
  breakdown: ScoreBreakdown;
  days_until_due: number | null;
  schedule: Schedule | null;
  assignee: string | null;
}

export interface Capture {
  title: string;
  client: string | null;
  unknown_client: string | null;
  due_date: string | null;
  duration_minutes: number | null;
  priority_score: number | null;
  tags: string[];
  path: string;
  warnings: string[];
}

export interface RepoMapping {
  /** `owner/name` */
  repo: string;
  client?: string | null;
  project?: string | null;
  folder?: string | null;
}

export interface GithubStatus {
  has_token: boolean;
  repos: RepoMapping[];
  last_sync: Record<string, string>;
  interval_minutes: number;
}

export interface SyncReport {
  created: string[];
  updated: string[];
  pushed: string[];
  conflicts: string[];
  errors: string[];
}

export type VaultEvent =
  | { kind: "indexed"; path: string; id: string; node_type: string }
  | { kind: "removed"; path: string }
  | { kind: "scan_complete"; indexed: number; removed: number; errors: number }
  // --- performance --- about twice a second while a full scan runs
  | { kind: "scan_progress"; done: number; total: number; indexed: number }
  | { kind: "error"; path: string; message: string }
  | { kind: "agent_activity"; id: string; summary: string; undone: boolean };

export interface AgentFile {
  path: string;
  change: "created" | "modified" | "removed";
  changed_since: boolean;
}

/** One logged agent change (`.unboundslate/agent-log.jsonl`). */
export interface AgentAction {
  id: string;
  at: string;
  tool: string;
  agent: string | null;
  summary: string;
  files: AgentFile[];
  undone_at: string | null;
  undoable: boolean;
  // --- agent tooling --- review inbox
  /** When a person accepted the change. */
  reviewed_at?: string | null;
  /** A file edited outside the tools while an agent session was active. */
  external?: boolean;
  /** The content before was rebuilt from the index and not verified. */
  approximate?: boolean;
}

/** Before and after of one file of a logged change. */
export interface FileDiff {
  path: string;
  change: "created" | "modified" | "removed";
  before: string | null;
  after: string | null;
  diff: string;
  changed_since: boolean;
  approximate: boolean;
}

export interface ReviewFilter {
  agent?: string | null;
  tool?: string | null;
  path?: string | null;
  state?: "unreviewed" | "reviewed" | "undone" | "all" | null;
  limit?: number | null;
}

/** A token for one agent that may only write some folders. */
export interface ScopedToken {
  name: string;
  token: string;
  write: string[];
  read_only: boolean;
  created: string;
}

export interface AgentsConfig {
  tokens: ScopedToken[];
  obsidian_canvas_writes: boolean;
  external_capture: "session" | "always" | "off";
}

export interface DbProperty {
  key: string;
  name: string;
  type: "text" | "number" | "select" | "multi_select" | "date" | "checkbox" | "url" | "email" | "person" | "relation" | "formula" | "rollup" | "files";
  options?: string[];
  formula?: string;
  relation?: string;
  target?: string;
  function?: string;
  format?: string;
  /** Relation: target database and its mirroring property (two-way). */
  database?: string;
  inverse?: string;
}

export interface DbFilter {
  key: string;
  op: string;
  value?: unknown;
}

export interface DbView {
  name: string;
  kind: "table" | "board" | "gallery" | "list" | "calendar" | "timeline";
  filter?: DbFilter[];
  sort?: { key: string; desc?: boolean }[];
  group_by?: string;
  columns?: string[];
  /** Calendar / timeline: start date property, timeline end date property. */
  date_by?: string;
  end_by?: string;
}

export interface DatabaseDef {
  source: { folder?: string; type?: string; client?: string; tag?: string; work?: boolean };
  properties: DbProperty[];
  views: DbView[];
}

export interface DbRow {
  checkbox?: CheckboxRef;
  id: string;
  path: string;
  title: string;
  values: Record<string, unknown>;
  checklist: [number, number] | null;
  cover: string | null;
}

export interface DatabaseResult {
  database: NodeSummary;
  def: DatabaseDef;
  view: DbView;
  rows: DbRow[];
  groups: { value: string | null; rows: number[] }[];
  markdown: string;
  errors: Record<string, string>;
}

export interface SemanticStatus {
  available: boolean;
  installed: boolean;
  active: boolean;
  busy: boolean;
  model: string;
  download_mb: number;
  embedded: number;
  total: number;
  error: string | null;
}

export const inTauri = isTauri();

export const api = {
  appInfo: () => invoke<AppInfo>("get_app_info"),
  openVault: (path: string) => invoke<AppInfo>("open_vault", { path }),
  openDemoVault: () => invoke<AppInfo>("open_demo_vault"),
  rescan: () => invoke("rescan_vault"),
  listNodes: (filter?: NodeFilter) => invoke<NodeSummary[]>("list_nodes", { filter }),
  // --- performance --- every matching node (pages of 100,000: one sorted query per page)
  listAllNodes: async (filter?: NodeFilter) => {
    const page = 100000;
    const all: NodeSummary[] = [];
    for (let offset = 0; ; offset += page) {
      const rows = await invoke<NodeSummary[]>("list_nodes", { filter: { ...filter, limit: page, offset } });
      all.push(...rows);
      if (rows.length < page) return all;
    }
  },
  /** Notes related by meaning (semantic search); loaded after the note itself. */
  relatedNodes: (reference: string, limit?: number) => invoke<NodeSummary[]>("related_nodes", { reference, limit: limit ?? null }),
  search: (query: string, filter?: NodeFilter, mode?: SearchMode) =>
    invoke<NodeSummary[]>("search_nodes", { query, filter, mode }),
  getNode: (reference: string) => invoke<NodeDocument>("get_node", { reference }),
  // --- data safety --- `base`: the text the editor started from; a change on disk meanwhile is merged or kept as a conflict copy.
  saveNodeRaw: (path: string, raw: string, base?: string, vault?: string) => invoke<SaveOutcome>("save_node_raw", { path, raw, base: base ?? null, vault: vault ?? null }),
  createNote: (title: string, folder?: string, nodeType?: string) =>
    invoke<NodeSummary>("create_note", { title, folder, nodeType }),
  listClients: () => invoke<ClientInfo[]>("list_clients"),
  clientPriorities: (client?: string | null) => invoke<ClientPriorities[]>("client_priorities", { client: client ?? null }),
  timeBlocks: (date?: string) => invoke<TimeBlock[]>("time_blocks", { date: date ?? null }),
  upsertTask: (input: TaskInput) => invoke<NodeSummary>("upsert_task", { input }),
  trashNode: (path: string) => invoke<string>("trash_node", { path }),
  restoreNode: (trashPath: string, path: string) => invoke<string | null>("restore_node", { trashPath, path }),
  getBoard: (reference: string) => invoke<BoardDoc>("get_board", { reference }),
  saveBoard: (path: string, canvas: CanvasDoc, base?: CanvasDoc) => invoke<BoardDoc>("save_board", { path, canvas, base: base ?? null }),
  createBoard: (title: string, client?: string | null) => invoke<BoardDoc>("create_board", { title, client: client ?? null }),
  docBoard: (note: string) => invoke<BoardDoc>("doc_board", { note }),
  cardToDoc: (path: string, nodeId: string) => invoke<BoardDoc>("card_to_doc", { path, nodeId }),
  workItems: (client?: string | null) => invoke<WorkItem[]>("work_items", { client: client ?? null }),
  parseCapture: (text: string, scope?: string | null) => invoke<Capture>("parse_capture", { text, scope: scope ?? null }),
  captureTask: (text: string, scope?: string | null) => invoke<NodeSummary>("capture_task", { text, scope: scope ?? null }),
  openCapture: () => invoke("open_capture"),
  githubStatus: () => invoke<GithubStatus>("github_status"),
  githubSetToken: (token: string) => invoke<string | null>("github_set_token", { token }),
  githubSaveRepos: (repos: RepoMapping[]) => invoke("github_save_repos", { repos }),
  githubSync: () => invoke<SyncReport>("github_sync"),
  noteOutline: (reference: string) => invoke<Outline>("note_outline", { reference }),
  resolveEmbed: (inner: string) => invoke<Transclusion>("resolve_embed", { inner }),
  knowledgeGraph: (client?: string | null, maxNodes?: number) =>
    invoke<KnowledgeGraph>("knowledge_graph", { client: client ?? null, maxNodes: maxNodes ?? null }),
  getAnnotations: (asset: string) => invoke<AnnotationLayer>("get_annotations", { asset }),
  saveAnnotations: (layer: AnnotationLayer, base?: AnnotationLayer | null) => invoke<SavedAnnotations>("save_annotations", { layer, base: base ?? null }),
  importVault: (source: string, format: "obsidian" | "onenote", dest?: string) =>
    invoke<ImportReport>("import_vault", { source, format, dest }),
  agentActivity: (limit?: number) => invoke<AgentAction[]>("agent_activity", { limit: limit ?? null }),
  undoAgentAction: (id: string, force?: boolean) => invoke<AgentAction>("undo_agent_action", { id, force: force ?? null }),
  linkMention: (source: string, target: string) => invoke<NodeSummary | null>("link_mention", { source, target }),
  semanticStatus: () => invoke<SemanticStatus>("semantic_status"),
  importAsset: (path: string) => invoke<string>("import_asset", { path }),
  queryDatabase: (database: string, view?: string | null) => invoke<DatabaseResult>("query_database", { database, view: view ?? null }),
  saveDatabaseDef: (database: string, def: DatabaseDef) => invoke<NodeSummary>("save_database_def", { database, def }),
  setRowValues: (database: string, row: string, values: Record<string, unknown>) => invoke<NodeSummary>("set_row_values", { database, row, values }),
  addRow: (database: string, title: string, values?: Record<string, unknown>) => invoke<NodeSummary>("add_row", { database, title, values: values ?? null }),
  updateFields: (reference: string, fields: Record<string, unknown>) => invoke<NodeSummary | null>("update_fields", { reference, fields }),
  listTemplates: () => invoke<NodeSummary[]>("list_templates"),
  indexProblems: () => invoke<IndexProblem[]>("index_problems"),
  createFromTemplate: (template: string, title: string, client?: string | null) => invoke<NodeSummary>("create_from_template", { template, title, client: client ?? null }),
  createDatabase: (title: string, folder?: string | null, client?: string | null) => invoke<NodeSummary>("create_database", { title, folder: folder ?? null, client: client ?? null }),
  saveAssetBytes: (name: string, data: string) => invoke<string>("save_asset_bytes", { name, data }),
  installSemanticModel: () => invoke<SemanticStatus>("install_semantic_model"),
  // --- canvas (Mural) ---
  getDisplayName: () => invoke<string>("get_display_name"),
  setDisplayName: (name: string) => invoke<string>("set_display_name", { name }),
  writeExportFile: (path: string, data: string, base64: boolean) => invoke<void>("write_export_file", { path, data, base64 }),
  exportBoardPdf: (path: string, pages: string[]) => invoke<void>("export_board_pdf", { path, pages }),
  // --- canvas-mermaid --- flowchart text in and out
  parseBoardMermaid: (source: string) => invoke<CanvasDoc>("parse_board_mermaid", { source }),
  exportBoardMermaid: (canvas: CanvasDoc) => invoke<string>("export_board_mermaid", { canvas }),
  // --- pages (Notion/OneNote) ---
  databaseRow: (note: string) =>
    invoke<{ database: NodeSummary; def: DatabaseDef; row: DbRow; errors: Record<string, string> } | null>("database_row", { note }),
  moveNote: (reference: string, folder: string) => invoke<{ node: NodeSummary; from: string; updated: string[] }>("move_note", { reference, folder }),
  getFolds: (note: string) => invoke<string[]>("get_folds", { note }),
  setFolds: (note: string, keys: string[]) => invoke<null>("set_folds", { note, keys }),
  templateBody: (template: string, title: string, client?: string | null) => invoke<string>("template_body", { template, title, client: client ?? null }),
  // --- import ---
  importPreview: (format: ImportFormat, source: string, dest?: string | null, options?: ImportOptions) =>
    invoke<ImportPreview>("import_preview", { format, source, dest: dest || null, options: options ?? null }),
  importRun: (format: ImportFormat, source: string, dest?: string | null, options?: ImportOptions) =>
    invoke<ImportRunReport>("import_run", { format, source, dest: dest || null, options: options ?? null }),
  importUndo: (paths: string[]) => invoke<number>("import_undo", { paths }),
};

/**
 * URL of a vault file for the webview (Tauri asset protocol). The browser
 * preview overrides it through `window.__US_ASSET_URL__`.
 */
export function assetUrl(vaultPath: string, relPath: string): string {
  const override = (globalThis as { __US_ASSET_URL__?: (p: string) => string }).__US_ASSET_URL__;
  if (override) return override(relPath);
  return convertFileSrc(joinVaultFile(vaultPath, relPath)); // --- windows --- `C:\Vault\assets\x.png` there
}

export function onVaultEvent(handler: (event: VaultEvent) => void): Promise<UnlistenFn> {
  return listen<VaultEvent>("vault-event", (e) => handler(e.payload));
}

/** Handwriting on `asset` was recognized in the background. */
export function onHandwriting(handler: (asset: string) => void): Promise<UnlistenFn> {
  return listen<string>("handwriting", (e) => handler(e.payload));
}

export function onMcpStatus(handler: () => void): Promise<UnlistenFn> {
  return listen("mcp-status", () => handler());
}

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return JSON.stringify(e);
}

// --- work (Trello/Jira) ---
// Cards, checklists, recurrence, automation rules and GitHub issue creation.
// The interfaces below merge into WorkItem and TaskInput above.

export interface PullRef {
  number: number;
  title: string;
  /** `open`, `merged` or `closed` (closed without merging). */
  state: string;
  url: string;
}

export interface WorkItem {
  story_points?: number | null;
  /** Checked / total `- [ ]` items in the body. */
  checklist?: { done: number; total: number } | null;
  /** Vault path of the first image embedded in the body. */
  cover?: string | null;
  repeat?: string | null;
  milestone?: boolean;
  github_prs?: PullRef[];
  /** Scalar frontmatter values (board columns by any key). */
  fields?: Record<string, string | number | boolean>;
}

export interface TaskInput {
  /** Number ≥ 0; a negative value clears it. */
  story_points?: number;
  /** `every 2 weeks`, `monthly on 1`, `after completion 3 days`; empty string clears it. */
  repeat?: string;
}

export interface ChecklistItem {
  index: number;
  text: string;
  done: boolean;
  line: number;
}

export type ChecklistOp =
  | { op: "toggle"; index: number }
  | { op: "add"; text: string }
  | { op: "rename"; index: number; text: string }
  | { op: "remove"; index: number };

export interface ChecklistEdit {
  task: NodeSummary;
  items: ChecklistItem[];
  /** Body before the edit, for Undo. */
  before: string;
}

export interface RepeatPreview {
  ok: boolean;
  description: string | null;
  completion_based: boolean;
  next_due: string | null;
  error: string | null;
}

export type AutomationTrigger =
  | { kind: "status_changed"; to?: string | null }
  | { kind: "task_created" }
  | { kind: "due_passed" }
  | { kind: "pr_merged" }
  | { kind: "issue_closed" };

export type AutomationAction =
  | { kind: "set_status"; value: string }
  | { kind: "set_field"; field: string; value: unknown }
  | { kind: "add_tag"; value: string }
  | { kind: "move_to_folder"; folder: string }
  | { kind: "create_from_template"; template: string; title?: string | null }
  | { kind: "append_checklist"; text: string };

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: { client?: string | null; tag?: string | null; type?: string | null };
  actions: AutomationAction[];
}

export interface AutomationRun {
  at: string;
  rule_id: string;
  rule: string;
  node_id: string;
  node_title: string;
  trigger: string;
  summary: string;
  /** Agent-log entry; undo with `undoAgentAction`. */
  action_id: string | null;
  error: string | null;
}

// --- agent tooling ---
export const reviewApi = {
  reviewActions: (filter: ReviewFilter) => invoke<AgentAction[]>("review_actions", { filter }),
  agentActionDiff: (id: string) => invoke<FileDiff[]>("agent_action_diff", { id }),
  markReviewed: (ids: string[], reviewed = true) => invoke<AgentAction[]>("mark_reviewed", { ids, reviewed }),
  agentSettings: () => invoke<AgentsConfig>("agent_settings"),
  saveAgentSettings: (obsidianCanvasWrites: boolean, externalCapture: AgentsConfig["external_capture"]) =>
    invoke<AgentsConfig>("save_agent_settings", { obsidianCanvasWrites, externalCapture }),
  createAgentToken: (name: string, write: string[], readOnly: boolean) => invoke<ScopedToken>("create_agent_token", { name, write, readOnly }),
  deleteAgentToken: (token: string) => invoke<boolean>("delete_agent_token", { token }),
};

export const workApi = {
  checklistItems: (reference: string) => invoke<ChecklistItem[]>("checklist_items", { reference }),
  checklistEdit: (reference: string, op: ChecklistOp) => invoke<ChecklistEdit>("checklist_edit", { reference, op }),
  parseRepeat: (rule: string, due?: string | null) => invoke<RepeatPreview>("parse_repeat", { rule, due: due ?? null }),
  listAutomations: () => invoke<{ rules: AutomationRule[] }>("list_automations"),
  saveAutomation: (rule: AutomationRule) => invoke<AutomationRule>("save_automation", { rule }),
  deleteAutomation: (id: string) => invoke<AutomationRule>("delete_automation", { id }),
  automationRuns: (limit?: number) => invoke<AutomationRun[]>("automation_runs", { limit: limit ?? null }),
  githubCreateIssue: (reference: string, repo?: string | null) => invoke<NodeSummary>("github_create_issue", { reference, repo: repo ?? null }),
};
// --- import ---
export type ImportFormat = "trello" | "jira" | "miro" | "mural" | "ics" | "notion" | "obsidian" | "onenote";

export interface ImportOptions {
  /** Miro / Mural: scale positions and sizes. */
  scale?: number | null;
  /** ICS: expand recurring events between these days (YYYY-MM-DD). */
  window_start?: string | null;
  window_end?: string | null;
}

export interface ImportPreview {
  format: string;
  source: string;
  dest: string;
  /** Files by kind: note, task, database, row, event, canvas, asset. */
  counts: Record<string, number>;
  files: { path: string; kind: string; title: string; conflict: boolean }[];
  conflicts: number;
  warnings: string[];
  /** The first note or board as it will be written. */
  sample: string | null;
}

/** Report of `import_run`; `created` (for Undo) and `warnings` are set by the plan-based importers. */
export type ImportRunReport = ImportReport & { created?: string[]; warnings?: string[] };

// --- conventions/ux ---
// Vault conventions, checkbox tasks (`- [ ]` lines in notes) and page renames.

/** Where a checkbox task lives (`task.node_type === "checkbox"`, id `cb:<note>:<line>`). */
export interface CheckboxRef {
  note_id: string;
  note_title: string;
  note_path: string;
  /** 1-based line in the note body. */
  line: number;
  /** The line as written. */
  text: string;
}

export interface PrioritizedTask {
  checkbox?: CheckboxRef | null;
}

export interface WorkItem {
  checkbox?: CheckboxRef | null;
}

export interface CheckboxChange {
  id: string;
  path: string;
  done: boolean;
  changed: boolean;
  line_before: string;
  line_after: string;
}

export interface RenameResult {
  node: NodeSummary;
  from: string;
  to: string;
  updated: string[];
}

export const isCheckbox = (t: { node_type: string; id: string }) => t.node_type === "checkbox" || t.id.startsWith("cb:");

/** The note a checkbox task id points into (`cb:<note>:<line>` → `<note>`). */
export function checkboxNote(id: string): string | null {
  const m = /^cb:(.+):(\d+)$/.exec(id);
  return m ? m[1] : null;
}

export const conventionsApi = {
  get: () => invoke<ConventionsState>("get_conventions"),
  detect: () => invoke<ConventionsProposal>("detect_conventions"),
  save: (conventions: Conventions) => invoke<ConventionsState>("save_conventions", { conventions }),
  setCheckbox: (id: string, done: boolean, expect?: string | null) => invoke<CheckboxChange>("set_checkbox", { id, done, expect: expect ?? null }),
  renameNote: (reference: string, title: string) => invoke<RenameResult>("rename_note", { reference, title }),
};
