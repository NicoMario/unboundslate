//! Cycle commitments use the same task relations, estimates and calendar as Work.
use std::collections::{BTreeMap, BTreeSet, HashMap};

use chrono::{Datelike, Duration, NaiveDate, NaiveTime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::gcal::{
    store::{parse_local, CalEvent},
    WorkingHours,
};
use super::work::WorkItem;
use super::{CoreError, CoreResult, Vault};

#[derive(Deserialize)]
pub struct PlanQuery {
    /// Vault-relative cycle note path; the board also takes its date from the filename.
    pub cycle: String,
    pub client: Option<String>,
}

#[derive(Serialize)]
pub struct CalendarLedger {
    pub working_minutes: i64,
    pub busy_minutes: i64,
    pub booked_minutes: i64,
    pub has_calendar_data: bool,
    pub sources: BTreeSet<String>,
    pub working_hours: WorkingHours,
    pub settings_source: String,
    #[serde(skip)]
    reserved: BTreeMap<String, i64>,
}

// A sweep over clipped interval endpoints. Conflicting blocks occupy the clock
// only once. Only an uncontested task reservation can pay down its estimate.
fn calendar_ledger(
    start: NaiveDate,
    hours: WorkingHours,
    events: &[CalEvent],
    scoped: bool,
    settings_source: String,
) -> CoreResult<CalendarLedger> {
    let clock = |s: &str| {
        NaiveTime::parse_from_str(s, "%H:%M")
            .map_err(|_| CoreError::Invalid(format!("Invalid working time {s}")))
    };
    let (from, to) = (clock(&hours.start)?, clock(&hours.end)?);
    let mut ledger = CalendarLedger {
        working_minutes: 0,
        busy_minutes: 0,
        booked_minutes: 0,
        has_calendar_data: !events.is_empty(),
        sources: BTreeSet::new(),
        reserved: BTreeMap::new(),
        working_hours: hours,
        settings_source,
    };
    if from >= to {
        return Err(CoreError::Invalid(
            "Working hours must end after they start".into(),
        ));
    }
    for offset in 0..14 {
        let day = start + Duration::days(offset);
        if !ledger
            .working_hours
            .days
            .contains(&day.weekday().number_from_monday())
        {
            continue;
        }
        let (lo, hi) = (day.and_time(from), day.and_time(to));
        ledger.working_minutes += (hi - lo).num_minutes();
        let mut edges = BTreeMap::new();
        for event in events.iter().filter(|e| !e.all_day && !e.free) {
            let (Some(s), Some(e)) = (parse_local(&event.start), parse_local(&event.end)) else {
                continue;
            };
            let (s, e) = (s.max(lo), e.min(hi));
            if e <= s {
                continue;
            }
            ledger.booked_minutes += (e - s).num_minutes();
            if !scoped {
                ledger.sources.insert(event.path.clone());
            }
            let task = event.task.as_ref().map(|t| t.id.as_str());
            edges.entry(s).or_insert_with(Vec::new).push((task, 1));
            edges.entry(e).or_insert_with(Vec::new).push((task, -1));
        }
        let mut previous = lo;
        let mut active = BTreeMap::<Option<&str>, i32>::new();
        for (at, changes) in edges {
            let minutes = (at - previous).num_minutes();
            if !active.is_empty() {
                ledger.busy_minutes += minutes;
            }
            if active.len() == 1 {
                if let Some(Some(id)) = active.keys().next() {
                    *ledger.reserved.entry(id.to_string()).or_default() += minutes;
                }
            }
            for (owner, delta) in changes {
                let count = active.entry(owner).or_default();
                *count += delta;
                if *count == 0 {
                    active.remove(&owner);
                }
            }
            previous = at;
        }
    }
    Ok(ledger)
}

// Mirrors Work's rank.ts. Unplaced notes retain their board priority order.
fn rank(w: &WorkItem) -> String {
    if let Some(key) = w
        .card
        .fields
        .get("rank")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return key.to_owned();
    }
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    let mut n = 238327 - (w.effective_score.clamp(0., 2000.) * 100.).round() as u32;
    let mut key = [0u8; 3];
    for byte in key.iter_mut().rev() {
        *byte = DIGITS[(n % 62) as usize];
        n /= 62;
    }
    format!(
        "U{}{}V",
        String::from_utf8_lossy(&key),
        w.task
            .id
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .collect::<String>()
    )
}

fn reference(w: &WorkItem) -> Value {
    json!({"id":w.task.id, "path":w.task.path, "title":w.task.title, "milestone":w.card.milestone})
}

pub(super) fn cycle_date(path: &str) -> CoreResult<NaiveDate> {
    static DATE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
        regex::Regex::new(r"(?i)(?:^|/)cycles/[^/]*?(\d{4}-\d{2}-\d{2})[^/]*\.md$").unwrap()
    });
    DATE.captures(path)
        .and_then(|m| m[1].parse().ok())
        .ok_or_else(|| CoreError::Invalid("Choose a dated Markdown note in cycles/".into()))
}

fn milestone_paths<'a>(
    root: &'a WorkItem,
    by_id: &HashMap<&str, &'a WorkItem>,
    visible: &impl Fn(&WorkItem) -> bool,
) -> Vec<Vec<String>> {
    let mut paths = Vec::new();
    let mut parents: HashMap<&str, Option<&str>> = HashMap::from([(root.task.id.as_str(), None)]);
    let mut queue = std::collections::VecDeque::from([root]);
    while let Some(w) = queue.pop_front() {
        if w.card.milestone {
            let mut path = vec![w.task.id.clone()];
            let mut at = w.task.id.as_str();
            while let Some(Some(prev)) = parents.get(at) {
                path.push(String::from(*prev));
                at = prev;
            }
            path.reverse();
            paths.push(path);
        }
        let mut successors: Vec<_> = w.blocks.iter().collect();
        successors.sort_unstable();
        for id in successors {
            if let Some(next) = by_id.get(id.as_str()).filter(|n| visible(n)) {
                if let std::collections::hash_map::Entry::Vacant(entry) =
                    parents.entry(next.task.id.as_str())
                {
                    entry.insert(Some(w.task.id.as_str()));
                    queue.push_back(next);
                }
            }
        }
    }
    paths.sort();
    paths
}

impl Vault {
    pub fn planning_cycles(&self) -> CoreResult<Vec<super::index::NodeSummary>> {
        let mut notes = Vec::new();
        for path in self.index.all_paths()? {
            if cycle_date(&path).is_ok() {
                if let Some(n) = self.index.get_summary_by_path(&path)? {
                    notes.push(n);
                }
            }
        }
        Ok(notes)
    }

    pub fn cycle_plan(&self, query: &PlanQuery) -> CoreResult<Value> {
        let cycle = self
            .index
            .get_summary_by_path(&query.cycle)?
            .ok_or_else(|| CoreError::NotFound(query.cycle.clone()))?;
        let start = cycle_date(&cycle.path)?;
        let key = start.to_string();
        let client = query.client.as_deref();
        let visible = |w: &WorkItem| {
            client.is_none_or(|c| {
                w.task
                    .client
                    .as_deref()
                    .is_some_and(|v| v.eq_ignore_ascii_case(c))
            })
        };
        let mut work = self.work_items(None, None)?;
        work.sort_by_cached_key(|w| (rank(w), w.task.id.clone()));
        let by_id: HashMap<_, _> = work
            .iter()
            .filter(|w| !w.done)
            .map(|w| (w.task.id.as_str(), w))
            .collect();
        let events = self.calendar_events(start, start + Duration::days(13))?;
        let settings_path =
            std::path::Path::new(super::vault::META_DIR).join(super::gcal::CONFIG_FILE);
        let settings_source = if self.root().join(&settings_path).is_file() {
            format!("{}/{}", super::vault::META_DIR, super::gcal::CONFIG_FILE)
        } else {
            "Calendar defaults".into()
        };
        let calendar = calendar_ledger(
            start,
            self.calendar_config()?.working_hours,
            &events,
            client.is_some(),
            settings_source,
        )?;
        let free = calendar.working_minutes - calendar.busy_minutes;
        let mut remaining_free = free;
        let mut estimate = 0;
        let mut credit = 0;
        let mut unknown = 0;
        let mut other_estimate = 0;
        let mut commitments = Vec::new();
        // Reachability from commitments in either direction is assembled by following
        // direct links. Each node appears once, even in a cycle or a diamond.
        let mut pending = Vec::new();
        for w in work
            .iter()
            .filter(|w| !w.done && w.card.fields.get("cycle").and_then(Value::as_str) == Some(&key))
        {
            if matches!(
                w.task.node_type.as_str(),
                "epic" | "initiative" | "checkbox"
            ) {
                continue;
            }
            let minutes = if w.card.milestone {
                Some(0)
            } else {
                w.task.duration_minutes.map(i64::from)
            };
            let reserved = calendar
                .reserved
                .get(&w.task.id)
                .copied()
                .unwrap_or(0)
                .min(minutes.unwrap_or(0));
            let demand = minutes.unwrap_or(0) - reserved;
            let unfunded = (demand - remaining_free).max(0);
            remaining_free = (remaining_free - demand).max(0);
            estimate += minutes.unwrap_or(0);
            credit += reserved;
            unknown += i64::from(minutes.is_none());
            if visible(w) {
                commitments.push(json!({"task":reference(w), "estimate_minutes":minutes, "credited_minutes":reserved, "unfunded_minutes":unfunded,
                    "milestone_paths":milestone_paths(w, &by_id, &visible), "blocked": !w.blocked_by.is_empty() || w.task.status.as_deref() == Some("blocked")}));
                pending.push(w.task.id.as_str());
            } else {
                other_estimate += minutes.unwrap_or(0);
            }
        }
        let mut dependencies = BTreeMap::new();
        while let Some(id) = pending.pop() {
            if dependencies.contains_key(id) {
                continue;
            }
            let Some(w) = by_id.get(id) else { continue };
            let links = |ids: &[String]| -> Vec<String> {
                ids.iter()
                    .filter(|k| by_id.get(k.as_str()).is_some_and(|n| visible(n)))
                    .cloned()
                    .collect()
            };
            let blockers = links(&w.blocked_by);
            let successors = links(&w.blocks);
            for next in blockers.iter().chain(&successors) {
                if let Some(n) = by_id.get(next.as_str()) {
                    pending.push(n.task.id.as_str());
                }
            }
            dependencies.insert(
                id,
                json!({"task": reference(w), "blocked_by":blockers, "blocks":successors,
                "outside_scope": w.blocked_by.len() > blockers.len(), "status":w.task.status}),
            );
        }
        let balance = free - (estimate - credit);
        // An optional one-file move: prefer the smallest independent commitment
        // that would cover the shortfall; keep its actual reservations in place.
        let mut scope_option = None;
        if balance < 0 {
            let candidate = commitments
                .iter()
                .rev()
                .filter_map(|c| {
                    let id = c["task"]["id"].as_str()?;
                    let w = by_id.get(id)?;
                    let relief =
                        c["estimate_minutes"].as_i64()? - c["credited_minutes"].as_i64()?;
                    (relief >= -balance
                        && w.blocks.is_empty()
                        && w.blocked_by.is_empty()
                        && w.task.status.as_deref() != Some("blocked"))
                    .then_some((relief, w))
                })
                .min_by_key(|(relief, _)| *relief);
            if let Some((relief, w)) = candidate {
                let next = self
                    .planning_cycles()?
                    .into_iter()
                    .filter_map(|n| {
                        let day = cycle_date(&n.path).ok()?;
                        (day >= start + Duration::days(14)).then_some((day, n.path))
                    })
                    .min();
                if let Some((day, path)) = next {
                    scope_option = Some(
                        json!({"task":reference(w),"from":key,"to":day,"to_path":path,
                        "relief_minutes":relief,"balance_after_minutes":balance+relief,
                        "preview":{"tool":"write_note","arguments":{"ref":w.task.id,"fields":{"cycle":day},"dry_run":true}}}),
                    );
                }
            }
        }
        Ok(json!({
            "scope_option":scope_option,
            "cycle":{"id":cycle.id,"path":cycle.path,"key":key}, "commitments":commitments, "dependencies":dependencies,
            "calendar":calendar, "estimate_minutes":estimate, "other_client_estimate_minutes":other_estimate,
            "credited_minutes":credit, "free_minutes":free, "unestimated_count":unknown, "balance_minutes":balance,
            "forecast":if balance < 0 {"overbooked"} else if unknown > 0 || !calendar.has_calendar_data {"open"} else {"fits"},
            "forecast_basis":"Allocate free minutes in board rank order to outstanding estimates after task-specific reservation credits. Unknown estimates remain open. unfunded_minutes is a scenario, not a recorded dependency.",
            "formula":"working_minutes − busy_minutes − (estimate_minutes − credited_minutes)"
        }))
    }
}
