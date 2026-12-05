//! Commands for opening existing pages, reviewing changes and carrying work across views.
use super::{onboarding::blocking, CmdResult, SlateState};
use crate::core::{index::NodeSummary, CoreError};
use tauri::{AppHandle, Manager, State};

fn selected(state: &SlateState, expected: &str) -> CmdResult<std::sync::Arc<crate::core::Vault>> {
    let v = state.vault();
    if v.root() != std::path::Path::new(expected) {
        return Err(CoreError::Conflict(
            "The selected vault changed. Reopen this view.".into(),
        ));
    }
    Ok(v)
}

#[tauri::command(async)]
pub fn review_databases(state: State<'_, SlateState>) -> CmdResult<Vec<NodeSummary>> {
    state.vault().list_databases()
}

#[tauri::command(async)]
pub fn create_weekly_review(
    state: State<'_, SlateState>,
    client: Option<String>,
    vault: String,
) -> CmdResult<NodeSummary> {
    selected(&state, &vault)?.create_weekly_review(client.as_deref())
}

/// A page can be requested while the initial background scan is running.
#[tauri::command]
pub async fn page_link_target(app: AppHandle, file: String) -> CmdResult<String> {
    let vault = app.state::<SlateState>().vault();
    blocking(move || {
        use crate::core::vault::{classify, FileKind};
        for path in [
            file.clone(),
            format!("{file}.md"),
            format!("{file}.markdown"),
        ] {
            if path
                .split(['/', '\\'])
                .any(|s| s.is_empty() || s.starts_with('.'))
            {
                return Err(CoreError::Invalid("expected a relative page path".into()));
            }
            let abs = vault.abs_path(&path)?;
            if !matches!(classify(&abs), FileKind::Markdown | FileKind::Canvas | FileKind::Asset | FileKind::Attachment) || !std::fs::symlink_metadata(&abs).is_ok_and(|m| m.is_file()) {
                continue;
            }
            if let Some(node) = vault.index.get_summary_by_path(&path)? {
                return Ok(node.id);
            }
            vault.index_file(&abs)?;
            if let Some(node) = vault.index.get_summary_by_path(&path)? {
                return Ok(node.id);
            }
        }
        Err(CoreError::NotFound(format!("page {file}")))
    })
    .await
}

#[tauri::command(async)]
pub fn pending_proposals(
    state: State<'_, SlateState>,
) -> CmdResult<Vec<crate::core::proposals::Pending>> {
    state.vault().pending_proposals()
}

#[tauri::command(async)]
pub fn preview_proposal(
    state: State<'_, SlateState>,
    path: String,
) -> CmdResult<crate::core::proposals::Preview> {
    state.vault().proposal_preview(&path)
}

#[tauri::command(async)]
pub fn decide_proposal(
    state: State<'_, SlateState>,
    path: String,
    revision: String,
    vault: String,
    accept: bool,
) -> CmdResult<Option<crate::core::agent::ActionView>> {
    let v = selected(&state, &vault)?;
    let (_, action) = v.agent_write("review_proposal", Some("Desktop review"), || {
        v.decide_proposal(&path, &revision, accept)
    })?;
    Ok(action)
}

#[tauri::command(async)]
pub fn copy_drawing(
    state: State<'_, SlateState>,
    path: String,
    expected: crate::core::canvas::Canvas,
    vault: String,
) -> CmdResult<crate::core::board::BoardDoc> {
    selected(&state, &vault)?.copy_drawing(&path, &expected)
}
