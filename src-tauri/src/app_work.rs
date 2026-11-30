//! Desktop commands for Board v4 (core/work_board.rs): the vault's board
//! settings and saved views. A child module of `app` (uses its state).

use tauri::State;

use super::{CmdResult, SlateState};
use crate::core::work_board::SavedView;

#[tauri::command]
pub fn work_board_prefs(state: State<'_, SlateState>) -> CmdResult<serde_json::Value> {
    state.vault().work_board_prefs()
}

#[tauri::command]
pub fn save_work_board_prefs(state: State<'_, SlateState>, prefs: serde_json::Value) -> CmdResult<serde_json::Value> {
    state.vault().save_work_board_prefs(&prefs)
}

#[tauri::command]
pub fn work_views(state: State<'_, SlateState>) -> CmdResult<Vec<SavedView>> {
    state.vault().work_views()
}

#[tauri::command]
pub fn save_work_view(state: State<'_, SlateState>, name: String, view: serde_json::Value) -> CmdResult<SavedView> {
    state.vault().save_work_view(&name, &view)
}

#[tauri::command]
pub fn delete_work_view(state: State<'_, SlateState>, slug: String) -> CmdResult<()> {
    state.vault().delete_work_view(&slug)
}

#[tauri::command(async)]
pub fn work_board_batch(state: State<'_, SlateState>, edits: Vec<crate::core::work_batch::BoardEdit>, label: String) -> CmdResult<crate::core::work_batch::BoardReceipt> {
    state.vault().board_batch(edits, label)
}
