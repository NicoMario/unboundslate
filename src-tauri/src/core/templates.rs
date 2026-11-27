//! Page templates. Two kinds are recognised:
//!
//! * UnboundSlate templates: notes with `type: template` whose body and
//!   frontmatter contain placeholders. The new page is written through the
//!   normal note path (`for:` gives its type, `folder:` its place).
//!
//!   ```yaml
//!   type: template
//!   title: Meeting note
//!   for: meeting                              # type of the new page
//!   folder: clients/{{client_slug}}/meetings  # where it goes
//!   ```
//!
//! * Obsidian templates (--- fidelity ---): notes in the vault's template
//!   folder (`.obsidian/templates.json`, the Templater plugin's folder, or
//!   any folder named like *Templates* / *Vorlagen*), and notes marked
//!   `status: template`. They are copied as they are, with Obsidian's
//!   `{{date}}`, `{{time}}`, `{{title}}`, `{{date:YYYY-MM-DD}}` and the basic
//!   Templater commands (`<% tp.file.title %>`, `<% tp.date.now("…") %>`)
//!   filled in. Templater scripts (`<%* … %>`) stay as they are.
//!
//! Placeholders of both kinds: `{{title}}`, `{{date}}`, `{{time}}`, `{{weekday}}`,
//! `{{tomorrow}}`, `{{week}}`, `{{client}}`, `{{client_slug}}`, `{{assignee}}`.

use std::collections::BTreeMap;

use chrono::{Datelike, Duration, NaiveDateTime, Timelike};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};

use super::agent::NoteInput;
use super::error::{CoreError, CoreResult};
use super::frontmatter::{self, Change};
use super::index::NodeSummary;
use super::markdown;
use super::vault::{slugify, Vault};

/// Values for the placeholders.
pub fn placeholders(title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> BTreeMap<&'static str, String> {
    let d = now.date();
    BTreeMap::from([
        ("title", title.to_string()),
        ("date", d.format("%Y-%m-%d").to_string()),
        ("time", now.format("%H:%M").to_string()),
        ("weekday", d.format("%A").to_string()),
        ("tomorrow", (d + chrono::Duration::days(1)).format("%Y-%m-%d").to_string()),
        ("week", format!("{}-W{:02}", d.iso_week().year(), d.iso_week().week())),
        ("client", client.unwrap_or("").to_string()),
        ("client_slug", client.map(slugify).unwrap_or_default()),
        ("assignee", assignee.unwrap_or("").to_string()),
    ])
}

pub fn fill(text: &str, values: &BTreeMap<&'static str, String>) -> String {
    let mut out = text.to_string();
    for (k, v) in values {
        out = out.replace(&format!("{{{{{k}}}}}"), v);
    }
    out
}

fn fill_json(v: &Value, values: &BTreeMap<&'static str, String>) -> Value {
    match v {
        Value::String(s) => Value::String(fill(s, values)),
        Value::Array(a) => Value::Array(a.iter().map(|x| fill_json(x, values)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), fill_json(x, values))).collect()),
        other => other.clone(),
    }
}

// --- fidelity --- Obsidian and Templater placeholders

/// Format a date with a Moment.js pattern (`YYYY-MM-DD`, `dddd, Do MMMM`, `HH:mm`),
/// as Obsidian's core templates and Templater do. `[text]` is literal.
pub fn moment_format(at: NaiveDateTime, pattern: &str) -> String {
    const TOKENS: &[&str] = &[
        "YYYY", "GGGG", "gggg", "MMMM", "MMM", "dddd", "ddd", "dd", "YY", "MM", "Do", "DD", "HH", "hh", "mm", "ss", "ww", "WW",
        "M", "D", "H", "h", "m", "s", "A", "a", "d", "E", "w", "W", "X", "Q",
    ];
    let mut out = String::new();
    let mut rest = pattern;
    'outer: while !rest.is_empty() {
        if let Some(lit) = rest.strip_prefix('[') {
            let end = lit.find(']').unwrap_or(lit.len());
            out.push_str(&lit[..end]);
            rest = lit.get(end + 1..).unwrap_or("");
            continue;
        }
        for t in TOKENS {
            if let Some(r) = rest.strip_prefix(t) {
                let d = at.date();
                let s = match *t {
                    "YYYY" => d.format("%Y").to_string(),
                    "GGGG" | "gggg" => d.iso_week().year().to_string(),
                    "YY" => d.format("%y").to_string(),
                    "MMMM" => d.format("%B").to_string(),
                    "MMM" => d.format("%b").to_string(),
                    "MM" => d.format("%m").to_string(),
                    "M" => d.month().to_string(),
                    "Do" => {
                        let n = d.day();
                        let suffix = match (n % 10, n % 100) {
                            (1, x) if x != 11 => "st",
                            (2, x) if x != 12 => "nd",
                            (3, x) if x != 13 => "rd",
                            _ => "th",
                        };
                        format!("{n}{suffix}")
                    }
                    "DD" => d.format("%d").to_string(),
                    "D" => d.day().to_string(),
                    "dddd" => d.format("%A").to_string(),
                    "ddd" => d.format("%a").to_string(),
                    "dd" => d.format("%a").to_string().chars().take(2).collect(),
                    "d" => d.weekday().num_days_from_sunday().to_string(),
                    "E" => d.weekday().number_from_monday().to_string(),
                    "HH" => at.format("%H").to_string(),
                    "H" => at.hour().to_string(),
                    "hh" => at.format("%I").to_string(),
                    "h" => at.format("%-I").to_string(),
                    "mm" => at.format("%M").to_string(),
                    "m" => at.minute().to_string(),
                    "ss" => at.format("%S").to_string(),
                    "s" => at.second().to_string(),
                    "A" => at.format("%p").to_string(),
                    "a" => at.format("%p").to_string().to_lowercase(),
                    "ww" | "WW" => format!("{:02}", d.iso_week().week()),
                    "w" | "W" => d.iso_week().week().to_string(),
                    "X" => at.and_utc().timestamp().to_string(),
                    "Q" => d.month().div_ceil(3).to_string(),
                    _ => String::new(),
                };
                out.push_str(&s);
                rest = r;
                continue 'outer;
            }
        }
        let c = rest.chars().next().expect("non-empty");
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }
    out
}

static CORE_DATE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{\{\s*(date|time)\s*(?::([^}]*))?\}\}").expect("valid regex"));
static CORE_TITLE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{\{\s*title\s*\}\}").expect("valid regex"));
static TP_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"<%[-_]?\s*(.*?)\s*[-_]?%>").expect("valid regex"));
static TP_CALL_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"^tp\.(date\.now|date\.today|date\.tomorrow|date\.yesterday|file\.creation_date|file\.last_modified_date|file\.title)\s*(?:\(\s*(?:["']([^"']*)["'])?\s*(?:,\s*(-?\d+)\s*)?\))?$"#)
        .expect("valid regex")
});

/// Fill Obsidian core-template and basic Templater placeholders. Returns the
/// text and the Templater commands that were left as they are.
pub fn fill_obsidian(text: &str, title: &str, now: NaiveDateTime) -> (String, Vec<String>) {
    let out = CORE_TITLE_RE.replace_all(text, title.replace('$', "$$").as_str()).into_owned();
    let out = CORE_DATE_RE
        .replace_all(&out, |c: &regex::Captures| {
            let pattern = c.get(2).map(|m| m.as_str().trim()).filter(|p| !p.is_empty());
            match (&c[1], pattern) {
                ("date", None) => moment_format(now, "YYYY-MM-DD"),
                (_, None) => moment_format(now, "HH:mm"),
                (_, Some(p)) => moment_format(now, p),
            }
        })
        .into_owned();
    let mut left = Vec::new();
    let out = TP_RE
        .replace_all(&out, |c: &regex::Captures| {
            let cmd = c[1].trim();
            if c[0].starts_with("<%*") {
                left.push(c[0].to_string());
                return c[0].to_string();
            }
            let Some(m) = TP_CALL_RE.captures(cmd) else {
                left.push(c[0].to_string());
                return c[0].to_string();
            };
            let pattern = m.get(2).map(|p| p.as_str()).filter(|p| !p.is_empty()).unwrap_or("YYYY-MM-DD");
            let offset = m.get(3).and_then(|o| o.as_str().parse::<i64>().ok()).unwrap_or(0);
            match &m[1] {
                "file.title" => title.to_string(),
                "date.tomorrow" => moment_format(now + Duration::days(1), pattern),
                "date.yesterday" => moment_format(now - Duration::days(1), pattern),
                "file.creation_date" | "file.last_modified_date" => moment_format(now, m.get(2).map(|p| p.as_str()).unwrap_or("YYYY-MM-DD HH:mm")),
                _ => moment_format(now + Duration::days(offset), pattern),
            }
        })
        .into_owned();
    (out, left)
}

/// Obsidian settings this module reads (never writes).
fn obsidian_json(vault: &Vault, rel: &str) -> Option<Value> {
    let text = std::fs::read_to_string(vault.root().join(".obsidian").join(rel)).ok()?;
    serde_json::from_str(&text).ok()
}

/// Template folders configured in Obsidian (core Templates and Templater).
pub fn configured_template_folders(vault: &Vault) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(f) = obsidian_json(vault, "templates.json").and_then(|v| v.get("folder").and_then(Value::as_str).map(str::to_string)) {
        out.push(f);
    }
    if let Some(f) = obsidian_json(vault, "plugins/templater-obsidian/data.json")
        .and_then(|v| v.get("templates_folder").and_then(Value::as_str).map(str::to_string))
    {
        out.push(f);
    }
    out.into_iter().map(|f| f.trim_matches('/').to_string()).filter(|f| !f.is_empty()).collect()
}

fn is_template_folder_name(segment: &str) -> bool {
    let s = markdown::link_key(segment);
    s.contains("template") || s.contains("vorlage")
}

/// How a note qualifies as a template (None: it is not one).
fn template_kind(s: &NodeSummary, fm: &Value, folders: &[String]) -> Option<TemplateKind> {
    if s.kind != "markdown" {
        return None;
    }
    if s.node_type == "template" {
        return Some(TemplateKind::Slate);
    }
    let key = markdown::link_key(&s.path);
    if folders.iter().any(|f| key.starts_with(&format!("{}/", markdown::link_key(f)))) {
        return Some(TemplateKind::Obsidian { root_folder: true });
    }
    let status = fm.get("status").and_then(Value::as_str).unwrap_or("");
    let mut dirs: Vec<&str> = s.path.split('/').collect();
    dirs.pop();
    let file_marked = markdown::note_stem(&s.path).to_lowercase().starts_with("_vorlage") || markdown::note_stem(&s.path).to_lowercase().starts_with("_template");
    match dirs.iter().position(|d| is_template_folder_name(d)) {
        Some(depth) => Some(TemplateKind::Obsidian { root_folder: depth == 0 }),
        None if status.eq_ignore_ascii_case("template") || file_marked => Some(TemplateKind::Obsidian { root_folder: false }),
        None => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TemplateKind {
    /// `type: template` with `for:` / `folder:` (written through the note path).
    Slate,
    /// An Obsidian template, copied as it is. `root_folder`: it lives in a
    /// template folder at the top of the vault (or the configured one).
    Obsidian { root_folder: bool },
}

/// A file name Obsidian accepts for a note title.
fn file_name_for(title: &str) -> String {
    let cleaned: String = title.chars().map(|c| if "\\/:*?\"<>|#^[]".contains(c) { ' ' } else { c }).collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let cleaned = super::platform::portable_stem(&cleaned, ""); // --- windows ---
    if cleaned.is_empty() {
        "Untitled".into()
    } else {
        cleaned
    }
}

impl Vault {
    fn templates_with_kind(&self) -> CoreResult<Vec<(NodeSummary, TemplateKind)>> {
        let folders = configured_template_folders(self);
        let mut out: Vec<(NodeSummary, TemplateKind)> = self
            .index
            .markdown_with_frontmatter()?
            .into_iter()
            .filter_map(|(s, fm)| template_kind(&s, &fm, &folders).map(|k| (s, k)))
            .collect();
        // Canonical templates first: UnboundSlate ones, then the top-level template folder, then shallow paths.
        out.sort_by_key(|(s, k)| {
            let rank = match k {
                TemplateKind::Slate => 0,
                TemplateKind::Obsidian { root_folder: true } => 1,
                TemplateKind::Obsidian { root_folder: false } => 2,
            };
            (rank, s.path.matches('/').count(), s.path.clone())
        });
        Ok(out)
    }

    /// Templates of this vault: `type: template` notes and Obsidian templates.
    pub fn list_templates(&self) -> CoreResult<Vec<NodeSummary>> {
        Ok(self.templates_with_kind()?.into_iter().map(|(s, _)| s).collect())
    }

    /// Find a template by id, path or name. When several templates share the
    /// name, one in a top-level template folder wins over copies deeper down;
    /// otherwise the reference is ambiguous.
    fn find_template(&self, reference: &str) -> CoreResult<(NodeSummary, TemplateKind)> {
        let all = self.templates_with_kind()?;
        let pick = |paths: &[String]| -> CoreResult<Option<(NodeSummary, TemplateKind)>> {
            let found: Vec<&(NodeSummary, TemplateKind)> = all.iter().filter(|(s, _)| paths.contains(&s.path)).collect();
            match found.len() {
                0 => Ok(None),
                1 => Ok(Some(found[0].clone())),
                _ => {
                    let canonical: Vec<&&(NodeSummary, TemplateKind)> =
                        found.iter().filter(|(_, k)| !matches!(k, TemplateKind::Obsidian { root_folder: false })).collect();
                    if canonical.len() == 1 {
                        return Ok(Some((**canonical[0]).clone()));
                    }
                    Err(CoreError::Ambiguous {
                        reference: reference.to_string(),
                        candidates: found.iter().map(|(s, _)| s.path.clone()).collect(),
                    })
                }
            }
        };
        match self.index.resolve(reference) {
            Ok(Some(s)) => match all.iter().find(|(t, _)| t.id == s.id) {
                Some(found) => Ok(found.clone()),
                None => Err(CoreError::Invalid(format!("“{}” is not a template", s.title))),
            },
            Ok(None) => Err(CoreError::NotFound(reference.to_string())),
            Err(CoreError::Ambiguous { candidates, .. }) => pick(&candidates)?.ok_or_else(|| CoreError::Ambiguous {
                reference: reference.to_string(),
                candidates,
            }),
            Err(e) => Err(e),
        }
    }

    /// Create a page from a template. Returns the new page.
    pub fn create_from_template(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<NodeSummary> {
        let _guard = self.write_lock()?; // --- data safety ---
        let (summary, kind) = self.find_template(template)?;
        if kind != TemplateKind::Slate {
            return self.create_from_obsidian_template(&summary, title, client, assignee, now);
        }
        let input = self.template_input(template, title, client, assignee, now)?;
        let (r, _) = self.write_note(&input)?;
        r.node.ok_or_else(|| CoreError::NotFound(template.to_string()))
    }

    // --- data safety ---
    /// Dry run of `create_from_template` (both template kinds): the path and
    /// the diff of the page it would create. Writes nothing.
    pub fn template_preview(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<Value> {
        let (summary, kind) = self.find_template(template)?;
        if kind != TemplateKind::Slate {
            let (rel, text) = self.obsidian_template_plan(&summary, title, client, assignee, now)?;
            return Ok(serde_json::json!({ "path": rel, "created": true, "dry_run": true, "diff": super::agent::line_diff("", &text) }));
        }
        let input = self.template_input(template, title, client, assignee, now)?;
        let (r, _) = self.write_note(&NoteInput { dry_run: true, ..input })?;
        Ok(serde_json::to_value(&r)?)
    }

    // --- data safety ---
    /// The `write_note` input that `create_from_template` runs for a
    /// UnboundSlate template (dry runs pass it with `dry_run: true`).
    pub fn template_input(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<NoteInput> {
        let (summary, _) = self.find_template(template)?;
        let (summary, node) = self.read_node(&summary.path)?;
        let title = if title.trim().is_empty() { node.frontmatter.title.clone() } else { title.trim().to_string() };
        // The title may itself use placeholders ("Weekly {{date}}"): fill it first.
        let title = fill(&title, &placeholders("", client, assignee, now));
        let values = placeholders(&title, client, assignee, now);
        let extra = &node.frontmatter.extra;
        let get = |k: &str| extra.get(k).and_then(|v| v.as_str()).map(|s| fill(s, &values));
        let kind = get("for").unwrap_or_else(|| "note".into());
        // A folder that needs the client is skipped when there is none (the type's default applies).
        let raw_folder = extra.get("folder").and_then(|v| v.as_str()).unwrap_or("");
        let folder = (!raw_folder.is_empty() && (client.is_some() || !raw_folder.contains("{{client")))
            .then(|| fill(raw_folder, &values).trim_matches('/').to_string())
            .filter(|f| !f.is_empty() && !f.contains("{{"));
        let mut fields = Map::new();
        for (k, v) in extra {
            if matches!(k.as_str(), "for" | "folder") {
                continue;
            }
            let json = serde_json::to_value(v)?;
            fields.insert(k.clone(), fill_json(&json, &values));
        }
        let fm = &node.frontmatter;
        let _ = summary;
        let input = NoteInput {
            title: Some(title),
            node_type: Some(kind),
            folder,
            client: client.map(str::to_string).or_else(|| fm.client.clone()),
            project: fm.project.clone(),
            status: fm.status.clone(),
            tags: (!fm.tags.is_empty()).then(|| fm.tags.clone()),
            fields: Some(fields),
            body: Some(fill(&node.body, &values)),
            ..Default::default()
        };
        Ok(input)
    }

    // --- fidelity ---
    /// Copy an Obsidian template: placeholders filled, its own `id:` and a
    /// `status: template` marker left out, named after the title like Obsidian
    /// does, in Obsidian's folder for new notes.
    fn create_from_obsidian_template(&self, template: &NodeSummary, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<NodeSummary> {
        let (rel, text) = self.obsidian_template_plan(template, title, client, assignee, now)?;
        let abs = self.write_file(&rel, &text)?;
        let id = self.index_file(&abs)?.ok_or_else(|| CoreError::NotFound(rel.clone()))?;
        self.index.get_summary(&id)?.ok_or(CoreError::NotFound(rel))
    }

    // --- data safety --- (split from the above so dry runs write nothing)
    fn obsidian_template_plan(&self, template: &NodeSummary, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<(String, String)> {
        let raw = self.current_text(&template.path)?.ok_or_else(|| CoreError::NotFound(template.path.clone()))?;
        let title = if title.trim().is_empty() { markdown::note_stem(&template.path) } else { title.trim().to_string() };
        let title = fill(&title, &placeholders("", client, assignee, now));
        let (text, _left) = fill_obsidian(&fill(&raw, &placeholders(&title, client, assignee, now)), &title, now);
        let text = drop_template_markers(&text);
        let folder = obsidian_json(self, "app.json")
            .filter(|v| v.get("newFileLocation").and_then(Value::as_str) == Some("folder"))
            .and_then(|v| v.get("newFileFolderPath").and_then(Value::as_str).map(|f| f.trim_matches('/').to_string()))
            .unwrap_or_default();
        let name = file_name_for(&title);
        let mut rel = String::new();
        for n in 0..1000 {
            let file = if n == 0 { format!("{name}.md") } else { format!("{name} {n}.md") };
            let candidate = if folder.is_empty() { file } else { format!("{folder}/{file}") };
            if !self.abs_path(&candidate)?.exists() {
                rel = candidate;
                break;
            }
        }
        if rel.is_empty() {
            return Err(CoreError::Invalid(format!("no free file name for `{title}`")));
        }
        self.writable_path(&rel)?;
        Ok((rel, text))
    }

    /// The body of a template with its placeholders filled, to insert into
    /// an existing page (`/template`). A leading `# {{title}}` heading is
    /// left out: the page already has its title.
    pub fn template_body(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<String> {
        let (summary, kind) = self.find_template(template)?;
        let (_, node) = self.read_node(&summary.path)?;
        let body = node.body.trim_start();
        let is_title_heading = |l: &str| l.starts_with("# ") && (l.contains("{{title}}") || l.contains("tp.file.title"));
        let body = match body.split_once('\n') {
            Some((first, rest)) if is_title_heading(first) => rest.trim_start_matches(['\n', '\r']),
            None if is_title_heading(body) => "",
            _ => body,
        };
        let filled = fill(body, &placeholders(title, client, assignee, now));
        let filled = if kind == TemplateKind::Slate { filled } else { fill_obsidian(&filled, title, now).0 };
        Ok(filled.trim_end().to_string() + "\n")
    }
}

/// Remove a copied template's own `id:` and a `status: template` marker.
pub(crate) fn drop_template_markers(text: &str) -> String {
    let sp = markdown::spans(text);
    let Some((a, b)) = sp.yaml else { return text.to_string() };
    let raw = &text[a..b];
    let (map, _) = frontmatter::parse_lenient(raw);
    let mut changes = Vec::new();
    if map.contains_key("id") {
        changes.push(Change::Remove("id".into()));
    }
    if map.get("status").and_then(serde_yaml::Value::as_str).is_some_and(|s| s.eq_ignore_ascii_case("template")) {
        changes.push(Change::Remove("status".into()));
    }
    if changes.is_empty() {
        return text.to_string();
    }
    match frontmatter::edit(raw, &changes, frontmatter::detect_eol(raw)) {
        Some((edited, _)) => format!("{}{}{}", &text[..a], edited, &text[b..]),
        None => text.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at() -> NaiveDateTime {
        chrono::NaiveDate::from_ymd_opt(2026, 11, 25).unwrap().and_hms_opt(9, 30, 0).unwrap()
    }

    #[test]
    fn meeting_template_fills_placeholders() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        assert!(v.list_templates().unwrap().iter().any(|t| t.title == "Meeting note"));
        let now = at();
        let n = v.create_from_template("Meeting note", "Acme weekly {{date}}", Some("Acme Corp"), Some("Alex"), now).unwrap();
        assert_eq!(n.title, "Acme weekly 2026-11-25");
        assert_eq!(n.node_type, "meeting");
        assert!(n.path.starts_with("clients/acme-corp/meetings/"), "{}", n.path);
        let text = std::fs::read_to_string(dir.path().join(&n.path)).unwrap();
        assert!(text.contains("Wednesday 2026-11-25, 09:30"), "{text}");
        assert!(!text.contains("{{"), "{text}");
        assert!(v.create_from_template("Architecture Workshop", "x", None, None, now).is_err());

        // `/template` inserts the filled body into an open page, without the title heading.
        let body = v.template_body("Meeting note", "Kickoff", Some("Acme Corp"), None, now).unwrap();
        assert!(body.starts_with("Wednesday 2026-11-25, 09:30 · Acme Corp\n\n## Attendees"), "{body}");
        assert!(!body.contains("{{") && !body.contains("# Kickoff"), "{body}");
        assert!(v.template_body("Welcome", "x", None, None, now).is_err());
    }

    #[test]
    fn moment_and_templater_placeholders() {
        let now = at();
        assert_eq!(moment_format(now, "YYYY-MM-DD HH:mm"), "2026-11-25 09:30");
        assert_eq!(moment_format(now, "dddd, Do MMMM [KW] ww"), "Wednesday, 25th November KW 48");
        let (out, left) = fill_obsidian(
            "a {{date}} b {{time}} c {{date:DD.MM.YYYY}} d {{title}} e <% tp.file.title %> f <% tp.date.now(\"YYYY\") %> g <% tp.date.now(\"YYYY-MM-DD\", 1) %> h <%* tR += 1 %>",
            "Plan",
            now,
        );
        assert_eq!(out, "a 2026-11-25 b 09:30 c 25.11.2026 d Plan e Plan f 2026 g 2026-11-26 h <%* tR += 1 %>");
        assert_eq!(left, vec!["<%* tR += 1 %>".to_string()]);
    }

    /// Synthetic Obsidian vault: a root template folder, a backup copy deeper
    /// down, a folder template marked `status: template`.
    #[test]
    fn obsidian_templates_are_recognised_and_copied() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("40 Vorlagen")).unwrap();
        std::fs::create_dir_all(root.join("Archiv/Sicherung/40 Vorlagen")).unwrap();
        std::fs::create_dir_all(root.join("Projekte/_Vorlage Projekt")).unwrap();
        let tpl = "---\ntype: meeting\ncustomer: # nur bei Kundenbezug\ndate: {{date}}\ncreated: {{date}}\n---\n\n# {{title}}\n\nAm {{date:DD.MM.YYYY}}\n";
        std::fs::write(root.join("40 Vorlagen/Besprechung.md"), tpl).unwrap();
        std::fs::write(root.join("Archiv/Sicherung/40 Vorlagen/Besprechung.md"), tpl).unwrap();
        std::fs::write(root.join("Projekte/_Vorlage Projekt/Steckbrief.md"), "---\nid: tpl-kunde\ntype: customer\nstatus: template\ncreated: {{date}}\n---\n# Kunde\n").unwrap();
        std::fs::write(root.join("Normal.md"), "# Normal\n").unwrap();
        let v = Vault::open_ephemeral(root).unwrap();
        v.full_scan().unwrap();
        let list: Vec<String> = v.list_templates().unwrap().into_iter().map(|t| t.path).collect();
        assert_eq!(list[0], "40 Vorlagen/Besprechung.md", "{list:?}");
        assert!(list.contains(&"Projekte/_Vorlage Projekt/Steckbrief.md".to_string()), "{list:?}");
        assert!(!list.contains(&"Normal.md".to_string()));

        // The root template folder wins over the backup copy with the same name.
        let n = v.create_from_template("Besprechung", "Abstimmung Ablage", None, None, at()).unwrap();
        assert_eq!(n.path, "Abstimmung Ablage.md");
        let text = std::fs::read_to_string(root.join(&n.path)).unwrap();
        assert_eq!(text, "---\ntype: meeting\ncustomer: # nur bei Kundenbezug\ndate: 2026-11-25\ncreated: 2026-11-25\n---\n\n# Abstimmung Ablage\n\nAm 25.11.2026\n");
        // A second copy gets Obsidian's " 1" suffix.
        let n2 = v.create_from_template("40 Vorlagen/Besprechung.md", "Abstimmung Ablage", None, None, at()).unwrap();
        assert_eq!(n2.path, "Abstimmung Ablage 1.md");

        // The folder template's id and `status: template` are not copied.
        let c = v.create_from_template("Steckbrief", "Kunde Muster", None, None, at()).unwrap();
        let text = std::fs::read_to_string(root.join(&c.path)).unwrap();
        assert_eq!(text, "---\ntype: customer\ncreated: 2026-11-25\n---\n# Kunde\n");
        assert_ne!(c.id, "tpl-kunde");
        let body = v.template_body("Besprechung", "X", None, None, at()).unwrap();
        assert_eq!(body, "Am 25.11.2026\n");
    }
}
