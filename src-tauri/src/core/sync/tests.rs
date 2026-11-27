//! End-to-end sync tests: two (or three) simulated devices on temp dirs,
//! talking through a folder, an in-process WebDAV / S3 server or a bare
//! Git repository.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use super::backend::{FolderBackend, MemoryBackend, SyncBackend};
use super::crypto::KdfParams;
use super::secrets::MemorySecrets;
use super::*;

struct Device {
    _dir: tempfile::TempDir,
    vault: Arc<Vault>,
    secrets: MemorySecrets,
}

impl Device {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path().join("vault")).unwrap();
        Self { _dir: dir, vault, secrets: MemorySecrets::default() }
    }
    fn write(&self, rel: &str, text: &str) {
        let abs = self.vault.root().join(rel);
        std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
        std::fs::write(abs, text).unwrap();
    }
    fn write_bytes(&self, rel: &str, bytes: &[u8]) {
        let abs = self.vault.root().join(rel);
        std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
        std::fs::write(abs, bytes).unwrap();
    }
    fn read(&self, rel: &str) -> Option<String> {
        std::fs::read_to_string(self.vault.root().join(rel)).ok()
    }
    fn exists(&self, rel: &str) -> bool {
        self.vault.root().join(rel).exists()
    }
    fn sync(&self, backend: &dyn SyncBackend) -> SyncReport {
        let key = self.vault.sync_key(&self.secrets).unwrap();
        self.vault.sync_once(backend, &key).unwrap()
    }
    fn try_sync(&self, backend: &dyn SyncBackend) -> CoreResult<SyncReport> {
        let key = self.vault.sync_key(&self.secrets).unwrap();
        self.vault.sync_once(backend, &key)
    }
    fn trashed(&self, name: &str) -> bool {
        walkdir::WalkDir::new(self.vault.root().join(".unboundslate/trash")).into_iter().filter_map(Result::ok).any(|e| e.file_name().to_string_lossy() == name)
    }
}

fn req(mode: SetupMode, name: &str) -> SetupRequest {
    SetupRequest { backend: BackendConfig::Folder { path: "/unused".into() }, secret: None, mode, passphrase: None, recovery_key: None, device_name: Some(name.into()) }
}

/// Device A creates the store, device B joins with the recovery key.
fn pair(backend: &dyn SyncBackend) -> (Device, Device) {
    let a = Device::new();
    let made = a.vault.sync_setup(backend, &req(SetupMode::Create, "Studio"), &a.secrets, None).unwrap();
    let phrase = made.recovery_key.expect("recovery key shown once");
    let b = Device::new();
    let mut join = req(SetupMode::Join, "MacBook");
    join.recovery_key = Some(phrase);
    b.vault.sync_setup(backend, &join, &b.secrets, None).unwrap();
    (a, b)
}

fn settle(a: &Device, b: &Device, backend: &dyn SyncBackend) {
    a.sync(backend);
    b.sync(backend);
    a.sync(backend);
}

#[test]
fn folder_backend_two_devices_end_to_end() {
    let store = tempfile::tempdir().unwrap();
    let backend = FolderBackend::new(store.path()).unwrap();
    let (a, b) = pair(&backend);
    a.write("clients/acme/Secret Plan.md", "---\nid: plan\ntitle: Secret Plan\n---\nLaunch on Friday.\n");
    a.write("boards/map.canvas.json", r#"{"nodes":[{"id":"n1","type":"text","x":0,"y":0,"width":10,"height":10,"text":"Hello"}],"edges":[]}"#);
    a.write_bytes("assets/photo.png", b"\x89PNG\r\n\x1a\nfake image bytes");
    let r = a.sync(&backend);
    assert_eq!(r.uploaded.len(), 3);
    let r = b.sync(&backend);
    assert_eq!(r.downloaded.len(), 3, "{r:?}");
    assert_eq!(b.read("clients/acme/Secret Plan.md").unwrap(), a.read("clients/acme/Secret Plan.md").unwrap());
    assert_eq!(std::fs::read(b.vault.root().join("assets/photo.png")).unwrap(), b"\x89PNG\r\n\x1a\nfake image bytes");
    // B's index knows the note.
    assert!(b.vault.index.resolve("plan").unwrap().is_some());

    // Zero knowledge: no file name, path or content in the store.
    for e in walkdir::WalkDir::new(store.path()).into_iter().filter_map(Result::ok).filter(|e| e.file_type().is_file()) {
        let name = e.path().display().to_string();
        assert!(!name.contains("Secret") && !name.contains("acme") && !name.contains("photo"), "{name}");
        let bytes = std::fs::read(e.path()).unwrap();
        for needle in [&b"Secret"[..], b"Friday", b"Hello", b"clients/", b"fake image"] {
            assert!(!bytes.windows(needle.len()).any(|w| w == needle), "{name} leaks {}", String::from_utf8_lossy(needle));
        }
    }

    // Edits flow back, and an idle sync changes nothing.
    b.write("clients/acme/Secret Plan.md", "---\nid: plan\ntitle: Secret Plan\n---\nLaunch on Monday.\n");
    b.sync(&backend);
    let r = a.sync(&backend);
    assert_eq!(r.downloaded, vec!["clients/acme/Secret Plan.md".to_string()]);
    assert!(a.read("clients/acme/Secret Plan.md").unwrap().contains("Monday"));
    let idle = a.sync(&backend);
    assert!(idle.uploaded.is_empty() && idle.downloaded.is_empty(), "{idle:?}");
    assert_eq!(a.vault.sync_status().devices.len(), 2);
    assert_eq!(a.vault.sync_status().pending, 0);
}

// --- data safety ---
#[test]
fn joining_with_a_diverged_copy_records_conflicts_and_never_doubles() {
    let backend = MemoryBackend::default();
    let a = Device::new();
    let b = Device::new();
    // Both Macs already hold a copy of the vault (git, iCloud, USB) that differs in one line.
    let body: String = (0..100).map(|i| format!("line {i}\n")).collect();
    let note = format!("---\nid: n\ntitle: N\n---\n{body}");
    a.write("n.md", &note);
    b.write("n.md", &note.replace("line 50\n", "line 50 (edited on B)\n"));
    a.write("same.md", "identical\n");
    b.write("same.md", "identical\n");
    let made = a.vault.sync_setup(&backend, &req(SetupMode::Create, "Studio"), &a.secrets, None).unwrap();
    a.sync(&backend);
    let mut join = req(SetupMode::Join, "MacBook");
    join.recovery_key = made.recovery_key;
    b.vault.sync_setup(&backend, &join, &b.secrets, None).unwrap();
    let r = b.sync(&backend);
    assert_eq!(r.conflicts, vec!["n.md".to_string()], "{r:?}");
    let text = b.read("n.md").unwrap();
    assert_eq!(text.lines().count(), 104, "not doubled");
    assert!(text.contains("line 50 (edited on B)"), "B's version stays in place");
    assert_eq!(b.read("same.md").as_deref(), Some("identical\n"));
    let c = &b.vault.sync_conflicts()[0];
    let versions = b.vault.sync_conflict_versions(&c.id).unwrap();
    let v = serde_json::to_value(&versions).unwrap().to_string();
    assert!(v.contains("line 50\\n") && v.contains("line 50 (edited on B)"), "both versions are kept");
}

#[test]
fn markdown_edits_on_both_devices_merge() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("n.md", "---\nid: n\ntitle: N\nstatus: todo\n---\n# N\n\nfirst\nsecond\nthird\n");
    settle(&a, &b, &backend);
    a.write("n.md", "---\nid: n\ntitle: N (renamed)\nstatus: todo\n---\n# N\n\nfirst, edited on A\nsecond\nthird\n");
    b.write("n.md", "---\nid: n\ntitle: N\nstatus: done\n---\n# N\n\nfirst\nsecond\nthird, edited on B\n");
    a.sync(&backend);
    let r = b.sync(&backend);
    assert_eq!(r.merged, vec!["n.md".to_string()], "{r:?}");
    assert!(r.conflicts.is_empty());
    a.sync(&backend);
    // A changed the title, B the status: both keys and both lines survive.
    let expect = "---\nid: n\ntitle: N (renamed)\nstatus: done\n---\n# N\n\nfirst, edited on A\nsecond\nthird, edited on B\n";
    assert_eq!(b.read("n.md").as_deref(), Some(expect));
    assert_eq!(a.read("n.md").as_deref(), Some(expect));
    assert!(a.vault.sync_conflicts().is_empty() && b.vault.sync_conflicts().is_empty());
}

#[test]
fn same_line_conflict_keeps_both_and_resolves_everywhere() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("n.md", "intro\nThe budget is 10k.\nmiddle\noutro\n");
    settle(&a, &b, &backend);
    a.write("n.md", "intro\nThe budget is 12k.\nmiddle\noutro\n");
    b.write("n.md", "intro\nThe budget is 15k.\nmiddle\noutro, B\n");
    a.sync(&backend);
    let r = b.sync(&backend);
    assert_eq!(r.conflicts, vec!["n.md".to_string()]);
    // B's version is in place; nothing is lost.
    assert_eq!(b.read("n.md").unwrap(), "intro\nThe budget is 15k.\nmiddle\noutro, B\n");
    let cs = b.vault.sync_conflicts();
    assert_eq!(cs.len(), 1);
    assert_eq!(cs[0].kind, ConflictKind::Content);
    assert!(cs[0].mine.this_device && cs[0].mine.device_name == "MacBook" && cs[0].theirs.device_name == "Studio");
    let v = b.vault.sync_conflict_versions(&cs[0].id).unwrap();
    assert_eq!(v.mine.as_deref(), Some("intro\nThe budget is 15k.\nmiddle\noutro, B\n"));
    assert_eq!(v.theirs.as_deref(), Some("intro\nThe budget is 12k.\nmiddle\noutro, B\n"), "theirs keeps B's clean change too");

    // A learns about the conflict from B's manifest, oriented to A.
    a.sync(&backend);
    let on_a = a.vault.sync_conflicts();
    assert_eq!(on_a.len(), 1);
    assert!(on_a[0].mine.this_device && on_a[0].mine.device_name == "Studio");
    assert_eq!(a.read("n.md").unwrap(), b.read("n.md").unwrap());
    let va = a.vault.sync_conflict_versions(&on_a[0].id).unwrap();
    assert_eq!(va.mine.as_deref(), Some("intro\nThe budget is 12k.\nmiddle\noutro, B\n"));

    // A keeps its own version: written in place, resolved on both devices.
    let (_, summary) = a.vault.resolve_sync_conflict(&on_a[0].id, Choice::Mine).unwrap();
    assert!(summary.contains("Studio"), "{summary}");
    assert_eq!(a.read("n.md").unwrap(), "intro\nThe budget is 12k.\nmiddle\noutro, B\n");
    settle(&a, &b, &backend);
    assert_eq!(b.read("n.md").unwrap(), "intro\nThe budget is 12k.\nmiddle\noutro, B\n");
    assert!(a.vault.sync_conflicts().is_empty());
    assert!(b.vault.sync_conflicts().is_empty());
}

#[test]
fn keep_both_writes_a_conflict_copy() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("notes/x.md", "line\n");
    settle(&a, &b, &backend);
    a.write("notes/x.md", "line A\n");
    b.write("notes/x.md", "line B\n");
    a.sync(&backend);
    b.sync(&backend);
    let c = &b.vault.sync_conflicts()[0];
    let (_, summary) = b.vault.resolve_sync_conflict(&c.id, Choice::Both).unwrap();
    assert!(summary.contains("kept both"), "{summary}");
    let copy = walkdir::WalkDir::new(b.vault.root().join("notes")).into_iter().filter_map(Result::ok).find(|e| e.file_name().to_string_lossy().contains("(conflict Studio")).expect("copy").into_path();
    assert_eq!(std::fs::read_to_string(&copy).unwrap(), "line A\n");
    assert_eq!(b.read("notes/x.md").unwrap(), "line B\n");
    settle(&a, &b, &backend);
    let name = copy.file_name().unwrap().to_string_lossy().to_string();
    assert!(a.exists(&format!("notes/{name}")), "the copy syncs like any file");
    assert!(b.vault.resolve_sync_conflict(&c.id, Choice::Mine).is_err(), "already resolved");
}

#[test]
fn keep_theirs_keeps_later_edits() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("t.md", "a\nb\nc\nd\n");
    settle(&a, &b, &backend);
    a.write("t.md", "a\nb from A\nc\nd\n");
    b.write("t.md", "a\nb from B\nc\nd\n");
    a.sync(&backend);
    b.sync(&backend);
    // B edits again before resolving; keeping A's version keeps that edit.
    b.write("t.md", "a\nb from B\nc\nd, later\n");
    let c = &b.vault.sync_conflicts()[0];
    b.vault.resolve_sync_conflict(&c.id, Choice::Theirs).unwrap();
    assert_eq!(b.read("t.md").unwrap(), "a\nb from A\nc\nd, later\n");
}

#[test]
fn canvas_moved_on_one_device_and_edited_on_the_other() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    let board = |x: i64, text: &str, extra: &str| {
        format!(r#"{{"nodes":[{{"id":"n1","type":"text","x":{x},"y":0,"width":100,"height":50,"text":"{text}"}}{extra}],"edges":[]}}"#)
    };
    a.write("b.canvas.json", &board(0, "Idea", ""));
    settle(&a, &b, &backend);
    a.write("b.canvas.json", &board(300, "Idea", ""));
    b.write("b.canvas.json", &board(0, "Idea, refined", r#",{"id":"n2","type":"sticky","x":0,"y":100,"width":10,"height":10,"text":"New"}"#));
    a.sync(&backend);
    let r = b.sync(&backend);
    assert!(r.conflicts.is_empty(), "{r:?}");
    a.sync(&backend);
    let v: serde_json::Value = serde_json::from_str(&a.read("b.canvas.json").unwrap()).unwrap();
    assert_eq!(v["nodes"][0]["x"], 300);
    assert_eq!(v["nodes"][0]["text"], "Idea, refined");
    assert_eq!(v["nodes"][1]["id"], "n2");
    assert_eq!(a.read("b.canvas.json"), b.read("b.canvas.json"));
    // The merged board is still a valid board for the index.
    assert!(a.vault.list_canvases().unwrap().iter().any(|c| c.path == "b.canvas.json"));
}

#[test]
fn delete_propagates_to_the_trash_and_delete_vs_edit_keeps_the_edit() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("gone.md", "bye\n");
    a.write("kept.md", "v1\n");
    settle(&a, &b, &backend);

    std::fs::remove_file(a.vault.root().join("gone.md")).unwrap();
    a.sync(&backend);
    let r = b.sync(&backend);
    assert_eq!(r.trashed, vec!["gone.md".to_string()]);
    assert!(!b.exists("gone.md") && b.trashed("gone.md"), "removed files go to the vault trash, never deleted");

    std::fs::remove_file(a.vault.root().join("kept.md")).unwrap();
    b.write("kept.md", "v2, edited on B\n");
    a.sync(&backend);
    b.sync(&backend);
    a.sync(&backend);
    assert_eq!(a.read("kept.md").as_deref(), Some("v2, edited on B\n"), "the edit wins over the delete");
    assert_eq!(b.read("kept.md").as_deref(), Some("v2, edited on B\n"));
    let cs = b.vault.sync_conflicts();
    assert_eq!(cs.len(), 1);
    assert_eq!(cs[0].kind, ConflictKind::DeleteEdit);
    assert!(cs[0].theirs.deleted && !cs[0].mine.deleted);
    // Agreeing with the delete moves the file to the trash.
    b.vault.resolve_sync_conflict(&cs[0].id, Choice::Theirs).unwrap();
    assert!(!b.exists("kept.md") && b.trashed("kept.md"));
}

#[test]
fn rename_on_one_device_edit_on_the_other() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("drafts/plan.md", "one\ntwo\nthree\n");
    settle(&a, &b, &backend);
    std::fs::create_dir_all(a.vault.root().join("final")).unwrap();
    std::fs::rename(a.vault.root().join("drafts/plan.md"), a.vault.root().join("final/plan.md")).unwrap();
    b.write("drafts/plan.md", "one\ntwo, edited on B\nthree\n");
    a.sync(&backend);
    let r = b.sync(&backend);
    assert!(r.notes.iter().any(|n| n.contains("renamed")), "{r:?}");
    a.sync(&backend);
    for d in [&a, &b] {
        assert_eq!(d.read("final/plan.md").as_deref(), Some("one\ntwo, edited on B\nthree\n"));
        assert!(!d.exists("drafts/plan.md"));
    }
    assert!(b.trashed("plan.md"));
}

#[test]
fn binary_conflict_last_writer_wins_and_keeps_a_copy() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write_bytes("assets/logo.png", b"\x89PNG v1");
    settle(&a, &b, &backend);
    a.write_bytes("assets/logo.png", b"\x89PNG from A");
    std::thread::sleep(std::time::Duration::from_millis(20));
    b.write_bytes("assets/logo.png", b"\x89PNG from B, newer");
    a.sync(&backend);
    let r = b.sync(&backend);
    assert_eq!(r.conflicts, vec!["assets/logo.png".to_string()]);
    a.sync(&backend);
    for d in [&a, &b] {
        assert_eq!(std::fs::read(d.vault.root().join("assets/logo.png")).unwrap(), b"\x89PNG from B, newer");
        let copy = std::fs::read_dir(d.vault.root().join("assets")).unwrap().filter_map(Result::ok).find(|e| e.file_name().to_string_lossy().starts_with("logo (conflict Studio")).expect("copy");
        assert_eq!(std::fs::read(copy.path()).unwrap(), b"\x89PNG from A");
    }
    // Keeping A's version puts it in place and trashes the copy.
    let c = &a.vault.sync_conflicts()[0];
    assert_eq!(c.kind, ConflictKind::Binary);
    a.vault.resolve_sync_conflict(&c.id, Choice::Mine).unwrap();
    assert_eq!(std::fs::read(a.vault.root().join("assets/logo.png")).unwrap(), b"\x89PNG from A");
    assert!(a.trashed(c.copy_path.as_ref().unwrap().rsplit('/').next().unwrap()));
}

/// Wraps a backend and fails every call while "offline".
struct Flaky<B: SyncBackend> {
    inner: B,
    offline: AtomicBool,
}

impl<B: SyncBackend> SyncBackend for Flaky<B> {
    fn label(&self) -> String {
        self.inner.label()
    }
    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>> {
        if self.offline.load(Ordering::SeqCst) {
            return Err(CoreError::Invalid("offline or unreachable (test)".into()));
        }
        self.inner.get(key)
    }
    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()> {
        if self.offline.load(Ordering::SeqCst) {
            return Err(CoreError::Invalid("offline or unreachable (test)".into()));
        }
        self.inner.put(key, data)
    }
    fn list(&self, dir: &str) -> CoreResult<Vec<String>> {
        if self.offline.load(Ordering::SeqCst) {
            return Err(CoreError::Invalid("offline or unreachable (test)".into()));
        }
        self.inner.list(dir)
    }
}

#[test]
fn offline_changes_queue_and_sync_on_reconnect() {
    let backend = Flaky { inner: MemoryBackend::default(), offline: AtomicBool::new(false) };
    let (a, b) = pair(&backend);
    a.write("one.md", "1\n");
    settle(&a, &b, &backend);
    backend.offline.store(true, Ordering::SeqCst);
    a.write("one.md", "1, offline edit\n");
    a.write("two.md", "2\n");
    assert!(a.try_sync(&backend).is_err());
    let st = a.vault.sync_status();
    assert!(st.last_error.unwrap().contains("offline"));
    assert_eq!(st.pending, 2, "{:?}", st.pending_paths);
    assert_eq!(st.pending_paths, vec!["one.md".to_string(), "two.md".to_string()]);
    backend.offline.store(false, Ordering::SeqCst);
    a.sync(&backend);
    let st = a.vault.sync_status();
    assert_eq!((st.pending, st.last_error), (0, None));
    b.sync(&backend);
    assert_eq!(b.read("one.md").as_deref(), Some("1, offline edit\n"));
    assert_eq!(b.read("two.md").as_deref(), Some("2\n"));
    let ops = a.vault.sync_oplog(10);
    assert!(ops.iter().any(|o| o["op"] == "create" && o["path"] == "two.md"));
}

#[test]
fn tampered_blobs_and_rolled_back_manifests_are_refused() {
    let store = tempfile::tempdir().unwrap();
    let backend = FolderBackend::new(store.path()).unwrap();
    let (a, b) = pair(&backend);
    a.write("n.md", "v1\n");
    a.sync(&backend);
    let old_manifest = std::fs::read(store.path().join(format!("devices/{}.json", a.vault.sync_state().unwrap().unwrap().device_id))).unwrap();
    // Flip one byte of every blob.
    for e in walkdir::WalkDir::new(store.path().join("blobs")).into_iter().filter_map(Result::ok).filter(|e| e.file_type().is_file()) {
        let mut bytes = std::fs::read(e.path()).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 0x40;
        std::fs::write(e.path(), bytes).unwrap();
    }
    let err = b.try_sync(&backend).unwrap_err().to_string();
    assert!(err.contains("authentication"), "{err}");
    assert!(!b.exists("n.md"));

    // A fresh blob, then the backend serves A's old manifest again.
    a.write("n.md", "v2\n");
    a.sync(&backend);
    b.sync(&backend);
    assert_eq!(b.read("n.md").as_deref(), Some("v2\n"));
    let a_id = a.vault.sync_state().unwrap().unwrap().device_id;
    std::fs::write(store.path().join(format!("devices/{a_id}.json")), old_manifest).unwrap();
    let r = b.sync(&backend);
    assert!(r.errors.iter().any(|e| e.contains("rollback")), "{r:?}");
    assert_eq!(b.read("n.md").as_deref(), Some("v2\n"));
}

#[test]
fn setup_checks_keys_and_passphrases() {
    let backend = MemoryBackend::default();
    let a = Device::new();
    let mut create = req(SetupMode::Create, "A");
    create.passphrase = Some("a long passphrase".into());
    let made = a.vault.sync_setup(&backend, &create, &a.secrets, Some(KdfParams::with_cost(64, 1))).unwrap();
    assert!(made.recovery_key.is_some());
    assert!(a.vault.sync_setup(&backend, &create, &a.secrets, None).unwrap_err().to_string().contains("Join"));

    let b = Device::new();
    let mut join = req(SetupMode::Join, "B");
    join.passphrase = Some("a wrong passphrase".into());
    assert!(b.vault.sync_setup(&backend, &join, &b.secrets, None).unwrap_err().to_string().contains("wrong"));
    join.passphrase = Some("a long passphrase".into());
    b.vault.sync_setup(&backend, &join, &b.secrets, None).unwrap();
    // The recovery key works as well.
    let c = Device::new();
    let mut join = req(SetupMode::Join, "C");
    join.recovery_key = made.recovery_key.clone();
    c.vault.sync_setup(&backend, &join, &c.secrets, None).unwrap();

    a.write("x.md", "hello\n");
    a.sync(&backend);
    b.sync(&backend);
    c.sync(&backend);
    assert_eq!(c.read("x.md").as_deref(), Some("hello\n"));
    assert!(Device::new().vault.sync_setup(&MemoryBackend::default(), &req(SetupMode::Join, "D"), &MemorySecrets::default(), None).is_err());
}

#[test]
fn three_devices_converge() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    let c = Device::new();
    let mut join = req(SetupMode::Join, "Mini");
    join.recovery_key = Some(SyncKey::import(&a.secrets.get(&secrets::key_account(&a.vault.sync_config().unwrap().unwrap().store_id)).unwrap().unwrap()).unwrap().recovery_phrase());
    c.vault.sync_setup(&backend, &join, &c.secrets, None).unwrap();
    a.write("n.md", "a\n-\nb\n-\nc\n");
    for d in [&a, &b, &c] {
        d.sync(&backend);
    }
    a.write("n.md", "a1\n-\nb\n-\nc\n");
    b.write("n.md", "a\n-\nb1\n-\nc\n");
    c.write("n.md", "a\n-\nb\n-\nc1\n");
    for _ in 0..2 {
        for d in [&a, &b, &c] {
            d.sync(&backend);
        }
    }
    for d in [&a, &b, &c] {
        assert_eq!(d.read("n.md").as_deref(), Some("a1\n-\nb1\n-\nc1\n"));
    }
}

#[test]
fn webdav_backend_against_a_fake_server() {
    let (url, files) = testserver::fake_webdav("me", "s3cret");
    let backend = webdav::WebDavBackend::new(&url, "me", "s3cret").unwrap();
    let (a, b) = pair(&backend);
    a.write("notes/w.md", "over webdav\n");
    a.sync(&backend);
    b.sync(&backend);
    assert_eq!(b.read("notes/w.md").as_deref(), Some("over webdav\n"));
    assert!(files.lock().unwrap().keys().any(|k| k.starts_with("/dav/blobs/")));
    assert!(files.lock().unwrap().keys().all(|k| !k.contains("notes")));
    let wrong = webdav::WebDavBackend::new(&url, "me", "nope").unwrap();
    assert!(wrong.get("store.json").unwrap_err().to_string().contains("access denied"));
}

#[test]
fn s3_backend_against_a_fake_server_with_signature_checks() {
    let (url, objects) = testserver::fake_s3("slate", "AKIDTEST", "secret/key+value");
    let backend = s3::S3Backend::new(&url, "eu-central-1", "slate", "team one", "AKIDTEST", "secret/key+value", true).unwrap();
    let (a, b) = pair(&backend);
    // A third device so device listing needs pagination (two per page).
    let c = Device::new();
    let mut join = req(SetupMode::Join, "Mini");
    join.recovery_key = Some(SyncKey::import(&a.secrets.get(&secrets::key_account(&a.vault.sync_config().unwrap().unwrap().store_id)).unwrap().unwrap()).unwrap().recovery_phrase());
    c.vault.sync_setup(&backend, &join, &c.secrets, None).unwrap();
    a.write("s.md", "over s3\n");
    b.write("t.md", "from b\n");
    a.sync(&backend);
    b.sync(&backend);
    c.sync(&backend);
    a.sync(&backend);
    assert_eq!(c.read("s.md").as_deref(), Some("over s3\n"));
    assert_eq!(a.read("t.md").as_deref(), Some("from b\n"));
    assert_eq!(a.vault.sync_status().devices.len(), 3);
    assert!(objects.lock().unwrap().keys().all(|k| k.starts_with("team one/")));
    let bad = s3::S3Backend::new(&url, "eu-central-1", "slate", "", "AKIDTEST", "wrong", true).unwrap();
    assert!(bad.get("store.json").unwrap_err().to_string().contains("access denied"));
}

#[test]
fn git_backend_with_a_bare_repository() {
    if std::process::Command::new("git").arg("--version").output().is_err() {
        return;
    }
    let remote = tempfile::tempdir().unwrap();
    let mut git = std::process::Command::new("git");
    crate::core::test_git::isolate_config(&mut git);
    let ok = git.args(["init", "--quiet", "--bare"]).arg(remote.path()).status().unwrap();
    assert!(ok.success());
    let url = remote.path().to_string_lossy().to_string();
    let a = Device::new();
    let ga = git::GitBackend::new(&url, "main", a.vault.sync_git_dir()).unwrap();
    let made = a.vault.sync_setup(&ga, &req(SetupMode::Create, "A"), &a.secrets, None).unwrap();
    let b = Device::new();
    let gb = git::GitBackend::new(&url, "main", b.vault.sync_git_dir()).unwrap();
    let mut join = req(SetupMode::Join, "B");
    join.recovery_key = made.recovery_key;
    b.vault.sync_setup(&gb, &join, &b.secrets, None).unwrap();
    a.write("g.md", "via git\n");
    b.write("h.md", "from b\n");
    a.sync(&ga);
    b.sync(&gb);
    a.sync(&ga);
    assert_eq!(b.read("g.md").as_deref(), Some("via git\n"));
    assert_eq!(a.read("h.md").as_deref(), Some("from b\n"));
    // The clone is inside the vault's meta folder, never synced or indexed.
    assert!(a.vault.root().join(".unboundslate/sync/git/store.json").exists());
    assert!(!a.vault.sync_pending().unwrap().iter().any(|p| p.contains("store.json")));
}

#[test]
fn conflict_copy_names() {
    assert_eq!(conflict_copy_name("notes/plan.md", "MacBook Air", "2026-11-25T09:40:12Z"), "notes/plan (conflict MacBook Air 2026-11-25 0940).md");
    assert_eq!(conflict_copy_name("b.canvas.json", "Mac/1", "2026-11-25T09:40:12Z"), "b (conflict Mac-1 2026-11-25 0940).canvas.json");
    assert_eq!(conflict_copy_name("README", "", "2026-11-25T09:40:12Z"), "README (conflict other device 2026-11-25 0940)");
    assert_eq!(conflict_copy_name(".env", "x", "2026-11-25T09:40:12Z"), ".env (conflict x 2026-11-25 0940)");
}

#[test]
fn mcp_tools_report_and_resolve_conflicts() {
    let backend = MemoryBackend::default();
    let (a, b) = pair(&backend);
    a.write("m.md", "x\n");
    settle(&a, &b, &backend);
    a.write("m.md", "x from A\n");
    b.write("m.md", "x from B\n");
    a.sync(&backend);
    b.sync(&backend);
    let status = crate::mcp::tools::call(&b.vault, "sync_status", &serde_json::json!({}), false, None).unwrap();
    assert_eq!(status["conflicts"], 1);
    assert_eq!(status["configured"], true);
    let list = crate::mcp::tools::call(&b.vault, "list_conflicts", &serde_json::json!({"include_versions": true}), false, None).unwrap();
    let id = list["conflicts"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(list["conflicts"][0]["versions"]["theirs"], "x from A\n");
    assert!(crate::mcp::tools::call(&b.vault, "resolve_conflict", &serde_json::json!({"id": id, "choice": "theirs"}), true, None).is_err(), "read-only mode");
    let r = crate::mcp::tools::call(&b.vault, "resolve_conflict", &serde_json::json!({"id": id, "choice": "theirs"}), false, Some("claude-code")).unwrap();
    assert!(r["logged"]["id"].as_str().is_some(), "{r}");
    assert_eq!(b.read("m.md").as_deref(), Some("x from A\n"));
    // The agent's resolution is undoable like any agent write.
    let undo = b.vault.undo_agent_action(r["logged"]["id"].as_str().unwrap(), false).unwrap();
    assert!(undo.undone_at.is_some());
    assert_eq!(b.read("m.md").as_deref(), Some("x from B\n"));
}
