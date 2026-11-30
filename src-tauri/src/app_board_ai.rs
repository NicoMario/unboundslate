//! --- content ---
//! Desktop side of the AI-native board actions (core/board_ai.rs): the
//! cluster plan for the preview, board → notes through the agent journal (so
//! one Undo takes the notes and the sticky links back), the local summary and
//! the user's board templates. A child module of `app`.

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use super::{CmdResult, SlateState};
use crate::core::agent::ActionView;
use crate::core::board_ai::{BoardNotesInput, BoardNotesResult, ClusterInput, ClusterPlan};
use crate::core::canvas::Canvas;

/// Who the audit log names for actions started from the board.
const ACTOR: &str = "Board action";

/// Plan clusters for the preview; nothing is written (the board applies it as one undo step).
#[tauri::command(async)]
pub fn board_cluster_plan(state: State<'_, SlateState>, path: String, targets: Vec<String>, k: Option<usize>, method: Option<String>) -> CmdResult<ClusterPlan> {
    let (r, _) = state.vault().board_cluster(&ClusterInput { canvas: path, targets, k, method, dry_run: true })?;
    Ok(r.plan)
}

#[derive(Serialize)]
pub struct NotesOutcome {
    result: BoardNotesResult,
    /// The log entry to undo (None for a dry run).
    action: Option<ActionView>,
}

/// Spec, backlog, checklist, summary or Markdown from a board; `dry_run` lists the files.
#[tauri::command(async)]
pub fn board_notes(state: State<'_, SlateState>, path: String, kind: String, targets: Vec<String>, title: Option<String>, dry_run: bool) -> CmdResult<NotesOutcome> {
    let vault = state.vault();
    let input = BoardNotesInput { canvas: path, kind, targets, title, folder: None, dry_run };
    if dry_run {
        let (result, _) = vault.board_to_notes(&input)?;
        return Ok(NotesOutcome { result, action: None });
    }
    let (result, action) = vault.agent_write("board_to_notes", Some(ACTOR), || vault.board_to_notes(&input))?;
    Ok(NotesOutcome { result, action })
}

#[tauri::command(async)]
pub fn board_summary(state: State<'_, SlateState>, path: String) -> CmdResult<String> {
    state.vault().board_summary(&path)
}

#[tauri::command(async)]
pub fn board_templates(state: State<'_, SlateState>) -> CmdResult<Vec<Value>> {
    Ok(state.vault().board_templates())
}

#[tauri::command(async)]
pub fn save_board_template(state: State<'_, SlateState>, meta: Value, canvas: Canvas) -> CmdResult<String> {
    Ok(state.vault().save_board_template(&meta, &canvas)?.0)
}

#[tauri::command(async)]
pub fn workshop_review(state: State<'_, SlateState>, path: String, base: Canvas, next: Canvas) -> CmdResult<crate::core::board::BoardDoc> {
    let vault = state.vault();
    Ok(vault.agent_write("workshop_review", Some("Facilitator"), || vault.review_workshop(&path, &base, &next))?.0)
}

#[tauri::command(async)]
pub fn workshop_finish(state: State<'_, SlateState>, path: String, input: crate::core::workshop::Finish, dry_run: bool) -> CmdResult<crate::core::workshop::Results> {
    let vault = state.vault();
    if dry_run {
        return Ok(vault.finish_workshop(&path, &input, true)?.0);
    }
    Ok(vault.agent_write("workshop_finish", Some("Facilitator"), || vault.finish_workshop(&path, &input, false))?.0)
}
