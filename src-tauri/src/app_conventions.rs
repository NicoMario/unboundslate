//! Desktop commands for vault conventions, checkbox tasks and page renames
//! (core/conventions.rs, core/work.rs, core/lifecycle.rs). A child module
//! of `app` (uses its state). Long scans run off the main thread.

use serde::{Deserialize, Serialize};
use tauri::State;

use super::{CmdResult, SlateState};
use crate::core::conventions::{Conventions, Proposal};
use crate::core::lifecycle::RenameResult;
use crate::core::work::CheckboxChange;
use crate::core::CoreError;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| CoreError::Invalid(e.to_string()))?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConventionsState {
    pub conventions: Conventions,
    /// The user confirmed them (`.unboundslate/conventions.json` exists).
    pub exists: bool,
}

#[tauri::command]
pub fn get_conventions(state: State<'_, SlateState>) -> CmdResult<ConventionsState> {
    let v = state.vault();
    Ok(ConventionsState { conventions: (*v.conventions()).clone(), exists: v.has_conventions() })
}

/// Scan the vault and propose conventions (nothing is written).
#[tauri::command]
pub async fn detect_conventions(state: State<'_, SlateState>) -> CmdResult<Proposal> {
    let v = state.vault();
    blocking(move || v.detect_conventions()).await
}

/// Store the conventions and re-index the notes.
#[tauri::command]
pub async fn save_conventions(state: State<'_, SlateState>, conventions: Conventions) -> CmdResult<ConventionsState> {
    let v = state.vault();
    blocking(move || {
        let c = v.save_conventions(conventions)?;
        Ok(ConventionsState { conventions: c, exists: true })
    })
    .await
}

/// Tick or untick a checkbox task (`cb:<note>:<line>`); one byte changes.
#[tauri::command]
pub fn set_checkbox(state: State<'_, SlateState>, id: String, done: bool, expect: Option<String>) -> CmdResult<CheckboxChange> {
    state.vault().set_checkbox(&id, done, expect.as_deref())
}

/// Rename a page and the links to it.
#[tauri::command]
pub async fn rename_note(state: State<'_, SlateState>, reference: String, title: String) -> CmdResult<RenameResult> {
    let v = state.vault();
    blocking(move || v.rename_note(&reference, &title)).await
}
