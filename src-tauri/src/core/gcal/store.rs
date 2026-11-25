//! Events as notes. One Markdown file per event, readable by people and
//! agents without knowing anything about Google:
//!
//! ```yaml
//! ---
//! id: n-4f1c2a9e0b7d
//! title: Acme weekly sync
//! type: event
//! start: 2026-11-25T10:00          # local time; all-day: 2026-11-25
//! end: 2026-11-25T10:45            # all-day: the last day (inclusive)
//! time_zone: Europe/Berlin
//! client: Acme Corp                # from the attendee domains
//! location: Room 4.12
//! meet_url: https://meet.google.com/abc-defg-hij
//! attendees:
//! - email: dana.reyes@acme.example
//!   name: Dana Reyes
//!   response: accepted
//! reminders: [popup 10]            # or `default`
//! recurrence: [RRULE:FREQ=WEEKLY;BYDAY=WE]
//! color: '5'
//! task: task-gh-142                # time blocks: the task they are for
//! gcal_event_id: us3f…             # id on Google (chosen locally for new events)
//! gcal_account: me@example.com
//! gcal_calendar: primary
//! ---
//! # Acme weekly sync
//!
//! The description (everything below the title heading).
//! ```
//!
//! Notes without `gcal_account` are local time blocks. The older per-day
//! `blocks:` lists (see `schedule.rs`) are still read.

use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use serde_yaml::Value as Yaml;

use super::{new_event_id, CalendarConfig, Event, EventTime, Reminder, Reminders};
use crate::core::error::{CoreError, CoreResult};
use crate::core::index::NodeSummary;
use crate::core::node::{Frontmatter, Node, NodeType};
use crate::core::vault::Vault;

pub const FOLDER: &str = "calendar";
pub const LOCAL_FMT: &str = "%Y-%m-%dT%H:%M";

/// The fields that sync in both directions, in the vault's representation.
/// Comparing these (old / local / remote) drives the three-way merge.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct EventFields {
    pub title: String,
    pub start: String,
    pub end: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub time_zone: Option<String>,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub attendees: Vec<NoteAttendee>,
    /// `None` = the calendar's default reminders; else `popup 10`, `email 60`, …
    #[serde(default)]
    pub reminders: Option<Vec<String>>,
    #[serde(default)]
    pub recurrence: Vec<String>,
    #[serde(default)]
    pub color: Option<String>,
    /// Shown as free (does not block time).
    #[serde(default)]
    pub free: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct NoteAttendee {
    pub email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub response: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub organizer: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub optional: bool,
}

/// Fields shown in the note that only Google sets.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RemoteExtras {
    pub meet_url: Option<String>,
    pub recurring_event_id: Option<String>,
    pub link: Option<String>,
    pub organizer: Option<String>,
}

// ---------------------------------------------------------------------------
// Time

pub fn parse_local(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim();
    ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"]
        .iter()
        .find_map(|f| NaiveDateTime::parse_from_str(s, f).ok())
        .or_else(|| DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Local).naive_local()))
}

pub fn parse_day(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s.trim().get(..10)?, "%Y-%m-%d").ok()
}

pub fn fmt_local(t: NaiveDateTime) -> String {
    t.format(LOCAL_FMT).to_string()
}

/// RFC 3339 with the Mac's current offset for a local wall-clock time.
pub fn to_rfc3339(t: NaiveDateTime) -> String {
    let dt = Local.from_local_datetime(&t).earliest().unwrap_or_else(|| Local.from_utc_datetime(&t));
    dt.to_rfc3339_opts(SecondsFormat::Secs, false)
}

/// The IANA name of the Mac's time zone (from `/etc/localtime`), if it can be read.
pub fn system_time_zone() -> Option<String> {
    if let Ok(tz) = std::env::var("TZ") {
        if tz.contains('/') {
            return Some(tz.trim_start_matches(':').to_string());
        }
    }
    let link = std::fs::read_link("/etc/localtime").ok()?;
    let s = link.to_string_lossy();
    s.split_once("zoneinfo/").map(|(_, z)| z.to_string())
}

/// Start and end as local date-times; all-day events span whole days.
pub fn span(f: &EventFields) -> Option<(NaiveDateTime, NaiveDateTime)> {
    if f.all_day {
        let s = parse_day(&f.start)?;
        let e = parse_day(&f.end).unwrap_or(s);
        Some((s.and_hms_opt(0, 0, 0)?, (e + Duration::days(1)).and_hms_opt(0, 0, 0)?))
    } else {
        let s = parse_local(&f.start)?;
        let e = parse_local(&f.end)?;
        (e > s).then_some((s, e))
    }
}

// ---------------------------------------------------------------------------
// Google event ↔ fields

fn time_from_google(t: Option<&EventTime>) -> Option<(String, bool)> {
    let t = t?;
    if let Some(d) = &t.date {
        return Some((d.clone(), true));
    }
    let dt = DateTime::parse_from_rfc3339(t.date_time.as_deref()?).ok()?;
    Some((fmt_local(dt.with_timezone(&Local).naive_local()), false))
}

fn looks_like_html(s: &str) -> bool {
    let l = s.to_ascii_lowercase();
    ["<br", "<p>", "<p ", "<b>", "<a ", "<ul", "<li", "<div", "<span", "<i>"].iter().any(|t| l.contains(t))
}

/// Plain text / Markdown of a Google description (Google's editor writes HTML).
pub fn description_text(raw: &str) -> String {
    let text = if looks_like_html(raw) { htmd::convert(raw).unwrap_or_else(|_| raw.to_string()) } else { raw.to_string() };
    text.replace("\r\n", "\n").trim().to_string()
}

pub fn fields_from_google(ev: &Event, series_recurrence: Option<&[String]>) -> Option<EventFields> {
    let (start, all_day) = time_from_google(ev.start.as_ref())?;
    let (mut end, _) = time_from_google(ev.end.as_ref()).unwrap_or((start.clone(), all_day));
    if all_day {
        // Google's end date is exclusive; the note shows the last day.
        if let (Some(s), Some(e)) = (parse_day(&start), parse_day(&end)) {
            end = (e - Duration::days(1)).max(s).format("%Y-%m-%d").to_string();
        }
    }
    let mut attendees: Vec<NoteAttendee> = ev
        .attendees
        .iter()
        .flatten()
        .map(|a| NoteAttendee {
            email: a.email.to_lowercase(),
            name: a.display_name.clone().filter(|n| !n.trim().is_empty()),
            response: a.response_status.clone(),
            organizer: a.organizer.unwrap_or(false),
            optional: a.optional.unwrap_or(false),
        })
        .collect();
    attendees.sort();
    let reminders = match &ev.reminders {
        None => None,
        Some(r) if r.use_default => None,
        Some(r) => Some(r.overrides.iter().map(|o| format!("{} {}", o.method, o.minutes)).collect()),
    };
    let recurrence = ev.recurrence.clone().or_else(|| series_recurrence.map(<[String]>::to_vec)).unwrap_or_default();
    Some(EventFields {
        title: ev.summary.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "(No title)".into()),
        start,
        end,
        all_day,
        time_zone: ev.start.as_ref().and_then(|t| t.time_zone.clone()),
        location: ev.location.clone().filter(|l| !l.trim().is_empty()),
        description: ev.description.as_deref().map(description_text).unwrap_or_default(),
        attendees,
        reminders,
        recurrence,
        color: ev.color_id.clone(),
        free: ev.transparency.as_deref() == Some("transparent"),
    })
}

pub fn extras_from_google(ev: &Event) -> RemoteExtras {
    let meet = ev.hangout_link.clone().or_else(|| {
        ev.conference_data.as_ref()?.get("entryPoints")?.as_array()?.iter().find_map(|p| {
            (p.get("entryPointType")?.as_str()? == "video").then(|| p.get("uri")?.as_str().map(str::to_string))?
        })
    });
    RemoteExtras {
        meet_url: meet,
        recurring_event_id: ev.recurring_event_id.clone(),
        link: ev.html_link.clone(),
        organizer: ev.organizer.as_ref().and_then(|o| o.get("email")?.as_str().map(str::to_lowercase)),
    }
}

fn google_time(day_or_time: &str, all_day: bool, tz: Option<&str>, end: bool) -> Option<EventTime> {
    if all_day {
        let d = parse_day(day_or_time)?;
        let d = if end { d + Duration::days(1) } else { d };
        return Some(EventTime { date: Some(d.format("%Y-%m-%d").to_string()), ..Default::default() });
    }
    Some(EventTime { date_time: Some(to_rfc3339(parse_local(day_or_time)?)), time_zone: tz.map(str::to_string), ..Default::default() })
}

fn reminders_to_google(r: &Option<Vec<String>>) -> Reminders {
    match r {
        None => Reminders { use_default: true, overrides: vec![] },
        Some(list) => Reminders {
            use_default: false,
            overrides: list
                .iter()
                .filter_map(|s| {
                    let (m, n) = s.trim().split_once(' ')?;
                    Some(Reminder { method: m.to_string(), minutes: n.trim().trim_end_matches("min").trim().parse().ok()? })
                })
                .collect(),
        },
    }
}

fn attendees_to_google(list: &[NoteAttendee]) -> Vec<super::Attendee> {
    list.iter()
        .map(|a| super::Attendee {
            email: a.email.clone(),
            display_name: a.name.clone(),
            response_status: a.response.clone(),
            optional: a.optional.then_some(true),
            ..Default::default()
        })
        .collect()
}

/// The `events.patch` body for the fields that differ between `base` and `local`.
/// Instances of a series never send `recurrence`.
pub fn patch_for(base: &EventFields, local: &EventFields, instance: bool) -> Event {
    let mut ev = Event::default();
    if base.title != local.title {
        ev.summary = Some(local.title.clone());
    }
    if base.start != local.start || base.end != local.end || base.all_day != local.all_day || base.time_zone != local.time_zone {
        let tz = local.time_zone.clone().or_else(system_time_zone);
        ev.start = google_time(&local.start, local.all_day, tz.as_deref(), false);
        ev.end = google_time(&local.end, local.all_day, tz.as_deref(), true);
    }
    if base.location != local.location {
        ev.location = Some(local.location.clone().unwrap_or_default());
    }
    if base.description != local.description {
        ev.description = Some(local.description.clone());
    }
    if base.attendees != local.attendees {
        ev.attendees = Some(attendees_to_google(&local.attendees));
    }
    if base.reminders != local.reminders {
        ev.reminders = Some(reminders_to_google(&local.reminders));
    }
    if base.recurrence != local.recurrence && !instance {
        ev.recurrence = Some(local.recurrence.clone());
    }
    if base.color != local.color {
        // An empty colorId resets to the calendar colour.
        ev.color_id = Some(local.color.clone().unwrap_or_default());
    }
    if base.free != local.free {
        ev.transparency = Some(if local.free { "transparent" } else { "opaque" }.into());
    }
    ev
}

pub fn is_empty_patch(ev: &Event) -> bool {
    *ev == Event::default()
}

/// A complete event for `events.insert`.
pub fn event_for_insert(id: &str, f: &EventFields, task: Option<&str>) -> Event {
    let tz = f.time_zone.clone().or_else(system_time_zone);
    Event {
        id: id.to_string(),
        summary: Some(f.title.clone()),
        description: (!f.description.is_empty()).then(|| f.description.clone()),
        location: f.location.clone(),
        start: google_time(&f.start, f.all_day, tz.as_deref(), false),
        end: google_time(&f.end, f.all_day, tz.as_deref(), true),
        attendees: (!f.attendees.is_empty()).then(|| attendees_to_google(&f.attendees)),
        reminders: Some(reminders_to_google(&f.reminders)),
        recurrence: (!f.recurrence.is_empty()).then(|| f.recurrence.clone()),
        color_id: f.color.clone(),
        transparency: f.free.then(|| "transparent".into()),
        extended_properties: task.map(|t| json!({ "private": { "unboundslate_task": t } })),
        ..Default::default()
    }
}

// ---------------------------------------------------------------------------
// Note ↔ fields

fn jstr(v: &Value, k: &str) -> Option<String> {
    match v.get(k)? {
        Value::String(s) => Some(s.clone()).filter(|s| !s.trim().is_empty()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// The description: the body without its leading `# Title` heading.
pub fn description_of(body: &str) -> String {
    let t = body.trim_start();
    let rest = match t.strip_prefix("# ") {
        Some(r) => r.split_once('\n').map_or("", |(_, b)| b),
        None => t,
    };
    rest.trim().to_string()
}

pub fn body_for(title: &str, description: &str) -> String {
    if description.trim().is_empty() {
        format!("# {title}\n")
    } else {
        format!("# {title}\n\n{}\n", description.trim())
    }
}

/// Read the synced fields from a note's frontmatter (as JSON) and body.
pub fn fields_from_note(fm: &Value, body: &str) -> Option<EventFields> {
    let start = jstr(fm, "start")?;
    let all_day = fm.get("all_day").and_then(Value::as_bool).unwrap_or(false) || (start.len() == 10 && parse_day(&start).is_some());
    let end = jstr(fm, "end").unwrap_or_else(|| start.clone());
    let mut attendees: Vec<NoteAttendee> = match fm.get("attendees") {
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| match x {
                Value::String(s) => Some(NoteAttendee { email: s.trim().to_lowercase(), ..Default::default() }),
                Value::Object(_) => {
                    let mut at: NoteAttendee = serde_json::from_value(x.clone()).ok()?;
                    at.email = at.email.trim().to_lowercase();
                    Some(at)
                }
                _ => None,
            })
            .filter(|a| a.email.contains('@'))
            .collect(),
        _ => vec![],
    };
    attendees.sort();
    let reminders = match fm.get("reminders") {
        Some(Value::Array(a)) => Some(a.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).collect()),
        _ => None,
    };
    let recurrence = match fm.get("recurrence") {
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
        Some(Value::String(s)) => vec![s.clone()],
        _ => vec![],
    };
    Some(EventFields {
        title: jstr(fm, "title").unwrap_or_else(|| "(No title)".into()),
        start,
        end,
        all_day,
        time_zone: jstr(fm, "time_zone"),
        location: jstr(fm, "location"),
        description: description_of(body),
        attendees,
        reminders,
        recurrence,
        color: jstr(fm, "color"),
        free: fm.get("free").and_then(Value::as_bool).unwrap_or(false),
    })
}

pub fn node_fields(node: &Node) -> Option<EventFields> {
    let fm = serde_json::to_value(&node.frontmatter).ok()?;
    fields_from_note(&fm, &node.body)
}

fn ys(s: &str) -> Yaml {
    Yaml::String(s.to_string())
}

fn set(fm: &mut Frontmatter, key: &str, v: Option<Yaml>) {
    match v {
        Some(v) => {
            fm.extra.insert(key.into(), v);
        }
        None => {
            fm.extra.remove(key);
        }
    }
}

/// Write the synced fields into a note (frontmatter + body).
pub fn apply_fields(node: &mut Node, f: &EventFields) {
    let fm = &mut node.frontmatter;
    fm.title = f.title.clone();
    fm.node_type = NodeType::Event;
    set(fm, "start", Some(ys(&f.start)));
    set(fm, "end", Some(ys(&f.end)));
    set(fm, "all_day", f.all_day.then_some(Yaml::Bool(true)));
    set(fm, "time_zone", f.time_zone.as_deref().map(ys));
    set(fm, "location", f.location.as_deref().map(ys));
    set(
        fm,
        "attendees",
        (!f.attendees.is_empty()).then(|| serde_yaml::to_value(&f.attendees).unwrap_or(Yaml::Null)),
    );
    set(fm, "reminders", f.reminders.as_ref().map(|r| Yaml::Sequence(r.iter().map(|s| ys(s)).collect())));
    set(fm, "recurrence", (!f.recurrence.is_empty()).then(|| Yaml::Sequence(f.recurrence.iter().map(|s| ys(s)).collect())));
    set(fm, "color", f.color.as_deref().map(ys));
    set(fm, "free", f.free.then_some(Yaml::Bool(true)));
    node.body = body_for(&f.title, &f.description);
}

pub fn apply_extras(node: &mut Node, x: &RemoteExtras) {
    let fm = &mut node.frontmatter;
    set(fm, "meet_url", x.meet_url.as_deref().map(ys));
    set(fm, "recurring_event_id", x.recurring_event_id.as_deref().map(ys));
    set(fm, "gcal_link", x.link.as_deref().map(ys));
    set(fm, "organizer", x.organizer.as_deref().map(ys));
}

pub fn extra_str(fm: &Frontmatter, key: &str) -> Option<String> {
    fm.extra.get(key).and_then(|v| v.as_str()).map(str::to_string).filter(|s| !s.is_empty())
}

/// Folder for an event note: `calendar/<yyyy>/<mm>`.
pub fn folder_for(start: &str) -> String {
    match parse_day(start) {
        Some(d) => format!("{FOLDER}/{}", d.format("%Y/%m")),
        None => FOLDER.into(),
    }
}

// ---------------------------------------------------------------------------
// Reading events for the UI, Today and agents

/// One entry on the calendar grid.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CalEvent {
    /// Node id of the event note (legacy blocks: the day note).
    pub id: String,
    pub path: String,
    pub title: String,
    pub start: String,
    pub end: String,
    pub all_day: bool,
    pub minutes: i64,
    /// `event` (from or for Google), `block` (time block for a task) or
    /// `legacy` (an entry of a `blocks:` list; read-only here).
    pub kind: String,
    pub task: Option<NodeSummary>,
    pub client: Option<String>,
    pub location: Option<String>,
    pub meet_url: Option<String>,
    pub attendees: Vec<String>,
    pub color: Option<String>,
    pub gcal_event_id: Option<String>,
    pub account: Option<String>,
    pub calendar: Option<String>,
    pub recurring: bool,
    pub free: bool,
    pub description: String,
    /// Title of the linked meeting note.
    pub meeting_note: Option<String>,
    /// Queued change not yet on Google (`insert`, `patch`, `delete`).
    pub pending: Option<String>,
}

impl Vault {
    /// Event notes (`type: event` with `start`), as (summary, frontmatter, fields).
    pub fn event_notes(&self) -> CoreResult<Vec<(NodeSummary, Value, EventFields)>> {
        let mut out = Vec::new();
        for (s, fm) in self.index.markdown_with_frontmatter()? {
            if s.node_type != "event" || fm.get("start").is_none() {
                continue;
            }
            let body = self.index.body(&s.id)?.unwrap_or_default();
            if let Some(f) = fields_from_note(&fm, &body) {
                out.push((s, fm, f));
            }
        }
        Ok(out)
    }

    /// Everything on the calendar between two days (inclusive), sorted.
    pub fn calendar_events(&self, from: NaiveDate, to: NaiveDate) -> CoreResult<Vec<CalEvent>> {
        let pending: std::collections::HashMap<String, String> =
            self.calendar_queue().unwrap_or_default().into_iter().map(|q| (q.event_id, q.op)).collect();
        let lo = from.and_hms_opt(0, 0, 0).expect("midnight");
        let hi = (to + Duration::days(1)).and_hms_opt(0, 0, 0).expect("midnight");
        let mut out = Vec::new();
        for (s, fm, f) in self.event_notes()? {
            let Some((a, b)) = span(&f) else { continue };
            if b <= lo || a >= hi {
                continue;
            }
            let task = match jstr(&fm, "task") {
                Some(r) => self.index.resolve(&r)?,
                None => None,
            };
            let gid = s.gcal_event_id.clone();
            out.push(CalEvent {
                id: s.id.clone(),
                path: s.path.clone(),
                title: f.title.clone(),
                start: if f.all_day { f.start.clone() } else { fmt_local(a) },
                end: if f.all_day { f.end.clone() } else { fmt_local(b) },
                all_day: f.all_day,
                minutes: (b - a).num_minutes(),
                kind: if task.is_some() { "block" } else { "event" }.into(),
                client: s.client.clone().or_else(|| task.as_ref().and_then(|t| t.client.clone())),
                task,
                location: f.location.clone(),
                meet_url: jstr(&fm, "meet_url"),
                attendees: f.attendees.iter().map(|a| a.email.clone()).collect(),
                color: f.color.clone(),
                pending: gid.as_ref().and_then(|g| pending.get(g).cloned()),
                gcal_event_id: gid,
                account: jstr(&fm, "gcal_account"),
                calendar: jstr(&fm, "gcal_calendar"),
                recurring: !f.recurrence.is_empty() || jstr(&fm, "recurring_event_id").is_some(),
                free: f.free,
                description: f.description.clone(),
                meeting_note: jstr(&fm, "meeting_note"),
            });
        }
        let mut day = from;
        while day <= to {
            for b in crate::core::schedule::legacy_blocks_for(self, day)? {
                let Some(path) = self.index.get_summary(&b.source_id)?.map(|s| s.path) else { continue };
                out.push(CalEvent {
                    id: b.source_id.clone(),
                    path,
                    title: b.title.clone(),
                    start: b.start.clone(),
                    end: b.end.clone(),
                    all_day: false,
                    minutes: b.minutes,
                    kind: "legacy".into(),
                    client: b.task.as_ref().and_then(|t| t.client.clone()),
                    task: b.task.clone(),
                    location: None,
                    meet_url: None,
                    attendees: vec![],
                    color: None,
                    gcal_event_id: b.gcal_event_id.clone(),
                    account: None,
                    calendar: None,
                    recurring: false,
                    free: false,
                    description: String::new(),
                    meeting_note: None,
                    pending: None,
                });
            }
            day += Duration::days(1);
        }
        out.sort_by(|a, b| (!a.all_day, &a.start, &a.title).cmp(&(!b.all_day, &b.start, &b.title)));
        Ok(out)
    }

    /// Find the note of a Google event id.
    pub fn event_note_by_gcal_id(&self, gcal_id: &str) -> CoreResult<Option<NodeSummary>> {
        Ok(self
            .index
            .list_all(&crate::core::index::NodeFilter { node_type: Some("event".into()), ..Default::default() })? // --- performance --- no row cap
            .into_iter()
            .find(|n| n.gcal_event_id.as_deref() == Some(gcal_id)))
    }

    /// Create a time block for a task: an event note linked to the task
    /// (and, when a block calendar is set, queued for Google). The task's
    /// `gcal_event_id` points at the new event. Returns the note path.
    pub fn create_time_block(&self, cfg: &CalendarConfig, task_ref: &str, start: NaiveDateTime, minutes: Option<u32>) -> CoreResult<(String, String)> {
        let (task, mut task_node) = self.read_node(task_ref)?;
        let minutes = minutes.or(task.duration_minutes).unwrap_or(60).clamp(5, 24 * 60);
        let end = start + Duration::minutes(minutes as i64);
        let id = new_event_id();
        let mut fm = Frontmatter::new(task.title.clone(), NodeType::Event);
        fm.client = task.client.clone();
        fm.project = task.project.clone();
        fm.gcal_event_id = Some(id.clone());
        fm.tags = vec!["time-block".into()];
        fm.extra.insert("task".into(), ys(&task.id));
        if let Some(t) = &cfg.block_target {
            fm.extra.insert("gcal_account".into(), ys(&t.account));
            fm.extra.insert("gcal_calendar".into(), ys(&t.calendar));
        }
        let fields = EventFields {
            title: task.title.clone(),
            start: fmt_local(start),
            end: fmt_local(end),
            time_zone: system_time_zone(),
            description: format!("Time block for [[{}]].", task.title),
            reminders: Some(vec![]),
            ..Default::default()
        };
        let mut node = Node::new(fm, "");
        apply_fields(&mut node, &fields);
        let rel = self.unique_path(&folder_for(&fields.start), &format!("{} {}", &fields.start[..10], task.title), ".md")?;
        self.write_node(&rel, &node)?;
        task_node.frontmatter.gcal_event_id = Some(id.clone());
        self.write_node(&task.path, &task_node)?;
        Ok((rel, format!("Time block {}–{} for “{}”", &fields.start[11..], &fields.end[11..], task.title)))
    }

    /// Move or resize an event note (pushed to Google on the next sync).
    pub fn move_event(&self, reference: &str, start: &str, end: &str) -> CoreResult<NodeSummary> {
        let (s, mut node) = self.read_node(reference)?;
        let mut f = node_fields(&node).ok_or_else(|| CoreError::Invalid(format!("“{}” has no start/end", s.title)))?;
        if f.all_day {
            let (a, b) = (parse_day(start), parse_day(end));
            let (Some(a), Some(b)) = (a, b) else { return Err(CoreError::Invalid(format!("`{start}`/`{end}` are not days"))) };
            if b < a {
                return Err(CoreError::Invalid("the end is before the start".into()));
            }
            f.start = a.format("%Y-%m-%d").to_string();
            f.end = b.format("%Y-%m-%d").to_string();
        } else {
            let (Some(a), Some(b)) = (parse_local(start), parse_local(end)) else {
                return Err(CoreError::Invalid(format!("`{start}`/`{end}` must be YYYY-MM-DDTHH:MM")));
            };
            if b <= a {
                return Err(CoreError::Invalid("the end must be after the start".into()));
            }
            f.start = fmt_local(a);
            f.end = fmt_local(b);
        }
        apply_fields(&mut node, &f);
        let id = self.write_node(&s.path, &node)?;
        self.index.get_summary(&id)?.ok_or(CoreError::NotFound(id))
    }

    /// Remove an event note (to the vault trash; deleted on Google on the next sync).
    pub fn delete_event(&self, reference: &str) -> CoreResult<String> {
        let (s, node) = self.read_node(reference)?;
        if node.frontmatter.node_type != NodeType::Event {
            return Err(CoreError::Invalid(format!("“{}” is not an event", s.title)));
        }
        if let (Some(task), Some(gid)) = (extra_str(&node.frontmatter, "task"), node.frontmatter.gcal_event_id.clone()) {
            if let Ok((ts, mut tn)) = self.read_node(&task) {
                if tn.frontmatter.gcal_event_id.as_deref() == Some(gid.as_str()) {
                    tn.frontmatter.gcal_event_id = None;
                    self.write_node(&ts.path, &tn)?;
                }
            }
        }
        self.trash_file(&s.path)
    }
}

/// Frontmatter JSON of a node (for [`fields_from_note`]).
pub fn fm_json(node: &Node) -> Value {
    serde_json::to_value(&node.frontmatter).unwrap_or(Value::Object(Map::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev_json(v: Value) -> Event {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn google_event_maps_to_fields_and_back() {
        let start = to_rfc3339(parse_local("2026-11-25T10:00").unwrap());
        let end = to_rfc3339(parse_local("2026-11-25T10:45").unwrap());
        let ev = ev_json(json!({
            "id": "abc12", "summary": "Acme weekly", "description": "<p>Agenda:</p><ul><li>Pilot</li></ul>",
            "start": {"dateTime": start, "timeZone": "Europe/Berlin"}, "end": {"dateTime": end},
            "attendees": [{"email": "Dana@Acme.example", "displayName": "Dana", "responseStatus": "accepted"}, {"email": "me@x.example", "self": true, "organizer": true}],
            "location": "Room 4", "colorId": "5", "reminders": {"useDefault": false, "overrides": [{"method": "popup", "minutes": 10}]},
            "conferenceData": {"entryPoints": [{"entryPointType": "video", "uri": "https://meet.google.com/aaa-bbbb-ccc"}]},
            "recurringEventId": "series"
        }));
        let f = fields_from_google(&ev, Some(&["RRULE:FREQ=WEEKLY".to_string()])).unwrap();
        assert_eq!(f.start, "2026-11-25T10:00");
        assert_eq!(f.end, "2026-11-25T10:45");
        assert_eq!(f.attendees[0].email, "dana@acme.example");
        assert!(f.attendees[1].organizer);
        assert_eq!(f.reminders.as_deref(), Some(&["popup 10".to_string()][..]));
        assert!(f.description.contains("Pilot") && !f.description.contains("<li>"), "{}", f.description);
        assert_eq!(f.recurrence, vec!["RRULE:FREQ=WEEKLY"]);
        assert_eq!(extras_from_google(&ev).meet_url.as_deref(), Some("https://meet.google.com/aaa-bbbb-ccc"));

        // Into a note and back: nothing is lost.
        let mut node = Node::new(Frontmatter::new("x", NodeType::Event), "");
        apply_fields(&mut node, &f);
        let text = crate::core::markdown::serialize_node(&node).unwrap();
        let parsed = crate::core::markdown::parse_node(&text, "x").unwrap();
        assert_eq!(node_fields(&parsed).unwrap(), f, "{text}");

        // A local move becomes a patch with only the times.
        let mut moved = f.clone();
        moved.start = "2026-11-25T11:00".into();
        moved.end = "2026-11-25T12:00".into();
        let p = patch_for(&f, &moved, true);
        assert!(p.summary.is_none() && p.attendees.is_none() && p.recurrence.is_none());
        assert_eq!(p.start.unwrap().time_zone.as_deref(), Some("Europe/Berlin"));
        assert!(is_empty_patch(&patch_for(&f, &f, false)));
    }

    #[test]
    fn all_day_end_is_inclusive_in_the_note() {
        let ev = ev_json(json!({"id": "d1234", "summary": "Offsite", "start": {"date": "2026-11-26"}, "end": {"date": "2026-11-28"}}));
        let f = fields_from_google(&ev, None).unwrap();
        assert!(f.all_day);
        assert_eq!((f.start.as_str(), f.end.as_str()), ("2026-11-26", "2026-11-27"));
        let back = event_for_insert("d1234", &f, None);
        assert_eq!(back.end.unwrap().date.as_deref(), Some("2026-11-28"));
        let (a, b) = span(&f).unwrap();
        assert_eq!((b - a).num_hours(), 48);
    }

    #[test]
    fn description_is_the_body_below_the_title() {
        assert_eq!(description_of("# Weekly\n\nLine one\nLine two\n"), "Line one\nLine two");
        assert_eq!(description_of("# Weekly\n"), "");
        assert_eq!(description_of("No heading here"), "No heading here");
        assert_eq!(body_for("T", ""), "# T\n");
    }

    #[test]
    fn time_blocks_link_tasks_and_are_listed() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("t.md"), "---\nid: t1\ntitle: Webhook pipeline\ntype: task\nclient: Acme\nduration_minutes: 90\n---\n").unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let cfg = CalendarConfig::default();
        let (path, summary) = v.create_time_block(&cfg, "t1", parse_local("2026-11-25T09:00").unwrap(), None).unwrap();
        assert!(path.starts_with("calendar/2026/11/2026-11-25-"), "{path}");
        assert!(summary.contains("09:00–10:30"), "{summary}");
        let task = v.index.get_summary("t1").unwrap().unwrap();
        let day = NaiveDate::from_ymd_opt(2026, 11, 25).unwrap();
        let evs = v.calendar_events(day, day).unwrap();
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "block");
        assert_eq!(evs[0].minutes, 90);
        assert_eq!(evs[0].gcal_event_id, task.gcal_event_id);
        assert!(evs[0].account.is_none(), "no block calendar: local only");
        // Move, then delete: the task loses its event id.
        v.move_event(&evs[0].id, "2026-11-25T13:00", "2026-11-25T14:00").unwrap();
        let evs = v.calendar_events(day, day).unwrap();
        assert_eq!((evs[0].start.as_str(), evs[0].minutes), ("2026-11-25T13:00", 60));
        assert!(v.move_event(&evs[0].id, "2026-11-25T13:00", "2026-11-25T12:00").is_err());
        v.delete_event(&evs[0].id).unwrap();
        assert!(v.calendar_events(day, day).unwrap().is_empty());
        assert!(v.index.get_summary("t1").unwrap().unwrap().gcal_event_id.is_none());
    }
}
