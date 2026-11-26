//! Page lifecycle from the Knowledge tree: rename a page (file name, a
//! `title:` that repeats the old name, and the links that point at it).
//! Moving lives in `pages.rs`, deleting is `Vault::trash_file` (undoable).
//!
//! Every edit is line-local: only the link text and the `title:` line
//! change, the rest of each file stays byte for byte as it was.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::index::NodeSummary;
use super::markdown;
use super::pages::rewrite_wikilinks;
use super::vault::{slugify, Vault};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RenameResult {
    pub node: NodeSummary,
    pub from: String,
    pub to: String,
    /// Other files whose links were updated.
    pub updated: Vec<String>,
}

static LINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(!?\[\[)([^\[\]\n|#]+)([^\[\]\n]*\]\])").expect("regex"));
static TITLE_LINE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"^title:\s*(?:"([^"]*)"|'([^']*)'|(.*?))\s*$"#).expect("regex"));

fn stem_of(path: &str) -> &str {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.strip_suffix(".md").or_else(|| file.strip_suffix(".markdown")).unwrap_or(file)
}

fn dir_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(d, _)| d)
}

/// `[[Old]]`, `[[Old|x]]`, `[[Old#h]]` → the new stem, outside code fences.
fn rewrite_stem_links(text: &str, old: &str, new: &str) -> Option<String> {
    let mut fence = false;
    let mut changed = false;
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        }
        if fence || !line.contains("[[") {
            out.push_str(line);
            continue;
        }
        let next = LINK.replace_all(line, |c: &regex::Captures| {
            if c[2].trim().eq_ignore_ascii_case(old) {
                changed = true;
                format!("{}{}{}", &c[1], new, &c[3])
            } else {
                c[0].to_string()
            }
        });
        out.push_str(&next);
    }
    changed.then_some(out)
}

/// Replace `title: Old` in the frontmatter (only when it repeats the old title).
fn rewrite_title(text: &str, old_title: &str, new_title: &str) -> Option<String> {
    let (Some(yaml), _) = markdown::split_frontmatter(text) else { return None };
    let start = text.find(yaml)?;
    let mut offset = start;
    for line in yaml.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\n', '\r']);
        if let Some(c) = TITLE_LINE.captures(bare) {
            let v = c.get(1).or(c.get(2)).or(c.get(3)).map_or("", |m| m.as_str());
            if v.trim() != old_title.trim() {
                return None;
            }
            let quoted = if new_title.contains(": ") || new_title.starts_with(['[', '{', '#', '&', '*', '!', '|', '>', '\'', '"', '%', '@', '`']) {
                format!("\"{}\"", new_title.replace('\\', "\\\\").replace('"', "\\\""))
            } else {
                new_title.to_string()
            };
            let ending = &line[bare.len()..];
            return Some(format!("{}title: {quoted}{ending}{}", &text[..offset], &text[offset + line.len()..]));
        }
        offset += line.len();
    }
    None
}

impl Vault {
    /// Rename a page: the file (keeping the vault's file-name style), a
    /// `title:` that repeats the old name, and every link to it.
    pub fn rename_note(&self, reference: &str, title: &str) -> CoreResult<RenameResult> {
        let s = self.index.resolve(reference)?.ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        if s.kind != "markdown" {
            return Err(CoreError::Invalid(format!("only pages can be renamed, “{}” is a {}", s.title, s.kind)));
        }
        let title = title.trim();
        markdown::ensure_valid_title(title)?;
        let old = s.path.clone();
        let old_stem = stem_of(&old).to_string();
        let new_stem = if old_stem == slugify(&old_stem) { slugify(title) } else { super::conventions::file_safe(title) };
        let folder = dir_of(&old);
        let new = if folder.is_empty() { format!("{new_stem}.md") } else { format!("{folder}/{new_stem}.md") };
        let text = std::fs::read_to_string(self.abs_path(&old)?)?;
        let own = rewrite_title(&text, &s.title, title).unwrap_or_else(|| text.clone());
        if new == old {
            if own != text {
                let abs = self.write_file(&old, &own)?;
                self.index_file(&abs)?;
            }
            let node = self.index.resolve(&old)?.ok_or_else(|| CoreError::NotFound(old.clone()))?;
            return Ok(RenameResult { node, from: old.clone(), to: old, updated: vec![] });
        }
        // Renaming only the case of a name is a move onto itself on macOS.
        let case_only = new.to_lowercase() == old.to_lowercase();
        if !case_only && self.abs_path(&new)?.exists() {
            return Err(CoreError::Invalid(format!("`{new}` exists already")));
        }
        // Stem links are only rewritten when the old name was unique in the vault.
        let all = self.index.markdown_with_frontmatter()?;
        let unique = all.iter().filter(|(n, _)| stem_of(&n.path).eq_ignore_ascii_case(&old_stem)).count() == 1;

        let trash = self.trash_file(&old)?;
        if let Err(e) = self.write_file(&new, &own).and_then(|abs| self.index_file(&abs)) {
            let _ = self.restore_file(&trash, &old);
            return Err(e);
        }
        let mut updated = Vec::new();
        for (n, _) in all {
            if n.path == old || n.path == new {
                continue;
            }
            let abs = self.abs_path(&n.path)?;
            let Ok(body) = std::fs::read_to_string(&abs) else { continue };
            let a = rewrite_wikilinks(&body, &old, &new);
            let b = if unique { rewrite_stem_links(a.as_deref().unwrap_or(&body), &old_stem, &new_stem) } else { None };
            if let Some(next) = b.or(a) {
                let abs = self.write_file(&n.path, &next)?;
                self.index_file(&abs)?;
                updated.push(n.path.clone());
            }
        }
        let node = self.index.resolve(&new)?.ok_or_else(|| CoreError::NotFound(new.clone()))?;
        Ok(RenameResult { node, from: old, to: new, updated })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renames_file_title_and_links_line_by_line() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("Projekte")).unwrap();
        std::fs::write(root.join("Projekte/Alte Notiz.md"), "---\ntype: note\ntitle: Alte Notiz\nstatus: draft\n---\n# Alte Notiz\n").unwrap();
        std::fs::write(root.join("Index.md"), "See [[Alte Notiz]], [[Alte Notiz|alias]] and [[Projekte/Alte Notiz#Teil]].\n```\n[[Alte Notiz]]\n```\n").unwrap();
        std::fs::write(root.join("other.md"), "---\ntitle: Other\n---\nNo links.\n").unwrap();
        let v = Vault::open_ephemeral(root).unwrap();
        v.full_scan().unwrap();
        let other_before = std::fs::read_to_string(root.join("other.md")).unwrap();
        let r = v.rename_note("Projekte/Alte Notiz.md", "Neue Notiz: Teil 2").unwrap();
        assert_eq!(r.to, "Projekte/Neue Notiz Teil 2.md");
        assert_eq!(r.updated, vec!["Index.md".to_string()]);
        let own = std::fs::read_to_string(root.join(&r.to)).unwrap();
        assert_eq!(own, "---\ntype: note\ntitle: \"Neue Notiz: Teil 2\"\nstatus: draft\n---\n# Alte Notiz\n");
        let idx = std::fs::read_to_string(root.join("Index.md")).unwrap();
        assert_eq!(idx, "See [[Neue Notiz Teil 2]], [[Neue Notiz Teil 2|alias]] and [[Projekte/Neue Notiz Teil 2#Teil]].\n```\n[[Alte Notiz]]\n```\n");
        assert_eq!(std::fs::read_to_string(root.join("other.md")).unwrap(), other_before);
        assert!(!root.join("Projekte/Alte Notiz.md").exists());
        assert_eq!(r.node.title, "Neue Notiz: Teil 2");
        // Undo is a rename back.
        let back = v.rename_note(&r.node.id, "Alte Notiz").unwrap();
        assert_eq!(back.to, "Projekte/Alte Notiz.md");
        assert!(std::fs::read_to_string(root.join("Index.md")).unwrap().starts_with("See [[Alte Notiz]], [[Alte Notiz|alias]]"));
        // Slug-named files keep slugs.
        std::fs::write(root.join("draft-offer.md"), "# Draft\n").unwrap();
        v.full_scan().unwrap();
        assert_eq!(v.rename_note("draft-offer.md", "Final Offer").unwrap().to, "final-offer.md");
        assert!(v.rename_note("final-offer.md", "Other").is_err(), "taken");
    }
}
