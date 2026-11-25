//! Weighted cross-client priority engine.
//!
//! effective score (0–100) =
//!   0.35 · manual urgency (`priority_score`, default 50)
//! + 0.25 · client tier (`tier` on the client node: A=100, B=70, C=40, default 50)
//! + 0.30 · deadline proximity (overdue 100, due today 95, then decaying over ~2 weeks)
//! + 0.10 · leverage (number of open tasks this one unblocks, 0 → 0, 3+ → 100)
//!   minus 15 when the task is itself blocked by an open task.

use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};

use super::error::CoreResult;
use super::index::{NodeFilter, NodeSummary};
use super::vault::Vault;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScoreBreakdown {
    pub manual: f64,
    pub client_tier: f64,
    pub deadline: f64,
    pub leverage: f64,
    pub blocked_penalty: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PrioritizedTask {
    pub task: NodeSummary,
    pub effective_score: f64,
    pub breakdown: ScoreBreakdown,
    pub blocked_by: Vec<String>,
    pub days_until_due: Option<i64>,
    // --- conventions/ux ---
    /// Set for a `- [ ]` line in a note.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checkbox: Option<super::work::CheckboxRef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClientPriorities {
    pub client: String,
    pub tier: Option<String>,
    pub open_tasks: usize,
    pub top_score: f64,
    pub tasks: Vec<PrioritizedTask>,
}

pub fn tier_score(tier: Option<&str>) -> f64 {
    match tier.map(|t| t.trim().to_ascii_uppercase()).as_deref() {
        Some("A") | Some("1") | Some("KEY") | Some("STRATEGIC") => 100.0,
        Some("B") | Some("2") => 70.0,
        Some("C") | Some("3") => 40.0,
        _ => 50.0,
    }
}

pub fn deadline_score(days: Option<i64>) -> f64 {
    match days {
        None => 20.0,
        Some(d) if d < 0 => 100.0,
        Some(0) => 95.0,
        Some(d) => (95.0 * (-(d as f64) / 10.0).exp()).max(5.0),
    }
}

pub fn leverage_score(blocking: u32) -> f64 {
    (blocking.min(3) as f64 / 3.0) * 100.0
}

pub fn effective_score(manual: Option<f64>, tier: Option<&str>, days: Option<i64>, blocking: u32, blocked: bool) -> (f64, ScoreBreakdown) {
    let b = ScoreBreakdown {
        manual: manual.unwrap_or(50.0),
        client_tier: tier_score(tier),
        deadline: deadline_score(days),
        leverage: leverage_score(blocking),
        blocked_penalty: if blocked { 15.0 } else { 0.0 },
    };
    let score = 0.35 * b.manual + 0.25 * b.client_tier + 0.30 * b.deadline + 0.10 * b.leverage - b.blocked_penalty;
    ((score.clamp(0.0, 100.0) * 10.0).round() / 10.0, b)
}

pub fn days_until(due: Option<&str>, today: NaiveDate) -> Option<i64> {
    let due: super::node::DueDate = due?.parse().ok()?;
    Some((due.date() - today).num_days())
}

/// Open tasks grouped by client, sorted by effective score.
pub fn client_priorities(vault: &Vault, client: Option<&str>, limit_per_client: usize, today: Option<NaiveDate>) -> CoreResult<Vec<ClientPriorities>> {
    let today = today.unwrap_or_else(|| Local::now().date_naive());
    let clients = vault.index.clients()?;
    let tasks: Vec<NodeSummary> = vault
        .index
        .list(&NodeFilter { client: client.map(str::to_string), limit: Some(10_000), ..Default::default() })?
        .into_iter()
        .filter(|n| n.kind == "markdown" && super::work::WORK_TYPES.contains(&n.node_type.as_str()))
        .filter(|n| {
            !matches!(
                n.status.as_deref().map(str::to_ascii_lowercase).as_deref(),
                Some("done" | "closed" | "cancelled" | "canceled")
            )
        })
        .collect();

    // --- conventions/ux --- open checkbox tasks rank with the task notes
    let mut refs: std::collections::HashMap<String, super::work::CheckboxRef> = std::collections::HashMap::new();
    let mut tasks = tasks;
    for b in vault.checkbox_tasks(client)?.into_iter().filter(|b| !b.done) {
        refs.insert(b.summary.id.clone(), b.reference);
        tasks.push(b.summary);
    }

    let mut groups: Vec<ClientPriorities> = Vec::new();
    for task in tasks {
        let client_name = task.client.clone().unwrap_or_else(|| "(no client)".into());
        let tier = clients
            .iter()
            .find(|c| c.name.eq_ignore_ascii_case(&client_name))
            .and_then(|c| c.tier.clone());
        let checkbox = refs.remove(&task.id);
        let (blocked_by, blocking) = if checkbox.is_some() { (vec![], 0) } else { (vault.index.open_blockers(&task.id)?, vault.index.blocking_count(&task.id)?) };
        let days = days_until(task.due_date.as_deref(), today);
        let (score, breakdown) = effective_score(task.priority_score, tier.as_deref(), days, blocking, !blocked_by.is_empty());
        let entry = PrioritizedTask { task, effective_score: score, breakdown, blocked_by, days_until_due: days, checkbox };
        match groups.iter_mut().find(|g| g.client.eq_ignore_ascii_case(&client_name)) {
            Some(g) => g.tasks.push(entry),
            None => groups.push(ClientPriorities { client: client_name, tier, open_tasks: 0, top_score: 0.0, tasks: vec![entry] }),
        }
    }
    for g in &mut groups {
        g.tasks.sort_by(|a, b| b.effective_score.partial_cmp(&a.effective_score).unwrap_or(std::cmp::Ordering::Equal));
        g.open_tasks = g.tasks.len();
        g.top_score = g.tasks.first().map(|t| t.effective_score).unwrap_or(0.0);
        g.tasks.truncate(limit_per_client.max(1));
    }
    groups.sort_by(|a, b| b.top_score.partial_cmp(&a.top_score).unwrap_or(std::cmp::Ordering::Equal));
    Ok(groups)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn components_behave_monotonically() {
        assert!(deadline_score(Some(-1)) > deadline_score(Some(0)));
        assert!(deadline_score(Some(1)) > deadline_score(Some(7)));
        assert!(deadline_score(Some(60)) >= 5.0);
        assert!(tier_score(Some("a")) > tier_score(Some("B")));
        let (blocked, _) = effective_score(Some(80.0), Some("A"), Some(1), 0, true);
        let (free, _) = effective_score(Some(80.0), Some("A"), Some(1), 0, false);
        assert_eq!(free - blocked, 15.0);
    }

    #[test]
    fn engine_ranks_tasks_across_clients() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("acme.md"), "---\nid: c-acme\ntitle: Acme Corp\ntype: client\ntier: A\n---\n").unwrap();
        std::fs::write(root.join("globex.md"), "---\nid: c-globex\ntitle: Globex\ntype: client\nclient: Globex\ntier: C\n---\n").unwrap();
        std::fs::write(root.join("t1.md"), "---\nid: t1\ntitle: Urgent fix\ntype: task\nclient: Acme Corp\nstatus: todo\npriority_score: 90\ndue_date: 2026-11-24\nrelations:\n- type: blocks\n  target: t2\n---\n").unwrap();
        std::fs::write(root.join("t2.md"), "---\nid: t2\ntitle: Follow-up\ntype: task\nclient: Acme Corp\nstatus: todo\npriority_score: 90\ndue_date: 2026-11-24\n---\n").unwrap();
        std::fs::write(root.join("t3.md"), "---\nid: t3\ntitle: Someday\ntype: task\nclient: Globex\nstatus: todo\npriority_score: 20\n---\n").unwrap();
        std::fs::write(root.join("t4.md"), "---\nid: t4\ntitle: Done thing\ntype: task\nclient: Globex\nstatus: done\n---\n").unwrap();
        let v = Vault::open_ephemeral(root).unwrap();
        v.full_scan().unwrap();
        let today = NaiveDate::from_ymd_opt(2026, 11, 25);
        let groups = client_priorities(&v, None, 10, today).unwrap();
        assert_eq!(groups[0].client, "Acme Corp");
        assert_eq!(groups[0].tier.as_deref(), Some("A"));
        assert_eq!(groups[0].tasks[0].task.id, "t1");
        assert_eq!(groups[0].tasks[1].blocked_by, vec!["Urgent fix"]);
        assert_eq!(groups[0].tasks[0].days_until_due, Some(-1));
        let globex = groups.iter().find(|g| g.client == "Globex").unwrap();
        assert_eq!(globex.open_tasks, 1, "done tasks and client nodes are excluded");
        let only = client_priorities(&v, Some("globex"), 10, today).unwrap();
        assert_eq!(only.len(), 1);
    }
}
