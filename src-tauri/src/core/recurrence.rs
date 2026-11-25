//! Recurring tasks. A task with `repeat:` in its frontmatter gets a new
//! occurrence when it is set to done:
//!
//! * calendar based: `every day`, `daily`, `every 2 weeks`, `weekly`,
//!   `every monday`, `every mon, thu`, `every weekday`, `monthly`,
//!   `monthly on 1`, `every 3 months on 15`, `yearly`;
//! * completion based: `after completion 3 days`, `3 days after completion`,
//!   `every 2 weeks after completion`.
//!
//! Calendar rules continue from the previous due date and skip occurrences
//! that are already past on the day the task was completed; completion rules
//! count from the day it was completed. The next occurrence is a new note
//! (same folder, fields and body, status todo, checklist unchecked, GitHub
//! link dropped). `recurrence_of` / `recurrence_next` link the two notes and
//! keep a task from spawning twice.

use chrono::{Datelike, Duration, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_yaml::Value as Yaml;

use super::checklist;
use super::error::{CoreError, CoreResult};
use super::index::NodeSummary;
use super::node::{new_node_id, DueDate};
use super::vault::Vault;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Unit {
    Day,
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Repeat {
    /// Every `n` units from the previous due date.
    Every { n: u32, unit: Unit },
    /// On the given weekdays.
    Weekdays { days: Vec<u8> },
    /// Every `n` months on day `day` (clamped to the month's length).
    MonthDay { n: u32, day: u32 },
    /// `n` units after the day it was completed.
    AfterCompletion { n: u32, unit: Unit },
}

fn unit_of(word: &str) -> Option<Unit> {
    Some(match word.trim_end_matches('s') {
        "day" => Unit::Day,
        "week" => Unit::Week,
        "month" => Unit::Month,
        "year" => Unit::Year,
        _ => return None,
    })
}

fn weekday_of(word: &str) -> Option<u8> {
    Some(match word.trim_end_matches('s') {
        "mon" | "monday" => 0,
        "tue" | "tues" | "tuesday" => 1,
        "wed" | "wednesday" => 2,
        "thu" | "thur" | "thurs" | "thursday" => 3,
        "fri" | "friday" => 4,
        "sat" | "saturday" => 5,
        "sun" | "sunday" => 6,
        _ => return None,
    })
}

fn number(word: &str) -> Option<u32> {
    match word {
        "a" | "an" | "one" => Some(1),
        "other" | "two" => Some(2),
        "three" => Some(3),
        _ => word.trim_end_matches(['.', 's', 't', 'n', 'd', 'r', 'h']).parse().ok().or_else(|| word.parse().ok()),
    }
    .filter(|n| *n > 0 && *n <= 1000)
}

fn bad(text: &str) -> CoreError {
    CoreError::Invalid(format!(
        "`repeat: {text}` is not understood; try `every 2 weeks`, `every monday`, `monthly on 1` or `after completion 3 days`"
    ))
}

/// Parse a `repeat:` value.
pub fn parse(text: &str) -> CoreResult<Repeat> {
    let raw = text.trim().to_lowercase();
    let cleaned = raw.replace([',', '+'], " ").replace(" and ", " ");
    let words: Vec<&str> = cleaned.split_whitespace().filter(|w| *w != "the").collect();
    if words.is_empty() {
        return Err(bad(text));
    }
    // Completion based: "after completion 3 days", "3 days after completion", "every 2 weeks after completion".
    let completion = raw.contains("after completion") || raw.contains("after done") || raw.contains("after completing");
    if completion {
        let rest: Vec<&str> = words.iter().copied().filter(|w| !matches!(*w, "after" | "completion" | "done" | "completing" | "every")).collect();
        let (n, unit) = match rest.as_slice() {
            [u] => (1, unit_of(u)),
            [n, u] => (number(n).ok_or_else(|| bad(text))?, unit_of(u)),
            _ => return Err(bad(text)),
        };
        return Ok(Repeat::AfterCompletion { n, unit: unit.ok_or_else(|| bad(text))? });
    }
    let shorthand = |w: &str| match w {
        "daily" => Some(Unit::Day),
        "weekly" => Some(Unit::Week),
        "monthly" => Some(Unit::Month),
        "yearly" | "annually" => Some(Unit::Year),
        _ => None,
    };
    // "monthly on 1", "every month on the 15th", "every 3 months on 1"
    if let Some(on) = words.iter().position(|w| *w == "on") {
        let (head, tail) = (&words[..on], &words[on + 1..]);
        let day = match tail {
            [d] => number(d),
            _ => None,
        };
        let n = match head {
            ["monthly"] | ["every", "month"] => Some(1),
            ["every", n, u] if unit_of(u) == Some(Unit::Month) => number(n),
            _ => None,
        };
        if let (Some(n), Some(day)) = (n, day) {
            if (1..=31).contains(&day) {
                return Ok(Repeat::MonthDay { n, day });
            }
        }
        return Err(bad(text));
    }
    match words.as_slice() {
        [w] if shorthand(w).is_some() => return Ok(Repeat::Every { n: 1, unit: shorthand(w).unwrap() }),
        ["biweekly"] | ["fortnightly"] => return Ok(Repeat::Every { n: 2, unit: Unit::Week }),
        ["every", "weekday"] | ["every", "workday"] | ["weekdays"] => return Ok(Repeat::Weekdays { days: vec![0, 1, 2, 3, 4] }),
        ["every", "weekend"] => return Ok(Repeat::Weekdays { days: vec![5, 6] }),
        ["every", u] if unit_of(u).is_some() => return Ok(Repeat::Every { n: 1, unit: unit_of(u).unwrap() }),
        ["every", n, u] if unit_of(u).is_some() && number(n).is_some() => {
            return Ok(Repeat::Every { n: number(n).unwrap(), unit: unit_of(u).unwrap() })
        }
        _ => {}
    }
    if words[0] == "every" && words.len() > 1 {
        let days: Option<Vec<u8>> = words[1..].iter().map(|w| weekday_of(w)).collect();
        if let Some(mut days) = days {
            days.sort();
            days.dedup();
            return Ok(Repeat::Weekdays { days });
        }
    }
    Err(bad(text))
}

const DAY_NAMES: [&str; 7] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

fn unit_text(n: u32, unit: Unit) -> String {
    let w = match unit {
        Unit::Day => "day",
        Unit::Week => "week",
        Unit::Month => "month",
        Unit::Year => "year",
    };
    if n == 1 {
        w.to_string()
    } else {
        format!("{n} {w}s")
    }
}

fn ordinal(d: u32) -> String {
    let suffix = match (d % 10, d % 100) {
        (1, x) if x != 11 => "st",
        (2, x) if x != 12 => "nd",
        (3, x) if x != 13 => "rd",
        _ => "th",
    };
    format!("{d}{suffix}")
}

impl Repeat {
    /// Plain-language description ("Every 2 weeks", "3 days after completion").
    pub fn describe(&self) -> String {
        match self {
            Repeat::Every { n, unit } => format!("Every {}", unit_text(*n, *unit)),
            Repeat::Weekdays { days } if days == &[0, 1, 2, 3, 4] => "Every weekday".into(),
            Repeat::Weekdays { days } => format!("Every {}", days.iter().map(|d| DAY_NAMES[*d as usize % 7]).collect::<Vec<_>>().join(", ")),
            Repeat::MonthDay { n, day } => {
                if *n == 1 {
                    format!("Monthly on the {}", ordinal(*day))
                } else {
                    format!("Every {n} months on the {}", ordinal(*day))
                }
            }
            Repeat::AfterCompletion { n, unit } => format!("{} after completion", unit_text(*n, *unit)),
        }
    }

    pub fn completion_based(&self) -> bool {
        matches!(self, Repeat::AfterCompletion { .. })
    }

    /// The next due day after a task due on `due` was completed on `done_on`.
    pub fn next(&self, due: Option<NaiveDate>, done_on: NaiveDate) -> NaiveDate {
        let base = due.unwrap_or(done_on);
        match self {
            Repeat::AfterCompletion { n, unit } => step(done_on, *n, *unit, 1),
            Repeat::Every { n, unit } => {
                let mut k = 1;
                loop {
                    let d = step(base, *n, *unit, k);
                    if d > done_on || k > 10_000 {
                        return d;
                    }
                    k += 1;
                }
            }
            Repeat::Weekdays { days } => {
                let from = base.max(done_on);
                (1..=7)
                    .map(|i| from + Duration::days(i))
                    .find(|d| days.contains(&(d.weekday().num_days_from_monday() as u8)))
                    .unwrap_or(from + Duration::days(7))
            }
            Repeat::MonthDay { n, day } => {
                let first = NaiveDate::from_ymd_opt(base.year(), base.month(), 1).expect("valid month");
                let mut k = 0;
                loop {
                    let month = first.checked_add_months(Months::new(n * k)).unwrap_or(first);
                    let d = clamp_day(month, *day);
                    if (d > base && d > done_on) || k > 10_000 {
                        return d;
                    }
                    k += 1;
                }
            }
        }
    }
}

fn clamp_day(month_start: NaiveDate, day: u32) -> NaiveDate {
    (1..=day).rev().find_map(|d| NaiveDate::from_ymd_opt(month_start.year(), month_start.month(), d)).unwrap_or(month_start)
}

/// `base` moved by `k × n` units (months are counted from `base`, so the 31st stays the last day).
fn step(base: NaiveDate, n: u32, unit: Unit, k: u32) -> NaiveDate {
    let times = n.saturating_mul(k);
    match unit {
        Unit::Day => base + Duration::days(times as i64),
        Unit::Week => base + Duration::days(7 * times as i64),
        Unit::Month => base.checked_add_months(Months::new(times)).unwrap_or(base),
        Unit::Year => base.checked_add_months(Months::new(12 * times)).unwrap_or(base),
    }
}

/// What the Inspector shows while a rule is typed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepeatPreview {
    pub ok: bool,
    pub description: Option<String>,
    pub completion_based: bool,
    /// Next due date if the task were completed on `today`.
    pub next_due: Option<String>,
    pub error: Option<String>,
}

pub fn preview(text: &str, due: Option<&str>, today: NaiveDate) -> RepeatPreview {
    match parse(text) {
        Ok(r) => {
            let due_date = due.and_then(|d| d.parse::<DueDate>().ok()).map(|d| d.date());
            RepeatPreview {
                ok: true,
                description: Some(r.describe()),
                completion_based: r.completion_based(),
                next_due: Some(r.next(due_date, today).format("%Y-%m-%d").to_string()),
                error: None,
            }
        }
        Err(e) => RepeatPreview { ok: false, description: None, completion_based: false, next_due: None, error: Some(e.to_string()) },
    }
}

/// Frontmatter keys that belong to one occurrence only.
const PER_OCCURRENCE: &[&str] = &[
    "github_state",
    "github_title",
    "github_labels",
    "github_updated_at",
    "github_prs",
    "recurrence_next",
    "recurrence_of",
    "completed_at",
];

impl Vault {
    /// Create the next occurrence of a recurring task that was completed on
    /// `done_on`. Returns `None` when the task does not repeat or already
    /// has a next occurrence.
    pub fn spawn_next_occurrence(&self, reference: &str, done_on: NaiveDate) -> CoreResult<Option<NodeSummary>> {
        let (summary, mut node) = self.read_node(reference)?;
        let fm = &node.frontmatter;
        let Some(rule) = fm.extra.get("repeat").and_then(|v| v.as_str()).map(str::to_string) else { return Ok(None) };
        if fm.extra.contains_key("recurrence_next") {
            return Ok(None);
        }
        let repeat = parse(&rule)?;
        let next_day = repeat.next(fm.due_date.map(|d| d.date()), done_on);
        let shift = |d: DueDate, days: i64| match d {
            DueDate::Date(x) => DueDate::Date(x + Duration::days(days)),
            DueDate::DateTime(x) => DueDate::DateTime(x + Duration::days(days)),
        };
        let mut next = node.clone();
        let nf = &mut next.frontmatter;
        nf.id = new_node_id();
        nf.status = Some("todo".into());
        nf.github_issue_url = None;
        nf.gcal_event_id = None;
        let delta = match fm.due_date {
            Some(d) => (next_day - d.date()).num_days(),
            None => 0,
        };
        nf.due_date = Some(match fm.due_date {
            Some(d) => shift(d, delta),
            None => DueDate::Date(next_day),
        });
        if let (Some(s), Some(_)) = (fm.start_date, fm.due_date) {
            nf.start_date = Some(shift(s, delta));
        } else {
            nf.start_date = None;
        }
        for k in PER_OCCURRENCE {
            nf.extra.remove(*k);
        }
        nf.extra.insert("recurrence_of".into(), Yaml::String(fm.id.clone()));
        next.body = checklist::reset(&super::github::remove_section(&node.body, super::github::COMMENTS_HEADING));
        let folder = summary.path.rsplit_once('/').map_or("", |(f, _)| f);
        let rel = self.unique_path(folder, &format!("{} {}", fm.title, next_day.format("%Y-%m-%d")), ".md")?;
        let id = self.write_node(&rel, &next)?;
        node.frontmatter.extra.insert("recurrence_next".into(), Yaml::String(id.clone()));
        node.frontmatter.extra.insert("completed_at".into(), Yaml::String(done_on.format("%Y-%m-%d").to_string()));
        self.write_node(&summary.path, &node)?;
        self.index.get_summary(&id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn parses_the_documented_forms() {
        assert_eq!(parse("every 2 weeks").unwrap(), Repeat::Every { n: 2, unit: Unit::Week });
        assert_eq!(parse("Daily").unwrap(), Repeat::Every { n: 1, unit: Unit::Day });
        assert_eq!(parse("every other week").unwrap(), Repeat::Every { n: 2, unit: Unit::Week });
        assert_eq!(parse("every monday").unwrap(), Repeat::Weekdays { days: vec![0] });
        assert_eq!(parse("every mon, thu").unwrap(), Repeat::Weekdays { days: vec![0, 3] });
        assert_eq!(parse("every weekday").unwrap(), Repeat::Weekdays { days: vec![0, 1, 2, 3, 4] });
        assert_eq!(parse("monthly on 1").unwrap(), Repeat::MonthDay { n: 1, day: 1 });
        assert_eq!(parse("every month on the 15th").unwrap(), Repeat::MonthDay { n: 1, day: 15 });
        assert_eq!(parse("every 3 months on 31").unwrap(), Repeat::MonthDay { n: 3, day: 31 });
        assert_eq!(parse("after completion 3 days").unwrap(), Repeat::AfterCompletion { n: 3, unit: Unit::Day });
        assert_eq!(parse("2 weeks after completion").unwrap(), Repeat::AfterCompletion { n: 2, unit: Unit::Week });
        assert_eq!(parse("yearly").unwrap(), Repeat::Every { n: 1, unit: Unit::Year });
        for bad in ["", "sometimes", "every blue moon", "monthly on 40", "every 0 days"] {
            assert!(parse(bad).is_err(), "{bad}");
        }
        assert_eq!(parse("every 2 weeks").unwrap().describe(), "Every 2 weeks");
        assert_eq!(parse("monthly on 1").unwrap().describe(), "Monthly on the 1st");
        assert_eq!(parse("after completion 3 days").unwrap().describe(), "3 days after completion");
        assert_eq!(parse("every tue, fri").unwrap().describe(), "Every Tuesday, Friday");
    }

    #[test]
    fn calendar_rules_continue_from_the_due_date() {
        let weekly = parse("every 2 weeks").unwrap();
        // Done early: next is two weeks after the due date.
        assert_eq!(weekly.next(Some(d("2026-11-27")), d("2026-11-25")), d("2026-12-11"));
        // Done very late: skip occurrences that are already past.
        assert_eq!(weekly.next(Some(d("2026-10-02")), d("2026-11-25")), d("2026-11-27"));
        let monday = parse("every monday").unwrap();
        assert_eq!(monday.next(Some(d("2026-11-23")), d("2026-11-25")), d("2026-11-30"));
        let first = parse("monthly on 1").unwrap();
        assert_eq!(first.next(Some(d("2026-12-01")), d("2026-11-30")), d("2027-01-01"));
        assert_eq!(first.next(Some(d("2026-11-20")), d("2026-11-25")), d("2026-12-01"));
        let last = parse("every month on 31").unwrap();
        assert_eq!(last.next(Some(d("2027-01-31")), d("2027-01-31")), d("2027-02-28"));
        let monthly = parse("monthly").unwrap();
        assert_eq!(monthly.next(Some(d("2027-01-31")), d("2027-01-20")), d("2027-02-28"));
        assert_eq!(parse("daily").unwrap().next(None, d("2026-11-25")), d("2026-11-26"));
    }

    #[test]
    fn completion_rules_count_from_the_completion_day() {
        let r = parse("after completion 3 days").unwrap();
        assert_eq!(r.next(Some(d("2026-11-01")), d("2026-11-25")), d("2026-11-28"));
        let p = preview("after completion 1 week", None, d("2026-11-25"));
        assert!(p.ok && p.completion_based);
        assert_eq!(p.next_due.as_deref(), Some("2026-12-02"));
        assert!(!preview("whenever", None, d("2026-11-25")).ok);
    }

    #[test]
    fn next_occurrence_is_a_new_note() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        std::fs::create_dir_all(dir.path().join("tasks")).unwrap();
        std::fs::write(
            dir.path().join("tasks/review.md"),
            "---\nid: t-review\ntitle: Weekly review\ntype: task\nstatus: done\ndue_date: 2026-11-27T16:00\nstart_date: 2026-11-26\nrepeat: every friday\ngithub_issue_url: https://github.com/a/b/issues/1\ngithub_state: open\n---\n# Weekly review\n\n- [x] Inbox\n- [ ] Plan\n\n## GitHub comments\n\n> old\n",
        )
        .unwrap();
        v.full_scan().unwrap();
        let next = v.spawn_next_occurrence("t-review", d("2026-11-25")).unwrap().unwrap();
        assert_eq!(next.due_date.as_deref(), Some("2026-12-04T16:00"));
        assert_eq!(next.status.as_deref(), Some("todo"));
        assert!(next.github_issue_url.is_none());
        assert_eq!(next.path, "tasks/weekly-review-2026-12-04.md");
        let (_, n) = v.read_node(&next.id).unwrap();
        assert_eq!(n.frontmatter.start_date.map(|s| s.to_string()).as_deref(), Some("2026-12-03"));
        assert!(n.body.contains("- [ ] Inbox") && !n.body.contains("[x]"));
        assert!(!n.body.contains("GitHub comments"));
        assert!(!n.frontmatter.extra.contains_key("github_state"));
        assert_eq!(n.frontmatter.extra.get("recurrence_of").and_then(|v| v.as_str()), Some("t-review"));
        // Only once.
        assert!(v.spawn_next_occurrence("t-review", d("2026-11-25")).unwrap().is_none());
    }
}
