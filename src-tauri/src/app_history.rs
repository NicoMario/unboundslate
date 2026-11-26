//! --- history --- Desktop commands for version history, inline comments
//! and extensions (core/history.rs, core/comments.rs, core/extensions.rs),
//! and the `usext:` protocol that serves extension frames. A child module
//! of `app` (uses its state).

use serde::Serialize;
use tauri::State;

use super::{CmdResult, SlateState};
use crate::config;
use crate::core::comments::{Anchor, CommentAuthor, CommentFile, Located, NewThread, Thread};
use crate::core::extensions::{ExtensionHost, ExtensionInfo, FRAME_CSP};
use crate::core::history::{Author, Restored, VersionInfo};

fn you(state: &State<'_, SlateState>) -> CommentAuthor {
    CommentAuthor::you(state.config.lock().ok().map(|c| c.display_name()))
}

fn host() -> ExtensionHost {
    ExtensionHost::new(config::config_dir())
}

// --- Version history ---

#[tauri::command(async)]
pub fn history_list(state: State<'_, SlateState>, path: String) -> CmdResult<Vec<VersionInfo>> {
    state.vault().list_versions(&path, 200)
}

#[tauri::command(async)]
pub fn history_get(state: State<'_, SlateState>, path: String, version: String) -> CmdResult<String> {
    state.vault().get_version_text(&path, &version)
}

/// Restore as a new save; the result carries the previous text for Undo.
#[tauri::command(async)]
pub fn history_restore(state: State<'_, SlateState>, path: String, version: String) -> CmdResult<Restored> {
    state.vault().restore_version(&path, &version, Some(&Author::you()))
}

/// Undo of a restore (refused when the file changed since).
#[tauri::command(async)]
pub fn history_undo_restore(state: State<'_, SlateState>, path: String, previous: String, restored: String) -> CmdResult<()> {
    state.vault().undo_restore(&path, &previous, &restored)
}

/// The note was closed: the next edit starts a new snapshot.
#[tauri::command(async)]
pub fn history_close(state: State<'_, SlateState>, path: String) -> CmdResult<()> {
    state.vault().history_close(&path)
}

// --- Inline comments ---

#[derive(Serialize)]
pub struct CommentsView {
    pub file: CommentFile,
    pub located: Vec<Located>,
}

#[tauri::command(async)]
pub fn comments_get(state: State<'_, SlateState>, note: String) -> CmdResult<CommentsView> {
    let (file, located) = state.vault().comments(&note)?;
    Ok(CommentsView { file, located })
}

#[tauri::command(async)]
pub fn comments_add(state: State<'_, SlateState>, note: String, anchor: Anchor, text: String) -> CmdResult<Thread> {
    let author = you(&state);
    state.vault().add_comment_thread(&note, NewThread { anchor, text }, author)
}

#[tauri::command(async)]
pub fn comments_reply(state: State<'_, SlateState>, note: String, thread: String, text: String) -> CmdResult<Thread> {
    let author = you(&state);
    state.vault().reply_comment(&note, &thread, &text, author)
}

#[tauri::command(async)]
pub fn comments_resolve(state: State<'_, SlateState>, note: String, thread: String, resolved: bool) -> CmdResult<Thread> {
    let author = you(&state);
    state.vault().set_thread_resolved(&note, &thread, resolved, author)
}

#[tauri::command(async)]
pub fn comments_edit(state: State<'_, SlateState>, note: String, thread: String, comment: String, text: String) -> CmdResult<Thread> {
    state.vault().edit_comment(&note, &thread, &comment, &text)
}

/// Delete a comment (or the thread with its first comment); returns the file before for Undo.
#[tauri::command(async)]
pub fn comments_delete(state: State<'_, SlateState>, note: String, thread: String, comment: Option<String>) -> CmdResult<CommentFile> {
    state.vault().delete_comment(&note, &thread, comment.as_deref())
}

#[tauri::command(async)]
pub fn comments_restore(state: State<'_, SlateState>, file: CommentFile) -> CmdResult<()> {
    state.vault().restore_comment_file(&file)
}

// --- Extensions ---

#[tauri::command(async)]
pub fn extensions_list() -> CmdResult<Vec<ExtensionInfo>> {
    let h = host();
    h.seed()?;
    Ok(h.list())
}

#[tauri::command(async)]
pub fn extension_approve(id: String, hash: String) -> CmdResult<ExtensionInfo> {
    host().approve(&id, &hash)
}

#[tauri::command(async)]
pub fn extension_set_enabled(id: String, enabled: bool) -> CmdResult<ExtensionInfo> {
    host().set_enabled(&id, enabled)
}

/// An extension's proposed body for a note: `dry_run` previews it, else it
/// is saved through the agent pipeline (logged as `extension:<id>`, undoable).
#[tauri::command(async)]
pub fn extension_apply_edit(state: State<'_, SlateState>, id: String, path: String, body: String, base: String, dry_run: bool) -> CmdResult<serde_json::Value> {
    host().apply_edit(&state.vault(), &id, &path, &body, &base, dry_run)
}

/// `usext://localhost/<id>/<hash>/`: the frame document of an enabled
/// extension with exactly that code, with its own restrictive CSP.
pub fn extension_protocol(request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let path = request.uri().path().trim_matches('/').to_string();
    let mut parts = path.split('/');
    let (id, hash) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let respond = |status: u16, body: Vec<u8>| {
        tauri::http::Response::builder()
            .status(status)
            .header("Content-Type", "text/html; charset=utf-8")
            .header("Content-Security-Policy", FRAME_CSP)
            .header("X-Content-Type-Options", "nosniff")
            .body(body)
            .unwrap_or_default()
    };
    match host().frame_html(id, hash) {
        Ok(html) => respond(200, html.into_bytes()),
        Err(e) => respond(404, e.to_string().into_bytes()),
    }
}
