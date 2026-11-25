//! Jira importer: the CSV export of an issue search (Filters → Export →
//! CSV, all fields) or the JSON of a Jira Cloud search
//! (`GET /rest/api/3/search?jql=…`, saved to a file).
//!
//! Every issue becomes a task note in `<dest>/<project>/`, next to a
//! database note per project (board grouped by status, table, sprint board):
//!
//! * issue type → `type` (Epic → epic, Story → story, Task, Bug, Sub-task →
//!   task) and `issue_type`; bugs also get the tag `bug`.
//! * status → `status` (todo, in_progress, review, done, backlog, blocked,
//!   via the status category when the name is unknown), the original in `jira_status`.
//! * priority → `priority_score` (Highest 95 … Lowest 10) and `priority`.
//! * story points, original estimate → `story_points`, `duration_minutes`.
//! * assignee, reporter, due date, created, labels → tags, sprint → `sprint`
//!   (the latest) and a `sprint-…` tag per sprint.
//! * Epic Link / Parent → a `parent` relation; "Blocks" links → `blocks`.
//! * description: Jira wiki markup (or Atlassian Document Format) → Markdown;
//!   comments → `## Comments`.

use std::collections::HashMap;
use std::path::Path;

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

use super::plan::ImportPlan;
use super::util::{self, database_node, frontmatter, prop, set, str_of, view};
use crate::core::error::{CoreError, CoreResult};
use crate::core::markdown;
use crate::core::node::{DueDate, Node, NodeType, Relation};
use crate::core::vault::slugify;

#[derive(Debug, Default, Clone)]
struct Issue {
    key: String,
    id: String,
    summary: String,
    issue_type: String,
    status: String,
    status_category: String,
    project_key: String,
    project_name: String,
    priority: String,
    assignee: String,
    reporter: String,
    created: String,
    due: String,
    labels: Vec<String>,
    sprints: Vec<String>,
    /// Markdown.
    description: String,
    estimate_seconds: Option<f64>,
    story_points: Option<f64>,
    /// Epic link or parent: a key or an issue id.
    parent: String,
    blocks: Vec<String>,
    /// (when, who, Markdown text)
    comments: Vec<(String, String, String)>,
}

// ---------------------------------------------------------------------------
// Jira wiki markup → Markdown
// ---------------------------------------------------------------------------

static CODE_OPEN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*\{(code|noformat)(?::([^}|]*))?[^}]*\}\s*(.*)$").expect("regex"));
static HEADING: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*h([1-6])\.\s+(.*)$").expect("regex"));
static LIST: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*([*#-]+)\s+(.*)$").expect("regex"));
static MONO: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{\{(.+?)\}\}").expect("regex"));
static BOLD: Lazy<Regex> = Lazy::new(|| Regex::new(r"(^|[\s(\[])\*([^*\s](?:[^*]*[^*\s])?)\*($|[\s.,;:!?)\]])").expect("regex"));
static ITALIC: Lazy<Regex> = Lazy::new(|| Regex::new(r"(^|[\s(\[])_([^_\s](?:[^_]*[^_\s])?)_($|[\s.,;:!?)\]])").expect("regex"));
static STRIKE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(^|[\s(])-([^-\s](?:[^-]*[^-\s])?)-($|[\s.,;:!?)])").expect("regex"));
static LINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[([^\]|]+)\|([^\]]+)\]").expect("regex"));
static BARE_LINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[((?:https?|mailto):[^\]\s]+)\]").expect("regex"));
static MENTION: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[~(?:accountid:)?([^\]]+)\]").expect("regex"));
static IMAGE: Lazy<Regex> = Lazy::new(|| Regex::new(r"!([^!\s|]+\.[A-Za-z0-9]+)(?:\|[^!]*)?!").expect("regex"));
static COLOR: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{color(?::[^}]*)?\}").expect("regex"));

fn inline(text: &str) -> String {
    // Monospace spans are protected from the other rules.
    let mut out = String::new();
    let mut last = 0;
    for m in MONO.captures_iter(text) {
        let whole = m.get(0).expect("match");
        out.push_str(&inline_plain(&text[last..whole.start()]));
        out.push('`');
        out.push_str(&m[1]);
        out.push('`');
        last = whole.end();
    }
    out.push_str(&inline_plain(&text[last..]));
    out
}

fn inline_plain(s: &str) -> String {
    let s = COLOR.replace_all(s, "");
    let s = IMAGE.replace_all(&s, "![]($1)");
    let s = MENTION.replace_all(&s, "@$1");
    let s = LINK.replace_all(&s, "[$1]($2)");
    let s = BARE_LINK.replace_all(&s, "<$1>");
    let s = BOLD.replace_all(&s, "$1**$2**$3");
    let s = ITALIC.replace_all(&s, "$1*$2*$3");
    let s = STRIKE.replace_all(&s, "$1~~$2~~$3");
    s.replace("\\\\", "\n")
}

fn table_row(line: &str) -> Option<(Vec<String>, bool)> {
    let t = line.trim();
    if t.starts_with("||") {
        let cells = t.trim_matches('|').split("||").map(|c| inline(c.trim())).collect();
        Some((cells, true))
    } else if t.starts_with('|') && t.len() > 1 {
        let cells = t.trim_matches('|').split('|').map(|c| inline(c.trim())).collect();
        Some((cells, false))
    } else {
        None
    }
}

/// Convert the basics of Jira wiki markup to Markdown.
pub fn wiki_to_markdown(wiki: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut fence: Option<&str> = None;
    let mut quote = false;
    let mut in_table = false;
    for raw in wiki.replace("\r\n", "\n").lines() {
        if let Some(kind) = fence {
            let close = format!("{{{kind}}}");
            if let Some(i) = raw.find(&close) {
                if !raw[..i].trim().is_empty() {
                    out.push(raw[..i].to_string());
                }
                out.push("```".into());
                fence = None;
            } else {
                out.push(raw.to_string());
            }
            continue;
        }
        if let Some(c) = CODE_OPEN.captures(raw) {
            let kind = if &c[1] == "code" { "code" } else { "noformat" };
            let lang = c.get(2).map(|l| l.as_str().trim()).filter(|l| !l.is_empty() && !l.contains('=')).unwrap_or("");
            out.push(format!("```{lang}"));
            let rest = c.get(3).map_or("", |r| r.as_str());
            let close = format!("{{{kind}}}");
            if let Some(i) = rest.find(&close) {
                if !rest[..i].trim().is_empty() {
                    out.push(rest[..i].to_string());
                }
                out.push("```".into());
            } else {
                if !rest.trim().is_empty() {
                    out.push(rest.to_string());
                }
                fence = Some(kind);
            }
            continue;
        }
        if raw.trim() == "{quote}" {
            quote = !quote;
            continue;
        }
        let prefix = if quote { "> " } else { "" };
        if let Some((cells, header)) = table_row(raw) {
            out.push(format!("{prefix}| {} |", cells.join(" | ")));
            if header && !in_table {
                out.push(format!("{prefix}|{}", " --- |".repeat(cells.len())));
            }
            in_table = true;
            continue;
        }
        in_table = false;
        let line = if let Some(h) = HEADING.captures(raw) {
            format!("{} {}", "#".repeat(h[1].parse().unwrap_or(1)), inline(&h[2]))
        } else if let Some(rest) = raw.trim_start().strip_prefix("bq. ") {
            format!("> {}", inline(rest))
        } else if raw.trim() == "----" {
            "---".into()
        } else if let Some(l) = LIST.captures(raw).filter(|l| !(l[1].len() == 1 && &l[1] == "-" && l[2].ends_with('-'))) {
            let marks = &l[1];
            let indent = "  ".repeat(marks.len() - 1);
            let bullet = if marks.ends_with('#') { "1." } else { "-" };
            format!("{indent}{bullet} {}", inline(&l[2]))
        } else {
            inline(raw)
        };
        out.push(format!("{prefix}{line}"));
    }
    if fence.is_some() {
        out.push("```".into());
    }
    out.join("\n").trim().to_string()
}

// ---------------------------------------------------------------------------
// Atlassian Document Format (Jira Cloud v3) → Markdown
// ---------------------------------------------------------------------------

fn adf_inline(nodes: &[Value]) -> String {
    let mut s = String::new();
    for n in nodes {
        match str_of(n, "type") {
            "text" => {
                let mut t = str_of(n, "text").to_string();
                for m in n.get("marks").and_then(Value::as_array).into_iter().flatten() {
                    t = match str_of(m, "type") {
                        "strong" => format!("**{t}**"),
                        "em" => format!("*{t}*"),
                        "code" => format!("`{t}`"),
                        "strike" => format!("~~{t}~~"),
                        "link" => format!("[{t}]({})", m.pointer("/attrs/href").and_then(Value::as_str).unwrap_or("")),
                        _ => t,
                    };
                }
                s.push_str(&t);
            }
            "hardBreak" => s.push('\n'),
            "mention" => s.push_str(&format!("@{}", n.pointer("/attrs/text").and_then(Value::as_str).unwrap_or("").trim_start_matches('@'))),
            "emoji" => s.push_str(n.pointer("/attrs/text").and_then(Value::as_str).unwrap_or("")),
            "inlineCard" => s.push_str(n.pointer("/attrs/url").and_then(Value::as_str).unwrap_or("")),
            _ => s.push_str(&adf_inline(children(n))),
        }
    }
    s
}

fn children(n: &Value) -> &[Value] {
    n.get("content").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn adf_blocks(nodes: &[Value], depth: usize, out: &mut Vec<String>) {
    for n in nodes {
        match str_of(n, "type") {
            "paragraph" => out.push(adf_inline(children(n))),
            "heading" => {
                let level = n.pointer("/attrs/level").and_then(Value::as_u64).unwrap_or(2).clamp(1, 6) as usize;
                out.push(format!("{} {}", "#".repeat(level), adf_inline(children(n))));
            }
            "bulletList" | "orderedList" => {
                let bullet = if str_of(n, "type") == "bulletList" { "-" } else { "1." };
                for item in children(n) {
                    let mut inner = Vec::new();
                    adf_blocks(children(item), depth + 1, &mut inner);
                    let indent = "  ".repeat(depth);
                    let mut first = true;
                    for l in inner.into_iter().filter(|l| !l.is_empty()) {
                        if first && !l.starts_with("  ") {
                            out.push(format!("{indent}{bullet} {l}"));
                            first = false;
                        } else {
                            out.push(l);
                        }
                    }
                }
                if depth == 0 {
                    out.push(String::new());
                }
                continue;
            }
            "codeBlock" => {
                let lang = n.pointer("/attrs/language").and_then(Value::as_str).unwrap_or("");
                out.push(format!("```{lang}\n{}\n```", adf_inline(children(n))));
            }
            "blockquote" => {
                let mut inner = Vec::new();
                adf_blocks(children(n), 0, &mut inner);
                out.extend(inner.into_iter().map(|l| format!("> {l}")));
            }
            "rule" => out.push("---".into()),
            "table" => {
                for (i, row) in children(n).iter().enumerate() {
                    let cells: Vec<String> = children(row).iter().map(|c| {
                        let mut inner = Vec::new();
                        adf_blocks(children(c), 0, &mut inner);
                        inner.join(" ").trim().to_string()
                    }).collect();
                    out.push(format!("| {} |", cells.join(" | ")));
                    if i == 0 {
                        out.push(format!("|{}", " --- |".repeat(cells.len())));
                    }
                }
            }
            _ => adf_blocks(children(n), depth, out),
        }
        if depth == 0 {
            out.push(String::new());
        }
    }
}

fn description(v: &Value) -> String {
    match v {
        Value::String(s) => wiki_to_markdown(s),
        Value::Object(_) => {
            let mut out = Vec::new();
            adf_blocks(children(v), 0, &mut out);
            let text = out.join("\n");
            let collapsed = Regex::new(r"\n{3,}").expect("regex").replace_all(&text, "\n\n").to_string();
            collapsed.trim().to_string()
        }
        _ => String::new(),
    }
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

fn read_csv(source: &Path) -> CoreResult<Vec<Issue>> {
    let mut rdr = csv::ReaderBuilder::new().flexible(true).from_path(source).map_err(|e| CoreError::Invalid(format!("cannot read the CSV: {e}")))?;
    let headers: Vec<String> = rdr.headers().map_err(|e| CoreError::Invalid(e.to_string()))?.iter().map(|h| h.trim().trim_start_matches('\u{feff}').to_ascii_lowercase()).collect();
    if !headers.iter().any(|h| h == "issue key") {
        return Err(CoreError::Invalid("not a Jira CSV export: the `Issue key` column is missing".into()));
    }
    let mut issues = Vec::new();
    for rec in rdr.records() {
        let rec = rec.map_err(|e| CoreError::Invalid(format!("CSV: {e}")))?;
        let all = |names: &[&str]| -> Vec<String> {
            headers.iter().zip(rec.iter()).filter(|(h, v)| names.contains(&h.as_str()) && !v.trim().is_empty()).map(|(_, v)| v.trim().to_string()).collect()
        };
        let one = |names: &[&str]| all(names).into_iter().next().unwrap_or_default();
        let comments = all(&["comment"])
            .into_iter()
            .map(|c| {
                let mut parts = c.splitn(3, ';');
                match (parts.next(), parts.next(), parts.next()) {
                    (Some(w), Some(a), Some(t)) if util::parse_date(w).is_some() => (util::parse_date(w).map(|d| d.to_string()).unwrap_or_default(), a.to_string(), wiki_to_markdown(t)),
                    _ => (String::new(), String::new(), wiki_to_markdown(&c)),
                }
            })
            .collect();
        issues.push(Issue {
            key: one(&["issue key"]),
            id: one(&["issue id"]),
            summary: one(&["summary"]),
            issue_type: one(&["issue type"]),
            status: one(&["status"]),
            status_category: one(&["status category"]),
            project_key: one(&["project key"]),
            project_name: one(&["project name"]),
            priority: one(&["priority"]),
            assignee: one(&["assignee"]),
            reporter: one(&["reporter"]),
            created: one(&["created"]),
            due: one(&["due date", "due"]),
            labels: all(&["labels"]),
            sprints: all(&["sprint"]),
            description: wiki_to_markdown(&one(&["description"])),
            estimate_seconds: one(&["original estimate"]).parse().ok(),
            story_points: one(&["custom field (story points)", "custom field (story point estimate)", "story points"]).replace(',', ".").parse().ok(),
            parent: one(&["parent", "parent id", "custom field (epic link)", "epic link"]),
            blocks: all(&["outward issue link (blocks)"]),
            comments,
        });
    }
    Ok(issues)
}

fn read_json(source: &Path) -> CoreResult<Vec<Issue>> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(source)?).map_err(|e| CoreError::Invalid(format!("not JSON: {e}")))?;
    let list = v.get("issues").and_then(Value::as_array).or_else(|| v.as_array()).ok_or_else(|| CoreError::Invalid("not a Jira search result: `issues` is missing".into()))?;
    let name = |f: &Value, k: &str| f.get(k).map(|x| if x.is_string() { x.as_str().unwrap_or("").to_string() } else { str_of(x, "name").to_string() }).unwrap_or_default();
    let person = |f: &Value, k: &str| f.get(k).map(|x| str_of(x, "displayName").to_string()).unwrap_or_default();
    Ok(list
        .iter()
        .map(|i| {
            let f = &i["fields"];
            let sprints = ["customfield_10020", "customfield_10010", "sprint"]
                .iter()
                .filter_map(|k| f.get(*k).and_then(Value::as_array))
                .flatten()
                .map(|s| if s.is_string() { s.as_str().unwrap_or("").to_string() } else { str_of(s, "name").to_string() })
                .filter(|s| !s.is_empty())
                .collect();
            let story_points = ["customfield_10016", "customfield_10026", "customfield_10028", "story_points"].iter().find_map(|k| f.get(*k).and_then(Value::as_f64));
            let blocks = f
                .get("issuelinks")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|l| l.pointer("/type/name").and_then(Value::as_str) == Some("Blocks"))
                .filter_map(|l| l.pointer("/outwardIssue/key").and_then(Value::as_str).map(str::to_string))
                .collect();
            let comments = f
                .pointer("/comment/comments")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|c| (util::parse_date(str_of(c, "created")).map(|d| d.to_string()).unwrap_or_default(), person(c, "author"), description(&c["body"])))
                .collect();
            Issue {
                key: str_of(i, "key").into(),
                id: str_of(i, "id").into(),
                summary: str_of(f, "summary").into(),
                issue_type: name(f, "issuetype"),
                status: name(f, "status"),
                status_category: f.pointer("/status/statusCategory/name").and_then(Value::as_str).unwrap_or("").into(),
                project_key: f.pointer("/project/key").and_then(Value::as_str).unwrap_or("").into(),
                project_name: f.pointer("/project/name").and_then(Value::as_str).unwrap_or("").into(),
                priority: name(f, "priority"),
                assignee: person(f, "assignee"),
                reporter: person(f, "reporter"),
                created: str_of(f, "created").into(),
                due: str_of(f, "duedate").into(),
                labels: f.get("labels").and_then(Value::as_array).into_iter().flatten().filter_map(|l| l.as_str().map(str::to_string)).collect(),
                sprints,
                description: description(&f["description"]),
                estimate_seconds: f.get("timeoriginalestimate").and_then(Value::as_f64),
                story_points,
                parent: f.pointer("/parent/key").and_then(Value::as_str).unwrap_or("").into(),
                blocks,
                comments,
            }
        })
        .collect())
}

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

/// Jira status → the status values of the task engine.
pub fn map_status(status: &str, category: &str) -> String {
    let s = status.trim().to_ascii_lowercase();
    let known = match s.as_str() {
        "to do" | "todo" | "open" | "new" | "selected for development" | "reopened" => Some("todo"),
        "in progress" | "in development" | "doing" => Some("in_progress"),
        "in review" | "code review" | "review" | "in qa" | "testing" => Some("review"),
        "done" | "closed" | "resolved" | "complete" | "completed" => Some("done"),
        "backlog" => Some("backlog"),
        "blocked" | "on hold" => Some("blocked"),
        "cancelled" | "canceled" | "won't do" | "won't fix" => Some("cancelled"),
        _ => None,
    };
    if let Some(k) = known {
        return k.into();
    }
    match category.trim().to_ascii_lowercase().as_str() {
        "to do" | "new" => "todo".into(),
        "in progress" | "indeterminate" => "in_progress".into(),
        "done" => "done".into(),
        _ if s.is_empty() => "todo".into(),
        _ => slugify(&s).replace('-', "_"),
    }
}

pub fn priority_score(priority: &str) -> Option<f64> {
    Some(match priority.trim().to_ascii_lowercase().as_str() {
        "blocker" => 100.0,
        "highest" => 95.0,
        "critical" => 90.0,
        "high" => 75.0,
        "major" => 70.0,
        "medium" => 50.0,
        "low" => 25.0,
        "minor" => 30.0,
        "lowest" => 10.0,
        "trivial" => 10.0,
        _ => return None,
    })
}

fn node_type(issue_type: &str) -> NodeType {
    match issue_type.trim().to_ascii_lowercase().as_str() {
        "epic" => NodeType::Epic,
        "story" | "user story" => NodeType::Story,
        _ => NodeType::Task,
    }
}

fn node_id(key: &str) -> String {
    markdown::derive_id(&format!("jira:{key}"))
}

pub fn plan(source: &Path, dest: &str) -> CoreResult<ImportPlan> {
    let is_json = source.extension().is_some_and(|e| e.eq_ignore_ascii_case("json"));
    let issues = if is_json { read_json(source)? } else { read_csv(source)? };
    let mut plan = ImportPlan::default();
    let key_of_id: HashMap<String, String> = issues.iter().filter(|i| !i.id.is_empty()).map(|i| (i.id.clone(), i.key.clone())).collect();
    let keys: std::collections::HashSet<&str> = issues.iter().map(|i| i.key.as_str()).collect();
    let resolve = |r: &str| -> Option<String> {
        let r = r.trim();
        if keys.contains(r) {
            Some(r.to_string())
        } else {
            key_of_id.get(r).cloned()
        }
    };

    // project key → (name, statuses, sprints, types)
    let mut projects: Vec<(String, String)> = Vec::new();
    let mut statuses: HashMap<String, Vec<String>> = HashMap::new();
    let mut sprints: HashMap<String, Vec<String>> = HashMap::new();
    let mut types: HashMap<String, Vec<String>> = HashMap::new();
    let mut unresolved = 0;

    for issue in &issues {
        if issue.key.is_empty() {
            plan.warn("Rows without an issue key were skipped");
            continue;
        }
        let project_key = if issue.project_key.is_empty() { issue.key.split('-').next().unwrap_or("jira").to_string() } else { issue.project_key.clone() };
        if !projects.iter().any(|(k, _)| k == &project_key) {
            projects.push((project_key.clone(), if issue.project_name.is_empty() { project_key.clone() } else { issue.project_name.clone() }));
        }
        let title = util::clean_title(if issue.summary.is_empty() { &issue.key } else { &issue.summary });
        let mut fm = frontmatter(&title, node_type(&issue.issue_type), &format!("jira:{}", issue.key), "jira");
        let status = map_status(&issue.status, &issue.status_category);
        push_unique(statuses.entry(project_key.clone()).or_default(), &status);
        fm.status = Some(status);
        fm.priority_score = priority_score(&issue.priority);
        fm.due_date = util::parse_date(&issue.due).map(|d| DueDate::Date(d.date()));
        fm.duration_minutes = issue.estimate_seconds.map(|s| (s / 60.0).round() as u32).filter(|m| *m > 0);
        fm.project = Some(if issue.project_name.is_empty() { project_key.clone() } else { issue.project_name.clone() });
        let mut tags: Vec<String> = issue.labels.clone();
        if issue.issue_type.eq_ignore_ascii_case("bug") {
            tags.push("bug".into());
        }
        for s in &issue.sprints {
            tags.push(format!("sprint-{}", slugify(s)));
            push_unique(sprints.entry(project_key.clone()).or_default(), s);
        }
        tags.dedup();
        fm.tags = tags;
        if !issue.parent.is_empty() {
            match resolve(&issue.parent) {
                Some(k) => fm.relations.push(Relation::new("parent", node_id(&k))),
                None => {
                    unresolved += 1;
                    set(&mut fm, "jira_parent", issue.parent.clone());
                }
            }
        }
        for b in &issue.blocks {
            match resolve(b) {
                Some(k) => fm.relations.push(Relation::new("blocks", node_id(&k))),
                None => unresolved += 1,
            }
        }
        push_unique(types.entry(project_key.clone()).or_default(), &issue.issue_type);
        set(&mut fm, "jira_key", issue.key.clone());
        set(&mut fm, "issue_type", issue.issue_type.clone());
        set(&mut fm, "jira_status", issue.status.clone());
        set(&mut fm, "priority", issue.priority.clone());
        if let Some(p) = issue.story_points {
            set(&mut fm, "story_points", json!(p));
        }
        set(&mut fm, "assignee", issue.assignee.clone());
        set(&mut fm, "reporter", issue.reporter.clone());
        set(&mut fm, "sprint", issue.sprints.last().cloned().unwrap_or_default());
        set(&mut fm, "created", util::parse_date(&issue.created).map(|d| d.to_string()).unwrap_or_else(|| issue.created.clone()));

        let mut body = format!("# {title}\n\n");
        if !issue.description.is_empty() {
            body.push_str(&issue.description);
            body.push_str("\n\n");
        }
        if !issue.comments.is_empty() {
            body.push_str("## Comments\n\n");
            for (when, who, text) in &issue.comments {
                let who = if who.is_empty() { "Someone".to_string() } else if who.contains(':') && !who.contains(' ') { format!("user {who}") } else { who.clone() };
                body.push_str(&format!("**{who}**{}\n\n{text}\n\n", if when.is_empty() { String::new() } else { format!(" · {}", when.replace('T', " ")) }));
            }
        }
        let folder = format!("{dest}/{}", slugify(&project_key));
        let path = plan.unique_path(&folder, &format!("{} {title}", issue.key), ".md");
        plan.add_node(path, "task", &Node::new(fm, body.trim_end().to_string() + "\n"))?;
    }
    if unresolved > 0 {
        plan.warn(format!("{unresolved} parent or blocker links point at issues outside the export; they are kept as `jira_parent`"));
    }
    if issues.iter().any(|i| i.comments.iter().any(|(_, w, _)| w.contains(':') && !w.contains(' '))) {
        plan.warn("The CSV export names comment authors by account id only");
    }

    let order = ["backlog", "todo", "in_progress", "review", "blocked", "done", "cancelled"];
    for (key, name) in &projects {
        let mut st = statuses.remove(key).unwrap_or_default();
        st.sort_by_key(|s| order.iter().position(|o| o == s).unwrap_or(order.len()));
        let properties = vec![
            prop("status", "Status", "select", st),
            prop("issue_type", "Type", "select", types.remove(key).unwrap_or_default()),
            prop("priority_score", "Priority", "number", vec![]),
            prop("story_points", "Story points", "number", vec![]),
            prop("assignee", "Assignee", "person", vec![]),
            prop("sprint", "Sprint", "select", sprints.remove(key).unwrap_or_default()),
            prop("due_date", "Due", "date", vec![]),
            prop("tags", "Labels", "multi_select", vec![]),
            prop("jira_key", "Key", "text", vec![]),
        ];
        let mut table = view("Issues", "table", None);
        table.columns = ["jira_key", "issue_type", "status", "priority_score", "story_points", "assignee", "sprint", "due_date"].map(String::from).to_vec();
        let views = [view("Board", "board", Some("status")), table, view("Sprints", "board", Some("sprint"))];
        let folder = format!("{dest}/{}", slugify(key));
        let db = database_node(name, &format!("jira:project:{key}"), "jira", &folder, &properties, &views, format!("# {name}\n\nJira project {key}, imported from Jira.\n"))?;
        let path = plan.unique_path(dest, name, ".md");
        plan.add_node(path, "database", &db)?;
    }
    Ok(plan)
}

fn push_unique(v: &mut Vec<String>, s: &str) {
    if !s.is_empty() && !v.iter().any(|x| x == s) {
        v.push(s.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::import::{apply, fixtures};
    use crate::core::vault::Vault;

    #[test]
    fn wiki_markup_basics() {
        let md = wiki_to_markdown("h2. Goal\nMake it *fast* and _clear_, not -slow-.\n* one\n** nested\n# first\n{code:java}\nlet *x* = 1;\n{code}\nSee [the spec|https://e.com] and {{Card_Store}}.\nbq. quoted\n||A||B||\n|1|2|");
        assert_eq!(
            md,
            "## Goal\nMake it **fast** and *clear*, not ~~slow~~.\n- one\n  - nested\n1. first\n```java\nlet *x* = 1;\n```\nSee [the spec](https://e.com) and `Card_Store`.\n> quoted\n| A | B |\n| --- | --- |\n| 1 | 2 |"
        );
    }

    #[test]
    fn status_and_priority_mapping() {
        assert_eq!(map_status("In Review", ""), "review");
        assert_eq!(map_status("Waiting for vendor", "In Progress"), "in_progress");
        assert_eq!(map_status("QA Ready", ""), "qa_ready");
        assert_eq!(priority_score("Highest"), Some(95.0));
        assert_eq!(priority_score("whatever"), None);
    }

    #[test]
    fn csv_export_becomes_tasks_with_hierarchy() {
        let plan = plan(&fixtures::path("jira/issues.csv"), "imported/jira").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let r = apply(&vault, &plan).unwrap();
        assert!(r.errors.is_empty(), "{r:?}");
        assert_eq!(r.notes, 5, "4 issues + 1 database: {:?}", r.created);

        let story = std::fs::read_to_string(dir.path().join("imported/jira/shop/shop-2-payment-step-with-saved-cards.md")).unwrap();
        for needle in [
            "type: story",
            "status: todo",
            "priority_score: 95.0",
            "due_date: 2026-12-01",
            "duration_minutes: 240",
            "- payments",
            "- sprint-sprint-8",
            "story_points: 5.0",
            "assignee: Ben Sample",
            "sprint: Sprint 8",
            "jira_key: SHOP-2",
            "- type: parent",
            "- type: blocks",
            "- Allow removing a card\n  - Confirm first",
            "```java\ncardStore.save(card);\n```",
            "[the spec](https://example.com/spec) and `CardStore`",
            "## Comments",
            "**user 557058:aaaa-bbbb** · 2026-11-03 14:15",
        ] {
            assert!(story.contains(needle), "missing `{needle}` in\n{story}");
        }
        let bug = std::fs::read_to_string(dir.path().join("imported/jira/shop/shop-3-card-form-crashes-on-safari.md")).unwrap();
        assert!(bug.contains("type: task") && bug.contains("- bug") && bug.contains("status: review"), "{bug}");
        assert!(bug.contains("| Browser | Result |\n| --- | --- |\n| Safari 18 | crash |"), "{bug}");

        // Hierarchy: the sub-task's parent (by issue id) is the story, the story's is the epic.
        vault.full_scan().unwrap();
        let items = vault.work_items(None, None).unwrap();
        let by_title = |t: &str| items.iter().find(|i| i.task.title == t).unwrap_or_else(|| panic!("{t}"));
        let epic = by_title("Checkout redesign");
        assert_eq!(by_title("Payment step with saved cards").parent.as_deref(), Some(epic.task.id.as_str()));
        let story_id = by_title("Payment step with saved cards").task.id.clone();
        assert_eq!(by_title("Write unit tests for CardStore").parent.as_deref(), Some(story_id.as_str()));

        let db = vault.query_database("Shop", Some("Board"), &[], None).unwrap();
        let cols: Vec<_> = db.groups.iter().filter_map(|g| g.value.clone()).collect();
        assert_eq!(cols, ["todo", "in_progress", "review", "done"]);
    }

    #[test]
    fn cloud_json_with_adf() {
        let plan = plan(&fixtures::path("jira/search.json"), "j").unwrap();
        let task = plan.files.iter().find(|f| f.title == "Rotate the API keys").unwrap();
        let crate::core::import::Content::Text(t) = &task.content else { panic!() };
        for needle in ["status: todo", "priority_score: 75.0", "story_points: 3.0", "sprint: OPS Sprint 2", "Keys older than **90 days** must go.", "- Payment gateway\n- Mail provider", "**Ben Sample** · 2026-11-20", "Gateway done."] {
            assert!(t.contains(needle), "missing `{needle}` in\n{t}");
        }
        let sub = plan.files.iter().find(|f| f.title == "Gateway key").unwrap();
        let crate::core::import::Content::Text(s) = &sub.content else { panic!() };
        assert!(s.contains(&format!("target: {}", node_id("OPS-7"))), "{s}");
        assert!(s.contains("Rotated with **care**."));
        assert_eq!(plan.files.iter().filter(|f| f.kind == "database").count(), 1);
    }
}
