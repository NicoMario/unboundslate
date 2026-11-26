//! --- history --- MCP tools for version history and inline comments
//! (core/history.rs, core/comments.rs). Writes run through `agent_write`
//! (audit log, undo); `dry_run: true` previews them through `review::preview`.

use serde_json::{json, Value};

use super::tools::ToolError;
use crate::core::agent::ActionView;
use crate::core::comments::{CommentAuthor, NewThread};
use crate::core::vault::Vault;

pub const NAMES: &[&str] = &["list_versions", "get_version", "restore_version", "list_comments", "add_comment", "resolve_comment"];
pub const WRITE: &[&str] = &["restore_version", "add_comment", "resolve_comment"];

pub fn definitions() -> Vec<Value> {
    let r = json!({"type": "string", "description": "Note or board: id, title or vault path"});
    vec![
        json!({
            "name": "list_versions",
            "title": "List the versions of a note or board",
            "description": "The version history of one note or board, newest first: local snapshots (taken on save, at most one per 5 minutes of editing, on close, before and after every agent write, on restore; kept 7 days, then daily for 90 days) and, when the vault is a Git repository, the commits that changed the file. Each entry: id, time, author (you / agent name / extension / external / git), reason, size, and whether it equals the file now.",
            "inputSchema": {"type": "object", "properties": {"ref": r, "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 50}}, "required": ["ref"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "get_version",
            "title": "Read one version",
            "description": "The exact text of one version (id from list_versions). With `diff: true` a line diff from that version to the file as it is now instead.",
            "inputSchema": {"type": "object", "properties": {"ref": r, "version": {"type": "string"}, "diff": {"type": "boolean", "default": false}}, "required": ["ref", "version"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "restore_version",
            "title": "Restore a version",
            "description": "Write a version back as a new save: the file gets exactly that version's bytes; the replaced content stays in the history. Logged and undoable (undo_agent_change). Use dry_run first to see the diff.",
            "inputSchema": {"type": "object", "properties": {"ref": r, "version": {"type": "string"}, "dry_run": {"type": "boolean", "default": false}}, "required": ["ref", "version"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "list_comments",
            "title": "List inline comments",
            "description": "Comment threads on a note: the quoted text, where it is now (`exact`, `fuzzy` after edits inside the quote, or `orphaned` when the text is gone — the thread is kept), the line, status (open/resolved) and every comment with author and time. Comments live in .unboundslate/comments/, never in the Markdown.",
            "inputSchema": {"type": "object", "properties": {"ref": r, "include_resolved": {"type": "boolean", "default": false}}, "required": ["ref"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "add_comment",
            "title": "Comment on a note",
            "description": "Start a thread on a passage (`quote`: the text as it reads, without Markdown markup; `occurrence` when it appears more than once) or reply to a thread (`thread`). The note file is not changed. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "ref": r,
                "text": {"type": "string", "description": "The comment"},
                "quote": {"type": "string", "description": "Passage to comment on (new thread)"},
                "occurrence": {"type": "integer", "minimum": 1},
                "thread": {"type": "string", "description": "Reply to this thread instead"},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["ref", "text"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        }),
        json!({
            "name": "resolve_comment",
            "title": "Resolve or reopen a comment thread",
            "description": "Mark a thread resolved (`resolved: true`, default) or open it again. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {"ref": r, "thread": {"type": "string"}, "resolved": {"type": "boolean", "default": true}, "dry_run": {"type": "boolean", "default": false}}, "required": ["ref", "thread"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
        }),
    ]
}

fn s<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str).filter(|v| !v.trim().is_empty())
}

fn need<'a>(a: &'a Value, k: &str) -> Result<&'a str, ToolError> {
    s(a, k).ok_or_else(|| ToolError::InvalidArguments(format!("missing `{k}`")))
}

fn path_of(vault: &Vault, reference: &str) -> Result<String, ToolError> {
    Ok(vault.index.resolve(reference)?.ok_or_else(|| ToolError::Failed(format!("not found: {reference}")))?.path)
}

/// Run a write through the pipeline, or preview it.
fn write<R: serde::Serialize>(vault: &Vault, tool: &str, agent: Option<&str>, dry: bool, f: impl FnOnce() -> crate::core::CoreResult<(R, String)>) -> Result<(Value, Option<ActionView>), ToolError> {
    if dry {
        let (r, diffs) = crate::core::review::preview(|| vault.agent_write(tool, agent, f));
        let (value, _) = r?;
        let mut v = json!({"result": value});
        v["dry_run"] = json!(true);
        v["would_change"] = json!(diffs.iter().map(|d| json!({"path": d.path, "change": d.change, "diff": d.diff})).collect::<Vec<_>>());
        v["note"] = json!("Preview: nothing was written or logged.");
        return Ok((v, None));
    }
    let (value, action) = vault.agent_write(tool, agent, f)?;
    Ok((json!({"result": value}), action))
}

/// Execute one of [`NAMES`]. Returns the value and, for writes, the log entry.
pub fn call(vault: &Vault, name: &str, a: &Value, agent: Option<&str>) -> Result<(Value, Option<ActionView>), ToolError> {
    let dry = a.get("dry_run").and_then(Value::as_bool).unwrap_or(false);
    match name {
        "list_versions" => {
            let path = path_of(vault, need(a, "ref")?)?;
            let limit = a.get("limit").and_then(Value::as_u64).unwrap_or(50).clamp(1, 500) as usize;
            let versions = vault.list_versions(&path, limit)?;
            Ok((json!({"path": path, "count": versions.len(), "versions": versions}), None))
        }
        "get_version" => {
            let path = path_of(vault, need(a, "ref")?)?;
            let version = need(a, "version")?;
            let text = vault.get_version_text(&path, version)?;
            if a.get("diff").and_then(Value::as_bool).unwrap_or(false) {
                let now = vault.current_text(&path)?.unwrap_or_default();
                return Ok((json!({"path": path, "version": version, "diff_to_current": crate::core::agent::line_diff(&text, &now), "identical": text == now}), None));
            }
            Ok((json!({"path": path, "version": version, "text": text}), None))
        }
        "restore_version" => {
            let path = path_of(vault, need(a, "ref")?)?;
            let version = need(a, "version")?.to_string();
            write(vault, "restore_version", agent, dry, || {
                let r = vault.restore_version(&path, &version, None)?;
                let summary = format!("Restored version {version} of {path}");
                Ok((json!({"path": r.path, "version": r.version, "bytes": r.raw.len()}), summary))
            })
        }
        "list_comments" => {
            let reference = need(a, "ref")?;
            let all = a.get("include_resolved").and_then(Value::as_bool).unwrap_or(false);
            let (file, located) = vault.comments(reference)?;
            let threads: Vec<Value> = located
                .into_iter()
                .filter(|l| all || l.thread.status != "resolved")
                .map(|l| {
                    json!({
                        "thread": l.thread.id, "status": l.thread.status, "anchor": l.state, "line": l.line,
                        "quote": l.thread.anchor.quote, "found": l.found,
                        "comments": l.thread.comments,
                    })
                })
                .collect();
            Ok((json!({"path": file.path, "count": threads.len(), "threads": threads}), None))
        }
        "add_comment" => {
            let reference = need(a, "ref")?.to_string();
            let text = need(a, "text")?.to_string();
            let author = CommentAuthor::agent(agent);
            if let Some(thread) = s(a, "thread").map(str::to_string) {
                return write(vault, "add_comment", agent, dry, || {
                    let t = vault.reply_comment(&reference, &thread, &text, author)?;
                    Ok((json!({"thread": t.id, "comments": t.comments.len()}), format!("Replied to a comment on {reference}")))
                });
            }
            let quote = s(a, "quote").ok_or_else(|| ToolError::InvalidArguments("pass `quote` (new thread) or `thread` (reply)".into()))?.to_string();
            let occurrence = a.get("occurrence").and_then(Value::as_u64).map(|n| n as usize);
            write(vault, "add_comment", agent, dry, || {
                let anchor = vault.anchor_for_quote(&reference, &quote, occurrence)?;
                let t = vault.add_comment_thread(&reference, NewThread { anchor, text }, author)?;
                let short: String = quote.chars().take(40).collect();
                Ok((json!({"thread": t.id}), format!("Commented on “{short}” in {reference}")))
            })
        }
        "resolve_comment" => {
            let reference = need(a, "ref")?.to_string();
            let thread = need(a, "thread")?.to_string();
            let resolved = a.get("resolved").and_then(Value::as_bool).unwrap_or(true);
            write(vault, "resolve_comment", agent, dry, || {
                let t = vault.set_thread_resolved(&reference, &thread, resolved, CommentAuthor::agent(agent))?;
                Ok((json!({"thread": t.id, "status": t.status}), format!("{} a comment thread on {reference}", if resolved { "Resolved" } else { "Reopened" })))
            })
        }
        other => Err(ToolError::UnknownTool(other.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::super::tools;
    use serde_json::json;

    #[test]
    fn versions_and_comments_over_mcp() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("plan.md"), "# Plan\n\nThe budget is approved for Q1.\n").unwrap();
        let v = crate::core::vault::Vault::open(d.path()).unwrap();
        v.full_scan().unwrap();
        let before = std::fs::read_to_string(d.path().join("plan.md")).unwrap();
        v.save_note_text("plan.md", "# Plan\n\nThe budget is approved for Q2.\n", Some(&before)).unwrap();
        let list = tools::call(&v, "list_versions", &json!({"ref": "plan.md"}), false, Some("claude-code")).unwrap();
        assert_eq!(list["count"], 2, "{list}");
        let old = list["versions"][1]["id"].as_str().unwrap().to_string();
        let got = tools::call(&v, "get_version", &json!({"ref": "plan.md", "version": old}), false, None).unwrap();
        assert_eq!(got["text"], before);
        // Dry run, then the restore, then undo.
        let dry = tools::call(&v, "restore_version", &json!({"ref": "plan.md", "version": old, "dry_run": true}), false, Some("claude-code")).unwrap();
        assert_eq!(dry["dry_run"], true);
        assert!(std::fs::read_to_string(d.path().join("plan.md")).unwrap().contains("Q2"));
        let done = tools::call(&v, "restore_version", &json!({"ref": "plan.md", "version": old}), false, Some("claude-code")).unwrap();
        assert_eq!(std::fs::read_to_string(d.path().join("plan.md")).unwrap(), before);
        let restored = tools::call(&v, "list_versions", &json!({"ref": "plan.md"}), false, None).unwrap();
        assert_eq!(restored["versions"][0]["reason"], "restore");
        tools::call(&v, "undo_agent_change", &json!({"id": done["logged"]["id"]}), false, Some("claude-code")).unwrap();
        assert!(std::fs::read_to_string(d.path().join("plan.md")).unwrap().contains("Q2"));
        // Comments.
        let dry = tools::call(&v, "add_comment", &json!({"ref": "plan.md", "quote": "budget is approved", "text": "Q2?", "dry_run": true}), false, Some("claude-code")).unwrap();
        assert_eq!(dry["dry_run"], true);
        assert_eq!(tools::call(&v, "list_comments", &json!({"ref": "plan.md"}), false, None).unwrap()["count"], 0);
        let added = tools::call(&v, "add_comment", &json!({"ref": "plan.md", "quote": "budget is approved", "text": "Q2?"}), false, Some("claude-code")).unwrap();
        let thread = added["result"]["thread"].as_str().unwrap().to_string();
        let ctx = tools::call(&v, "get_node_context", &json!({"ref": "plan.md"}), false, None).unwrap();
        assert_eq!(ctx["comments"]["open"][0]["quote"], "budget is approved", "{ctx}");
        tools::call(&v, "resolve_comment", &json!({"ref": "plan.md", "thread": thread}), false, Some("claude-code")).unwrap();
        assert_eq!(tools::call(&v, "list_comments", &json!({"ref": "plan.md", "include_resolved": true}), false, None).unwrap()["threads"][0]["status"], "resolved");
        let undo = tools::call(&v, "undo_agent_change", &json!({"id": tools::call(&v, "get_agent_activity", &json!({"limit": 1}), false, None).unwrap()["actions"][0]["id"]}), false, None);
        assert!(undo.is_ok(), "{undo:?}");
        assert_eq!(tools::call(&v, "list_comments", &json!({"ref": "plan.md"}), false, None).unwrap()["count"], 1, "reopened by undo");
        // Read-only servers cannot write.
        assert!(tools::call(&v, "add_comment", &json!({"ref": "plan.md", "quote": "Plan", "text": "x"}), true, None).is_err());
        assert_eq!(std::fs::read_to_string(d.path().join("plan.md")).unwrap(), "# Plan\n\nThe budget is approved for Q2.\n", "comments never touch the note");
    }
}
