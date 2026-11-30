use include_dir::{include_dir, Dir};
use serde_json::{json, Value};
use std::sync::Arc;
use unboundslate_lib::core::{planning_edits::PlanningEdit, Vault};
use unboundslate_lib::mcp::tools;

const CASE: Dir = include_dir!("$CARGO_MANIFEST_DIR/tests/fixtures/cycle-planning");
const FIRST: &str = "cycles/2026-11-30.md";
const NEXT: &str = "cycles/2026-12-14.md";

fn open(dir: &tempfile::TempDir) -> Arc<Vault> {
    let v = Vault::open_ephemeral(dir.path()).unwrap();
    v.full_scan().unwrap();
    v
}
fn fixture() -> (tempfile::TempDir, Arc<Vault>) {
    let dir = tempfile::tempdir().unwrap();
    CASE.extract(dir.path()).unwrap();
    let v = open(&dir);
    (dir, v)
}
fn report(v: &Vault, file: &str, client: Option<&str>) -> Value {
    tools::call(
        v,
        "get_cycle_plan",
        &json!({"cycle":file,"client":client}),
        true,
        None,
    )
    .unwrap()
}
fn edits(value: Value) -> Vec<PlanningEdit> {
    serde_json::from_value(value).unwrap()
}

#[test]
fn one_move_survives_restart_and_the_remaining_unknown_is_explained() {
    let (dir, v) = fixture();
    let initial = report(&v, FIRST, None);
    assert_eq!(initial["estimate_minutes"], 84 * 60);
    assert_eq!(initial["calendar"]["working_minutes"], 85 * 60);
    assert_eq!(initial["calendar"]["busy_minutes"], 7 * 60);
    assert_eq!(initial["calendar"]["booked_minutes"], 8 * 60);
    assert_eq!(initial["free_minutes"], 78 * 60);
    assert_eq!(initial["credited_minutes"], 120);
    assert_eq!(initial["balance_minutes"], -240);
    let guide = initial["commitments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["task"]["id"] == "guide")
        .unwrap();
    assert_eq!(guide["unfunded_minutes"], 240);
    assert_eq!(guide["blocked"], false);
    assert_eq!(initial["unestimated_count"], 1);
    assert_eq!(initial["scope_option"]["task"]["id"], "guide");
    assert_eq!(initial["scope_option"]["balance_after_minutes"], 0);
    assert_eq!(
        initial["scope_option"]["preview"]["arguments"]["dry_run"],
        true
    );
    assert_eq!(
        initial["dependencies"]["activate"]["blocked_by"],
        json!(["approval"])
    );
    assert_eq!(
        initial["dependencies"]["verify"]["blocked_by"],
        json!(["approval"])
    );
    assert!(initial["commitments"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["task"]["id"] == "activate"
            && c["milestone_paths"] == json!([["activate", "launch"]])));
    assert_eq!(initial["calendar"]["sources"].as_array().unwrap().len(), 3);
    let scoped = report(&v, FIRST, Some("Acme Corp"));
    assert_eq!(scoped["balance_minutes"], -240);
    for private in [
        "calendar/private.md",
        "calendar/brief.md",
        "Polish the field guide",
        "Globex Retail",
    ] {
        assert!(!scoped.to_string().contains(private));
    }
    assert_eq!(scoped["calendar"]["sources"], json!([]));

    let guide = "clients/globex/tasks/guide.md";
    let original = std::fs::read(dir.path().join(guide)).unwrap();
    let change = edits(json!([{"id":"guide","fields":{"cycle":"2026-12-14"}}]));
    let preview = v.edit_plan(&change, None).unwrap();
    assert_eq!(preview["files"].as_array().unwrap().len(), 1);
    assert_eq!(preview["files"][0]["path"], guide);
    assert_eq!(std::fs::read(dir.path().join(guide)).unwrap(), original);
    let action = v.edit_plan(&change, preview["review"].as_str()).unwrap();
    drop(v);
    let v = open(&dir);
    let board = v.work_items(None, None).unwrap();
    assert_eq!(
        board.iter().filter(|w| w.task.node_type == "task").count(),
        12
    );
    assert_eq!(
        board
            .iter()
            .find(|w| w.task.id == "guide")
            .unwrap()
            .card
            .fields["cycle"],
        "2026-12-14"
    );
    assert_eq!(
        board
            .iter()
            .filter(|w| w.card.fields.get("triage") == Some(&json!("backlog"))
                && !w.card.fields.contains_key("cycle"))
            .count(),
        2
    );
    let revised = report(&v, FIRST, None);
    assert_eq!(revised["balance_minutes"], 0);
    assert_eq!(revised["forecast"], "open");
    assert_eq!(revised["unestimated_count"], 1);
    assert_eq!(revised["calendar"], initial["calendar"]);
    let blocks = v
        .calendar_events("2026-12-01".parse().unwrap(), "2026-12-01".parse().unwrap())
        .unwrap();
    assert_eq!(blocks[0].task.as_ref().unwrap().id, "activate");
    assert_eq!(blocks[0].minutes, 120);
    let next = report(&v, NEXT, None);
    assert_eq!(next["calendar"]["has_calendar_data"], false);
    assert_eq!(next["forecast"], "open");
    assert_eq!(next["estimate_minutes"], 420);
    v.undo_agent_action(action["action_id"].as_str().unwrap(), false)
        .unwrap();
    assert_eq!(std::fs::read(dir.path().join(guide)).unwrap(), original);
    assert_eq!(report(&v, FIRST, None)["balance_minutes"], -240);
}

#[test]
fn review_group_edits_and_resolve_the_shared_prerequisite() {
    let (_dir, v) = fixture();
    let change=edits(json!(["checklist","examples"].map(|id|json!({"id":id,"fields":{"triage":"backlog","client":"Acme Corp","parent":"ep-pilot","duration_minutes":90}}))));
    let preview = v.edit_plan(&change, None).unwrap();
    assert_eq!(preview["files"].as_array().unwrap().len(), 2);
    let action = v.edit_plan(&change, preview["review"].as_str()).unwrap();
    let board = v.work_items(None, None).unwrap();
    for w in board
        .iter()
        .filter(|w| ["checklist", "examples"].contains(&w.task.id.as_str()))
    {
        assert_eq!(w.parent.as_deref(), Some("ep-pilot"));
        assert_eq!(w.task.duration_minutes, Some(90));
        assert_eq!(w.task.client.as_deref(), Some("Acme Corp"));
        assert_eq!(w.card.fields["triage"], "backlog");
    }
    assert!(v.edit_plan(&change, preview["review"].as_str()).is_err());
    v.undo_agent_action(action["action_id"].as_str().unwrap(), false)
        .unwrap();
    let missing = edits(
        json!([{"id":"approval","fields":{"status":"done"}},{"id":"absent","fields":{"status":"done"}}]),
    );
    assert!(v.edit_plan(&missing, None).is_err());
    let resolve = edits(json!([{"id":"approval","fields":{"status":"done"}}]));
    let preview = v.edit_plan(&resolve, None).unwrap();
    v.edit_plan(&resolve, preview["review"].as_str()).unwrap();
    let r = report(&v, FIRST, None);
    for id in ["activate", "verify"] {
        assert_eq!(r["dependencies"][id]["blocked_by"], json!([]));
        assert_eq!(
            v.work_items(None, None)
                .unwrap()
                .iter()
                .find(|w| w.task.id == id)
                .unwrap()
                .blocked_by
                .len(),
            0
        );
    }
    assert_eq!(
        r["dependencies"]["launch"]["blocked_by"],
        json!(["activate", "verify"])
    );
}

#[test]
fn reservation_overlap_with_a_meeting_or_another_owner_cannot_buy_time_twice() {
    let (dir, v) = fixture();
    for (name, start, end, owner) in [
        ("duplicate", "09:00", "11:00", "activate"),
        ("meeting", "09:30", "10:00", ""),
        ("conflict", "10:00", "10:30", "verify"),
    ] {
        let text=format!("---\nid: {name}\ntitle: {name}\ntype: event\nstart: 2026-12-01T{start}\nend: 2026-12-01T{end}\ntask: {owner}\n---\n");
        std::fs::write(dir.path().join("calendar").join(format!("{name}.md")), text).unwrap();
    }
    v.full_scan().unwrap();
    let r = report(&v, FIRST, None);
    assert_eq!(r["credited_minutes"], 60);
    assert_eq!(r["calendar"]["busy_minutes"], 420);
    assert_eq!(r["balance_minutes"], -300);
}

#[test]
fn agent_preview_apply_and_undo_use_the_existing_write_pipeline() {
    let (_dir, v) = fixture();
    let mut args = json!({"ref":"guide","fields":{"cycle":"2026-12-14"},"dry_run":true});
    let preview = tools::call(&v, "write_note", &args, false, Some("planning-test")).unwrap();
    assert!(preview["diff"].as_str().unwrap().contains("2026-12-14"));
    assert_eq!(report(&v, FIRST, None)["balance_minutes"], -240);
    args["dry_run"] = json!(false);
    assert!(tools::call(&v, "write_note", &args, true, None).is_err());
    let change = tools::call(&v, "write_note", &args, false, Some("planning-test")).unwrap();
    assert_eq!(report(&v, FIRST, None)["balance_minutes"], 0);
    tools::call(
        &v,
        "undo_agent_change",
        &json!({"id":change["logged"]["id"]}),
        false,
        Some("planning-test"),
    )
    .unwrap();
    assert_eq!(report(&v, FIRST, None)["balance_minutes"], -240);
    assert!(tools::call(
        &v,
        "get_cycle_plan",
        &json!({"cycle":FIRST,"other":true}),
        true,
        None
    )
    .is_err());
}
