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
    // --- windows --- Finder on macOS, Explorer on Windows
    crate::core::platform::reveal(&abs).map_err(|e| CoreError::Invalid(e.to_string()))?;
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

// ---------------------------------------------------------------------------
// ⌘W closes the active note tab (Knowledge tabs). Tauri's default macOS menu
// binds ⌘W to "Close Window", which the page never sees; this menu is the
// default one with that item replaced by "Close Tab", which asks the page
// (the page closes the window itself when there is no tab to close).

const CLOSE_TAB: &str = "us-close-tab";

// --- windows ---
/// The app menu on macOS. Windows gets none: a menu there is a File/Edit row
/// inside the window, and the page handles Ctrl+W itself (src/App.tsx).
pub fn with_app_menu<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    if cfg!(target_os = "macos") {
        builder.menu(app_menu)
    } else {
        builder
    }
}

pub fn app_menu<R: tauri::Runtime>(app: &AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID};
    // --- windows --- only the macOS app menu has the app submenu with "About"
    #[cfg(target_os = "macos")]
    let pkg = app.package_info();
    #[cfg(target_os = "macos")]
    let about = tauri::menu::AboutMetadata { name: Some(pkg.name.clone()), version: Some(pkg.version.to_string()), ..Default::default() };
    let close_tab = MenuItem::with_id(app, CLOSE_TAB, "Close Tab", true, Some("CmdOrCtrl+W"))?;
    Menu::with_items(
        app,
        &[
            #[cfg(target_os = "macos")]
            &Submenu::with_items(
                app,
                pkg.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "File", true, &[&close_tab])?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            #[cfg(target_os = "macos")]
            &Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
            )?,
            &Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Help", true, &[])?,
        ],
    )
}

pub fn on_menu_event<R: tauri::Runtime>(app: &AppHandle<R>, event: tauri::menu::MenuEvent) {
    use tauri::Manager;
    if event.id() != CLOSE_TAB {
        return;
    }
    let focused = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false));
    match focused {
        // The main window decides: a note tab, or the window.
        Some(w) if w.label() == "main" => {
            let _ = app.emit_to("main", "close-tab", ());
        }
        // Other windows (quick capture) close as before.
        Some(w) => {
            let _ = w.close();
        }
        None => {}
    }
}
