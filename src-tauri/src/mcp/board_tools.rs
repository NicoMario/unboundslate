//! --- content ---
//! MCP tools for the AI-native board actions (core/board_ai.rs):
//! `cluster_board`, `board_to_notes` and `summarize_board`, plus the
//! `summarize_board` prompt. Writes run through `Vault::agent_write`
//! (journal, audit log, undo); every write tool has its own `dry_run`.

use serde_json::{json, Value};

use crate::core::agent::ActionView;
use crate::core::board_ai::{BoardNotesInput, ClusterInput};
use crate::core::error::{CoreError, CoreResult};
use crate::core::vault::Vault;

pub const NAMES: &[&str] = &["propose_workshop", "cluster_board", "board_to_notes", "summarize_board"];
pub const WRITE: &[&str] = &["propose_workshop", "cluster_board", "board_to_notes"];

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name":"propose_workshop","description":"Submit group or action suggestions to the facilitator's review inbox. Each row names actual public sticky ids. No cards move until human review. dry_run previews the inbox entry. Logged and undoable.",
            "inputSchema":{"type":"object","additionalProperties":false,"properties":{
                "canvas":{"type":"string"},"kind":{"enum":["group","action"],"type":"string"},
                "rows":{"type":"array","items":{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string"},"members":{"type":"array","items":{"type":"string"}}},"required":["label","members"]}},
                "dry_run":{"type":"boolean"}},"required":["canvas","kind","rows"]}
        }),
        json!({
            "name": "cluster_board",
            "title": "Cluster stickies by topic",
            "description": "Group the stickies of a whiteboard by topic, on the device: with the local embedding model when it is installed, else TF-IDF and k-means. Each group becomes a frame labelled with its most characteristic words; the stickies move into it in a tidy grid. dry_run returns the groups (label, terms, members) and the planned frames and moves without writing. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "canvas": {"type": "string", "description": "Board id, path or title"},
                "targets": {"type": "array", "items": {"type": "string"}, "description": "Sticky ids or frames (their stickies); default every sticky with text"},
                "k": {"type": "integer", "minimum": 1, "maximum": 20, "description": "Number of groups; default chosen by silhouette"},
                "method": {"type": "string", "enum": ["auto", "lexical", "semantic"], "default": "auto"},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["canvas"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        }),
        json!({
            "name": "board_to_notes",
            "title": "Board to spec, backlog or note",
            "description": "Turn a whiteboard into notes. kind `spec`: one note with a section per frame (reading order, items by votes). `backlog`: one task per sticky (targets: stickies or frames), each linking back to its board; the sticky stores a link to its task. `checklist`: one note of `- [ ]` lines. `summary`: an extractive summary (themes, top votes, reactions, decisions, open questions). `markdown`: the board as agents read it. dry_run lists every file that would be written. Logged and undoable (undo removes the notes and the links).",
            "inputSchema": {"type": "object", "properties": {
                "canvas": {"type": "string", "description": "Board id, path or title"},
                "kind": {"type": "string", "enum": ["spec", "backlog", "checklist", "summary", "markdown"]},
                "targets": {"type": "array", "items": {"type": "string"}, "description": "Stickies or frames (backlog, checklist); default all"},
                "title": {"type": "string", "description": "Title of the note (not for backlog)"},
                "folder": {"type": "string", "description": "Vault folder for the new files (default: the vault's conventions)"},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["canvas", "kind"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        }),
        json!({
            "name": "summarize_board",
            "title": "Summarise a board",
            "description": "The local extractive summary of a whiteboard (themes with their words, top voted, most reactions, decisions, open questions, open comments) plus the board described in Markdown, as material for a richer summary written by you. Save your summary with write_note, or the extractive one with board_to_notes kind `summary`. Writes nothing.",
            "inputSchema": {"type": "object", "properties": {
                "canvas": {"type": "string", "description": "Board id, path or title"}
            }, "required": ["canvas"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
    ]
}

fn parse<T: serde::de::DeserializeOwned>(a: &Value) -> CoreResult<T> {
    serde_json::from_value(if a.is_null() { json!({}) } else { a.clone() }).map_err(|e| CoreError::Invalid(e.to_string()))
}

/// Run one of [`NAMES`]; `None` for other tools.
pub fn call(vault: &Vault, name: &str, a: &Value, agent: Option<&str>) -> Option<CoreResult<(Value, Option<ActionView>)>> {
    Some((|| match name {
        "propose_workshop" => {
            let input: crate::core::workshop::Suggest = parse(a)?;
            if input.dry_run { return Ok((vault.propose_workshop(&input, agent)?.0, None)); }
            vault.agent_write(name, agent, || vault.propose_workshop(&input, agent))
        }
        "cluster_board" => {
            let input: ClusterInput = parse(a)?;
            if input.dry_run {
                let (r, _) = vault.board_cluster(&input)?;
                return Ok((serde_json::to_value(r)?, None));
            }
            let (r, action) = vault.agent_write("cluster_board", agent, || vault.board_cluster(&input))?;
            Ok((serde_json::to_value(r)?, action))
        }
        "board_to_notes" => {
            let input: BoardNotesInput = parse(a)?;
            if input.dry_run {
                let (r, _) = vault.board_to_notes(&input)?;
                return Ok((serde_json::to_value(r)?, None));
            }
            let (r, action) = vault.agent_write("board_to_notes", agent, || vault.board_to_notes(&input))?;
            Ok((serde_json::to_value(r)?, action))
        }
        "summarize_board" => {
            let canvas = a.get("canvas").and_then(Value::as_str).ok_or_else(|| CoreError::Invalid("missing field `canvas`".into()))?;
            let b = vault.board(canvas)?;
            Ok((json!({ "path": b.path, "summary": vault.board_summary(canvas)?, "board": b.topology.markdown }), None))
        }
        _ => Err(CoreError::Invalid(format!("unknown board tool `{name}`"))),
    })())
}

/// The `summarize_board` prompt (MCP `prompts/list`).
pub fn prompts() -> Value {
    json!([{
        "name": "summarize_board",
        "title": "Summarise a whiteboard",
        "description": "Write a rich summary of a workshop board from its local extractive summary and its full description.",
        "arguments": [
            {"name": "board", "description": "Board id, path or title", "required": true},
            {"name": "audience", "description": "Who reads the summary (default: the client)", "required": false}
        ]
    }])
}

/// `prompts/get` for `summarize_board`.
pub fn get_prompt(vault: &Vault, name: &str, args: &Value) -> Result<Value, String> {
    if name != "summarize_board" {
        return Err(format!("prompt `{name}` not found"));
    }
    let board = args.get("board").and_then(Value::as_str).ok_or("argument `board` is required")?;
    let audience = args.get("audience").and_then(Value::as_str).unwrap_or("the client");
    let b = vault.board(board).map_err(|e| e.to_string())?;
    let summary = vault.board_summary(board).map_err(|e| e.to_string())?;
    let text = format!(
        "Write a summary of the workshop board “{}” for {audience}. Start with three sentences on what the group concluded, then themes (with the strongest stickies quoted), decisions, open questions and next steps with owners where the board names them. Keep the board's wording; do not invent facts. Save it with write_note (type note, link [[{}]]).\n\n## Local extractive summary\n\n{summary}\n\n## The board\n\n{}",
        b.canvas.title.clone().unwrap_or_else(|| b.path.clone()),
        b.canvas.title.clone().unwrap_or_else(|| b.path.clone()),
        b.topology.markdown
    );
    Ok(json!({ "description": "Summarise a whiteboard", "messages": [{ "role": "user", "content": { "type": "text", "text": text } }] }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::board_ai::tests::{fixture, purity};

    fn vault() -> (tempfile::TempDir, std::sync::Arc<Vault>, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let b = v.create_board("Feedback wall", "boards", None).unwrap();
        let (c, _) = fixture();
        let mut canvas = b.canvas.clone();
        canvas.nodes = c.nodes;
        v.save_board(&b.path, &canvas).unwrap();
        (dir, v, b.path)
    }

    #[test]
    fn mcp_cluster_dry_run_real_and_undo() {
        let (_d, v, path) = vault();
        let before = std::fs::read_to_string(v.abs_path(&path).unwrap()).unwrap();
        let dry = crate::mcp::tools::call(&v, "cluster_board", &json!({"canvas": path, "method": "lexical", "dry_run": true}), false, Some("agent")).unwrap();
        assert_eq!(dry["dry_run"], true);
        assert_eq!(dry["plan"]["groups"].as_array().unwrap().len(), 5);
        assert_eq!(std::fs::read_to_string(v.abs_path(&path).unwrap()).unwrap(), before, "dry run wrote nothing");
        assert!(v.agent_actions(10).is_empty());
        let real = crate::mcp::tools::call(&v, "cluster_board", &json!({"canvas": path, "method": "lexical"}), false, Some("agent")).unwrap();
        let plan: crate::core::board_ai::ClusterPlan = serde_json::from_value(real["plan"].clone()).unwrap();
        assert!(purity(&plan, &fixture().1) >= 0.8);
        let id = real["logged"]["id"].as_str().unwrap().to_string();
        assert_eq!(v.board(&path).unwrap().canvas.nodes.len(), 205);
        crate::mcp::tools::call(&v, "undo_agent_change", &json!({"id": id}), false, Some("agent")).unwrap();
        assert_eq!(std::fs::read_to_string(v.abs_path(&path).unwrap()).unwrap(), before);
    }

    #[test]
    fn mcp_notes_summary_prompt_and_read_only() {
        let (_d, v, path) = vault();
        let dry = crate::mcp::tools::call(&v, "board_to_notes", &json!({"canvas": path, "kind": "backlog", "targets": ["s1", "s2", "s3"], "dry_run": true}), false, None).unwrap();
        assert_eq!(dry["created"].as_array().unwrap().len(), 3);
        assert!(dry.get("logged").is_none_or(Value::is_null));
        let spec = crate::mcp::tools::call(&v, "board_to_notes", &json!({"canvas": path, "kind": "summary"}), false, None).unwrap();
        assert!(spec["logged"]["id"].is_string());
        let s = crate::mcp::tools::call(&v, "summarize_board", &json!({"canvas": "Feedback wall"}), true, None).unwrap();
        assert!(s["summary"].as_str().unwrap().contains("200 stickies"));
        assert!(crate::mcp::tools::call(&v, "board_to_notes", &json!({"canvas": path, "kind": "spec"}), true, None).is_err(), "read-only refuses writes");
        assert!(crate::mcp::tools::call(&v, "cluster_board", &json!({"canvas": path, "dryrun": true}), false, None).is_err(), "unknown arguments are refused");
        let p = get_prompt(&v, "summarize_board", &json!({"board": "Feedback wall"})).unwrap();
        assert!(p["messages"][0]["content"]["text"].as_str().unwrap().contains("Local extractive summary"));
    }
}
