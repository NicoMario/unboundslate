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

use super::error::CoreResult;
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
        let nodes: Vec<NodeSummary> = self
            .index
            // --- performance --- typed query, no row cap (was 10,000 nodes of any type)
            .list_types(client, &[WORK_TYPES, &["milestone"]].concat())?
            .into_iter()
            .filter(|n| n.kind == "markdown" && (WORK_TYPES.contains(&n.node_type.as_str()) || n.node_type == "milestone"))
            .collect();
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

#[cfg(test)]
mod tests {
    use super::*;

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
