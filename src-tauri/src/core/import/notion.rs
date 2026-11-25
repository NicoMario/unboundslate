//! Notion importer: a workspace or page export as "Markdown & CSV"
//! (Settings → Export, or ••• → Export on a page), as the `.zip` Notion
//! sends (also nested `Part-N.zip` files) or as the unzipped folder.
//!
//! * Pages → notes. The 32-character ids Notion appends to file and folder
//!   names are removed; the folder tree is kept (a page's sub-pages sit in
//!   the folder named like it).
//! * Links between pages (`[Text](Other%20Page%20<id>.md)`) → `[[path|Text]]`
//!   wikilinks; links to a database CSV → its database note.
//! * Databases (`Name <id>.csv`, preferring `_all.csv`, plus the folder of
//!   row pages) → a `type: database` note with properties inferred from the
//!   columns (select, multi-select, date, number, checkbox, URL, email,
//!   person, relation, text) and one note per row with the values in its
//!   frontmatter; the row page's body is kept and its property lines removed.
//! * Images and other files → `assets/notion/…`, links rewritten.

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

use super::plan::{Content, ImportPlan};
use super::util::{self, database_node, frontmatter, prop, set, view};
use crate::core::database::Property;
use crate::core::error::{CoreError, CoreResult};
use crate::core::node::{Node, NodeType};
use crate::core::vault::slugify;

static ID_SUFFIX: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(.*?)\s+[0-9a-fA-F]{32}(_all)?$").expect("regex"));
static MD_LINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(!?)\[([^\]]*)\]\(([^)\s]+(?:\s[^)]*?)?)\)").expect("regex"));
static PROP_LINE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^([A-Za-z][\w ()/&.-]{0,40}):\s?(.*)$").expect("regex"));
static RELATION: Lazy<Regex> = Lazy::new(|| Regex::new(r"([^,()]+?)\s*\(([^()]+?\.md)\)").expect("regex"));

const MAX_ZIP: u64 = 2 * 1024 * 1024 * 1024;

/// The export: a folder or one or more (nested) zip archives.
enum Tree {
    Dir(PathBuf),
    Zip { archives: Vec<zip::ZipArchive<Cursor<Vec<u8>>>>, index: HashMap<String, (usize, usize)> },
}

fn skip_name(rel: &str) -> bool {
    rel.split('/').any(|c| c.starts_with('.') || c == "__MACOSX")
}

impl Tree {
    fn open(source: &Path) -> CoreResult<Tree> {
        if source.is_dir() {
            return Ok(Tree::Dir(source.to_path_buf()));
        }
        if std::fs::metadata(source)?.len() > MAX_ZIP {
            return Err(CoreError::Invalid("the zip is larger than 2 GB; unzip it and import the folder".into()));
        }
        let bytes = std::fs::read(source)?;
        let mut archives = Vec::new();
        let mut index = HashMap::new();
        let mut queue = vec![bytes];
        while let Some(b) = queue.pop() {
            let mut a = zip::ZipArchive::new(Cursor::new(b)).map_err(|e| CoreError::Invalid(format!("not a zip archive: {e}")))?;
            let mut inner = Vec::new();
            for i in 0..a.len() {
                let mut f = a.by_index(i).map_err(|e| CoreError::Invalid(e.to_string()))?;
                if f.is_dir() {
                    continue;
                }
                let Some(name) = f.enclosed_name().map(|p| p.to_string_lossy().replace('\\', "/")) else { continue };
                if skip_name(&name) {
                    continue;
                }
                if name.to_ascii_lowercase().ends_with(".zip") && archives.len() < 64 {
                    let mut buf = Vec::new();
                    f.read_to_end(&mut buf)?;
                    inner.push(buf);
                } else {
                    index.insert(name, (archives.len(), i));
                }
            }
            archives.push(a);
            queue.extend(inner);
        }
        Ok(Tree::Zip { archives, index })
    }

    fn files(&self) -> Vec<String> {
        let mut out: Vec<String> = match self {
            Tree::Dir(root) => walkdir::WalkDir::new(root)
                .into_iter()
                .filter_map(Result::ok)
                .filter(|e| e.file_type().is_file())
                .filter_map(|e| e.path().strip_prefix(root).ok().map(|p| p.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")))
                .filter(|r| !skip_name(r))
                .collect(),
            Tree::Zip { index, .. } => index.keys().cloned().collect(),
        };
        out.sort();
        out
    }

    fn read(&mut self, rel: &str) -> CoreResult<Vec<u8>> {
        match self {
            Tree::Dir(root) => Ok(std::fs::read(root.join(rel))?),
            Tree::Zip { archives, index } => {
                let (a, i) = *index.get(rel).ok_or_else(|| CoreError::NotFound(rel.to_string()))?;
                let mut f = archives[a].by_index(i).map_err(|e| CoreError::Invalid(e.to_string()))?;
                let mut buf = Vec::new();
                f.read_to_end(&mut buf)?;
                Ok(buf)
            }
        }
    }

    fn text(&mut self, rel: &str) -> CoreResult<String> {
        let b = self.read(rel)?;
        Ok(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}').to_string())
    }

    fn content(&mut self, rel: &str) -> CoreResult<Content> {
        Ok(match self {
            Tree::Dir(root) => Content::Copy(root.join(rel)),
            Tree::Zip { .. } => Content::Bytes(self.read(rel)?),
        })
    }
}

/// `Page Name 0123…cdef` → `Page Name`.
pub fn strip_id(name: &str) -> String {
    ID_SUFFIX.captures(name).map(|c| c[1].to_string()).unwrap_or_else(|| name.to_string())
}

fn split_ext(name: &str) -> (&str, &str) {
    name.rsplit_once('.').map_or((name, ""), |(s, e)| (s, e))
}

fn dir_of(rel: &str) -> &str {
    rel.rsplit_once('/').map_or("", |(d, _)| d)
}

/// Resolve `href` relative to the folder `base` (handles `..`).
fn join(base: &str, href: &str) -> String {
    let mut parts: Vec<&str> = if href.starts_with('/') { vec![] } else { base.split('/').filter(|p| !p.is_empty()).collect() };
    for p in href.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    parts.join("/")
}

fn slug_dirs(dir: &str) -> String {
    dir.split('/').filter(|c| !c.is_empty()).map(|c| slugify(&strip_id(c))).collect::<Vec<_>>().join("/")
}

#[derive(Debug, Clone)]
struct Target {
    /// Vault path of the note (with .md).
    path: String,
    title: String,
}

#[derive(Debug, Clone, PartialEq)]
enum Kind {
    Title,
    Text,
    Number,
    Checkbox,
    Date,
    Url,
    Email,
    Person,
    Select,
    MultiSelect,
    Relation,
}

impl Kind {
    fn as_str(&self) -> &'static str {
        match self {
            Kind::Title | Kind::Text => "text",
            Kind::Number => "number",
            Kind::Checkbox => "checkbox",
            Kind::Date => "date",
            Kind::Url => "url",
            Kind::Email => "email",
            Kind::Person => "person",
            Kind::Select => "select",
            Kind::MultiSelect => "multi_select",
            Kind::Relation => "relation",
        }
    }
}

fn number(s: &str) -> Option<f64> {
    let t = s.trim().trim_start_matches(['$', '€', '£']).trim_end_matches('%').replace(',', "");
    t.parse::<f64>().ok().filter(|n| n.is_finite())
}

fn date_start(s: &str) -> &str {
    s.split('→').next().unwrap_or(s).trim()
}

/// Infer a column type from its name and values (Notion's CSV carries no schema).
fn infer(name: &str, values: &[&str]) -> Kind {
    let lname = name.to_ascii_lowercase();
    let vals: Vec<&str> = values.iter().map(|v| v.trim()).filter(|v| !v.is_empty()).collect();
    if vals.is_empty() {
        return Kind::Text;
    }
    if vals.iter().all(|v| matches!(*v, "Yes" | "No")) {
        return Kind::Checkbox;
    }
    if vals.iter().all(|v| RELATION.is_match(v) && v.contains(".md)")) {
        return Kind::Relation;
    }
    if vals.iter().all(|v| number(v).is_some()) {
        return Kind::Number;
    }
    if vals.iter().all(|v| util::parse_date(date_start(v)).is_some()) {
        return Kind::Date;
    }
    if vals.iter().all(|v| v.starts_with("http://") || v.starts_with("https://")) {
        return Kind::Url;
    }
    if vals.iter().all(|v| v.contains('@') && !v.contains(' ') && v.contains('.')) {
        return Kind::Email;
    }
    if ["assign", "assignee", "assignees", "owner", "person", "people", "created by", "last edited by", "reviewer"].contains(&lname.as_str()) {
        return Kind::Person;
    }
    let tokens: Vec<&str> = vals.iter().flat_map(|v| v.split(',').map(str::trim)).filter(|t| !t.is_empty()).collect();
    let distinct: HashSet<&str> = tokens.iter().copied().collect();
    let short = tokens.iter().all(|t| t.chars().count() <= 40);
    let named = ["status", "tags", "tag", "type", "category", "stage", "priority", "labels", "kind", "area"].contains(&lname.as_str());
    if short && distinct.len() <= 30 && (named || distinct.len() < vals.len() || vals.len() <= 1) {
        if vals.iter().any(|v| v.contains(", ")) || lname.contains("tag") || lname.contains("label") {
            return Kind::MultiSelect;
        }
        return Kind::Select;
    }
    Kind::Text
}

/// Property key of a Notion column.
fn key_for(name: &str, kind: &Kind) -> String {
    let l = name.trim().to_ascii_lowercase();
    match l.as_str() {
        "status" | "state" | "stage" if *kind == Kind::Select => "status".into(),
        "tags" | "tag" | "labels" if *kind == Kind::MultiSelect || *kind == Kind::Select => "tags".into(),
        "due" | "due date" | "deadline" | "date" if *kind == Kind::Date => "due_date".into(),
        "start" | "start date" if *kind == Kind::Date => "start_date".into(),
        "assign" | "assignee" | "owner" if *kind == Kind::Person => "assignee".into(),
        _ => {
            let k = slugify(name).replace('-', "_");
            if matches!(k.as_str(), "id" | "title" | "type" | "tags" | "status" | "relations" | "properties" | "views" | "source") {
                format!("notion_{k}")
            } else {
                k
            }
        }
    }
}

const STATUS_ORDER: &[&str] = &["not started", "to do", "todo", "backlog", "planned", "in progress", "doing", "in review", "review", "blocked", "done", "complete", "completed", "archived"];

struct Column {
    name: String,
    key: String,
    kind: Kind,
    options: Vec<String>,
}

struct Database {
    /// Original CSV path(s).
    csv: Vec<String>,
    title: String,
    note_path: String,
    rows_folder: String,
    /// Original folder of the row pages.
    rows_src: String,
    columns: Vec<Column>,
    rows: Vec<Vec<String>>,
}

pub fn plan(source: &Path, dest: &str) -> CoreResult<ImportPlan> {
    let mut tree = Tree::open(source)?;
    let files = tree.files();
    if !files.iter().any(|f| f.ends_with(".md") || f.ends_with(".csv")) {
        return Err(CoreError::Invalid("no Markdown pages or CSV databases found; export from Notion as “Markdown & CSV”".into()));
    }
    let mut plan = ImportPlan::default();
    let by_name: HashMap<String, Vec<String>> = files.iter().fold(HashMap::new(), |mut m, f| {
        m.entry(f.rsplit('/').next().unwrap_or(f).to_string()).or_insert_with(Vec::new).push(f.clone());
        m
    });

    // 1. Databases (CSV), preferring the `_all` variant.
    let mut databases: Vec<Database> = Vec::new();
    let mut csv_seen: HashMap<String, usize> = HashMap::new();
    let mut csvs: Vec<&String> = files.iter().filter(|f| f.to_ascii_lowercase().ends_with(".csv")).collect();
    csvs.sort_by_key(|f| !f.ends_with("_all.csv"));
    for rel in csvs {
        let (stem, _) = split_ext(rel.rsplit('/').next().unwrap_or(rel));
        let base_stem = stem.strip_suffix("_all").unwrap_or(stem);
        let key = format!("{}/{}", dir_of(rel), base_stem);
        if let Some(&i) = csv_seen.get(&key) {
            databases[i].csv.push(rel.clone());
            continue;
        }
        let text = tree.text(rel)?;
        let mut rdr = csv::ReaderBuilder::new().flexible(true).from_reader(text.as_bytes());
        let headers: Vec<String> = rdr.headers().map_err(|e| CoreError::Invalid(format!("{rel}: {e}")))?.iter().map(|h| h.trim().to_string()).collect();
        if headers.is_empty() {
            continue;
        }
        let rows: Vec<Vec<String>> = rdr.records().filter_map(Result::ok).map(|r| r.iter().map(str::to_string).collect()).collect();
        let mut columns = Vec::new();
        let mut used = HashSet::new();
        for (i, h) in headers.iter().enumerate() {
            let values: Vec<&str> = rows.iter().map(|r| r.get(i).map(String::as_str).unwrap_or("")).collect();
            let kind = if i == 0 { Kind::Title } else { infer(h, &values) };
            let mut k = key_for(h, &kind);
            while !used.insert(k.clone()) {
                k = format!("{k}_{i}");
            }
            let mut options: Vec<String> = Vec::new();
            if matches!(kind, Kind::Select | Kind::MultiSelect) {
                for v in &values {
                    let parts: Vec<&str> = if kind == Kind::MultiSelect { v.split(',').map(str::trim).collect() } else { vec![v.trim()] };
                    for p in parts.into_iter().filter(|p| !p.is_empty()) {
                        if !options.iter().any(|o| o == p) {
                            options.push(p.to_string());
                        }
                    }
                }
                if k == "status" {
                    options.sort_by_key(|o| STATUS_ORDER.iter().position(|s| *s == o.to_ascii_lowercase()).unwrap_or(STATUS_ORDER.len()));
                }
            }
            columns.push(Column { name: h.clone(), key: k, kind, options });
        }
        let title = util::clean_title(&strip_id(base_stem));
        let dir = slug_dirs(dir_of(rel));
        let folder = if dir.is_empty() { dest.to_string() } else { format!("{dest}/{dir}") };
        let note_path = plan.unique_path(&folder, &title, ".md");
        let rows_folder = note_path.trim_end_matches(".md").to_string();
        csv_seen.insert(key, databases.len());
        let rows_src = if dir_of(rel).is_empty() { base_stem.to_string() } else { format!("{}/{base_stem}", dir_of(rel)) };
        databases.push(Database { csv: vec![rel.clone()], title, note_path, rows_folder, rows_src, columns, rows });
    }

    // 2. Pages: titles and target paths.
    let mut targets: HashMap<String, Target> = HashMap::new();
    for db in &databases {
        for c in &db.csv {
            targets.insert(c.clone(), Target { path: db.note_path.clone(), title: db.title.clone() });
        }
    }
    let mut row_of_page: HashMap<String, (usize, usize)> = HashMap::new();
    let pages: Vec<String> = files.iter().filter(|f| f.to_ascii_lowercase().ends_with(".md")).cloned().collect();
    let mut page_text: HashMap<String, String> = HashMap::new();
    for rel in &pages {
        let text = tree.text(rel)?;
        let (stem, _) = split_ext(rel.rsplit('/').next().unwrap_or(rel));
        let title = text.lines().find(|l| !l.trim().is_empty()).and_then(|l| l.strip_prefix("# ")).map(util::clean_title).unwrap_or_else(|| util::clean_title(&strip_id(stem)));
        page_text.insert(rel.clone(), text);
        // A row page of a database?
        let parent = dir_of(rel);
        let db_index = databases.iter().position(|d| d.rows_src == parent);
        let path = match db_index {
            Some(di) => {
                let db = &databases[di];
                let taken: HashSet<usize> = row_of_page.values().filter(|(d, _)| *d == di).map(|(_, r)| *r).collect();
                if let Some(ri) = db.rows.iter().enumerate().position(|(i, r)| !taken.contains(&i) && r.first().map(|t| util::clean_title(t)) == Some(title.clone())) {
                    row_of_page.insert(rel.clone(), (di, ri));
                }
                let folder = db.rows_folder.clone();
                plan.unique_path(&folder, &title, ".md")
            }
            None => {
                let dir = slug_dirs(parent);
                let folder = if dir.is_empty() { dest.to_string() } else { format!("{dest}/{dir}") };
                // The page file is named after its export name so sub-page folders line up.
                let name = strip_id(stem);
                let wanted = format!("{folder}/{}.md", slugify(&name));
                if plan.reserve(&wanted) {
                    wanted
                } else {
                    plan.unique_path(&folder, &name, ".md")
                }
            }
        };
        targets.insert(rel.clone(), Target { path, title });
    }

    // 3. Assets: every other file.
    let mut assets: HashMap<String, String> = HashMap::new();
    for rel in files.iter().filter(|f| !targets.contains_key(*f)) {
        if rel.to_ascii_lowercase().ends_with(".csv") {
            continue;
        }
        let name = rel.rsplit('/').next().unwrap_or(rel);
        let (stem, ext) = split_ext(name);
        let dir = slug_dirs(dir_of(rel));
        let folder = if dir.is_empty() { "assets/notion".to_string() } else { format!("assets/notion/{dir}") };
        let path = plan.unique_path(&folder, stem, &if ext.is_empty() { String::new() } else { format!(".{}", ext.to_ascii_lowercase()) });
        let content = tree.content(rel)?;
        plan.add_asset(path.clone(), content);
        assets.insert(rel.clone(), path);
    }

    // Resolve an href found in `from` (an original path) to an original file.
    let resolve = |from: &str, href: &str| -> Option<String> {
        let h = util::percent_decode(href.split('#').next().unwrap_or(href).trim());
        let joined = join(dir_of(from), &h);
        if targets.contains_key(&joined) || assets.contains_key(&joined) {
            return Some(joined);
        }
        let name = h.rsplit('/').next().unwrap_or(&h).to_string();
        by_name.get(&name).and_then(|c| if c.len() == 1 { Some(c[0].clone()) } else { c.iter().find(|p| p.starts_with(dir_of(from))).cloned() })
    };
    let wikilink = |t: &Target, text: &str| {
        let p = t.path.trim_end_matches(".md");
        if text.is_empty() || text == t.title {
            format!("[[{p}|{}]]", t.title)
        } else {
            format!("[[{p}|{text}]]")
        }
    };
    let rewrite = |from: &str, body: &str, broken: &mut usize| -> String {
        MD_LINK
            .replace_all(body, |c: &regex::Captures<'_>| {
                let href = c[3].trim();
                if href.contains("://") || href.starts_with('#') || href.starts_with("mailto:") || href.starts_with("data:") {
                    return c[0].to_string();
                }
                let href = href.split_whitespace().next().unwrap_or(href);
                match resolve(from, href) {
                    Some(orig) => {
                        if let Some(t) = targets.get(&orig) {
                            format!("{}{}", &c[1], wikilink(t, &c[2]))
                        } else if let Some(a) = assets.get(&orig) {
                            format!("{}[{}](/{a})", &c[1], &c[2])
                        } else {
                            c[0].to_string()
                        }
                    }
                    None => {
                        *broken += 1;
                        c[0].to_string()
                    }
                }
            })
            .to_string()
    };
    let mut broken = 0usize;

    // Typed value of a database cell.
    let cell = |col: &Column, raw: &str, from: &str, warn_ranges: &mut bool| -> Value {
        let v = raw.trim();
        if v.is_empty() {
            return Value::Null;
        }
        match col.kind {
            Kind::Checkbox => json!(v == "Yes"),
            Kind::Number => number(v).map_or(Value::Null, |n| json!(n)),
            Kind::Date => {
                if v.contains('→') {
                    *warn_ranges = true;
                }
                util::parse_date(date_start(v)).map_or(Value::Null, |d| json!(d.to_string()))
            }
            Kind::MultiSelect => json!(v.split(',').map(str::trim).filter(|t| !t.is_empty()).collect::<Vec<_>>()),
            Kind::Relation => {
                let links: Vec<String> = RELATION
                    .captures_iter(v)
                    .map(|c| match resolve(from, c[2].trim()).and_then(|o| targets.get(&o)) {
                        Some(t) => format!("[[{}]]", t.path.trim_end_matches(".md")),
                        None => format!("[[{}]]", c[1].trim()),
                    })
                    .collect();
                json!(links)
            }
            _ => json!(v),
        }
    };
    let mut ranges = false;

    // 4. Database notes.
    for db in &databases {
        let properties: Vec<Property> = db.columns.iter().skip(1).map(|c| prop(&c.key, &c.name, c.kind.as_str(), c.options.clone())).collect();
        let mut views = vec![view("Table", "table", None)];
        if let Some(g) = db.columns.iter().find(|c| c.key == "status" && c.kind == Kind::Select).or_else(|| db.columns.iter().find(|c| c.kind == Kind::Select)) {
            views.push(view("Board", "board", Some(&g.key)));
        }
        let node = database_node(&db.title, &format!("notion:db:{}", db.csv[0]), "notion", &db.rows_folder, &properties, &views, format!("# {}\n\nImported from Notion.\n", db.title))?;
        plan.add_node(db.note_path.clone(), "database", &node)?;
    }

    // 5. Pages and row pages.
    let mut rows_done: HashSet<(usize, usize)> = HashSet::new();
    for rel in &pages {
        let target = targets[rel].clone();
        let text = page_text.remove(rel).unwrap_or_default();
        let mut lines: Vec<&str> = text.lines().collect();
        if lines.first().is_some_and(|l| l.starts_with("# ")) {
            lines.remove(0);
        }
        while lines.first().is_some_and(|l| l.trim().is_empty()) {
            lines.remove(0);
        }
        // The property block: the first paragraph when every line is `Key: value`.
        let block_len = lines.iter().take_while(|l| !l.trim().is_empty()).count();
        let row = row_of_page.get(rel).copied();
        let headers: Vec<String> = row.map(|(d, _)| databases[d].columns.iter().map(|c| c.name.clone()).collect()).unwrap_or_default();
        let is_props = block_len > 0 && lines[..block_len].iter().all(|l| PROP_LINE.captures(l).is_some_and(|c| row.is_none() || headers.iter().any(|h| h == c[1].trim())));
        let (props, body_lines) = if is_props { lines.split_at(block_len) } else { (&lines[..0], &lines[..]) };
        let body = rewrite(rel, body_lines.join("\n").trim(), &mut broken);
        let kind = if row.is_some() { "row" } else { "note" };
        let mut fm = frontmatter(&target.title, NodeType::Note, &format!("notion:{rel}"), "notion");
        match row {
            Some((di, ri)) => {
                rows_done.insert((di, ri));
                let db = &databases[di];
                for (i, col) in db.columns.iter().enumerate().skip(1) {
                    let v = cell(col, db.rows[ri].get(i).map(String::as_str).unwrap_or(""), &db.csv[0], &mut ranges);
                    put(&mut fm, &col.key, v);
                }
            }
            None => {
                for l in props {
                    if let Some(c) = PROP_LINE.captures(l) {
                        let key = key_for(c[1].trim(), &Kind::Text);
                        let v = c[2].trim();
                        if c[1].trim().eq_ignore_ascii_case("tags") {
                            fm.tags = v.split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
                        } else {
                            set(&mut fm, &key, v);
                        }
                    }
                }
            }
        }
        plan.add_node(target.path.clone(), kind, &Node::new(fm, format!("# {}\n\n{}\n", target.title, body).replace("\n\n\n", "\n\n")))?;
    }

    // 6. Rows that have no page of their own.
    for (di, db) in databases.iter().enumerate() {
        for (ri, r) in db.rows.iter().enumerate() {
            if rows_done.contains(&(di, ri)) {
                continue;
            }
            let title = util::clean_title(r.first().map(String::as_str).unwrap_or("Untitled"));
            let mut fm = frontmatter(&title, NodeType::Note, &format!("notion:{}:{ri}", db.csv[0]), "notion");
            for (i, col) in db.columns.iter().enumerate().skip(1) {
                let v = cell(col, r.get(i).map(String::as_str).unwrap_or(""), &db.csv[0], &mut ranges);
                put(&mut fm, &col.key, v);
            }
            let path = plan.unique_path(&db.rows_folder, &title, ".md");
            plan.add_node(path, "row", &Node::new(fm, format!("# {title}\n")))?;
        }
    }
    if ranges {
        plan.warn("Date ranges (start → end) keep only their start date");
    }
    if broken > 0 {
        plan.warn(format!("{broken} links point at pages that are not in the export and were left as they are"));
    }
    Ok(plan)
}

/// Put a typed cell into the frontmatter (built-in keys go to their fields).
fn put(fm: &mut crate::core::node::Frontmatter, key: &str, v: Value) {
    match (key, &v) {
        (_, Value::Null) => {}
        ("status", Value::String(s)) => fm.status = Some(s.clone()),
        ("tags", Value::Array(a)) => fm.tags = a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
        ("tags", Value::String(s)) => fm.tags = vec![s.clone()],
        ("due_date", Value::String(s)) => fm.due_date = s.parse().ok(),
        ("start_date", Value::String(s)) => fm.start_date = s.parse().ok(),
        _ => set(fm, key, v),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::import::{apply, fixtures};
    use crate::core::vault::Vault;

    #[test]
    fn strips_notion_ids() {
        assert_eq!(strip_id("Company Wiki 1a2b3c4d5e6f40718293a4b5c6d7e8f9"), "Company Wiki");
        assert_eq!(strip_id("Tasks 3c4d5e6f7a8b49201b2c3d4e5f6a7b8c_all"), "Tasks");
        assert_eq!(strip_id("Plain"), "Plain");
        assert_eq!(join("a/b", "../c.md"), "a/c.md");
    }

    #[test]
    fn infers_column_types() {
        assert_eq!(infer("Done", &["Yes", "No", ""]), Kind::Checkbox);
        assert_eq!(infer("Estimate", &["2", "0.5"]), Kind::Number);
        assert_eq!(infer("Due", &["November 27, 2026", "November 25, 2026 → November 26, 2026"]), Kind::Date);
        assert_eq!(infer("Docs", &["https://a.b", ""]), Kind::Url);
        assert_eq!(infer("Email", &["it@example.com"]), Kind::Email);
        assert_eq!(infer("Tags", &["IT, Day 1", "Day 1"]), Kind::MultiSelect);
        assert_eq!(infer("Status", &["In progress", "Done", "Not started"]), Kind::Select);
        assert_eq!(infer("Assign", &["Ana", "Ben"]), Kind::Person);
        assert_eq!(infer("Notes", &["A long free text that is unique", "Another text"]), Kind::Text);
        assert_eq!(infer("Related", &["Order badge (Order%20badge%205e6f.md)"]), Kind::Relation);
    }

    fn check(source: &Path) {
        let plan = plan(source, "imported/notion").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let r = apply(&vault, &plan).unwrap();
        assert!(r.errors.is_empty(), "{r:?}");
        let read = |p: &str| std::fs::read_to_string(dir.path().join(p)).unwrap_or_else(|_| panic!("{p}: {:?}", r.created));

        let wiki = read("imported/notion/company-wiki.md");
        assert!(wiki.contains("title: Company Wiki"));
        assert!(wiki.contains("[[imported/notion/company-wiki/onboarding|Onboarding]]"), "{wiki}");
        assert!(wiki.contains("[[imported/notion/company-wiki/tasks|Tasks]]"), "{wiki}");
        assert!(wiki.contains("[Notion help](https://www.notion.com/help)"));

        let onboarding = read("imported/notion/company-wiki/onboarding.md");
        assert!(onboarding.contains("created_by: Ana Example") && onboarding.contains("- HR"), "{onboarding}");
        assert!(onboarding.contains("![diagram.png](/assets/notion/company-wiki/onboarding/diagram.png)"), "{onboarding}");
        assert!(onboarding.contains("[[imported/notion/company-wiki/tasks/set-up-laptop|Set up laptop]]"));
        assert!(onboarding.contains("[[imported/notion/company-wiki|Company Wiki]]"));
        assert!(dir.path().join("assets/notion/company-wiki/onboarding/diagram.png").exists());

        let laptop = read("imported/notion/company-wiki/tasks/set-up-laptop.md");
        for needle in [
            "status: In progress",
            "due_date: 2026-11-27",
            "- IT\n- Day 1",
            "assignee: Ana Example",
            "estimate: 2.0",
            "done: true",
            "docs: https://example.com/laptop",
            "email: it@example.com",
            "- '[[imported/notion/company-wiki/tasks/order-badge]]'",
            "Install the **dev tools** first.\n\n- [ ] Homebrew",
            "[[imported/notion/company-wiki/tasks/order-badge|order the badge]]",
        ] {
            assert!(laptop.contains(needle), "missing `{needle}` in\n{laptop}");
        }
        assert!(!laptop.contains("Assign: Ana"), "property lines are removed from the body");
        let handbook = read("imported/notion/company-wiki/tasks/read-handbook.md");
        assert!(handbook.contains("due_date: 2026-11-25") && handbook.contains("status: Done"), "{handbook}");

        let db = vault.query_database("Tasks", Some("Board"), &[], None).unwrap();
        assert_eq!(db.rows.len(), 3);
        let cols: Vec<_> = db.groups.iter().filter_map(|g| g.value.clone()).collect();
        assert_eq!(cols, ["Not started", "In progress", "Done"]);
        let kinds: Vec<_> = db.def.properties.iter().map(|p| (p.key.as_str(), p.kind.as_str())).collect();
        assert_eq!(
            kinds,
            [("status", "select"), ("assignee", "person"), ("due_date", "date"), ("tags", "multi_select"), ("estimate", "number"), ("done", "checkbox"), ("docs", "url"), ("email", "email"), ("related", "relation")]
        );
        assert_eq!(db.rows.iter().find(|r| r.title == "Set up laptop").unwrap().checklist, Some((1, 2)));
        assert!(plan.warnings.iter().any(|w| w.contains("Date ranges")));
        // Links resolve in the index.
        vault.full_scan().unwrap();
        let ctx = vault.node_context("Company Wiki").unwrap();
        assert!(ctx.outgoing.iter().filter(|l| l.target_id.is_some()).count() >= 2, "{:?}", ctx.outgoing);
    }

    #[test]
    fn imports_an_unzipped_export() {
        check(&fixtures::path("notion"));
    }

    #[test]
    fn imports_a_nested_zip_export() {
        use std::io::Write;
        let root = fixtures::path("notion");
        let mut inner = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for e in walkdir::WalkDir::new(&root).into_iter().filter_map(Result::ok).filter(|e| e.file_type().is_file()) {
            let rel = e.path().strip_prefix(&root).unwrap().to_string_lossy().to_string();
            inner.start_file(rel, zip::write::SimpleFileOptions::default()).unwrap();
            inner.write_all(&std::fs::read(e.path()).unwrap()).unwrap();
        }
        let inner = inner.finish().unwrap().into_inner();
        let dir = tempfile::tempdir().unwrap();
        let outer_path = dir.path().join("Export-1234.zip");
        let mut outer = zip::ZipWriter::new(std::fs::File::create(&outer_path).unwrap());
        outer.start_file("Export-1234-Part-1.zip", zip::write::SimpleFileOptions::default()).unwrap();
        outer.write_all(&inner).unwrap();
        outer.finish().unwrap();
        check(&outer_path);
    }
}
