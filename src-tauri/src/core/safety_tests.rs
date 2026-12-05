//! --- data safety ---
//! Regression tests for the data-safety hardening (audit 2026-11, P0 1–4
//! and 6): concurrent writes, two processes on one vault, editor/disk
//! conflicts, symlink containment, dry runs, unknown arguments, out-of-order
//! undo and secrets in the agent log. Synthetic fixtures only.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use serde_json::{json, Value};

use super::demo;
use super::vault::Vault;
use crate::mcp::tools;

fn demo_vault() -> (tempfile::TempDir, Arc<Vault>) {
    let dir = tempfile::tempdir().unwrap();
    demo::write_demo_vault(dir.path()).unwrap();
    let v = Vault::open_ephemeral(dir.path()).unwrap();
    v.full_scan().unwrap();
    (dir, v)
}

/// Every file of the vault with its bytes (derived index files excluded).
fn snapshot(root: &Path) -> BTreeMap<String, Vec<u8>> {
    walkdir::WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter(|e| {
            let n = e.file_name().to_string_lossy();
            !n.starts_with("index.sqlite") && n != "write.lock"
        })
        .map(|e| (e.path().strip_prefix(root).unwrap().display().to_string(), std::fs::read(e.path()).unwrap()))
        .collect()
}

fn call(v: &Vault, tool: &str, args: Value) -> Result<Value, tools::ToolError> {
    tools::call(v, tool, &args, false, Some("test"))
}

#[test]
fn forty_concurrent_appends_lose_nothing_and_report_truthfully() {
    let (dir, v) = demo_vault();
    let path = dir.path().join("knowledge/agent-architecture-patterns.md");
    let original = std::fs::read_to_string(&path).unwrap();
    let original_body = original.split("\n---\n").nth(1).unwrap().to_string();
    let handles: Vec<_> = (0..40)
        .map(|i| {
            let v = v.clone();
            std::thread::spawn(move || call(&v, "write_note", json!({"ref": "knowledge/agent-architecture-patterns.md", "append": format!("PAR-{i:02}")})).is_ok())
        })
        .collect();
    let ok: Vec<bool> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    let text = std::fs::read_to_string(&path).unwrap();
    let present = (0..40).filter(|i| text.contains(&format!("PAR-{i:02}\n"))).count();
    assert_eq!(ok.iter().filter(|o| **o).count(), 40, "all 40 succeed");
    assert_eq!(present, 40, "all 40 appends are in the file");
    let first_body_line = original_body.trim().lines().next().unwrap();
    assert!(text.contains(first_body_line), "original body intact");
    // The log holds 40 actions whose before/after chain is consistent: undoing
    // them newest first restores the original body exactly.
    let actions = v.agent_actions(100);
    assert_eq!(actions.len(), 40);
    assert_eq!(actions.iter().filter(|a| a.undoable).count(), 1, "only the newest is undoable without force");
    for a in &actions {
        v.undo_agent_action(&a.id, false).unwrap();
    }
    let back = std::fs::read_to_string(&path).unwrap();
    assert!(!back.contains("PAR-"));
    // No temp files left anywhere.
    assert!(snapshot(dir.path()).keys().all(|k| !k.ends_with(".tmp")));
}

#[test]
fn two_vaults_on_one_folder_do_not_lose_writes() {
    // Two Vault objects stand for two processes (app + headless MCP): each has
    // its own in-process lock and index; only the lock file is shared.
    let (dir, a) = demo_vault();
    let b = Vault::open_ephemeral(dir.path()).unwrap();
    b.full_scan().unwrap();
    let handles: Vec<_> = (0..20)
        .map(|i| {
            let v = if i % 2 == 0 { a.clone() } else { b.clone() };
            std::thread::spawn(move || call(&v, "write_note", json!({"ref": "Welcome.md", "section": "Log", "append": format!("- line {i:02}")})).is_ok())
        })
        .collect();
    let ok = handles.into_iter().map(|h| h.join().unwrap()).filter(|o| *o).count();
    let text = std::fs::read_to_string(dir.path().join("Welcome.md")).unwrap();
    let present = (0..20).filter(|i| text.contains(&format!("- line {i:02}\n"))).count();
    assert_eq!((ok, present), (20, 20), "{text}");
}

#[test]
fn a_change_by_another_program_between_read_and_write_is_a_conflict() {
    let (dir, v) = demo_vault();
    let rel = "Welcome.md";
    let guard = v.write_lock().unwrap();
    let text = v.read_tracked(rel).unwrap();
    std::fs::write(dir.path().join(rel), format!("{text}\nObsidian edit\n")).unwrap();
    let err = v.write_file(rel, &format!("{text}\nagent edit\n")).unwrap_err();
    assert!(matches!(err, super::CoreError::Conflict(_)), "{err}");
    drop(guard);
    assert!(std::fs::read_to_string(dir.path().join(rel)).unwrap().contains("Obsidian edit"), "the other program's edit survives");
}

#[cfg(unix)]
#[test]
fn symlink_escapes_are_refused() {
    let (dir, v) = demo_vault();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("secret.md"), "---\ntitle: Outside\n---\nouter\n").unwrap();
    std::os::unix::fs::symlink(outside.path(), dir.path().join("knowledge/Root-Link")).unwrap();
    std::os::unix::fs::symlink(outside.path().join("secret.md"), dir.path().join("knowledge/linked.md")).unwrap();
    let before_outside = snapshot(outside.path());

    // Writes through a symlinked folder or onto a symlinked file.
    assert!(call(&v, "write_note", json!({"title": "Escape probe", "folder": "knowledge/Root-Link", "body": "x"})).is_err());
    assert!(call(&v, "write_note", json!({"title": "Escape probe", "folder": "knowledge/Root-Link", "body": "x", "dry_run": true})).is_err(), "dry run validates like the write");
    assert!(call(&v, "move_note", json!({"ref": "Welcome.md", "folder": "knowledge/Root-Link"})).is_err());
    assert!(call(&v, "move_note", json!({"ref": "Welcome.md", "folder": "knowledge/Root-Link", "dry_run": true})).is_err());
    assert!(call(&v, "move_note", json!({"ref": "Welcome.md", "folder": "/tmp/x"})).is_err(), "absolute folders are refused");
    assert!(call(&v, "upsert_task", json!({"title": "Escape task", "folder": "knowledge/Root-Link"})).is_err());
    assert!(v.write_file("knowledge/Root-Link/x.md", "x").is_err());
    assert!(v.write_file("knowledge/linked.md", "x").is_err());
    assert!(v.trash_file("knowledge/linked.md").is_err());
    assert!(v.save_note_text("knowledge/Root-Link/secret.md", "---\ntitle: Outside\n---\nchanged\n", None).is_err());
    // Reads through the link are refused too (no reading outside the vault).
    assert!(v.abs_path("knowledge/Root-Link/secret.md").is_err());
    assert!(v.read_tracked("knowledge/linked.md").is_err());
    // Hidden folders are not written.
    assert!(call(&v, "write_note", json!({"title": "Hook", "folder": ".git/hooks"})).is_err());
    assert!(call(&v, "write_note", json!({"title": "Rules", "folder": ".unboundslate"})).is_err());
    // A symlink cycle is refused, not followed.
    std::os::unix::fs::symlink(dir.path().join("knowledge/loop"), dir.path().join("knowledge/loop")).unwrap();
    assert!(v.write_file("knowledge/loop/x.md", "x").is_err());

    assert_eq!(snapshot(outside.path()), before_outside, "nothing outside the vault changed");
    // Symlinks that stay inside the vault keep working for reads.
    std::os::unix::fs::symlink(dir.path().join("knowledge"), dir.path().join("know-link")).unwrap();
    assert!(v.abs_path("know-link/page-layouts.md").is_ok());
}

/// Arguments for every write tool on the demo vault, with `dry_run: true`.
fn dry_run_calls() -> Vec<(&'static str, Value)> {
    vec![
        ("upsert_task", json!({"title": "Dry task", "client": "Acme Corp"})),
        ("upsert_task", json!({"id": "clients/acme-corp/tasks/sso-integration.md", "status": "done", "append": "- dry"})),
        ("quick_capture", json!({"text": "Dry capture tomorrow 2h"})),
        ("write_note", json!({"title": "Dry note", "body": "x"})),
        ("write_note", json!({"ref": "Welcome.md", "append": "dry"})),
        ("link_nodes", json!({"source": "Welcome.md", "target": "Architecture Workshop"})),
        ("edit_canvas", json!({"canvas": "clients/acme-corp/architecture-workshop.canvas.json", "ops": [{"op": "add", "text": "dry"}]})),
        ("annotate_pdf", json!({"asset": "assets/acme-rfp.pdf", "quote": "Inventory  updates are polled every 5 minutes", "note": "x"})),
        ("upsert_row", json!({"database": "clients/acme-corp/deals.md", "title": "Dry deal"})),
        ("upsert_row", json!({"database": "clients/acme-corp/deals.md", "row": "clients/acme-corp/deals/sso-rollout.md", "values": {"title": "SSO rollout (dry)"}})),
        ("create_from_template", json!({"template": "Meeting note", "title": "Dry meeting"})),
        ("move_note", json!({"ref": "Welcome.md", "folder": "knowledge"})),
        ("upsert_automation", json!({"name": "Dry rule", "trigger": {"kind": "task_created"}, "actions": [{"kind": "add_tag", "value": "dry"}]})),
        ("upsert_automation", json!({"id": "r-demo-merged", "remove": true})),
        ("schedule_task", json!({"task": "clients/acme-corp/tasks/latency-test-plan.md", "start": "2099-03-02T10:00", "minutes": 30})),
        ("propose_workshop", json!({"canvas":"clients/acme-corp/architecture-workshop.canvas.json","kind":"group","rows":[{"label":"Latency","members":["s1"]}]})),
        // --- content --- board actions
        ("cluster_board", json!({"canvas": "clients/acme-corp/architecture-workshop.canvas.json", "method": "lexical", "k": 2})),
        ("board_to_notes", json!({"canvas": "clients/acme-corp/architecture-workshop.canvas.json", "kind": "backlog"})),
        ("board_to_notes", json!({"canvas": "clients/acme-corp/architecture-workshop.canvas.json", "kind": "spec"})),
    ]
}

#[test]
fn every_write_tool_honours_dry_run() {
    let (dir, v) = demo_vault();
    // One real agent action, so undo_agent_change has something to preview.
    let real = call(&v, "write_note", json!({"ref": "Welcome.md", "append": "real"})).unwrap();
    let act = real["logged"]["id"].as_str().unwrap().to_string();
    // --- history --- a version to restore and a thread to resolve
    let versions = call(&v, "list_versions", json!({"ref": "Welcome.md"})).unwrap();
    let old_version = versions["versions"].as_array().unwrap().last().unwrap()["id"].as_str().unwrap().to_string();
    let thread = call(&v, "add_comment", json!({"ref": "Welcome.md", "quote": "real", "text": "Why?"})).unwrap()["result"]["thread"].as_str().unwrap().to_string();
    let mut workshop = v.board("clients/acme-corp/architecture-workshop.canvas.json").unwrap();
    workshop.canvas.extra.insert("workshopScript".into(), json!({"current":"collect"}));
    v.save_board(&workshop.path,&workshop.canvas).unwrap();
    let before = snapshot(dir.path());
    let mut covered: Vec<&str> = Vec::new();
    let mut calls = dry_run_calls();
    calls.push(("propose_note", json!({"ref": "Welcome.md", "append": "Review this wording"})));
    calls.push(("undo_agent_change", json!({"id": act})));
    calls.push(("undo_agent_session", json!({"agent": "test"})));
    // --- history ---
    calls.push(("restore_version", json!({"ref": "Welcome.md", "version": old_version})));
    calls.push(("add_comment", json!({"ref": "Welcome.md", "quote": "real", "text": "Another"})));
    calls.push(("add_comment", json!({"ref": "Welcome.md", "thread": thread, "text": "Reply"})));
    calls.push(("resolve_comment", json!({"ref": "Welcome.md", "thread": thread})));
    for (tool, mut args) in calls {
        args["dry_run"] = json!(true);
        let r = call(&v, tool, args.clone()).unwrap_or_else(|e| panic!("{tool} {args}: {e:?}"));
        assert!(r.get("logged").is_none_or(Value::is_null), "{tool} logged an action in a dry run: {r}");
        assert_eq!(snapshot(dir.path()), before, "{tool} changed files in a dry run ({args})");
        covered.push(tool);
    }
    // resolve_conflict needs a conflict; without one the dry run fails cleanly and writes nothing.
    assert!(call(&v, "resolve_conflict", json!({"id": "conf-none", "choice": "mine", "dry_run": true})).is_err());
    covered.push("resolve_conflict");
    assert_eq!(snapshot(dir.path()), before);
    for t in tools::WRITE_TOOLS {
        assert!(covered.contains(t), "write tool `{t}` has no dry-run test");
    }
    // Contract: every write tool advertises dry_run.
    let defs = tools::definitions();
    for t in tools::WRITE_TOOLS {
        let d = defs.as_array().unwrap().iter().find(|d| d["name"] == *t).unwrap();
        assert!(d["inputSchema"]["properties"].get("dry_run").is_some(), "`{t}` schema lacks dry_run");
    }
}

#[test]
fn unknown_arguments_are_rejected_before_anything_runs() {
    let (dir, v) = demo_vault();
    let before = snapshot(dir.path());
    let err = call(&v, "upsert_task", json!({"title": "Typo", "dryrun": true})).unwrap_err();
    assert!(matches!(&err, tools::ToolError::InvalidArguments(m) if m.contains("`dryrun`")), "{err:?}");
    assert!(call(&v, "write_note", json!({"title": "x", "bogus": 1})).is_err());
    assert_eq!(snapshot(dir.path()), before);
    // Documented aliases still work.
    assert!(call(&v, "get_node_context", json!({"id": "Welcome.md"})).is_ok());
}

#[test]
fn forced_out_of_order_undo_never_resurrects_reverted_content() {
    let (dir, v) = demo_vault();
    let path = dir.path().join("Welcome.md");
    let original = std::fs::read_to_string(&path).unwrap();
    let a = call(&v, "write_note", json!({"ref": "Welcome.md", "append": "LINE-A"})).unwrap()["logged"]["id"].as_str().unwrap().to_string();
    let b = call(&v, "write_note", json!({"ref": "Welcome.md", "append": "LINE-B"})).unwrap()["logged"]["id"].as_str().unwrap().to_string();
    let err = v.undo_agent_action(&a, false).unwrap_err().to_string();
    assert!(err.contains(&b), "the refusal names the newer action: {err}");
    // Forced undo of A reverts only A's line; B stays.
    v.undo_agent_action(&a, true).unwrap();
    let t = std::fs::read_to_string(&path).unwrap();
    assert!(!t.contains("LINE-A") && t.contains("LINE-B"), "{t}");
    // Forced undo of B must not bring LINE-A back.
    v.undo_agent_action(&b, true).unwrap();
    let t = std::fs::read_to_string(&path).unwrap();
    assert!(!t.contains("LINE-A") && !t.contains("LINE-B"), "{t}");
    assert_eq!(t.trim_end(), original.trim_end(), "back to the original content");

    // Overlapping edits: the forced undo restores before-A and supersedes B.
    let a = call(&v, "write_note", json!({"ref": "Welcome.md", "body": "# Welcome\n\nversion A\n"})).unwrap()["logged"]["id"].as_str().unwrap().to_string();
    let b = call(&v, "write_note", json!({"ref": "Welcome.md", "body": "# Welcome\n\nversion B\n"})).unwrap()["logged"]["id"].as_str().unwrap().to_string();
    v.undo_agent_action(&a, true).unwrap();
    let t = std::fs::read_to_string(&path).unwrap();
    assert!(!t.contains("version A") && !t.contains("version B"));
    let blocked = v.undo_agent_action(&b, true).unwrap_err().to_string();
    assert!(blocked.contains("cannot be undone any more"), "{blocked}");
    assert!(!std::fs::read_to_string(&path).unwrap().contains("version A"));
    let view = v.agent_actions(10).into_iter().find(|x| x.id == b).unwrap();
    assert_eq!(view.superseded_by.as_deref(), Some(a.as_str()));
    assert!(!view.undoable);
}

#[test]
fn secrets_stay_out_of_the_agent_log_and_undo_still_restores_them() {
    let (dir, v) = demo_vault();
    // Synthetic secret in the shape of a Google OAuth client secret.
    let secret = "GOCSPX-SyntheticTestValue0123456789";
    std::fs::write(dir.path().join("knowledge/systems.md"), format!("---\ntitle: Systems\n---\n# Systems\n\nclient_secret: {secret}\n")).unwrap();
    v.full_scan().unwrap();
    let ctx = call(&v, "get_node_context", json!({"ref": "knowledge/systems.md"})).unwrap();
    assert!(ctx["secrets_warning"].as_str().unwrap().contains("Google OAuth client secret"));
    assert!(v.secret_findings().iter().any(|(p, _)| p == "knowledge/systems.md"));
    let r = call(&v, "write_note", json!({"ref": "knowledge/systems.md", "append": "edited"})).unwrap();
    let log = std::fs::read_to_string(dir.path().join(".unboundslate/agent-log.jsonl")).unwrap();
    assert!(!log.contains(secret), "the secret is not copied into the agent log");
    v.undo_agent_action(r["logged"]["id"].as_str().unwrap(), false).unwrap();
    let back = std::fs::read_to_string(dir.path().join("knowledge/systems.md")).unwrap();
    assert!(back.contains(secret) && !back.contains("edited"), "{back}");
    // Semantic chunks do not hold it either.
    assert!(super::embedding::chunk_text(&back).iter().all(|c| !c.contains(secret)));
}

#[test]
fn editor_save_after_an_external_change_never_overwrites() {
    let (dir, v) = demo_vault();
    let rel = "knowledge/page-layouts.md";
    let base = std::fs::read_to_string(dir.path().join(rel)).unwrap();
    // An agent appends while the editor is open.
    call(&v, "write_note", json!({"ref": rel, "append": "AGENT-LINE"})).unwrap();
    let mine = format!("{base}EDITOR-LINE\n");
    let r = v.save_note_text(rel, &mine, Some(&base)).unwrap();
    let disk = std::fs::read_to_string(dir.path().join(rel)).unwrap();
    assert!(r.merged && r.conflict_copy.is_none(), "{r:?}");
    assert!(disk.contains("AGENT-LINE") && disk.contains("EDITOR-LINE"), "both kept: {disk}");
    assert_eq!(disk, r.raw, "the editor gets the merged text back");
    // The same place edited on both sides: disk untouched, the editor's text in a copy.
    let base = disk.clone();
    let theirs = base.replace("EDITOR-LINE", "EDITOR-LINE (Obsidian)");
    std::fs::write(dir.path().join(rel), &theirs).unwrap();
    let mine = base.replace("EDITOR-LINE", "EDITOR-LINE (editor)");
    let r = v.save_note_text(rel, &mine, Some(&base)).unwrap();
    assert_eq!(std::fs::read_to_string(dir.path().join(rel)).unwrap(), theirs);
    assert_eq!(std::fs::read_to_string(dir.path().join(r.conflict_copy.unwrap())).unwrap(), mine);
}

#[test]
fn a_failure_after_files_were_written_says_so() {
    let (dir, v) = demo_vault();
    let err = v
        .agent_write::<()>("test", Some("test"), || {
            v.write_file("notes/partial.md", "---\ntitle: Partial\n---\nwritten\n")?;
            Err(super::CoreError::Invalid("index failed".into()))
        })
        .unwrap_err();
    let msg = err.to_string();
    assert!(matches!(err, super::CoreError::Partial(_)), "{msg}");
    assert!(msg.contains("notes/partial.md") && msg.contains("act-"), "{msg}");
    assert!(dir.path().join("notes/partial.md").exists());
}
