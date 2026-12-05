//! --- data safety ---
//! Saves from the app's editors (note editor, Markdown source, board,
//! PDF annotations) that never overwrite a change made on disk meanwhile.
//!
//! Every save carries the version the editor started from (`base`). Under
//! the vault write lock the file on disk is compared with it:
//!
//! - unchanged: the editor's text is written;
//! - changed (an agent, the sync engine, Obsidian): a three-way merge of
//!   base, the editor's text and the disk version (the sync engine's merge:
//!   lines for Markdown, ids and fields for boards and annotation layers).
//!   A clean merge is written and returned, so the editor can show it;
//! - the same place changed on both sides: the disk version stays in place
//!   and the editor's version is written next to it as
//!   `<name> (conflict editor <date>).md`, so nothing is lost and nothing is
//!   overwritten. Boards and layers keep the editor's value for a
//!   conflicting field and store the disk version as the conflict copy.
//! - the file is gone (moved or deleted meanwhile): the editor's text is
//!   written as a conflict copy instead of silently recreating the old path.

use serde::Serialize;

use super::annotations::{self, AnnotationLayer};
use super::board::BoardDoc;
use super::canvas::{self, Canvas};
use super::error::{CoreError, CoreResult};
use super::knowledge::SavedAnnotations;
use super::markdown;
use super::sync::merge;
use super::vault::Vault;

/// What a save did.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SaveOutcome {
    /// The indexed id of the note (empty when nothing was indexed).
    pub id: String,
    /// The note as it is on disk now (load this into the editor when it
    /// differs from what was sent).
    pub raw: String,
    /// Changes made on disk meanwhile were merged into the saved text.
    pub merged: bool,
    /// The editor's version, kept as a separate file because it overlapped
    /// a change on disk. The note itself was not written.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict_copy: Option<String>,
}

fn now_label() -> String {
    chrono::Local::now().format("%Y-%m-%d %H%M%S").to_string()
}

impl Vault {
    /// A free path for the editor's conflicting version of `path`.
    fn editor_conflict_path(&self, path: &str) -> CoreResult<String> {
        let at = now_label();
        let mut name = super::sync::conflict_copy_name(path, "editor", &at);
        let mut n = 2;
        while self.abs_path(&name)?.exists() {
            name = super::sync::conflict_copy_name(path, &format!("editor {n}"), &at);
            n += 1;
        }
        Ok(name)
    }

    /// Save raw Markdown from the editor. `base` is the text the editor
    /// loaded or last saved; None writes unconditionally (explicit undo).
    pub fn save_note_text(&self, path: &str, raw: &str, base: Option<&str>) -> CoreResult<SaveOutcome> {
        let stem = path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_string();
        markdown::parse_node(raw, &stem)?;
        let _guard = self.write_lock()?;
        let (disk, encoding) = self.editor_text(path)?;
        if disk.as_deref() == Some(raw) {
            let id = self.index.get_summary_by_path(path)?.map(|s| s.id).unwrap_or_default();
            return Ok(SaveOutcome { id, raw: raw.into(), merged: false, conflict_copy: None });
        }
        // --- history --- the replaced content and the saved one go into the local history
        let replaced = disk.clone();
        let write = |text: &str| -> CoreResult<String> {
            let previous = replaced.as_deref().map(|s| encoding.encode(s));
            self.history_before_bytes(path, previous.as_deref());
            let abs = self.write_encoded(path, text, encoding)?;
            let id = self.index_file(&abs)?.unwrap_or_default();
            self.history_after_bytes(path, &encoding.encode(text), &super::history::Author::you(), super::history::Reason::Save);
            self.comments_after_save(path, text); // --- history --- re-anchor inline comments
            Ok(id)
        };
        let Some(base) = base else {
            let id = write(raw)?;
            return Ok(SaveOutcome { id, raw: raw.to_string(), merged: false, conflict_copy: None });
        };
        match disk {
            Some(d) if d == base => {
                let id = write(raw)?;
                Ok(SaveOutcome { id, raw: raw.to_string(), merged: false, conflict_copy: None })
            }
            None => {
                // Moved or deleted while open: do not bring the old path back.
                let copy = self.editor_conflict_path(path)?;
                write_copy(self, &copy, raw, encoding)?;
                Err(CoreError::Conflict(format!("{path} was moved or deleted while you were editing it; your text was saved as {copy}")))
            }
            Some(d) => {
                let m = merge::merge_file(path, Some(base.as_bytes()), raw.as_bytes(), d.as_bytes());
                let merged = m.filter(|m| m.conflicts == 0).and_then(|m| String::from_utf8(m.mine).ok()).filter(|t| markdown::parse_node(t, &stem).is_ok());
                match merged {
                    Some(text) => {
                        let id = write(&text)?;
                        Ok(SaveOutcome { id, raw: text, merged: true, conflict_copy: None })
                    }
                    None => {
                        let copy = self.editor_conflict_path(path)?;
                        write_copy(self, &copy, raw, encoding)?;
                        let id = self.index.resolve(path)?.map(|n| n.id).unwrap_or_default();
                        Ok(SaveOutcome { id, raw: d, merged: false, conflict_copy: Some(copy) })
                    }
                }
            }
        }
    }

    /// Save a board from the canvas editor; `base` is the board as the
    /// editor loaded or last saved it (None: unconditional).
    pub fn save_board_checked(&self, path: &str, canvas: &Canvas, base: Option<&Canvas>) -> CoreResult<BoardDoc> {
        let _guard = self.write_lock()?;
        // --- history --- snapshot the board before and after the save
        let replaced = std::fs::read_to_string(self.abs_path(path)?).ok();
        self.history_before_write(path, replaced.as_deref());
        let doc = self.save_board_checked_inner(path, canvas, base)?;
        if let Ok(text) = std::fs::read_to_string(self.abs_path(path)?) {
            self.history_after_write(path, &text, &super::history::Author::you(), super::history::Reason::Save);
        }
        Ok(doc)
    }

    // --- history --- the save itself (was the body of save_board_checked)
    fn save_board_checked_inner(&self, path: &str, canvas: &Canvas, base: Option<&Canvas>) -> CoreResult<BoardDoc> {
        let Some(base) = base else { return self.save_board(path, canvas) };
        let disk_text = std::fs::read_to_string(self.abs_path(path)?).ok();
        let Some(disk) = disk_text.as_deref().and_then(|t| canvas::parse_canvas(t).ok()) else {
            return self.save_board(path, canvas);
        };
        let (b, mine, theirs) = (canvas::serialize_canvas(base)?, canvas::serialize_canvas(canvas)?, canvas::serialize_canvas(&disk)?);
        if theirs == b || theirs == mine {
            return self.save_board(path, canvas);
        }
        let m = merge::merge_file(path, Some(b.as_bytes()), mine.as_bytes(), theirs.as_bytes()).ok_or_else(|| CoreError::Invalid(format!("`{path}` cannot be merged")))?;
        let merged = std::str::from_utf8(&m.mine).ok().and_then(|t| canvas::parse_canvas(t).ok()).unwrap_or_else(|| canvas.clone());
        let mut copy = None;
        if m.conflicts > 0 {
            let name = self.editor_conflict_path(path)?;
            let mut other = disk.clone();
            other.title = Some(format!("{} (conflict)", other.title.clone().unwrap_or_else(|| path.to_string())));
            other.id = None;
            self.save_board(&name, &other)?;
            copy = Some(name);
        }
        let mut doc = self.save_board(path, &merged)?;
        doc.conflict_copy = copy;
        Ok(doc)
    }

    /// Save an annotation layer from the viewer; `base` is the layer as the
    /// viewer loaded or last saved it (None: unconditional).
    pub fn save_annotations_checked(&self, layer: AnnotationLayer, base: Option<&AnnotationLayer>) -> CoreResult<SavedAnnotations> {
        let _guard = self.write_lock()?;
        let Some(base) = base else { return self.save_annotations(layer) };
        let current = self.annotation_layer(&layer.asset)?;
        let (b, mine, theirs) = (annotations::serialize_layer(base)?, annotations::serialize_layer(&layer)?, annotations::serialize_layer(&current)?);
        if theirs == b || theirs == mine {
            return self.save_annotations(layer);
        }
        let sidecar = format!("{}{}", layer.asset, annotations::SIDECAR_SUFFIX);
        let merged = merge::merge_file(&sidecar, Some(b.as_bytes()), mine.as_bytes(), theirs.as_bytes())
            .and_then(|m| std::str::from_utf8(&m.mine).ok().and_then(|t| annotations::parse_layer(t).ok()))
            .map(|mut l| {
                l.asset = layer.asset.clone();
                l
            })
            .unwrap_or(layer);
        self.save_annotations(merged)
    }
}

fn write_copy(vault: &Vault, copy: &str, raw: &str, encoding: super::note_encoding::Encoding) -> CoreResult<String> {
    vault.note_absent(copy);
    let abs = vault.write_encoded(copy, raw, encoding)?;
    Ok(vault.index_file(&abs).ok().flatten().unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        (dir, v)
    }

    const BASE: &str = "---\ntitle: Plan\n---\n# Plan\n\nOne\nTwo\nThree\n";

    #[test]
    fn unchanged_disk_is_written_as_is() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("plan.md"), BASE).unwrap();
        v.full_scan().unwrap();
        let mine = BASE.replace("One", "One (mine)");
        let r = v.save_note_text("plan.md", &mine, Some(BASE)).unwrap();
        assert!(!r.merged && r.conflict_copy.is_none());
        assert_eq!(std::fs::read_to_string(dir.path().join("plan.md")).unwrap(), mine);
    }

    #[test]
    fn external_change_is_merged_not_overwritten() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("plan.md"), BASE).unwrap();
        v.full_scan().unwrap();
        // An agent appends while the editor changes another line.
        let agent = format!("{BASE}- appended by an agent\n");
        std::fs::write(dir.path().join("plan.md"), &agent).unwrap();
        let mine = BASE.replace("One", "One (mine)");
        let r = v.save_note_text("plan.md", &mine, Some(BASE)).unwrap();
        assert!(r.merged);
        let disk = std::fs::read_to_string(dir.path().join("plan.md")).unwrap();
        assert_eq!(disk, r.raw);
        assert!(disk.contains("One (mine)") && disk.contains("- appended by an agent"), "{disk}");
    }

    #[test]
    fn overlapping_change_keeps_disk_and_writes_a_conflict_copy() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("plan.md"), BASE).unwrap();
        v.full_scan().unwrap();
        let theirs = BASE.replace("Two", "Two (Obsidian)");
        std::fs::write(dir.path().join("plan.md"), &theirs).unwrap();
        let mine = BASE.replace("Two", "Two (editor)");
        let r = v.save_note_text("plan.md", &mine, Some(BASE)).unwrap();
        let copy = r.conflict_copy.clone().expect("conflict copy");
        assert_eq!(std::fs::read_to_string(dir.path().join("plan.md")).unwrap(), theirs, "disk untouched");
        assert_eq!(r.raw, theirs);
        assert_eq!(std::fs::read_to_string(dir.path().join(&copy)).unwrap(), mine, "nothing lost");
        assert!(copy.contains("(conflict editor"), "{copy}");
    }

    #[test]
    fn frontmatter_change_on_disk_and_body_edit_in_the_editor_both_survive() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("plan.md"), BASE).unwrap();
        v.full_scan().unwrap();
        // Obsidian adds a key; the editor appends to the body.
        let theirs = BASE.replacen("---\n", "---\nstatus: review\n", 1);
        std::fs::write(dir.path().join("plan.md"), &theirs).unwrap();
        let mine = format!("{BASE}Four\n");
        let r = v.save_note_text("plan.md", &mine, Some(BASE)).unwrap();
        let disk = std::fs::read_to_string(dir.path().join("plan.md")).unwrap();
        assert!(r.merged && disk.contains("status: review") && disk.contains("Four\n"), "{disk}");
        // A change that makes the merge invalid YAML is never written merged.
        std::fs::write(dir.path().join("plan.md"), BASE).unwrap();
        let broken = BASE.replacen("---\n", "---\nnot: [valid\n", 1);
        std::fs::write(dir.path().join("plan.md"), &broken).unwrap();
        let r = v.save_note_text("plan.md", &mine, Some(BASE));
        let disk = std::fs::read_to_string(dir.path().join("plan.md")).unwrap();
        assert!(disk.contains("not: [valid"), "the other program's text survives: {r:?}");
    }

    #[test]
    fn moved_note_is_not_recreated() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("plan.md"), BASE).unwrap();
        v.full_scan().unwrap();
        std::fs::rename(dir.path().join("plan.md"), dir.path().join("renamed.md")).unwrap();
        let err = v.save_note_text("plan.md", &BASE.replace("One", "1"), Some(BASE)).unwrap_err();
        assert!(matches!(err, CoreError::Conflict(_)), "{err}");
        assert!(!dir.path().join("plan.md").exists());
    }

    #[test]
    fn boards_merge_per_node() {
        let (dir, v) = vault();
        let b = v.create_board("Plan", "boards", None).unwrap();
        let mut base = b.canvas.clone();
        base.nodes.push(serde_json::from_value(serde_json::json!({"id": "n1", "type": "text", "x": 0, "y": 0, "width": 100, "height": 50, "text": "A"})).unwrap());
        let base = v.save_board(&b.path, &base).unwrap().canvas;
        // An agent adds a node on disk.
        let mut agent = base.clone();
        let mut extra = agent.nodes[0].clone();
        extra.id = "agent".into();
        extra.text = Some("from agent".into());
        agent.nodes.push(extra);
        std::fs::write(dir.path().join(&b.path), canvas::serialize_canvas(&agent).unwrap()).unwrap();
        // The editor moves n1, starting from base.
        let mut mine = base.clone();
        mine.nodes[0].x = 300.0;
        let saved = v.save_board_checked(&b.path, &mine, Some(&base)).unwrap();
        assert!(saved.conflict_copy.is_none());
        let ids: Vec<&str> = saved.canvas.nodes.iter().map(|n| n.id.as_str()).collect();
        assert!(ids.contains(&"agent"), "the agent's node survives: {ids:?}");
        assert_eq!(saved.canvas.nodes.iter().find(|n| n.id == "n1").unwrap().x, 300.0);
    }
}
