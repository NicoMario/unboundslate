//! Pages like Notion and OneNote: moving a page into another notebook
//! section (folder) without breaking links, and the per-note view state of
//! foldable list items.
//!
//! Notebook navigation reads the folder tree: top-level folders are
//! notebooks, the folders below them are sections. Moving a page is a file
//! move. Wikilinks by title keep working by themselves; links by path
//! (`[[clients/acme/x]]`, `[text](../x.md)`) and canvas file cards are
//! rewritten.
//!
//! Folded list items are view state, like a scroll position, so they stay
//! out of the Markdown file: `.unboundslate/folds.json` maps a note id to
//! the fold keys of its collapsed items (the item's first line, plus `#n`
//! for the n-th repeat of the same line).

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;

use super::error::{CoreError, CoreResult};
use super::index::NodeSummary;
use super::vault::{Vault, META_DIR};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MoveResult {
    pub node: NodeSummary,
    /// The path before the move.
    pub from: String,
    /// Notes and canvases whose links were rewritten.
    pub updated: Vec<String>,
}

static WIKILINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(!?\[\[)([^\[\]\n|#]+)([^\[\]\n]*\]\])").unwrap());
static MD_LINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(!?\[[^\]\n]*\]\()([^)\s]+)((?:\s+[^)]*)?\))").unwrap());

fn dir_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(d, _)| d)
}

/// `a/b/../c` → `a/c` (vault-relative, `None` when it leaves the vault).
fn normalize(path: &Path) -> Option<String> {
    let mut out: Vec<String> = Vec::new();
    for c in path.components() {
        match c {
            Component::Normal(s) => out.push(s.to_string_lossy().to_string()),
            Component::ParentDir => {
                out.pop()?;
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out.join("/"))
}

/// Relative path from folder `from` to vault path `to`.
fn relative(from: &str, to: &str) -> String {
    let a: Vec<&str> = from.split('/').filter(|s| !s.is_empty()).collect();
    let b: Vec<&str> = to.split('/').filter(|s| !s.is_empty()).collect();
    let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut parts: Vec<&str> = vec![".."; a.len() - common];
    parts.extend(&b[common..]);
    parts.join("/")
}

fn decode(s: &str) -> String {
    s.replace("%20", " ")
}

fn encode(s: &str) -> String {
    s.replace(' ', "%20")
}

/// Rewrite lines outside fenced code with `f`; `None` when nothing changed.
fn map_lines(body: &str, mut f: impl FnMut(&str) -> String) -> Option<String> {
    let mut fence = false;
    let mut changed = false;
    let mut out = String::with_capacity(body.len());
    for line in body.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        }
        if fence {
            out.push_str(line);
            continue;
        }
        let next = f(line);
        changed |= next != line;
        out.push_str(&next);
    }
    changed.then_some(out)
}

/// Point path-style wikilinks at `old` (with or without `.md`) to `new`.
pub fn rewrite_wikilinks(body: &str, old: &str, new: &str) -> Option<String> {
    let old_stem = old.trim_end_matches(".md");
    let new_stem = new.trim_end_matches(".md");
    map_lines(body, |line| {
        WIKILINK
            .replace_all(line, |c: &regex::Captures| {
                let target = c[2].trim();
                let replaced = if target == old {
                    Some(new)
                } else if target == old_stem && old_stem.contains('/') {
                    Some(new_stem)
                } else {
                    None
                };
                match replaced {
                    Some(t) => format!("{}{}{}", &c[1], t, &c[3]),
                    None => c[0].to_string(),
                }
            })
            .into_owned()
    })
}

/// Rewrite relative Markdown links of a note: each target is resolved
/// against `from_dir`, mapped by `map` and written relative to `to_dir`.
pub fn rewrite_md_links(body: &str, from_dir: &str, to_dir: &str, map: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    map_lines(body, |line| {
        MD_LINK
            .replace_all(line, |c: &regex::Captures| {
                let href = &c[2];
                let external = href.contains("://") || href.starts_with('/') || href.starts_with('#') || href.starts_with("mailto:") || href.starts_with('<');
                if external {
                    return c[0].to_string();
                }
                let (path, anchor) = href.split_once('#').map_or((href, None), |(p, a)| (p, Some(a)));
                let Some(resolved) = normalize(&PathBuf::from(from_dir).join(decode(path))) else { return c[0].to_string() };
                let Some(target) = map(&resolved) else { return c[0].to_string() };
                let mut next = encode(&relative(to_dir, &target));
                if let Some(a) = anchor {
                    next.push('#');
                    next.push_str(a);
                }
                if next == href {
                    return c[0].to_string();
                }
                format!("{}{}{}", &c[1], next, &c[3])
            })
            .into_owned()
    })
}

impl Vault {
    /// Move a Markdown page into `folder` (a notebook section). The file
    /// keeps its name and id; path links to it are rewritten everywhere.
    /// The old file goes to the vault trash first, so nothing is lost.
    pub fn move_note(&self, reference: &str, folder: &str) -> CoreResult<MoveResult> {
        let _guard = self.write_lock()?; // --- data safety ---
        self.move_note_inner(reference, folder, false).map(|(r, _)| r)
    }

    // --- data safety ---
    /// Dry run of `move_note`: validated exactly like the move, returns the
    /// target and the files whose links would be rewritten, writes nothing.
    pub fn move_note_preview(&self, reference: &str, folder: &str) -> CoreResult<serde_json::Value> {
        let (r, diffs) = self.move_note_inner(reference, folder, true)?;
        Ok(serde_json::json!({ "dry_run": true, "from": r.from, "to": r.node.path, "updated": r.updated, "diffs": diffs }))
    }

    fn move_note_inner(&self, reference: &str, folder: &str, dry_run: bool) -> CoreResult<(MoveResult, Vec<serde_json::Value>)> {
        let s = self.index.resolve(reference)?.ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        if s.kind != "markdown" {
            return Err(CoreError::Invalid(format!("only pages can be moved, “{}” is a {}", s.title, s.kind)));
        }
        let folder = folder.trim().trim_matches('/');
        if folder.split('/').any(|p| p == ".." || p.starts_with('.')) {
            return Err(CoreError::Invalid(format!("`{folder}` is not a folder in the vault")));
        }
        let old = s.path.clone();
        if dir_of(&old) == folder {
            return Ok((MoveResult { node: s, from: old, updated: vec![] }, vec![]));
        }
        let file = old.rsplit('/').next().unwrap_or(&old);
        let stem = file.trim_end_matches(".md");
        let new = self.unique_path(folder, stem, ".md")?;
        // unique_path slugifies; keep the original file name when it is free.
        let wanted = if folder.is_empty() { file.to_string() } else { format!("{folder}/{file}") };
        let new = if self.abs_path(&wanted)?.exists() { new } else { wanted };
        // --- data safety --- the same checks for the dry run and the move
        self.writable_path(&new)?;
        self.writable_path(&old)?;

        let text = self.read_tracked(&old)?;
        let own = rewrite_md_links(&text, dir_of(&old), dir_of(&new), &|p| Some(if p == old { new.clone() } else { p.to_string() })).unwrap_or(text);
        if dry_run {
            let mut updated = Vec::new();
            let mut diffs = Vec::new();
            for (n, _) in self.index.markdown_with_frontmatter()? {
                if n.path == old {
                    continue;
                }
                let Ok(body) = std::fs::read_to_string(self.abs_path(&n.path)?) else { continue };
                let a = rewrite_wikilinks(&body, &old, &new);
                let b = rewrite_md_links(a.as_deref().unwrap_or(&body), dir_of(&n.path), dir_of(&n.path), &|p| (p == old).then(|| new.clone()));
                if let Some(next) = b.or(a) {
                    diffs.push(serde_json::json!({ "path": n.path, "diff": super::agent::line_diff(&body, &next) }));
                    updated.push(n.path.clone());
                }
            }
            for c in self.list_canvases()? {
                let Ok(raw) = std::fs::read_to_string(self.abs_path(&c.path)?) else { continue };
                if raw.contains(&format!("\"{old}\"")) {
                    updated.push(c.path.clone());
                }
            }
            let mut node = s.clone();
            node.path = new.clone();
            return Ok((MoveResult { node, from: old, updated }, diffs));
        }
        let trash = self.trash_file(&old)?;
        if let Err(e) = self.write_file(&new, &own).and_then(|abs| self.index_file(&abs)) {
            let _ = self.restore_file(&trash, &old);
            return Err(e);
        }

        let mut updated = Vec::new();
        for (n, _) in self.index.markdown_with_frontmatter()? {
            if n.path == new {
                continue;
            }
            let abs = self.abs_path(&n.path)?;
            let Ok(body) = std::fs::read_to_string(&abs) else { continue };
            let a = rewrite_wikilinks(&body, &old, &new);
            let b = rewrite_md_links(a.as_deref().unwrap_or(&body), dir_of(&n.path), dir_of(&n.path), &|p| (p == old).then(|| new.clone()));
            if let Some(next) = b.or(a) {
                let abs = self.write_file(&n.path, &next)?;
                self.index_file(&abs)?;
                updated.push(n.path.clone());
            }
        }
        for c in self.list_canvases()? {
            let abs = self.abs_path(&c.path)?;
            let Ok(raw) = std::fs::read_to_string(&abs) else { continue };
            let Ok(mut json) = serde_json::from_str::<Value>(&raw) else { continue };
            let mut hit = false;
            for node in json.get_mut("nodes").and_then(Value::as_array_mut).into_iter().flatten() {
                if node.get("file").and_then(Value::as_str) == Some(old.as_str()) {
                    node["file"] = Value::String(new.clone());
                    hit = true;
                }
            }
            if hit {
                let abs = self.write_file(&c.path, &(serde_json::to_string_pretty(&json)? + "\n"))?;
                self.index_file(&abs)?;
                updated.push(c.path.clone());
            }
        }
        let node = self.index.resolve(&new)?.ok_or_else(|| CoreError::NotFound(new.clone()))?;
        Ok((MoveResult { node, from: old, updated }, vec![]))
    }

    fn folds_path(&self) -> PathBuf {
        self.root().join(META_DIR).join("folds.json")
    }

    fn read_folds(&self) -> BTreeMap<String, Vec<String>> {
        std::fs::read_to_string(self.folds_path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    /// Fold keys of the collapsed list items of a note.
    pub fn folds(&self, note: &str) -> CoreResult<Vec<String>> {
        let s = self.index.resolve(note)?.ok_or_else(|| CoreError::NotFound(note.to_string()))?;
        Ok(self.read_folds().remove(&s.id).unwrap_or_default())
    }

    /// Store the collapsed list items of a note (an empty list clears it).
    pub fn set_folds(&self, note: &str, keys: &[String]) -> CoreResult<()> {
        let _guard = self.write_lock()?; // --- data safety --- read-modify-write of folds.json
        let s = self.index.resolve(note)?.ok_or_else(|| CoreError::NotFound(note.to_string()))?;
        let mut all = self.read_folds();
        let mut keys: Vec<String> = keys.iter().map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect();
        keys.dedup();
        if keys.is_empty() {
            all.remove(&s.id);
        } else {
            all.insert(s.id, keys);
        }
        let path = self.folds_path();
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = super::writelock::temp_path(&path); // --- data safety ---
        std::fs::write(&tmp, serde_json::to_string_pretty(&all)?)?;
        super::platform::replace_file(&tmp, &path)?; // --- windows ---
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::demo;

    #[test]
    fn link_rewriting() {
        assert_eq!(relative("a/b", "a/c/x.md"), "../c/x.md");
        assert_eq!(relative("", "a/x.md"), "a/x.md");
        assert_eq!(relative("a", "x.md"), "../x.md");
        let body = "See [[notes/plan]], ![[notes/plan.md#Goals]] and [[Plan]].\n```\n[[notes/plan]]\n```\n";
        let out = rewrite_wikilinks(body, "notes/plan.md", "work/plan.md").unwrap();
        assert_eq!(out, "See [[work/plan]], ![[work/plan.md#Goals]] and [[Plan]].\n```\n[[notes/plan]]\n```\n");
        assert!(rewrite_wikilinks("[[Plan]]", "notes/plan.md", "work/plan.md").is_none(), "title links need no change");

        let body = "A [plan](../notes/plan.md#goals \"Plan\") and [site](https://x.dev/a.md).\n";
        let out = rewrite_md_links(body, "clients", "clients", &|p| (p == "notes/plan.md").then(|| "work/q4/plan.md".to_string())).unwrap();
        assert_eq!(out, "A [plan](../work/q4/plan.md#goals \"Plan\") and [site](https://x.dev/a.md).\n");
        // The moved note's own relative links follow it.
        let own = rewrite_md_links("![img](../assets/a%20b.png)\n", "notes", "work/q4", &|p| Some(p.to_string())).unwrap();
        assert_eq!(own, "![img](../../assets/a%20b.png)\n");
    }

    #[test]
    fn move_into_another_section_keeps_links() {
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        std::fs::write(dir.path().join("knowledge/by-path.md"), "---\nid: by-path\ntitle: By path\n---\n# By path\n\n[[clients/acme-corp/rfp-review]] and [review](../clients/acme-corp/rfp-review.md).\n").unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let before = v.index.resolve("clients/acme-corp/rfp-review.md").unwrap().unwrap();
        let r = v.move_note(&before.id, "knowledge/reviews").unwrap();
        assert_eq!(r.from, "clients/acme-corp/rfp-review.md");
        assert_eq!(r.node.path, "knowledge/reviews/rfp-review.md");
        assert_eq!(r.node.id, before.id, "the id stays");
        assert!(!dir.path().join(&r.from).exists());
        assert!(r.updated.contains(&"knowledge/by-path.md".to_string()), "{:?}", r.updated);
        let text = std::fs::read_to_string(dir.path().join("knowledge/by-path.md")).unwrap();
        assert!(text.contains("[[knowledge/reviews/rfp-review]] and [review](reviews/rfp-review.md)"), "{text}");
        // Title links resolve to the moved file without any change.
        let ctx = v.node_context("By path").unwrap();
        assert!(ctx.outgoing.iter().all(|l| l.target_id.as_deref() == Some(before.id.as_str())), "{:?}", ctx.outgoing);
        // The trash keeps the old file.
        assert!(std::fs::read_dir(dir.path().join(".unboundslate/trash")).unwrap().next().is_some());
        assert!(v.move_note("Welcome", "../outside").is_err());
    }

    #[test]
    fn agents_read_page_state_and_move_pages() {
        use crate::mcp::tools::call;
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let s = call(&v, "get_page_state", &json!({ "ref": "SSO roll-out" }), false, None).unwrap();
        assert_eq!(s["database_row"]["database"]["title"], json!("Deals"));
        assert_eq!(s["database_row"]["row"]["values"]["weighted"], json!(12000.0));
        let dry = call(&v, "move_note", &json!({ "ref": "Welcome", "folder": "knowledge", "dry_run": true }), false, None).unwrap();
        assert_eq!(dry["to"], json!("knowledge/Welcome.md"));
        assert!(call(&v, "move_note", &json!({ "ref": "Welcome", "folder": "knowledge" }), true, None).is_err(), "read-only refuses");
        let r = call(&v, "move_note", &json!({ "ref": "Welcome", "folder": "knowledge" }), false, Some("test")).unwrap();
        assert_eq!(r["node"]["path"], json!("knowledge/Welcome.md"));
        let id = r["logged"]["id"].as_str().unwrap().to_string();
        v.undo_agent_action(&id, false).unwrap();
        assert!(dir.path().join("Welcome.md").exists() && !dir.path().join("knowledge/Welcome.md").exists());
    }

    #[test]
    fn folds_live_outside_the_file() {
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let file = dir.path().join("Welcome.md");
        let before = std::fs::read_to_string(&file).unwrap();
        v.set_folds("Welcome", &["Phase 1".into(), "Phase 1#2".into()]).unwrap();
        assert_eq!(v.folds("Welcome").unwrap(), vec!["Phase 1", "Phase 1#2"]);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), before, "the Markdown file is untouched");
        v.set_folds("Welcome", &[]).unwrap();
        assert!(v.folds("Welcome").unwrap().is_empty());
    }
}
