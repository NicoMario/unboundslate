//! The import plan: every file an import would create, shown as a dry run
//! before anything is written.

use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;

use serde::Serialize;

use super::ImportReport;
use crate::core::canvas::{self, Canvas};
use crate::core::error::CoreResult;
use crate::core::markdown;
use crate::core::node::Node;
use crate::core::vault::{slugify, Vault};

#[derive(Debug, Clone, PartialEq)]
pub enum Content {
    Text(String),
    /// Copy a file from the source folder.
    Copy(PathBuf),
    /// Bytes read from an archive.
    Bytes(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlannedFile {
    /// Vault-relative target path.
    pub path: String,
    /// note, task, database, row, event, canvas, asset
    pub kind: &'static str,
    pub title: String,
    pub content: Content,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ImportPlan {
    pub format: String,
    pub source: String,
    pub dest: String,
    pub files: Vec<PlannedFile>,
    pub warnings: Vec<String>,
    taken: HashSet<String>,
}

impl ImportPlan {
    /// A path in `folder` named after `title` that no other planned file uses.
    pub fn unique_path(&mut self, folder: &str, title: &str, ext: &str) -> String {
        let folder = folder.trim_matches('/');
        let base = slugify(title);
        for n in 0.. {
            let name = if n == 0 { format!("{base}{ext}") } else { format!("{base}-{n}{ext}") };
            let rel = if folder.is_empty() { name } else { format!("{folder}/{name}") };
            if self.taken.insert(rel.to_ascii_lowercase()) {
                return rel;
            }
        }
        unreachable!()
    }

    /// Reserve an exact path (returns false when it is already planned).
    pub fn reserve(&mut self, path: &str) -> bool {
        self.taken.insert(path.to_ascii_lowercase())
    }

    pub fn add_node(&mut self, path: String, kind: &'static str, node: &Node) -> CoreResult<()> {
        let text = markdown::serialize_node(node)?;
        self.files.push(PlannedFile { path, kind, title: node.frontmatter.title.clone(), content: Content::Text(text) });
        Ok(())
    }

    pub fn add_canvas(&mut self, path: String, canvas: &Canvas) -> CoreResult<()> {
        let text = canvas::serialize_canvas(canvas)?;
        // Validate ids and edge ends exactly as the board loader will.
        canvas::parse_canvas(&text)?;
        let title = canvas.title.clone().unwrap_or_else(|| path.clone());
        self.files.push(PlannedFile { path, kind: "canvas", title, content: Content::Text(text) });
        Ok(())
    }

    pub fn add_asset(&mut self, path: String, content: Content) {
        let title = path.rsplit('/').next().unwrap_or(&path).to_string();
        self.files.push(PlannedFile { path, kind: "asset", title, content });
    }

    pub fn warn(&mut self, message: impl Into<String>) {
        let m = message.into();
        if !self.warnings.contains(&m) {
            self.warnings.push(m);
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PreviewFile {
    pub path: String,
    pub kind: String,
    pub title: String,
    /// A file already exists at this path; Run leaves it alone.
    pub conflict: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ImportPreview {
    pub format: String,
    pub source: String,
    pub dest: String,
    /// Files by kind (note, task, database, row, event, canvas, asset).
    pub counts: BTreeMap<String, usize>,
    pub files: Vec<PreviewFile>,
    pub conflicts: usize,
    pub warnings: Vec<String>,
    /// The first Markdown or canvas file, as it will be written (for a look before Run).
    pub sample: Option<String>,
}

/// What `apply` would do, without writing anything.
pub fn preview(vault: &Vault, plan: &ImportPlan) -> CoreResult<ImportPreview> {
    let mut counts = BTreeMap::new();
    let mut files = Vec::with_capacity(plan.files.len());
    let mut conflicts = 0;
    for f in &plan.files {
        *counts.entry(f.kind.to_string()).or_insert(0) += 1;
        let conflict = vault.abs_path(&f.path)?.exists();
        conflicts += conflict as usize;
        files.push(PreviewFile { path: f.path.clone(), kind: f.kind.to_string(), title: f.title.clone(), conflict });
    }
    // Containers first (databases, boards), files last; plan order within a kind.
    const ORDER: &[&str] = &["database", "canvas", "note", "task", "row", "event", "asset"];
    files.sort_by_key(|f| ORDER.iter().position(|k| *k == f.kind).unwrap_or(ORDER.len()));
    let sample = plan
        .files
        .iter()
        .find(|f| f.kind != "asset" && f.kind != "database")
        .and_then(|f| match &f.content {
            Content::Text(t) => Some(t.chars().take(4000).collect()),
            _ => None,
        });
    Ok(ImportPreview {
        format: plan.format.clone(),
        source: plan.source.clone(),
        dest: plan.dest.clone(),
        counts,
        files,
        conflicts,
        warnings: plan.warnings.clone(),
        sample,
    })
}

/// Write the plan: existing files are skipped, never overwritten.
pub fn apply(vault: &Vault, plan: &ImportPlan) -> CoreResult<ImportReport> {
    let mut report = ImportReport { warnings: plan.warnings.clone(), ..Default::default() };
    // Assets first so notes and boards that embed them index with live links.
    let mut order: Vec<&PlannedFile> = plan.files.iter().filter(|f| f.kind == "asset").collect();
    order.extend(plan.files.iter().filter(|f| f.kind != "asset"));
    for f in order {
        let abs = vault.abs_path(&f.path)?;
        if abs.exists() {
            report.skipped.push(f.path.clone());
            continue;
        }
        let result = (|| -> CoreResult<()> {
            match &f.content {
                Content::Text(t) => {
                    vault.write_file(&f.path, t)?;
                }
                Content::Copy(src) => {
                    if let Some(parent) = abs.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    std::fs::copy(src, &abs)?;
                }
                Content::Bytes(b) => {
                    if let Some(parent) = abs.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    std::fs::write(&abs, b)?;
                }
            }
            vault.index_file(&abs)?;
            Ok(())
        })();
        match result {
            Ok(()) => {
                match f.kind {
                    "asset" => report.attachments += 1,
                    "canvas" => report.canvases += 1,
                    _ => report.notes += 1,
                }
                report.created.push(f.path.clone());
            }
            Err(e) => report.errors.push((f.path.clone(), e.to_string())),
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::node::{Frontmatter, NodeType};

    #[test]
    fn preview_flags_conflicts_and_apply_skips_them() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        std::fs::create_dir_all(dir.path().join("imp")).unwrap();
        std::fs::write(dir.path().join("imp/existing.md"), "---\nid: x\ntitle: Existing\n---\nmine\n").unwrap();
        let mut plan = ImportPlan::default();
        for title in ["Existing", "Fresh"] {
            let path = plan.unique_path("imp", title, ".md");
            plan.add_node(path, "note", &Node::new(Frontmatter::new(title, NodeType::Note), "body\n")).unwrap();
        }
        assert_eq!(plan.unique_path("imp", "Fresh", ".md"), "imp/fresh-1.md");
        plan.add_asset("assets/imp/a.png".into(), Content::Bytes(vec![1, 2, 3]));

        let p = preview(&vault, &plan).unwrap();
        assert_eq!(p.conflicts, 1);
        assert_eq!(p.counts["note"], 2);
        assert!(p.sample.unwrap().contains("title: Existing"));
        assert!(!dir.path().join("imp/fresh.md").exists(), "a preview writes nothing");

        let r = apply(&vault, &plan).unwrap();
        assert_eq!((r.notes, r.attachments), (1, 1));
        assert_eq!(r.skipped, vec!["imp/existing.md"]);
        assert_eq!(r.created, vec!["assets/imp/a.png", "imp/fresh.md"]);
        assert!(std::fs::read_to_string(dir.path().join("imp/existing.md")).unwrap().contains("mine"));
    }
}
