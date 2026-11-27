//! Obsidian vault importer.
//!
//! * `.md` notes are copied with their folder structure. Missing `id`/`title`
//!   keys are added, all other frontmatter (aliases, plugin keys) is preserved.
//! * `.canvas` boards (JSON Canvas 1.0) become `.canvas.json` boards.
//! * Attachments (images, PDFs, audio) are copied unchanged.
//! * `.obsidian/` settings and `.trash/` are skipped. The source is never modified.

use std::path::Path;

use once_cell::sync::Lazy;
use regex::Regex;
use walkdir::WalkDir;

use super::ImportReport;
use crate::core::canvas;
use crate::core::error::{CoreError, CoreResult};
use crate::core::markdown;
use crate::core::vault::Vault;

static CANVAS_LINK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(\[\[[^\]\|#]+?)\.canvas([\]\|#])").expect("valid regex"));

fn join_rel(dest: &str, rel: &str) -> String {
    let dest = dest.trim_matches('/');
    if dest.is_empty() {
        rel.to_string()
    } else {
        format!("{dest}/{rel}")
    }
}

pub fn import(source: &Path, vault: &Vault, dest_folder: &str) -> CoreResult<ImportReport> {
    if !source.is_dir() {
        return Err(CoreError::NotFound(format!("Obsidian vault {}", source.display())));
    }
    let source = crate::core::platform::canonicalize(source)?; // --- windows ---
    if vault.root().starts_with(&source) || source.starts_with(vault.root()) {
        return Err(CoreError::Invalid("source and target vault must not contain each other".into()));
    }
    let mut report = ImportReport::default();
    let entries = WalkDir::new(&source).into_iter().filter_entry(|e| {
        let name = e.file_name().to_string_lossy();
        e.depth() == 0 || !(name.starts_with('.') || name == "node_modules")
    });
    for entry in entries.filter_map(Result::ok).filter(|e| e.file_type().is_file()) {
        let rel_src = entry
            .path()
            .strip_prefix(&source)
            .map_err(|_| CoreError::PathEscape(entry.path().display().to_string()))?
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        let name = entry.file_name().to_string_lossy().to_string();
        let result = if name.ends_with(".md") {
            import_note(entry.path(), &rel_src, vault, dest_folder, &mut report)
        } else if name.ends_with(".canvas") {
            import_canvas(entry.path(), &rel_src, vault, dest_folder, &mut report)
        } else {
            copy_attachment(entry.path(), &rel_src, vault, dest_folder, &mut report)
        };
        if let Err(e) = result {
            report.errors.push((rel_src, e.to_string()));
        }
    }
    Ok(report)
}

fn target_exists(vault: &Vault, rel: &str, report: &mut ImportReport) -> CoreResult<bool> {
    if vault.abs_path(rel)?.exists() {
        report.skipped.push(rel.to_string());
        return Ok(true);
    }
    Ok(false)
}

fn import_note(path: &Path, rel_src: &str, vault: &Vault, dest: &str, report: &mut ImportReport) -> CoreResult<()> {
    let target = join_rel(dest, rel_src);
    if target_exists(vault, &target, report)? {
        return Ok(());
    }
    let text = std::fs::read_to_string(path)?;
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    // The id derives from the source path so re-imports stay stable.
    let mut node = markdown::parse_node(&text, &stem)?;
    if markdown::split_frontmatter(&text).0.map(|y| !y.contains("id:")).unwrap_or(true) {
        node.frontmatter.id = markdown::derive_id(&format!("obsidian:{rel_src}"));
    }
    node.frontmatter
        .extra
        .entry("imported_from".into())
        .or_insert_with(|| serde_yaml::Value::from("obsidian"));
    node.body = CANVAS_LINK_RE.replace_all(&node.body, "$1$2").to_string();
    vault.write_node(&target, &node)?;
    report.notes += 1;
    Ok(())
}

fn import_canvas(path: &Path, rel_src: &str, vault: &Vault, dest: &str, report: &mut ImportReport) -> CoreResult<()> {
    let target = join_rel(dest, &format!("{rel_src}.json"));
    if target_exists(vault, &target, report)? {
        return Ok(());
    }
    let mut board = canvas::parse_canvas(&std::fs::read_to_string(path)?)?;
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    board.title.get_or_insert(stem);
    board.id.get_or_insert_with(|| markdown::derive_id(&format!("obsidian:{rel_src}")));
    // Obsidian file nodes point at vault paths; keep them valid under `dest`.
    for n in &mut board.nodes {
        if let Some(f) = &n.file {
            n.file = Some(join_rel(dest, f));
        }
    }
    let abs = vault.write_file(&target, &canvas::serialize_canvas(&board)?)?;
    vault.index_file(&abs)?;
    report.canvases += 1;
    Ok(())
}

fn copy_attachment(path: &Path, rel_src: &str, vault: &Vault, dest: &str, report: &mut ImportReport) -> CoreResult<()> {
    let target = join_rel(dest, rel_src);
    if target_exists(vault, &target, report)? {
        return Ok(());
    }
    let abs = vault.abs_path(&target)?;
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::copy(path, &abs)?;
    report.attachments += 1;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_notes_canvases_and_attachments() {
        let src = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let s = src.path();
        std::fs::create_dir_all(s.join(".obsidian")).unwrap();
        std::fs::write(s.join(".obsidian/app.json"), "{}").unwrap();
        std::fs::create_dir_all(s.join("Projects")).unwrap();
        std::fs::write(
            s.join("Projects/Roadmap.md"),
            "---\naliases: [Plan]\ntags: roadmap\n---\nSee [[Board.canvas]] and [[Ideas]].\n![[diagram.png]]\n",
        )
        .unwrap();
        std::fs::write(s.join("Ideas.md"), "Just text #idea").unwrap();
        std::fs::write(s.join("diagram.png"), [0x89, b'P', b'N', b'G']).unwrap();
        std::fs::write(
            s.join("Board.canvas"),
            r#"{"nodes":[{"id":"a","type":"file","file":"Ideas.md","x":0,"y":0,"width":100,"height":50}],"edges":[]}"#,
        )
        .unwrap();

        let vault = Vault::open_ephemeral(dst.path()).unwrap();
        let report = import(s, &vault, "imported").unwrap();
        assert_eq!((report.notes, report.canvases, report.attachments), (2, 1, 1), "{report:?}");
        assert!(report.errors.is_empty());

        let roadmap = std::fs::read_to_string(dst.path().join("imported/Projects/Roadmap.md")).unwrap();
        assert!(roadmap.contains("aliases:"), "foreign keys are preserved:\n{roadmap}");
        assert!(roadmap.contains("[[Board]]"));
        assert!(roadmap.contains("imported_from: obsidian"));
        let ctx = vault.node_context("Board").unwrap();
        assert_eq!(ctx.node.kind, "canvas");
        assert_eq!(ctx.canvas_topology.unwrap().nodes[0].label, "Ideas");
        assert_eq!(vault.index.list(&Default::default()).unwrap().len(), 3);

        // A second import leaves existing files alone.
        let again = import(s, &vault, "imported").unwrap();
        assert_eq!(again.notes, 0);
        assert_eq!(again.skipped.len(), 4);
    }
}
