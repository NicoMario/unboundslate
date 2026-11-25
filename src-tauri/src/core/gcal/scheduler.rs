//! Smart schedule: a pure function from open tasks and busy time to a plan
//! of time blocks. No I/O; the vault side (`Vault::propose_schedule`)
//! collects the inputs and `apply_schedule` writes the result.
//!
//! 1. Free slots = working hours on working days, minus busy events
//!    widened by the buffer, from `now` (rounded up to 15 minutes) on.
//! 2. Tasks are ordered: blocked ones are left out; tasks due within the
//!    range (plus one day) come first, earliest deadline first; then by
//!    priority score; ties by what they unblock.
//! 3. Each task's remaining estimate (estimate minus time already blocked;
//!    60 min when there is none) is placed greedily into the earliest free
//!    slots before its deadline, in pieces of at most `max_block` and at
//!    least `min_block`, at most `max_per_task_per_day` per day, with the
//!    buffer after each piece. A piece that only fits after the deadline is
//!    marked late; what does not fit at all is reported with the reason.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SchedTask {
    pub id: String,
    pub title: String,
    pub client: Option<String>,
    /// Effective priority score (0–100).
    pub score: f64,
    pub due: Option<NaiveDateTime>,
    /// Estimate in minutes (`duration_minutes`).
    pub estimate: Option<u32>,
    /// Minutes already in future time blocks.
    pub already_planned: u32,
    /// Titles of open tasks blocking this one.
    pub blocked_by: Vec<String>,
    /// How many open tasks wait for this one.
    pub unblocks: usize,
    /// Not before this day (`start_date`).
    pub not_before: Option<NaiveDate>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Busy {
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SchedOptions {
    pub day_start: NaiveTime,
    pub day_end: NaiveTime,
    /// ISO weekdays (1 = Monday).
    pub days: Vec<u32>,
    pub buffer: u32,
    pub min_block: u32,
    pub max_block: u32,
    pub max_per_task_per_day: u32,
    /// Nothing is planned before this moment.
    pub now: NaiveDateTime,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Slot {
    pub start: NaiveDateTime,
    pub end: NaiveDateTime,
}

impl Slot {
    pub fn minutes(&self) -> i64 {
        (self.end - self.start).num_minutes()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProposedBlock {
    pub task_id: String,
    pub title: String,
    pub client: Option<String>,
    /// `YYYY-MM-DDTHH:MM`
    pub start: String,
    pub end: String,
    pub minutes: i64,
    /// 1-based piece number and the number of pieces of this task.
    pub part: u32,
    pub parts: u32,
    pub reason: String,
    /// Ends after the task's deadline.
    pub late: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Skipped {
    pub task_id: String,
    pub title: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    pub from: String,
    pub days: u32,
    pub blocks: Vec<ProposedBlock>,
    pub skipped: Vec<Skipped>,
    /// Free working minutes in the range before planning.
    pub free_minutes: i64,
    pub planned_minutes: i64,
    pub busy_minutes: i64,
}

const FMT: &str = "%Y-%m-%dT%H:%M";
const DEFAULT_ESTIMATE: u32 = 60;

fn round_up_15(t: NaiveDateTime) -> NaiveDateTime {
    let extra = (15 - (t.minute() % 15)) % 15;
    let t = t.with_second(0).and_then(|t| t.with_nanosecond(0)).unwrap_or(t);
    if extra == 0 { t } else { t + Duration::minutes(extra as i64) }
}

/// Free time in working hours over `days` days from `from`, minus busy time and buffers.
pub fn free_slots(busy: &[Busy], from: NaiveDate, days: u32, o: &SchedOptions) -> Vec<Slot> {
    let buf = Duration::minutes(o.buffer as i64);
    let mut busy: Vec<Busy> = busy.iter().filter(|b| b.end > b.start).copied().collect();
    busy.sort_by_key(|b| b.start);
    let earliest = round_up_15(o.now);
    let mut out = Vec::new();
    for i in 0..days {
        let day = from + Duration::days(i as i64);
        if !o.days.contains(&day.weekday().number_from_monday()) {
            continue;
        }
        let mut cursor = day.and_time(o.day_start).max(earliest);
        let close = day.and_time(o.day_end);
        for b in &busy {
            let (bs, be) = (b.start - buf, b.end + buf);
            if be <= cursor || bs >= close {
                continue;
            }
            if bs > cursor {
                out.push(Slot { start: cursor, end: bs.min(close) });
            }
            cursor = cursor.max(be);
            if cursor >= close {
                break;
            }
        }
        if cursor < close {
            out.push(Slot { start: cursor, end: close });
        }
    }
    out.retain(|s| s.minutes() >= 5);
    out
}

fn reason_for(t: &SchedTask) -> String {
    let mut parts = Vec::new();
    if let Some(d) = t.due {
        parts.push(format!("due {}", d.format("%a %d %b")));
    }
    if t.unblocks > 0 {
        parts.push(format!("unblocks {}", t.unblocks));
    }
    parts.push(format!("score {:.0}", t.score));
    if t.estimate.is_none() {
        parts.push(format!("no estimate, {DEFAULT_ESTIMATE} min assumed"));
    }
    let s = parts.join(" · ");
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// Propose a plan. Pure and deterministic.
pub fn propose(tasks: &[SchedTask], busy: &[Busy], from: NaiveDate, days: u32, o: &SchedOptions) -> Plan {
    let mut slots = free_slots(busy, from, days, o);
    let free_minutes: i64 = slots.iter().map(Slot::minutes).sum();
    let range_end = (from + Duration::days(days as i64)).and_hms_opt(0, 0, 0).expect("midnight");
    let lo = from.and_hms_opt(0, 0, 0).expect("midnight");
    let busy_minutes: i64 = busy
        .iter()
        .map(|b| (b.end.min(range_end) - b.start.max(lo)).num_minutes().max(0))
        .sum();
    let mut plan = Plan { from: from.format("%Y-%m-%d").to_string(), days, free_minutes, busy_minutes, ..Default::default() };

    let horizon = range_end + Duration::days(1);
    let mut order: Vec<&SchedTask> = Vec::new();
    for t in tasks {
        if !t.blocked_by.is_empty() {
            plan.skipped.push(Skipped { task_id: t.id.clone(), title: t.title.clone(), reason: format!("Blocked by {}", t.blocked_by.join(", ")) });
        } else if t.estimate.is_some_and(|e| t.already_planned >= e) {
            plan.skipped.push(Skipped { task_id: t.id.clone(), title: t.title.clone(), reason: "Already time-blocked".into() });
        } else if t.not_before.is_some_and(|d| d >= from + Duration::days(days as i64)) {
            plan.skipped.push(Skipped { task_id: t.id.clone(), title: t.title.clone(), reason: format!("Starts {}", t.not_before.unwrap().format("%d %b")) });
        } else {
            order.push(t);
        }
    }
    order.sort_by(|a, b| {
        let urgent = |t: &SchedTask| t.due.filter(|d| *d <= horizon);
        match (urgent(a), urgent(b)) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => std::cmp::Ordering::Equal,
        }
        .then(b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
        .then(b.unblocks.cmp(&a.unblocks))
        .then(a.id.cmp(&b.id))
    });

    let buf = Duration::minutes(o.buffer as i64);
    for t in order {
        let total = t.estimate.unwrap_or(DEFAULT_ESTIMATE).saturating_sub(t.already_planned) as i64;
        let mut need = total;
        let mut pieces: Vec<ProposedBlock> = Vec::new();
        let mut per_day: std::collections::HashMap<NaiveDate, i64> = std::collections::HashMap::new();
        let not_before = t.not_before.and_then(|d| d.and_hms_opt(0, 0, 0));
        // Two passes: before the deadline, then (marked late) after it.
        for late_pass in [false, true] {
            let mut i = 0;
            while need > 0 && i < slots.len() {
                let s = slots[i];
                let start = not_before.map_or(s.start, |nb| s.start.max(nb));
                let mut end = s.end;
                if !late_pass {
                    if let Some(d) = t.due {
                        end = end.min(d);
                    }
                }
                let used = *per_day.get(&start.date()).unwrap_or(&0);
                let room = (end - start).num_minutes().min(o.max_per_task_per_day as i64 - used);
                let min_piece = (o.min_block as i64).min(need);
                if room < min_piece {
                    i += 1;
                    continue;
                }
                let mut len = need.min(o.max_block as i64).min(room);
                // Never leave a remainder shorter than a minimum block.
                let rest = need - len;
                if rest > 0 && rest < o.min_block as i64 && len - (o.min_block as i64 - rest) >= o.min_block as i64 {
                    len -= o.min_block as i64 - rest;
                }
                let piece_end = start + Duration::minutes(len);
                pieces.push(ProposedBlock {
                    task_id: t.id.clone(),
                    title: t.title.clone(),
                    client: t.client.clone(),
                    start: start.format(FMT).to_string(),
                    end: piece_end.format(FMT).to_string(),
                    minutes: len,
                    part: 0,
                    parts: 0,
                    reason: reason_for(t),
                    late: t.due.is_some_and(|d| piece_end > d),
                });
                *per_day.entry(start.date()).or_default() += len;
                need -= len;
                // Cut the slot: what is left before the piece and after it (+ buffer).
                let mut rest = Vec::new();
                if start > s.start && (start - s.start).num_minutes() >= 5 {
                    rest.push(Slot { start: s.start, end: start - buf.min(start - s.start) });
                }
                let after = piece_end + buf;
                if after < s.end && (s.end - after).num_minutes() >= 5 {
                    rest.push(Slot { start: after, end: s.end });
                }
                slots.splice(i..=i, rest);
            }
            if need <= 0 || t.due.is_none() {
                break;
            }
        }
        let n = pieces.len() as u32;
        for (k, p) in pieces.iter_mut().enumerate() {
            p.part = k as u32 + 1;
            p.parts = n;
        }
        if need > 0 {
            let reason = if pieces.is_empty() { "No free slot in the range".to_string() } else { format!("{} of {} min fit in the range", total - need, total) };
            plan.skipped.push(Skipped { task_id: t.id.clone(), title: t.title.clone(), reason });
        }
        plan.blocks.extend(pieces);
    }
    plan.blocks.sort_by(|a, b| a.start.cmp(&b.start));
    plan.planned_minutes = plan.blocks.iter().map(|b| b.minutes).sum();
    plan
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, FMT).unwrap()
    }

    fn opts(now: &str) -> SchedOptions {
        SchedOptions {
            day_start: NaiveTime::from_hms_opt(9, 0, 0).unwrap(),
            day_end: NaiveTime::from_hms_opt(17, 0, 0).unwrap(),
            days: vec![1, 2, 3, 4, 5],
            buffer: 10,
            min_block: 30,
            max_block: 120,
            max_per_task_per_day: 240,
            now: t(now),
        }
    }

    fn task(id: &str, score: f64, est: Option<u32>, due: Option<&str>) -> SchedTask {
        SchedTask {
            id: id.into(),
            title: id.to_uppercase(),
            client: None,
            score,
            due: due.map(t),
            estimate: est,
            already_planned: 0,
            blocked_by: vec![],
            unblocks: 0,
            not_before: None,
        }
    }

    fn day() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 11, 25).unwrap() // Wednesday
    }

    #[test]
    fn free_slots_respect_hours_busy_buffers_and_now() {
        let busy = [Busy { start: t("2026-11-25T10:00"), end: t("2026-11-25T11:00") }, Busy { start: t("2026-11-25T16:30"), end: t("2026-11-25T18:00") }];
        let s = free_slots(&busy, day(), 1, &opts("2026-11-25T09:07"));
        let got: Vec<(String, String)> = s.iter().map(|s| (s.start.format("%H:%M").to_string(), s.end.format("%H:%M").to_string())).collect();
        assert_eq!(got, vec![("09:15".into(), "09:50".into()), ("11:10".into(), "16:20".into())]);
        // Saturday and Sunday are not working days.
        let weekend = NaiveDate::from_ymd_opt(2026, 11, 28).unwrap();
        assert!(free_slots(&[], weekend, 2, &opts("2026-11-25T09:00")).is_empty());
    }

    #[test]
    fn deadlines_first_then_priority_with_pieces_and_buffers() {
        let tasks = [task("big", 95.0, Some(300), None), task("due", 40.0, Some(60), Some("2026-11-25T12:00")), task("small", 70.0, Some(30), None)];
        let busy = [Busy { start: t("2026-11-25T13:00"), end: t("2026-11-25T14:00") }];
        let p = propose(&tasks, &busy, day(), 1, &opts("2026-11-25T08:00"));
        let got: Vec<(&str, &str, &str)> = p.blocks.iter().map(|b| (b.task_id.as_str(), &b.start[11..], &b.end[11..])).collect();
        assert_eq!(
            got,
            vec![
                ("due", "09:00", "10:00"),   // earliest deadline first
                ("big", "10:10", "12:10"),   // highest score, 120 min max piece, 10 min buffer
                ("big", "12:20", "12:50"),   // up to the buffer before the meeting
                ("big", "14:10", "15:40"),   // 4 h per task and day
                ("small", "15:50", "16:20"),
            ]
        );
        assert!(p.blocks.iter().all(|b| !b.late));
        assert_eq!(p.skipped.len(), 1);
        assert_eq!(p.skipped[0].reason, "240 of 300 min fit in the range");
        assert_eq!(p.blocks[0].reason, "Due Wed 25 Nov · score 40");
    }

    #[test]
    fn blocked_planned_and_unestimated_tasks() {
        let mut blocked = task("blocked", 99.0, Some(60), None);
        blocked.blocked_by = vec!["Deploy".into()];
        let mut planned = task("planned", 80.0, Some(60), None);
        planned.already_planned = 60;
        let mut partial = task("partial", 70.0, Some(90), None);
        partial.already_planned = 60;
        let p = propose(&[blocked, planned, partial, task("noest", 10.0, None, None)], &[], day(), 1, &opts("2026-11-25T08:00"));
        assert_eq!(p.skipped.iter().map(|s| s.reason.as_str()).collect::<Vec<_>>(), vec!["Blocked by Deploy", "Already time-blocked"]);
        assert_eq!(p.blocks[0].task_id, "partial");
        assert_eq!(p.blocks[0].minutes, 30, "only the rest of the estimate");
        assert_eq!(p.blocks[1].minutes, 60);
        assert!(p.blocks[1].reason.contains("no estimate"));
    }

    #[test]
    fn no_crumbs_shorter_than_a_minimum_block() {
        // 65 min of work, a 60 min gap before a meeting: 35 + 30, not 60 + 5.
        let busy = [Busy { start: t("2026-11-25T10:10"), end: t("2026-11-25T11:00") }];
        let p = propose(&[task("x", 50.0, Some(65), None)], &busy, day(), 1, &opts("2026-11-25T09:00"));
        assert_eq!(p.blocks.iter().map(|b| b.minutes).collect::<Vec<_>>(), vec![35, 30]);
    }

    #[test]
    fn late_pieces_and_week_spread() {
        // Due today at 10:00 with 3 h of work and a meeting until 10: only after the deadline.
        let tasks = [task("late", 50.0, Some(180), Some("2026-11-25T10:00"))];
        let busy = [Busy { start: t("2026-11-25T09:00"), end: t("2026-11-25T10:00") }];
        let p = propose(&tasks, &busy, day(), 1, &opts("2026-11-25T08:00"));
        assert!(p.blocks.iter().all(|b| b.late), "{p:?}");
        assert_eq!(p.planned_minutes, 180);
        // A long task over a week: at most 4 h per day, Thursday and Friday too.
        let p = propose(&[task("long", 90.0, Some(600), None)], &[], day(), 5, &opts("2026-11-25T08:00"));
        let days: std::collections::BTreeSet<&str> = p.blocks.iter().map(|b| &b.start[..10]).collect();
        assert_eq!(days.into_iter().collect::<Vec<_>>(), vec!["2026-11-25", "2026-11-26", "2026-11-27"]);
        assert_eq!(p.planned_minutes, 600);
        assert_eq!(p.blocks.last().unwrap().parts, p.blocks.len() as u32);
        assert_eq!(p.free_minutes, 3 * 480);
    }
}
