//! Vault conventions: the vault's own vocabulary mapped onto the core model.
//!
//! Real vaults rarely say `client:`. One says `customer:` or `kunde:`, keeps
//! every client below `Kunden/<name>/`, writes German status words and
//! tracks action items as `- [ ]` lines in ordinary notes. The mapping lives
//! in `.unboundslate/conventions.json` (one per vault, edited in Settings)
//! and is applied in exactly one place: when a note is indexed
//! ([`Conventions::apply`]). The files are never rewritten for it; the
//! derived client and status only exist in the index, so the core API
//! (`NodeSummary.client`, `ClientInfo`, `WorkItem`) stays the same.
//!
//! Without a conventions file everything behaves as before (the defaults
//! are the app's own conventions). [`Vault::detect_conventions`] scans the
//! vault and proposes a mapping with evidence; the UI shows it as a plan and
//! [`Vault::save_conventions`] applies it (and re-indexes the notes).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::Arc;

use chrono::NaiveDate;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::{CoreError, CoreResult};
use super::markdown;
use super::node::Frontmatter;
use super::vault::{slugify, Vault, META_DIR};

pub const FILE: &str = "conventions.json";

/// Where new notes go. `{client}` is the client name as written,
/// `{client-slug}` its slug; a pattern without a client part is used as is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Placement {
    /// Folder of a client's notes.
    pub client: String,
    /// Folder of a client's tasks.
    pub tasks: String,
    /// Folder of a client's meeting notes.
    pub meetings: String,
    /// Notes without a client.
    pub notes: String,
    /// Tasks without a client.
    pub tasks_no_client: String,
    /// Meetings without a client.
    pub meetings_no_client: String,
}

impl Default for Placement {
    fn default() -> Self {
        Self {
            client: "clients/{client-slug}/".into(),
            tasks: "clients/{client-slug}/tasks/".into(),
            meetings: "clients/{client-slug}/meetings/".into(),
            notes: "notes/".into(),
            tasks_no_client: "tasks/".into(),
            meetings_no_client: "meetings/".into(),
        }
    }
}

/// How file names of new notes are built.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FileNameStyle {
    /// `draft-offer.md` (the app's default).
    #[default]
    Slug,
    /// `Draft offer.md`: the title as written (Obsidian style).
    Title,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Conventions {
    pub version: u32,
    /// Frontmatter keys that name a note's client, first match wins.
    pub client_fields: Vec<String>,
    /// `type` values of the note that is a client (its profile or cockpit).
    pub client_types: Vec<String>,
    /// On such a client note: keys holding the client's name (else its title).
    pub client_name_fields: Vec<String>,
    /// Folder patterns with `{client}`: notes below belong to that client.
    pub client_folders: Vec<String>,
    /// Never derive anything from these paths (templates): a folder prefix
    /// (`40 Vorlagen/`) or `_*` for any folder or file that starts with `_`.
    pub ignore: Vec<String>,
    /// Values that mean "not filled in" (template placeholders).
    pub placeholders: Vec<String>,
    /// The vault's status words mapped to the core statuses
    /// (backlog, todo, in_progress, review, blocked, done, cancelled).
    pub statuses: BTreeMap<String, String>,
    /// Open `- [ ]` lines in ordinary notes count as tasks.
    pub checkbox_tasks: bool,
    /// Key under which new notes record their client (`client`, `customer`, …).
    pub write_client_field: String,
    pub placement: Placement,
    pub file_names: FileNameStyle,
    /// File name of new meeting notes, e.g. `{date} – {title}`; empty: like other notes.
    pub meeting_file_name: String,
}

impl Default for Conventions {
    fn default() -> Self {
        Self {
            version: 1,
            client_fields: vec!["client".into()],
            client_types: vec!["client".into()],
            client_name_fields: vec![],
            client_folders: vec![],
            ignore: vec![],
            placeholders: default_placeholders(),
            statuses: BTreeMap::new(),
            checkbox_tasks: false,
            write_client_field: "client".into(),
            placement: Placement::default(),
            file_names: FileNameStyle::Slug,
            meeting_file_name: String::new(),
        }
    }
}

fn default_placeholders() -> Vec<String> {
    vec!["REPLACE-ME".into(), "TODO".into(), "TBD".into(), "XXX".into()]
}

/// Core statuses a vault word can map to.
pub const CORE_STATUSES: &[&str] = &["backlog", "todo", "in_progress", "review", "blocked", "done", "cancelled"];

/// Status words (German and English) the detector knows, with their core status.
const STATUS_WORDS: &[(&str, &str)] = &[
    ("offen", "todo"),
    ("open", "todo"),
    ("geplant", "todo"),
    ("planned", "todo"),
    ("neu", "todo"),
    ("in arbeit", "in_progress"),
    ("in-arbeit", "in_progress"),
    ("in bearbeitung", "in_progress"),
    ("in-bearbeitung", "in_progress"),
    ("läuft", "in_progress"),
    ("laeuft", "in_progress"),
    ("doing", "in_progress"),
    ("wip", "in_progress"),
    ("started", "in_progress"),
    ("prüfung", "review"),
    ("pruefung", "review"),
    ("in prüfung", "review"),
    ("review", "review"),
    ("blockiert", "blocked"),
    ("wartet", "blocked"),
    ("waiting", "blocked"),
    ("erledigt", "done"),
    ("fertig", "done"),
    ("abgeschlossen", "done"),
    ("complete", "done"),
    ("completed", "done"),
    ("finished", "done"),
    ("durchgeführt", "done"),
    ("durchgefuehrt", "done"),
    ("archived", "done"),
    ("archiviert", "done"),
    ("abgebrochen", "cancelled"),
    ("verworfen", "cancelled"),
    ("rejected", "cancelled"),
    ("abgelehnt", "cancelled"),
];

/// Frontmatter keys that commonly name a client.
const CLIENT_FIELD_CANDIDATES: &[&str] = &["client", "customer", "kunde", "klient", "mandant", "account", "company", "firma", "auftraggeber"];
const CLIENT_NAME_FIELD_CANDIDATES: &[&str] = &["customer_name", "client_name", "kunde_name", "kundenname", "name", "company_name", "firmenname"];
const CLIENT_TYPE_CANDIDATES: &[&str] = &["client", "customer", "kunde", "klient", "mandant", "account"];

static CLIENT_ROOT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(?:[0-9]+[\s._-]*)?(kunden|clients?|customers?|klienten|mandanten|accounts)$").expect("regex"));
static TASK_DIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(aufgaben|tasks?|todos?|maßnahmen|massnahmen)").expect("regex"));
static MEETING_DIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(meetings?|besprechung|protokoll|termine)").expect("regex"));
static INBOX_DIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(?:[0-9]+[\s._-]*)?(inbox|eingang|posteingang)$").expect("regex"));
static TEMPLATE_DIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(?:[0-9]+[\s._-]*)?(vorlagen|templates?)$").expect("regex"));
static DATED_NAME: Lazy<Regex> = Lazy::new(|| Regex::new(r"^([0-9]{4}-[0-9]{2}-[0-9]{2})(\s+[–—-]\s+|\s+|_|-)\S").expect("regex"));

/// A frontmatter value as plain text: strings, numbers and `[[links]]` (first of a list).
fn value_text(v: &Value) -> Option<String> {
    let s = match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Array(a) => return a.iter().find_map(value_text),
        _ => return None,
    };
    let s = s.trim();
    let s = s.strip_prefix("[[").and_then(|x| x.strip_suffix("]]")).unwrap_or(s);
    let s = s.split('|').next().unwrap_or(s).trim();
    (!s.is_empty()).then(|| s.to_string())
}

fn yaml_text(v: &serde_yaml::Value) -> Option<String> {
    value_text(&serde_json::to_value(v).ok()?)
}

impl Conventions {
    /// The conventions file of a vault, or the defaults.
    pub fn load(root: &Path) -> Conventions {
        let path = root.join(META_DIR).join(FILE);
        match std::fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<Conventions>(&text) {
                Ok(c) => c.normalized(),
                Err(e) => {
                    tracing::warn!("{}: {e}; using the default conventions", path.display());
                    Conventions::default()
                }
            },
            Err(_) => Conventions::default(),
        }
    }

    /// Whether the vault has a conventions file.
    pub fn exists(root: &Path) -> bool {
        root.join(META_DIR).join(FILE).is_file()
    }

    /// Trimmed, deduplicated, `client` always last among the client fields.
    pub fn normalized(mut self) -> Conventions {
        let clean = |v: &mut Vec<String>, lower: bool| {
            let mut seen = BTreeSet::new();
            v.retain_mut(|s| {
                *s = s.trim().to_string();
                if lower {
                    *s = s.to_lowercase();
                }
                !s.is_empty() && seen.insert(s.clone())
            });
        };
        clean(&mut self.client_fields, false);
        clean(&mut self.client_types, true);
        clean(&mut self.client_name_fields, false);
        clean(&mut self.client_folders, false);
        clean(&mut self.ignore, false);
        clean(&mut self.placeholders, false);
        if !self.client_fields.iter().any(|f| f == "client") {
            self.client_fields.push("client".into());
        }
        for f in &mut self.client_folders {
            if !f.ends_with('/') {
                f.push('/');
            }
        }
        self.statuses = self
            .statuses
            .into_iter()
            .map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_lowercase()))
            .filter(|(k, v)| !k.is_empty() && CORE_STATUSES.contains(&v.as_str()))
            .collect();
        if self.write_client_field.trim().is_empty() {
            self.write_client_field = "client".into();
        }
        self
    }

    pub fn validate(&self) -> CoreResult<()> {
        for f in &self.client_folders {
            if f.matches("{client}").count() != 1 {
                return Err(CoreError::Invalid(format!("client folder `{f}` needs exactly one {{client}}")));
            }
        }
        for (k, v) in &self.statuses {
            if !CORE_STATUSES.contains(&v.as_str()) {
                return Err(CoreError::Invalid(format!("status `{k}` maps to `{v}`, which is not one of {}", CORE_STATUSES.join(", "))));
            }
        }
        let p = &self.placement;
        for pat in [&p.client, &p.tasks, &p.meetings, &p.notes, &p.tasks_no_client, &p.meetings_no_client] {
            if pat.split('/').any(|s| s == ".." || (s.starts_with('.') && s.len() > 1)) {
                return Err(CoreError::Invalid(format!("`{pat}` must stay inside the vault")));
            }
        }
        Ok(())
    }

    /// Paths that never count (templates).
    pub fn is_ignored(&self, path: &str) -> bool {
        self.ignore.iter().any(|rule| {
            if let Some(prefix) = rule.strip_suffix('*') {
                // `_*`: any folder or file name starting with the prefix.
                !prefix.is_empty() && path.split('/').any(|seg| seg.starts_with(prefix))
            } else {
                let rule = rule.trim_start_matches('/');
                path.starts_with(rule) && (rule.ends_with('/') || path.len() == rule.len() || path[rule.len()..].starts_with('/'))
            }
        })
    }

    pub fn is_placeholder(&self, value: &str) -> bool {
        let v = value.trim();
        v.is_empty() || v.contains("{{") || v.contains("<%") || self.placeholders.iter().any(|p| p.eq_ignore_ascii_case(v))
    }

    /// The client a folder pattern assigns to `path`.
    pub fn client_from_path(&self, path: &str) -> Option<String> {
        for pat in &self.client_folders {
            let Some((before, after)) = pat.split_once("{client}") else { continue };
            let Some(rest) = path.strip_prefix(before) else { continue };
            let Some(end) = rest.find('/') else { continue };
            let name = &rest[..end];
            // `after` is "/" or "/sub/": the rest of the path must continue with it.
            let tail = &rest[end..];
            if !tail.starts_with(after.trim_end_matches('/')) || name.is_empty() || name.starts_with('_') || name.starts_with('.') {
                continue;
            }
            return Some(name.to_string());
        }
        None
    }

    /// The core status for a vault status word (unknown words pass through).
    pub fn status(&self, raw: &str) -> String {
        let key = raw.trim().to_lowercase();
        self.statuses.get(&key).cloned().unwrap_or_else(|| raw.trim().to_string())
    }

    /// Derive the client of a note from its fields, its type and its folder.
    /// `get` reads a frontmatter key as text.
    pub fn derive_client(&self, path: &str, node_type: &str, title: &str, get: &dyn Fn(&str) -> Option<String>) -> Option<String> {
        if self.is_ignored(path) {
            return None;
        }
        for f in &self.client_fields {
            if let Some(v) = get(f).filter(|v| !self.is_placeholder(v)) {
                return Some(v);
            }
        }
        if self.client_types.iter().any(|t| t.eq_ignore_ascii_case(node_type)) {
            for f in &self.client_name_fields {
                if let Some(v) = get(f).filter(|v| !self.is_placeholder(v)) {
                    return Some(v);
                }
            }
            if let Some(c) = self.client_from_path(path) {
                return Some(c);
            }
            return Some(title.to_string()).filter(|t| !self.is_placeholder(t));
        }
        self.client_from_path(path)
    }

    /// Apply the mapping to a parsed note before it is indexed. Only the
    /// index sees the result; the file is not touched.
    pub fn apply(&self, path: &str, fm: &mut Frontmatter) {
        let client = fm.client.clone();
        let extra = &fm.extra;
        let get = |k: &str| -> Option<String> {
            if k == "client" {
                return client.clone();
            }
            extra.get(k).and_then(yaml_text)
        };
        fm.client = self.derive_client(path, fm.node_type.as_str(), &fm.title, &get);
        if let Some(s) = fm.status.as_deref() {
            if !self.statuses.is_empty() {
                fm.status = Some(self.status(s));
            }
        }
    }

    /// Whether the conventions differ from the app defaults (shown as "custom" in Settings).
    pub fn is_default(&self) -> bool {
        *self == Conventions::default()
    }

    fn fill(&self, pattern: &str, client: Option<&str>) -> String {
        let c = client.unwrap_or_default();
        let out = pattern.replace("{client-slug}", &slugify(c)).replace("{client}", &file_safe(c));
        out.trim_matches('/').to_string()
    }

    /// Folder for a new note of `kind` (`task`, `meeting`, anything else = note).
    pub fn folder_for(&self, kind: &str, client: Option<&str>) -> String {
        let p = &self.placement;
        let client = client.filter(|c| !c.trim().is_empty());
        let pattern = match (kind, client.is_some()) {
            ("task", true) => &p.tasks,
            ("task", false) => &p.tasks_no_client,
            ("meeting", true) => &p.meetings,
            ("meeting", false) => &p.meetings_no_client,
            (_, true) => &p.client,
            (_, false) => &p.notes,
        };
        self.fill(pattern, client)
    }

    /// File stem (without `.md`) for a new note.
    pub fn file_stem(&self, kind: &str, title: &str, date: NaiveDate) -> String {
        let base = match self.file_names {
            FileNameStyle::Slug => slugify(title),
            FileNameStyle::Title => file_safe(title),
        };
        if kind == "meeting" && !self.meeting_file_name.trim().is_empty() {
            let d = date.format("%Y-%m-%d").to_string();
            let name = self
                .meeting_file_name
                .replace("{date}", &d)
                .replace("{slug}", &slugify(title))
                .replace("{title}", &file_safe(title));
            return file_safe(&name);
        }
        base
    }

    /// Set the client of a new note under the vault's own key.
    pub fn write_client(&self, fm: &mut Frontmatter, client: Option<&str>) {
        let Some(c) = client.filter(|c| !c.trim().is_empty()) else { return };
        if self.write_client_field == "client" {
            fm.client = Some(c.to_string());
        } else {
            fm.client = None;
            fm.extra.insert(self.write_client_field.clone(), serde_yaml::Value::String(c.to_string()));
        }
    }

    /// Plain-language description for agents (`get_schema` → `vault.conventions`).
    pub fn describe(&self, custom: bool) -> Value {
        let example = |kind: &str| {
            let folder = self.folder_for(kind, Some("<client>"));
            format!("{folder}/{}.md", self.file_stem(kind, "<Title>", NaiveDate::from_ymd_opt(2026, 1, 31).unwrap_or_default()))
        };
        serde_json::json!({
            "source": if custom { format!("{META_DIR}/{FILE} (confirmed by the user)") } else { "app defaults (no conventions file yet)".to_string() },
            "client_fields": self.client_fields,
            "write_client_field": self.write_client_field,
            "client_types": self.client_types,
            "client_folders": self.client_folders,
            "ignore": self.ignore,
            "placeholders": self.placeholders,
            "statuses": self.statuses,
            "checkbox_tasks": self.checkbox_tasks,
            "client notes": format!("{}/", self.folder_for("note", Some("<client>"))),
            "tasks": format!("{}/ or {}/", self.folder_for("task", Some("<client>")), self.folder_for("task", None)),
            "meetings": format!("{}/", self.folder_for("meeting", Some("<client>"))),
            "notes without client": format!("{}/", self.folder_for("note", None)),
            "file_names": match self.file_names { FileNameStyle::Slug => "slug (draft-offer.md)", FileNameStyle::Title => "the title as written (Draft offer.md)" },
            "examples": {"note": example("note"), "task": example("task"), "meeting": example("meeting")},
            "assets": "assets/",
            "rule": "Write new notes where these rules put them and record the client under write_client_field; the app derives clients from client_fields and client_folders when indexing."
        })
    }
}

/// A file name that keeps the title readable: no path separators or
/// characters macOS/Windows/Obsidian reject, NFC, at most 120 characters.
pub fn file_safe(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '#' | '^' | '[' | ']' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_start_matches('.').trim();
    let short: String = trimmed.chars().take(120).collect();
    // --- windows --- no trailing dot or space, no reserved device name (`CON` → `CON_`)
    let short = super::platform::portable_stem(short.trim(), "");
    if short.is_empty() {
        "Untitled".into()
    } else {
        short
    }
}

/// One piece of evidence behind a proposal ("7 notes use `customer:`").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Evidence {
    pub field: String,
    pub text: String,
}

/// One field that would change, with before and after.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub field: String,
    pub before: Value,
    pub after: Value,
}

/// What the proposal does to the index (counted, nothing is written).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct Effect {
    pub clients_before: Vec<String>,
    pub clients_after: Vec<String>,
    pub notes_with_client_before: usize,
    pub notes_with_client_after: usize,
    /// Open `- [ ]` lines that become tasks.
    pub checkbox_tasks: usize,
    /// Notes those lines come from.
    pub checkbox_notes: usize,
    pub statuses_mapped: usize,
}

/// Detected conventions: the plan the user confirms.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Proposal {
    /// Whether the vault already has a conventions file.
    pub exists: bool,
    pub current: Conventions,
    pub proposed: Conventions,
    pub changes: Vec<Change>,
    pub evidence: Vec<Evidence>,
    pub effect: Effect,
    /// Example paths of new notes under the proposed rules.
    pub examples: BTreeMap<String, String>,
}

/// What the scan sees of one note.
struct Sample {
    path: String,
    node_type: String,
    title: String,
    status: Option<String>,
    fields: serde_json::Map<String, Value>,
    open_checkboxes: usize,
}

fn changes(a: &Conventions, b: &Conventions) -> Vec<Change> {
    let (va, vb) = (serde_json::to_value(a).unwrap_or_default(), serde_json::to_value(b).unwrap_or_default());
    let mut out = Vec::new();
    if let (Some(oa), Some(ob)) = (va.as_object(), vb.as_object()) {
        for (k, v) in ob {
            let before = oa.get(k).cloned().unwrap_or(Value::Null);
            if &before != v {
                out.push(Change { field: k.clone(), before, after: v.clone() });
            }
        }
    }
    out
}

fn top(counts: &HashMap<String, usize>) -> Option<(&String, &usize)> {
    counts.iter().max_by(|a, b| a.1.cmp(b.1).then(b.0.cmp(a.0)))
}

impl Vault {
    /// The vault's conventions (defaults without a file).
    pub fn conventions(&self) -> Arc<Conventions> {
        self.conventions.read().map(|c| c.clone()).unwrap_or_default()
    }

    /// Clients with their open work, checkbox tasks included (`ClientInfo.open_tasks`).
    pub fn clients(&self) -> CoreResult<Vec<super::index::ClientInfo>> {
        let mut clients = self.index.clients()?;
        if self.conventions().checkbox_tasks {
            let mut open: HashMap<String, u32> = HashMap::new();
            for b in self.checkbox_tasks(None)?.into_iter().filter(|b| !b.done) {
                if let Some(c) = b.summary.client {
                    *open.entry(c.to_lowercase()).or_default() += 1;
                }
            }
            for c in &mut clients {
                c.open_tasks += open.get(&c.name.to_lowercase()).copied().unwrap_or(0);
            }
        }
        Ok(clients)
    }

    /// Whether the user confirmed conventions for this vault.
    pub fn has_conventions(&self) -> bool {
        Conventions::exists(self.root())
    }

    fn samples(&self) -> CoreResult<Vec<Sample>> {
        let mut out = Vec::new();
        for path in self.index.all_paths()? {
            if !(path.ends_with(".md") || path.ends_with(".markdown")) {
                continue;
            }
            let Ok(abs) = self.abs_path(&path) else { continue };
            let Ok(text) = std::fs::read_to_string(&abs) else { continue };
            let stem = path.rsplit('/').next().unwrap_or(&path).trim_end_matches(".md").to_string();
            let (node_type, title, status, fields, body) = match markdown::parse_node(&text, &stem) {
                Ok(n) => {
                    let mut fields = serde_json::to_value(&n.frontmatter).ok().and_then(|v| v.as_object().cloned()).unwrap_or_default();
                    // `parse_node` fills a missing title and id; they are not conventions.
                    fields.remove("id");
                    (n.frontmatter.node_type.as_str().to_string(), n.frontmatter.title.clone(), n.frontmatter.status.clone(), fields, n.body)
                }
                Err(_) => ("note".into(), stem.clone(), None, Default::default(), markdown::split_frontmatter(&text).1.to_string()),
            };
            let open_checkboxes = markdown::extract_checkboxes(&body).iter().filter(|c| !c.done && !c.text.trim().is_empty()).count();
            out.push(Sample { path, node_type, title, status, fields, open_checkboxes });
        }
        Ok(out)
    }

    /// Scan frontmatter keys, types, statuses, folders and file names and
    /// propose conventions. Nothing is written.
    pub fn detect_conventions(&self) -> CoreResult<Proposal> {
        let current = (*self.conventions()).clone();
        let samples = self.samples()?;
        let mut p = Conventions::default();
        let mut evidence = Vec::new();

        // Templates and placeholders first: they must not count as evidence.
        let mut ignore: BTreeSet<String> = BTreeSet::new();
        let mut folders: BTreeMap<String, usize> = BTreeMap::new();
        for s in &samples {
            let parts: Vec<&str> = s.path.split('/').collect();
            for i in 1..parts.len() {
                *folders.entry(parts[..i].join("/")).or_default() += 1;
            }
        }
        for f in folders.keys() {
            let name = f.rsplit('/').next().unwrap_or(f);
            if TEMPLATE_DIR.is_match(name) && !folders.keys().any(|g| g != f && f.starts_with(&format!("{g}/")) && TEMPLATE_DIR.is_match(g.rsplit('/').next().unwrap_or(g))) {
                ignore.insert(format!("{f}/"));
            }
        }
        let underscore = samples.iter().filter(|s| s.path.split('/').any(|seg| seg.starts_with('_'))).count();
        if underscore > 0 {
            ignore.insert("_*".into());
        }
        p.ignore = ignore.into_iter().collect();
        if !p.ignore.is_empty() {
            evidence.push(Evidence {
                field: "ignore".into(),
                text: {
                    let shown: Vec<String> = p.ignore.iter().filter(|r| !r.trim_end_matches('/').contains('/')).map(|r| format!("`{r}`")).collect();
                    let more = p.ignore.len() - shown.len();
                    format!("Template folders are not counted: {}{}", shown.join(", "), if more > 0 { format!(" and {more} copies inside other folders") } else { String::new() })
                },
            });
        }
        let mut placeholders = default_placeholders();
        let caps = Regex::new(r"^[A-Z][A-Z0-9]*(?:[-_][A-Z0-9]+)+$").expect("regex");
        for s in samples.iter().filter(|s| p.is_ignored(&s.path) || s.node_type == "template") {
            for k in CLIENT_FIELD_CANDIDATES.iter().chain(CLIENT_NAME_FIELD_CANDIDATES) {
                if let Some(v) = s.fields.get(*k).and_then(value_text) {
                    if caps.is_match(&v) && !placeholders.contains(&v) {
                        placeholders.push(v);
                    }
                }
            }
        }
        p.placeholders = placeholders;
        let counted: Vec<&Sample> = samples.iter().filter(|s| !p.is_ignored(&s.path) && s.node_type != "template").collect();

        // Client fields.
        let mut field_counts: HashMap<String, usize> = HashMap::new();
        let mut field_values: HashMap<String, BTreeSet<String>> = HashMap::new();
        for s in &counted {
            for k in CLIENT_FIELD_CANDIDATES {
                if let Some(v) = s.fields.get(*k).and_then(value_text).filter(|v| !p.is_placeholder(v)) {
                    *field_counts.entry(k.to_string()).or_default() += 1;
                    field_values.entry(k.to_string()).or_default().insert(v);
                }
            }
        }
        let mut fields: Vec<(String, usize)> = field_counts.into_iter().collect();
        fields.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        p.client_fields = fields.iter().map(|(k, _)| k.clone()).collect();
        for (k, n) in &fields {
            let vals: Vec<String> = field_values[k].iter().take(4).cloned().collect();
            evidence.push(Evidence { field: "client_fields".into(), text: format!("{n} notes name a client in `{k}:` ({})", vals.join(", ")) });
        }
        if let Some((k, _)) = fields.first() {
            p.write_client_field = k.clone();
        }

        // Client note types and their name fields.
        let mut type_counts: HashMap<String, usize> = HashMap::new();
        let mut name_counts: HashMap<String, usize> = HashMap::new();
        for s in &counted {
            let t = s.node_type.to_lowercase();
            if CLIENT_TYPE_CANDIDATES.contains(&t.as_str()) {
                *type_counts.entry(t).or_default() += 1;
                for k in CLIENT_NAME_FIELD_CANDIDATES {
                    if s.fields.get(*k).and_then(value_text).is_some_and(|v| !p.is_placeholder(&v)) {
                        *name_counts.entry(k.to_string()).or_default() += 1;
                    }
                }
            }
        }
        let mut types: Vec<(String, usize)> = type_counts.into_iter().collect();
        types.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        p.client_types = types.iter().map(|(t, _)| t.clone()).collect();
        if !p.client_types.iter().any(|t| t == "client") {
            p.client_types.push("client".into());
        }
        for (t, n) in &types {
            evidence.push(Evidence { field: "client_types".into(), text: format!("{n} {} `type: {t}`", if *n == 1 { "note has" } else { "notes have" }) });
        }
        let mut names: Vec<(String, usize)> = name_counts.into_iter().collect();
        names.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        p.client_name_fields = names.into_iter().map(|(k, _)| k).collect();

        // Client folders: `<Kunden>/<name>/`.
        let mut roots: Vec<(String, Vec<String>)> = Vec::new();
        for f in folders.keys() {
            let name = f.rsplit('/').next().unwrap_or(f);
            if f.split('/').count() <= 3 && CLIENT_ROOT.is_match(name) && !p.is_ignored(&format!("{f}/x")) {
                let children: BTreeSet<String> = folders
                    .keys()
                    .filter_map(|g| g.strip_prefix(&format!("{f}/")))
                    .map(|rest| rest.split('/').next().unwrap_or(rest).to_string())
                    .filter(|c| !c.starts_with('_') && !c.starts_with('.'))
                    .collect();
                if !children.is_empty() {
                    roots.push((f.clone(), children.into_iter().collect()));
                }
            }
        }
        p.client_folders = roots.iter().map(|(f, _)| format!("{f}/{{client}}/")).collect();
        for (f, children) in &roots {
            evidence.push(Evidence {
                field: "client_folders".into(),
                text: format!("`{f}/` holds {} client {}: {}", children.len(), if children.len() == 1 { "folder" } else { "folders" }, children.iter().take(5).cloned().collect::<Vec<_>>().join(", ")),
            });
        }

        // Where new notes go, learned from the client folders.
        if let Some((root, children)) = roots.first() {
            let mut task_dirs: HashMap<String, usize> = HashMap::new();
            let mut meeting_dirs: HashMap<String, usize> = HashMap::new();
            for c in children {
                let prefix = format!("{root}/{c}/");
                for f in folders.keys().filter_map(|g| g.strip_prefix(&prefix)) {
                    if f.contains('/') {
                        continue;
                    }
                    if TASK_DIR.is_match(f) {
                        *task_dirs.entry(f.to_string()).or_default() += 1;
                    }
                    if MEETING_DIR.is_match(f) {
                        *meeting_dirs.entry(f.to_string()).or_default() += 1;
                    }
                }
            }
            p.placement.client = format!("{root}/{{client}}/");
            p.placement.tasks = top(&task_dirs).map_or_else(|| p.placement.client.clone(), |(d, _)| format!("{root}/{{client}}/{d}/"));
            p.placement.meetings = top(&meeting_dirs).map_or_else(|| p.placement.client.clone(), |(d, _)| format!("{root}/{{client}}/{d}/"));
            evidence.push(Evidence { field: "placement".into(), text: format!("New client tasks go to `{}`, meetings to `{}`", p.placement.tasks, p.placement.meetings) });
        }
        if let Some(inbox) = folders.keys().find(|f| !f.contains('/') && INBOX_DIR.is_match(f)) {
            p.placement.notes = format!("{inbox}/");
            p.placement.tasks_no_client = format!("{inbox}/");
            p.placement.meetings_no_client = format!("{inbox}/");
            evidence.push(Evidence { field: "placement".into(), text: format!("Notes without a client go to the inbox `{inbox}/`") });
        }

        // File names: human-readable titles or slugs.
        let stems: Vec<&str> = counted.iter().map(|s| s.path.rsplit('/').next().unwrap_or(&s.path).trim_end_matches(".md")).collect();
        let human = stems.iter().filter(|s| s.contains(' ') || s.chars().any(|c| c.is_uppercase())).count();
        if !stems.is_empty() && human * 2 > stems.len() {
            p.file_names = FileNameStyle::Title;
            evidence.push(Evidence { field: "file_names".into(), text: format!("{human} of {} file names are written like titles, not slugs", stems.len()) });
        }
        let mut dated: HashMap<String, usize> = HashMap::new();
        for s in &stems {
            if let Some(c) = DATED_NAME.captures(s) {
                let sep = &c[2];
                let pattern = if sep.trim().is_empty() { "{date} {title}".to_string() } else if sep.contains('–') { "{date} – {title}".into() } else if sep.contains('—') { "{date} — {title}".into() } else if sep.contains(" - ") { "{date} - {title}".into() } else if sep == "_" { "{date}_{title}".into() } else { "{date}-{slug}".into() };
                *dated.entry(pattern).or_default() += 1;
            }
        }
        if let Some((pat, n)) = top(&dated) {
            p.meeting_file_name = pat.clone();
            evidence.push(Evidence { field: "meeting_file_name".into(), text: format!("{n} dated notes are named `{pat}`") });
        }

        // Status words.
        let mut seen: HashMap<String, usize> = HashMap::new();
        for s in &counted {
            if let Some(st) = &s.status {
                *seen.entry(st.trim().to_lowercase()).or_default() += 1;
            }
        }
        for (word, core) in STATUS_WORDS {
            if let Some(n) = seen.get(*word) {
                p.statuses.insert(word.to_string(), core.to_string());
                evidence.push(Evidence { field: "statuses".into(), text: format!("`status: {word}` ({n}) counts as {}", core.replace('_', " ")) });
            }
        }

        // Checkbox tasks.
        let boxes: Vec<&&Sample> = counted.iter().filter(|s| s.open_checkboxes > 0 && !super::work::WORK_TYPES.contains(&s.node_type.as_str())).collect();
        let open: usize = boxes.iter().map(|s| s.open_checkboxes).sum();
        if open > 0 {
            p.checkbox_tasks = true;
            evidence.push(Evidence { field: "checkbox_tasks".into(), text: format!("{open} open `- [ ]` items in {} notes become tasks", boxes.len()) });
        }
        let p = p.normalized();

        // Effect, counted on the same samples.
        let derive = |c: &Conventions, s: &Sample| {
            let get = |k: &str| s.fields.get(k).and_then(value_text);
            c.derive_client(&s.path, &s.node_type, &s.title, &get)
        };
        let clients = |c: &Conventions| {
            let mut names: BTreeMap<String, String> = BTreeMap::new();
            let mut notes = 0;
            for s in &samples {
                if let Some(n) = derive(c, s) {
                    notes += 1;
                    names.entry(n.to_lowercase()).or_insert(n);
                }
            }
            (names.into_values().collect::<Vec<_>>(), notes)
        };
        let (before, nb) = clients(&current);
        let (after, na) = clients(&p);
        let effect = Effect {
            clients_before: before,
            clients_after: after,
            notes_with_client_before: nb,
            notes_with_client_after: na,
            checkbox_tasks: if p.checkbox_tasks { open } else { 0 },
            checkbox_notes: if p.checkbox_tasks { boxes.len() } else { 0 },
            statuses_mapped: counted.iter().filter(|s| s.status.as_deref().is_some_and(|st| p.statuses.contains_key(&st.trim().to_lowercase()))).count(),
        };
        let today = chrono::Local::now().date_naive();
        let mut examples = BTreeMap::new();
        let client = effect.clients_after.first().cloned();
        for kind in ["task", "meeting", "note"] {
            let folder = p.folder_for(kind, client.as_deref());
            let title = match kind {
                "task" => "Angebot nachfassen",
                "meeting" => "Abstimmung",
                _ => "Neue Notiz",
            };
            examples.insert(kind.to_string(), format!("{folder}/{}.md", p.file_stem(kind, title, today)));
        }
        Ok(Proposal { exists: self.has_conventions(), changes: changes(&current, &p), current, proposed: p, evidence, effect, examples })
    }

    /// Write `.unboundslate/conventions.json` and re-index every note so
    /// the mapping takes effect. Returns the stored conventions.
    pub fn save_conventions(&self, conventions: Conventions) -> CoreResult<Conventions> {
        let c = conventions.normalized();
        c.validate()?;
        let meta = self.root().join(META_DIR);
        std::fs::create_dir_all(&meta)?;
        let path = meta.join(FILE);
        let tmp = meta.join(format!(".{FILE}.tmp-{}", std::process::id()));
        std::fs::write(&tmp, serde_json::to_string_pretty(&c)? + "\n")?;
        super::platform::replace_file(&tmp, &path)?; // --- windows ---
        // `.unboundslate/` is ignored as derived data; the conventions are not derived.
        let gi = meta.join(".gitignore");
        if let Ok(text) = std::fs::read_to_string(&gi) {
            if !text.contains("!conventions.json") {
                let _ = std::fs::write(&gi, format!("{}\n!conventions.json\n", text.trim_end()));
            }
        }
        self.set_conventions(c.clone());
        self.reindex_markdown()?;
        Ok(c)
    }

    /// Replace the conventions in memory (no file, no re-index).
    pub fn set_conventions(&self, c: Conventions) {
        if let Ok(mut w) = self.conventions.write() {
            *w = Arc::new(c);
        }
    }

    /// Re-index every Markdown note (after the conventions changed).
    pub fn reindex_markdown(&self) -> CoreResult<super::vault::ScanReport> {
        self.index.invalidate_markdown()?;
        self.full_scan()
    }

    /// A free path for a new note: the folder and file name the vault's
    /// conventions give, numbered when taken (`Title 2.md`).
    pub fn conventional_path(&self, kind: &str, client: Option<&str>, title: &str, folder: Option<&str>) -> CoreResult<String> {
        let c = self.conventions();
        let folder = folder.map(|f| f.trim_matches('/').to_string()).unwrap_or_else(|| c.folder_for(kind, client));
        let stem = c.file_stem(kind, title, chrono::Local::now().date_naive());
        let slug = c.file_names == FileNameStyle::Slug && (kind != "meeting" || c.meeting_file_name.is_empty());
        for n in 0..1000 {
            let name = match (n, slug) {
                (0, _) => format!("{stem}.md"),
                (_, true) => format!("{stem}-{n}.md"),
                (_, false) => format!("{stem} {}.md", n + 1),
            };
            let rel = if folder.is_empty() { name } else { format!("{folder}/{name}") };
            if !self.abs_path(&rel)?.exists() {
                return Ok(rel);
            }
        }
        Err(CoreError::Invalid(format!("no free file name for `{title}`")))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn owner_like() -> Conventions {
        Conventions {
            client_fields: vec!["customer".into()],
            client_types: vec!["customer".into()],
            client_name_fields: vec!["customer_name".into()],
            client_folders: vec!["20 Clients/{client}/".into()],
            ignore: vec!["40 Templates/".into(), "_*".into()],
            statuses: [("erledigt".to_string(), "done".to_string())].into_iter().collect(),
            checkbox_tasks: true,
            write_client_field: "customer".into(),
            placement: Placement {
                client: "20 Clients/{client}/".into(),
                tasks: "20 Clients/{client}/06 Tasks/".into(),
                meetings: "20 Clients/{client}/05 Meetings/".into(),
                notes: "01 Inbox/".into(),
                tasks_no_client: "01 Inbox/".into(),
                meetings_no_client: "01 Inbox/".into(),
            },
            file_names: FileNameStyle::Title,
            meeting_file_name: "{date} – {title}".into(),
            ..Default::default()
        }
        .normalized()
    }

    #[test]
    fn derives_clients_from_fields_folders_and_types() {
        let c = owner_like();
        let none = |_: &str| None;
        assert_eq!(c.derive_client("20 Clients/Nordwind GmbH/02 Projects/a.md", "note", "a", &none).as_deref(), Some("Nordwind GmbH"));
        assert_eq!(c.derive_client("20 Clients/_TEMPLATE Client/00 Steckbrief.md", "customer", "00 Steckbrief", &none), None);
        assert_eq!(c.derive_client("40 Templates/Steckbrief.md", "customer", "Steckbrief", &|_| Some("Real".into())), None);
        let field = |k: &str| (k == "customer").then(|| "Kranich AG".to_string());
        assert_eq!(c.derive_client("01 Inbox/x.md", "note", "x", &field).as_deref(), Some("Kranich AG"));
        let placeholder = |k: &str| (k == "customer").then(|| "REPLACE-ME".to_string());
        assert_eq!(c.derive_client("01 Inbox/x.md", "note", "x", &placeholder), None);
        let name = |k: &str| (k == "customer_name").then(|| "Kranich AG".to_string());
        assert_eq!(c.derive_client("10 Company/steckbrief.md", "customer", "Steckbrief", &name).as_deref(), Some("Kranich AG"));
        // A nested pattern only matches when the rest of the path follows it.
        let nested = Conventions { client_folders: vec!["areas/{client}/work/".into()], ..Default::default() }.normalized();
        assert_eq!(nested.client_from_path("areas/Acme/work/x.md").as_deref(), Some("Acme"));
        assert_eq!(nested.client_from_path("areas/Acme/other/x.md"), None);
    }

    #[test]
    fn statuses_and_apply_touch_only_the_index_view() {
        let c = owner_like();
        let mut node = markdown::parse_node("---\ntype: project\nstatus: Erledigt\ncustomer: \"[[Kranich AG]]\"\n---\nBody\n", "P").unwrap();
        c.apply("10 Company/p.md", &mut node.frontmatter);
        assert_eq!(node.frontmatter.client.as_deref(), Some("Kranich AG"));
        assert_eq!(node.frontmatter.status.as_deref(), Some("done"));
        // Defaults: nothing changes for the app's own conventions.
        let mut demo = markdown::parse_node("---\ntitle: T\nclient: Acme Corp\nstatus: in_progress\n---\n", "T").unwrap();
        Conventions::default().apply("clients/acme/t.md", &mut demo.frontmatter);
        assert_eq!(demo.frontmatter.client.as_deref(), Some("Acme Corp"));
        assert_eq!(demo.frontmatter.status.as_deref(), Some("in_progress"));
    }

    #[test]
    fn new_note_paths_follow_the_rules() {
        let c = owner_like();
        let d = NaiveDate::from_ymd_opt(2026, 11, 27).unwrap();
        assert_eq!(c.folder_for("meeting", Some("Kranich AG")), "20 Clients/Kranich AG/05 Meetings");
        assert_eq!(c.file_stem("meeting", "Abstimmung Ablage", d), "2026-11-27 – Abstimmung Ablage");
        assert_eq!(c.folder_for("task", None), "01 Inbox");
        assert_eq!(c.file_stem("task", "Angebot: Phase 2/3?", d), "Angebot Phase 2 3");
        let def = Conventions::default();
        assert_eq!(def.folder_for("task", Some("Acme Corp")), "clients/acme-corp/tasks");
        assert_eq!(def.file_stem("task", "Draft offer", d), "draft-offer");
        let mut fm = Frontmatter::new("T", super::super::node::NodeType::Task);
        c.write_client(&mut fm, Some("Kranich AG"));
        assert!(fm.client.is_none());
        assert_eq!(fm.extra.get("customer").and_then(|v| v.as_str()), Some("Kranich AG"));
        assert!(c.validate().is_ok());
        assert!(Conventions { client_folders: vec!["x/".into()], ..Default::default() }.validate().is_err());
    }

    /// A synthetic vault with typical German consulting conventions.
    pub(crate) fn write_owner_like_vault(root: &Path) {
        let files: &[(&str, &str)] = &[
            ("01 Inbox/Idee.md", "---\ntype: note\nstatus: draft\n---\n# Idee\n"),
            ("20 Clients/Nordwind GmbH/00 Steckbrief.md", "---\ntype: customer\ncustomer_id: nordwind\ncustomer_name: Nordwind GmbH\nstatus: active\n---\n# Steckbrief\n\n- [ ] Vertrag gegenzeichnen 📅 2026-12-01\n- [x] Kickoff\n"),
            ("20 Clients/Nordwind GmbH/05 Meetings/2026-11-20 – Kickoff.md", "---\ntype: meeting\ncustomer: Nordwind GmbH\nstatus: erledigt\n---\n# Kickoff\n\n- [ ] Zugang zum NAS klären (due: 2026-11-28) ⏫\n- [ ] Protokoll verschicken #intern\n"),
            ("20 Clients/Nordwind GmbH/06 Tasks/00 Overview.md", "---\ntype: index\ncustomer: Nordwind GmbH\n---\n# Tasks\n\n- [ ] \n"),
            ("20 Clients/Kranich AG/00 Steckbrief.md", "---\ntype: customer\ncustomer_name: Kranich AG\n---\n# Steckbrief\n"),
            ("20 Clients/_TEMPLATE Client/00 Steckbrief.md", "---\ntype: customer\ncustomer_name: REPLACE-ME\n---\n- [ ] Template item\n"),
            ("40 Templates/Meeting.md", "---\ntype: template\ncustomer: REPLACE-ME\n---\n- [ ] Agenda\n"),
            ("10 Company/Strategy Paper.md", "---\ntype: note\nstatus: active\n---\n# Strategy\n"),
        ];
        for (p, t) in files {
            let abs = root.join(p);
            std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
            std::fs::write(abs, t).unwrap();
        }
    }

    #[test]
    fn detects_the_owner_like_conventions_and_applies_them() {
        let dir = tempfile::tempdir().unwrap();
        write_owner_like_vault(dir.path());
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        assert!(v.index.clients().unwrap().is_empty(), "no clients before the conventions");
        let p = v.detect_conventions().unwrap();
        assert!(!p.exists);
        assert_eq!(p.proposed.client_fields, vec!["customer".to_string(), "client".into()]);
        assert!(p.proposed.client_types.contains(&"customer".to_string()));
        assert_eq!(p.proposed.client_folders, vec!["20 Clients/{client}/".to_string()]);
        assert!(p.proposed.ignore.contains(&"40 Templates/".to_string()) && p.proposed.ignore.contains(&"_*".to_string()));
        assert_eq!(p.proposed.placement.tasks, "20 Clients/{client}/06 Tasks/");
        assert_eq!(p.proposed.placement.meetings, "20 Clients/{client}/05 Meetings/");
        assert_eq!(p.proposed.placement.notes, "01 Inbox/");
        assert_eq!(p.proposed.file_names, FileNameStyle::Title);
        assert_eq!(p.proposed.meeting_file_name, "{date} – {title}");
        assert_eq!(p.proposed.statuses.get("erledigt").map(String::as_str), Some("done"));
        assert!(p.proposed.checkbox_tasks);
        assert_eq!(p.effect.clients_after, vec!["Kranich AG".to_string(), "Nordwind GmbH".into()]);
        assert_eq!(p.effect.checkbox_tasks, 3, "{:?}", p.effect);
        assert!(p.effect.clients_before.is_empty());
        assert!(!p.changes.is_empty() && !p.evidence.is_empty());

        // Apply: index only, files untouched.
        let before: Vec<String> = ["20 Clients/Nordwind GmbH/00 Steckbrief.md", "40 Templates/Meeting.md"].iter().map(|f| std::fs::read_to_string(dir.path().join(f)).unwrap()).collect();
        v.save_conventions(p.proposed.clone()).unwrap();
        let names: Vec<String> = v.index.clients().unwrap().into_iter().map(|c| c.name).collect();
        assert_eq!(names, vec!["Kranich AG".to_string(), "Nordwind GmbH".into()]);
        let after: Vec<String> = ["20 Clients/Nordwind GmbH/00 Steckbrief.md", "40 Templates/Meeting.md"].iter().map(|f| std::fs::read_to_string(dir.path().join(f)).unwrap()).collect();
        assert_eq!(before, after);
        assert!(Conventions::exists(dir.path()));
        assert_eq!(Conventions::load(dir.path()), v.conventions().as_ref().clone());

        // New notes follow the rules.
        let path = v.conventional_path("meeting", Some("Nordwind GmbH"), "Abstimmung", None).unwrap();
        assert!(path.starts_with("20 Clients/Nordwind GmbH/05 Meetings/") && path.ends_with(" – Abstimmung.md"), "{path}");
        assert_eq!(v.conventional_path("note", None, "Strategy Paper", Some("10 Company")).unwrap(), "10 Company/Strategy Paper 2.md");
    }
}
