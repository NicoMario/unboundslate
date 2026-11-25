//! iCalendar (`.ics`, RFC 5545) importer.
//!
//! Every `VEVENT` becomes a `type: event` note in `<dest>/<calendar>/`:
//! `start_date`, `duration_minutes`, `end`, `all_day`, `location`,
//! `attendees`, `organizer`, `rrule`, `exdates`, `uid`, `url`, categories →
//! tags (plus `meeting` when there are attendees), description → body.
//!
//! Timed events also carry a `blocks` list, which is how `core/schedule.rs`
//! reads time blocks, so they appear in Today and Calendar at once.
//! Recurring events keep their `RRULE` and are expanded into blocks for a
//! window (default: 30 days back to 180 days ahead). DAILY, WEEKLY,
//! MONTHLY and YEARLY rules with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY
//! and BYMONTH are expanded; `EXDATE`s are left out, and an instance moved
//! with `RECURRENCE-ID` becomes a note of its own.
//!
//! Times: UTC times (`…Z`) are converted to this Mac's time zone; times with
//! a `TZID` and floating times are kept as wall-clock time.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc, Weekday};
use serde_json::{json, Value};

use super::plan::ImportPlan;
use super::util::{self, frontmatter, set};
use super::ImportOptions;
use crate::core::error::{CoreError, CoreResult};
use crate::core::markdown;
use crate::core::node::{DueDate, Node, NodeType};
use crate::core::vault::slugify;

#[derive(Debug, Clone, PartialEq)]
struct Prop {
    name: String,
    params: Vec<(String, String)>,
    value: String,
}

impl Prop {
    fn param(&self, key: &str) -> Option<&str> {
        self.params.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.as_str())
    }
}

#[derive(Debug, Clone, Default)]
struct Component {
    name: String,
    props: Vec<Prop>,
}

impl Component {
    fn get(&self, name: &str) -> Option<&Prop> {
        self.props.iter().find(|p| p.name == name)
    }
    fn text(&self, name: &str) -> String {
        self.get(name).map(|p| unescape(&p.value)).unwrap_or_default()
    }
    fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Prop> + 'a {
        self.props.iter().filter(move |p| p.name == name)
    }
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(o) => out.push(o),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Split one content line into name, parameters and value (quotes respected).
fn parse_line(line: &str) -> Option<Prop> {
    let mut in_quotes = false;
    let mut colon = None;
    for (i, c) in line.char_indices() {
        match c {
            '"' => in_quotes = !in_quotes,
            ':' if !in_quotes => {
                colon = Some(i);
                break;
            }
            _ => {}
        }
    }
    let colon = colon?;
    let (head, value) = (&line[..colon], &line[colon + 1..]);
    let mut parts = Vec::new();
    let mut cur = String::new();
    in_quotes = false;
    for c in head.chars() {
        match c {
            '"' => in_quotes = !in_quotes,
            ';' if !in_quotes => parts.push(std::mem::take(&mut cur)),
            _ => cur.push(c),
        }
    }
    parts.push(cur);
    let name = parts.remove(0).to_ascii_uppercase();
    let params = parts.into_iter().filter_map(|p| p.split_once('=').map(|(k, v)| (k.to_ascii_uppercase(), v.to_string()))).collect();
    Some(Prop { name, params, value: value.to_string() })
}

/// The components of a calendar (unfolded lines; nested ones flattened).
fn parse(text: &str) -> (Vec<Component>, Vec<Prop>) {
    let mut lines: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let raw = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some(cont) = raw.strip_prefix(' ').or_else(|| raw.strip_prefix('\t')) {
            if let Some(last) = lines.last_mut() {
                last.push_str(cont);
                continue;
            }
        }
        if !raw.is_empty() {
            lines.push(raw.to_string());
        }
    }
    let mut stack: Vec<Component> = Vec::new();
    let mut done = Vec::new();
    let mut calendar_props = Vec::new();
    for l in lines {
        let Some(p) = parse_line(&l) else { continue };
        match p.name.as_str() {
            "BEGIN" => stack.push(Component { name: p.value.trim().to_ascii_uppercase(), props: vec![] }),
            "END" => {
                if let Some(c) = stack.pop() {
                    if c.name == "VCALENDAR" {
                        calendar_props.extend(c.props);
                    } else if stack.len() <= 1 {
                        done.push(c);
                    }
                }
            }
            _ => {
                if let Some(c) = stack.last_mut() {
                    c.props.push(p);
                }
            }
        }
    }
    (done, calendar_props)
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum When {
    Day(NaiveDate),
    At(NaiveDateTime),
}

impl When {
    fn date(&self) -> NaiveDate {
        match self {
            When::Day(d) => *d,
            When::At(t) => t.date(),
        }
    }
    fn naive(&self) -> NaiveDateTime {
        match self {
            When::Day(d) => d.and_time(NaiveTime::MIN),
            When::At(t) => *t,
        }
    }
}

fn parse_when(value: &str, date_only: bool) -> Option<When> {
    let v = value.trim();
    if date_only || v.len() == 8 {
        return NaiveDate::parse_from_str(v, "%Y%m%d").ok().map(When::Day);
    }
    if let Some(utc) = v.strip_suffix('Z') {
        let t = NaiveDateTime::parse_from_str(utc, "%Y%m%dT%H%M%S").ok()?;
        return Some(When::At(Utc.from_utc_datetime(&t).with_timezone(&Local).naive_local()));
    }
    NaiveDateTime::parse_from_str(v, "%Y%m%dT%H%M%S").ok().map(When::At)
}

fn prop_when(p: &Prop) -> Option<When> {
    parse_when(&p.value, p.param("VALUE").is_some_and(|v| v.eq_ignore_ascii_case("DATE")))
}

/// `P1DT2H30M`, `PT15M`, `P1W` → duration.
fn parse_duration(s: &str) -> Option<Duration> {
    let s = s.trim();
    let (neg, s) = s.strip_prefix('-').map_or((false, s.trim_start_matches('+')), |r| (true, r));
    let s = s.strip_prefix('P')?;
    let mut total = 0i64;
    let mut num = String::new();
    let mut in_time = false;
    for c in s.chars() {
        match c {
            'T' => in_time = true,
            '0'..='9' => num.push(c),
            unit => {
                let n: i64 = num.parse().ok()?;
                num.clear();
                total += n * match (unit, in_time) {
                    ('W', _) => 7 * 86400,
                    ('D', _) => 86400,
                    ('H', true) => 3600,
                    ('M', true) => 60,
                    ('S', true) => 1,
                    _ => return None,
                };
            }
        }
    }
    Some(Duration::seconds(if neg { -total } else { total }))
}

fn weekday(s: &str) -> Option<Weekday> {
    Some(match s {
        "MO" => Weekday::Mon,
        "TU" => Weekday::Tue,
        "WE" => Weekday::Wed,
        "TH" => Weekday::Thu,
        "FR" => Weekday::Fri,
        "SA" => Weekday::Sat,
        "SU" => Weekday::Sun,
        _ => return None,
    })
}

/// The `n`th (1-based, negative from the end) `wd` of a month.
fn nth_weekday(year: i32, month: u32, wd: Weekday, n: i32) -> Option<NaiveDate> {
    let days: Vec<NaiveDate> = (1..=31).filter_map(|d| NaiveDate::from_ymd_opt(year, month, d)).filter(|d| d.weekday() == wd).collect();
    if n > 0 {
        days.get(n as usize - 1).copied()
    } else {
        days.len().checked_sub((-n) as usize).and_then(|i| days.get(i)).copied()
    }
}

fn add_months(year: i32, month: u32, add: i64) -> (i32, u32) {
    let m = (year as i64 * 12 + (month as i64 - 1)) + add;
    ((m.div_euclid(12)) as i32, (m.rem_euclid(12) + 1) as u32)
}

/// Occurrence starts of a recurrence rule, up to `until_window` (inclusive).
/// Returns None when the rule uses parts that are not supported.
fn expand(rule: &str, start: When, exdates: &HashSet<NaiveDateTime>, until_window: NaiveDate) -> Option<Vec<When>> {
    let parts: HashMap<String, String> = rule.split(';').filter_map(|p| p.split_once('=')).map(|(k, v)| (k.to_ascii_uppercase(), v.to_ascii_uppercase())).collect();
    let supported = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"];
    if parts.keys().any(|k| !supported.contains(&k.as_str())) {
        return None;
    }
    let interval: i64 = parts.get("INTERVAL").and_then(|i| i.parse().ok()).unwrap_or(1).max(1);
    let count: Option<usize> = parts.get("COUNT").and_then(|c| c.parse().ok());
    let until = parts.get("UNTIL").and_then(|u| parse_when(u, false)).map(|w| match w {
        When::Day(d) => d.and_hms_opt(23, 59, 59).unwrap_or(d.and_time(NaiveTime::MIN)),
        When::At(t) => t,
    });
    let byday: Vec<(i32, Weekday)> = parts
        .get("BYDAY")
        .map(|b| {
            b.split(',')
                .filter_map(|d| {
                    let (n, wd) = d.split_at(d.len().saturating_sub(2));
                    Some((n.parse().unwrap_or(0), weekday(wd)?))
                })
                .collect()
        })
        .unwrap_or_default();
    let bymonthday: Vec<i32> = parts.get("BYMONTHDAY").map(|b| b.split(',').filter_map(|d| d.parse().ok()).collect()).unwrap_or_default();
    let bymonth: Vec<u32> = parts.get("BYMONTH").map(|b| b.split(',').filter_map(|d| d.parse().ok()).collect()).unwrap_or_default();
    let s = start.naive();
    let time = s.time();
    let at = |d: NaiveDate| match start {
        When::Day(_) => When::Day(d),
        When::At(_) => When::At(d.and_time(time)),
    };

    let mut out = Vec::new();
    let mut n = 0usize;
    for period in 0..5000i64 {
        let step = period * interval;
        let mut cands: Vec<NaiveDate> = match parts.get("FREQ").map(String::as_str) {
            Some("DAILY") => vec![s.date() + Duration::days(step)],
            Some("WEEKLY") => {
                let week_start = s.date() - Duration::days(s.date().weekday().num_days_from_monday() as i64) + Duration::weeks(step);
                if byday.is_empty() {
                    vec![s.date() + Duration::weeks(step)]
                } else {
                    byday.iter().map(|(_, wd)| week_start + Duration::days(wd.num_days_from_monday() as i64)).collect()
                }
            }
            Some("MONTHLY") => {
                let (y, m) = add_months(s.year(), s.month(), step);
                if !byday.is_empty() {
                    byday
                        .iter()
                        .flat_map(|(k, wd)| if *k == 0 { (1..=5).filter_map(|i| nth_weekday(y, m, *wd, i)).collect::<Vec<_>>() } else { nth_weekday(y, m, *wd, *k).into_iter().collect() })
                        .collect()
                } else {
                    let days = if bymonthday.is_empty() { vec![s.day() as i32] } else { bymonthday.clone() };
                    days.iter()
                        .filter_map(|d| {
                            if *d > 0 {
                                NaiveDate::from_ymd_opt(y, m, *d as u32)
                            } else {
                                let (ny, nm) = add_months(y, m, 1);
                                NaiveDate::from_ymd_opt(ny, nm, 1).map(|f| f + Duration::days(*d as i64))
                            }
                        })
                        .collect()
                }
            }
            Some("YEARLY") => {
                let y = s.year() + step as i32;
                let months = if bymonth.is_empty() { vec![s.month()] } else { bymonth.clone() };
                months.iter().filter_map(|m| NaiveDate::from_ymd_opt(y, *m, s.day())).collect()
            }
            _ => return None,
        };
        cands.sort();
        cands.dedup();
        let mut past_window = false;
        for d in cands {
            let w = at(d);
            if w.naive() < s {
                continue;
            }
            if until.is_some_and(|u| w.naive() > u) || count.is_some_and(|c| n >= c) {
                return Some(out);
            }
            if d > until_window {
                past_window = true;
                break;
            }
            n += 1;
            if !exdates.contains(&w.naive()) {
                out.push(w);
            }
        }
        if past_window {
            break;
        }
    }
    Some(out)
}

fn attendee(p: &Prop) -> String {
    let email = p.value.trim().trim_start_matches("mailto:").trim_start_matches("MAILTO:");
    let name = p.param("CN").map(|c| c.trim_matches('"')).unwrap_or("");
    let status = p.param("PARTSTAT").map(|s| s.to_ascii_lowercase().replace("needs-action", "no reply")).unwrap_or_default();
    let who = match (name.is_empty(), email.is_empty()) {
        (false, false) => format!("{name} <{email}>"),
        (false, true) => name.to_string(),
        _ => email.to_string(),
    };
    if status.is_empty() {
        who
    } else {
        format!("{who} ({status})")
    }
}

fn fmt(t: NaiveDateTime) -> String {
    t.format("%Y-%m-%dT%H:%M").to_string()
}

pub fn plan(source: &Path, dest: &str, opts: &ImportOptions) -> CoreResult<ImportPlan> {
    let text = std::fs::read_to_string(source)?;
    if !text.contains("BEGIN:VCALENDAR") {
        return Err(CoreError::Invalid("not an iCalendar file: BEGIN:VCALENDAR is missing".into()));
    }
    let (components, cal) = parse(&text);
    let today = Local::now().date_naive();
    let window_start = opts.window_start.unwrap_or(today - Duration::days(30));
    let window_end = opts.window_end.unwrap_or(today + Duration::days(180)).max(window_start);
    let calendar = cal
        .iter()
        .find(|p| p.name == "X-WR-CALNAME")
        .map(|p| unescape(&p.value))
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| source.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Calendar".into()));
    let folder = format!("{dest}/{}", slugify(&calendar));
    let mut plan = ImportPlan::default();

    let events: Vec<&Component> = components.iter().filter(|c| c.name == "VEVENT").collect();
    let others = components.iter().filter(|c| !matches!(c.name.as_str(), "VEVENT" | "VTIMEZONE" | "STANDARD" | "DAYLIGHT" | "VALARM")).count();
    if others > 0 {
        plan.warn(format!("{others} to-dos, journal entries or other items are not events and were skipped"));
    }
    // Instances moved with RECURRENCE-ID, by UID.
    let mut moved: HashMap<String, HashSet<NaiveDateTime>> = HashMap::new();
    for e in &events {
        if let Some(r) = e.get("RECURRENCE-ID").and_then(prop_when) {
            moved.entry(e.text("UID")).or_default().insert(r.naive());
        }
    }
    let mut tz_seen = HashSet::new();

    for e in events {
        let Some(start) = e.get("DTSTART").and_then(prop_when) else {
            plan.warn("Events without a start (DTSTART) were skipped");
            continue;
        };
        if let Some(tz) = e.get("DTSTART").and_then(|p| p.param("TZID")) {
            tz_seen.insert(tz.to_string());
        }
        let uid = e.text("UID");
        let summary = util::clean_title(&e.text("SUMMARY"));
        let end = e.get("DTEND").and_then(prop_when).or_else(|| {
            let d = e.get("DURATION").and_then(|p| parse_duration(&p.value))?;
            Some(match start {
                When::Day(day) => When::Day((day.and_time(NaiveTime::MIN) + d).date()),
                When::At(t) => When::At(t + d),
            })
        });
        let all_day = matches!(start, When::Day(_));
        let length = end.map(|en| en.naive() - start.naive()).filter(|d| *d > Duration::zero()).unwrap_or(if all_day { Duration::days(1) } else { Duration::zero() });
        let recurrence_id = e.get("RECURRENCE-ID").and_then(prop_when);
        let seed = match recurrence_id {
            Some(r) => format!("ics:{uid}:{}", fmt(r.naive())),
            None if uid.is_empty() => format!("ics:{}:{summary}:{}", source.display(), fmt(start.naive())),
            None => format!("ics:{uid}"),
        };
        let mut fm = frontmatter(&summary, NodeType::Event, &seed, "ics");
        fm.start_date = Some(match start {
            When::Day(d) => DueDate::Date(d),
            When::At(t) => DueDate::DateTime(t),
        });
        if !all_day && length > Duration::zero() {
            fm.duration_minutes = u32::try_from(length.num_minutes()).ok();
        }
        if let Some(en) = end {
            set(&mut fm, "end", match en {
                When::Day(d) => d.format("%Y-%m-%d").to_string(),
                When::At(t) => fmt(t),
            });
        }
        if all_day {
            set(&mut fm, "all_day", true);
        }
        set(&mut fm, "calendar", calendar.clone());
        set(&mut fm, "location", e.text("LOCATION"));
        let attendees: Vec<String> = e.all("ATTENDEE").map(attendee).collect();
        set(&mut fm, "attendees", json!(attendees));
        if let Some(o) = e.get("ORGANIZER") {
            set(&mut fm, "organizer", attendee(o));
        }
        set(&mut fm, "url", e.text("URL"));
        set(&mut fm, "ics_status", e.text("STATUS").to_ascii_lowercase());
        set(&mut fm, "uid", uid.clone());
        let mut tags: Vec<String> = e.all("CATEGORIES").flat_map(|p| unescape(&p.value).split(',').map(|c| c.trim().to_lowercase()).collect::<Vec<_>>()).filter(|c| !c.is_empty()).collect();
        if !attendees.is_empty() {
            tags.push("meeting".into());
        }
        tags.dedup();
        fm.tags = tags;
        if let Some(r) = recurrence_id {
            set(&mut fm, "recurrence_of", markdown::derive_id(&format!("ics:{uid}")));
            set(&mut fm, "recurrence_id", fmt(r.naive()));
        }

        // Occurrences (for time blocks).
        let mut exdates: HashSet<NaiveDateTime> = e
            .all("EXDATE")
            .flat_map(|p| {
                let date_only = p.param("VALUE").is_some_and(|v| v.eq_ignore_ascii_case("DATE"));
                p.value.split(',').filter_map(move |v| parse_when(v, date_only)).map(|w| w.naive()).collect::<Vec<_>>()
            })
            .collect();
        if let Some(m) = moved.get(&uid).filter(|_| recurrence_id.is_none()) {
            exdates.extend(m.iter().copied());
        }
        let occurrences = match e.get("RRULE").filter(|_| recurrence_id.is_none()) {
            Some(rule) => {
                set(&mut fm, "rrule", rule.value.clone());
                let ex: Vec<String> = exdates.iter().map(|d| fmt(*d)).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
                set(&mut fm, "exdates", json!(ex));
                match expand(&rule.value, start, &exdates, window_end) {
                    Some(o) => o,
                    None => {
                        plan.warn(format!("“{summary}”: the rule `{}` uses parts that are not expanded; only the first date is a time block", rule.value));
                        vec![start]
                    }
                }
            }
            None => vec![start],
        };
        if !all_day {
            let blocks: Vec<Value> = occurrences
                .iter()
                .filter(|o| o.date() >= window_start && o.date() <= window_end)
                .filter(|_| length > Duration::zero())
                .map(|o| json!({ "start": fmt(o.naive()), "end": fmt(o.naive() + length), "title": summary }))
                .collect();
            set(&mut fm, "blocks", Value::Array(blocks));
        } else if e.get("RRULE").is_some() {
            let dates: Vec<String> = occurrences.iter().filter(|o| o.date() >= window_start && o.date() <= window_end).map(|o| o.date().to_string()).collect();
            set(&mut fm, "occurrences", json!(dates));
        }

        let mut body = format!("# {summary}\n\n");
        let desc = e.text("DESCRIPTION");
        if !desc.trim().is_empty() {
            body.push_str(desc.trim());
            body.push_str("\n\n");
        }
        if !attendees.is_empty() {
            body.push_str("## Attendees\n\n");
            for a in &attendees {
                body.push_str(&format!("- {a}\n"));
            }
            body.push('\n');
        }
        let path = plan.unique_path(&folder, &format!("{} {summary}", start.date()), ".md");
        plan.add_node(path, "event", &Node::new(fm, body.trim_end().to_string() + "\n"))?;
    }
    if !tz_seen.is_empty() {
        let mut tz: Vec<_> = tz_seen.into_iter().collect();
        tz.sort();
        plan.warn(format!("Times in {} are kept as wall-clock time; UTC times are converted to this Mac's time zone", tz.join(", ")));
    }
    if plan.files.is_empty() {
        plan.warn("The calendar has no events");
    }
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::import::{apply, fixtures, Content};
    use crate::core::vault::Vault;

    fn opts() -> ImportOptions {
        ImportOptions { window_start: NaiveDate::from_ymd_opt(2026, 1, 1), window_end: NaiveDate::from_ymd_opt(2026, 12, 31), ..Default::default() }
    }

    fn text_of<'a>(plan: &'a ImportPlan, title: &str) -> &'a str {
        let f = plan.files.iter().find(|f| f.title == title).unwrap_or_else(|| panic!("{title}"));
        let Content::Text(t) = &f.content else { panic!() };
        t
    }

    #[test]
    fn rrule_expansion() {
        let ex = HashSet::new();
        let end = NaiveDate::from_ymd_opt(2027, 12, 31).unwrap();
        let start = When::At(NaiveDate::from_ymd_opt(2026, 11, 16).unwrap().and_hms_opt(9, 15, 0).unwrap());
        let weekly = expand("FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=5", start, &ex, end).unwrap();
        let days: Vec<String> = weekly.iter().map(|w| w.date().format("%a %d").to_string()).collect();
        assert_eq!(days, ["Mon 16", "Wed 18", "Fri 20", "Mon 23", "Wed 25"]);
        let monthly = expand("FREQ=MONTHLY;BYDAY=-1FR;COUNT=2", start, &ex, end).unwrap();
        assert_eq!(monthly.iter().map(|w| w.date().to_string()).collect::<Vec<_>>(), ["2026-11-27", "2026-12-25"]);
        let jan31 = When::Day(NaiveDate::from_ymd_opt(2026, 1, 31).unwrap());
        let m = expand("FREQ=MONTHLY;UNTIL=20260601", jan31, &ex, end).unwrap();
        assert_eq!(m.iter().map(|w| w.date().to_string()).collect::<Vec<_>>(), ["2026-01-31", "2026-03-31", "2026-05-31"], "invalid dates are skipped");
        let daily = expand("FREQ=DAILY;INTERVAL=2", start, &ex, NaiveDate::from_ymd_opt(2026, 11, 22).unwrap()).unwrap();
        assert_eq!(daily.len(), 4, "stops at the window");
        assert!(expand("FREQ=WEEKLY;BYSETPOS=1", start, &ex, end).is_none());
        assert_eq!(parse_duration("P1DT2H30M"), Some(Duration::minutes(1590)));
    }

    #[test]
    fn calendar_becomes_event_notes_with_time_blocks() {
        let plan = plan(&fixtures::path("calendar.ics"), "imported/ics", &opts()).unwrap();
        assert_eq!(plan.files.len(), 6, "{:?}", plan.files.iter().map(|f| &f.path).collect::<Vec<_>>());
        assert!(plan.files.iter().all(|f| f.path.starts_with("imported/ics/team-calendar/")));
        assert!(plan.warnings.iter().any(|w| w.contains("to-dos")));

        let kickoff = text_of(&plan, "Project kickoff, Northwind");
        for needle in [
            "type: event",
            "start_date: 2026-11-25T10:00",
            "duration_minutes: 90",
            "end: 2026-11-25T11:30",
            "location: Room 2, Main office",
            "- Ben Sample <ben@example.com> (accepted)",
            "- Cleo Test <cleo@example.com> (tentative)",
            "organizer: Ana Example <ana@example.com>",
            "- client",
            "- meeting",
            "url: https://meet.example.com/kickoff",
            "uid: kickoff-0001@example.com",
            "Agenda:\n1. Scope\n2. Timeline\nBring the draft contract.",
            "## Attendees",
        ] {
            assert!(kickoff.contains(needle), "missing `{needle}` in\n{kickoff}");
        }

        let standup = text_of(&plan, "Standup");
        assert!(standup.contains("rrule: FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=9"));
        // 9 occurrences, minus the EXDATE (Fri 20) and the moved Wed 25.
        assert_eq!(standup.matches("- end: ").count(), 7, "{standup}");
        assert!(!standup.contains("start: 2026-11-20T09:15") && !standup.contains("start: 2026-11-25T09:15"));
        assert!(standup.contains("end: 2026-11-16T09:30"));
        let moved = text_of(&plan, "Standup (moved)");
        assert!(moved.contains("recurrence_id: 2026-11-25T09:15") && moved.contains("start: 2026-11-25T09:30"));

        let holiday = text_of(&plan, "Christmas break");
        assert!(holiday.contains("all_day: true") && holiday.contains("start_date: 2026-12-24") && !holiday.contains("blocks"));
        let close = text_of(&plan, "Month-end close");
        assert!(close.contains("- 2026-03-31") && close.contains("- 2026-05-31"), "{close}");

        // schedule.rs reads the blocks: Today shows the kickoff and the moved standup.
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let r = apply(&vault, &plan).unwrap();
        assert!(r.errors.is_empty(), "{r:?}");
        let day = crate::core::schedule::blocks_for(&vault, NaiveDate::from_ymd_opt(2026, 11, 25).unwrap()).unwrap();
        let titles: Vec<_> = day.iter().map(|b| (b.start.as_str(), b.title.as_str())).collect();
        assert_eq!(titles, [("2026-11-25T09:30", "Standup (moved)"), ("2026-11-25T10:00", "Project kickoff, Northwind")]);
        let monday = crate::core::schedule::blocks_for(&vault, NaiveDate::from_ymd_opt(2026, 11, 30).unwrap()).unwrap();
        assert_eq!(monday.len(), 1);
        assert_eq!(monday[0].minutes, 15);
    }

    #[test]
    fn utc_times_are_converted_to_local() {
        let plan = plan(&fixtures::path("calendar.ics"), "c", &opts()).unwrap();
        let review = text_of(&plan, "Design review");
        let local = Utc.with_ymd_and_hms(2026, 11, 26, 13, 0, 0).unwrap().with_timezone(&Local).naive_local();
        assert!(review.contains(&format!("start_date: {}", fmt(local))), "{review}");
        assert!(review.contains("duration_minutes: 60"));
    }

    #[test]
    fn rejects_non_calendars() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("x.ics");
        std::fs::write(&f, "hello").unwrap();
        assert!(plan(&f, "c", &opts()).is_err());
    }
}
