//! Databases (Notion / Trello style) on plain Markdown.
//!
//! A database is a note with `type: database`. Its frontmatter holds the
//! schema (`properties`), the `views` (table, board, gallery, list) and the
//! `source` of its rows. Every row is an ordinary `.md` note whose
//! frontmatter carries the values, so rows can be linked, embedded, edited
//! anywhere and read by agents without an export. Formulas and rollups are
//! computed when the database is read.
//!
//! ```yaml
//! type: database
//! title: Leads
//! source: { folder: clients/acme-corp/leads }
//! properties:
//!   - { key: status, name: Status, type: select, options: [New, Contacted, Won, Lost] }
//!   - { key: value, name: Value, type: number }
//!   - { key: weighted, name: Weighted, type: formula, formula: "value * 0.4" }
//! views:
//!   - { name: Pipeline, kind: board, group_by: status }
//! ```

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::agent::NoteInput;
use super::error::{CoreError, CoreResult};
use super::formula::{Formula, V};
use super::index::NodeSummary;
use super::vault::{slugify, Vault};

pub const PROPERTY_TYPES: &[&str] = &[
    "text", "number", "select", "multi_select", "date", "checkbox", "url", "email", "person", "relation", "formula", "rollup", "files",
];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Source {
    /// Rows are the notes in this folder (and below).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// ... or all notes of this type / client / tag.
    #[serde(default, rename = "type", skip_serializing_if = "Option::is_none")]
    pub node_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Property {
    /// Frontmatter key the value lives under.
    pub key: String,
    #[serde(default)]
    pub name: String,
    #[serde(rename = "type", default = "text_type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    /// Rollup: the relation property to follow ...
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relation: Option<String>,
    /// ... the property to read on the related notes (or `progress`) ...
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// ... and how to combine it: count, sum, avg, min, max, percent_checked, list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub function: Option<String>,
    /// Number format: number, euro, dollar, percent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
}

fn text_type() -> String {
    "text".into()
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Filter {
    pub key: String,
    /// eq, ne, contains, not_contains, gt, gte, lt, lte, empty, not_empty
    pub op: String,
    #[serde(default)]
    pub value: Value,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Sort {
    pub key: String,
    #[serde(default)]
    pub desc: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct View {
    pub name: String,
    /// table, board, gallery, list
    #[serde(default = "table_kind")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub filter: Vec<Filter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sort: Vec<Sort>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_by: Option<String>,
    /// Visible properties in order (all when empty).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<String>,
}

fn table_kind() -> String {
    "table".into()
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DatabaseDef {
    #[serde(default)]
    pub source: Source,
    #[serde(default)]
    pub properties: Vec<Property>,
    #[serde(default)]
    pub views: Vec<View>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Row {
    pub id: String,
    pub path: String,
    pub title: String,
    pub values: BTreeMap<String, Value>,
    /// Checked / total checklist items in the row's body.
    pub checklist: Option<(u32, u32)>,
    /// First image the row embeds or lists in a `files` property (cards, gallery).
    pub cover: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Group {
    pub value: Option<String>,
    pub rows: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DatabaseResult {
    pub database: NodeSummary,
    pub def: DatabaseDef,
    pub view: View,
    pub rows: Vec<Row>,
    /// Board columns (group_by), in option order, then "no value".
    pub groups: Vec<Group>,
    /// The view as a Markdown table (for agents).
    pub markdown: String,
    /// Formula errors by property key.
    pub errors: BTreeMap<String, String>,
}

/// Built-in frontmatter keys and how they map to properties.
pub fn builtin_kind(key: &str) -> Option<&'static str> {
    Some(match key {
        "status" => "select",
        "due_date" | "start_date" => "date",
        "priority_score" | "duration_minutes" => "number",
        "client" | "project" => "select",
        "tags" => "multi_select",
        "github_issue_url" => "url",
        "assignee" => "person",
        _ => return None,
    })
}

pub fn default_def() -> DatabaseDef {
    DatabaseDef {
        source: Source::default(),
        properties: vec![
            Property { key: "status".into(), name: "Status".into(), kind: "select".into(), options: vec!["Not started".into(), "In progress".into(), "Done".into()], ..Default::default() },
            Property { key: "tags".into(), name: "Tags".into(), kind: "multi_select".into(), ..Default::default() },
            Property { key: "due_date".into(), name: "Date".into(), kind: "date".into(), ..Default::default() },
        ],
        views: vec![
            View { name: "Table".into(), kind: "table".into(), ..Default::default() },
            View { name: "Board".into(), kind: "board".into(), group_by: Some("status".into()), ..Default::default() },
        ],
    }
}

fn as_list(v: &Value) -> Vec<String> {
    match v {
        Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(|s| s.trim_start_matches("[[").trim_end_matches("]]").to_string())).collect(),
        Value::String(s) if !s.is_empty() => s.split(',').map(|x| x.trim().trim_start_matches("[[").trim_end_matches("]]").to_string()).filter(|x| !x.is_empty()).collect(),
        _ => vec![],
    }
}

fn display(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => if *b { "✓".into() } else { String::new() },
        Value::Array(a) => a.iter().map(display).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

fn cmp_values(a: &Value, b: &Value) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    match (a, b) {
        (Value::Null, Value::Null) => Equal,
        (Value::Null, _) => Greater,
        (_, Value::Null) => Less,
        (Value::Number(x), Value::Number(y)) => x.as_f64().partial_cmp(&y.as_f64()).unwrap_or(Equal),
        (Value::Bool(x), Value::Bool(y)) => x.cmp(y),
        _ => display(a).to_lowercase().cmp(&display(b).to_lowercase()),
    }
}

fn matches(v: &Value, f: &Filter) -> bool {
    let empty = matches!(v, Value::Null) || display(v).is_empty() || v == &Value::Bool(false);
    let s = display(v).to_lowercase();
    let want = display(&f.value).to_lowercase();
    let num = |x: &Value| x.as_f64().or_else(|| display(x).parse().ok());
    let ord = || match (num(v), num(&f.value)) {
        (Some(a), Some(b)) => a.partial_cmp(&b),
        _ => Some(s.cmp(&want)),
    };
    match f.op.as_str() {
        "eq" | "is" => match v {
            Value::Array(_) => as_list(v).iter().any(|x| x.to_lowercase() == want),
            Value::Bool(b) => *b == f.value.as_bool().unwrap_or(want == "true"),
            _ => s == want,
        },
        "ne" | "is_not" => match v {
            Value::Array(_) => !as_list(v).iter().any(|x| x.to_lowercase() == want),
            _ => s != want,
        },
        "contains" => s.contains(&want),
        "not_contains" => !s.contains(&want),
        "gt" | "after" => !empty && ord().is_some_and(|o| o.is_gt()),
        "gte" => !empty && ord().is_some_and(|o| o.is_ge()),
        "lt" | "before" => !empty && ord().is_some_and(|o| o.is_lt()),
        "lte" => !empty && ord().is_some_and(|o| o.is_le()),
        "empty" => empty,
        "not_empty" => !empty,
        _ => true,
    }
}

impl Vault {
    /// The database definition stored in a `type: database` note.
    pub fn database_def(&self, reference: &str) -> CoreResult<(NodeSummary, DatabaseDef)> {
        let (summary, node) = self.read_node(reference)?;
        if node.frontmatter.node_type.as_str() != "database" {
            return Err(CoreError::Invalid(format!("“{}” is not a database", summary.title)));
        }
        let extra = &node.frontmatter.extra;
        let to_json = |k: &str| extra.get(k).map(|v| serde_json::to_value(v).unwrap_or(Value::Null)).unwrap_or(Value::Null);
        let mut def = DatabaseDef {
            source: serde_json::from_value(to_json("source")).unwrap_or_default(),
            properties: serde_json::from_value(to_json("properties")).map_err(|e| CoreError::InvalidFrontmatter(format!("properties: {e}")))?,
            views: serde_json::from_value(to_json("views")).unwrap_or_default(),
        };
        if def.source == Source::default() {
            // Default: the folder named like the database note, next to it.
            let dir = summary.path.rsplit_once('/').map_or("", |(d, _)| d);
            let stem = summary.path.rsplit('/').next().unwrap_or("").trim_end_matches(".md");
            def.source.folder = Some(if dir.is_empty() { stem.to_string() } else { format!("{dir}/{stem}") });
        }
        for p in def.properties.iter_mut() {
            if p.name.is_empty() {
                p.name = p.key.clone();
            }
        }
        if def.views.is_empty() {
            def.views.push(View { name: "Table".into(), kind: "table".into(), ..Default::default() });
        }
        Ok((summary, def))
    }

    /// Rows, computed values, the chosen view (by name or the first) applied.
    pub fn query_database(&self, reference: &str, view: Option<&str>, extra_filter: &[Filter], limit: Option<usize>) -> CoreResult<DatabaseResult> {
        let (db, def) = self.database_def(reference)?;
        let mut v = match view {
            Some(name) => def.views.iter().find(|x| x.name.eq_ignore_ascii_case(name)).cloned().ok_or_else(|| CoreError::NotFound(format!("view `{name}`")))?,
            None => def.views[0].clone(),
        };
        v.filter.extend(extra_filter.iter().cloned());

        let all = self.index.markdown_with_frontmatter()?;
        let checks = self.index.checkbox_counts()?;
        let by_ref: HashMap<String, usize> = all
            .iter()
            .enumerate()
            .flat_map(|(i, (s, _))| [(s.id.clone(), i), (s.title.to_lowercase(), i), (s.path.clone(), i)])
            .collect();
        let src = &def.source;
        let in_source = |s: &NodeSummary| {
            s.id != db.id
                && s.node_type != "database"
                && src.folder.as_deref().is_none_or(|f| s.path.starts_with(&format!("{}/", f.trim_matches('/'))))
                && src.node_type.as_deref().is_none_or(|t| s.node_type.eq_ignore_ascii_case(t))
                && src.client.as_deref().is_none_or(|c| s.client.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(c)))
                && src.tag.as_deref().is_none_or(|t| s.tags.iter().any(|x| x.eq_ignore_ascii_case(t.trim_start_matches('#'))))
        };
        let today = chrono::Local::now().date_naive();
        let mut errors = BTreeMap::new();
        let formulas: Vec<(&Property, Result<Formula, String>)> =
            def.properties.iter().filter(|p| p.kind == "formula").map(|p| (p, Formula::parse(p.formula.as_deref().unwrap_or("")))).collect();

        let raw_value = |fm: &Value, s: &NodeSummary, key: &str| -> Value {
            match key {
                "title" => Value::String(s.title.clone()),
                "progress" => checks.get(&s.id).map_or(Value::Null, |(d, t)| json!(if *t == 0 { 0.0 } else { *d as f64 / *t as f64 })),
                _ => fm.get(key).cloned().unwrap_or(Value::Null),
            }
        };

        let mut rows: Vec<Row> = Vec::new();
        for (s, fm) in all.iter().filter(|(s, _)| in_source(s)) {
            let mut values = BTreeMap::new();
            for p in &def.properties {
                let val = match p.kind.as_str() {
                    "formula" | "rollup" => continue,
                    _ => raw_value(fm, s, &p.key),
                };
                values.insert(p.key.clone(), val);
            }
            // Rollups: follow a relation and combine a property of the related notes.
            for p in def.properties.iter().filter(|p| p.kind == "rollup") {
                let rel_key = p.relation.as_deref().unwrap_or("");
                let related: Vec<usize> = as_list(&raw_value(fm, s, rel_key)).iter().filter_map(|r| by_ref.get(&r.to_lowercase()).or_else(|| by_ref.get(r)).copied()).collect();
                let target = p.target.as_deref().unwrap_or("title");
                let vals: Vec<Value> = related.iter().map(|i| raw_value(&all[*i].1, &all[*i].0, target)).collect();
                let nums: Vec<f64> = vals.iter().filter_map(|v| v.as_f64().or_else(|| display(v).parse().ok())).collect();
                let out = match p.function.as_deref().unwrap_or("count") {
                    "count" => json!(related.len()),
                    "sum" => json!(nums.iter().sum::<f64>()),
                    "avg" => if nums.is_empty() { Value::Null } else { json!(nums.iter().sum::<f64>() / nums.len() as f64) },
                    "min" => nums.iter().cloned().fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.min(x)))).map_or(Value::Null, |x| json!(x)),
                    "max" => nums.iter().cloned().fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x)))).map_or(Value::Null, |x| json!(x)),
                    "percent_checked" => {
                        let done = vals.iter().filter(|v| v.as_bool() == Some(true) || matches!(display(v).to_lowercase().as_str(), "done" | "✓")).count();
                        if related.is_empty() { Value::Null } else { json!(done as f64 / related.len() as f64) }
                    }
                    _ => Value::Array(vals.iter().map(|v| Value::String(display(v))).collect()),
                };
                values.insert(p.key.clone(), out);
            }
            // Formulas see stored values, rollups and earlier formulas.
            for (p, f) in &formulas {
                let val = match f {
                    Ok(f) => {
                        let get = |k: &str| {
                            let key = def.properties.iter().find(|x| x.name.eq_ignore_ascii_case(k)).map_or(k, |x| x.key.as_str());
                            values.get(key).map(V::from_json).unwrap_or_else(|| V::from_json(&raw_value(fm, s, key)))
                        };
                        match f.eval(&get, today) {
                            Ok(v) => v.to_json(),
                            Err(e) => {
                                errors.insert(p.key.clone(), e);
                                Value::Null
                            }
                        }
                    }
                    Err(e) => {
                        errors.insert(p.key.clone(), e.clone());
                        Value::Null
                    }
                };
                values.insert(p.key.clone(), val);
            }
            let cover = def
                .properties
                .iter()
                .filter(|p| p.kind == "files")
                .flat_map(|p| as_list(values.get(&p.key).unwrap_or(&Value::Null)))
                .find(|f| is_image(f))
                .or_else(|| {
                    self.index.body(&s.id).ok().flatten().and_then(|b| {
                        super::markdown::extract_wikilinks(&b).into_iter().filter(|l| l.embed).map(|l| l.target).find(|t| is_image(t))
                    })
                })
                .and_then(|f| if f.contains('/') { Some(f) } else { self.index.resolve(&f).ok().flatten().map(|n| n.path) });
            rows.push(Row { id: s.id.clone(), path: s.path.clone(), title: s.title.clone(), values, checklist: checks.get(&s.id).copied(), cover });
        }

        let value_of = |r: &Row, key: &str| -> Value {
            if key == "title" {
                Value::String(r.title.clone())
            } else {
                r.values.get(key).cloned().unwrap_or(Value::Null)
            }
        };
        rows.retain(|r| v.filter.iter().all(|f| matches(&value_of(r, &f.key), f)));
        if v.sort.is_empty() {
            rows.sort_by_key(|r| r.title.to_lowercase());
        } else {
            rows.sort_by(|a, b| {
                for s in &v.sort {
                    let o = cmp_values(&value_of(a, &s.key), &value_of(b, &s.key));
                    let o = if s.desc { o.reverse() } else { o };
                    if o.is_ne() {
                        return o;
                    }
                }
                std::cmp::Ordering::Equal
            });
        }
        if let Some(l) = limit {
            rows.truncate(l);
        }

        let mut groups = Vec::new();
        if let Some(g) = v.group_by.as_deref().filter(|_| v.kind == "board") {
            let prop = def.properties.iter().find(|p| p.key == g);
            let mut order: Vec<Option<String>> = prop.map(|p| p.options.iter().cloned().map(Some).collect()).unwrap_or_default();
            for r in &rows {
                let key = as_list(&value_of(r, g)).into_iter().next().or_else(|| Some(display(&value_of(r, g))).filter(|s| !s.is_empty()));
                if !order.iter().any(|o| o.as_deref().map(str::to_lowercase) == key.as_deref().map(str::to_lowercase)) {
                    order.push(key);
                }
            }
            if !order.contains(&None) {
                order.push(None);
            }
            for o in order {
                let idx: Vec<usize> = rows
                    .iter()
                    .enumerate()
                    .filter(|(_, r)| {
                        let k = as_list(&value_of(r, g)).into_iter().next().or_else(|| Some(display(&value_of(r, g))).filter(|s| !s.is_empty()));
                        k.as_deref().map(str::to_lowercase) == o.as_deref().map(str::to_lowercase)
                    })
                    .map(|(i, _)| i)
                    .collect();
                groups.push(Group { value: o, rows: idx });
            }
        }

        let markdown = database_markdown(&db, &def, &v, &rows, &groups);
        Ok(DatabaseResult { database: db, def, view: v, rows, groups, markdown, errors })
    }

    /// Set values of one row (only the given keys change; `null` clears).
    pub fn set_row_values(&self, database: &str, row: &str, values: &Map<String, Value>) -> CoreResult<NodeSummary> {
        let (_, def) = self.database_def(database)?;
        let mut input = NoteInput { r#ref: Some(row.to_string()), ..Default::default() };
        let mut fields = Map::new();
        for (k, val) in values {
            let prop = def.properties.iter().find(|p| &p.key == k || p.name.eq_ignore_ascii_case(k));
            let key = prop.map_or(k.as_str(), |p| p.key.as_str());
            if matches!(prop.map(|p| p.kind.as_str()), Some("formula" | "rollup")) {
                return Err(CoreError::Invalid(format!("`{key}` is computed and cannot be set")));
            }
            if key == "title" {
                input.title = val.as_str().map(str::to_string);
            } else {
                fields.insert(key.to_string(), normalize(prop, val)?);
            }
        }
        input.fields = Some(fields);
        let (r, _) = self.write_note(&input)?;
        r.node.ok_or_else(|| CoreError::NotFound(row.to_string()))
    }

    /// Add a row: a new note in the database's folder with the given values.
    pub fn add_row(&self, database: &str, title: &str, values: &Map<String, Value>) -> CoreResult<NodeSummary> {
        let (db, def) = self.database_def(database)?;
        let folder = def.source.folder.clone().unwrap_or_else(|| "notes".into());
        let mut fields = Map::new();
        for (k, val) in values {
            let prop = def.properties.iter().find(|p| &p.key == k || p.name.eq_ignore_ascii_case(k));
            let key = prop.map_or(k.as_str(), |p| p.key.as_str());
            if key != "title" && !matches!(prop.map(|p| p.kind.as_str()), Some("formula" | "rollup")) {
                fields.insert(key.to_string(), normalize(prop, val)?);
            }
        }
        if let Some(c) = def.source.client.clone().or(db.client.clone()) {
            fields.entry("client").or_insert(Value::String(c));
        }
        if let Some(t) = &def.source.tag {
            fields.entry("tags").or_insert(json!([t.trim_start_matches('#')]));
        }
        let input = NoteInput {
            title: Some(if title.trim().is_empty() { "Untitled".into() } else { title.trim().to_string() }),
            node_type: Some(def.source.node_type.clone().unwrap_or_else(|| "note".into())),
            folder: Some(folder),
            fields: Some(fields),
            body: Some(String::new()),
            ..Default::default()
        };
        let (r, _) = self.write_note(&input)?;
        r.node.ok_or_else(|| CoreError::NotFound(title.to_string()))
    }

    /// Replace the schema, views or source of a database.
    pub fn save_database_def(&self, database: &str, def: &DatabaseDef) -> CoreResult<NodeSummary> {
        for p in &def.properties {
            if p.key.trim().is_empty() || !PROPERTY_TYPES.contains(&p.kind.as_str()) {
                return Err(CoreError::Invalid(format!("property `{}` has an empty key or an unknown type `{}`", p.name, p.kind)));
            }
            if let Some(f) = p.formula.as_deref().filter(|_| p.kind == "formula") {
                Formula::parse(f).map_err(|e| CoreError::Invalid(format!("formula of `{}`: {e}", p.name)))?;
            }
        }
        let mut fields = Map::new();
        fields.insert("properties".into(), serde_json::to_value(&def.properties)?);
        fields.insert("views".into(), serde_json::to_value(&def.views)?);
        fields.insert("source".into(), serde_json::to_value(&def.source)?);
        let (r, _) = self.write_note(&NoteInput { r#ref: Some(database.to_string()), fields: Some(fields), ..Default::default() })?;
        r.node.ok_or_else(|| CoreError::NotFound(database.to_string()))
    }

    /// A new database note with a starter schema; rows go to `<folder>/<title>/`.
    pub fn create_database(&self, title: &str, folder: &str, client: Option<&str>) -> CoreResult<NodeSummary> {
        let def = default_def();
        let mut fields = Map::new();
        fields.insert("properties".into(), serde_json::to_value(&def.properties)?);
        fields.insert("views".into(), serde_json::to_value(&def.views)?);
        let folder = folder.trim_matches('/');
        let rows = if folder.is_empty() { slugify(title) } else { format!("{folder}/{}", slugify(title)) };
        fields.insert("source".into(), json!({ "folder": rows }));
        let input = NoteInput {
            title: Some(title.to_string()),
            node_type: Some("database".into()),
            folder: Some(folder.to_string()),
            client: client.map(str::to_string),
            fields: Some(fields),
            body: Some(format!("# {title}\n\n")),
            ..Default::default()
        };
        let (r, _) = self.write_note(&input)?;
        r.node.ok_or_else(|| CoreError::NotFound(title.to_string()))
    }

    pub fn list_databases(&self) -> CoreResult<Vec<NodeSummary>> {
        Ok(self.index.markdown_with_frontmatter()?.into_iter().filter(|(s, _)| s.node_type == "database").map(|(s, _)| s).collect())
    }
}

fn is_image(f: &str) -> bool {
    let f = f.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".svg"].iter().any(|e| f.ends_with(e))
}

/// Coerce a value to its property type (numbers from text, lists for multi-select, ...).
fn normalize(prop: Option<&Property>, v: &Value) -> CoreResult<Value> {
    let Some(p) = prop else { return Ok(v.clone()) };
    if v.is_null() {
        return Ok(Value::Null);
    }
    Ok(match (p.kind.as_str(), v) {
        ("number", Value::String(s)) => {
            let n: f64 = s.trim().replace(',', ".").parse().map_err(|_| CoreError::Invalid(format!("`{}` expects a number, got `{s}`", p.name)))?;
            json!(n)
        }
        ("checkbox", Value::String(s)) => json!(matches!(s.to_lowercase().as_str(), "true" | "yes" | "1" | "x" | "✓")),
        ("multi_select" | "relation" | "files", Value::String(s)) => json!(as_list(&Value::String(s.clone()))),
        ("date", Value::String(s)) if !s.is_empty() => {
            s.parse::<super::node::DueDate>().map_err(|e| CoreError::Invalid(e.to_string()))?;
            Value::String(s.clone())
        }
        _ => v.clone(),
    })
}

fn md_cell(s: &str) -> String {
    s.replace('|', "\\|").replace('\n', " ")
}

/// The view as Markdown: a table, or one table per board column.
pub fn database_markdown(db: &NodeSummary, def: &DatabaseDef, v: &View, rows: &[Row], groups: &[Group]) -> String {
    let props: Vec<&Property> = if v.columns.is_empty() {
        def.properties.iter().collect()
    } else {
        v.columns.iter().filter_map(|c| def.properties.iter().find(|p| &p.key == c)).collect()
    };
    let header = format!("| Title | {} |\n|{}", props.iter().map(|p| md_cell(&p.name)).collect::<Vec<_>>().join(" | "), " --- |".repeat(props.len() + 1));
    let line = |r: &Row| {
        let mut cells = vec![format!("[[{}]]", md_cell(&r.title))];
        for p in &props {
            let mut c = md_cell(&display(r.values.get(&p.key).unwrap_or(&Value::Null)));
            if p.format.as_deref() == Some("percent") {
                if let Some(n) = r.values.get(&p.key).and_then(Value::as_f64) {
                    c = format!("{}%", (n * 100.0).round());
                }
            }
            cells.push(c);
        }
        format!("| {} |", cells.join(" | "))
    };
    let mut out = format!("## Database “{}” · view “{}” ({}) · {} rows\n\n", db.title, v.name, v.kind, rows.len());
    let mut schema: Vec<String> = def
        .properties
        .iter()
        .map(|p| {
            let mut s = format!("{} (`{}`, {}", p.name, p.key, p.kind);
            if !p.options.is_empty() {
                s.push_str(&format!(": {}", p.options.join(" / ")));
            }
            if let Some(f) = &p.formula {
                s.push_str(&format!(" = {f}"));
            }
            s.push(')');
            s
        })
        .collect();
    if schema.is_empty() {
        schema.push("no properties".into());
    }
    out.push_str(&format!("Properties: {}\n", schema.join(", ")));
    if !v.filter.is_empty() {
        out.push_str(&format!("Filter: {}\n", v.filter.iter().map(|f| format!("{} {} {}", f.key, f.op, display(&f.value))).collect::<Vec<_>>().join(" and ")));
    }
    out.push('\n');
    if groups.is_empty() {
        out.push_str(&header);
        out.push('\n');
        for r in rows {
            out.push_str(&line(r));
            out.push('\n');
        }
    } else {
        for g in groups {
            out.push_str(&format!("### {} ({})\n\n", g.value.as_deref().unwrap_or("No value"), g.rows.len()));
            if g.rows.is_empty() {
                out.push_str("(empty)\n\n");
                continue;
            }
            out.push_str(&header);
            out.push('\n');
            for i in &g.rows {
                out.push_str(&line(&rows[*i]));
                out.push('\n');
            }
            out.push('\n');
        }
    }
    out.trim_end().to_string() + "\n"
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
    fn create_add_rows_formulas_and_board() {
        let (_d, v) = vault();
        let db = v.create_database("Leads", "clients/acme-corp", Some("Acme Corp")).unwrap();
        let (_, mut def) = v.database_def(&db.id).unwrap();
        def.properties.push(Property { key: "value".into(), name: "Value".into(), kind: "number".into(), ..Default::default() });
        def.properties.push(Property { key: "weighted".into(), name: "Weighted".into(), kind: "formula".into(), formula: Some("if(status == \"Done\", value, value * 0.4)".into()), ..Default::default() });
        def.views.push(View { name: "Big".into(), kind: "table".into(), filter: vec![Filter { key: "value".into(), op: "gte".into(), value: json!(1000) }], sort: vec![Sort { key: "value".into(), desc: true }], ..Default::default() });
        v.save_database_def(&db.id, &def).unwrap();

        let mut vals = Map::new();
        vals.insert("Status".into(), json!("In progress"));
        vals.insert("value".into(), json!("1500"));
        let a = v.add_row(&db.id, "Globex deal", &vals).unwrap();
        assert!(a.path.starts_with("clients/acme-corp/leads/"), "{}", a.path);
        assert_eq!(a.client.as_deref(), Some("Acme Corp"));
        let mut vals = Map::new();
        vals.insert("value".into(), json!(400));
        vals.insert("status".into(), json!("Done"));
        let b = v.add_row(&db.id, "Small deal", &vals).unwrap();

        let r = v.query_database(&db.id, None, &[], None).unwrap();
        assert_eq!(r.rows.len(), 2);
        let big = r.rows.iter().find(|x| x.id == a.id).unwrap();
        assert_eq!(big.values["weighted"], json!(600.0));
        assert_eq!(r.rows.iter().find(|x| x.id == b.id).unwrap().values["weighted"], json!(400.0));

        let board = v.query_database(&db.id, Some("Board"), &[], None).unwrap();
        let names: Vec<Option<&str>> = board.groups.iter().map(|g| g.value.as_deref()).collect();
        assert_eq!(names, vec![Some("Not started"), Some("In progress"), Some("Done"), None]);
        assert_eq!(board.groups[1].rows.len(), 1);
        assert!(board.markdown.contains("### In progress (1)"), "{}", board.markdown);

        let filtered = v.query_database(&db.id, Some("Big"), &[], None).unwrap();
        assert_eq!(filtered.rows.len(), 1);
        assert!(filtered.markdown.contains("| [[Globex deal]] | In progress |"), "{}", filtered.markdown);

        let mut set = Map::new();
        set.insert("status".into(), json!("Done"));
        v.set_row_values(&db.id, &a.id, &set).unwrap();
        let r = v.query_database(&db.id, None, &[], None).unwrap();
        assert_eq!(r.rows.iter().find(|x| x.id == a.id).unwrap().values["weighted"], json!(1500.0));
        let mut bad = Map::new();
        bad.insert("weighted".into(), json!(1));
        assert!(v.set_row_values(&db.id, &a.id, &bad).is_err(), "computed values are read-only");
        let mut bad = Map::new();
        bad.insert("value".into(), json!("lots"));
        assert!(v.set_row_values(&db.id, &a.id, &bad).is_err(), "numbers are checked");
    }

    #[test]
    fn demo_deals_pipeline() {
        let (_d, v) = vault();
        let r = v.query_database("Deals", Some("Pipeline"), &[], None).unwrap();
        assert_eq!(r.rows.len(), 4);
        let neg = r.groups.iter().find(|g| g.value.as_deref() == Some("Negotiation")).unwrap();
        let deal = &r.rows[neg.rows[0]];
        assert_eq!(deal.values["weighted"], json!(50400.0));
        assert_eq!(deal.checklist, Some((2, 4)));
        let open = v.query_database("Deals", Some("Open"), &[], None).unwrap();
        assert_eq!(open.rows.len(), 3);
    }

    #[test]
    fn rollups_and_checklists_over_existing_notes() {
        let (dir, v) = vault();
        // A database over all tasks of Acme with a rollup over the parent relation's children.
        std::fs::write(
            dir.path().join("acme-tasks.md"),
            "---\nid: db-acme\ntitle: Acme tasks\ntype: database\nsource: { type: task, client: Acme Corp }\nproperties:\n  - { key: status, name: Status, type: select }\n  - { key: due_date, name: Due, type: date }\n  - { key: progress, name: Progress, type: number, format: percent }\n  - { key: late, name: Late, type: formula, formula: \"!empty(due_date) && days_until(due_date) < 0 && status != \\\"done\\\"\" }\nviews:\n  - { name: Open, kind: table, filter: [{ key: status, op: ne, value: done }], sort: [{ key: due_date }] }\n---\n# Acme tasks\n",
        )
        .unwrap();
        v.full_scan().unwrap();
        let r = v.query_database("Acme tasks", Some("Open"), &[], None).unwrap();
        assert!(!r.rows.is_empty());
        assert!(r.rows.iter().all(|x| x.values["status"] != json!("done")));
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        assert!(r.markdown.contains("Late (`late`, formula"), "{}", r.markdown);
        let dbs = v.list_databases().unwrap();
        assert!(dbs.iter().any(|d| d.title == "Acme tasks"));
    }
}
