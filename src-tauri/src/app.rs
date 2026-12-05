//! Tauri desktop shell: owns the open vault, the file watcher and the
//! embedded MCP/REST server, and exposes the core engine to the React UI
//! through typed commands and `vault-event` events.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::config::{self, AppConfig};
use crate::core::agent::{ActionView, LinkInput};
use crate::core::database::{DatabaseDef, DatabaseResult};
use crate::core::annotations::AnnotationLayer;
use crate::core::import::{self, ImportReport};
use crate::core::index::{ClientInfo, IndexStats, NodeFilter, NodeSummary, SearchMode};
use crate::core::board::BoardDoc;
use crate::core::canvas::Canvas;
use crate::core::capture::Capture;
use crate::core::github::{self as gh, RepoMapping, SyncReport};
use crate::core::knowledge::{KnowledgeGraph, Outline, SavedAnnotations};
use crate::core::work::WorkItem;
use crate::core::node::NodeType;
use crate::core::priority::{self, ClientPriorities};
use crate::core::schedule::{self, TimeBlock};
use crate::core::vault::{NodeContext, TaskInput, Transclusion};
use crate::core::watcher::VaultWatcher;
use crate::core::{demo, CoreError, Vault};
use crate::mcp::protocol::SharedVault;
use crate::mcp::{self, HttpConfig, McpServer};
use crate::semantic::SemanticStatus;

type CmdResult<T> = Result<T, CoreError>;

// --- calendar ---
#[path = "app_calendar.rs"]
mod calendar;
// --- conventions/ux ---
#[path = "app_conventions.rs"]
mod conventions;
// --- onboarding ---
#[path = "app_onboarding.rs"]
mod onboarding;
// --- vault continuity --- folder-compatible reviews and page navigation
#[path = "app_continuity.rs"]
mod continuity;
// --- github sync ---
#[path = "app_gitsync.rs"]
mod gitsync;
// --- engine --- board rendering benchmark (debug builds)
#[path = "app_bench.rs"]
mod bench;
// --- editor ---
#[path = "app_editor.rs"]
mod editor;
// --- history ---
#[path = "app_history.rs"]
mod history;
// --- C2-work --- Board v4 settings and saved views
#[path = "app_work.rs"]
mod work_board;
// --- content --- templates, layout and AI board actions
#[path = "app_board_ai.rs"]
mod board_ai;
// --- windows --- platform capabilities for the UI
#[path = "app_platform.rs"]
mod platform_cmd;
// --- web --- `unboundslate-cli serve`: the UI in a browser
#[path = "app_web.rs"]
pub mod web;

pub struct SlateState {
    vault: SharedVault,
    watcher: Mutex<Option<VaultWatcher>>,
    config: Mutex<AppConfig>,
    mcp_status: Mutex<McpStatus>,
    /// Bumped on every vault switch so old event forwarders stop.
    generation: Mutex<u64>,
    /// One GitHub sync at a time (manual and background).
    github_lock: Mutex<()>,
    // --- onboarding ---
    /// No vault is open yet; the shared vault is an empty placeholder.
    needs_onboarding: std::sync::atomic::AtomicBool,
    missing_vault: Mutex<Option<PathBuf>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct McpStatus {
    pub running: bool,
    pub url: Option<String>,
    pub sse_url: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppInfo {
    pub version: String,
    pub vault_path: String,
    pub vault_name: String,
    pub is_demo: bool,
    pub stats: IndexStats,
    pub mcp: McpStatus,
    pub api_token: String,
    pub stdio_command: String,
    pub recent_vaults: Vec<String>,
    // --- onboarding ---
    /// No vault chosen yet (fresh install, or the chosen folder is gone): show the onboarding.
    pub needs_onboarding: bool,
    /// The configured vault folder that was not found at launch.
    pub missing_vault: Option<String>,
    /// The sync client or network volume the vault lives in.
    pub location: Option<crate::core::cloud::SyncLocation>,
    /// Where the index and the write lock live.
    pub state_dir: String,
}

impl SlateState {
    fn vault(&self) -> Arc<Vault> {
        self.vault.read().unwrap_or_else(|p| p.into_inner()).clone()
    }
}

/// Open a vault, index it and start watching. Event forwarding runs on a
/// background thread so the UI starts immediately.
fn activate_vault(app: &AppHandle, path: PathBuf) -> CmdResult<Arc<Vault>> {
    let vault = Vault::open(&path)?;
    if let Err(e) = app.asset_protocol_scope().allow_directory(vault.root(), true) {
        tracing::warn!("asset scope: {e}");
    }
    let state = app.state::<SlateState>();
    let generation = {
        let mut g = state.generation.lock().unwrap_or_else(|p| p.into_inner());
        *g += 1;
        *g
    };
    *state.vault.write().unwrap_or_else(|p| p.into_inner()) = vault.clone();
    // Forward vault events to the webview.
    let mut rx = vault.subscribe();
    let handle = app.clone();
    std::thread::spawn(move || loop {
        match rx.blocking_recv() {
            Ok(ev) => {
                let current = *handle.state::<SlateState>().generation.lock().unwrap_or_else(|p| p.into_inner());
                if current != generation {
                    break;
                }
                let _ = handle.emit("vault-event", &ev);
            }
            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
            Err(_) => break,
        }
    });
    vault.set_recognizer(crate::core::ocr::system());
    let scan_vault = vault.clone();
    vault.index.scan_queued(); // --- performance --- progress is "running" from the first request
    std::thread::spawn(move || {
        if let Err(e) = scan_vault.full_scan() {
            tracing::error!("scan failed: {e}");
        }
        scan_vault.recognize_all_handwriting();
    });
    crate::semantic::attach_if_installed(vault.clone());
    let watcher = VaultWatcher::start(vault.clone()).map_err(|e| tracing::warn!("watcher: {e}")).ok();
    *state.watcher.lock().unwrap_or_else(|p| p.into_inner()) = watcher;
    let mut cfg = state.config.lock().unwrap_or_else(|p| p.into_inner());
    cfg.remember_vault(vault.root().to_path_buf());
    let _ = cfg.save();
    drop(cfg);
    // --- onboarding --- the first real vault also starts the agent server
    state.needs_onboarding.store(false, std::sync::atomic::Ordering::SeqCst);
    *state.missing_vault.lock().unwrap_or_else(|p| p.into_inner()) = None;
    start_mcp(app);
    Ok(vault)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn get_app_info(state: State<'_, SlateState>) -> CmdResult<AppInfo> {
    let vault = state.vault();
    let cfg = state.config.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "unboundslate".into());
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        vault_path: vault.root().display().to_string(),
        vault_name: vault.root().file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        is_demo: vault.root() == crate::core::platform::canonicalize(&config::default_demo_vault()).unwrap_or_default(), // --- windows ---
        stats: vault.index.stats()?,
        mcp: state.mcp_status.lock().unwrap_or_else(|p| p.into_inner()).clone(),
        api_token: cfg.api_token.clone(),
        stdio_command: format!("{exe} mcp --vault \"{}\"", vault.root().display()),
        recent_vaults: cfg.recent_vaults.iter().map(|p| p.display().to_string()).collect(),
        // --- onboarding ---
        needs_onboarding: state.needs_onboarding.load(std::sync::atomic::Ordering::SeqCst),
        missing_vault: state.missing_vault.lock().unwrap_or_else(|p| p.into_inner()).as_ref().map(|p| p.display().to_string()),
        location: vault.sync_location().cloned(),
        state_dir: vault.state_dir().display().to_string(),
    })
}

#[tauri::command(async)] // --- performance --- off the main thread
fn open_vault(app: AppHandle, path: String) -> CmdResult<AppInfo> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(CoreError::NotFound(format!("folder {path}")));
    }
    activate_vault(&app, p)?;
    get_app_info(app.state())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn open_demo_vault(app: AppHandle) -> CmdResult<AppInfo> {
    let path = config::default_demo_vault();
    demo::write_demo_vault(&path)?;
    activate_vault(&app, path)?;
    get_app_info(app.state())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn rescan_vault(state: State<'_, SlateState>) -> CmdResult<crate::core::vault::ScanReport> {
    // --- performance --- the manual rescan also re-reads files whose mtime and size look unchanged
    state.vault().full_scan_verified()
}

// --- performance ---
/// Progress of the running (or last) full scan.
#[tauri::command(async)] // --- performance --- off the main thread
fn scan_state(state: State<'_, SlateState>) -> CmdResult<crate::core::index::ScanState> {
    Ok(state.vault().index.scan_state())
}

/// Notes related by meaning (semantic search), loaded after the note itself.
#[tauri::command(async)] // --- performance --- off the main thread
fn related_nodes(state: State<'_, SlateState>, reference: String, limit: Option<usize>) -> CmdResult<Vec<NodeSummary>> {
    state.vault().related_to(&reference, limit.unwrap_or(6).clamp(1, 50))
}

#[tauri::command(async)] // --- performance --- off the main thread
fn list_nodes(state: State<'_, SlateState>, filter: Option<NodeFilter>) -> CmdResult<Vec<NodeSummary>> {
    state.vault().index.list(&filter.unwrap_or_default())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn search_nodes(
    state: State<'_, SlateState>,
    query: String,
    filter: Option<NodeFilter>,
    mode: Option<SearchMode>,
) -> CmdResult<Vec<NodeSummary>> {
    state.vault().index.search(&query, &filter.unwrap_or_default(), mode.unwrap_or_default())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeDocument {
    pub context: NodeContext,
    /// Raw file text (frontmatter + body) for Markdown nodes.
    pub raw: Option<String>,
    // --- vault continuity --- bind delayed saves to the document's source vault.
    pub vault_path: std::path::PathBuf,
    pub encoding_read_only: bool,
}

#[tauri::command(async)] // --- performance --- off the main thread
fn get_node(state: State<'_, SlateState>, reference: String) -> CmdResult<NodeDocument> {
    let vault = state.vault();
    let mut context = vault.node_context(&reference)?;
    // --- vault continuity --- render text attachments only when a person opens them.
    if context.node.kind == "asset" && context.node.node_type == "file" {
        context.body = crate::core::assets::text_preview(&vault.abs_path(&context.node.path)?).unwrap_or_default();
    }
    let (raw, encoding_read_only) = if context.node.kind == "markdown" {
        // --- vault continuity --- the reader and the index decode the same on-disk text.
        let (text, lossy) = crate::core::note_encoding::for_display(std::fs::read(vault.abs_path(&context.node.path)?)?);
        (Some(text), lossy)
    } else {
        (None, false)
    };
    Ok(NodeDocument { context, raw, encoding_read_only, vault_path: vault.root().to_path_buf() })
}

/// Save raw Markdown (frontmatter + body) to a node's file. The text is
/// validated first so a typo in YAML never corrupts the index.
// --- data safety --- `base` is the text the editor started from: a change
// made on disk meanwhile is merged, or kept with the editor's version next
// to it as a conflict copy (see core/safe_save.rs). Never overwritten.
#[tauri::command(async)] // --- performance --- off the main thread
fn save_node_raw(state: State<'_, SlateState>, path: String, raw: String, base: Option<String>, vault: Option<String>) -> CmdResult<crate::core::safe_save::SaveOutcome> {
    // --- fidelity --- the save verifies disk content and preserves its encoding.
    let active = state.vault();
    if vault.as_deref().is_some_and(|expected| active.root() != std::path::Path::new(expected)) {
        return Err(CoreError::Conflict("The vault changed before this page could be saved.".into()));
    }
    active.save_note_text(&path, &raw, base.as_deref())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn create_note(state: State<'_, SlateState>, title: String, folder: Option<String>, node_type: Option<String>) -> CmdResult<NodeSummary> {
    let vault = state.vault();
    let kind: NodeType = node_type.as_deref().unwrap_or("note").parse().unwrap_or_default();
    let (id, _) = vault.create_note(&title, folder.as_deref().unwrap_or("notes"), kind, "")?;
    vault.index.get_summary(&id)?.ok_or(CoreError::NotFound(id))
}

#[tauri::command(async)] // --- performance --- off the main thread
fn upsert_task(state: State<'_, SlateState>, input: TaskInput) -> CmdResult<NodeSummary> {
    state.vault().upsert_task(input)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn list_clients(state: State<'_, SlateState>) -> CmdResult<Vec<ClientInfo>> {
    // --- conventions/ux --- open counts include checkbox tasks
    state.vault().clients()
}

#[tauri::command(async)] // --- performance --- off the main thread
fn client_priorities(state: State<'_, SlateState>, client: Option<String>) -> CmdResult<Vec<ClientPriorities>> {
    priority::client_priorities(&state.vault(), client.as_deref(), 50, None)
}

/// Time blocks for one day (`YYYY-MM-DD`, default: today).
#[tauri::command(async)] // --- performance --- off the main thread
fn time_blocks(state: State<'_, SlateState>, date: Option<String>) -> CmdResult<Vec<TimeBlock>> {
    let day = match date {
        Some(d) => chrono::NaiveDate::parse_from_str(&d, "%Y-%m-%d").map_err(|e| CoreError::Invalid(format!("date `{d}`: {e}")))?,
        None => chrono::Local::now().date_naive(),
    };
    schedule::blocks_for(&state.vault(), day)
}

/// Move a node's file to the vault trash (used by Undo). Returns the trash path.
#[tauri::command(async)] // --- performance --- off the main thread
fn trash_node(state: State<'_, SlateState>, path: String) -> CmdResult<String> {
    state.vault().trash_file(&path)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn restore_node(state: State<'_, SlateState>, trash_path: String, path: String) -> CmdResult<Option<String>> {
    state.vault().restore_file(&trash_path, &path)
}

/// A board as written on disk, with its topology (interactive canvas).
#[tauri::command(async)] // --- performance --- off the main thread
fn get_board(state: State<'_, SlateState>, reference: String) -> CmdResult<BoardDoc> {
    state.vault().board(&reference)
}

/// Save a board (validated); returns it with a fresh topology.
// --- data safety --- with `base` (the board as loaded), a change on disk is merged per node.
#[tauri::command(async)] // --- performance --- off the main thread
fn save_board(state: State<'_, SlateState>, path: String, canvas: Canvas, base: Option<Canvas>) -> CmdResult<BoardDoc> {
    state.vault().save_board_checked(&path, &canvas, base.as_ref())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn create_board(state: State<'_, SlateState>, title: String, folder: Option<String>, client: Option<String>) -> CmdResult<BoardDoc> {
    let folder = folder.unwrap_or_else(|| match &client {
        Some(c) => format!("clients/{}", crate::core::vault::slugify(c)),
        None => "boards".into(),
    });
    state.vault().create_board(&title, &folder, client.as_deref())
}

/// Doc → Canvas: the board mirroring a note (created on first use).
#[tauri::command(async)] // --- performance --- off the main thread
fn doc_board(state: State<'_, SlateState>, note: String) -> CmdResult<BoardDoc> {
    state.vault().doc_board(&note)
}

/// Canvas → Doc: move a card into the linked note.
#[tauri::command(async)] // --- performance --- off the main thread
fn card_to_doc(state: State<'_, SlateState>, path: String, node_id: String) -> CmdResult<BoardDoc> {
    state.vault().card_to_doc(&path, &node_id)
}

/// Tasks, stories and epics with hierarchy, dependencies, priority and a
/// critical-path schedule (Work views).
#[tauri::command(async)] // --- performance --- off the main thread
fn work_items(state: State<'_, SlateState>, client: Option<String>) -> CmdResult<Vec<WorkItem>> {
    state.vault().work_items(client.as_deref(), None)
}

/// Parse a quick-capture sentence without writing anything.
#[tauri::command(async)] // --- performance --- off the main thread
fn parse_capture(state: State<'_, SlateState>, text: String, scope: Option<String>) -> CmdResult<Capture> {
    state.vault().parse_capture(&text, scope.as_deref(), chrono::Local::now().naive_local())
}

/// Parse a quick-capture sentence and create the task.
#[tauri::command(async)] // --- performance --- off the main thread
fn capture_task(state: State<'_, SlateState>, text: String, scope: Option<String>) -> CmdResult<NodeSummary> {
    Ok(state.vault().capture_task(&text, scope.as_deref(), chrono::Local::now().naive_local())?.1)
}

/// State of the local semantic model and of the passage index.
#[tauri::command(async)] // --- performance --- off the main thread
fn semantic_status(state: State<'_, SlateState>) -> CmdResult<SemanticStatus> {
    Ok(crate::semantic::status(&state.vault()))
}

/// Download (once) and switch on the local semantic model.
#[tauri::command]
async fn install_semantic_model(app: AppHandle) -> CmdResult<SemanticStatus> {
    let vault = app.state::<SlateState>().vault();
    let result = tauri::async_runtime::spawn_blocking(move || crate::semantic::install(&vault))
        .await
        .map_err(|e| CoreError::Invalid(e.to_string()))?;
    let _ = app.emit("semantic-status", ());
    result.map_err(CoreError::Invalid)
}

/// Copy an image or PDF from disk into the vault's `assets/` (canvas image tool, drag and drop).
#[tauri::command(async)] // --- performance --- off the main thread
fn import_asset(state: State<'_, SlateState>, path: String) -> CmdResult<String> {
    let bytes = std::fs::read(&path)?;
    state.vault().add_asset(&path, &bytes)
}

/// Store pasted image bytes (base64) in the vault's `assets/`.
#[tauri::command(async)] // --- performance --- off the main thread
fn save_asset_bytes(state: State<'_, SlateState>, name: String, data: String) -> CmdResult<String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| CoreError::Invalid(format!("not base64: {e}")))?;
    state.vault().add_asset(&name, &bytes)
}

/// A database view with computed rows (Knowledge database view).
#[tauri::command(async)] // --- performance --- off the main thread
fn query_database(state: State<'_, SlateState>, database: String, view: Option<String>) -> CmdResult<DatabaseResult> {
    state.vault().query_database(&database, view.as_deref(), &[], None)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn save_database_def(state: State<'_, SlateState>, database: String, def: DatabaseDef) -> CmdResult<NodeSummary> {
    state.vault().save_database_def(&database, &def)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn set_row_values(state: State<'_, SlateState>, database: String, row: String, values: serde_json::Map<String, serde_json::Value>) -> CmdResult<NodeSummary> {
    state.vault().set_row_values(&database, &row, &values)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn add_row(state: State<'_, SlateState>, database: String, title: String, values: Option<serde_json::Map<String, serde_json::Value>>) -> CmdResult<NodeSummary> {
    state.vault().add_row(&database, &title, &values.unwrap_or_default())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn create_database(state: State<'_, SlateState>, title: String, folder: Option<String>, client: Option<String>) -> CmdResult<NodeSummary> {
    let folder = folder.unwrap_or_else(|| client.as_deref().map_or("databases".into(), |c| format!("clients/{}", crate::core::vault::slugify(c))));
    state.vault().create_database(&title, &folder, client.as_deref())
}

/// Change frontmatter fields of a page (properties panel); `null` removes one.
#[tauri::command(async)] // --- performance --- off the main thread
fn update_fields(state: State<'_, SlateState>, reference: String, fields: serde_json::Map<String, serde_json::Value>) -> CmdResult<Option<NodeSummary>> {
    let input = crate::core::agent::NoteInput { r#ref: Some(reference), fields: Some(fields), ..Default::default() };
    Ok(state.vault().write_note(&input)?.0.node)
}

// --- fidelity ---
/// Files that could not be read as they are (shown as a notice in the UI).
#[tauri::command(async)] // --- performance --- off the main thread
fn index_problems(state: State<'_, SlateState>) -> CmdResult<Vec<crate::core::index::IndexProblem>> {
    state.vault().index.problems()
}

#[tauri::command(async)] // --- performance --- off the main thread
fn list_templates(state: State<'_, SlateState>) -> CmdResult<Vec<NodeSummary>> {
    state.vault().list_templates()
}

#[tauri::command(async)] // --- performance --- off the main thread
fn create_from_template(state: State<'_, SlateState>, template: String, title: String, client: Option<String>) -> CmdResult<NodeSummary> {
    state.vault().create_from_template(&template, &title, client.as_deref(), None, chrono::Local::now().naive_local())
}

/// Changes agents made, newest first (Agents screen).
#[tauri::command(async)] // --- performance --- off the main thread
fn agent_activity(state: State<'_, SlateState>, limit: Option<usize>) -> CmdResult<Vec<ActionView>> {
    Ok(state.vault().agent_actions(limit.unwrap_or(50).clamp(1, 500)))
}

/// Revert an agent change (refused when the files changed since, unless forced).
#[tauri::command(async)] // --- performance --- off the main thread
fn undo_agent_action(state: State<'_, SlateState>, id: String, force: Option<bool>) -> CmdResult<ActionView> {
    state.vault().undo_agent_action(&id, force.unwrap_or(false))
}

// --- agent tooling --- review inbox, scoped tokens, agent settings
/// Agent changes for the review inbox, filtered (agent, tool, path, state).
#[tauri::command(async)] // --- performance --- off the main thread
fn review_actions(state: State<'_, SlateState>, filter: Option<crate::core::review::ReviewFilter>) -> CmdResult<Vec<ActionView>> {
    Ok(state.vault().review_actions(&filter.unwrap_or_default()))
}

/// Before and after of every file of one change.
#[tauri::command(async)] // --- performance --- off the main thread
fn agent_action_diff(state: State<'_, SlateState>, id: String) -> CmdResult<Vec<crate::core::review::FileDiff>> {
    state.vault().agent_action_diff(&id)
}

/// Accept changes (or take the acceptance back).
#[tauri::command(async)] // --- performance --- off the main thread
fn mark_reviewed(state: State<'_, SlateState>, ids: Vec<String>, reviewed: Option<bool>) -> CmdResult<Vec<ActionView>> {
    state.vault().mark_reviewed(&ids, reviewed.unwrap_or(true))
}

#[tauri::command]
fn agent_settings() -> CmdResult<mcp::scopes::AgentsConfig> {
    Ok(mcp::scopes::load())
}

#[tauri::command]
fn save_agent_settings(obsidian_canvas_writes: bool, external_capture: crate::core::review::CaptureMode) -> CmdResult<mcp::scopes::AgentsConfig> {
    let mut cfg = mcp::scopes::load();
    cfg.obsidian_canvas_writes = obsidian_canvas_writes;
    cfg.external_capture = external_capture;
    mcp::scopes::save(&cfg)?;
    Ok(cfg)
}

/// A token for one agent that may only write the given folders/globs.
#[tauri::command]
fn create_agent_token(name: String, write: Vec<String>, read_only: Option<bool>) -> CmdResult<mcp::scopes::ScopedToken> {
    mcp::scopes::create(&name, write, read_only.unwrap_or(false)).map_err(|e| CoreError::Invalid(e.to_string()))
}

#[tauri::command]
fn delete_agent_token(token: String) -> CmdResult<bool> {
    Ok(mcp::scopes::delete(&token)?)
}

/// Turn the first plain mention of `target` in `source` into a link (unlinked mentions).
#[tauri::command(async)] // --- performance --- off the main thread
fn link_mention(state: State<'_, SlateState>, source: String, target: String) -> CmdResult<Option<NodeSummary>> {
    let input = LinkInput { source, target, relation: "mention".into(), remove: false, dry_run: false };
    Ok(state.vault().link_nodes(&input)?.0.node)
}

/// Headings and block ids of a note (editor autocomplete for `[[Note#`).
#[tauri::command(async)] // --- performance --- off the main thread
fn note_outline(state: State<'_, SlateState>, reference: String) -> CmdResult<Outline> {
    state.vault().outline(&reference)
}

/// Live content of one `![[…]]` embed.
#[tauri::command(async)] // --- performance --- off the main thread
fn resolve_embed(state: State<'_, SlateState>, inner: String) -> CmdResult<Transclusion> {
    state.vault().resolve_embed(&inner)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn knowledge_graph(state: State<'_, SlateState>, client: Option<String>, max_nodes: Option<usize>) -> CmdResult<KnowledgeGraph> {
    // --- performance --- `max_nodes` samples the best-connected nodes (`sampled: true`)
    state.vault().knowledge_graph_sampled(client.as_deref(), max_nodes)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn get_annotations(state: State<'_, SlateState>, asset: String) -> CmdResult<AnnotationLayer> {
    state.vault().annotation_layer(&asset)
}

/// Write the annotation layer of a PDF or image and refresh the
/// `## Extracted Highlights & Annotations` block of the notes embedding it.
#[tauri::command(async)] // --- performance --- off the main thread
fn save_annotations(app: AppHandle, state: State<'_, SlateState>, layer: AnnotationLayer, base: Option<AnnotationLayer>) -> CmdResult<SavedAnnotations> {
    let vault = state.vault();
    let saved = vault.save_annotations_checked(layer, base.as_ref())?; // --- data safety ---
    if saved.layer.annotations.iter().any(|a| a.kind == crate::core::annotations::AnnotationKind::Ink && a.ocr_hash.is_none()) {
        // Read new handwriting in the background; the viewer reloads on `handwriting`.
        let asset = saved.layer.asset.clone();
        std::thread::spawn(move || match vault.recognize_handwriting(&asset) {
            Ok(true) => {
                let _ = app.emit("handwriting", &asset);
            }
            Ok(false) => {}
            Err(e) => tracing::warn!("handwriting on {asset}: {e}"),
        });
    }
    Ok(saved)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn import_vault(state: State<'_, SlateState>, source: String, format: String, dest: Option<String>) -> CmdResult<ImportReport> {
    let vault = state.vault();
    let src = PathBuf::from(source);
    match format.as_str() {
        "obsidian" => import::obsidian::import(&src, &vault, dest.as_deref().unwrap_or("imported/obsidian")),
        "onenote" => import::onenote::import(&src, &vault, dest.as_deref().unwrap_or("imported/onenote")),
        other => Err(CoreError::Invalid(format!("unknown import format `{other}`"))),
    }
}

fn start_mcp(app: &AppHandle) {
    // --- onboarding --- once per process, when the first vault is open
    static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let state = app.state::<SlateState>();
    let cfg = state.config.lock().unwrap_or_else(|p| p.into_inner()).clone();
    if !cfg.mcp_enabled {
        return;
    }
    // Shares the switchable vault reference, so vault switches apply to agents too.
    let server = McpServer::with_shared(state.vault.clone(), false);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let status = match mcp::serve_http(server, HttpConfig { port: cfg.mcp_port, token: Some(cfg.api_token.clone()) }).await {
            Ok(addr) => McpStatus {
                running: true,
                url: Some(format!("http://{addr}/mcp")),
                sse_url: Some(format!("http://{addr}/sse")),
                error: None,
            },
            Err(e) => McpStatus { running: false, url: None, sse_url: None, error: Some(format!("port {}: {e}", cfg.mcp_port)) },
        };
        *handle.state::<SlateState>().mcp_status.lock().unwrap_or_else(|p| p.into_inner()) = status;
        let _ = handle.emit("mcp-status", ());
    });
}

// ---------------------------------------------------------------------------
// GitHub: the token lives in the macOS Keychain, the repository mapping and
// sync state in `<vault>/.unboundslate/github.json`.

const KEYCHAIN_SERVICE: &str = "dev.unboundslate.github";
const GITHUB_SYNC_MINUTES: u64 = 5;

fn keychain() -> Result<keyring::Entry, CoreError> {
    keyring::Entry::new(KEYCHAIN_SERVICE, "token").map_err(|e| CoreError::Invalid(format!("keychain: {e}")))
}

fn github_token() -> Option<String> {
    keychain().ok()?.get_password().ok().filter(|t| !t.is_empty())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GithubStatus {
    pub has_token: bool,
    pub repos: Vec<RepoMapping>,
    pub last_sync: std::collections::BTreeMap<String, String>,
    pub interval_minutes: u64,
}

#[tauri::command(async)] // --- performance --- off the main thread
fn github_status(state: State<'_, SlateState>) -> CmdResult<GithubStatus> {
    let cfg = state.vault().github_config()?;
    Ok(GithubStatus { has_token: github_token().is_some(), repos: cfg.repos, last_sync: cfg.last_sync, interval_minutes: GITHUB_SYNC_MINUTES })
}

/// Check a personal access token against GitHub and store it in the Keychain.
/// An empty token removes it. Returns the GitHub login.
#[tauri::command]
async fn github_set_token(token: String) -> CmdResult<Option<String>> {
    let token = token.trim().to_string();
    let entry = keychain()?;
    if token.is_empty() {
        let _ = entry.delete_credential();
        return Ok(None);
    }
    let login = tauri::async_runtime::spawn_blocking({
        let t = token.clone();
        move || gh::RestApi::new(t).login()
    })
    .await
    .map_err(|e| CoreError::Invalid(e.to_string()))??;
    entry.set_password(&token).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))?;
    Ok(Some(login))
}

#[tauri::command(async)] // --- performance --- off the main thread
fn github_save_repos(state: State<'_, SlateState>, repos: Vec<RepoMapping>) -> CmdResult<()> {
    let vault = state.vault();
    let mut cfg = vault.github_config()?;
    cfg.repos = repos;
    vault.save_github_config(&cfg)
}

fn run_github_sync(app: &AppHandle) -> CmdResult<SyncReport> {
    let token = github_token().ok_or_else(|| CoreError::Invalid("no GitHub token: add one under Agents → GitHub".into()))?;
    let state = app.state::<SlateState>();
    let _guard = state.github_lock.lock().unwrap_or_else(|p| p.into_inner());
    let now = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string();
    let report = state.vault().github_sync(&gh::RestApi::new(token), &now)?;
    let _ = app.emit("github-sync", &report);
    Ok(report)
}

#[tauri::command]
async fn github_sync(app: AppHandle) -> CmdResult<SyncReport> {
    tauri::async_runtime::spawn_blocking(move || run_github_sync(&app)).await.map_err(|e| CoreError::Invalid(e.to_string()))?
}

/// Background sync every few minutes while a token and repositories exist.
fn start_github_loop(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(GITHUB_SYNC_MINUTES * 60));
        let configured = handle.state::<SlateState>().vault().github_config().map(|c| !c.repos.is_empty()).unwrap_or(false);
        if configured && github_token().is_some() {
            if let Err(e) = run_github_sync(&handle) {
                tracing::warn!("github sync: {e}");
            }
        }
    });
}

// --- sync ---
// Multi-device sync (core/sync): the store key and backend password live in
// the macOS Keychain, config and state in `<vault>/.unboundslate/sync/`.
// Background: every few minutes, 20 s after the last local change (when
// something is pending), and on "Sync now". Failed runs retry after a minute.

static SYNC_RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The Mac's name as shown in Finder sharing ("Studio", "MacBook Air").
fn sync_device_name() -> String {
    std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "This Mac".into())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn sync_status(state: State<'_, SlateState>) -> CmdResult<crate::core::sync::SyncStatus> {
    let mut st = state.vault().sync_status();
    st.running = SYNC_RUNNING.load(std::sync::atomic::Ordering::SeqCst);
    if st.device_name.is_none() {
        st.device_name = Some(sync_device_name());
    }
    Ok(st)
}

/// Create the encrypted store on the first Mac or join it on another one.
#[tauri::command]
async fn sync_setup(app: AppHandle, mut request: crate::core::sync::SetupRequest) -> CmdResult<crate::core::sync::SetupResult> {
    if request.device_name.as_deref().map(str::trim).unwrap_or("").is_empty() {
        request.device_name = Some(sync_device_name());
    }
    let vault = app.state::<SlateState>().vault();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let backend = crate::core::sync::backend::open_backend(&request.backend, request.secret.clone(), &vault.sync_git_dir())?;
        vault.sync_setup(&*backend, &request, &crate::core::sync::secrets::Keychain, None)
    })
    .await
    .map_err(|e| CoreError::Invalid(e.to_string()))??;
    let _ = app.emit("sync-status", ());
    Ok(result)
}

fn run_vault_sync(app: &AppHandle) -> CmdResult<crate::core::sync::SyncReport> {
    use std::sync::atomic::Ordering;
    if SYNC_RUNNING.swap(true, Ordering::SeqCst) {
        return Err(CoreError::Invalid("a sync is already running".into()));
    }
    let _ = app.emit("sync-status", ());
    let vault = app.state::<SlateState>().vault();
    let keychain = crate::core::sync::secrets::Keychain;
    let result = vault.sync_key(&keychain).and_then(|key| {
        let backend = vault.open_sync_backend(&keychain)?;
        vault.sync_once(&*backend, &key)
    });
    SYNC_RUNNING.store(false, Ordering::SeqCst);
    let _ = app.emit("sync-status", ());
    result
}

#[tauri::command]
async fn sync_now(app: AppHandle) -> CmdResult<crate::core::sync::SyncReport> {
    tauri::async_runtime::spawn_blocking(move || run_vault_sync(&app)).await.map_err(|e| CoreError::Invalid(e.to_string()))?
}

#[tauri::command]
fn sync_conflicts(state: State<'_, SlateState>) -> Vec<crate::core::sync::ConflictView> {
    state.vault().sync_conflicts()
}

/// Both versions of a conflict ("Open both").
#[tauri::command(async)] // --- performance --- off the main thread
fn sync_conflict_versions(state: State<'_, SlateState>, id: String) -> CmdResult<crate::core::sync::ConflictVersions> {
    state.vault().sync_conflict_versions(&id)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn sync_resolve(app: AppHandle, state: State<'_, SlateState>, id: String, choice: crate::core::sync::Choice) -> CmdResult<crate::core::sync::ConflictView> {
    let (view, _) = state.vault().resolve_sync_conflict(&id, choice)?;
    let _ = app.emit("sync-status", ());
    Ok(view)
}

/// Pause sync (keeps everything) or, with `forget`, also remove the key
/// and password from the Keychain. Neither touches vault files or the store.
#[tauri::command(async)] // --- performance --- off the main thread
fn sync_disable(app: AppHandle, state: State<'_, SlateState>, forget: Option<bool>) -> CmdResult<()> {
    state.vault().disable_sync(&crate::core::sync::secrets::Keychain, forget.unwrap_or(false))?;
    let _ = app.emit("sync-status", ());
    Ok(())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn sync_resume(app: AppHandle, state: State<'_, SlateState>) -> CmdResult<()> {
    let vault = state.vault();
    if let Some(mut cfg) = vault.sync_config()? {
        cfg.enabled = true;
        vault.save_sync_config(&cfg)?;
    }
    let _ = app.emit("sync-status", ());
    Ok(())
}

fn start_sync_loop(app: &AppHandle) {
    use std::time::{Duration, Instant};
    let handle = app.clone();
    std::thread::spawn(move || {
        let mut rx: Option<(PathBuf, tokio::sync::broadcast::Receiver<crate::core::vault::VaultEvent>)> = None;
        let mut last_change: Option<Instant> = None;
        // First run shortly after launch.
        let mut last_run: Option<Instant> = None;
        let started = Instant::now();
        let mut retry_at: Option<Instant> = None;
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let vault = handle.state::<SlateState>().vault();
            if rx.as_ref().map(|(p, _)| p.as_path()) != Some(vault.root()) {
                rx = Some((vault.root().to_path_buf(), vault.subscribe()));
                last_run = None;
            }
            if let Some((_, r)) = rx.as_mut() {
                loop {
                    use crate::core::vault::VaultEvent as E;
                    match r.try_recv() {
                        Ok(E::Indexed { .. } | E::Removed { .. }) => last_change = Some(Instant::now()),
                        Ok(_) => {}
                        Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) => last_change = Some(Instant::now()),
                        Err(_) => break,
                    }
                }
            }
            let Some(cfg) = vault.sync_config().ok().flatten().filter(|c| c.enabled) else { continue };
            if retry_at.is_some_and(|t| Instant::now() < t) {
                continue;
            }
            let interval = Duration::from_secs(cfg.interval_minutes.max(1) * 60);
            let due = match last_run {
                Some(t) => t.elapsed() >= interval,
                None => started.elapsed() >= Duration::from_secs(15),
            } || retry_at.is_some();
            let changed = last_change.is_some_and(|t| t.elapsed() >= Duration::from_secs(20));
            if changed {
                last_change = None;
            }
            let pending = changed && vault.sync_pending().map(|p| !p.is_empty()).unwrap_or(false);
            if !(due || pending) {
                continue;
            }
            last_run = Some(Instant::now());
            match run_vault_sync(&handle) {
                Ok(_) => retry_at = None,
                Err(e) => {
                    tracing::warn!("sync: {e}");
                    retry_at = Some(Instant::now() + Duration::from_secs(60));
                }
            }
        }
    });
}
// --- end sync ---

/// Show the quick-capture window centred and focused, or hide it.
#[cfg(desktop)]
fn toggle_capture(app: &AppHandle) {
    let Some(win) = app.get_webview_window("capture") else { return };
    if win.is_visible().unwrap_or(false) && win.is_focused().unwrap_or(false) {
        let _ = win.hide();
    } else {
        let _ = win.center();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.emit("capture-open", ());
    }
}

/// ⌥Space opens quick capture from anywhere on the system.
/// --- windows --- Ctrl+Alt+Space there: Windows keeps Alt+Space for the window menu.
#[cfg(desktop)]
fn register_capture_shortcut(app: &AppHandle) -> tauri::Result<()> {
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(move |app, s, event| {
                if s == &shortcut && event.state() == ShortcutState::Pressed {
                    toggle_capture(app);
                }
            })
            .build(),
    )?;
    // Another app may own the shortcut; capture then stays reachable via ⌘K.
    if let Err(e) = app.global_shortcut().register(shortcut) {
        tracing::warn!("could not register {}: {e}", crate::core::platform::capture_shortcut_label(crate::core::platform::Os::current()));
    }
    Ok(())
}

/// Open quick capture from the UI (same as ⌥Space).
#[tauri::command]
fn open_capture(app: AppHandle) {
    #[cfg(desktop)]
    toggle_capture(&app);
}

// --- canvas (Mural) ---
/// Name on new stickies, comments and reactions.
#[tauri::command]
fn get_display_name(state: State<'_, SlateState>) -> String {
    state.config.lock().map(|c| c.display_name()).unwrap_or_else(|_| config::os_user_name())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn set_display_name(state: State<'_, SlateState>, name: String) -> CmdResult<String> {
    let mut cfg = state.config.lock().map_err(|_| CoreError::Invalid("config lock".into()))?;
    cfg.display_name = Some(name.trim().to_string()).filter(|n| !n.is_empty());
    cfg.save()?;
    Ok(cfg.display_name())
}

// --- canvas-mermaid --- flowchart exchange (codec in core/canvas_mermaid.rs)
#[tauri::command(async)]
fn parse_board_mermaid(source: String) -> CmdResult<Canvas> {
    crate::core::canvas_mermaid::parse_mermaid(&source)
}

#[tauri::command(async)]
fn export_board_mermaid(canvas: Canvas) -> CmdResult<String> {
    let source = crate::core::canvas_mermaid::export_mermaid(&canvas);
    if source.lines().nth(1).is_none() {
        return Err(CoreError::Invalid("There are no flowchart items to export.".into()));
    }
    Ok(source)
}

/// Write an export to a path chosen in the save dialog.
#[tauri::command(async)] // --- performance --- off the main thread
fn write_export_file(path: String, data: String, base64: bool) -> CmdResult<()> {
    use base64::Engine as _;
    let bytes = if base64 {
        base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| CoreError::Invalid(e.to_string()))?
    } else {
        data.into_bytes()
    };
    std::fs::write(&path, bytes)?;
    Ok(())
}

/// One PDF page per SVG (frames in presenting order, or the whole board).
#[tauri::command]
async fn export_board_pdf(path: String, pages: Vec<String>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let pdf = crate::core::board_export::svg_pages_to_pdf(&pages)?;
        std::fs::write(&path, pdf)?;
        Ok::<(), CoreError>(())
    })
    .await
    .map_err(|e| CoreError::Invalid(e.to_string()))?
}

// --- work (Trello/Jira) ---
// Checklists, recurrence, automation rules and GitHub issue creation
// (core/checklist.rs, core/recurrence.rs, core/automation.rs, core/github.rs).

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecklistEdit {
    pub task: NodeSummary,
    pub items: Vec<crate::core::checklist::ChecklistItem>,
    /// The body before the edit (the UI's Undo writes it back).
    pub before: String,
}

#[tauri::command(async)] // --- performance --- off the main thread
fn checklist_items(state: State<'_, SlateState>, reference: String) -> CmdResult<Vec<crate::core::checklist::ChecklistItem>> {
    state.vault().checklist(&reference)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn checklist_edit(state: State<'_, SlateState>, reference: String, op: crate::core::checklist::ChecklistOp) -> CmdResult<ChecklistEdit> {
    let vault = state.vault();
    let (_, node) = vault.read_node(&reference)?;
    let (task, items) = vault.edit_checklist(&reference, &op)?;
    Ok(ChecklistEdit { task, items, before: node.body })
}

#[tauri::command]
fn parse_repeat(rule: String, due: Option<String>) -> crate::core::recurrence::RepeatPreview {
    crate::core::recurrence::preview(&rule, due.as_deref(), chrono::Local::now().date_naive())
}

#[tauri::command(async)] // --- performance --- off the main thread
fn list_automations(state: State<'_, SlateState>) -> CmdResult<crate::core::automation::AutomationFile> {
    state.vault().automations()
}

#[tauri::command(async)] // --- performance --- off the main thread
fn save_automation(state: State<'_, SlateState>, rule: crate::core::automation::Rule) -> CmdResult<crate::core::automation::Rule> {
    state.vault().upsert_automation(rule)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn delete_automation(state: State<'_, SlateState>, id: String) -> CmdResult<crate::core::automation::Rule> {
    state.vault().delete_automation(&id)
}

#[tauri::command]
fn automation_runs(state: State<'_, SlateState>, limit: Option<usize>) -> Vec<crate::core::automation::RunRecord> {
    state.vault().automation_runs(limit.unwrap_or(30).clamp(1, 100))
}

/// Create a GitHub issue for a local task in its mapped repository.
#[tauri::command]
async fn github_create_issue(app: AppHandle, reference: String, repo: Option<String>) -> CmdResult<NodeSummary> {
    tauri::async_runtime::spawn_blocking(move || {
        let token = github_token().ok_or_else(|| CoreError::Invalid("no GitHub token: add one under Agents → GitHub".into()))?;
        let state = app.state::<SlateState>();
        let _guard = state.github_lock.lock().unwrap_or_else(|p| p.into_inner());
        state.vault().github_create_issue(&gh::RestApi::new(token), &reference, repo.as_deref())
    })
    .await
    .map_err(|e| CoreError::Invalid(e.to_string()))?
}

// --- pages (Notion/OneNote) ---
/// The database a page is a row of, with schema and computed values (row page properties).
#[tauri::command(async)] // --- performance --- off the main thread
fn database_row(state: State<'_, SlateState>, note: String) -> CmdResult<Option<crate::core::database::RowContext>> {
    state.vault().database_row(&note)
}

/// Move a page into another notebook section (folder); path links are rewritten.
#[tauri::command(async)] // --- performance --- off the main thread
fn move_note(state: State<'_, SlateState>, reference: String, folder: String) -> CmdResult<crate::core::pages::MoveResult> {
    state.vault().move_note(&reference, &folder)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn get_folds(state: State<'_, SlateState>, note: String) -> CmdResult<Vec<String>> {
    state.vault().folds(&note)
}

#[tauri::command(async)] // --- performance --- off the main thread
fn set_folds(state: State<'_, SlateState>, note: String, keys: Vec<String>) -> CmdResult<()> {
    state.vault().set_folds(&note, &keys)
}

/// A template's body with placeholders filled, for `/template` in an open page.
#[tauri::command(async)] // --- performance --- off the main thread
fn template_body(state: State<'_, SlateState>, template: String, title: String, client: Option<String>) -> CmdResult<String> {
    state.vault().template_body(&template, &title, client.as_deref(), None, chrono::Local::now().naive_local())
}

pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_env("UNBOUNDSLATE_LOG").unwrap_or_else(|_| "info".into()))
        .try_init();

    // --- windows --- the app menu is set on macOS only (see app_editor.rs)
    // --- vault continuity --- deliver page links to the running desktop window
    let builder = tauri::Builder::default();
    #[cfg(target_os = "windows")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    editor::with_app_menu(builder)
        .plugin(tauri_plugin_deep_link::init())
        // --- history --- sandboxed extension frames
        .register_uri_scheme_protocol("usext", |_ctx, request| history::extension_protocol(request))
        .plugin(tauri_plugin_dialog::init())
        // --- editor --- ⌘W closes the note tab (app_editor.rs)
        .on_menu_event(editor::on_menu_event)
        .setup(|app| {
            // --- onboarding --- no vault chosen (or it is gone): the UI shows the
            // onboarding over an empty placeholder; the demo is only written on request.
            let mut cfg = AppConfig::load();
            if let Some(v) = web::vault_override() {
                cfg.vault_path = Some(v); // --- web --- `serve --vault`
            }
            let path = cfg.vault_path.clone().filter(|p| p.is_dir());
            let missing = cfg.vault_path.clone().filter(|p| !p.is_dir());
            let initial = match &path {
                Some(p) => Vault::open(p)?,
                None => Vault::open_ephemeral(config::config_dir().join("no-vault"))?,
            };
            app.manage(SlateState {
                vault: Arc::new(RwLock::new(initial)),
                watcher: Mutex::new(None),
                config: Mutex::new(cfg),
                mcp_status: Mutex::new(McpStatus::default()),
                generation: Mutex::new(0),
                github_lock: Mutex::new(()),
                needs_onboarding: std::sync::atomic::AtomicBool::new(path.is_none()),
                missing_vault: Mutex::new(missing),
            });
            mcp::scopes::apply(&mcp::scopes::load()); // --- agent tooling ---
            if let Some(path) = path {
                activate_vault(app.handle(), path)?;
            }
            #[cfg(desktop)]
            if !web::active() {
                register_capture_shortcut(app.handle())?; // --- web --- no global shortcut in serve mode
            }
            start_github_loop(app.handle());
            // --- sync ---
            start_sync_loop(app.handle());
            // --- calendar ---
            calendar::start(app.handle());
            // --- github sync ---
            gitsync::start(app.handle());
            // --- light mode --- the main window starts hidden and the page shows it
            // after its first frame in the chosen theme (src/lib/theme.ts); this is
            // the fallback should the page never get that far.
            web::setup(app)?; // --- web --- serve mode: hidden windows, local server
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if web::active() {
                    return; // --- web --- the windows stay hidden
                }
                if let Some(win) = handle.get_webview_window("main") {
                    if !win.is_visible().unwrap_or(true) {
                        let _ = win.show();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            open_vault,
            open_demo_vault,
            rescan_vault,
            // --- performance ---
            scan_state,
            related_nodes,
            list_nodes,
            search_nodes,
            get_node,
            save_node_raw,
            create_note,
            upsert_task,
            list_clients,
            client_priorities,
            time_blocks,
            trash_node,
            restore_node,
            work_items,
            get_board,
            save_board,
            create_board,
            doc_board,
            card_to_doc,
            open_capture,
            github_status,
            github_set_token,
            github_save_repos,
            github_sync,
            parse_capture,
            capture_task,
            note_outline,
            resolve_embed,
            knowledge_graph,
            get_annotations,
            save_annotations,
            import_vault,
            agent_activity,
            undo_agent_action,
            // --- agent tooling ---
            review_actions,
            agent_action_diff,
            mark_reviewed,
            agent_settings,
            save_agent_settings,
            create_agent_token,
            delete_agent_token,
            semantic_status,
            install_semantic_model,
            import_asset,
            save_asset_bytes,
            query_database,
            save_database_def,
            set_row_values,
            add_row,
            create_database,
            update_fields,
            list_templates,
            index_problems,
            create_from_template,
            link_mention,
            // --- canvas (Mural) ---
            get_display_name,
            set_display_name,
            write_export_file,
            export_board_pdf,
            parse_board_mermaid, // --- canvas-mermaid ---
            export_board_mermaid,
            // --- pages (Notion/OneNote) ---
            database_row,
            move_note,
            get_folds,
            set_folds,
            template_body,
            // --- work (Trello/Jira) ---
            checklist_items,
            checklist_edit,
            parse_repeat,
            list_automations,
            save_automation,
            delete_automation,
            automation_runs,
            github_create_issue,
            // --- sync ---
            sync_status,
            sync_setup,
            sync_now,
            sync_conflicts,
            sync_conflict_versions,
            sync_resolve,
            sync_disable,
            sync_resume,
            // --- import ---
            import_preview,
            import_run,
            import_undo,
            // --- calendar ---
            calendar::calendar_status,
            calendar::calendar_save_settings,
            calendar::calendar_connect,
            calendar::calendar_disconnect,
            calendar::calendar_sync,
            calendar::calendar_events,
            calendar::calendar_create_block,
            calendar::calendar_move_event,
            calendar::calendar_delete_event,
            calendar::calendar_propose,
            calendar::calendar_apply_plan,
            calendar::calendar_undo,
            calendar::calendar_free_slots,
            calendar::calendar_meeting_note,
            // --- conventions/ux ---
            conventions::get_conventions,
            conventions::detect_conventions,
            conventions::save_conventions,
            conventions::set_checkbox,
            conventions::rename_note,
            // --- onboarding ---
            platform_cmd::platform_info, // --- windows ---
            onboarding::onboarding_locations,
            onboarding::inspect_folder,
            // --- vault continuity --- inspect dependencies before opening
            onboarding::inspect_compatibility,
            continuity::review_databases,
            continuity::create_weekly_review,
            continuity::page_link_target,
            continuity::copy_drawing,
            continuity::pending_proposals,
            continuity::preview_proposal,
            continuity::decide_proposal,
            onboarding::detect_location,
            onboarding::create_vault,
            onboarding::forget_recent_vault,
            onboarding::reveal_vault,
            // --- editor ---
            editor::save_attachment,
            editor::import_attachment,
            editor::reveal_attachment,
            editor::daily_config,
            editor::save_daily_config,
            editor::daily_note,
            editor::daily_of,
            onboarding::recent_vaults,
            onboarding::cloud_health,
            // --- github sync ---
            // --- engine ---
            bench::bench_config,
            bench::bench_write,
            gitsync::gitsync_connection,
            gitsync::gitsync_use_gh,
            gitsync::gitsync_device_start,
            gitsync::gitsync_device_poll,
            gitsync::gitsync_repos,
            gitsync::gitsync_setup,
            gitsync::gitsync_status,
            gitsync::gitsync_now,
            gitsync::gitsync_disconnect,
            // --- content ---
            // --- guided workshop --- reviewed changes and linked synthesis
            board_ai::workshop_review,
            board_ai::workshop_finish,
            board_ai::board_cluster_plan,
            board_ai::board_notes,
            board_ai::board_summary,
            board_ai::board_templates,
            board_ai::save_board_template,
            gitsync::gitsync_set_enabled,
            gitsync::gitsync_dismiss,
            gitsync::gitsync_open,
            // --- history ---
            history::history_list,
            history::history_get,
            history::history_restore,
            history::history_close,
            history::history_undo_restore,
            history::comments_get,
            history::comments_add,
            history::comments_reply,
            history::comments_resolve,
            history::comments_edit,
            history::comments_delete,
            history::comments_restore,
            history::extensions_list,
            history::extension_approve,
            history::extension_set_enabled,
            history::extension_apply_edit,
            // --- C2-work ---
            // --- kanban --- one vault transaction per board gesture
            work_board::work_board_batch,
            // --- work planning --- shared decision report and reviewed file edits
            work_board::cycle_plan,
            work_board::planning_cycles,
            work_board::edit_plan,
            work_board::work_board_prefs,
            work_board::save_work_board_prefs,
            work_board::patch_work_board_prefs, // --- vault continuity --- save column layout in its own vault
            work_board::work_views,
            work_board::save_work_view,
            work_board::delete_work_view,
        ])
        .build(tauri::generate_context!())
        .expect("error while running UnboundSlate")
        // --- github sync --- commit and push on quit
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                gitsync::on_exit(app);
            }
        });
}

// --- import ---
/// Dry run of an import (Trello, Jira, Miro, Mural, ICS, Notion): counts, conflicts, warnings.
#[tauri::command]
async fn import_preview(app: AppHandle, format: String, source: String, dest: Option<String>, options: Option<import::ImportOptions>) -> CmdResult<import::ImportPreview> {
    let vault = app.state::<SlateState>().vault();
    tauri::async_runtime::spawn_blocking(move || import::preview_import(&vault, &format, &PathBuf::from(source), dest.as_deref(), &options.unwrap_or_default()))
        .await
        .map_err(|e| CoreError::Invalid(e.to_string()))?
}

/// Run an import of any format; returns the created paths for Undo.
#[tauri::command]
async fn import_run(app: AppHandle, format: String, source: String, dest: Option<String>, options: Option<import::ImportOptions>) -> CmdResult<ImportReport> {
    let vault = app.state::<SlateState>().vault();
    tauri::async_runtime::spawn_blocking(move || import::run_import(&vault, &format, &PathBuf::from(source), dest.as_deref(), &options.unwrap_or_default()))
        .await
        .map_err(|e| CoreError::Invalid(e.to_string()))?
}

/// Undo an import: its files move to the trash.
#[tauri::command(async)] // --- performance --- off the main thread
fn import_undo(state: State<'_, SlateState>, paths: Vec<String>) -> CmdResult<usize> {
    import::undo_import(&state.vault(), &paths)
}
