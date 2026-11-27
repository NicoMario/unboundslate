//! --- windows ---
//! What the platform can do, for the UI (Settings shows it; agents get the
//! same object in `get_schema` under `platform`). See core/platform.rs.

use serde_json::Value;
use tauri::State;

use super::SlateState;

/// `{os, ocr: {available, engine, note}, secrets, file_manager, modifier, capture_shortcut, paths}`.
#[tauri::command]
pub fn platform_info(state: State<'_, SlateState>) -> Value {
    crate::core::platform::capabilities(state.vault().recognizer_name())
}
