//! The vault side of smart scheduling: gather open work items and busy
//! time for [`scheduler::propose`], and write a plan as time blocks.

use chrono::{Duration, NaiveDate, NaiveDateTime, NaiveTime};
use serde::{Deserialize, Serialize};

use super::scheduler::{self, Busy, Plan, ProposedBlock, SchedOptions, SchedTask, Slot};
use super::store::{parse_local, span};
use super::CalendarConfig;
use crate::core::error::{CoreError, CoreResult};
use crate::core::vault::Vault;

pub fn options(cfg: &CalendarConfig, now: NaiveDateTime) -> SchedOptions {
    let t = |s: &str, d: u32| NaiveTime::parse_from_str(s, "%H:%M").unwrap_or_else(|_| NaiveTime::from_hms_opt(d, 0, 0).expect("hour"));
    SchedOptions {
        day_start: t(&cfg.working_hours.start, 9),
        day_end: t(&cfg.working_hours.end, 17),
        days: cfg.working_hours.days.clone(),
        buffer: cfg.buffer_minutes,
        min_block: cfg.min_block_minutes,
        max_block: cfg.max_block_minutes,
        max_per_task_per_day: cfg.max_task_minutes_per_day,
        now,
    }
}

/// One block of a plan the user ran (`apply_schedule` input).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BlockInput {
    pub task_id: String,
    pub start: String,
    pub minutes: u32,
}

impl From<&ProposedBlock> for BlockInput {
    fn from(b: &ProposedBlock) -> Self {
        Self { task_id: b.task_id.clone(), start: b.start.clone(), minutes: b.minutes as u32 }
    }
}

impl Vault {
    /// Busy time between two days: timed events that are not marked free
    /// and that the user did not decline.
    pub fn busy_between(&self, from: NaiveDate, to: NaiveDate) -> CoreResult<Vec<Busy>> {
        let mut out = Vec::new();
        for e in self.calendar_events(from, to)? {
            if e.all_day || e.free {
                continue;
            }
            let (Some(s), Some(en)) = (parse_local(&e.start), parse_local(&e.end)) else { continue };
            out.push(Busy { start: s, end: en });
        }
        Ok(out)
    }

    /// Minutes already in future blocks, per task id.
    fn planned_minutes(&self, now: NaiveDateTime) -> CoreResult<std::collections::HashMap<String, u32>> {
        let mut m = std::collections::HashMap::new();
        for (_, fm, f) in self.event_notes()? {
            let Some(task) = fm.get("task").and_then(|v| v.as_str()) else { continue };
            let Some((s, e)) = span(&f) else { continue };
            if e <= now {
                continue;
            }
            if let Some(t) = self.index.resolve(task)? {
                *m.entry(t.id).or_insert(0) += (e - s.max(now)).num_minutes().max(0) as u32;
            }
        }
        Ok(m)
    }

    /// Open tasks as scheduler input (epics and stories are containers, not work blocks).
    pub fn sched_tasks(&self, client: Option<&str>, now: NaiveDateTime) -> CoreResult<Vec<SchedTask>> {
        let items = self.work_items(client, Some(now.date()))?;
        let planned = self.planned_minutes(now)?;
        let title = |id: &str| items.iter().find(|w| w.task.id == id).map(|w| w.task.title.clone()).unwrap_or_else(|| id.to_string());
        Ok(items
            .iter()
            // --- conventions/ux --- checkbox tasks (`cb:` ids) are not time-blocked yet
            .filter(|w| !w.done && !matches!(w.task.node_type.as_str(), "epic" | "story" | "initiative" | "project" | "checkbox"))
            .map(|w| SchedTask {
                id: w.task.id.clone(),
                title: w.task.title.clone(),
                client: w.task.client.clone(),
                score: w.effective_score,
                due: w.task.due_date.as_deref().and_then(|d| {
                    parse_local(d).or_else(|| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(23, 59, 0)))
                }),
                estimate: w.task.duration_minutes,
                already_planned: planned.get(&w.task.id).copied().unwrap_or(0),
                blocked_by: match (w.blocked_by.is_empty(), w.task.status.as_deref()) {
                    (true, Some("blocked")) => vec!["(status: blocked)".into()],
                    _ => w.blocked_by.iter().map(|b| title(b)).collect(),
                },
                unblocks: w.blocks.len(),
                not_before: w.start_date.as_deref().and_then(|d| NaiveDate::parse_from_str(d.get(..10).unwrap_or(d), "%Y-%m-%d").ok()),
            })
            .collect())
    }

    /// A proposed plan for `days` days from `from` (nothing is written).
    pub fn propose_schedule(&self, from: NaiveDate, days: u32, client: Option<&str>, now: NaiveDateTime) -> CoreResult<Plan> {
        let days = days.clamp(1, 14);
        let cfg = self.calendar_config()?;
        let busy = self.busy_between(from - Duration::days(1), from + Duration::days(days as i64))?;
        let tasks = self.sched_tasks(client, now)?;
        Ok(scheduler::propose(&tasks, &busy, from, days, &options(&cfg, now)))
    }

    pub fn free_slots_between(&self, from: NaiveDate, days: u32, now: NaiveDateTime) -> CoreResult<Vec<Slot>> {
        let cfg = self.calendar_config()?;
        let busy = self.busy_between(from - Duration::days(1), from + Duration::days(days as i64))?;
        Ok(scheduler::free_slots(&busy, from, days.clamp(1, 31), &options(&cfg, now)))
    }

    /// Write the blocks of a plan as time blocks. Returns the note paths
    /// and a summary (for the agent log, which makes Run undoable).
    pub fn apply_schedule(&self, blocks: &[BlockInput]) -> CoreResult<(Vec<String>, String)> {
        if blocks.is_empty() {
            return Err(CoreError::Invalid("the plan has no blocks".into()));
        }
        let cfg = self.calendar_config()?;
        let mut paths = Vec::new();
        for b in blocks {
            let start = parse_local(&b.start).ok_or_else(|| CoreError::Invalid(format!("start `{}` must be YYYY-MM-DDTHH:MM", b.start)))?;
            paths.push(self.create_time_block(&cfg, &b.task_id, start, Some(b.minutes))?.0);
        }
        let minutes: u32 = blocks.iter().map(|b| b.minutes).sum();
        let first = parse_local(&blocks[0].start).map(|d| d.format("%a %d %b").to_string()).unwrap_or_default();
        Ok((paths, format!("Scheduled {} time blocks ({:.1} h) from {first}", blocks.len(), minutes as f64 / 60.0)))
    }

    /// Time-block one task: at `start`, or in the first free slot that fits.
    pub fn schedule_task(&self, task: &str, start: Option<&str>, minutes: Option<u32>, now: NaiveDateTime) -> CoreResult<(String, String)> {
        let cfg = self.calendar_config()?;
        let summary = self.index.resolve(task)?.ok_or_else(|| CoreError::NotFound(task.to_string()))?;
        let len = minutes.or(summary.duration_minutes).unwrap_or(60).min(cfg.max_block_minutes.max(60) * 4);
        let start = match start {
            Some(s) => parse_local(s).ok_or_else(|| CoreError::Invalid(format!("start `{s}` must be YYYY-MM-DDTHH:MM")))?,
            None => self
                .free_slots_between(now.date(), 14, now)?
                .into_iter()
                .find(|s| s.minutes() >= len as i64)
                .map(|s| s.start)
                .ok_or_else(|| CoreError::Invalid(format!("no free slot of {len} min in the next two weeks")))?,
        };
        self.create_time_block(&cfg, &summary.id, start, Some(len))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_vault_plan_and_apply_is_undoable() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        // Wednesday is booked solid in the demo; Thursday has room around one review.
        let now = parse_local("2026-11-26T08:00").unwrap();
        let plan = v.propose_schedule(now.date(), 1, None, now).unwrap();
        assert!(!plan.blocks.is_empty(), "{plan:?}");
        // Nothing overlaps the existing blocks and events of the day.
        let busy = v.busy_between(now.date(), now.date()).unwrap();
        for b in &plan.blocks {
            let (s, e) = (parse_local(&b.start).unwrap(), parse_local(&b.end).unwrap());
            assert!(s >= now, "{b:?}");
            assert!(busy.iter().all(|x| e <= x.start || s >= x.end), "{b:?} overlaps");
        }
        assert!(plan.skipped.iter().any(|s| s.reason.starts_with("Blocked by")), "{:?}", plan.skipped);
        let input: Vec<BlockInput> = plan.blocks.iter().map(BlockInput::from).collect();
        let before = v.calendar_events(now.date(), now.date()).unwrap().len();
        let (paths, action) = v.agent_write("schedule", Some("Smart schedule"), || v.apply_schedule(&input)).unwrap();
        assert_eq!(paths.len(), input.len());
        assert!(action.as_ref().unwrap().summary.starts_with("Scheduled"), "{action:?}");
        assert_eq!(v.calendar_events(now.date(), now.date()).unwrap().len(), before + input.len());
        // A second proposal does not plan the same work again.
        let again = v.propose_schedule(now.date(), 1, None, now).unwrap();
        assert!(again.planned_minutes < plan.planned_minutes || again.blocks.is_empty(), "{again:?}");
        v.undo_agent_action(&action.unwrap().id, false).unwrap();
        assert_eq!(v.calendar_events(now.date(), now.date()).unwrap().len(), before);
        // schedule_task finds the first free slot.
        let (path, s) = v.schedule_task("Latency test plan", None, Some(30), now).unwrap();
        assert!(path.starts_with("calendar/"), "{path} {s}");
    }
}
