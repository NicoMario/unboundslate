//! Git sync against a local bare repository as the "remote" (no network,
//! no GitHub account, no token).

use std::path::PathBuf;
use std::sync::Arc;

use super::git::{Git, LOCAL_TIMEOUT};
use super::*;
use crate::core::Vault;

struct Remote {
    _dir: tempfile::TempDir,
    path: PathBuf,
}

fn bare() -> Remote {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("remote.git");
    init_bare(&path);
    Remote { _dir: dir, path }
}

fn init_bare(path: &std::path::Path) {
    let mut cmd = std::process::Command::new(git::git_binary());
    crate::core::test_git::isolate_config(&mut cmd);
    let o = cmd.args(["init", "--quiet", "--bare", "--initial-branch=main"]).arg(path).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
}

fn ctx(host: &str) -> SyncContext {
    SyncContext { token: None, host: host.into() }
}

fn vault() -> (tempfile::TempDir, Arc<Vault>) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open_ephemeral(dir.path().join("Vault")).unwrap();
    (dir, v)
}

fn setup(v: &Vault, r: &Remote, host: &str) -> GitSyncReport {
    v.git_sync_setup(&GitSetup { remote_url: r.path.display().to_string(), ..Default::default() }, &ctx(host)).unwrap()
}

fn write(v: &Vault, rel: &str, text: &str) {
    let p = v.root().join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn read(v: &Vault, rel: &str) -> String {
    std::fs::read_to_string(v.root().join(rel)).unwrap_or_default()
}

fn remote_files(r: &Remote) -> Vec<String> {
    let o = Git::new(&r.path).raw(&["ls-tree", "-r", "--name-only", "main"], LOCAL_TIMEOUT).unwrap();
    o.text().lines().map(str::to_string).collect()
}

fn remote_log(r: &Remote) -> String {
    Git::new(&r.path).raw(&["log", "--format=%B%x00", "main"], LOCAL_TIMEOUT).unwrap().text()
}

fn files_of(v: &Vault) -> Vec<String> {
    let mut out: Vec<String> = walkdir::WalkDir::new(v.root())
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .map(|e| v.rel_path(e.path()).unwrap())
        .filter(|p| (!p.starts_with(".git/") && !p.starts_with(".unboundslate/")) || KEPT_META_FILES.iter().any(|k| p == &format!(".unboundslate/{k}")))
        .collect();
    out.sort();
    out
}

fn note(lines: &[&str]) -> String {
    format!("---\ntitle: Plan\n---\n# Plan\n\n{}\n", lines.join("\n"))
}

const TEN: [&str; 10] = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

#[test]
fn first_push_commits_user_data_and_ignores_derived_data() {
    let r = bare();
    let (_d, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    write(&a, "boards/map.canvas.json", "{\"nodes\":[],\"edges\":[]}\n");
    write(&a, ".unboundslate/conventions.json", "{}\n");
    write(&a, ".unboundslate/agent-log.jsonl", "");
    write(&a, ".unboundslate/index.sqlite", "derived");
    write(&a, ".unboundslate/index.sqlite-wal", "derived");
    write(&a, ".unboundslate/automation-state.json", "{}");
    write(&a, ".unboundslate/trash/20261126/old.md", "old");
    write(&a, "notes/.plan.md.us-1-2-3.tmp", "temp");
    write(&a, "notes/.x.json.tmp-42", "temp");
    write(&a, ".DS_Store", "finder");
    let rep = setup(&a, &r, "Studio");
    assert!(rep.pushed >= 1, "{rep:?}");
    let files = remote_files(&r);
    for kept in ["notes/plan.md", "boards/map.canvas.json", ".unboundslate/conventions.json", ".gitignore", ".unboundslate/.gitignore"] {
        assert!(files.contains(&kept.to_string()), "{kept} missing from {files:?}");
    }
    for gone in ["index.sqlite", "automation-state", "trash", ".tmp", ".DS_Store", "write.lock", "git-sync.json"] {
        assert!(!files.iter().any(|f| f.contains(gone)), "{gone} was committed: {files:?}");
    }
    assert!(remote_log(&r).contains("UnboundSlate: "), "{}", remote_log(&r));
    assert!(remote_log(&r).contains("files from Studio"));
    let st = a.git_sync_status();
    assert!(st.configured && st.last_error.is_none() && st.ahead == 0 && st.behind == 0 && st.waiting == 0, "{st:?}");
    // Nothing changed: a second sync is a no-op.
    let rep = a.git_sync_once(&ctx("Studio")).unwrap();
    assert!(rep.committed.is_empty() && rep.pushed == 0);
}

#[test]
fn second_mac_joins_and_edits_on_both_sides_merge_cleanly() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    let rep = setup(&b, &r, "MacBook Air");
    assert_eq!(read(&b, "notes/plan.md"), note(&TEN));
    assert!(rep.received.contains(&"notes/plan.md".to_string()), "{rep:?}");
    // The pulled note is in B's index.
    assert!(b.index.resolve("notes/plan.md").unwrap().is_some());

    let mut ea = TEN;
    ea[0] = "ONE (Studio)";
    write(&a, "notes/plan.md", &note(&ea));
    write(&a, "notes/only-a.md", "# A\n");
    let mut eb = TEN;
    eb[9] = "TEN (Air)";
    write(&b, "notes/plan.md", &note(&eb));
    write(&b, "notes/only-b.md", "# B\n");
    a.git_sync_once(&ctx("Studio")).unwrap();
    let rb = b.git_sync_once(&ctx("MacBook Air")).unwrap();
    assert!(rb.conflicts.is_empty(), "{rb:?}");
    a.git_sync_once(&ctx("Studio")).unwrap();
    let mut both = TEN;
    both[0] = "ONE (Studio)";
    both[9] = "TEN (Air)";
    assert_eq!(read(&a, "notes/plan.md"), note(&both));
    assert_eq!(read(&b, "notes/plan.md"), note(&both));
    assert_eq!(files_of(&a), files_of(&b));
    for s in [a.git_sync_status(), b.git_sync_status()] {
        assert_eq!((s.ahead, s.behind, s.waiting), (0, 0, 0), "{s:?}");
    }
}

#[test]
fn sync_preserves_lf_and_crlf_bytes_with_autocrlf_configured() {
    let r = bare();
    let (_d1, a) = vault();
    let (_d2, b) = vault();
    for v in [&a, &b] {
        let git = Git::new(v.root());
        git.run(&["init", "--quiet"]).unwrap();
        git.run(&["config", "--local", "core.autocrlf", "true"]).unwrap();
    }
    let files = [("lf.md", "# LF\n\ncontents\n"), ("crlf.md", "# CRLF\r\n\r\ncontents\r\n")];
    for (path, text) in files {
        write(&a, path, text);
    }
    setup(&a, &r, "Studio");
    setup(&b, &r, "Air");
    let remote = Git::new(&r.path);
    for (path, text) in files {
        assert_eq!(remote.bytes(&["show", &format!("main:{path}")]).unwrap(), text.as_bytes(), "{path}");
        assert_eq!(read(&b, path), text, "{path}");
    }
}

#[test]
fn same_line_edits_keep_local_in_place_and_remote_as_conflict_copy() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    setup(&b, &r, "MacBook Air");
    let mut ea = TEN;
    ea[4] = "five — Studio's wording";
    ea[0] = "one (clean change from Studio)";
    write(&a, "notes/plan.md", &note(&ea));
    let mut eb = TEN;
    eb[4] = "five — Air's wording";
    eb[9] = "ten (clean change from Air)";
    write(&b, "notes/plan.md", &note(&eb));
    a.git_sync_once(&ctx("Studio")).unwrap();
    let rep = b.git_sync_once(&ctx("MacBook Air")).unwrap();
    assert_eq!(rep.conflicts.len(), 1, "{rep:?}");
    let c = &rep.conflicts[0];
    assert_eq!(c.kind, GitConflictKind::Content);
    let copy = c.copy_path.clone().unwrap();
    assert!(copy.starts_with("notes/plan (conflict github ") && copy.ends_with(").md"), "{copy}");
    // Local wording in place, with both clean changes; remote wording in the copy.
    let in_place = read(&b, "notes/plan.md");
    assert!(in_place.contains("Air's wording") && !in_place.contains("Studio's wording"));
    assert!(in_place.contains("clean change from Studio") && in_place.contains("clean change from Air"));
    let other = read(&b, &copy);
    assert!(other.contains("Studio's wording"));
    // Not half-merged: committed, clean, pushed.
    let st = b.git_sync_status();
    assert_eq!((st.waiting, st.ahead, st.behind), (0, 0, 0), "{st:?}");
    assert!(!b.root().join(".git/MERGE_HEAD").exists());
    assert_eq!(st.conflicts.len(), 1);
    assert!(remote_log(&r).contains("1 conflict kept as copies") || remote_log(&r).contains("(1 conflict"));
    // The other Mac gets both files too.
    a.git_sync_once(&ctx("Studio")).unwrap();
    assert_eq!(read(&a, &copy), other);
    assert_eq!(read(&a, "notes/plan.md"), in_place);
    // Deleting the copy resolves the notice.
    std::fs::remove_file(b.root().join(&copy)).unwrap();
    assert!(b.git_sync_status().conflicts.is_empty());
}

#[test]
fn binary_conflict_keeps_both_files() {
    let r = bare();
    let (_d1, a) = vault();
    std::fs::create_dir_all(a.root().join("assets")).unwrap();
    std::fs::write(a.root().join("assets/logo.png"), [0x89, b'P', b'N', b'G', 0, 1, 2, 3]).unwrap();
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    setup(&b, &r, "Air");
    std::fs::write(a.root().join("assets/logo.png"), [0x89, b'P', b'N', b'G', 0, 9, 9, 9]).unwrap();
    std::fs::write(b.root().join("assets/logo.png"), [0x89, b'P', b'N', b'G', 0, 7, 7, 7, 7]).unwrap();
    a.git_sync_once(&ctx("Studio")).unwrap();
    let rep = b.git_sync_once(&ctx("Air")).unwrap();
    assert_eq!(rep.conflicts.len(), 1, "{rep:?}");
    assert_eq!(rep.conflicts[0].kind, GitConflictKind::Binary);
    let copy = rep.conflicts[0].copy_path.clone().unwrap();
    assert!(copy.starts_with("assets/logo (conflict github ") && copy.ends_with(").png"), "{copy}");
    assert_eq!(std::fs::read(b.root().join("assets/logo.png")).unwrap(), vec![0x89, b'P', b'N', b'G', 0, 7, 7, 7, 7]);
    assert_eq!(std::fs::read(b.root().join(&copy)).unwrap(), vec![0x89, b'P', b'N', b'G', 0, 9, 9, 9]);
    assert_eq!(b.git_sync_status().waiting, 0);
}

#[test]
fn delete_on_one_side_and_edit_on_the_other_keeps_the_edit() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    write(&a, "notes/gone.md", "# Gone\n");
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    setup(&b, &r, "Air");
    std::fs::remove_file(a.root().join("notes/plan.md")).unwrap();
    std::fs::remove_file(a.root().join("notes/gone.md")).unwrap();
    let mut eb = TEN;
    eb[3] = "four, edited on the Air";
    write(&b, "notes/plan.md", &note(&eb));
    a.git_sync_once(&ctx("Studio")).unwrap();
    let rep = b.git_sync_once(&ctx("Air")).unwrap();
    assert_eq!(read(&b, "notes/plan.md"), note(&eb), "{rep:?}");
    assert!(rep.conflicts.iter().any(|c| c.kind == GitConflictKind::DeleteEdit && c.path == "notes/plan.md"));
    // The clean delete arrived, and a copy of the file went to the vault trash.
    assert!(!b.root().join("notes/gone.md").exists());
    assert!(rep.trashed.contains(&"notes/gone.md".to_string()), "{rep:?}");
    let trashed: Vec<_> = walkdir::WalkDir::new(b.root().join(".unboundslate/trash")).into_iter().filter_map(Result::ok).filter(|e| e.file_name() == "gone.md").collect();
    assert_eq!(trashed.len(), 1);
    a.git_sync_once(&ctx("Studio")).unwrap();
    assert_eq!(read(&a, "notes/plan.md"), note(&eb));
}

#[test]
fn boards_merge_per_element() {
    let r = bare();
    let (_d1, a) = vault();
    let board = |n1: &str, n2: &str| format!("{{\n  \"nodes\": [\n    {{\"id\": \"n1\", \"type\": \"text\", \"text\": \"{n1}\", \"x\": 0, \"y\": 0, \"width\": 200, \"height\": 60}},\n    {{\"id\": \"n2\", \"type\": \"text\", \"text\": \"{n2}\", \"x\": 300, \"y\": 0, \"width\": 200, \"height\": 60}}\n  ],\n  \"edges\": []\n}}\n");
    write(&a, "map.canvas.json", &board("first", "second"));
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    setup(&b, &r, "Air");
    write(&a, "map.canvas.json", &board("first (Studio)", "second"));
    write(&b, "map.canvas.json", &board("first", "second (Air)"));
    a.git_sync_once(&ctx("Studio")).unwrap();
    let rep = b.git_sync_once(&ctx("Air")).unwrap();
    assert!(rep.conflicts.is_empty(), "{rep:?}");
    let v: serde_json::Value = serde_json::from_str(&read(&b, "map.canvas.json")).unwrap();
    assert_eq!(v["nodes"][0]["text"], "first (Studio)");
    assert_eq!(v["nodes"][1]["text"], "second (Air)");
}

#[test]
fn offline_keeps_everything_and_reports_a_plain_error() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    // The remote disappears (offline, server down).
    let away = r.path.with_extension("away");
    std::fs::rename(&r.path, &away).unwrap();
    write(&a, "notes/offline.md", "# Written offline\n");
    let err = a.git_sync_once(&ctx("Studio")).unwrap_err();
    let st = a.git_sync_status();
    assert!(st.last_error.as_deref().is_some_and(|e| e.contains("not found") || e.contains("not reachable")), "{err} / {st:?}");
    // Committed locally, nothing lost, one commit waiting.
    assert_eq!(st.waiting, 0);
    assert_eq!(st.ahead, 1, "{st:?}");
    assert_eq!(read(&a, "notes/offline.md"), "# Written offline\n");
    std::fs::rename(&away, &r.path).unwrap();
    let rep = a.git_sync_once(&ctx("Studio")).unwrap();
    assert!(rep.pushed >= 1);
    assert!(remote_files(&r).contains(&"notes/offline.md".to_string()));
    assert!(a.git_sync_status().last_error.is_none());
}

#[test]
fn interrupted_push_is_retried_without_loss() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    // The remote refuses the next push (a hook standing in for a dropped connection).
    let hook = r.path.join("hooks/pre-receive");
    std::fs::write(&hook, "#!/bin/sh\necho 'simulated interruption' >&2\nexit 1\n").unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    write(&a, "notes/plan.md", &note(&["changed", "before", "the", "push"]));
    assert!(a.git_sync_once(&ctx("Studio")).is_err());
    let st = a.git_sync_status();
    assert!(st.last_error.as_deref().unwrap_or("").contains("rejected the push"), "{st:?}");
    assert_eq!((st.ahead, st.waiting), (1, 0));
    std::fs::remove_file(&hook).unwrap();
    a.git_sync_once(&ctx("Studio")).unwrap();
    let o = Git::new(&r.path).raw(&["show", "main:notes/plan.md"], LOCAL_TIMEOUT).unwrap();
    assert!(o.text().contains("changed\nbefore"));
}

#[test]
fn a_race_with_another_push_merges_and_retries() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    setup(&b, &r, "Air");
    // B pushes after A fetched: simulated by pushing B first and making A's
    // tracking ref stale is what a plain sequence gives us anyway.
    write(&b, "notes/b.md", "# B\n");
    b.git_sync_once(&ctx("Air")).unwrap();
    write(&a, "notes/a.md", "# A\n");
    a.git_sync_once(&ctx("Studio")).unwrap();
    let files = remote_files(&r);
    assert!(files.contains(&"notes/a.md".to_string()) && files.contains(&"notes/b.md".to_string()));
}

#[test]
fn existing_remote_with_content_is_merged_never_overwritten() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/shared.md", "# Shared\n\nfrom the first Mac\n");
    write(&a, "notes/remote-only.md", "# Remote only\n");
    setup(&a, &r, "Studio");
    // A second vault with its own content (no shared history) adopts the remote.
    let (_d2, b) = vault();
    write(&b, "notes/shared.md", "# Shared\n\nwritten separately on the Air\n");
    write(&b, "notes/local-only.md", "# Local only\n");
    let rep = setup(&b, &r, "Air");
    assert_eq!(read(&b, "notes/local-only.md"), "# Local only\n");
    assert_eq!(read(&b, "notes/remote-only.md"), "# Remote only\n");
    assert!(read(&b, "notes/shared.md").contains("written separately on the Air"));
    let copy = rep.conflicts.iter().find(|c| c.path == "notes/shared.md").and_then(|c| c.copy_path.clone()).expect("conflict copy");
    assert!(read(&b, &copy).contains("from the first Mac"));
    // The remote's history is still there (no force push).
    let log = remote_log(&r);
    assert!(log.contains("from Studio") && log.contains("merge from GitHub"), "{log}");
}

#[test]
fn agent_changes_are_named_in_the_commit_message() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    let (res, _) = a.agent_write("write_note", Some("claude-code"), || {
        a.write_file("notes/agent.md", "---\ntitle: From an agent\n---\n# From an agent\n")?;
        Ok(((), "Created “From an agent”".to_string()))
    }).unwrap();
    let _: () = res;
    write(&a, "notes/by-hand.md", "# By hand\n");
    a.git_sync_once(&ctx("Studio")).unwrap();
    let log = remote_log(&r);
    assert!(log.contains("UnboundSlate: "), "{log}");
    assert!(log.contains("Changed by agents:\n- claude-code: Created “From an agent” (notes/agent.md)"), "{log}");
    assert!(!log.contains("by-hand.md)"));
}

#[test]
fn adopting_detects_the_remote_and_refuses_a_different_one() {
    let r = bare();
    let (_d1, a) = vault();
    let g = Git::new(a.root());
    g.run(&["init", "--quiet"]).unwrap();
    g.run(&["remote", "add", "origin", "https://github.com/acme/notes.git"]).unwrap();
    let d = a.git_detect();
    assert!(d.is_repo && d.git_available);
    assert_eq!(d.github_repo.as_deref(), Some("acme/notes"));
    assert!(d.suggested_name.starts_with("unboundslate-"));
    let err = a.git_sync_setup(&GitSetup { remote_url: r.path.display().to_string(), ..Default::default() }, &ctx("Studio")).unwrap_err();
    assert!(err.to_string().contains("already has the remote origin"));
    assert!(a.git_sync_config().is_none());
}

#[test]
fn a_merge_started_by_the_user_is_never_touched_but_our_own_is_rolled_back() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    let head = Git::new(a.root()).rev("HEAD").unwrap();
    std::fs::write(a.root().join(".git/MERGE_HEAD"), format!("{head}\n")).unwrap();
    let err = a.git_sync_once(&ctx("Studio")).unwrap_err();
    assert!(err.to_string().contains("started outside UnboundSlate"), "{err}");
    assert!(a.root().join(".git/MERGE_HEAD").exists());
    // Our marker: a crash during our own merge → rolled back and synced.
    std::fs::write(a.root().join(".git").join(MERGE_MARKER), &head).unwrap();
    std::fs::write(a.root().join(".git/MERGE_MSG"), "x").unwrap();
    std::fs::write(a.root().join(".git/MERGE_MODE"), "").unwrap();
    let rep = a.git_sync_once(&ctx("Studio")).unwrap();
    assert!(rep.notes.iter().any(|n| n.contains("interrupted merge")), "{rep:?}");
    assert!(!a.root().join(".git/MERGE_HEAD").exists());
}

#[test]
fn the_token_is_never_persisted() {
    let (_d, a) = vault();
    let g = Git::new(a.root()).with_token(Some("ghp_SECRET_test_token".into()));
    g.run(&["init", "--quiet"]).unwrap();
    g.run(&["remote", "add", "origin", "https://github.com/acme/notes.git"]).unwrap();
    // git sees the header for github.com, from the environment only.
    let all = g.run(&["config", "--list", "--show-origin"]).unwrap();
    let line = all.lines().find(|l| l.to_ascii_lowercase().contains("extraheader")).expect("extra header visible to git");
    assert!(line.starts_with("command line:"), "{line}");
    assert!(!line.contains("ghp_SECRET_test_token"), "the header is base64, not the raw token");
    let file = std::fs::read_to_string(a.root().join(".git/config")).unwrap();
    assert!(!file.contains("SECRET") && !file.to_ascii_lowercase().contains("extraheader"), "{file}");
    // The token is not in the command line.
    let cmd = format!("{:?}", g.raw(&["config", "--local", "--list"], LOCAL_TIMEOUT).unwrap().text());
    assert!(!cmd.contains("SECRET"));
}

#[test]
fn gitignore_keeps_user_rules_and_is_idempotent() {
    let (_d, a) = vault();
    std::fs::write(a.root().join(".gitignore"), "private/\n").unwrap();
    write_gitignore(a.root()).unwrap();
    write_gitignore(a.root()).unwrap();
    let text = std::fs::read_to_string(a.root().join(".gitignore")).unwrap();
    assert!(text.starts_with("private/\n"));
    assert_eq!(text.matches(GITIGNORE_BEGIN).count(), 1);
    let inner = std::fs::read_to_string(a.root().join(".unboundslate/.gitignore")).unwrap();
    assert!(inner.contains("\n*\n") && inner.contains("!conventions.json") && inner.contains("!agent-log.jsonl"));
}

#[test]
fn commit_messages() {
    assert_eq!(commit_message(1, "Studio", &[]), "UnboundSlate: 1 file from Studio");
    assert_eq!(commit_message(3, "", &[]), "UnboundSlate: 3 files from this Mac");
    assert!(commit_message(2, "Air", &["claude: x (a.md)".into()]).ends_with("Changed by agents:\n- claude: x (a.md)\n"));
}

#[test]
fn the_write_lock_is_respected_while_merging() {
    let r = bare();
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    setup(&a, &r, "Studio");
    let (_d2, b) = vault();
    setup(&b, &r, "Air");
    write(&a, "notes/new.md", "# New\n");
    a.git_sync_once(&ctx("Studio")).unwrap();
    // Another writer holds B's lock: the sync waits for it, then merges.
    let held = Arc::new(std::sync::Barrier::new(2));
    let (bv, h2) = (b.clone(), held.clone());
    let t = std::thread::spawn(move || {
        let _g = bv.write_lock().unwrap();
        h2.wait();
        std::thread::sleep(std::time::Duration::from_millis(400));
        std::fs::write(bv.root().join("notes/written-under-lock.md"), "# Under lock\n").unwrap();
    });
    held.wait();
    let started = std::time::Instant::now();
    b.git_sync_once(&ctx("Air")).unwrap();
    t.join().unwrap();
    assert!(started.elapsed() >= std::time::Duration::from_millis(350));
    assert_eq!(read(&b, "notes/new.md"), "# New\n");
    // What the other writer wrote under the lock went into the same sync.
    assert!(remote_files(&r).contains(&"notes/written-under-lock.md".to_string()));
}

/// Acceptance: two vaults, one bare remote, many rounds of edits on both
/// sides (same notes, different lines; new files; deletions; same-line
/// collisions). Every edit must survive somewhere, and both vaults must end
/// with the same files and contents.
#[test]
fn e2e_two_vaults_converge_with_no_lost_changes() {
    let r = bare();
    let (_d1, a) = vault();
    let (_d2, b) = vault();
    let notes: u64 = 6;
    for i in 0..notes {
        let lines: Vec<String> = (0..12).map(|l| format!("line {l}")).collect();
        write(&a, &format!("notes/n{i}.md"), &format!("---\ntitle: N{i}\n---\n# N{i}\n\n{}\n", lines.join("\n")));
    }
    setup(&a, &r, "Studio");
    setup(&b, &r, "Air");
    let mut seed: u64 = 0x5eed_2026;
    let mut rnd = |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    let mut markers: Vec<String> = Vec::new();
    let mut conflicts = 0;
    let mut deleted: Vec<String> = Vec::new();
    let rounds: usize = 12;
    for round in 0..rounds {
        for (side, v) in [("A", &a), ("B", &b)] {
            // Edit a line of an existing note (A edits even lines, B odd, so
            // most edits merge; every 4th round both hit line 3 → conflict).
            let i = if round % 4 == 3 { round as u64 % notes } else { rnd(notes) };
            let path = format!("notes/n{i}.md");
            let text = read(v, &path);
            if !text.is_empty() {
                let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
                let target = if round % 4 == 3 { 3 } else { (rnd(6) * 2 + if side == "A" { 0 } else { 1 }) as usize };
                let idx = lines.iter().position(|l| l.starts_with("line 0")).unwrap_or(0) + target;
                if idx < lines.len() {
                    let m = format!("edit-{side}-{round}");
                    lines[idx] = format!("{} {m}", lines[idx]);
                    markers.push(m);
                    write(v, &path, &(lines.join("\n") + "\n"));
                }
            }
            // A new note per round and side.
            let m = format!("new-{side}-{round}");
            write(v, &format!("inbox/{m}.md"), &format!("# {m}\n"));
            markers.push(m);
            // Every third round, delete the note this side made two rounds ago.
            if round >= 2 && round % 3 == 0 {
                let old = format!("new-{side}-{}", round - 2);
                std::fs::remove_file(v.root().join(format!("inbox/{old}.md"))).unwrap();
                markers.retain(|x| x != &old);
                deleted.push(format!("inbox/{old}.md"));
            }
        }
        // Alternate who syncs first.
        let order: [(&Arc<Vault>, &str); 2] = if round % 2 == 0 { [(&a, "Studio"), (&b, "Air")] } else { [(&b, "Air"), (&a, "Studio")] };
        for (v, host) in order {
            conflicts += v.git_sync_once(&ctx(host)).unwrap().conflicts.len();
        }
    }
    // Settle: two more rounds without edits.
    for _ in 0..2 {
        a.git_sync_once(&ctx("Studio")).unwrap();
        b.git_sync_once(&ctx("Air")).unwrap();
    }
    assert_eq!(files_of(&a), files_of(&b));
    let mut all_a = String::new();
    for f in files_of(&a) {
        let (ta, tb) = (read(&a, &f), read(&b, &f));
        assert_eq!(ta, tb, "{f} differs");
        all_a.push_str(&ta);
    }
    let lost: Vec<&String> = markers.iter().filter(|m| !all_a.contains(m.as_str())).collect();
    for d in &deleted {
        assert!(!a.root().join(d).exists() && !b.root().join(d).exists(), "{d} came back");
    }
    println!(
        "e2e: {rounds} rounds, {} edits kept, {} deletions, {conflicts} conflicts kept as copies, {} files on each side, lost changes: {}",
        markers.len(),
        deleted.len(),
        files_of(&a).len(),
        lost.len()
    );
    assert!(lost.is_empty(), "lost: {lost:?}");
    for s in [a.git_sync_status(), b.git_sync_status()] {
        assert_eq!((s.ahead, s.behind, s.waiting), (0, 0, 0), "{s:?}");
    }
}

/// A fake GitHub: "creating" a repository makes a local bare repository.
struct FakeGithub {
    dir: tempfile::TempDir,
    created: std::sync::Mutex<Vec<(String, bool)>>,
}

impl github::RepoApi for FakeGithub {
    fn login(&self) -> crate::core::CoreResult<String> {
        Ok("alex-morgan".into())
    }
    fn list_repos(&self) -> crate::core::CoreResult<Vec<github::RepoInfo>> {
        Ok(vec![])
    }
    fn create_repo(&self, name: &str, private: bool, _description: &str) -> crate::core::CoreResult<github::RepoInfo> {
        if self.created.lock().unwrap().iter().any(|(n, _)| n == name) {
            return Err(crate::core::CoreError::Invalid("GitHub refused the request (422): a repository with this name probably exists already".into()));
        }
        let path = self.dir.path().join(format!("{name}.git"));
        init_bare(&path);
        self.created.lock().unwrap().push((name.into(), private));
        Ok(github::RepoInfo {
            full_name: format!("alex-morgan/{name}"),
            private,
            html_url: format!("https://github.com/alex-morgan/{name}"),
            clone_url: path.display().to_string(),
            ssh_url: String::new(),
            default_branch: None,
            empty: true,
            pushed_at: None,
        })
    }
    fn get_repo(&self, full_name: &str) -> crate::core::CoreResult<github::RepoInfo> {
        let name = full_name.split('/').nth(1).unwrap_or_default();
        let path = self.dir.path().join(format!("{name}.git"));
        if !path.exists() {
            return Err(crate::core::CoreError::NotFound("repository on GitHub (404)".into()));
        }
        Ok(github::RepoInfo {
            full_name: full_name.into(),
            private: true,
            html_url: format!("https://github.com/{full_name}"),
            clone_url: path.display().to_string(),
            ssh_url: String::new(),
            default_branch: Some("main".into()),
            empty: false,
            pushed_at: None,
        })
    }
}

#[test]
fn create_and_pick_a_repository_through_the_github_api() {
    let fake = FakeGithub { dir: tempfile::tempdir().unwrap(), created: Default::default() };
    let (_d1, a) = vault();
    write(&a, "notes/plan.md", &note(&TEN));
    let name = github::default_repo_name("Vault");
    let setup = a.git_setup_for(Some(&fake), Some("alex-morgan".into()), &SetupChoice::Create { name: name.clone(), private: true }).unwrap();
    assert_eq!(fake.created.lock().unwrap().as_slice(), &[(name.clone(), true)]);
    a.git_sync_setup(&setup, &ctx("Studio")).unwrap();
    let st = a.git_sync_status();
    assert_eq!(st.repo.as_deref(), Some(format!("alex-morgan/{name}").as_str()));
    assert_eq!(st.web_url.as_deref(), Some(format!("https://github.com/alex-morgan/{name}").as_str()));
    assert_eq!(a.git_sync_config().unwrap().login.as_deref(), Some("alex-morgan"));
    // A second Mac picks the existing repository and gets the files.
    let (_d2, b) = vault();
    let setup = b.git_setup_for(Some(&fake), Some("alex-morgan".into()), &SetupChoice::Existing { full_name: format!("alex-morgan/{name}") }).unwrap();
    assert_eq!(setup.branch.as_deref(), Some("main"));
    b.git_sync_setup(&setup, &ctx("Air")).unwrap();
    assert_eq!(read(&b, "notes/plan.md"), note(&TEN));
    // Errors are plain; nothing is set up.
    let (_d3, c) = vault();
    let dup = c.git_setup_for(Some(&fake), None, &SetupChoice::Create { name: name.clone(), private: true }).unwrap_err();
    assert!(dup.to_string().contains("exists already"), "{dup}");
    assert!(c.git_setup_for(Some(&fake), None, &SetupChoice::Create { name: "bad name".into(), private: true }).is_err());
    assert!(c.git_setup_for(None, None, &SetupChoice::Existing { full_name: "alex-morgan/x".into() }).unwrap_err().to_string().contains("connect GitHub"));
    assert!(c.git_setup_for(None, None, &SetupChoice::Adopt).is_err());
    assert!(c.git_sync_config().is_none());
}
