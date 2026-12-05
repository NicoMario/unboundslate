//! Databases (Notion / Trello style) on plain Markdown.
//!
//! A database is a note with `type: database`. Its frontmatter holds the
//! schema (`properties`), the `views` (table, board, gallery, list,
//! calendar, timeline) and the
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
    /// Task notes and actionable Markdown checkboxes, as reported by Work.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub work: bool,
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
    /// Relation: the database its targets are rows of (id, title or path) ...
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub database: Option<String>,
    /// ... and the relation property on the targets that mirrors this one.
    /// Set, the relation is two-way: changing one side updates the other.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inverse: Option<String>,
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
    /// table, board, gallery, list, calendar, timeline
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
    /// Calendar and timeline: the date property that places a row (its start).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_by: Option<String>,
    /// Timeline: the date property where a bar ends (one day long when unset or empty).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_by: Option<String>,
}

pub const VIEW_KINDS: &[&str] = &["table", "board", "gallery", "list", "calendar", "timeline"];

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checkbox: Option<super::work::CheckboxRef>,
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

/// A note seen as a row of its database (the page properties panel).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RowContext {
    pub database: NodeSummary,
    pub def: DatabaseDef,
    pub row: Row,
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

    /// Rows with stored and computed values (formulas, rollups, checklists,
    /// covers). `only` restricts the result to one row id.
    fn compute_rows(&self, db: &NodeSummary, def: &DatabaseDef, only: Option<&str>) -> CoreResult<(Vec<Row>, BTreeMap<String, String>)> {
        let mut all = self.index.markdown_with_frontmatter()?;
        let file_count = all.len();
        let mut work_rows = HashMap::new();
        if def.source.work {
            for item in self.work_items(def.source.client.as_deref(), None)? {
                if let Some(cb) = &item.checkbox {
                    let fm = self.index.frontmatter_json(&cb.note_id)?.unwrap_or(Value::Null);
                    all.push((item.task.clone(), fm));
                }
                work_rows.insert(item.task.id.clone(), item);
            }
        }
        let checks = self.index.checkbox_counts()?;
        let by_ref: HashMap<String, usize> = all[..file_count]
            .iter()
            .enumerate()
            .flat_map(|(i, (s, _))| [(s.id.clone(), i), (s.title.to_lowercase(), i), (s.path.clone(), i)])
            .collect();
        let today = chrono::Local::now().date_naive();
        let mut errors = BTreeMap::new();
        let formulas: Vec<(&Property, Result<Formula, String>)> =
            def.properties.iter().filter(|p| p.kind == "formula").map(|p| (p, Formula::parse(p.formula.as_deref().unwrap_or("")))).collect();

        let raw_value = |fm: &Value, s: &NodeSummary, key: &str| -> Value {
            if let Some(item) = work_rows.get(&s.id) {
                match key {
                    "done" => return json!(item.done),
                    "days_until_due" => return json!(item.days_until_due),
                    "due_date" => return json!(s.due_date),
                    "status" => return json!(s.status),
                    "client" => return json!(s.client),
                    "project" => return json!(s.project),
                    "assignee" => return json!(item.assignee),
                    _ => {}
                }
            }
            match key {
                "title" => Value::String(s.title.clone()),
                "progress" => checks.get(&s.id).map_or(Value::Null, |(d, t)| json!(if *t == 0 { 0.0 } else { *d as f64 / *t as f64 })),
                _ => fm.get(key).cloned().unwrap_or(Value::Null),
            }
        };

        let mut rows: Vec<Row> = Vec::new();
        for (s, fm) in all.iter().filter(|(s, _)| only.is_none_or(|o| o == s.id) && (!def.source.work || work_rows.contains_key(&s.id)) && in_source(db, &def.source, s)) {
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
            rows.push(Row { id: s.id.clone(), path: s.path.clone(), title: s.title.clone(), values, checkbox: work_rows.get(&s.id).and_then(|i| i.checkbox.clone()), checklist: checks.get(&s.id).copied(), cover });
        }
        Ok((rows, errors))
    }

    /// Rows, computed values, the chosen view (by name or the first) applied.
    pub fn query_database(&self, reference: &str, view: Option<&str>, extra_filter: &[Filter], limit: Option<usize>) -> CoreResult<DatabaseResult> {
        let (db, def) = self.database_def(reference)?;
        let mut v = match view {
            Some(name) => def.views.iter().find(|x| x.name.eq_ignore_ascii_case(name)).cloned().ok_or_else(|| CoreError::NotFound(format!("view `{name}`")))?,
            None => def.views[0].clone(),
        };
        v.filter.extend(extra_filter.iter().cloned());
        // Calendar and timeline need a date: the first date property unless chosen.
        if matches!(v.kind.as_str(), "calendar" | "timeline") {
            let dates: Vec<&str> = def.properties.iter().filter(|p| p.kind == "date").map(|p| p.key.as_str()).collect();
            if v.date_by.is_none() {
                v.date_by = dates.first().map(|s| s.to_string());
            }
            if v.kind == "timeline" && v.end_by.is_none() {
                v.end_by = dates.iter().find(|d| Some(**d) != v.date_by.as_deref()).map(|s| s.to_string());
            }
        }

        let (mut rows, errors) = self.compute_rows(&db, &def, None)?;

        let value_of = |r: &Row, key: &str| -> Value {
            if key == "title" {
                Value::String(r.title.clone())
            } else {
                r.values.get(key).cloned().unwrap_or(Value::Null)
            }
        };
        rows.retain(|r| v.filter.iter().all(|f| matches(&value_of(r, &f.key), f)));
        let mut sort = v.sort.clone();
        if sort.is_empty() {
            if let Some(d) = v.date_by.clone().filter(|_| matches!(v.kind.as_str(), "calendar" | "timeline")) {
                sort.push(Sort { key: d, desc: false });
            }
        }
        if sort.is_empty() {
            rows.sort_by_key(|r| r.title.to_lowercase());
        } else {
            rows.sort_by(|a, b| {
                for s in &sort {
                    let o = cmp_values(&value_of(a, &s.key), &value_of(b, &s.key));
                    let o = if s.desc { o.reverse() } else { o };
                    if o.is_ne() {
                        return o;
                    }
                }
                a.title.to_lowercase().cmp(&b.title.to_lowercase())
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
    /// Two-way relations (`inverse`) update the related rows as well.
    pub fn set_row_values(&self, database: &str, row: &str, values: &Map<String, Value>) -> CoreResult<NodeSummary> {
        let _guard = self.write_lock()?; // --- data safety ---
        let (_, def) = self.database_def(database)?;
        let input = self.row_values_input(database, row, values)?;
        let fields = input.fields.clone().unwrap_or_default();
        // Relation lists before the change, for the inverse side.
        let current = self.index.resolve(row)?.ok_or_else(|| CoreError::NotFound(row.to_string()))?;
        let fm_before = self.index.frontmatter_json(&current.id)?.unwrap_or(Value::Null);
        let two_way: Vec<(&Property, Vec<String>)> = def
            .properties
            .iter()
            .filter(|p| p.kind == "relation" && p.inverse.as_deref().is_some_and(|i| !i.is_empty()) && fields.contains_key(&p.key))
            .map(|p| (p, as_list(fm_before.get(&p.key).unwrap_or(&Value::Null))))
            .collect();
        let (r, _) = self.write_note(&input)?;
        let node = r.node.ok_or_else(|| CoreError::NotFound(row.to_string()))?;
        for (p, before) in two_way {
            let after = as_list(fields.get(&p.key).unwrap_or(&Value::Null));
            self.sync_inverse(&node, p, &before, &after)?;
        }
        Ok(node)
    }

    // --- data safety ---
    /// The `write_note` input that `set_row_values` runs for the row itself
    /// (dry runs pass it with `dry_run: true`; inverse relations are not shown).
    pub fn row_values_input(&self, database: &str, row: &str, values: &Map<String, Value>) -> CoreResult<NoteInput> {
        let (_, def) = self.database_def(database)?;
        if def.source.work && row.starts_with("cb:") {
            return Err(CoreError::Invalid("Edit this checkbox in its source note or Work.".into()));
        }
        let mut input = NoteInput { r#ref: Some(row.to_string()), ..Default::default() };
        let mut fields = Map::new();
        for (k, val) in values {
            let prop = def.properties.iter().find(|p| &p.key == k || p.name.eq_ignore_ascii_case(k));
            let key = prop.map_or(k.as_str(), |p| p.key.as_str());
            if (def.source.work && matches!(key, "done" | "days_until_due")) || matches!(prop.map(|p| p.kind.as_str()), Some("formula" | "rollup")) {
                return Err(CoreError::Invalid(format!("`{key}` is computed and cannot be set")));
            }
            if key == "title" {
                input.title = val.as_str().map(str::to_string);
            } else {
                fields.insert(key.to_string(), normalize(prop, val)?);
            }
        }
        input.fields = Some(fields);
        Ok(input)
    }

    /// Add a row: a new note in the database's folder with the given values.
    pub fn add_row(&self, database: &str, title: &str, values: &Map<String, Value>) -> CoreResult<NodeSummary> {
        let _guard = self.write_lock()?; // --- data safety ---
        let (_, def) = self.database_def(database)?;
        let input = self.add_row_input(database, title, values)?;
        let fields = input.fields.clone().unwrap_or_default();
        let (r, _) = self.write_note(&input)?;
        let node = r.node.ok_or_else(|| CoreError::NotFound(title.to_string()))?;
        for p in def.properties.iter().filter(|p| p.kind == "relation" && p.inverse.is_some()) {
            if let Some(v) = fields.get(&p.key) {
                self.sync_inverse(&node, p, &[], &as_list(v))?;
            }
        }
        Ok(node)
    }

    // --- data safety ---
    /// The `write_note` input that `add_row` runs (dry runs pass it with `dry_run: true`).
    pub fn add_row_input(&self, database: &str, title: &str, values: &Map<String, Value>) -> CoreResult<NoteInput> {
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
            node_type: Some(def.source.node_type.clone().unwrap_or_else(|| if def.source.work { "task" } else { "note" }.into())),
            folder: Some(folder),
            fields: Some(fields.clone()),
            body: Some(String::new()),
            ..Default::default()
        };
        Ok(input)
    }

    /// Two-way relations: `row`'s relation `prop` went from `before` to
    /// `after`; add `row` to the inverse list of every newly related note and
    /// remove it from the notes that are no longer related. Returns the
    /// paths of the notes that changed. Writes raw fields, so the other side
    /// does not sync back.
    fn sync_inverse(&self, row: &NodeSummary, prop: &Property, before: &[String], after: &[String]) -> CoreResult<Vec<String>> {
        let Some(inv) = prop.inverse.as_deref().map(str::trim).filter(|i| !i.is_empty()) else { return Ok(vec![]) };
        let resolve = |r: &str| self.index.resolve(r).ok().flatten();
        let ids = |list: &[String]| -> Vec<NodeSummary> {
            let mut out: Vec<NodeSummary> = Vec::new();
            for n in list.iter().filter_map(|r| resolve(r)) {
                if !out.iter().any(|x| x.id == n.id) {
                    out.push(n);
                }
            }
            out
        };
        let (old, new) = (ids(before), ids(after));
        let changes = new
            .iter()
            .filter(|n| !old.iter().any(|o| o.id == n.id))
            .map(|n| (n, true))
            .chain(old.iter().filter(|o| !new.iter().any(|n| n.id == o.id)).map(|n| (n, false)));
        let mut changed = Vec::new();
        for (target, add) in changes {
            if target.kind != "markdown" || (target.id == row.id && inv == prop.key) {
                continue;
            }
            let fm = self.index.frontmatter_json(&target.id)?.unwrap_or(Value::Null);
            let mut items: Vec<Value> = match fm.get(inv) {
                Some(Value::Array(a)) => a.clone(),
                Some(v @ Value::String(_)) => as_list(v).into_iter().map(Value::String).collect(),
                _ => vec![],
            };
            let refers = |v: &Value| v.as_str().and_then(&resolve).is_some_and(|n| n.id == row.id);
            let has = items.iter().any(refers);
            if add == has {
                continue;
            }
            if add {
                let wiki = items.iter().any(|v| v.as_str().is_some_and(|s| s.trim_start().starts_with("[[")));
                items.push(Value::String(if wiki { format!("[[{}]]", row.title) } else { row.title.clone() }));
            } else {
                items.retain(|v| !refers(v));
            }
            let mut fields = Map::new();
            fields.insert(inv.to_string(), if items.is_empty() { Value::Null } else { Value::Array(items) });
            self.write_note(&NoteInput { r#ref: Some(target.id.clone()), fields: Some(fields), ..Default::default() })?;
            changed.push(target.path.clone());
        }
        Ok(changed)
    }

    /// Replace the schema, views or source of a database. A relation that
    /// becomes two-way gets its inverse property in the target database
    /// (created when missing) and the existing values are mirrored.
    pub fn save_database_def(&self, database: &str, def: &DatabaseDef) -> CoreResult<NodeSummary> {
        let (db, old) = self.database_def(database)?;
        let saved = self.write_database_def(database, def)?;
        for p in def.properties.iter().filter(|p| p.kind == "relation") {
            let Some(inv) = p.inverse.as_deref().map(str::trim).filter(|i| !i.is_empty()) else { continue };
            let was = old.properties.iter().find(|x| x.key == p.key);
            if was.is_some_and(|w| w.inverse == p.inverse && w.database == p.database && w.kind == "relation") {
                continue;
            }
            // The other side: a relation property pointing back.
            if let Some(target) = p.database.as_deref().filter(|t| !t.trim().is_empty()) {
                let (tdb, mut tdef) = self.database_def(target)?;
                if tdb.id != db.id || inv != p.key {
                    match tdef.properties.iter_mut().find(|x| x.key == inv) {
                        Some(x) if x.kind == "relation" && x.inverse.as_deref() == Some(p.key.as_str()) => {}
                        Some(x) if x.kind == "relation" || x.kind == "text" => {
                            x.kind = "relation".into();
                            x.inverse = Some(p.key.clone());
                            x.database = Some(db.id.clone());
                            self.write_database_def(&tdb.id, &tdef)?;
                        }
                        Some(x) => return Err(CoreError::Invalid(format!("`{inv}` in “{}” is a {} property, not a relation", tdb.title, x.kind))),
                        None => {
                            tdef.properties.push(Property {
                                key: inv.to_string(),
                                name: db.title.clone(),
                                kind: "relation".into(),
                                database: Some(db.id.clone()),
                                inverse: Some(p.key.clone()),
                                ..Default::default()
                            });
                            self.write_database_def(&tdb.id, &tdef)?;
                        }
                    }
                }
            }
            // Mirror the values that already exist.
            let (rows, _) = self.compute_rows(&db, def, None)?;
            for r in rows {
                let list = as_list(r.values.get(&p.key).unwrap_or(&Value::Null));
                if list.is_empty() {
                    continue;
                }
                if let Some(s) = self.index.get_summary(&r.id)? {
                    self.sync_inverse(&s, p, &[], &list)?;
                }
            }
        }
        Ok(saved)
    }

    fn write_database_def(&self, database: &str, def: &DatabaseDef) -> CoreResult<NodeSummary> {
        for p in &def.properties {
            if p.key.trim().is_empty() || !PROPERTY_TYPES.contains(&p.kind.as_str()) {
                return Err(CoreError::Invalid(format!("property `{}` has an empty key or an unknown type `{}`", p.name, p.kind)));
            }
            if let Some(f) = p.formula.as_deref().filter(|_| p.kind == "formula") {
                Formula::parse(f).map_err(|e| CoreError::Invalid(format!("formula of `{}`: {e}", p.name)))?;
            }
        }
        for v in &def.views {
            if !VIEW_KINDS.contains(&v.kind.as_str()) {
                return Err(CoreError::Invalid(format!("view `{}` has an unknown kind `{}`", v.name, v.kind)));
            }
        }
        let mut fields = Map::new();
        fields.insert("properties".into(), serde_json::to_value(&def.properties)?);
        fields.insert("views".into(), serde_json::to_value(&def.views)?);
        fields.insert("source".into(), serde_json::to_value(&def.source)?);
        let (r, _) = self.write_note(&NoteInput { r#ref: Some(database.to_string()), fields: Some(fields), ..Default::default() })?;
        r.node.ok_or_else(|| CoreError::NotFound(database.to_string()))
    }

    /// The database a note is a row of, with the schema and the row's values
    /// (formulas and rollups computed). `None` when it belongs to none.
    pub fn database_row(&self, note: &str) -> CoreResult<Option<RowContext>> {
        let s = self.index.resolve(note)?.ok_or_else(|| CoreError::NotFound(note.to_string()))?;
        if s.kind != "markdown" || s.node_type == "database" {
            return Ok(None);
        }
        for d in self.list_databases()? {
            let Ok((db, def)) = self.database_def(&d.id) else { continue };
            if !in_source(&db, &def.source, &s) {
                continue;
            }
            let (rows, errors) = self.compute_rows(&db, &def, Some(&s.id))?;
            if let Some(row) = rows.into_iter().next() {
                return Ok(Some(RowContext { database: db, def, row, errors }));
            }
        }
        Ok(None)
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

    pub fn create_weekly_review(&self, client: Option<&str>) -> CoreResult<NodeSummary> {
        let _guard = self.write_lock()?;
        let properties = json!([
            {"key":"due_date","name":"Due","type":"date"},
            {"key":"client","name":"Client","type":"select"},
            {"key":"status","name":"Status","type":"select"},
            {"key":"days_until_due","name":"Days until due","type":"number"},
            {"key":"done","name":"Completed","type":"checkbox"}
        ]);
        let open = json!({"key":"done","op":"eq","value":false});
        let views = json!([
            {"name":"Due or overdue","kind":"list","sort":[{"key":"due_date"}],"filter":[open,{"key":"days_until_due","op":"lte","value":6}]},
            {"name":"No due date","kind":"list","filter":[open,{"key":"due_date","op":"empty"}]},
            {"name":"All open","kind":"table","filter":[open]}
        ]);
        let input = NoteInput {
            title: Some("Weekly review".into()), node_type: Some("database".into()),
            folder: Some("databases".into()), client: client.map(str::to_owned),
            fields: Some(Map::from_iter([
                ("properties".into(), properties), ("views".into(), views),
                ("source".into(), json!({"work":true,"client":client})),
            ])), ..Default::default()
        };
        self.write_note(&input)?.0.node.ok_or_else(|| CoreError::NotFound("weekly review".into()))
    }

    pub fn list_databases(&self) -> CoreResult<Vec<NodeSummary>> {
        self.index.list_types(None, &["database"])
    }
}

/// True when `s` is a row of the database `db` with this source.
fn in_source(db: &NodeSummary, src: &Source, s: &NodeSummary) -> bool {
    s.id != db.id
        && s.node_type != "database"
        && (!src.work || super::work::WORK_TYPES.contains(&s.node_type.as_str()) || matches!(s.node_type.as_str(), "milestone" | "checkbox"))
        && src.folder.as_deref().is_none_or(|f| s.path.starts_with(&format!("{}/", f.trim_matches('/'))))
        && src.node_type.as_deref().is_none_or(|t| s.node_type.eq_ignore_ascii_case(t))
        && src.client.as_deref().is_none_or(|c| s.client.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(c)))
        && src.tag.as_deref().is_none_or(|t| s.tags.iter().any(|x| x.eq_ignore_ascii_case(t.trim_start_matches('#'))))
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
    if let (true, Some(start)) = (matches!(v.kind.as_str(), "calendar" | "timeline"), v.date_by.as_deref()) {
        // Calendar and timeline: rows in date order with their span.
        let timeline = v.kind == "timeline";
        let props: Vec<&&Property> = props.iter().filter(|p| p.key != start && Some(p.key.as_str()) != v.end_by.as_deref()).collect();
        let day = |r: &Row, k: Option<&str>| k.and_then(|k| r.values.get(k)).map(display).filter(|s| !s.is_empty());
        out.push_str(&format!(
            "Placed by: {}{}\n\n| {} | Title | {} |\n|{}",
            start,
            v.end_by.as_deref().filter(|_| timeline).map(|e| format!(" → {e}")).unwrap_or_default(),
            if timeline { "Start | End | Days" } else { "Date" },
            props.iter().map(|p| md_cell(&p.name)).collect::<Vec<_>>().join(" | "),
            " --- |".repeat(props.len() + if timeline { 4 } else { 2 })
        ));
        out.push('\n');
        let (dated, undated): (Vec<&Row>, Vec<&Row>) = rows.iter().partition(|r| day(r, Some(start)).is_some());
        for r in dated.iter().chain(undated.iter()) {
            let s = day(r, Some(start));
            let mut cells = vec![s.clone().unwrap_or_else(|| "No date".into())];
            if timeline {
                let e = day(r, v.end_by.as_deref()).filter(|e| s.as_deref().is_some_and(|s| e.as_str() >= s)).or(s.clone());
                let days = match (s.as_deref().and_then(|x| x.get(..10)?.parse::<chrono::NaiveDate>().ok()), e.as_deref().and_then(|x| x.get(..10)?.parse::<chrono::NaiveDate>().ok())) {
                    (Some(a), Some(b)) => ((b - a).num_days() + 1).to_string(),
                    _ => String::new(),
                };
                cells.push(e.unwrap_or_default());
                cells.push(days);
            }
            cells.push(format!("[[{}]]", md_cell(&r.title)));
            for p in &props {
                cells.push(md_cell(&display(r.values.get(&p.key).unwrap_or(&Value::Null))));
            }
            out.push_str(&format!("| {} |\n", cells.join(" | ")));
        }
    } else if groups.is_empty() {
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

    #[test]
    fn calendar_and_timeline_views() {
        let (_d, v) = vault();
        let db = v.create_database("Launches", "", None).unwrap();
        let (_, mut def) = v.database_def(&db.id).unwrap();
        def.properties.push(Property { key: "end_date".into(), name: "End".into(), kind: "date".into(), ..Default::default() });
        def.views.push(View { name: "Month".into(), kind: "calendar".into(), ..Default::default() });
        def.views.push(View { name: "Plan".into(), kind: "timeline".into(), ..Default::default() });
        v.save_database_def(&db.id, &def).unwrap();
        let mut bad = def.clone();
        bad.views.push(View { name: "X".into(), kind: "pie".into(), ..Default::default() });
        assert!(v.save_database_def(&db.id, &bad).is_err(), "unknown view kinds are refused");

        let row = |t: &str, start: Option<&str>, end: Option<&str>| {
            let mut m = Map::new();
            if let Some(s) = start {
                m.insert("due_date".into(), json!(s));
            }
            if let Some(e) = end {
                m.insert("end_date".into(), json!(e));
            }
            v.add_row(&db.id, t, &m).unwrap()
        };
        row("Beta", Some("2026-12-03"), Some("2026-12-05"));
        row("Alpha", Some("2026-11-28"), None);
        row("Someday", None, None);

        let cal = v.query_database(&db.id, Some("Month"), &[], None).unwrap();
        assert_eq!(cal.view.date_by.as_deref(), Some("due_date"), "the first date property places rows");
        let titles: Vec<&str> = cal.rows.iter().map(|r| r.title.as_str()).collect();
        assert_eq!(titles, vec!["Alpha", "Beta", "Someday"], "date order, undated last");
        assert!(cal.markdown.contains("| Date | Title |"), "{}", cal.markdown);
        assert!(cal.markdown.contains("| 2026-11-28 | [[Alpha]] |"), "{}", cal.markdown);
        assert!(cal.markdown.contains("| No date | [[Someday]] |"), "{}", cal.markdown);

        let tl = v.query_database(&db.id, Some("Plan"), &[], None).unwrap();
        assert_eq!(tl.view.end_by.as_deref(), Some("end_date"));
        assert!(tl.markdown.contains("Placed by: due_date → end_date"), "{}", tl.markdown);
        assert!(tl.markdown.contains("| 2026-12-03 | 2026-12-05 | 3 | [[Beta]] |"), "{}", tl.markdown);
        assert!(tl.markdown.contains("| 2026-11-28 | 2026-11-28 | 1 | [[Alpha]] |"), "one-day bar without an end: {}", tl.markdown);

        // Dragging a bar or a calendar entry is a date change of the row.
        let alpha = tl.rows.iter().find(|r| r.title == "Alpha").unwrap();
        let mut set = Map::new();
        set.insert("due_date".into(), json!("2026-12-10"));
        v.set_row_values(&db.id, &alpha.id, &set).unwrap();
        let cal = v.query_database(&db.id, Some("Month"), &[], None).unwrap();
        assert_eq!(cal.rows[1].title, "Alpha");
    }

    #[test]
    fn two_way_relations_and_rollups() {
        let (dir, v) = vault();
        let projects = v.create_database("Projects", "work", None).unwrap();
        let tasks = v.create_database("Tasks", "work", None).unwrap();
        let (_, mut pdef) = v.database_def(&projects.id).unwrap();
        pdef.properties.push(Property { key: "tasks".into(), name: "Tasks".into(), kind: "relation".into(), database: Some(tasks.id.clone()), inverse: Some("project_of".into()), ..Default::default() });
        pdef.properties.push(Property { key: "open".into(), name: "Open".into(), kind: "rollup".into(), relation: Some("tasks".into()), target: Some("status".into()), function: Some("count".into()), ..Default::default() });
        v.save_database_def(&projects.id, &pdef).unwrap();
        // The inverse property was created in Tasks.
        let (_, tdef) = v.database_def(&tasks.id).unwrap();
        let inv = tdef.properties.iter().find(|p| p.key == "project_of").expect("inverse property created");
        assert_eq!(inv.kind, "relation");
        assert_eq!(inv.inverse.as_deref(), Some("tasks"));
        assert_eq!(inv.database.as_deref(), Some(projects.id.as_str()));

        let t1 = v.add_row(&tasks.id, "Write spec", &Map::new()).unwrap();
        let t2 = v.add_row(&tasks.id, "Ship it", &Map::new()).unwrap();
        let mut vals = Map::new();
        vals.insert("Tasks".into(), json!("Write spec, Ship it"));
        let p = v.add_row(&projects.id, "Launch", &vals).unwrap();
        let fm = |id: &str| v.index.frontmatter_json(id).unwrap().unwrap();
        assert_eq!(fm(&t1.id)["project_of"], json!(["Launch"]));
        assert_eq!(fm(&t2.id)["project_of"], json!(["Launch"]));

        // Removing on one side removes the other side; the rollup follows.
        let mut set = Map::new();
        set.insert("tasks".into(), json!(["Write spec"]));
        v.set_row_values(&projects.id, &p.id, &set).unwrap();
        assert!(fm(&t2.id).get("project_of").is_none(), "{:?}", fm(&t2.id));
        let r = v.query_database(&projects.id, None, &[], None).unwrap();
        assert_eq!(r.rows[0].values["open"], json!(1));

        // Editing the inverse side updates the project, in the same style ([[links]] stay links).
        let p2 = v.add_row(&projects.id, "Retro", &Map::new()).unwrap();
        let mut set = Map::new();
        set.insert("project_of".into(), json!(["[[Retro]]"]));
        v.set_row_values(&tasks.id, &t2.id, &set).unwrap();
        assert_eq!(fm(&p2.id)["tasks"], json!(["Ship it"]));
        let r = v.query_database(&projects.id, None, &[], None).unwrap();
        let retro = r.rows.iter().find(|x| x.title == "Retro").unwrap();
        assert_eq!(retro.values["open"], json!(1));
        let text = std::fs::read_to_string(dir.path().join(&t2.path)).unwrap();
        assert!(text.contains("project_of:\n- '[[Retro]]'") || text.contains("[[Retro]]"), "{text}");

        // Turning on two-way for an existing relation mirrors the values already there.
        let (_, mut tdef) = v.database_def(&tasks.id).unwrap();
        tdef.properties.push(Property { key: "blocks".into(), name: "Blocks".into(), kind: "relation".into(), ..Default::default() });
        v.save_database_def(&tasks.id, &tdef).unwrap();
        let mut set = Map::new();
        set.insert("blocks".into(), json!(["Ship it"]));
        v.set_row_values(&tasks.id, &t1.id, &set).unwrap();
        assert!(fm(&t2.id).get("blocked_by").is_none());
        let (_, mut tdef) = v.database_def(&tasks.id).unwrap();
        for p in tdef.properties.iter_mut().filter(|p| p.key == "blocks") {
            p.database = Some(tasks.id.clone());
            p.inverse = Some("blocked_by".into());
        }
        v.save_database_def(&tasks.id, &tdef).unwrap();
        assert_eq!(fm(&t2.id)["blocked_by"], json!(["Write spec"]));

        // A row page knows its database, schema and computed values.
        let ctx = v.database_row(&p2.id).unwrap().expect("Retro is a row of Projects");
        assert_eq!(ctx.database.id, projects.id);
        assert_eq!(ctx.row.values["open"], json!(1));
        assert!(v.database_row("Welcome").unwrap().is_none());
    }
}
