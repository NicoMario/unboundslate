//! Two independent roots and caches model the files a folder mirror transfers.
use serde_json::json;
use std::fs;
use std::path::Path;
use unboundslate_lib::core::{cloud, conventions::Conventions, review::Scope, Vault};
use unboundslate_lib::mcp::tools::{call, call_ctx, CallContext};

fn transfer(source: &Path, dest: &Path) {
    for entry in walkdir::WalkDir::new(source) {
        let entry = entry.unwrap();
        let target = dest.join(entry.path().strip_prefix(source).unwrap());
        if entry.file_type().is_dir() {
            fs::create_dir_all(target).unwrap();
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

#[test]
fn restored_mirror_rebuilds_work_drawings_saved_views_and_agent_undo() {
    let dir = tempfile::tempdir().unwrap();
    let first = dir.path().join("Mirror");
    let other = dir.path().join("Restored");
    let v = Vault::open_in(&first, &dir.path().join("device-a")).unwrap();
    let original = "---\r\ntitle: Meeting\r\ncustom: 'preserve' # formatting\r\n---\r\n- [ ] Send the summary\r\n";
    fs::write(first.join("Meeting.md"), original).unwrap();
    let sketch = r##"{"type":"excalidraw","elements":[{"type":"freedraw","id":"ink","points":[[2,0],[-10,9],[12,5]],"strokeColor":"#abcdef"},{"type":"arrow","id":"line","points":[[0,0],[10,30]],"endArrowhead":"arrow"}]}"##;
    fs::write(first.join("Sketch.excalidraw"), sketch).unwrap();
    v.save_conventions(Conventions {
        checkbox_tasks: true,
        ..Default::default()
    })
    .unwrap();
    v.full_scan().unwrap();
    let source = v.board("Sketch.excalidraw").unwrap();
    let copy = v.copy_drawing(&source.path, &source.canvas).unwrap();
    assert_eq!(copy.canvas.nodes.len(), 2);
    assert_eq!(copy.canvas.nodes[0].extra["path"], "M12 0 L0 9 L22 5");
    assert_ne!(
        copy.path,
        v.copy_drawing(&source.path, &source.canvas).unwrap().path
    );
    let mut stale = source.canvas.clone();
    stale.nodes.clear();
    assert!(v.copy_drawing(&source.path, &stale).is_err());
    let saved = v.create_weekly_review(None).unwrap();
    v.save_work_board_prefs(&json!({"group_by":"status"}))
        .unwrap();
    v.save_work_view("Open work", &json!({"hide_done":true}))
        .unwrap();
    v.patch_work_board_prefs(
        &json!({"config":{"groupBy":"status","columns":[{"key":"review","label":"Review"}]}}),
    )
    .unwrap();
    let change = json!({"ref":"Meeting.md","append":"Agenda prepared."});
    let dry = call(
        &v,
        "propose_note",
        &json!({"ref":"Meeting.md","append":"Agenda prepared.","dry_run":true}),
        false,
        None,
    )
    .unwrap();
    assert!(dry["diff"].as_str().unwrap().contains("Agenda prepared."));
    assert!(v.pending_proposals().unwrap().is_empty());
    assert!(call(&v, "propose_note", &change, true, None).is_err());
    assert!(call(
        &v,
        "propose_note",
        &json!({"ref":"Meeting.md","invalid":true}),
        false,
        None
    )
    .is_err());
    let scope = Scope {
        name: "limited".into(),
        write: vec!["private/*.md".into()],
    };
    assert!(call_ctx(
        &v,
        "propose_note",
        &change,
        &CallContext {
            scope: Some(&scope),
            ..Default::default()
        }
    )
    .is_err());
    call(&v, "propose_note", &change, false, None).unwrap();
    let pending = v.pending_proposals().unwrap().remove(0);
    let preview = v.proposal_preview(&pending.path).unwrap();
    assert_eq!(preview.before, original);
    fs::write(
        first.join("Meeting.md"),
        original.replace("Send the summary", "Review the summary"),
    )
    .unwrap();
    assert!(v
        .agent_write("review_proposal", None, || v.decide_proposal(
            &pending.path,
            &preview.revision,
            true
        ))
        .is_err());
    fs::write(first.join("Meeting.md"), original).unwrap();
    let (_, action) = v
        .agent_write("review_proposal", None, || {
            v.decide_proposal(&pending.path, &preview.revision, true)
        })
        .unwrap();
    assert!(v.pending_proposals().unwrap().is_empty());
    assert!(!v.state_dir().starts_with(v.root()));
    drop(v);
    transfer(&first, &other);
    let second = Vault::open_in(&other, &dir.path().join("device-b")).unwrap();
    second.full_scan().unwrap();
    assert!(!other.join(".unboundslate/index.sqlite").exists());
    assert!(!other.join(".unboundslate/write.lock").exists());
    assert_eq!(
        fs::read_to_string(other.join("Sketch.excalidraw")).unwrap(),
        sketch
    );
    assert_eq!(second.board(&copy.path).unwrap().canvas, copy.canvas);
    assert_eq!(second.work_board_prefs().unwrap()["group_by"], "status");
    assert_eq!(
        second.work_board_prefs().unwrap()["config"]["columns"][0]["key"],
        "review"
    );
    assert_eq!(second.work_views().unwrap()[0].name, "Open work");
    let result = second
        .query_database(&saved.path, Some("No due date"), &[], None)
        .unwrap();
    assert_eq!(result.rows.len(), 1);
    let row = &result.rows[0];
    assert_eq!(row.checkbox.as_ref().unwrap().note_path, "Meeting.md");
    let mcp = call(
        &second,
        "query_database",
        &json!({"database":saved.path,"view":"No due date","detail":"full"}),
        false,
        None,
    )
    .unwrap();
    assert_eq!(mcp["rows"][0]["id"], row.id);
    second
        .undo_agent_action(&action.unwrap().id, false)
        .unwrap();
    assert_eq!(
        fs::read_to_string(other.join("Meeting.md")).unwrap(),
        original
    );
    assert_eq!(second.pending_proposals().unwrap().len(), 1);
    fs::write(other.join("Meeting (1).md"), "Independent offline edit").unwrap();
    assert_eq!(
        cloud::health(second.root(), second.state_dir(), None, &[])
            .conflicts
            .len(),
        1
    );
    assert_eq!(
        fs::read_to_string(other.join("Meeting (1).md")).unwrap(),
        "Independent offline edit"
    );
}
