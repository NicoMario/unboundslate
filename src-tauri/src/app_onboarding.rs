//! --- onboarding ---
//! Desktop commands for the first-launch onboarding and Settings → Vault:
//! where a new vault can live (cloud folders on this Mac), creating an empty
//! vault, looking at a folder before opening it, recent vaults, Show in
//! Finder and the cloud health of the open vault (core/cloud.rs,
//! core/starter.rs). A child module of `app` (uses its state).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use super::{activate_vault, get_app_info, AppInfo, CmdResult, SlateState};
use crate::core::cloud::{self, CloudHealth, LocationSuggestion, SyncLocation};
use crate::core::{starter, CoreError};

pub(super) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| CoreError::Invalid(e.to_string()))?
}

fn home() -> PathBuf {
    cloud::home().unwrap_or_else(|| PathBuf::from("/"))
}

/// Shown instead of a full path where it starts in the home folder.
fn tilde(p: &Path) -> String {
    crate::core::platform::display_with_home(p, &home()) // --- windows --- `~\Documents` on Windows
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Locations {
    pub suggestions: Vec<LocationSuggestion>,
    /// Default name of a new vault.
    pub default_name: String,
}

/// Where a new vault can go: Documents and the cloud folders on this Mac
/// (directory names are read, nothing is written).
#[tauri::command]
pub async fn onboarding_locations() -> CmdResult<Locations> {
    blocking(|| Ok(Locations { suggestions: cloud::suggest_locations(&home()), default_name: "UnboundSlate".into() })).await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderInfo {
    pub path: String,
    pub display: String,
    pub exists: bool,
    pub markdown_files: usize,
    pub other_files: usize,
    pub folders: usize,
    /// An Obsidian vault (`.obsidian/`).
    pub obsidian: bool,
    /// Opened with UnboundSlate before (`.unboundslate/`).
    pub unboundslate: bool,
    pub location: Option<SyncLocation>,
    /// Online-only files seen while counting (they are not downloaded).
    pub not_downloaded: usize,
    /// Counting stopped at this many entries.
    pub truncated: bool,
}

const INSPECT_LIMIT: usize = 50_000;

/// Look at a folder before opening it: counts and where it syncs. Read-only;
/// no file content is read (online-only files stay online).
#[tauri::command]
pub async fn inspect_folder(path: String) -> CmdResult<FolderInfo> {
    blocking(move || {
        let p = PathBuf::from(&path);
        let mut info = FolderInfo { display: tilde(&p), path, exists: p.is_dir(), markdown_files: 0, other_files: 0, folders: 0, obsidian: p.join(".obsidian").is_dir(), unboundslate: p.join(".unboundslate").is_dir(), location: cloud::detect(&p), not_downloaded: 0, truncated: false };
        if !info.exists {
            return Ok(info);
        }
        let walker = walkdir::WalkDir::new(&p).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.') || cloud::icloud_placeholder_target(&e.file_name().to_string_lossy()).is_some());
        for (n, e) in walker.filter_map(Result::ok).enumerate() {
            if n >= INSPECT_LIMIT {
                info.truncated = true;
                break;
            }
            if e.depth() == 0 {
                continue;
            }
            let name = e.file_name().to_string_lossy();
            if e.file_type().is_dir() {
                info.folders += 1;
            } else if cloud::icloud_placeholder_target(&name).is_some() || e.metadata().map(|m| cloud::is_dataless(&m)).unwrap_or(false) {
                info.not_downloaded += 1;
            } else if name.to_lowercase().ends_with(".md") {
                info.markdown_files += 1;
            } else {
                info.other_files += 1;
            }
        }
        Ok(info)
    })
    .await
}

#[tauri::command]
pub async fn inspect_compatibility(path: String) -> CmdResult<crate::core::compatibility::Report> {
    blocking(move || crate::core::compatibility::inspect(Path::new(&path))).await
}



/// Where a folder syncs (for a location the user picked with the dialog).
#[tauri::command]
pub fn detect_location(path: String) -> Option<SyncLocation> {
    cloud::detect(Path::new(&path))
}

/// Create `<parent>/<name>` with one "Start here" note and open it.
#[tauri::command]
pub async fn create_vault(app: AppHandle, parent: String, name: String) -> CmdResult<AppInfo> {
    blocking(move || {
        let root = starter::create_vault(Path::new(&parent), &name)?;
        activate_vault(&app, root)?;
        get_app_info(app.state())
    })
    .await
}

/// Drop a folder from the recent vaults (the folder itself is untouched).
#[tauri::command]
pub fn forget_recent_vault(app: AppHandle, path: String) -> CmdResult<AppInfo> {
    {
        let state = app.state::<SlateState>();
        let mut cfg = state.config.lock().unwrap_or_else(|p| p.into_inner());
        cfg.recent_vaults.retain(|p| p != Path::new(&path));
        let _ = cfg.save();
    }
    get_app_info(app.state())
}

/// Show the open vault, or a recent one, in Finder.
#[tauri::command]
pub fn reveal_vault(state: State<'_, SlateState>, path: Option<String>) -> CmdResult<()> {
    let current = state.vault().root().to_path_buf();
    let target = match path {
        None => current,
        Some(p) => {
            let p = PathBuf::from(p);
            let known = p == current || state.config.lock().unwrap_or_else(|e| e.into_inner()).recent_vaults.contains(&p);
            if !known {
                return Err(CoreError::Invalid("only the open vault and recent vaults can be shown in Finder".into()));
            }
            p
        }
    };
    if !target.exists() {
        return Err(CoreError::NotFound(format!("folder {}", target.display())));
    }
    // --- windows --- Finder on macOS, Explorer on Windows
    crate::core::platform::reveal(&target).map_err(|e| CoreError::Invalid(e.to_string()))?;
    Ok(())
}

/// Recent vault with whether it is still there and where it syncs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentVault {
    pub path: String,
    pub display: String,
    pub name: String,
    pub exists: bool,
    pub location: Option<SyncLocation>,
    pub current: bool,
    /// The fictional sample data.
    pub is_demo: bool,
}

#[tauri::command]
pub async fn recent_vaults(app: AppHandle) -> CmdResult<Vec<RecentVault>> {
    blocking(move || {
        let state = app.state::<SlateState>();
        let current = state.vault().root().to_path_buf();
        let list = state.config.lock().unwrap_or_else(|p| p.into_inner()).recent_vaults.clone();
        let demo = crate::core::platform::canonicalize(&crate::config::default_demo_vault()).ok(); // --- windows ---
        Ok(list
            .into_iter()
            .map(|p| RecentVault {
                display: tilde(&p),
                name: p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                exists: p.is_dir(),
                location: cloud::detect(&p),
                current: p == current,
                is_demo: demo.as_deref() == Some(p.as_path()),
                path: p.display().to_string(),
            })
            .collect())
    })
    .await
}

/// Conflict copies, online-only files and leftover temp files of the open vault.
#[tauri::command]
pub async fn cloud_health(app: AppHandle) -> CmdResult<CloudHealth> {
    blocking(move || {
        let vault = app.state::<SlateState>().vault();
        Ok(cloud::health(vault.root(), vault.state_dir(), vault.sync_location().cloned(), &cloud::device_names()))
    })
    .await
}
