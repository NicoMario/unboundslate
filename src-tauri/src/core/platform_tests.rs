//! --- windows ---
//! Vault-level tests of the cross-platform rules (core/platform.rs): new
//! names Windows accepts, existing files with other names stay editable,
//! CRLF files keep their bytes, vault paths use `/`. They run on every
//! platform. Synthetic fixtures only.

use std::sync::Arc;

use super::node::NodeType;
use super::platform::name_problem;
use super::vault::Vault;

fn vault() -> (tempfile::TempDir, Arc<Vault>) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::open_ephemeral(dir.path()).unwrap();
    (dir, v)
}

const CRLF: &str = "---\r\nid: crlf-note\r\ntitle: Acme kickoff\r\n---\r\n# Acme kickoff\r\n\r\nFirst line\r\nSecond line\r\n";

#[test]
fn crlf_notes_keep_their_bytes_through_index_and_editor_save() {
    let (dir, v) = vault();
    let abs = dir.path().join("Acme kickoff.md");
    std::fs::write(&abs, CRLF).unwrap();
    v.full_scan().unwrap();
    // Indexing reads, never rewrites.
    assert_eq!(std::fs::read(&abs).unwrap(), CRLF.as_bytes());
    // An editor save of the same text (and of an edited text) writes exactly what it was given.
    let r = v.save_note_text("Acme kickoff.md", CRLF, Some(CRLF)).unwrap();
    assert!(r.conflict_copy.is_none());
    assert_eq!(std::fs::read(&abs).unwrap(), CRLF.as_bytes());
    let edited = CRLF.replace("Second line", "Second line, edited");
    v.save_note_text("Acme kickoff.md", &edited, Some(CRLF)).unwrap();
    let bytes = std::fs::read(&abs).unwrap();
    assert_eq!(bytes, edited.as_bytes());
    assert_eq!(bytes.windows(2).filter(|w| w == b"\r\n").count(), edited.matches("\r\n").count(), "no line ending was converted");
    // write_file (agents, imports) is byte-exact as well.
    v.write_file("Globex.md", CRLF).unwrap();
    assert_eq!(std::fs::read(dir.path().join("Globex.md")).unwrap(), CRLF.as_bytes());
}

#[test]
fn new_files_get_names_windows_accepts() {
    let (_dir, v) = vault();
    for bad in ["Notes/Q3: plan.md", "Notes/what?.md", "CON.md", "Notes/nul.canvas.json", "Notes/Trailing.", "Notes/Trailing space ", r"Notes\Acme.md", "Bad|Folder/Plan.md"] {
        let err = v.write_file(bad, "x").expect_err(bad).to_string();
        assert!(err.contains("cannot create"), "{bad}: {err}");
    }
    // Nothing was created on the way.
    assert!(!v.root().join("Bad|Folder").exists());
    v.write_file("Notes/Acme plan.md", "ok").unwrap();
}

#[test]
fn existing_files_with_other_names_stay_editable() {
    // Created by another program on macOS or Linux, where `:` and `?` are allowed.
    // Windows itself cannot hold such a file: `Meeting 10:30.md` would even
    // "succeed" there as an NTFS alternate data stream of `Meeting 10`.
    if cfg!(windows) {
        return;
    }
    let (dir, v) = vault();
    std::fs::write(dir.path().join("Meeting 10:30.md"), "old").unwrap();
    std::fs::create_dir_all(dir.path().join("Q3: plans")).unwrap();
    v.write_file("Meeting 10:30.md", "new").unwrap();
    assert_eq!(std::fs::read_to_string(dir.path().join("Meeting 10:30.md")).unwrap(), "new");
    // A new, valid file inside an existing folder with an invalid name is fine too.
    v.write_file("Q3: plans/Budget.md", "x").unwrap();
}

#[test]
fn titles_become_portable_file_names() {
    let (_dir, v) = vault();
    for title in ["Con", "Q3: plan / review?", "Notes...", "LPT1", "Aux.md"] {
        let (_, rel) = v.create_note(title, "", NodeType::Note, "").unwrap();
        assert!(!rel.contains('\\'), "{rel}");
        for part in rel.split('/') {
            assert_eq!(name_problem(part), None, "{title} → {rel}");
        }
    }
    assert_eq!(super::vault::slugify("con"), "con_");
    assert_eq!(super::conventions::file_safe("PRN."), "PRN_");
}

#[test]
fn vault_relative_paths_use_forward_slashes() {
    let (dir, v) = vault();
    let nested = dir.path().join("Clients").join("Acme").join("Kickoff.md");
    std::fs::create_dir_all(nested.parent().unwrap()).unwrap();
    std::fs::write(&nested, "# Kickoff\n").unwrap();
    v.full_scan().unwrap();
    let abs = v.root().join("Clients").join("Acme").join("Kickoff.md");
    assert_eq!(v.rel_path(&abs).unwrap(), "Clients/Acme/Kickoff.md");
    assert_eq!(v.abs_path("Clients/Acme/Kickoff.md").unwrap(), abs);
    let schema = v.schema().unwrap();
    assert_eq!(schema["platform"]["os"], super::platform::Os::current().id());
    assert!(schema["platform"]["ocr"]["available"].is_boolean());
}
