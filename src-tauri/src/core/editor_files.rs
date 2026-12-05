//! --- editor ---
//! Files the Knowledge editor creates: attachments dropped or pasted into a
//! note (copied into `assets/`, embedded as `![[file.png]]`) and daily notes
//! (`daily/YYYY-MM-DD.md`, folder, format and template configurable).
//!
//! Attachments are written first and indexed afterwards: indexing an image
//! runs OCR (Apple Vision), which can take longer than the drop should. The
//! desktop command indexes in a background thread; the editor shows the file
//! from its path meanwhile.

use std::path::Path;

use chrono::{Duration, Local, NaiveDate, NaiveDateTime, NaiveTime};
use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::templates::{drop_template_markers, fill, fill_obsidian, moment_format, placeholders};
use super::vault::{asset_type, Vault, META_DIR};

/// Largest file that is copied into the vault.
pub const MAX_ATTACHMENT: usize = 100 * 1024 * 1024;

/// A file copied into the vault for a note.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Attachment {
    /// Vault-relative path (`assets/shot.png`).
    pub path: String,
    /// `image`, `pdf`, `audio`, `video` or `file` (indexed by filename).
    pub kind: String,
    /// True when the stored attachment should be added to the index.
    pub indexed: bool,
}

/// Copy `bytes` named `name` into `assets/` under a free name. Any file type
/// is accepted (Obsidian keeps every attachment); images, PDFs, audio and
/// video are indexed by [`index_attachment`], other files are indexed by name.
/// Writes nothing else and does not index.
pub fn save_attachment(vault: &Vault, name: &str, bytes: &[u8]) -> CoreResult<Attachment> {
    let file = name.rsplit(['/', '\\']).next().unwrap_or(name).trim();
    if file.is_empty() || file.starts_with('.') {
        return Err(CoreError::Invalid(format!("`{name}` is not a file name that can be stored")));
    }
    if bytes.len() > MAX_ATTACHMENT {
        return Err(CoreError::Invalid("files over 100 MB are not copied into the vault".into()));
    }
    let (stem, ext) = match file.rsplit_once('.') {
        Some((a, b)) if !a.is_empty() && !b.is_empty() && b.chars().all(|c| c.is_ascii_alphanumeric()) => (a, format!(".{}", b.to_ascii_lowercase())),
        _ => (file, String::new()),
    };
    if matches!(ext.as_str(), ".md" | ".markdown") {
        return Err(CoreError::Invalid("Markdown files are notes: import them instead of attaching them".into()));
    }
    // --- data safety --- locked, contained, unique, atomic (like add_asset).
    let guard = vault.write_lock()?;
    let rel = vault.unique_path("assets", if stem.trim().is_empty() { "file" } else { stem }, &ext)?;
    let abs = vault.writable_path(&rel)?;
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent)?;
    }
    super::writelock::atomic_write(&abs, bytes)?;
    drop(guard);
    let kind = asset_type(&abs).filter(|t| *t != "file");
    Ok(Attachment { path: rel, kind: kind.unwrap_or("file").to_string(), indexed: true })
}

/// Copy a file from disk (Finder drop) into `assets/`.
pub fn import_attachment(vault: &Vault, source: &Path) -> CoreResult<Attachment> {
    let meta = std::fs::metadata(source)?;
    if !meta.is_file() {
        return Err(CoreError::Invalid(format!("{} is a folder; drop files", source.display())));
    }
    if meta.len() as usize > MAX_ATTACHMENT {
        return Err(CoreError::Invalid("files over 100 MB are not copied into the vault".into()));
    }
    let bytes = std::fs::read(source)?;
    let name = source.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    save_attachment(vault, &name, &bytes)
}

/// Index an attachment written by [`save_attachment`] (OCR for images).
pub fn index_attachment(vault: &Vault, a: &Attachment) -> CoreResult<Option<String>> {
    if !a.indexed {
        return Ok(None);
    }
    vault.index_file(&vault.abs_path(&a.path)?)
}

// ---------------------------------------------------------------------------
// Daily notes

/// Where daily notes live. Read from `.unboundslate/daily-notes.json`, else
/// from Obsidian's `.obsidian/daily-notes.json` (same keys), else defaults.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DailyConfig {
    #[serde(default = "default_folder")]
    pub folder: String,
    /// Moment.js pattern of the file name (`YYYY-MM-DD`, `YYYY/MM/YYYY-MM-DD`).
    #[serde(default = "default_format")]
    pub format: String,
    /// Template name or path; empty = none.
    #[serde(default)]
    pub template: String,
    /// Where the settings came from: `app`, `obsidian` or `default` (not stored).
    #[serde(default, skip_deserializing)]
    pub source: String,
}

fn default_folder() -> String {
    "daily".into()
}
fn default_format() -> String {
    "YYYY-MM-DD".into()
}

impl Default for DailyConfig {
    fn default() -> Self {
        Self { folder: default_folder(), format: default_format(), template: String::new(), source: "default".into() }
    }
}

fn own_config_path(vault: &Vault) -> std::path::PathBuf {
    vault.root().join(META_DIR).join("daily-notes.json")
}

pub fn daily_config(vault: &Vault) -> DailyConfig {
    let read = |p: std::path::PathBuf| std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
    if let Some(v) = read(own_config_path(vault)) {
        if let Ok(mut c) = serde_json::from_value::<DailyConfig>(v) {
            c.source = "app".into();
            return normalized(c);
        }
    }
    if let Some(v) = read(vault.root().join(".obsidian/daily-notes.json")) {
        let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
        return normalized(DailyConfig {
            // Obsidian's default folder is the vault root.
            folder: s("folder").unwrap_or_default(),
            format: s("format").filter(|f| !f.trim().is_empty()).unwrap_or_else(default_format),
            template: s("template").unwrap_or_default(),
            source: "obsidian".into(),
        });
    }
    DailyConfig::default()
}

fn normalized(mut c: DailyConfig) -> DailyConfig {
    c.folder = c.folder.trim().trim_matches('/').to_string();
    c.format = c.format.trim().trim_end_matches(".md").to_string();
    if c.format.is_empty() {
        c.format = default_format();
    }
    c.template = c.template.trim().to_string();
    c
}

/// Store the settings in `.unboundslate/daily-notes.json` (Obsidian's file is never written).
pub fn save_daily_config(vault: &Vault, config: &DailyConfig) -> CoreResult<DailyConfig> {
    let c = normalized(config.clone());
    let probe = daily_path(&c, NaiveDate::from_ymd_opt(2026, 1, 2).unwrap_or_default());
    validate_rel(&probe)?;
    let _guard = vault.write_lock()?; // --- data safety ---
    let path = own_config_path(vault);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let stored = serde_json::json!({ "folder": c.folder, "format": c.format, "template": c.template });
    let tmp = super::writelock::temp_path(&path);
    std::fs::write(&tmp, serde_json::to_string_pretty(&stored)?)?;
    super::platform::replace_file(&tmp, &path)?; // --- windows ---
    Ok(DailyConfig { source: "app".into(), ..c })
}

fn validate_rel(rel: &str) -> CoreResult<()> {
    if rel.split('/').any(|p| p.is_empty() || p == "." || p == ".." || p.starts_with('.')) {
        return Err(CoreError::Invalid(format!("`{rel}` is not a usable daily note path (check folder and format)")));
    }
    Ok(())
}

/// Vault-relative path of the daily note of `date`.
pub fn daily_path(c: &DailyConfig, date: NaiveDate) -> String {
    let name = moment_format(date.and_time(NaiveTime::MIN), &c.format);
    if c.folder.is_empty() {
        format!("{name}.md")
    } else {
        format!("{}/{name}.md", c.folder)
    }
}

/// A daily note and its neighbours.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DailyNote {
    pub date: String,
    pub path: String,
    pub exists: bool,
    /// Created by this call.
    pub created: bool,
    pub id: Option<String>,
    /// The closest earlier / later day that has a daily note (within a year).
    pub prev: Option<String>,
    pub next: Option<String>,
}

fn exists(vault: &Vault, rel: &str) -> bool {
    vault.abs_path(rel).map(|p| p.is_file()).unwrap_or(false)
}

fn neighbour(vault: &Vault, c: &DailyConfig, date: NaiveDate, step: i64) -> Option<String> {
    (1..=366).map(|i| date + Duration::days(i * step)).find(|d| exists(vault, &daily_path(c, *d))).map(|d| d.to_string())
}

/// The daily note of `date`; `create` writes it (from the template) when missing.
pub fn daily_note(vault: &Vault, date: NaiveDate, create: bool, now: NaiveDateTime) -> CoreResult<DailyNote> {
    let c = daily_config(vault);
    let rel = daily_path(&c, date);
    validate_rel(&rel)?;
    let mut created = false;
    if create && !exists(vault, &rel) {
        let _guard = vault.write_lock()?; // --- data safety --- check and create under one lock
        if !exists(vault, &rel) {
            let text = daily_text(vault, &c, &rel, date, now)?;
            vault.note_absent(&rel);
            let abs = vault.write_file(&rel, &text)?;
            vault.index_file(&abs)?;
            created = true;
        }
    }
    let present = exists(vault, &rel);
    let id = if present { vault.index.resolve(&rel).ok().flatten().map(|s| s.id) } else { None };
    Ok(DailyNote {
        date: date.to_string(),
        path: rel,
        exists: present,
        created,
        id,
        prev: neighbour(vault, &c, date, -1),
        next: neighbour(vault, &c, date, 1),
    })
}

/// Text of a new daily note: the template filled for that day, or empty
/// (like Obsidian without a template).
fn daily_text(vault: &Vault, c: &DailyConfig, rel: &str, date: NaiveDate, now: NaiveDateTime) -> CoreResult<String> {
    if c.template.is_empty() {
        return Ok(String::new());
    }
    let title = Path::new(rel).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let at = date.and_time(now.time());
    let templates = vault.list_templates()?;
    let wanted = c.template.trim_end_matches(".md").to_lowercase();
    let t = templates
        .iter()
        .find(|t| t.path.trim_end_matches(".md").to_lowercase() == wanted)
        .or_else(|| templates.iter().find(|t| t.title.to_lowercase() == wanted))
        .or_else(|| templates.iter().find(|t| t.path.trim_end_matches(".md").rsplit('/').next().is_some_and(|s| s.to_lowercase() == wanted)))
        .ok_or_else(|| CoreError::NotFound(format!("daily note template `{}`", c.template)))?;
    if t.node_type == "template" {
        // An UnboundSlate template (`type: template`): its filled body.
        return vault.template_body(&t.id, &title, None, None, at);
    }
    // An Obsidian template: copied with frontmatter, placeholders filled.
    let raw = std::fs::read_to_string(vault.abs_path(&t.path)?)?;
    let (text, _) = fill_obsidian(&fill(&raw, &placeholders(&title, None, None, at)), &title, at);
    Ok(drop_template_markers(&text))
}

/// The date of `path` when it is a daily note of the current settings.
pub fn daily_date_of(vault: &Vault, path: &str) -> Option<NaiveDate> {
    let c = daily_config(vault);
    let prefix = if c.folder.is_empty() { String::new() } else { format!("{}/", c.folder) };
    if !path.starts_with(&prefix) || !path.ends_with(".md") {
        return None;
    }
    let today = Local::now().date_naive();
    // Formats are arbitrary Moment patterns: compare against ±3 years of days.
    (-(3 * 366)..=(3 * 366)).map(|i| today + Duration::days(i)).find(|d| daily_path(&c, *d) == path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::demo;

    fn vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        (dir, v)
    }

    #[test]
    fn attachment_is_copied_fast_and_indexed() {
        let (_dir, v) = vault();
        // A 1600×1000 screenshot-sized PNG.
        let png = tiny_skia::Pixmap::new(1600, 1000).unwrap().encode_png().unwrap();
        let t = std::time::Instant::now();
        let a = save_attachment(&v, "Screenshot 2026-11-26 at 10.00.png", &png).unwrap();
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        eprintln!("attachment write: {ms:.2} ms ({} bytes)", png.len());
        let max = crate::core::test_time::limit(std::time::Duration::from_millis(300));
        assert!(t.elapsed() < max, "write took {ms} ms (limit {max:?})");
        assert_eq!(a.kind, "image");
        assert!(a.path.starts_with("assets/") && a.path.ends_with(".png"), "{}", a.path);
        assert_eq!(std::fs::read(v.root().join(&a.path)).unwrap(), png);
        // A second file of the same name gets a free name.
        let b = save_attachment(&v, "Screenshot 2026-11-26 at 10.00.png", &png).unwrap();
        assert_ne!(a.path, b.path);
        let id = index_attachment(&v, &a).unwrap();
        assert!(id.is_some());
        assert!(v.index.resolve(&a.path).unwrap().is_some());
    }

    #[test]
    fn other_files_are_stored_and_resolve_by_name() {
        let (_dir, v) = vault();
        let a = save_attachment(&v, "Offer v2.DOCX", b"PK\x03\x04").unwrap();
        assert_eq!(a.kind, "file");
        assert!(a.indexed && a.path.ends_with(".docx"));
        assert!(index_attachment(&v, &a).unwrap().is_some());
        assert_eq!(v.node_context(&a.path).unwrap().body, "");
        let pdf = save_attachment(&v, "rfp.pdf", &demo::sample_pdf()).unwrap();
        assert_eq!(pdf.kind, "pdf");
        assert!(save_attachment(&v, ".env", b"x").is_err());
        assert!(save_attachment(&v, "note.md", b"# x").is_err());
        assert!(save_attachment(&v, "../../escape.png", b"x").unwrap().path.starts_with("assets/"));
    }

    #[test]
    fn daily_note_paths_and_creation() {
        let (_dir, v) = vault();
        let day = NaiveDate::from_ymd_opt(2026, 11, 26).unwrap();
        let now = day.and_hms_opt(9, 30, 0).unwrap();
        let c = daily_config(&v);
        assert_eq!((c.folder.as_str(), c.format.as_str(), c.source.as_str()), ("daily", "YYYY-MM-DD", "default"));
        let n = daily_note(&v, day, false, now).unwrap();
        assert!(!n.exists && !n.created && n.path == "daily/2026-11-26.md");
        let n = daily_note(&v, day, true, now).unwrap();
        assert!(n.exists && n.created && n.id.is_some());
        assert_eq!(std::fs::read_to_string(v.root().join(&n.path)).unwrap(), "");
        // Opening again does not create or change it.
        assert!(!daily_note(&v, day, true, now).unwrap().created);
        let prev = NaiveDate::from_ymd_opt(2026, 11, 20).unwrap();
        daily_note(&v, prev, true, now).unwrap();
        let n = daily_note(&v, day, false, now).unwrap();
        assert_eq!(n.prev.as_deref(), Some("2026-11-20"));
        assert_eq!(daily_note(&v, prev, false, now).unwrap().next.as_deref(), Some("2026-11-26"));
        assert_eq!(daily_date_of(&v, "daily/2026-11-26.md"), Some(day));
        assert_eq!(daily_date_of(&v, "notes/2026-11-26.md"), None);
    }

    #[test]
    fn daily_settings_custom_format_and_template() {
        let (_dir, v) = vault();
        // Obsidian's settings are read when the app has none.
        std::fs::create_dir_all(v.root().join(".obsidian")).unwrap();
        std::fs::write(v.root().join(".obsidian/daily-notes.json"), r#"{"folder":"Journal/","format":"YYYY/MM/DD.MM.YYYY"}"#).unwrap();
        let c = daily_config(&v);
        assert_eq!((c.folder.as_str(), c.source.as_str()), ("Journal", "obsidian"));
        let day = NaiveDate::from_ymd_opt(2026, 3, 4).unwrap();
        assert_eq!(daily_path(&c, day), "Journal/2026/03/04.03.2026.md");
        // Our own settings win and never touch .obsidian.
        let saved = save_daily_config(&v, &DailyConfig { folder: "daily".into(), format: "YYYY-MM-DD".into(), template: "Meeting note".into(), source: String::new() }).unwrap();
        assert_eq!(saved.source, "app");
        assert_eq!(daily_config(&v).template, "Meeting note");
        assert!(std::fs::read_to_string(v.root().join(".obsidian/daily-notes.json")).unwrap().contains("Journal"));
        let n = daily_note(&v, day, true, day.and_hms_opt(8, 0, 0).unwrap()).unwrap();
        let text = std::fs::read_to_string(v.root().join(&n.path)).unwrap();
        assert!(!text.contains("{{"), "placeholders filled: {text}");
        assert!(save_daily_config(&v, &DailyConfig { folder: "../out".into(), ..DailyConfig::default() }).is_err());
    }
}
