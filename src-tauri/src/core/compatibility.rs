//! Read-only inventory for deciding whether to open an existing vault.
//! The report contains relative paths and counts. Contents stay on the device.
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;

use serde::Serialize;

use super::cloud;
use super::excalidraw::{board_format, BoardFormat};
use super::markdown::{extract_links, link_key, resolve_relative, split_frontmatter};
use super::vault::{classify, FileKind};
use super::{CoreError, CoreResult};

#[derive(Debug, Default, Serialize)]
pub struct Findings {
    pub count: usize,
    pub examples: Vec<String>,
}

#[derive(Debug, Default, Serialize)]
pub struct Report {
    pub notes: usize,
    pub file_links: usize,
    pub matched_links: usize,
    pub truncated: bool,
    pub findings: BTreeMap<&'static str, Findings>,
}

impl Report {
    fn record(&mut self, kind: &'static str, path: &str) {
        let group = self.findings.entry(kind).or_default();
        group.count += 1;
        if group.examples.len() < 5 && !group.examples.iter().any(|previous| previous == path) {
            group.examples.push(path.to_owned());
        }
    }
}

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const TOTAL_LIMIT: u64 = 256 * 1024 * 1024;
const LINK_LIMIT: usize = 250_000;

pub fn inspect(root: &Path) -> CoreResult<Report> {
    if !root.is_dir() {
        return Err(CoreError::NotFound("vault folder".into()));
    }
    let mut report = Report::default();
    // Obsidian keeps its enabled plug-in IDs in one optional local JSON list.
    // Read that list only when both the directory and file are ordinary entries.
    let settings = root.join(".obsidian");
    let plugins = settings.join("community-plugins.json");
    if fs::symlink_metadata(&settings).is_ok_and(|m| m.is_dir() && !cloud::is_dataless(&m)) {
        if let Ok(meta) = fs::symlink_metadata(&plugins) {
            let manifest = ".obsidian/community-plugins.json";
            if !meta.is_file() || cloud::is_dataless(&meta) || meta.len() > 64 * 1024 {
                report.record("plugin_inventory_unavailable", manifest);
            } else {
                let mut bytes = Vec::new();
                let ids = fs::File::open(plugins)
                    .and_then(|f| f.take(65537).read_to_end(&mut bytes))
                    .ok()
                    .filter(|n| *n <= 65536)
                    .and_then(|_| serde_json::from_slice::<Vec<String>>(&bytes).ok());
                if let Some(ids) = ids {
                    for id in ids {
                        report.record("enabled_plugins", &id);
                    }
                } else {
                    report.record("plugin_inventory_unavailable", manifest);
                }
            }
        }
    }
    let mut keys = HashSet::new();
    let mut links = Vec::new();
    let mut consumed = 0;
    let mut walk = walkdir::WalkDir::new(root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter();
    let mut entries = 0;
    while let Some(entry) = walk.next() {
        entries += 1;
        if entries > 50_000 {
            report.truncated = true;
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(e) => {
                let rel = e
                    .path()
                    .and_then(|p| p.strip_prefix(root).ok())
                    .unwrap_or(Path::new("."));
                report.record("unreadable", &rel.to_string_lossy());
                continue;
            }
        };
        if entry.depth() == 0 {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(root)
            .expect("walk root")
            .to_string_lossy()
            .replace(std::path::MAIN_SEPARATOR, "/");
        let name = entry.file_name().to_string_lossy();
        if cloud::icloud_placeholder_target(&name).is_some() {
            report.record("online_only", &rel);
            continue;
        }
        if name.starts_with('.') || name == "node_modules" {
            if entry.file_type().is_dir() {
                walk.skip_current_dir();
            }
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            report.record("unreadable", &rel);
            continue;
        };
        if cloud::is_dataless(&meta) {
            report.record("online_only", &rel);
            if meta.is_dir() {
                walk.skip_current_dir();
            }
            continue;
        }
        if meta.is_dir() {
            if entry.path().join(".obsidian").is_dir() {
                report.record("nested_vault", &rel);
                walk.skip_current_dir();
            }
            continue;
        }
        if !meta.is_file() {
            report.record("special", &rel);
            continue;
        }
        let kind = classify(entry.path());
        if kind != FileKind::Other {
            let path_key = link_key(&rel);
            for (i, _) in path_key.match_indices('/') {
                keys.insert(path_key[i + 1..].to_string());
            }
            keys.insert(path_key);
        }
        match board_format(&name) {
            Some(BoardFormat::Excalidraw) => report.record("excalidraw", &rel),
            Some(BoardFormat::ObsidianCanvas) => report.record("obsidian_canvas", &rel),
            _ => {}
        }
        if name.ends_with(".base") {
            report.record("bases", &rel);
        }
        let ext = entry
            .path()
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("");
        let script = matches!(
            ext,
            "py" | "js" | "ts" | "sh" | "ps1" | "swift" | "applescript"
        );
        if !script && kind != FileKind::Markdown {
            continue;
        }
        if meta.len() > FILE_LIMIT || consumed + meta.len() > TOTAL_LIMIT {
            report.record("size_limit", &rel);
            continue;
        }
        let mut bytes = Vec::new();
        let size = fs::File::open(entry.path())
            .and_then(|f| f.take(FILE_LIMIT + 1).read_to_end(&mut bytes));
        consumed += bytes.len() as u64;
        if size.is_err() {
            report.record("unreadable", &rel);
            continue;
        }
        if bytes.len() as u64 > FILE_LIMIT {
            report.record("size_limit", &rel);
            continue;
        }
        let encoding = super::note_encoding::Encoding::detect(&bytes);
        let Ok(text) = encoding.decode(bytes) else {
            report.record("encoding", &rel);
            continue;
        };
        if text.contains("obsidian://") {
            report.record(if script { "script_uri" } else { "note_uri" }, &rel);
        }
        if script {
            continue;
        }
        if encoding != super::note_encoding::Encoding::Utf8 {
            report.record("utf16", &rel);
        }
        report.notes += 1;
        let (yaml, body) = split_frontmatter(&text);
        if yaml.is_some_and(|s| s.contains("[[")) {
            report.record("property_links", &rel);
        }
        for (category, languages) in [
            ("query_blocks", &["dataview", "dataviewjs", "tasks"][..]),
            ("mermaid", &["mermaid"][..]),
        ] {
            if body.lines().any(|line| {
                let s = line.trim();
                (s.starts_with("```") || s.starts_with("~~~"))
                    && languages.contains(&s.trim_start_matches(['`', '~']).trim())
            }) {
                report.record(category, &rel);
            }
        }
        for link in extract_links(body) {
            if link.target.is_empty() {
                continue;
            }
            if links.len() >= LINK_LIMIT {
                report.truncated = true;
                break;
            }
            links.push((rel.clone(), link_key(&resolve_relative(&rel, &link.target))));
        }
    }
    report.file_links = links.len();
    for (path, target) in links {
        if keys.contains(&target) {
            report.matched_links += 1;
        } else {
            report.record("unmatched", &path);
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checks_relative_targets_and_reports_dependencies_without_initializing_the_folder() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        fs::create_dir(root.join("Notes")).unwrap();
        fs::create_dir(root.join(".obsidian")).unwrap();
        fs::write(
            root.join(".obsidian/community-plugins.json"),
            r#"["example-plugin"]"#,
        )
        .unwrap();
        fs::write(
            root.join("Notes/Plan.md"),
            "[[../Brief]] [[Missing]]\n```tasks\n```\n",
        )
        .unwrap();
        fs::write(root.join("Brief.md"), "A brief").unwrap();
        fs::write(root.join("open.py"), "obsidian://open").unwrap();
        fs::write(root.join("Sketch.excalidraw.md"), "").unwrap();
        fs::create_dir_all(root.join("Other/.obsidian")).unwrap();
        fs::write(root.join(".Waiting.md.icloud"), "").unwrap();
        let report = inspect(root).unwrap();
        assert_eq!(
            (report.notes, report.matched_links, report.file_links),
            (2, 1, 2)
        );
        for category in [
            "query_blocks",
            "enabled_plugins",
            "excalidraw",
            "script_uri",
            "nested_vault",
            "online_only",
            "unmatched",
        ] {
            assert_eq!(report.findings[category].count, 1, "{category}");
        }
        assert!(!root.join(".unboundslate").exists());
    }
}
