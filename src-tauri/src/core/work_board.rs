//! Board v4 settings that belong to the vault, not to one machine (Work →
//! Board): density, collapsed columns, column colours, WIP limits and the
//! capture target live in `.unboundslate/work-board.json`; saved views are
//! one JSON file each in `.unboundslate/views/`. Both are view settings:
//! no note changes when they do, and they are kept out of the derived-data
//! `.gitignore` so they travel with the vault.
//!
//! Card order on the board is a `rank:` string in each task's frontmatter
//! (a fractional index, see `src/work/rank.ts`). A drop writes only that one
//! key, through the same format-preserving frontmatter writer as every other
//! field edit; the tests below hold that to exactly one changed line.

use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::vault::{slugify, Vault, META_DIR};

pub const PREFS_FILE: &str = "work-board.json";
pub const VIEWS_DIR: &str = "views";

/// A saved board view (filter, grouping, lanes) under a name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SavedView {
    pub name: String,
    /// File stem in `.unboundslate/views/`.
    pub slug: String,
    /// The view itself; its shape belongs to the UI (`src/work/boardModel.ts`).
    pub view: serde_json::Value,
}

fn atomic_json(path: &std::path::Path, value: &serde_json::Value) -> CoreResult<()> {
    let dir = path.parent().ok_or_else(|| CoreError::Invalid("no folder".into()))?;
    std::fs::create_dir_all(dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{name}.tmp-{}", std::process::id()));
    std::fs::write(&tmp, serde_json::to_string_pretty(value)? + "\n")?;
    super::platform::replace_file(&tmp, path)?; // --- windows ---
    Ok(())
}

impl Vault {
    fn meta(&self) -> std::path::PathBuf {
        self.root().join(META_DIR)
    }

    /// `.unboundslate/.gitignore` ignores derived data; keep the board settings and views.
    fn keep_in_git(&self) {
        let gi = self.meta().join(".gitignore");
        if let Ok(text) = std::fs::read_to_string(&gi) {
            let mut next = text.trim_end().to_string();
            for keep in [format!("!{PREFS_FILE}"), format!("!{VIEWS_DIR}/")] {
                if !text.lines().any(|l| l.trim() == keep) {
                    next.push('\n');
                    next.push_str(&keep);
                }
            }
            if next.trim_end() != text.trim_end() {
                let _ = std::fs::write(&gi, next + "\n");
            }
        }
    }

    /// The board settings of this vault (`{}` when none were saved).
    pub fn work_board_prefs(&self) -> CoreResult<serde_json::Value> {
        let path = self.meta().join(PREFS_FILE);
        match std::fs::read_to_string(&path) {
            Ok(text) => Ok(serde_json::from_str(&text).unwrap_or_else(|_| serde_json::json!({}))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::json!({})),
            Err(e) => Err(e.into()),
        }
    }

    pub fn save_work_board_prefs(&self, prefs: &serde_json::Value) -> CoreResult<serde_json::Value> {
        if !prefs.is_object() {
            return Err(CoreError::Invalid("board settings must be a JSON object".into()));
        }
        atomic_json(&self.meta().join(PREFS_FILE), prefs)?;
        self.keep_in_git();
        Ok(prefs.clone())
    }

    pub fn patch_work_board_prefs(&self, patch: &serde_json::Value) -> CoreResult<serde_json::Value> {
        let _guard = self.write_lock()?;
        let patch = patch.as_object().ok_or_else(|| CoreError::Invalid("expected a settings patch".into()))?;
        let path = self.meta().join(PREFS_FILE);
        let mut current: serde_json::Map<String, serde_json::Value> = match std::fs::read(&path) {
            Ok(raw) => serde_json::from_slice(&raw)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Default::default(),
            Err(e) => return Err(e.into()),
        };
        current.extend(patch.clone());
        self.save_work_board_prefs(&serde_json::Value::Object(current))
    }

    /// Saved views, by name.
    pub fn work_views(&self) -> CoreResult<Vec<SavedView>> {
        let dir = self.meta().join(VIEWS_DIR);
        let mut out = Vec::new();
        let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(out) };
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            let Some(slug) = p.file_stem().and_then(|s| s.to_str()).map(str::to_string) else { continue };
            let Ok(v) = std::fs::read_to_string(&p).map(|t| serde_json::from_str::<serde_json::Value>(&t)) else { continue };
            let Ok(v) = v else { continue };
            let name = v.get("name").and_then(|n| n.as_str()).unwrap_or(&slug).to_string();
            out.push(SavedView { name, slug, view: v.get("view").cloned().unwrap_or(serde_json::Value::Null) });
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        Ok(out)
    }

    /// Save (or replace) a view under `name`.
    pub fn save_work_view(&self, name: &str, view: &serde_json::Value) -> CoreResult<SavedView> {
        let name = name.trim();
        let slug = slugify(name);
        if name.is_empty() || slug.is_empty() {
            return Err(CoreError::Invalid("a saved view needs a name".into()));
        }
        let path = self.meta().join(VIEWS_DIR).join(format!("{slug}.json"));
        atomic_json(&path, &serde_json::json!({ "name": name, "view": view }))?;
        self.keep_in_git();
        Ok(SavedView { name: name.to_string(), slug, view: view.clone() })
    }

    pub fn delete_work_view(&self, slug: &str) -> CoreResult<()> {
        if slug.is_empty() || slug.contains(['/', '\\', '.']) {
            return Err(CoreError::Invalid(format!("`{slug}` is not a view name")));
        }
        let path = self.meta().join(VIEWS_DIR).join(format!("{slug}.json"));
        match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::agent::NoteInput;
    use crate::core::vault::TaskInput;

    fn vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        (dir, v)
    }

    fn changed_lines(a: &str, b: &str) -> Vec<(usize, String, String)> {
        let (la, lb): (Vec<&str>, Vec<&str>) = (a.lines().collect(), b.lines().collect());
        assert_eq!(la.len() + usize::from(lb.len() > la.len()), lb.len().max(la.len()), "at most one line is added");
        (0..la.len().max(lb.len()))
            .filter(|i| la.get(*i) != lb.get(*i))
            .map(|i| (i, la.get(i).unwrap_or(&"").to_string(), lb.get(i).unwrap_or(&"").to_string()))
            .collect()
    }

    fn set_rank(v: &Vault, id: &str, rank: &str) {
        let mut fields = serde_json::Map::new();
        fields.insert("rank".into(), serde_json::Value::String(rank.into()));
        v.write_note(&NoteInput { r#ref: Some(id.into()), fields: Some(fields), ..Default::default() }).unwrap();
    }

    #[test]
    fn a_drop_changes_exactly_one_frontmatter_line_in_one_file() {
        let (dir, v) = vault();
        let a = v.upsert_task(TaskInput { title: Some("Alpha".into()), client: Some("Acme".into()), status: Some("todo".into()), ..Default::default() }).unwrap();
        let b = v.upsert_task(TaskInput { title: Some("Beta".into()), client: Some("Acme".into()), status: Some("todo".into()), ..Default::default() }).unwrap();
        // A hand-written comment, quoting and key order must survive.
        let pa = dir.path().join(&a.path);
        let text = std::fs::read_to_string(&pa).unwrap().replacen("---\n", "---\n# my note\n", 1);
        std::fs::write(&pa, &text).unwrap();
        v.index_file(&pa).unwrap();
        let pb = dir.path().join(&b.path);
        let other_before = std::fs::read(&pb).unwrap();

        // First drop: the card has no rank yet, so one line is added.
        let before = std::fs::read_to_string(&pa).unwrap();
        set_rank(&v, &a.id, "Un");
        let after = std::fs::read_to_string(&pa).unwrap();
        let diff = changed_lines(&before, &after);
        assert_eq!(after.lines().count(), before.lines().count() + 1);
        assert!(after.contains("\nrank: Un\n"), "{after}");
        assert!(after.starts_with("---\n# my note\n"));
        assert!(diff.iter().all(|(_, _, now)| now.starts_with("rank:") || before.contains(now.as_str())), "{diff:?}");

        // Second drop (reorder): exactly one line differs, in place.
        let before = after;
        set_rank(&v, &a.id, "UV");
        let after = std::fs::read_to_string(&pa).unwrap();
        let diff = changed_lines(&before, &after);
        assert_eq!(diff.len(), 1, "{diff:?}");
        assert_eq!((diff[0].1.as_str(), diff[0].2.as_str()), ("rank: Un", "rank: UV"));
        assert_eq!(before.len(), after.len(), "same length key, same byte count");

        // No other file was touched, and the work model reads the rank.
        assert_eq!(std::fs::read(&pb).unwrap(), other_before);
        let items = v.work_items(None, None).unwrap();
        let wa = items.iter().find(|i| i.task.id == a.id).unwrap();
        assert_eq!(wa.card.fields.get("rank").and_then(|r| r.as_str()), Some("UV"));
    }

    #[test]
    fn moving_to_another_column_with_a_fitting_rank_changes_only_the_status_line() {
        let (dir, v) = vault();
        let a = v.upsert_task(TaskInput { title: Some("Gamma".into()), status: Some("todo".into()), ..Default::default() }).unwrap();
        set_rank(&v, &a.id, "Ua");
        let p = dir.path().join(&a.path);
        let before = std::fs::read_to_string(&p).unwrap();
        v.upsert_task(TaskInput { id: Some(a.id.clone()), status: Some("in_progress".into()), ..Default::default() }).unwrap();
        let after = std::fs::read_to_string(&p).unwrap();
        let diff = changed_lines(&before, &after);
        assert_eq!(diff.len(), 1, "{diff:?}");
        assert_eq!(diff[0].2, "status: in_progress");
    }

    #[test]
    fn prefs_and_saved_views_round_trip_as_vault_files() {
        let (dir, v) = vault();
        assert_eq!(v.work_board_prefs().unwrap(), serde_json::json!({}));
        std::fs::create_dir_all(dir.path().join(META_DIR)).unwrap();
        std::fs::write(dir.path().join(META_DIR).join(".gitignore"), "*\n").unwrap();
        let prefs = serde_json::json!({ "density": "compact", "wip": { "in_progress": 3 } });
        v.save_work_board_prefs(&prefs).unwrap();
        assert_eq!(v.work_board_prefs().unwrap(), prefs);
        assert!(v.save_work_board_prefs(&serde_json::json!([1])).is_err());
        let gi = std::fs::read_to_string(dir.path().join(META_DIR).join(".gitignore")).unwrap();
        assert!(gi.contains("!work-board.json") && gi.contains("!views/"), "{gi}");

        let s = v.save_work_view("Acme · overdue", &serde_json::json!({ "text": "acme", "due": "overdue" })).unwrap();
        assert_eq!(s.slug, slugify("Acme · overdue"));
        v.save_work_view("Mine", &serde_json::json!({ "mine": true })).unwrap();
        let views = v.work_views().unwrap();
        assert_eq!(views.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), vec!["Acme · overdue", "Mine"]);
        assert_eq!(views[0].view["due"], "overdue");
        assert!(dir.path().join(META_DIR).join(VIEWS_DIR).join(format!("{}.json", s.slug)).exists());
        v.delete_work_view(&s.slug).unwrap();
        assert_eq!(v.work_views().unwrap().len(), 1);
        assert!(v.delete_work_view("../x").is_err());
        assert!(v.save_work_view("  ", &serde_json::json!({})).is_err());
    }

    #[test]
    fn ticking_a_dataview_checkbox_changes_one_byte_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        let mut conv = (*v.conventions()).clone();
        conv.checkbox_tasks = true;
        v.set_conventions(conv);
        let note = "---\ntitle: Inbox\n---\n# Inbox\n\nSome text.\n\n- [ ] Call Globex [due:: 2026-12-01] #sales\n- [ ] Send deck 📅 2026-12-03\n";
        std::fs::write(dir.path().join("Inbox.md"), note).unwrap();
        let other = "---\ntitle: Other\n---\n- [ ] Elsewhere\n";
        std::fs::write(dir.path().join("Other.md"), other).unwrap();
        v.full_scan().unwrap();
        let boxes = v.checkbox_tasks(None).unwrap();
        let call = boxes.iter().find(|b| b.summary.title == "Call Globex").expect("dataview task");
        assert_eq!(call.summary.due_date.as_deref(), Some("2026-12-01"));
        assert_eq!(call.summary.tags, vec!["sales".to_string()]);
        let deck = boxes.iter().find(|b| b.summary.title == "Send deck").expect("emoji due is read");
        assert_eq!(deck.summary.due_date.as_deref(), Some("2026-12-03"));

        v.set_checkbox(&call.summary.id, true, Some(&call.reference.text)).unwrap();
        let after = std::fs::read_to_string(dir.path().join("Inbox.md")).unwrap();
        assert_eq!(after.len(), note.len());
        let diffs: Vec<usize> = note.bytes().zip(after.bytes()).enumerate().filter(|(_, (a, b))| a != b).map(|(i, _)| i).collect();
        assert_eq!(diffs.len(), 1, "exactly one byte");
        assert_eq!(after.lines().filter(|l| l.starts_with("- [x]")).count(), 1);
        assert_eq!(std::fs::read_to_string(dir.path().join("Other.md")).unwrap(), other, "0 bytes elsewhere");
    }
}
