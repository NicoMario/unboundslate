//! Importers that bring existing knowledge bases into a vault without
//! modifying the source.
//!
//! Obsidian and OneNote write directly. The other importers (Trello, Jira,
//! Miro, Mural, ICS calendars, Notion) first build an [`ImportPlan`]: every
//! file they would create, with its content. The plan is shown as a dry run
//! ([`preview`]: counts, conflicts, warnings) and written only on Run
//! ([`apply`]), which never overwrites an existing file and returns the
//! created paths so the import can be undone (moved to the trash).

pub mod obsidian;
pub mod onenote;

pub mod ics;
pub mod jira;
pub mod miro;
pub mod mural;
pub mod notion;
pub mod plan;
pub mod trello;
mod util;

use std::path::Path;

use serde::{Deserialize, Serialize};

pub use plan::{apply, preview, Content, ImportPlan, ImportPreview, PlannedFile, PreviewFile};

use crate::core::error::{CoreError, CoreResult};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ImportReport {
    pub notes: usize,
    pub canvases: usize,
    pub attachments: usize,
    /// Files that already existed in the target and were left untouched.
    pub skipped: Vec<String>,
    pub errors: Vec<(String, String)>,
    /// Vault paths written by this import (for Undo). Empty for Obsidian and OneNote.
    #[serde(default)]
    pub created: Vec<String>,
    /// What could not be mapped one to one.
    #[serde(default)]
    pub warnings: Vec<String>,
}

/// Options shared by the plan-based importers. Everything is optional.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ImportOptions {
    /// Miro / Mural: factor applied to positions and sizes (default 1 for
    /// Miro, 1.5 for Mural, whose stickies are smaller).
    #[serde(default)]
    pub scale: Option<f64>,
    /// ICS: recurring events are expanded into time blocks inside this
    /// window (default: 30 days back to 180 days ahead of today).
    #[serde(default)]
    pub window_start: Option<chrono::NaiveDate>,
    #[serde(default)]
    pub window_end: Option<chrono::NaiveDate>,
}

/// Import formats with a dry run: id, name, what to choose.
pub const FORMATS: &[(&str, &str, &str)] = &[
    ("trello", "Trello", "Board export (.json)"),
    ("jira", "Jira", "Issue export (.csv) or Jira Cloud search result (.json)"),
    ("miro", "Miro", "Board items from the REST API (.json)"),
    ("mural", "Mural", "Widgets from the API (.json) or the sticky-note export (.csv)"),
    ("ics", "Calendar", "iCalendar file (.ics)"),
    ("notion", "Notion", "Export as Markdown & CSV (.zip or unzipped folder)"),
];

fn default_dest(format: &str) -> String {
    format!("imported/{format}")
}

/// Guess the format of a source file or folder from its name and contents.
pub fn detect(source: &Path) -> Option<&'static str> {
    let name = source.file_name()?.to_string_lossy().to_ascii_lowercase();
    if name.ends_with(".ics") || name.ends_with(".ical") {
        return Some("ics");
    }
    if name.ends_with(".zip") || source.is_dir() {
        return Some("notion");
    }
    let head: String = std::fs::read_to_string(source).ok()?.chars().take(4000).collect();
    if name.ends_with(".csv") {
        let first = head.lines().next().unwrap_or("").to_ascii_lowercase();
        return Some(if first.contains("issue key") || first.contains("issue type") { "jira" } else { "mural" });
    }
    if name.ends_with(".json") {
        if head.contains("\"idList\"") || head.contains("\"idBoard\"") || head.contains("\"lists\"") && head.contains("\"cards\"") {
            return Some("trello");
        }
        if head.contains("\"issues\"") || head.contains("\"issuetype\"") {
            return Some("jira");
        }
        if head.contains("\"sticky note\"") || head.contains("\"startRefId\"") || head.contains("\"widgets\"") {
            return Some("mural");
        }
        if head.contains("\"sticky_note\"") || head.contains("\"startItem\"") || head.contains("\"relativeTo\"") {
            return Some("miro");
        }
    }
    None
}

/// Build the plan of a plan-based import. `dest` defaults to `imported/<format>`.
pub fn plan_import(format: &str, source: &Path, dest: Option<&str>, opts: &ImportOptions) -> CoreResult<ImportPlan> {
    if !source.exists() {
        return Err(CoreError::NotFound(format!("import source {}", source.display())));
    }
    let dest = dest.map(|d| d.trim().trim_matches('/').to_string()).filter(|d| !d.is_empty()).unwrap_or_else(|| default_dest(format));
    if dest.split('/').any(|c| c == ".." || c.starts_with('.')) {
        return Err(CoreError::Invalid(format!("destination `{dest}` must be a plain folder inside the vault")));
    }
    let mut plan = match format {
        "trello" => trello::plan(source, &dest)?,
        "jira" => jira::plan(source, &dest)?,
        "miro" => miro::plan(source, &dest, opts)?,
        "mural" => mural::plan(source, &dest, opts)?,
        "ics" => ics::plan(source, &dest, opts)?,
        "notion" => notion::plan(source, &dest)?,
        other => return Err(CoreError::Invalid(format!("unknown import format `{other}` (expected one of trello, jira, miro, mural, ics, notion)"))),
    };
    plan.format = format.to_string();
    plan.source = source.display().to_string();
    plan.dest = dest;
    Ok(plan)
}

/// Every format, including the direct Obsidian and OneNote importers.
pub fn is_known_format(format: &str) -> bool {
    matches!(format, "obsidian" | "onenote") || FORMATS.iter().any(|(id, _, _)| *id == format)
}

/// The dry run of an import: what would be created, conflicts, warnings.
pub fn preview_import(vault: &crate::core::Vault, format: &str, source: &Path, dest: Option<&str>, opts: &ImportOptions) -> CoreResult<ImportPreview> {
    if matches!(format, "obsidian" | "onenote") {
        return Err(CoreError::Invalid(format!("{format} imports copy the folder as it is and have no dry run")));
    }
    preview(vault, &plan_import(format, source, dest, opts)?)
}

/// Run an import of any format. Existing files are never overwritten.
pub fn run_import(vault: &crate::core::Vault, format: &str, source: &Path, dest: Option<&str>, opts: &ImportOptions) -> CoreResult<ImportReport> {
    match format {
        "obsidian" => obsidian::import(source, vault, dest.unwrap_or("imported/obsidian")),
        "onenote" => onenote::import(source, vault, dest.unwrap_or("imported/onenote")),
        _ => apply(vault, &plan_import(format, source, dest, opts)?),
    }
}

/// Undo an import: move the files it created into the trash (nothing is deleted).
/// Returns how many files were moved; files already gone are ignored.
pub fn undo_import(vault: &crate::core::Vault, created: &[String]) -> CoreResult<usize> {
    let mut n = 0;
    for rel in created {
        if vault.abs_path(rel)?.is_file() {
            vault.trash_file(rel)?;
            n += 1;
        }
    }
    Ok(n)
}

#[cfg(test)]
pub(crate) mod fixtures {
    use std::path::PathBuf;

    /// `src-tauri/tests/fixtures/import/<name>`.
    pub fn path(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/import").join(name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_formats_from_fixtures() {
        for (file, format) in [
            ("trello/board.json", "trello"),
            ("jira/issues.csv", "jira"),
            ("jira/search.json", "jira"),
            ("miro/board.json", "miro"),
            ("mural/mural.json", "mural"),
            ("mural/stickies.csv", "mural"),
            ("calendar.ics", "ics"),
            ("notion", "notion"),
        ] {
            assert_eq!(detect(&fixtures::path(file)), Some(format), "{file}");
        }
    }

    #[test]
    fn rejects_unknown_formats_and_bad_destinations() {
        let src = fixtures::path("calendar.ics");
        assert!(plan_import("evernote", &src, None, &ImportOptions::default()).is_err());
        assert!(plan_import("ics", &src, Some("../outside"), &ImportOptions::default()).is_err());
        let p = plan_import("ics", &src, None, &ImportOptions::default()).unwrap();
        assert_eq!(p.dest, "imported/ics");
    }

    #[test]
    fn run_and_undo() {
        let dir = tempfile::tempdir().unwrap();
        let vault = crate::core::Vault::open_ephemeral(dir.path()).unwrap();
        let src = fixtures::path("trello/board.json");
        let pre = preview_import(&vault, "trello", &src, Some("boards"), &ImportOptions::default()).unwrap();
        assert_eq!(pre.files.len(), 6);
        assert!(preview_import(&vault, "obsidian", &src, None, &ImportOptions::default()).is_err());
        let r = run_import(&vault, "trello", &src, Some("boards"), &ImportOptions::default()).unwrap();
        assert_eq!(r.created.len(), 6);
        assert_eq!(preview_import(&vault, "trello", &src, Some("boards"), &ImportOptions::default()).unwrap().conflicts, 6);
        assert_eq!(undo_import(&vault, &r.created).unwrap(), 6);
        assert!(!dir.path().join("boards/website-relaunch.md").exists());
        assert!(dir.path().join(".unboundslate/trash").is_dir(), "undo moves files to the trash");
        assert!(is_known_format("notion") && is_known_format("onenote") && !is_known_format("x"));
    }

    #[test]
    fn mcp_import_preview_is_read_only() {
        let dir = tempfile::tempdir().unwrap();
        let vault = crate::core::Vault::open_ephemeral(dir.path()).unwrap();
        let outside = fixtures::path("jira/issues.csv").display().to_string();
        // --- data safety --- off in read-only mode, and only inside the vault.
        assert!(crate::mcp::tools::call(&vault, "import_preview", &serde_json::json!({ "source": outside }), true, None).is_err());
        let err = crate::mcp::tools::call(&vault, "import_preview", &serde_json::json!({ "source": outside }), false, None).unwrap_err();
        assert!(format!("{err:?}").contains("outside the vault"), "{err:?}");
        std::fs::create_dir_all(dir.path().join("exports")).unwrap();
        std::fs::copy(fixtures::path("jira/issues.csv"), dir.path().join("exports/issues.csv")).unwrap();
        // The format is detected; a vault-relative source works.
        let v = crate::mcp::tools::call(&vault, "import_preview", &serde_json::json!({ "source": "exports/issues.csv", "limit": 2 }), false, None).unwrap();
        assert_eq!(v["format"], "jira");
        assert_eq!(v["total_files"], 5);
        assert_eq!(v["files"].as_array().unwrap().len(), 2);
        assert!(!dir.path().join("imported").exists());
        let defs = crate::mcp::tools::definitions();
        assert!(defs.as_array().unwrap().iter().any(|d| d["name"] == "import_preview"));
    }
}
