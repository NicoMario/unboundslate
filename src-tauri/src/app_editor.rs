//! --- editor ---
//! Desktop commands of the Knowledge editor: attachments dropped or pasted
//! into a note and daily notes (core/editor_files.rs). A child module of
//! `app` (uses its state).

use std::path::PathBuf;

use chrono::{Local, NaiveDate};
use tauri::{AppHandle, Emitter, State};

use super::{CmdResult, SlateState};
use crate::core::editor_files::{self, Attachment, DailyConfig, DailyNote};
use crate::core::{CoreError, Vault};

/// Index in the background (OCR of an image can take a second); the UI
/// shows the file from its path at once and refreshes on `indexed`.
fn index_later(app: AppHandle, vault: std::sync::Arc<Vault>, a: &Attachment) {
    if !a.indexed {
        return;
    }
    let a = a.clone();
    std::thread::spawn(move || {
        if let Err(e) = editor_files::index_attachment(&vault, &a) {
            tracing::warn!("indexing {}: {e}", a.path);
        }
        let _ = app.emit("attachment-indexed", &a.path);
    });
}

/// Pasted or dropped file bytes (base64) → `assets/`.
#[tauri::command(async)]
pub fn save_attachment(app: AppHandle, state: State<'_, SlateState>, name: String, data: String) -> CmdResult<Attachment> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| CoreError::Invalid(format!("not base64: {e}")))?;
    let vault = state.vault();
    let a = editor_files::save_attachment(&vault, &name, &bytes)?;
    index_later(app, vault, &a);
    Ok(a)
}

/// A file dropped from Finder (its path) → `assets/`.
#[tauri::command(async)]
pub fn import_attachment(app: AppHandle, state: State<'_, SlateState>, path: String) -> CmdResult<Attachment> {
    let vault = state.vault();
    let a = editor_files::import_attachment(&vault, &PathBuf::from(path))?;
    index_later(app, vault, &a);
    Ok(a)
}

/// Show an attachment of the vault in Finder (files the app does not display).
#[tauri::command]
pub fn reveal_attachment(state: State<'_, SlateState>, path: String) -> CmdResult<()> {
    let abs = state.vault().abs_path(&path)?;
    if !abs.is_file() {
        return Err(CoreError::NotFound(path));
    }
    #[cfg(target_os = "macos")]
    std::process::Command::new("open").arg("-R").arg(&abs).status().map_err(|e| CoreError::Invalid(e.to_string()))?;
    Ok(())
}

#[tauri::command(async)]
pub fn daily_config(state: State<'_, SlateState>) -> CmdResult<DailyConfig> {
    Ok(editor_files::daily_config(&state.vault()))
}

#[tauri::command(async)]
pub fn save_daily_config(state: State<'_, SlateState>, config: DailyConfig) -> CmdResult<DailyConfig> {
    editor_files::save_daily_config(&state.vault(), &config)
}

/// The daily note of `date` (default today); `create` writes a missing one.
#[tauri::command(async)]
pub fn daily_note(state: State<'_, SlateState>, date: Option<String>, create: bool) -> CmdResult<DailyNote> {
    let now = Local::now().naive_local();
    let day = match date.as_deref() {
        Some(d) => NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|e| CoreError::Invalid(format!("date `{d}`: {e}")))?,
        None => now.date(),
    };
    editor_files::daily_note(&state.vault(), day, create, now)
}

/// When `path` is a daily note: its day with the neighbours, else null.
#[tauri::command(async)]
pub fn daily_of(state: State<'_, SlateState>, path: String) -> CmdResult<Option<DailyNote>> {
    let vault = state.vault();
    match editor_files::daily_date_of(&vault, &path) {
        Some(day) => Ok(Some(editor_files::daily_note(&vault, day, false, Local::now().naive_local())?)),
        None => Ok(None),
    }
}
