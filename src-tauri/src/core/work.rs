//! The work model behind the Work views (Phase 3): every actionable node with
//! its hierarchy (`parent` relations), dependencies (`blocks` / `blocked_by`),
//! priority and a critical-path schedule.
//!
//! Scheduling (critical path method, calendar days, 8 h of estimate = 1 day):
//! * forward pass: a task starts at its `start_date` (or today) but not before
//!   all of its open blockers have finished;
//! * backward pass: it must finish by its `due_date` and early enough for the
//!   tasks it blocks, and never after the end of the whole plan;
//! * slack = latest start − earliest start. Tasks with no slack are critical;
//!   a task that cannot finish by its due date is late.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use chrono::{Duration, Local, NaiveDate};
use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::markdown;
use super::index::NodeSummary;
use super::node::DueDate;
use super::priority::{days_until, effective_score, ScoreBreakdown};
use super::vault::Vault;

/// Node types that take part in planning (`initiative → epic → story/task → subtask`).
pub const WORK_TYPES: &[&str] = &["initiative", "epic", "story", "task", "subtask", "bug"];

pub fn is_done(status: Option<&str>) -> bool {
    matches!(
        status.map(str::to_ascii_lowercase).as_deref(),
        Some("done" | "closed" | "cancelled" | "canceled")
    )
}

/// Planned days for an estimate: 8 h = 1 day, at least one day.
pub fn days_for(minutes: Option<u32>) -> i64 {
    (minutes.unwrap_or(480) as i64 + 479).div_euclid(480).max(1)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Schedule {
    /// First planned day.
    pub start: String,
    /// Last planned day (inclusive).
    pub end: String,
    pub days: i64,
    /// Days the task can slip without delaying a deadline or the plan.
    pub slack: i64,
    pub critical: bool,
    /// Cannot finish by its due date.
    pub late: bool,
    /// Part of a dependency cycle (scheduled without its blockers).
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub cycle: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkItem {
    pub task: NodeSummary,
    pub start_date: Option<String>,
    /// Resolved id of the parent (`relations: - type: parent`).
    pub parent: Option<String>,
    /// Ids of open tasks that block this one.
    pub blocked_by: Vec<String>,
    /// Ids of open tasks this one blocks.
    pub blocks: Vec<String>,
    pub done: bool,
    pub effective_score: f64,
    pub breakdown: ScoreBreakdown,
    pub days_until_due: Option<i64>,
    pub schedule: Option<Schedule>,
    pub assignee: Option<String>,
    // --- work (Trello/Jira) ---
    #[serde(flatten)]
    pub card: CardInfo,
    // --- conventions/ux ---
    /// Set for a `- [ ]` line in a note (`task.node_type` is `checkbox`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checkbox: Option<CheckboxRef>,
}

/// What a Trello/Jira-style card shows besides the core fields.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CardInfo {
    /// `story_points` from the frontmatter.
    pub story_points: Option<f64>,
    /// Checked and total `- [ ]` items in the body.
    pub checklist: Option<ChecklistCount>,
    /// Vault path of the first image embedded in the body.
    pub cover: Option<String>,
    /// `repeat:` rule of a recurring task.
    pub repeat: Option<String>,
    /// `type: milestone` or `milestone: true`: zero length on the Gantt.
    pub milestone: bool,
    /// Pull requests referencing the linked GitHub issue.
    pub github_prs: Vec<super::github::PullRef>,
    /// Scalar frontmatter values (board columns by any key).
    pub fields: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistCount {
    pub done: u32,
    pub total: u32,
}

/// Whether a node is a milestone (`milestone: "Pilot"` is a GitHub milestone title, not this).
pub fn is_milestone(node_type: &str, fm: &serde_json::Value) -> bool {
    node_type == "milestone" || fm.get("milestone").and_then(|v| v.as_bool()).unwrap_or(false)
}

fn is_image(f: &str) -> bool {
    let f = f.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".svg"].iter().any(|e| f.split(['?', '#']).next().unwrap_or("").ends_with(e))
}

/// First image embedded in a body: `![[shot.png]]` or `![alt](assets/shot.png)` (local files only).
pub fn first_image(body: &str) -> Option<String> {
    let mut best: Option<(usize, String)> = None;
    if let Some(l) = super::markdown::extract_wikilinks(body).into_iter().find(|l| l.embed && is_image(&l.target)) {
        let pos = body.find(&format!("![[{}", l.target)).unwrap_or(usize::MAX);
        best = Some((pos, l.target));
    }
    let mut rest = body;
    let mut offset = 0;
    while let Some(i) = rest.find("![") {
        let after = &rest[i + 2..];
        let close = if after.starts_with('[') { None } else { after.find("](").filter(|c| !after[..*c].contains('\n')) };
        if let Some(close) = close {
            let target = &after[close + 2..];
            if let Some(end) = target.find(')') {
                let url = target[..end].split_whitespace().next().unwrap_or("").trim_matches(['<', '>']);
                if is_image(url) && !url.contains("://") {
                    if best.as_ref().is_none_or(|(p, _)| offset + i < *p) {
                        best = Some((offset + i, url.to_string()));
                    }
                    break;
                }
            }
        }
        offset += i + 2;
        rest = &rest[i + 2..];
    }
    best.map(|(_, t)| t)
}

/// Input of the scheduler: one open task.
#[derive(Debug, Clone)]
pub struct PlanTask {
    pub id: String,
    pub start: Option<NaiveDate>,
    pub due: Option<NaiveDate>,
    pub days: i64,
    /// Ids of open tasks that must finish first.
    pub after: Vec<String>,
}

/// Critical path schedule for open tasks.
pub fn schedule(tasks: &[PlanTask], today: NaiveDate) -> HashMap<String, Schedule> {
    let ids: HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();
    let by_id: HashMap<&str, &PlanTask> = tasks.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut succ: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut indeg: HashMap<&str, usize> = tasks.iter().map(|t| (t.id.as_str(), 0)).collect();
    for t in tasks {
        let mut seen = HashSet::new();
        for p in t.after.iter().filter(|p| ids.contains(p.as_str()) && *p != &t.id) {
            if seen.insert(p.as_str()) {
                succ.entry(p.as_str()).or_default().push(&t.id);
                *indeg.get_mut(t.id.as_str()).expect("known id") += 1;
            }
        }
    }
    // Kahn's topological order; what remains is in a cycle.
    let mut queue: VecDeque<&str> = tasks.iter().map(|t| t.id.as_str()).filter(|id| indeg[id] == 0).collect();
    let mut order = Vec::with_capacity(tasks.len());
    let mut deg = indeg.clone();
    while let Some(id) = queue.pop_front() {
        order.push(id);
        for s in succ.get(id).into_iter().flatten() {
            let d = deg.get_mut(s).expect("known id");
            *d -= 1;
            if *d == 0 {
                queue.push_back(s);
            }
        }
    }
    let in_order: HashSet<&str> = order.iter().copied().collect();
    let cyclic: Vec<&str> = tasks.iter().map(|t| t.id.as_str()).filter(|id| !in_order.contains(id)).collect();

    // Forward pass (exclusive finish).
    let mut es: HashMap<&str, NaiveDate> = HashMap::new();
    let mut ef: HashMap<&str, NaiveDate> = HashMap::new();
    for id in order.iter().chain(cyclic.iter()) {
        let t = by_id[id];
        // A milestone (0 days) is a point at the end of its day.
        let mut start = t.start.unwrap_or(today) + Duration::days(i64::from(t.days == 0));
        for p in &t.after {
            if let Some(f) = ef.get(p.as_str()) {
                start = start.max(*f);
            }
        }
        es.insert(id, start);
        ef.insert(id, start + Duration::days(t.days));
    }
    let plan_end = ef.values().max().copied().unwrap_or(today);

    // Backward pass.
    let mut ls: HashMap<&str, NaiveDate> = HashMap::new();
    for id in order.iter().rev().chain(cyclic.iter()) {
        let t = by_id[id];
        let mut finish: Option<NaiveDate> = t.due.map(|d| d + Duration::days(1));
        for s in succ.get(id).into_iter().flatten() {
            if let Some(l) = ls.get(s) {
                finish = Some(finish.map_or(*l, |f| f.min(*l)));
            }
        }
        // Nothing may finish after the plan ends: the longest chain is critical.
        let finish = finish.map_or(plan_end, |f| f.min(plan_end));
        ls.insert(id, finish - Duration::days(t.days));
    }

    let cyc: HashSet<&str> = cyclic.into_iter().collect();
    tasks
        .iter()
        .map(|t| {
            let id = t.id.as_str();
            let slack = (ls[id] - es[id]).num_days();
            let late = t.due.is_some_and(|d| ef[id] > d + Duration::days(1));
            (
                t.id.clone(),
                Schedule {
                    start: (es[id] - Duration::days(i64::from(t.days == 0))).format("%Y-%m-%d").to_string(),
                    end: (ef[id] - Duration::days(1)).format("%Y-%m-%d").to_string(),
                    days: t.days,
                    slack,
                    critical: slack <= 0,
                    late,
                    cycle: cyc.contains(id),
                },
            )
        })
        .collect()
}

impl Vault {
    /// All work items (open and done) in scope, with hierarchy, dependencies,
    /// priority and schedule.
    pub fn work_items(&self, client: Option<&str>, today: Option<NaiveDate>) -> CoreResult<Vec<WorkItem>> {
        let today = today.unwrap_or_else(|| Local::now().date_naive());
        let mut nodes: Vec<NodeSummary> = self
            .index
            // --- performance --- typed query, no row cap (was 10,000 nodes of any type)
            .list_types(client, &[WORK_TYPES, &["milestone"]].concat())?
            .into_iter()
            .filter(|n| n.kind == "markdown" && (WORK_TYPES.contains(&n.node_type.as_str()) || n.node_type == "milestone"))
            .collect();
        // --- conventions/ux --- open `- [ ]` lines in notes, when the vault counts them
        let mut boxes: HashMap<String, (CheckboxRef, Option<String>)> = HashMap::new();
        for b in self.checkbox_tasks(client)? {
            boxes.insert(b.summary.id.clone(), (b.reference, b.start));
            nodes.push(b.summary);
        }
        let tiers: BTreeMap<String, Option<String>> =
            self.index.clients()?.into_iter().map(|c| (c.name.to_lowercase(), c.tier)).collect();
        let ids: HashSet<String> = nodes.iter().map(|n| n.id.clone()).collect();
        let open: HashSet<String> = nodes.iter().filter(|n| !is_done(n.status.as_deref())).map(|n| n.id.clone()).collect();

        // Edges between work items: blockers and parents.
        let mut blocked_by: HashMap<String, Vec<String>> = HashMap::new();
        let mut parent: HashMap<String, String> = HashMap::new();
        for (source, target, kind) in self.index.graph_edges()? {
            if !(ids.contains(&source) && ids.contains(&target)) {
                continue;
            }
            match kind.as_str() {
                "relation:blocks" => blocked_by.entry(target).or_default().push(source),
                "relation:blocked_by" => blocked_by.entry(source).or_default().push(target),
                "relation:parent" => {
                    parent.entry(source).or_insert(target);
                }
                "relation:child" | "relation:subtask" => {
                    parent.entry(target).or_insert(source);
                }
                _ => {}
            }
        }
        for v in blocked_by.values_mut() {
            v.retain(|b| open.contains(b));
            v.sort();
            v.dedup();
        }
        let mut blocks: HashMap<String, Vec<String>> = HashMap::new();
        for (t, bs) in &blocked_by {
            for b in bs {
                blocks.entry(b.clone()).or_default().push(t.clone());
            }
        }

        let mut starts: HashMap<String, Option<String>> = HashMap::new();
        let mut assignees: HashMap<String, Option<String>> = HashMap::new();
        let mut cards: HashMap<String, CardInfo> = HashMap::new();
        let checks = self.index.checkbox_counts()?;
        for n in &nodes {
            // --- conventions/ux ---
            if let Some((_, start)) = boxes.get(&n.id) {
                starts.insert(n.id.clone(), start.clone());
                assignees.insert(n.id.clone(), None);
                cards.insert(n.id.clone(), CardInfo::default());
                continue;
            }
            let fm = self.index.frontmatter_json(&n.id)?.unwrap_or_default();
            starts.insert(n.id.clone(), fm.get("start_date").and_then(|v| v.as_str()).map(str::to_string));
            assignees.insert(n.id.clone(), fm.get("assignee").and_then(|v| v.as_str()).map(str::to_string));
            // --- work (Trello/Jira) ---
            cards.insert(n.id.clone(), self.card_info(n, &fm, &checks));
        }

        let plan: Vec<PlanTask> = nodes
            .iter()
            .filter(|n| open.contains(&n.id))
            .map(|n| PlanTask {
                id: n.id.clone(),
                start: starts[&n.id].as_deref().and_then(|s| s.parse::<DueDate>().ok()).map(|d| d.date()),
                due: n.due_date.as_deref().and_then(|s| s.parse::<DueDate>().ok()).map(|d| d.date()),
                days: if cards[&n.id].milestone { 0 } else { days_for(n.duration_minutes) },
                after: blocked_by.get(&n.id).cloned().unwrap_or_default(),
            })
            .collect();
        let mut sched = schedule(&plan, today);

        let mut out: Vec<WorkItem> = nodes
            .into_iter()
            .map(|n| {
                let done = !open.contains(&n.id);
                let bb = blocked_by.get(&n.id).cloned().unwrap_or_default();
                let bl = blocks.get(&n.id).cloned().unwrap_or_default();
                let days = days_until(n.due_date.as_deref(), today);
                let tier = n.client.as_ref().and_then(|c| tiers.get(&c.to_lowercase()).cloned().flatten());
                let (score, breakdown) = effective_score(n.priority_score, tier.as_deref(), days, bl.len() as u32, !bb.is_empty());
                WorkItem {
                    checkbox: boxes.remove(&n.id).map(|(r, _)| r),
                    start_date: starts.remove(&n.id).flatten(),
                    assignee: assignees.remove(&n.id).flatten(),
                    card: cards.remove(&n.id).unwrap_or_default(),
                    parent: parent.get(&n.id).cloned(),
                    schedule: if done { None } else { sched.remove(&n.id) },
                    effective_score: if done { 0.0 } else { score },
                    breakdown,
                    days_until_due: days,
                    blocked_by: bb,
                    blocks: bl,
                    done,
                    task: n,
                }
            })
            .collect();
        out.sort_by(|a, b| a.done.cmp(&b.done).then(b.effective_score.total_cmp(&a.effective_score)));
        Ok(out)
    }
}

// --- work (Trello/Jira) ---
impl Vault {
    fn card_info(&self, n: &NodeSummary, fm: &serde_json::Value, checks: &HashMap<String, (u32, u32)>) -> CardInfo {
        let cover = self.index.body(&n.id).ok().flatten().and_then(|b| first_image(&b)).and_then(|f| {
            if f.contains('/') {
                // Relative to the note's folder, else to the vault root.
                let folder = n.path.rsplit_once('/').map_or("", |(d, _)| d);
                let rel = if folder.is_empty() { f.clone() } else { format!("{folder}/{f}") };
                [rel, f.trim_start_matches('/').to_string()].into_iter().find(|p| self.abs_path(p).is_ok_and(|a| a.exists()))
            } else {
                self.index.resolve(&f).ok().flatten().map(|a| a.path)
            }
        });
        let fields = fm
            .as_object()
            .map(|o| o.iter().filter(|(k, v)| !matches!(k.as_str(), "id" | "title") && (v.is_string() || v.is_number() || v.is_boolean())).map(|(k, v)| (k.clone(), v.clone())).collect())
            .unwrap_or_default();
        CardInfo {
            story_points: fm.get("story_points").and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))).filter(|p| p.is_finite() && *p >= 0.0),
            checklist: checks.get(&n.id).map(|(done, total)| ChecklistCount { done: *done, total: *total }),
            cover,
            repeat: fm.get("repeat").and_then(|v| v.as_str()).map(str::to_string).filter(|r| !r.trim().is_empty()),
            milestone: is_milestone(&n.node_type, fm),
            github_prs: fm.get("github_prs").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default(),
            fields,
        }
    }
}

// --- conventions/ux ---
// Checkbox tasks: `- [ ] Call Dana 📅 2026-12-01` in any note is a work item
// when the vault's conventions say so (`checkbox_tasks`). Its id is
// `cb:<note id>:<body line>`; ticking it changes one byte in the note.

/// `task.node_type` of a checkbox task.
pub const CHECKBOX_TYPE: &str = "checkbox";

/// Where a checkbox task lives.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckboxRef {
    pub note_id: String,
    pub note_title: String,
    pub note_path: String,
    /// 1-based line in the note body.
    pub line: u32,
    /// The line's text as written (with due markers).
    pub text: String,
}

/// A checkbox task with its summary (as the index would describe a task note).
#[derive(Debug, Clone, PartialEq)]
pub struct CheckboxTask {
    pub summary: NodeSummary,
    pub reference: CheckboxRef,
    pub start: Option<String>,
    pub done: bool,
}

/// What a checkbox line says besides its title.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct InlineTask {
    pub title: String,
    pub due: Option<String>,
    pub start: Option<String>,
    pub priority: Option<f64>,
    pub tags: Vec<String>,
}

fn lazy_re(s: &str) -> regex::Regex {
    regex::Regex::new(s).expect("valid inline-task regex")
}

static INLINE_DUE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
    lazy_re(r"(?i)(?:📅|🗓️?|\(\s*(?:due|fällig|faellig|bis)\s*:?\s*|\[\s*due\s*::\s*|@due\(|\b(?:due|fällig|faellig)\s*::?\s*)\s*([0-9]{4}-[0-9]{2}-[0-9]{2})(?:[T ]([0-9]{2}:[0-9]{2}))?\s*[)\]]?")
});
static INLINE_DOTTED_DUE: once_cell::sync::Lazy<regex::Regex> =
    once_cell::sync::Lazy::new(|| lazy_re(r"(?i)\(?\b(?:due|fällig|faellig|bis)\s*:?\s*([0-9]{1,2})\.([0-9]{1,2})\.([0-9]{4})\)?"));
static INLINE_START: once_cell::sync::Lazy<regex::Regex> =
    once_cell::sync::Lazy::new(|| lazy_re(r"(?:⏳|🛫|\[\s*(?:scheduled|start)\s*::\s*)\s*([0-9]{4}-[0-9]{2}-[0-9]{2})\s*\]?"));
static INLINE_DONE: once_cell::sync::Lazy<regex::Regex> =
    once_cell::sync::Lazy::new(|| lazy_re(r"(?:✅|➕|\[\s*(?:completion|created)\s*::\s*)\s*[0-9]{4}-[0-9]{2}-[0-9]{2}\s*\]?"));
static INLINE_LINK: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| lazy_re(r"!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]"));
static INLINE_TAG: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| lazy_re(r"(?:^|\s)#([\p{L}0-9_/-]+)"));

/// Read the due date, start, priority and tags written into a checkbox line
/// (Obsidian Tasks emoji, Dataview fields, `(due: …)`, `fällig: 1.12.2026`).
pub fn parse_inline_task(text: &str) -> InlineTask {
    let mut out = InlineTask::default();
    let mut rest = text.to_string();
    if let Some(c) = INLINE_DUE.captures(&rest) {
        let date = c[1].to_string();
        if date.parse::<DueDate>().is_ok() {
            out.due = Some(match c.get(2) {
                Some(t) => format!("{date}T{}", t.as_str()),
                None => date,
            });
            let m = c.get(0).expect("match").range();
            rest.replace_range(m, " ");
        }
    } else if let Some(c) = INLINE_DOTTED_DUE.captures(&rest) {
        if let Some(d) = NaiveDate::from_ymd_opt(c[3].parse().unwrap_or(0), c[2].parse().unwrap_or(0), c[1].parse().unwrap_or(0)) {
            out.due = Some(d.format("%Y-%m-%d").to_string());
            let m = c.get(0).expect("match").range();
            rest.replace_range(m, " ");
        }
    }
    if let Some(c) = INLINE_START.captures(&rest) {
        out.start = Some(c[1].to_string());
        let m = c.get(0).expect("match").range();
        rest.replace_range(m, " ");
    }
    rest = INLINE_DONE.replace_all(&rest, " ").into_owned();
    for (marks, score) in [(&["🔺", "⏫"][..], 90.0), (&["🔼"][..], 70.0), (&["🔽", "⏬"][..], 40.0)] {
        if marks.iter().any(|m| rest.contains(m)) {
            out.priority.get_or_insert(score);
            for m in marks {
                rest = rest.replace(m, " ");
            }
        }
    }
    for c in INLINE_TAG.captures_iter(&rest) {
        out.tags.push(c[1].to_lowercase());
    }
    rest = INLINE_TAG.replace_all(&rest, " ").into_owned();
    rest = rest.replace('🔁', " ");
    // Readable title: [[path/Note|alias]] → alias or Note, **bold** and `code` marks dropped.
    rest = INLINE_LINK
        .replace_all(&rest, |c: &regex::Captures| {
            c.get(2).map_or_else(|| c[1].rsplit('/').next().unwrap_or(&c[1]).split('#').next().unwrap_or("").to_string(), |a| a.as_str().to_string())
        })
        .into_owned();
    rest = rest.replace("**", "").replace("__", "").replace('`', "");
    let title = rest.split_whitespace().collect::<Vec<_>>().join(" ");
    out.title = title.trim_matches(|c: char| c == ',' || c == ';' || c == '–' || c == '-' || c.is_whitespace()).to_string();
    if out.title.is_empty() {
        out.title = text.trim().to_string();
    }
    out
}

pub fn checkbox_id(note_id: &str, line: u32) -> String {
    format!("cb:{note_id}:{line}")
}

/// `(note id, body line)` of a checkbox task id.
pub fn parse_checkbox_id(id: &str) -> Option<(String, u32)> {
    let rest = id.strip_prefix("cb:")?;
    let (note, line) = rest.rsplit_once(':')?;
    Some((note.to_string(), line.parse().ok().filter(|l| *l > 0)?))
}

/// Result of ticking a checkbox.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckboxChange {
    pub id: String,
    pub path: String,
    pub done: bool,
    /// False when the line already had that state (nothing written).
    pub changed: bool,
    pub line_before: String,
    pub line_after: String,
}

static BOX_LINE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| lazy_re(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$"));

impl Vault {
    /// Checkbox tasks in scope, open and done (empty unless the conventions turn them on).
    pub fn checkbox_tasks(&self, client: Option<&str>) -> CoreResult<Vec<CheckboxTask>> {
        let conv = self.conventions();
        if !conv.checkbox_tasks {
            return Ok(vec![]);
        }
        let mut notes: HashMap<String, Option<NodeSummary>> = HashMap::new();
        let mut out = Vec::new();
        for (note_id, line, text, done) in self.index.all_checkboxes()? {
            let note = match notes.get(&note_id) {
                Some(n) => n.clone(),
                None => {
                    let n = self.index.get_summary(&note_id)?.filter(|n| {
                        n.kind == "markdown"
                            && !WORK_TYPES.contains(&n.node_type.as_str())
                            && !matches!(n.node_type.as_str(), "milestone" | "template")
                            && !conv.is_ignored(&n.path)
                    });
                    notes.insert(note_id.clone(), n.clone());
                    n
                }
            };
            let Some(note) = note else { continue };
            if client.is_some_and(|c| !note.client.as_deref().is_some_and(|n| n.eq_ignore_ascii_case(c))) {
                continue;
            }
            let t = text.trim();
            // A link to a task note is that task, not a second one.
            if t.is_empty() || (t.starts_with("[[") && t.ends_with("]]") && !t[2..].contains("[[")) || conv.is_placeholder(t) {
                continue;
            }
            let inline = parse_inline_task(t);
            let summary = NodeSummary {
                id: checkbox_id(&note.id, line),
                path: note.path.clone(),
                kind: "markdown".into(),
                title: inline.title.clone(),
                node_type: CHECKBOX_TYPE.into(),
                client: note.client.clone(),
                project: note.project.clone().or_else(|| Some(note.title.clone())),
                status: Some(if done { "done".into() } else { "todo".into() }),
                priority_score: inline.priority,
                due_date: inline.due.clone(),
                duration_minutes: None,
                gcal_event_id: None,
                github_issue_url: None,
                tags: inline.tags.clone(),
                snippet: None,
                score: None,
                display_title: inline.title.clone(),
                label: inline.title.clone(),
            };
            let reference = CheckboxRef { note_id: note.id.clone(), note_title: note.title.clone(), note_path: note.path.clone(), line, text: t.to_string() };
            out.push(CheckboxTask { summary, reference, start: inline.start, done });
        }
        Ok(out)
    }

    /// The summary of one checkbox task.
    pub fn checkbox_task(&self, id: &str) -> CoreResult<CheckboxTask> {
        let (note_id, _) = parse_checkbox_id(id).ok_or_else(|| CoreError::Invalid(format!("`{id}` is not a checkbox task")))?;
        let client = self.index.get_summary(&note_id)?.and_then(|n| n.client);
        self.checkbox_tasks(client.as_deref())?
            .into_iter()
            .find(|b| b.summary.id == id)
            .ok_or_else(|| CoreError::NotFound(id.to_string()))
    }

    /// Tick (or untick) a checkbox task. Exactly one byte of the note changes;
    /// when the line moved, the checkbox with the same text is used.
    pub fn set_checkbox(&self, id: &str, done: bool, expect: Option<&str>) -> CoreResult<CheckboxChange> {
        let (note_id, line) = parse_checkbox_id(id).ok_or_else(|| CoreError::Invalid(format!("`{id}` is not a checkbox task")))?;
        let note = self.index.get_summary(&note_id)?.ok_or_else(|| CoreError::NotFound(note_id.clone()))?;
        let abs = self.abs_path(&note.path)?;
        let text = std::fs::read_to_string(&abs)?;
        let body = markdown::split_frontmatter(&text).1;
        let offset = text.len() - body.len();
        // Byte offset and text of every body line, 1-based by position.
        let mut lines: Vec<(usize, &str)> = Vec::new();
        let mut pos = 0;
        for l in body.split_inclusive('\n') {
            lines.push((offset + pos, l.trim_end_matches(['\n', '\r'])));
            pos += l.len();
        }
        let matches_expect = |l: &str| BOX_LINE.captures(l).is_some_and(|c| expect.is_none_or(|e| c[2].trim() == e.trim()));
        let index = match lines.get(line as usize - 1) {
            Some((_, l)) if matches_expect(l) => line as usize - 1,
            _ => {
                let e = expect.ok_or_else(|| CoreError::Invalid(format!("line {line} of {} is no longer a checkbox; reload the note", note.path)))?;
                let hits: Vec<usize> = lines.iter().enumerate().filter(|(_, (_, l))| matches_expect(l)).map(|(i, _)| i).collect();
                match hits.as_slice() {
                    [one] => *one,
                    [] => return Err(CoreError::NotFound(format!("the checkbox “{e}” in {}", note.path))),
                    _ => return Err(CoreError::Invalid(format!("“{e}” appears more than once in {}; tick it in the note", note.path))),
                }
            }
        };
        let (start, l) = lines[index];
        let caps = BOX_LINE.captures(l).expect("checked above");
        let state = caps.get(1).expect("state group");
        let was_done = state.as_str() != " ";
        let new_id = checkbox_id(&note_id, index as u32 + 1);
        if was_done == done {
            return Ok(CheckboxChange { id: new_id, path: note.path, done, changed: false, line_before: l.to_string(), line_after: l.to_string() });
        }
        let mark = if done { 'x' } else { ' ' };
        let at = start + state.start();
        let mut next = String::with_capacity(text.len());
        next.push_str(&text[..at]);
        next.push(mark);
        next.push_str(&text[at + 1..]);
        let after = format!("{}{mark}{}", &l[..state.start()], &l[state.start() + 1..]);
        let abs = self.write_file(&note.path, &next)?;
        self.index_file(&abs)?;
        Ok(CheckboxChange { id: new_id, path: note.path, done, changed: true, line_before: l.to_string(), line_after: after })
    }

    /// `upsert_task` on a checkbox task: only the done state can change.
    pub(crate) fn upsert_checkbox_task(&self, id: &str, input: &super::vault::TaskInput) -> CoreResult<NodeSummary> {
        let other = input.title.is_some()
            || input.due_date.is_some()
            || input.start_date.is_some()
            || input.client.is_some()
            || input.project.is_some()
            || input.priority_score.is_some()
            || input.duration_minutes.is_some()
            || input.tags.is_some()
            || input.relations.is_some()
            || input.body.is_some()
            || input.append.is_some();
        if other {
            return Err(CoreError::Invalid("a checkbox task can only be ticked or unticked here; edit its line in the note to change text or dates".into()));
        }
        if let Some(status) = input.status.as_deref() {
            self.set_checkbox(id, is_done(Some(status)), None)?;
        }
        Ok(self.checkbox_task(id)?.summary)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::vault::TaskInput;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn t(id: &str, days: i64, due: Option<&str>, after: &[&str]) -> PlanTask {
        PlanTask { id: id.into(), start: None, due: due.map(d), days, after: after.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn estimates_become_days() {
        assert_eq!(days_for(None), 1);
        assert_eq!(days_for(Some(90)), 1);
        assert_eq!(days_for(Some(480)), 1);
        assert_eq!(days_for(Some(481)), 2);
        assert_eq!(days_for(Some(1440)), 3);
    }

    #[test]
    fn critical_path_and_slack() {
        // a(2) → b(3) → d(1); c(1) runs alone. Plan end = day 6.
        let today = d("2026-11-25");
        let s = schedule(&[t("a", 2, None, &[]), t("b", 3, None, &["a"]), t("c", 1, None, &[]), t("d", 1, None, &["b"])], today);
        assert_eq!(s["a"].start, "2026-11-25");
        assert_eq!(s["b"].start, "2026-11-27");
        assert_eq!(s["d"].end, "2026-11-30");
        assert!(s["a"].critical && s["b"].critical && s["d"].critical);
        assert_eq!(s["c"].slack, 5);
        assert!(!s["c"].critical);
    }

    #[test]
    fn deadlines_make_tasks_late_or_critical() {
        let today = d("2026-11-25");
        let s = schedule(&[t("a", 3, None, &[]), t("b", 2, Some("2026-11-28"), &["a"])], today);
        // b can start on the 28th at the earliest and needs two days: late.
        assert!(s["b"].late);
        assert!(s["a"].slack < 0 && s["a"].critical);
        // A far deadline does not take a task off the critical path of the plan…
        let ok = schedule(&[t("x", 1, Some("2026-12-10"), &[]), t("y", 3, None, &[])], today);
        assert!(!ok["x"].late && ok["x"].slack == 2 && !ok["x"].critical);
        assert!(ok["y"].critical);
    }

    #[test]
    fn explicit_starts_and_cycles() {
        let today = d("2026-11-25");
        let mut a = t("a", 1, None, &[]);
        a.start = Some(d("2026-12-01"));
        let s = schedule(&[a, t("x", 1, None, &["y"]), t("y", 1, None, &["x"])], today);
        assert_eq!(s["a"].start, "2026-12-01");
        assert!(s["x"].cycle && s["y"].cycle);
    }

    // --- work (Trello/Jira) ---
    #[test]
    fn milestones_are_points_on_the_critical_path() {
        let today = d("2026-11-25");
        // a(2) → m (milestone) → b(1); the milestone sits at the end of a.
        let mut m = t("m", 0, Some("2026-11-26"), &["a"]);
        m.days = 0;
        let s = schedule(&[t("a", 2, None, &[]), m, t("b", 1, None, &["m"])], today);
        assert_eq!((s["m"].start.as_str(), s["m"].end.as_str()), ("2026-11-26", "2026-11-26"));
        assert_eq!(s["m"].days, 0);
        assert!(s["m"].critical && !s["m"].late);
        assert_eq!(s["b"].start, "2026-11-27");
        // Due a day earlier: late.
        let mut m2 = t("m", 0, Some("2026-11-25"), &["a"]);
        m2.days = 0;
        assert!(schedule(&[t("a", 2, None, &[]), m2], today)["m"].late);
        // Without blockers it sits on its start (or today) and has slack to the plan end.
        let alone = schedule(&[t("x", 3, None, &[]), t("solo", 0, None, &[])], today);
        assert_eq!(alone["solo"].start, "2026-11-25");
        assert_eq!(alone["solo"].slack, 2);
    }

    #[test]
    fn covers_from_embeds_and_markdown_images() {
        assert_eq!(first_image("Text ![[map.svg]] and ![x](a/b.png)").as_deref(), Some("map.svg"));
        assert_eq!(first_image("![x](assets/b.png \"t\") ![[map.svg]]").as_deref(), Some("assets/b.png"));
        assert_eq!(first_image("![x](https://example.com/a.png) ![[doc.pdf]]"), None);
        assert_eq!(first_image("no images"), None);
    }

    // --- conventions/ux ---
    #[test]
    fn inline_task_markers() {
        let t = parse_inline_task("Vertrag gegenzeichnen 📅 2026-12-01 ⏫ #legal");
        assert_eq!(t.title, "Vertrag gegenzeichnen");
        assert_eq!(t.due.as_deref(), Some("2026-12-01"));
        assert_eq!(t.priority, Some(90.0));
        assert_eq!(t.tags, vec!["legal".to_string()]);
        let z = parse_inline_task("Zugang klären (due: 2026-11-28)");
        assert_eq!((z.title.as_str(), z.due.as_deref()), ("Zugang klären", Some("2026-11-28")));
        assert_eq!(parse_inline_task("Call [due:: 2026-12-03]").due.as_deref(), Some("2026-12-03"));
        assert_eq!(parse_inline_task("Rechnung fällig: 1.12.2026").due.as_deref(), Some("2026-12-01"));
        let p = parse_inline_task("Plan ⏳ 2026-11-30 ✅ 2026-11-20");
        assert_eq!((p.title.as_str(), p.start.as_deref()), ("Plan", Some("2026-11-30")));
        assert_eq!(parse_inline_task("Plain item").due, None);
        assert_eq!(parse_inline_task("**Alex:** read [[20 Clients/Acme/00 Overview|the overview]] and [[Specs#Scope]] `now`").title, "Alex: read the overview and Specs now");
        assert_eq!(parse_checkbox_id("cb:n-abc:12"), Some(("n-abc".into(), 12)));
        assert_eq!(parse_checkbox_id("cb:weird:id:3"), Some(("weird:id".into(), 3)));
        assert_eq!(parse_checkbox_id("n-abc"), None);
    }

    #[test]
    fn checkbox_tasks_follow_the_conventions_and_tick_byte_minimal() {
        let dir = tempfile::tempdir().unwrap();
        super::super::conventions::tests::write_owner_like_vault(dir.path());
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        assert!(v.checkbox_tasks(None).unwrap().is_empty(), "off without conventions");
        let p = v.detect_conventions().unwrap();
        v.save_conventions(p.proposed).unwrap();
        let today = d("2026-11-25");
        let items = v.work_items(None, Some(today)).unwrap();
        let boxes: Vec<&WorkItem> = items.iter().filter(|i| i.checkbox.is_some()).collect();
        let open: Vec<&str> = boxes.iter().filter(|i| !i.done).map(|i| i.task.title.as_str()).collect();
        assert_eq!(open.len(), 3, "{open:?}");
        assert!(boxes.iter().any(|i| i.done && i.task.title == "Kickoff"));
        assert!(!open.contains(&"Template item") && !open.contains(&"Agenda"), "templates do not count");
        let nas = boxes.iter().find(|i| i.task.title == "Zugang zum NAS klären").unwrap();
        assert_eq!(nas.task.client.as_deref(), Some("Nordwind GmbH"));
        assert_eq!(nas.task.due_date.as_deref(), Some("2026-11-28"));
        assert_eq!(nas.task.priority_score, Some(90.0));
        assert!(nas.task.project.as_deref().is_some_and(|p| p.ends_with("Kickoff")), "the note title is the project");
        assert_eq!(nas.days_until_due, Some(3));
        assert!(nas.schedule.is_some());
        let r = nas.checkbox.clone().unwrap();
        assert!(r.note_path.ends_with("2026-11-20 – Kickoff.md"));
        // Scoped by client, and in the priority engine.
        assert_eq!(v.work_items(Some("kranich ag"), Some(today)).unwrap().len(), 0);
        let groups = super::super::priority::client_priorities(&v, None, 50, Some(today)).unwrap();
        let nord = groups.iter().find(|g| g.client == "Nordwind GmbH").unwrap();
        assert_eq!(nord.open_tasks, 3);
        assert_eq!(nord.tasks[0].task.title, "Zugang zum NAS klären");
        assert!(nord.tasks[0].checkbox.is_some());

        // Tick: one byte changes and the item is done.
        let path = dir.path().join(&r.note_path);
        let before = std::fs::read(&path).unwrap();
        let ch = v.set_checkbox(&nas.task.id, true, Some(&r.text)).unwrap();
        assert!(ch.changed && ch.line_after.starts_with("- [x] "));
        let after = std::fs::read(&path).unwrap();
        assert_eq!(before.len(), after.len());
        assert_eq!(before.iter().zip(&after).filter(|(a, b)| a != b).count(), 1);
        assert!(v.work_items(None, Some(today)).unwrap().iter().any(|i| i.task.id == nas.task.id && i.done));
        assert!(!v.set_checkbox(&nas.task.id, true, None).unwrap().changed);
        // Through upsert_task (agents, the UI's status change) and back to the original bytes.
        let s = v.upsert_task(TaskInput { id: Some(nas.task.id.clone()), status: Some("todo".into()), ..Default::default() }).unwrap();
        assert_eq!(s.status.as_deref(), Some("todo"));
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert!(v.upsert_task(TaskInput { id: Some(nas.task.id.clone()), due_date: Some("2026-12-01".into()), ..Default::default() }).is_err());
        // The line moved: the text still finds it.
        let text = String::from_utf8(before.clone()).unwrap().replacen("# Kickoff\n", "# Kickoff\n\nNew intro.\n", 1);
        std::fs::write(&path, &text).unwrap();
        v.index_file(&path).unwrap();
        let moved = v.set_checkbox(&nas.task.id, true, Some(&r.text)).unwrap();
        assert!(moved.changed && moved.id != nas.task.id);
    }

    #[test]
    fn demo_vault_work_items() {
        let dir = tempfile::tempdir().unwrap();
        super::super::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let items = v.work_items(None, Some(d("2026-11-25"))).unwrap();
        assert!(items.len() >= 9);
        let gh = items.iter().find(|i| i.task.title.starts_with("GH-142")).unwrap();
        let eu = items.iter().find(|i| i.task.title == "Deploy EU cluster").unwrap();
        assert!(eu.blocked_by.contains(&gh.task.id));
        assert!(gh.blocks.contains(&eu.task.id));
        let (gs, es) = (gh.schedule.as_ref().unwrap(), eu.schedule.as_ref().unwrap());
        assert!(es.start > gs.end, "the blocked task starts after its blocker");
        assert!(items.iter().any(|i| i.parent.is_some()), "demo tasks have parents");
        assert!(items.last().unwrap().done || items.iter().all(|i| !i.done));
    }
}
