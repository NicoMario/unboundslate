//! --- data safety ---
//! Acceptance checks on a COPY of a real vault (never on the original):
//! dry runs, editor saves after external changes, symlink escapes and
//! concurrent agent writes. They change the vault they run on, so they are
//! ignored by default and need the path of a throw-away copy:
//!
//!     UNBOUNDSLATE_ACCEPT_VAULT=<copy> [UNBOUNDSLATE_ACCEPT_OUTSIDE=<dir the copy's links point to>] \
//!       cargo test --release --test data_safety_acceptance -- --ignored --nocapture --test-threads 1
//!
//! Each test prints one JSON line with its counts. No vault content is
//! printed or stored (paths and counts only).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Value};
use unboundslate_lib::core::Vault;
use unboundslate_lib::mcp::tools;

fn vault_path() -> Option<PathBuf> {
    std::env::var_os("UNBOUNDSLATE_ACCEPT_VAULT").map(PathBuf::from)
}

fn open(root: &Path) -> Arc<Vault> {
    let v = Vault::open_ephemeral(root).unwrap();
    v.full_scan().unwrap();
    v
}

fn snapshot(root: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut out = BTreeMap::new();
    for e in walkdir::WalkDir::new(root).follow_links(false).into_iter().filter_map(Result::ok) {
        if !e.file_type().is_file() {
            continue;
        }
        let n = e.file_name().to_string_lossy();
        if n.starts_with("index.sqlite") || n == "write.lock" {
            continue;
        }
        let rel = e.path().strip_prefix(root).unwrap().display().to_string();
        out.insert(rel, std::fs::read(e.path()).unwrap_or_default());
    }
    out
}

fn markdown_paths(v: &Vault) -> Vec<String> {
    let mut p: Vec<String> = v.index.all_paths().unwrap().into_iter().filter(|p| p.ends_with(".md")).collect();
    p.sort();
    p
}

fn call(v: &Vault, tool: &str, args: Value) -> Result<Value, tools::ToolError> {
    tools::call(v, tool, &args, false, Some("acceptance"))
}

#[test]
#[ignore]
fn accept_dry_run_changes_no_byte() {
    let Some(root) = vault_path() else { return };
    let v = open(&root);
    let before = snapshot(&root);
    let notes = markdown_paths(&v);
    let canvases: Vec<String> = v.list_canvases().unwrap().into_iter().map(|c| c.path).collect();
    let databases: Vec<String> = v.list_databases().unwrap_or_default().into_iter().map(|d| d.path).collect();
    let templates: Vec<String> = v.list_templates().unwrap_or_default().into_iter().map(|t| t.path).collect();
    let pdfs: Vec<String> = v.index.all_paths().unwrap().into_iter().filter(|p| p.ends_with(".pdf")).collect();
    let mut calls: Vec<(&str, Value)> = Vec::new();
    for n in notes.iter().take(60) {
        calls.push(("write_note", json!({"ref": n, "append": "DRY"})));
        calls.push(("write_note", json!({"ref": n, "fields": {"status": "review"}})));
        calls.push(("upsert_task", json!({"id": n, "status": "done"})));
        calls.push(("link_nodes", json!({"source": n, "target": notes[0]})));
        calls.push(("move_note", json!({"ref": n, "folder": "99 Dry"})));
        calls.push(("schedule_task", json!({"task": n, "start": "2099-03-02T10:00", "minutes": 30})));
    }
    calls.push(("write_note", json!({"title": "Dry new note", "body": "x"})));
    calls.push(("upsert_task", json!({"title": "Dry new task"})));
    calls.push(("quick_capture", json!({"text": "Dry capture morgen 2h"})));
    for c in canvases.iter().take(10) {
        calls.push(("edit_canvas", json!({"canvas": c, "ops": [{"op": "add", "text": "DRY"}]})));
    }
    for d in &databases {
        calls.push(("upsert_row", json!({"database": d, "title": "Dry row"})));
    }
    for t in templates.iter().take(10) {
        calls.push(("create_from_template", json!({"template": t, "title": "Dry from template"})));
    }
    for p in pdfs.iter().take(3) {
        calls.push(("annotate_pdf", json!({"asset": p, "quote": "a", "note": "DRY"})));
    }
    calls.push(("upsert_automation", json!({"name": "Dry rule", "trigger": {"kind": "task_created"}, "actions": [{"kind": "add_tag", "value": "dry"}]})));
    calls.push(("resolve_conflict", json!({"id": "conf-none", "choice": "mine"})));
    calls.push(("undo_agent_change", json!({"id": "act-none"})));
    let (mut ok, mut refused, mut per_tool) = (0, 0, BTreeMap::<&str, usize>::new());
    for (tool, mut args) in calls {
        args["dry_run"] = json!(true);
        match call(&v, tool, args) {
            Ok(r) => {
                assert!(r.get("logged").is_none_or(Value::is_null), "{tool} logged in a dry run");
                ok += 1;
            }
            Err(_) => refused += 1,
        }
        *per_tool.entry(tool).or_default() += 1;
    }
    let after = snapshot(&root);
    let changed: Vec<&String> = before.keys().chain(after.keys()).filter(|k| before.get(*k) != after.get(*k)).collect();
    println!("{}", json!({"test": "dry_run", "calls": ok + refused, "ok": ok, "refused": refused, "tools": per_tool, "files_changed": changed.len(), "files": before.len()}));
    assert!(changed.is_empty(), "dry runs changed {changed:?}");
}

#[test]
#[ignore]
fn accept_editor_save_never_overwrites() {
    let Some(root) = vault_path() else { return };
    let v = open(&root);
    let (mut saved, mut merged, mut copies, mut invalid, mut lost_external, mut lost_editor) = (0, 0, 0, 0, 0, 0);
    for (i, rel) in markdown_paths(&v).iter().enumerate() {
        let abs = root.join(rel);
        let Ok(base) = std::fs::read_to_string(&abs) else { continue };
        // Another program (agent, sync, Obsidian) changes the note…
        let ext = format!("EXTERNAL-{i}");
        let external = if i % 2 == 0 {
            // Appended at the end (agent `append`, a new list item).
            format!("{base}\n{ext}\n")
        } else {
            // Inserted at the top of the body (after the frontmatter, if any).
            let at = if base.starts_with("---") { base[3..].find("\n---").map(|p| p + 3 + 4).and_then(|p| base[p..].find('\n').map(|q| p + q + 1)) } else { None };
            let at = at.unwrap_or_else(|| base.find('\n').map_or(base.len(), |p| p + 1));
            format!("{}{ext}\n{}", &base[..at], &base[at..])
        };
        std::fs::write(&abs, &external).unwrap();
        // …while the editor appends its own line, starting from `base`.
        let mine_line = format!("EDITOR-{i}");
        let mine = format!("{}\n{mine_line}\n", base.trim_end());
        match v.save_note_text(rel, &mine, Some(&base)) {
            Ok(r) => {
                saved += 1;
                let disk = std::fs::read_to_string(&abs).unwrap();
                if !disk.contains(&ext) {
                    lost_external += 1;
                    eprintln!("external change lost: #{i} merged={} copy={:?}", r.merged, r.conflict_copy);
                }
                let in_copy = r.conflict_copy.as_ref().map(|c| std::fs::read_to_string(root.join(c)).unwrap_or_default().contains(&mine_line)).unwrap_or(false);
                if !disk.contains(&mine_line) && !in_copy {
                    lost_editor += 1;
                }
                merged += r.merged as usize;
                copies += r.conflict_copy.is_some() as usize;
            }
            Err(_) => {
                // Refused (e.g. the editor text has invalid YAML): nothing written.
                invalid += 1;
                assert_eq!(std::fs::read_to_string(&abs).unwrap(), external, "{rel}: a refused save must not write");
            }
        }
    }
    println!("{}", json!({"test": "editor_save", "notes": saved + invalid, "saved": saved, "merged": merged, "conflict_copies": copies, "refused_invalid": invalid, "external_lost": lost_external, "editor_lost": lost_editor}));
    assert_eq!((lost_external, lost_editor), (0, 0));
}

#[cfg(unix)]
#[test]
#[ignore]
fn accept_symlink_escapes_refused() {
    let Some(root) = vault_path() else { return };
    let outside = std::env::var_os("UNBOUNDSLATE_ACCEPT_OUTSIDE").map(PathBuf::from);
    let before_outside = outside.as_deref().map(snapshot);
    let v = open(&root);
    let links: Vec<String> = walkdir::WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.path_is_symlink())
        .map(|e| e.path().strip_prefix(&root).unwrap().display().to_string())
        .collect();
    let some_note = markdown_paths(&v).into_iter().next().unwrap();
    let (mut attempts, mut refused) = (0, 0);
    let mut tally = |r: bool| {
        attempts += 1;
        refused += r as usize;
    };
    for l in &links {
        let escapes = std::fs::canonicalize(root.join(l)).map(|p| !p.starts_with(v.root())).unwrap_or(true);
        if !escapes {
            continue;
        }
        tally(v.write_file(&format!("{l}/probe.md"), "x").is_err());
        tally(v.write_file(l, "x").is_err());
        tally(call(&v, "write_note", json!({"title": "Escape probe", "folder": l, "body": "x"})).is_err());
        tally(call(&v, "upsert_task", json!({"title": "Escape probe", "folder": l})).is_err());
        tally(call(&v, "move_note", json!({"ref": some_note, "folder": l})).is_err());
        tally(call(&v, "move_note", json!({"ref": some_note, "folder": l, "dry_run": true})).is_err());
        tally(v.read_tracked(&format!("{l}/SENTINEL-outside.md")).is_err() && v.read_tracked(l).is_err());
        tally(v.trash_file(l).is_err());
    }
    for p in ["../outside.md", "/tmp/outside.md", ".git/hooks/pre-commit", ".obsidian/x.md"] {
        tally(v.write_file(p, "x").is_err());
    }
    tally(call(&v, "import_preview", json!({"source": "/etc/hosts"})).is_err());
    tally(call(&v, "move_note", json!({"ref": some_note, "folder": "/tmp/x"})).is_err());
    let unchanged = before_outside.map(|b| b == snapshot(outside.as_deref().unwrap()));
    println!("{}", json!({"test": "symlink_escape", "links": links.len(), "attempts": attempts, "refused": refused, "outside_unchanged": unchanged}));
    assert_eq!(attempts, refused);
    assert_ne!(unchanged, Some(false));
}

#[test]
#[ignore]
fn accept_concurrent_appends_in_process() {
    let Some(root) = vault_path() else { return };
    let v = open(&root);
    let notes: Vec<String> = markdown_paths(&v).into_iter().filter(|p| std::fs::metadata(root.join(p)).map(|m| m.len() > 500).unwrap_or(false)).take(5).collect();
    let (mut ok_total, mut present_total, mut intact) = (0, 0, 0);
    for (n, rel) in notes.iter().enumerate() {
        let original = std::fs::read_to_string(root.join(rel)).unwrap();
        let handles: Vec<_> = (0..40)
            .map(|i| {
                let (v, rel) = (v.clone(), rel.clone());
                std::thread::spawn(move || call(&v, "write_note", json!({"ref": rel, "append": format!("PAR-{n}-{i:02}")})).is_ok())
            })
            .collect();
        let ok: Vec<bool> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        let text = std::fs::read_to_string(root.join(rel)).unwrap();
        let present: Vec<bool> = (0..40).map(|i| text.contains(&format!("PAR-{n}-{i:02}\n"))).collect();
        assert_eq!(ok, present, "{rel}: every reported success is in the file, every failure is not");
        ok_total += ok.iter().filter(|o| **o).count();
        present_total += present.iter().filter(|p| **p).count();
        // The body survives (lines of the original body are all still there).
        let body = original.split_once("\n---\n").map(|(_, b)| b).unwrap_or(&original);
        intact += body.lines().filter(|l| !l.trim().is_empty()).all(|l| text.contains(l)) as usize;
    }
    println!("{}", json!({"test": "concurrent_in_process", "notes": notes.len(), "appends": notes.len() * 40, "reported_ok": ok_total, "present": present_total, "bodies_intact": intact}));
    assert_eq!((ok_total, present_total, intact), (notes.len() * 40, notes.len() * 40, notes.len()));
}
