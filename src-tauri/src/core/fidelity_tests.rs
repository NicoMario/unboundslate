//! --- fidelity --- Regression tests for opening an existing Obsidian vault
//! in place without changing a byte. Every fixture is synthetic: it
//! reproduces one class of problem found on real vaults, never real content.
//!
//! `acceptance_on_vault_copy` (ignored) runs the same checks on a copy of a
//! real vault: `FIDELITY_VAULT=<copy> FIDELITY_OUT=<report.json> cargo test
//! --lib acceptance_on_vault_copy -- --ignored`. It writes to the copy.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::core::agent::NoteInput;
use crate::core::error::CoreError;
use crate::core::index::NodeFilter;
use crate::core::markdown;
use crate::core::vault::Vault;

fn write(root: &Path, rel: &str, bytes: &[u8]) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

fn vault(files: &[(&str, &[u8])]) -> (tempfile::TempDir, std::sync::Arc<Vault>) {
    let dir = tempfile::tempdir().unwrap();
    for (rel, bytes) in files {
        write(dir.path(), rel, bytes);
    }
    let v = Vault::open_ephemeral(dir.path()).unwrap();
    v.full_scan().unwrap();
    (dir, v)
}

/// Lines that differ between two texts once the common start and end are removed.
fn changed_lines(before: &str, after: &str) -> usize {
    let a: Vec<&str> = before.split_inclusive('\n').collect();
    let b: Vec<&str> = after.split_inclusive('\n').collect();
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let mut end = 0;
    while end < a.len() - start && end < b.len() - start && a[a.len() - 1 - end] == b[b.len() - 1 - end] {
        end += 1;
    }
    (a.len() - start - end).max(b.len() - start - end)
}

fn note(r: &str) -> NoteInput {
    NoteInput { r#ref: Some(r.to_string()), ..Default::default() }
}

#[test]
fn nfd_names_and_all_link_forms_resolve_like_obsidian() {
    let nfd = "Kunden/Mu\u{308}ller/00 U\u{308}bersicht.md";
    let (_d, v) = vault(&[
        (nfd, b"# Overview\n\n## Abschnitt\n\ntext ^blk\n"),
        ("Kunden/Note With Spaces.md", b"x\n"),
        ("assets/pic 1.png", b"\x89PNG"),
        ("Case.md", b"# Case\n"),
        (
            "Home.md",
            "[[Kunden/Müller/00 Übersicht]] [[00 Übersicht#Abschnitt]] [[00 übersicht#^blk|alias]] [[case]] [[#Local]]\n\
             [a](<Kunden/Note With Spaces.md>) [b](Kunden/Note%20With%20Spaces.md) ![](assets/pic%201.png) [c](./Case.md)\n\
             | [[Case\\|in a table]] | [[Missing]] |\n# Local\n"
                .as_bytes(),
        ),
    ]);
    let home = v.index.resolve("Home").unwrap().unwrap();
    let out = v.index.outgoing(&home.id).unwrap();
    let unresolved: Vec<&str> = out.iter().filter(|l| l.target_id.is_none()).map(|l| l.target.as_str()).collect();
    assert_eq!(unresolved, vec!["Missing"], "{out:#?}");
    assert_eq!(out.len(), 11);
    // NFC references (what agents and Obsidian links type) find NFD files.
    let s = v.index.resolve("Kunden/Müller/00 Übersicht.md").unwrap().unwrap();
    assert_eq!(s.path, nfd, "the on-disk name is kept");
    assert_eq!(s.display_title, "Overview");
    let ctx = v.node_context("Home").unwrap();
    assert!(ctx.transclusions.is_empty());
}

#[test]
fn links_to_media_boards_and_ordinary_files_resolve() {
    let (_d, v) = vault(&[
        ("media/clip.mp4", b"\0"),
        ("Board.canvas", b"{\"nodes\":[],\"edges\":[]}"),
        ("data.xlsx", b"PK"),
        ("Home.md", b"![[clip.mp4]] [[Board.canvas]] [[data.xlsx]] [[missing.xlsx]]\n"),
    ]);
    let home = v.index.resolve("Home").unwrap().unwrap();
    let out = v.index.outgoing(&home.id).unwrap();
    let unresolved: Vec<&str> = out.iter().filter(|l| l.target_id.is_none()).map(|l| l.target.as_str()).collect();
    assert_eq!(unresolved, vec!["missing.xlsx"]);
}

#[test]
fn identical_names_are_ambiguous_never_silently_picked() {
    let (_d, v) = vault(&[
        ("A/00 Projektstand.md", b"a\n"),
        ("B/C/00 Projektstand.md", b"b\n"),
        ("A/Link.md", b"[[00 Projektstand]]\n"),
        ("Other.md", b"---\ntitle: Shared\n---\n"),
        ("Deep/Shared.md", b"x\n"),
    ]);
    match v.index.resolve("00 Projektstand") {
        Err(CoreError::Ambiguous { candidates, .. }) => assert_eq!(candidates.len(), 2),
        other => panic!("expected ambiguous, got {other:?}"),
    }
    let err = v.write_note(&NoteInput { status: Some("x".into()), ..note("00 Projektstand") }).unwrap_err();
    assert!(err.to_string().contains("ambiguous"), "{err}");
    assert_eq!(v.index.resolve("B/C/00 Projektstand").unwrap().unwrap().path, "B/C/00 Projektstand.md");
    assert_eq!(v.index.resolve("C/00 Projektstand").unwrap().unwrap().path, "B/C/00 Projektstand.md");
    // A file name beats a title: `Shared` is the file Deep/Shared.md, as in Obsidian.
    assert_eq!(v.index.resolve("Shared").unwrap().unwrap().path, "Deep/Shared.md");
    // Ids come from the path: no collisions, no `~` suffixes.
    let a = v.index.resolve("A/00 Projektstand").unwrap().unwrap();
    let b = v.index.resolve("B/C/00 Projektstand").unwrap().unwrap();
    assert_ne!(a.id, b.id);
    assert!(!a.id.contains('~') && !b.id.contains('~'));
    assert_eq!(a.label, "00 Projektstand (A)");
    assert_eq!(b.label, "00 Projektstand (B/C)");
    // A body link picks the note in the linking note's folder, as Obsidian does.
    let link = v.index.resolve("A/Link").unwrap().unwrap();
    assert_eq!(v.index.outgoing(&link.id).unwrap()[0].target_id.as_deref(), Some(a.id.as_str()));
}

#[test]
fn writes_change_only_what_changed() {
    let files: Vec<(&str, &[u8])> = vec![
        ("Bom.md", "\u{feff}---\r\ntitle: Win\r\n# Kommentar\r\ntags: [a]\r\n---\r\n\r\nbody\r\n".as_bytes()),
        ("Templ.md", b"---\ntype: meeting\ncustomer: # nur bei Kundenbezug\ndate: {{date}}\nsource_ids: [WM01, WM02]\nfinder_version: \"6.2\"\n---\n\n# {{title}}\n"),
        ("Plain.md", b"# Plain\n\ntext"),
        ("Dup.md", b"---\nstatus: a\nstatus: b\n---\n"),
        ("Exc.md", b"---\n\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n\n---\n==text==\n"),
    ];
    let (d, v) = vault(&files);
    for (rel, bytes) in &files {
        v.write_note(&note(rel)).unwrap();
        assert_eq!(std::fs::read(d.path().join(rel)).unwrap(), *bytes, "no-op write changed {rel}");
        let r = v.write_note(&NoteInput { status: Some("reviewed".into()), ..note(rel) }).unwrap();
        let after = std::fs::read_to_string(d.path().join(rel)).unwrap();
        // One line; a file without frontmatter gets a three-line block.
        let expected = if bytes.starts_with(b"---") || bytes.starts_with("\u{feff}---".as_bytes()) { 1 } else { 3 };
        assert_eq!(changed_lines(std::str::from_utf8(bytes).unwrap(), &after), expected, "{rel}:\n{after}\n{}", r.0.diff);
        assert!(!after.contains("\nid:") && !after.contains("\ntitle: Plain"), "{rel}: {after}");
    }
    let bom = std::fs::read_to_string(d.path().join("Bom.md")).unwrap();
    assert!(bom.starts_with('\u{feff}') && bom.contains("# Kommentar\r\n") && bom.contains("status: reviewed\r\n"), "{bom:?}");
    // Appending to a CRLF body keeps CRLF and every existing byte.
    v.write_note(&NoteInput { append: Some("more".into()), ..note("Bom.md") }).unwrap();
    let after = std::fs::read_to_string(d.path().join("Bom.md")).unwrap();
    assert!(after.starts_with(&bom) && after.ends_with("body\r\n\r\nmore\r\n"), "{after:?}");
}

#[test]
fn unreadable_files_are_indexed_and_reported() {
    let (d, v) = vault(&[
        ("Latin1.md", b"# Caf\xe9\n\ntext\n"),
        ("Broken.md", b"---\ntitle: ok\nbad: [unclosed\n---\nbody\n"),
        ("Placeholder.md", b"---\ncreated: {{date}}\n---\n"),
        ("Fine.md", b"# Fine\n"),
    ]);
    let all = v.index.list(&NodeFilter { kind: Some("markdown".into()), ..Default::default() }).unwrap();
    assert_eq!(all.len(), 4);
    let problems = v.index.problems().unwrap();
    let paths: HashSet<&str> = problems.iter().map(|p| p.path.as_str()).collect();
    assert_eq!(paths, HashSet::from(["Latin1.md", "Broken.md"]), "{problems:?}");
    assert!(problems.iter().any(|p| p.path == "Latin1.md" && p.kind == "encoding"));
    assert_eq!(v.index.stats().unwrap().index_problems, 2);
    // A non-UTF-8 file is never rewritten.
    let err = v.write_note(&NoteInput { status: Some("x".into()), ..note("Latin1") }).unwrap_err();
    assert!(err.to_string().contains("UTF-8"), "{err}");
    assert_eq!(std::fs::read(d.path().join("Latin1.md")).unwrap(), b"# Caf\xe9\n\ntext\n");
    // Fixing the file clears its problems.
    std::fs::write(d.path().join("Broken.md"), "---\ntitle: ok\n---\nbody\n").unwrap();
    v.index_file(&v.root().join("Broken.md")).unwrap();
    assert!(v.index.problems_for("Broken.md").unwrap().is_empty());
}

#[cfg(unix)]
#[test]
fn skipped_symlinks_are_reported() {
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("target.md"), "x").unwrap();
    let dir = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(outside.path().join("target.md"), dir.path().join("Linked.md")).unwrap();
    let v = Vault::open_ephemeral(dir.path()).unwrap();
    v.full_scan().unwrap();
    let p = v.index.problems().unwrap();
    assert_eq!(p.len(), 1, "{p:?}");
    assert_eq!((p[0].path.as_str(), p[0].kind.as_str()), ("Linked.md", "skipped"));
    // A second scan does not duplicate the report.
    v.full_scan().unwrap();
    assert_eq!(v.index.problems().unwrap().len(), 1);
}

#[test]
fn moved_notes_keep_their_id_across_restarts() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "Old/Plan.md", b"# Plan\n\nunique text\n");
    write(dir.path(), "Ref.md", b"[[Plan]]\n");
    let id = {
        let v = Vault::open(dir.path()).unwrap();
        v.full_scan().unwrap();
        let id = v.index.resolve("Plan").unwrap().unwrap().id;
        assert_eq!(id, markdown::path_id("Old/Plan.md"));
        // Watcher order 1: the removal arrives before the new file.
        std::fs::create_dir_all(dir.path().join("New")).unwrap();
        std::fs::rename(dir.path().join("Old/Plan.md"), dir.path().join("New/Plan.md")).unwrap();
        v.index_file(&v.root().join("Old/Plan.md")).unwrap();
        v.index_file(&v.root().join("New/Plan.md")).unwrap();
        assert_eq!(v.index.resolve("Plan").unwrap().unwrap().id, id);
        // Watcher order 2 (or a scan after an offline rename): the new file first.
        std::fs::rename(dir.path().join("New/Plan.md"), dir.path().join("New/Plan2.md")).unwrap();
        v.index_file(&v.root().join("New/Plan2.md")).unwrap();
        v.index_file(&v.root().join("New/Plan.md")).unwrap();
        let s = v.index.resolve("Plan2").unwrap().unwrap();
        assert_eq!((s.id.as_str(), s.path.as_str()), (id.as_str(), "New/Plan2.md"));
        // Same content under another name in another folder is a new note, not a move.
        write(dir.path(), "Gone/Draft.md", b"empty\n");
        v.index_file(&v.root().join("Gone/Draft.md")).unwrap();
        let draft = v.index.resolve("Draft").unwrap().unwrap().id;
        std::fs::remove_file(dir.path().join("Gone/Draft.md")).unwrap();
        v.index_file(&v.root().join("Gone/Draft.md")).unwrap();
        write(dir.path(), "Elsewhere/Unrelated.md", b"empty\n");
        v.index_file(&v.root().join("Elsewhere/Unrelated.md")).unwrap();
        assert_ne!(v.index.resolve("Unrelated").unwrap().unwrap().id, draft);
        id
    };
    let v = Vault::open(dir.path()).unwrap();
    v.full_scan().unwrap();
    assert_eq!(v.index.resolve("Plan2").unwrap().unwrap().id, id, "same id after a restart");
    // Byte-identical copies never take over each other's id.
    write(dir.path(), "Copy A.md", b"same\n");
    write(dir.path(), "Copy B.md", b"same\n");
    v.full_scan().unwrap();
    let a = v.index.resolve("Copy A").unwrap().unwrap().id;
    let b = v.index.resolve("Copy B").unwrap().unwrap().id;
    assert_ne!(a, b);
}

#[test]
fn explicit_duplicate_ids_are_never_written_back() {
    let (d, v) = vault(&[("One.md", b"---\nid: same\n---\n"), ("Two.md", b"---\nid: same\n---\n")]);
    let two = v.index.resolve("Two").unwrap().unwrap();
    assert!(two.id.starts_with("same~"), "{}", two.id);
    v.write_note(&NoteInput { status: Some("x".into()), ..note("Two") }).unwrap();
    assert_eq!(std::fs::read_to_string(d.path().join("Two.md")).unwrap(), "---\nid: same\nstatus: x\n---\n");
}

// ---------------------------------------------------------------------------
// Acceptance on a copy of a real vault (ignored; writes to the copy).

#[test]
#[ignore]
fn acceptance_on_vault_copy() {
    use unicode_normalization::UnicodeNormalization;
    let root = std::path::PathBuf::from(std::env::var("FIDELITY_VAULT").expect("FIDELITY_VAULT"));
    let out_path = std::env::var("FIDELITY_OUT").expect("FIDELITY_OUT");
    let v = Vault::open_ephemeral(&root).unwrap();
    let scan = v.full_scan().unwrap();

    // Every regular Markdown file outside hidden folders.
    let mut files: Vec<String> = Vec::new();
    for e in walkdir::WalkDir::new(&root).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !v.is_ignored(e.path())).flatten() {
        if e.file_type().is_file() && crate::core::vault::classify(e.path()) == crate::core::vault::FileKind::Markdown {
            files.push(v.rel_path(e.path()).unwrap());
        }
    }
    files.sort();
    let nodes = v.index.list(&NodeFilter { kind: Some("markdown".into()), limit: Some(10_000), ..Default::default() }).unwrap();
    let indexed: HashSet<String> = nodes.iter().map(|n| n.path.clone()).collect();
    let missing: Vec<&String> = files.iter().filter(|f| !indexed.contains(*f)).collect();
    let problems = v.index.problems().unwrap();

    let snapshot: HashMap<String, Vec<u8>> = files.iter().map(|f| (f.clone(), std::fs::read(root.join(f)).unwrap())).collect();
    let restore = |f: &str| {
        std::fs::write(root.join(f), &snapshot[f]).unwrap();
        v.index_file(&root.join(f)).unwrap();
    };
    // 1. No-op writes.
    let (mut noop_changed, mut noop_refused, mut noop_errors) = (Vec::new(), Vec::new(), Vec::new());
    for f in &files {
        match v.write_note(&note(f)) {
            Ok(_) => {}
            Err(e) if e.to_string().contains("UTF-8") => noop_refused.push(f.clone()),
            Err(e) => noop_errors.push(format!("{f}: {e}")),
        }
        if std::fs::read(root.join(f)).unwrap() != snapshot[f] {
            noop_changed.push(f.clone());
            restore(f);
        }
    }
    // 2. One-field writes.
    let (mut one_ok, mut one_bad, mut one_refused, mut one_errors, mut reserialised) = (0, Vec::new(), 0, Vec::new(), 0);
    let mut one_new_block = 0;
    for f in &files {
        match v.write_note(&NoteInput { status: Some("fidelity-check".into()), ..note(f) }) {
            Ok((r, _)) => {
                if !r.notes.is_empty() {
                    reserialised += 1;
                }
                let after = std::fs::read_to_string(root.join(f)).unwrap();
                let before = std::str::from_utf8(&snapshot[f]).unwrap();
                let n = changed_lines(before, &after);
                if n == 1 {
                    one_ok += 1;
                } else if n == 3 && markdown::spans(before).yaml.is_none() {
                    one_new_block += 1;
                } else {
                    one_bad.push(format!("{f}: {n} lines"));
                }
            }
            Err(e) if e.to_string().contains("UTF-8") => one_refused += 1,
            Err(e) => one_errors.push(format!("{f}: {e}")),
        }
        if std::fs::read(root.join(f)).unwrap() != snapshot[f] {
            restore(f);
        }
    }
    let untouched = files.iter().all(|f| std::fs::read(root.join(f)).unwrap() == snapshot[f]);

    // 3. Links that stay unresolved (body links and embeds).
    let mut unresolved = Vec::new();
    let mut link_count = 0;
    for n in &nodes {
        for l in v.index.outgoing(&n.id).unwrap() {
            if l.kind == "link" || l.kind == "embed" {
                link_count += 1;
                if l.target_id.is_none() {
                    unresolved.push(serde_json::json!({ "source": n.path, "line": l.line, "target": l.target }));
                }
            }
        }
    }
    // 4. Ambiguity: a name shared by several notes must never resolve silently.
    let key = |s: &str| -> String { s.nfc().collect::<String>().to_lowercase() };
    let mut by_stem: HashMap<String, usize> = HashMap::new();
    let mut by_title: HashMap<String, usize> = HashMap::new();
    for n in &nodes {
        *by_stem.entry(key(&markdown::note_stem(&n.path))).or_default() += 1;
        *by_title.entry(key(&n.title)).or_default() += 1;
    }
    let (mut silent, mut ambiguous_errors, mut checked) = (Vec::new(), 0, 0);
    for n in &nodes {
        for r in [markdown::note_stem(&n.path), n.title.clone()] {
            checked += 1;
            match v.index.resolve(&r) {
                Ok(Some(hit)) => {
                    let k = key(&r);
                    // A reference that is the note's full vault path is not ambiguous.
                    if markdown::link_key(&hit.path) == markdown::link_key(&r) {
                        continue;
                    }
                    let by_name = key(&markdown::note_stem(&hit.path)) == k;
                    let shared = if by_name { by_stem.get(&k).copied().unwrap_or(0) } else { by_title.get(&k).copied().unwrap_or(0) };
                    if shared > 1 {
                        silent.push(format!("{r} -> {}", hit.path));
                    }
                }
                Ok(None) => {}
                Err(CoreError::Ambiguous { .. }) => ambiguous_errors += 1,
                Err(e) => panic!("{r}: {e}"),
            }
        }
    }
    let ids: Vec<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
    let report = serde_json::json!({
        "md_files": files.len(),
        "indexed": files.len() - missing.len(),
        "missing": missing,
        "scan_errors": scan.errors,
        "problem_files": problems.iter().map(|p| p.path.clone()).collect::<HashSet<_>>().len(),
        "problems": problems,
        "noop": { "changed": noop_changed, "refused_non_utf8": noop_refused, "errors": noop_errors },
        "one_field": { "exactly_one_line": one_ok, "new_frontmatter_block_3_lines": one_new_block, "other": one_bad, "refused_non_utf8": one_refused, "errors": one_errors, "nested_reserialised": reserialised },
        "vault_restored_byte_identical": untouched,
        "links": link_count,
        "unresolved": unresolved.len(),
        "unresolved_links": unresolved,
        "names_checked": checked,
        "ambiguous_errors": ambiguous_errors,
        "silent_ambiguous_picks": silent,
        "alt_ids": ids.iter().filter(|i| i.contains('~')).count(),
        "labels_with_folder_hint": nodes.iter().filter(|n| n.label != n.display_title).count(),
    });
    std::fs::write(&out_path, serde_json::to_string_pretty(&report).unwrap()).unwrap();
}

#[test]
fn nested_property_links_reach_backlinks_without_touching_yaml() {
    let dir = tempfile::tempdir().unwrap();
    let src = "---\r\nup: ['[[Brief#Scope|parent]]']\r\nmetadata:\r\n  ref: '[[Brief^unused]]' # retained\r\n---\r\nBody\r\n";
    std::fs::write(dir.path().join("Source.md"), src).unwrap();
    std::fs::write(dir.path().join("Brief.md"), "# Brief\n## Scope\n").unwrap();
    let v = super::Vault::open_ephemeral(dir.path()).unwrap();
    v.full_scan().unwrap();
    let target = v.index.resolve("Brief").unwrap().unwrap();
    let back = v.index.backlinks(&target.id).unwrap();
    assert!(back.iter().any(|link| link.heading.as_deref() == Some("Scope")));
    assert_eq!(std::fs::read_to_string(dir.path().join("Source.md")).unwrap(), src);
}

#[test]
fn utf16_notes_preserve_bytes_across_edit_history_and_conflict() {
    use crate::core::history::Author;
    use crate::core::note_encoding::Encoding;
    for encoding in [Encoding::LittleEndian, Encoding::BigEndian] {
        let base = "# Workshop\r\n\r\nCafé 🗒\r\n- [ ] Review\r\n";
        let bytes = encoding.encode(base);
        let (dir, v) = vault(&[("Workshop.md", &bytes)]);
        let path = dir.path().join("Workshop.md");
        let ctx = v.node_context("Workshop").unwrap();
        assert!(ctx.body.contains("Café 🗒"));
        assert!(v.index.problems().unwrap().is_empty());
        assert_eq!(v.editor_text("Workshop.md").unwrap().0.as_deref(), Some(base));
        let stamp = path.metadata().unwrap().modified().unwrap();
        v.save_note_text("Workshop.md", base, Some(base)).unwrap();
        assert_eq!(path.metadata().unwrap().modified().unwrap(), stamp);
        let edited = base.replace("Review", "Discuss");
        v.save_note_text("Workshop.md", &edited, Some(base)).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), encoding.encode(&edited).as_ref());
        v.history_close("Workshop.md").unwrap();
        let versions = v.list_versions("Workshop.md", 20).unwrap();
        assert!(versions.iter().any(|v| v.current));
        let first = &versions.last().unwrap().id;
        assert_eq!(v.get_version("Workshop.md", first).unwrap(), bytes.as_ref());
        v.restore_version("Workshop.md", first, Some(&Author::you())).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes.as_ref());
        let remote = base.replace("Review", "Publish");
        std::fs::write(&path, encoding.encode(&remote)).unwrap();
        let outcome = v.save_note_text("Workshop.md", &edited, Some(base)).unwrap();
        assert_eq!(std::fs::read(dir.path().join(outcome.conflict_copy.unwrap())).unwrap(), encoding.encode(&edited).as_ref());
        assert!(v.write_note(&NoteInput { append: Some("new".into()), ..note("Workshop") }).is_err());
        assert!(v.write_file("Workshop.md", "plain").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), encoding.encode(&remote).as_ref());
    }
}

#[test]
fn malformed_utf16_stays_read_only_and_bom_only_notes_can_be_edited() {
    let (dir, v) = vault(&[("Odd.md", &[0xff, 0xfe, 0x41]), ("Surrogate.md", &[0xfe, 0xff, 0xd8, 0]), ("Empty.md", &[0xfe, 0xff])]);
    for name in ["Odd.md", "Surrogate.md"] {
        let bytes = std::fs::read(dir.path().join(name)).unwrap();
        assert!(v.save_note_text(name, "# Repair", None).is_err());
        assert!(v.index.problems().unwrap().iter().any(|p| p.path == name && p.kind == "encoding"));
        assert_eq!(std::fs::read(dir.path().join(name)).unwrap(), bytes);
    }
    v.save_note_text("Empty.md", "A", Some("")).unwrap();
    assert_eq!(std::fs::read(dir.path().join("Empty.md")).unwrap(), [0xfe, 0xff, 0, 0x41]);
}

#[test]
fn ordinary_attachments_are_link_targets_without_indexing_their_contents() {
    let (d, v) = vault(&[
        ("Notes/Plan.md", b"[[../Files/run.py]] [Data](../Files/Data%20set.csv) [[Workbook.xlsx]] [[LICENSE]]"),
        ("Files/run.py", b"# synthetic script\n"),
        ("Files/Data set.csv", b"key,value\r\nA,7\r\n"),
        ("Files/Workbook.xlsx", b"PK\x03\x04"),
        ("Files/LICENSE", b"Example only"),
    ]);
    let links = v.node_context("Notes/Plan.md").unwrap().outgoing;
    assert_eq!(links.len(), 4);
    for link in links {
        let doc = v.node_context(&link.target_id.unwrap()).unwrap();
        assert_eq!(doc.node.node_type, "file");
        assert!(doc.body.is_empty());
    }
    assert_eq!(super::assets::text_preview(&d.path().join("Files/Data set.csv")).as_deref(), Some("key,value\r\nA,7\r\n"));
    assert!(super::assets::text_preview(&d.path().join("Files/Workbook.xlsx")).is_none());
    std::fs::write(d.path().join("Files/Binary.txt"), [0, 1, 2]).unwrap();
    assert!(super::assets::text_preview(&d.path().join("Files/Binary.txt")).is_none());
    let r = super::compatibility::inspect(d.path()).unwrap();
    assert_eq!((r.matched_links, r.file_links), (4, 4));
}
