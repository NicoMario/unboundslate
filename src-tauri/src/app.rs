//! Tauri desktop shell: owns the open vault, the file watcher and the
//! embedded MCP/REST server, and exposes the core engine to the React UI
//! through typed commands and `vault-event` events.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::config::{self, AppConfig};
use crate::core::annotations::AnnotationLayer;
use crate::core::import::{self, ImportReport};
use crate::core::index::{ClientInfo, IndexStats, NodeFilter, NodeSummary, SearchMode};
use crate::core::knowledge::{KnowledgeGraph, Outline, SavedAnnotations};
use crate::core::markdown;
use crate::core::node::NodeType;
use crate::core::priority::{self, ClientPriorities};
use crate::core::schedule::{self, TimeBlock};
use crate::core::vault::{NodeContext, TaskInput, Transclusion};
use crate::core::watcher::VaultWatcher;
use crate::core::{demo, CoreError, Vault};
use crate::mcp::protocol::SharedVault;
use crate::mcp::{self, HttpConfig, McpServer};

type CmdResult<T> = Result<T, CoreError>;

pub struct SlateState {
    vault: SharedVault,
    watcher: Mutex<Option<VaultWatcher>>,
    config: Mutex<AppConfig>,
    mcp_status: Mutex<McpStatus>,
    /// Bumped on every vault switch so old event forwarders stop.
    generation: Mutex<u64>,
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
    let scan_vault = vault.clone();
    std::thread::spawn(move || {
        if let Err(e) = scan_vault.full_scan() {
            tracing::error!("scan failed: {e}");
        }
    });
    let watcher = VaultWatcher::start(vault.clone()).map_err(|e| tracing::warn!("watcher: {e}")).ok();
    *state.watcher.lock().unwrap_or_else(|p| p.into_inner()) = watcher;
    let mut cfg = state.config.lock().unwrap_or_else(|p| p.into_inner());
    cfg.remember_vault(vault.root().to_path_buf());
    let _ = cfg.save();
    Ok(vault)
}

#[tauri::command]
fn get_app_info(state: State<'_, SlateState>) -> CmdResult<AppInfo> {
    let vault = state.vault();
    let cfg = state.config.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_else(|_| "unboundslate".into());
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        vault_path: vault.root().display().to_string(),
        vault_name: vault.root().file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        is_demo: vault.root() == config::default_demo_vault().canonicalize().unwrap_or_default(),
        stats: vault.index.stats()?,
        mcp: state.mcp_status.lock().unwrap_or_else(|p| p.into_inner()).clone(),
        api_token: cfg.api_token.clone(),
        stdio_command: format!("{exe} mcp --vault \"{}\"", vault.root().display()),
        recent_vaults: cfg.recent_vaults.iter().map(|p| p.display().to_string()).collect(),
    })
}

#[tauri::command]
fn open_vault(app: AppHandle, path: String) -> CmdResult<AppInfo> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(CoreError::NotFound(format!("folder {path}")));
    }
    activate_vault(&app, p)?;
    get_app_info(app.state())
}

#[tauri::command]
fn open_demo_vault(app: AppHandle) -> CmdResult<AppInfo> {
    let path = config::default_demo_vault();
    demo::write_demo_vault(&path)?;
    activate_vault(&app, path)?;
    get_app_info(app.state())
}

#[tauri::command]
fn rescan_vault(state: State<'_, SlateState>) -> CmdResult<crate::core::vault::ScanReport> {
    state.vault().full_scan()
}

#[tauri::command]
fn list_nodes(state: State<'_, SlateState>, filter: Option<NodeFilter>) -> CmdResult<Vec<NodeSummary>> {
    state.vault().index.list(&filter.unwrap_or_default())
}

#[tauri::command]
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
}

#[tauri::command]
fn get_node(state: State<'_, SlateState>, reference: String) -> CmdResult<NodeDocument> {
    let vault = state.vault();
    let context = vault.node_context(&reference)?;
    let raw = if context.node.kind == "markdown" {
        Some(std::fs::read_to_string(vault.abs_path(&context.node.path)?)?)
    } else {
        None
    };
    Ok(NodeDocument { context, raw })
}

/// Save raw Markdown (frontmatter + body) to a node's file. The text is
/// validated first so a typo in YAML never corrupts the index.
#[tauri::command]
fn save_node_raw(state: State<'_, SlateState>, path: String, raw: String) -> CmdResult<String> {
    let vault = state.vault();
    let stem = path.rsplit('/').next().unwrap_or(&path).trim_end_matches(".md").to_string();
    markdown::parse_node(&raw, &stem)?;
    let abs = vault.write_file(&path, &raw)?;
    Ok(vault.index_file(&abs)?.unwrap_or_default())
}

#[tauri::command]
fn create_note(state: State<'_, SlateState>, title: String, folder: Option<String>, node_type: Option<String>) -> CmdResult<NodeSummary> {
    let vault = state.vault();
    let kind: NodeType = node_type.as_deref().unwrap_or("note").parse().unwrap_or_default();
    let (id, _) = vault.create_note(&title, folder.as_deref().unwrap_or("notes"), kind, "")?;
    vault.index.get_summary(&id)?.ok_or(CoreError::NotFound(id))
}

#[tauri::command]
fn upsert_task(state: State<'_, SlateState>, input: TaskInput) -> CmdResult<NodeSummary> {
    state.vault().upsert_task(input)
}

#[tauri::command]
fn list_clients(state: State<'_, SlateState>) -> CmdResult<Vec<ClientInfo>> {
    state.vault().index.clients()
}

#[tauri::command]
fn client_priorities(state: State<'_, SlateState>, client: Option<String>) -> CmdResult<Vec<ClientPriorities>> {
    priority::client_priorities(&state.vault(), client.as_deref(), 50, None)
}

/// Time blocks for one day (`YYYY-MM-DD`, default: today).
#[tauri::command]
fn time_blocks(state: State<'_, SlateState>, date: Option<String>) -> CmdResult<Vec<TimeBlock>> {
    let day = match date {
        Some(d) => chrono::NaiveDate::parse_from_str(&d, "%Y-%m-%d").map_err(|e| CoreError::Invalid(format!("date `{d}`: {e}")))?,
        None => chrono::Local::now().date_naive(),
    };
    schedule::blocks_for(&state.vault(), day)
}

/// Move a node's file to the vault trash (used by Undo). Returns the trash path.
#[tauri::command]
fn trash_node(state: State<'_, SlateState>, path: String) -> CmdResult<String> {
    state.vault().trash_file(&path)
}

#[tauri::command]
fn restore_node(state: State<'_, SlateState>, trash_path: String, path: String) -> CmdResult<Option<String>> {
    state.vault().restore_file(&trash_path, &path)
}

/// Headings and block ids of a note (editor autocomplete for `[[Note#`).
#[tauri::command]
fn note_outline(state: State<'_, SlateState>, reference: String) -> CmdResult<Outline> {
    state.vault().outline(&reference)
}

/// Live content of one `![[…]]` embed.
#[tauri::command]
fn resolve_embed(state: State<'_, SlateState>, inner: String) -> CmdResult<Transclusion> {
    state.vault().resolve_embed(&inner)
}

#[tauri::command]
fn knowledge_graph(state: State<'_, SlateState>, client: Option<String>) -> CmdResult<KnowledgeGraph> {
    state.vault().knowledge_graph(client.as_deref())
}

#[tauri::command]
fn get_annotations(state: State<'_, SlateState>, asset: String) -> CmdResult<AnnotationLayer> {
    state.vault().annotation_layer(&asset)
}

/// Write the annotation layer of a PDF or image and refresh the
/// `## Extracted Highlights & Annotations` block of the notes embedding it.
#[tauri::command]
fn save_annotations(state: State<'_, SlateState>, layer: AnnotationLayer) -> CmdResult<SavedAnnotations> {
    state.vault().save_annotations(layer)
}

#[tauri::command]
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

pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_env("UNBOUNDSLATE_LOG").unwrap_or_else(|_| "info".into()))
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let mut cfg = AppConfig::load();
            let path = match cfg.vault_path.clone().filter(|p| p.is_dir()) {
                Some(p) => p,
                None => {
                    let demo_path = config::default_demo_vault();
                    demo::write_demo_vault(&demo_path)?;
                    cfg.vault_path = Some(demo_path.clone());
                    demo_path
                }
            };
            let initial = Vault::open(&path)?;
            app.manage(SlateState {
                vault: Arc::new(RwLock::new(initial)),
                watcher: Mutex::new(None),
                config: Mutex::new(cfg),
                mcp_status: Mutex::new(McpStatus::default()),
                generation: Mutex::new(0),
            });
            activate_vault(app.handle(), path)?;
            start_mcp(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            open_vault,
            open_demo_vault,
            rescan_vault,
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
            note_outline,
            resolve_embed,
            knowledge_graph,
            get_annotations,
            save_annotations,
            import_vault,
        ])
        .run(tauri::generate_context!())
        .expect("error while running UnboundSlate");
}
