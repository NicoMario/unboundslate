use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde_json::{json, Value};
use unboundslate_lib::core::vault::TaskInput;
use unboundslate_lib::core::Vault;

fn mcp_tool(root: &Path, name: &str, arguments: Value) -> Value {
    let request = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": name, "arguments": arguments }
    });
    let mut process = Command::new(env!("CARGO_BIN_EXE_unboundslate-mcp"))
        .arg("--vault")
        .arg(root.join("vault"))
        .env("UNBOUNDSLATE_CONFIG_DIR", root.join("config"))
        .env("UNBOUNDSLATE_CACHE_DIR", root.join("cache"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("start the local MCP executable");
    writeln!(process.stdin.take().expect("MCP stdin"), "{request}").unwrap();
    let output = process.wait_with_output().expect("read the MCP response");
    assert!(
        output.status.success(),
        "{name}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let response: Value = serde_json::from_slice(&output.stdout).expect("JSON-RPC response");
    assert_eq!(response["result"]["isError"], false, "{name}: {response}");
    response["result"]["structuredContent"].clone()
}

#[test]
fn board_decision_survives_reopen_and_agent_changes_can_be_undone() {
    let scratch = tempfile::tempdir().unwrap();
    let root = scratch.path();
    let vault_path = root.join("vault");
    fs::create_dir(&vault_path).unwrap();
    let vault = Vault::open_in(&vault_path, &root.join("cache")).unwrap();
    let mut board = vault
        .create_board("Pilot workshop", "boards", None)
        .unwrap();
    board.canvas.nodes.push(
        serde_json::from_value(json!({
            "id": "decision", "type": "sticky", "x": 0, "y": 0,
            "width": 200, "height": 140, "text": "Schedule a pilot",
        }))
        .unwrap(),
    );
    vault.save_board(&board.path, &board.canvas).unwrap();
    drop(vault);

    let backlog = mcp_tool(
        root,
        "board_to_notes",
        json!({ "canvas": board.path, "kind": "backlog", "targets": ["decision"] }),
    );
    let task_path = backlog["created"][0]["path"].as_str().unwrap();
    assert_eq!(backlog["created"][0]["source"], "decision");
    assert_eq!(backlog["linked"], 1);

    let reopened = Vault::open_in(&vault_path, &root.join("cache")).unwrap();
    reopened.full_scan().unwrap();
    let linked_board = reopened.board(&board.path).unwrap();
    assert_eq!(
        linked_board.canvas.nodes[0].extra["links"][0]["path"],
        task_path
    );
    reopened
        .upsert_task(TaskInput {
            id: Some(task_path.to_owned()),
            status: Some("done".into()),
            ..TaskInput::default()
        })
        .unwrap();
    drop(reopened);

    let reloaded = mcp_tool(root, "get_node_context", json!({ "ref": task_path }));
    assert_eq!(reloaded["node"]["status"], "done");
    assert_eq!(reloaded["node"]["title"], "Schedule a pilot");
    let task_file = vault_path.join(task_path);
    let board_file = vault_path.join(&board.path);
    let audit_file = vault_path.join(".unboundslate/agent-log.jsonl");
    let originals = [&task_file, &board_file, &audit_file].map(|file| fs::read(file).unwrap());

    let preview = mcp_tool(
        root,
        "upsert_task",
        json!({ "id": task_path, "status": "todo", "dry_run": true }),
    );
    assert_eq!(preview["dry_run"], true);
    assert_eq!(
        [&task_file, &board_file, &audit_file].map(|file| fs::read(file).unwrap()),
        originals,
        "dry run must preserve authored files and the audit log"
    );

    let applied = mcp_tool(
        root,
        "upsert_task",
        json!({ "id": task_path, "status": "todo" }),
    );
    assert_eq!(applied["task"]["status"], "todo");
    let action = applied["logged"]["id"].as_str().expect("logged MCP write");
    assert_ne!(fs::read(&task_file).unwrap(), originals[0]);
    mcp_tool(root, "undo_agent_change", json!({ "id": action }));
    assert_eq!(fs::read(task_file).unwrap(), originals[0]);
    assert_eq!(fs::read(board_file).unwrap(), originals[1]);
}
