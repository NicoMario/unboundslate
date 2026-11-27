//! Two-way Google Calendar sync, time-blocking and meeting notes (Epic 4).
//!
//! * [`CalendarApi`] is the part of the Google Calendar API v3 the sync
//!   needs. [`google::GoogleApi`] talks to Google over HTTPS (ureq), and
//!   [`fake::FakeCalendar`] is an in-memory calendar for tests.
//! * Events live in the vault as plain notes (`type: event`, one file per
//!   event under `calendar/<yyyy>/<mm>/`), so agents read them like any
//!   other note. [`store`] maps between notes and Google events.
//! * [`sync`] pulls changes with `syncToken` (410 Gone → full resync) and
//!   pushes local edits with `If-Match` (412 → three-way merge). Pending
//!   pushes are kept in `.unboundslate/calendar-queue.json` and sent when
//!   the network is back.
//! * [`scheduler`] is the pure smart-schedule algorithm; [`meeting`] creates
//!   meeting notes from events and turns their checkboxes into tasks.
//!
//! The OAuth refresh tokens never touch the vault: the desktop app keeps
//! them in the macOS Keychain (see `app_calendar.rs`).

pub mod fake;
pub mod google;
pub mod meeting;
pub mod planning;
pub mod scheduler;
pub mod store;
pub mod sync;
pub mod tools;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::{CoreError, CoreResult};
use super::vault::{Vault, META_DIR};

pub const CONFIG_FILE: &str = "calendar.json";
pub const STATE_FILE: &str = "calendar-state.json";
pub const QUEUE_FILE: &str = "calendar-queue.json";

// ---------------------------------------------------------------------------
// Google Calendar resources (the subset we read and write, in Google's JSON shape)

/// `start` / `end` of an event: `date` for all-day events, `dateTime` (RFC 3339) otherwise.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventTime {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date_time: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attendee {
    pub email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    /// `needsAction`, `declined`, `tentative` or `accepted`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub response_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optional: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub organizer: Option<bool>,
    #[serde(default, rename = "self", skip_serializing_if = "Option::is_none")]
    pub is_self: Option<bool>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// `popup` or `email`.
    pub method: String,
    pub minutes: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminders {
    #[serde(default)]
    pub use_default: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overrides: Vec<Reminder>,
}

/// A Google Calendar event (`events` resource).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    #[serde(default)]
    pub id: String,
    /// `confirmed`, `tentative` or `cancelled` (deleted).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<EventTime>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<EventTime>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attendees: Option<Vec<Attendee>>,
    /// Google Meet link (read-only; created through `conferenceData`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hangout_link: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conference_data: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminders: Option<Reminders>,
    /// RRULE / EXRULE / RDATE / EXDATE lines of a recurring event.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence: Option<Vec<String>>,
    /// Set on instances of a recurring event.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurring_event_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_start_time: Option<EventTime>,
    /// Event colour `1`–`11` (see the `colors` resource).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_id: Option<String>,
    /// `transparent` = the event does not block time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transparency: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub html_link: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub organizer: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extended_properties: Option<Value>,
}

/// One entry of the user's calendar list.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CalendarInfo {
    pub id: String,
    pub summary: String,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub color: Option<String>,
    /// `owner`, `writer`, `reader` or `freeBusyReader`.
    #[serde(default)]
    pub access_role: Option<String>,
}

/// All pages of one `events.list` call.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct EventPage {
    pub events: Vec<Event>,
    pub next_sync_token: Option<String>,
}

/// Errors the sync must tell apart.
#[derive(Debug, Clone, PartialEq)]
pub enum CalError {
    /// 410: the sync token expired (full resync) or the event is gone.
    Gone,
    /// 412: the event changed since the etag we sent.
    PreconditionFailed,
    /// 404
    NotFound,
    /// 409: an event with this id exists already.
    Duplicate,
    /// 403: no permission (e.g. editing an event someone else organizes).
    Forbidden(String),
    /// 401 or a refused refresh token.
    Unauthorized(String),
    /// No connection, DNS failure, timeout: retry later.
    Offline(String),
    Other(String),
}

impl std::fmt::Display for CalError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CalError::Gone => f.write_str("gone (410)"),
            CalError::PreconditionFailed => f.write_str("changed on Google since the last sync (412)"),
            CalError::NotFound => f.write_str("not found on Google (404)"),
            CalError::Duplicate => f.write_str("already exists on Google (409)"),
            CalError::Forbidden(m) => write!(f, "not allowed (403): {m}"),
            CalError::Unauthorized(m) => write!(f, "Google refused the sign-in (401): {m}"),
            CalError::Offline(m) => write!(f, "offline: {m}"),
            CalError::Other(m) => f.write_str(m),
        }
    }
}

impl From<CalError> for CoreError {
    fn from(e: CalError) -> Self {
        CoreError::Invalid(format!("Google Calendar: {e}"))
    }
}

pub type CalResult<T> = Result<T, CalError>;

/// The Google Calendar API v3, as far as the sync needs it. One value per
/// signed-in account.
pub trait CalendarApi {
    fn list_calendars(&self) -> CalResult<Vec<CalendarInfo>>;
    /// Every page of `events.list` with `singleEvents=true`. With a
    /// `sync_token` only changes (including cancelled events) come back;
    /// without one, a full listing from `time_min` on.
    fn list_events(&self, calendar: &str, sync_token: Option<&str>, time_min: Option<&str>) -> CalResult<EventPage>;
    fn get_event(&self, calendar: &str, id: &str) -> CalResult<Event>;
    /// Insert with a client-chosen `id` (base32hex) so retries are idempotent.
    fn insert_event(&self, calendar: &str, event: &Event) -> CalResult<Event>;
    /// `events.patch` with `If-Match: etag` when given.
    fn patch_event(&self, calendar: &str, id: &str, patch: &Event, etag: Option<&str>) -> CalResult<Event>;
    fn delete_event(&self, calendar: &str, id: &str, etag: Option<&str>) -> CalResult<()>;
}

// ---------------------------------------------------------------------------
// Settings and sync state (`.unboundslate/`)

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CalendarRef {
    pub id: String,
    pub summary: String,
    #[serde(default)]
    pub primary: bool,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub access_role: Option<String>,
    /// Synced into the vault.
    #[serde(default)]
    pub selected: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AccountConfig {
    /// Google account e-mail (= id of its primary calendar); also the Keychain account name.
    pub email: String,
    #[serde(default)]
    pub calendars: Vec<CalendarRef>,
}

/// Where a new time block is written on Google (none = local only).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Target {
    pub account: String,
    pub calendar: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkingHours {
    /// `HH:MM`
    pub start: String,
    pub end: String,
    /// ISO weekdays, 1 = Monday.
    pub days: Vec<u32>,
}

impl Default for WorkingHours {
    fn default() -> Self {
        Self { start: "09:00".into(), end: "17:30".into(), days: vec![1, 2, 3, 4, 5] }
    }
}

fn d_buffer() -> u32 {
    10
}
fn d_min_block() -> u32 {
    30
}
fn d_max_block() -> u32 {
    120
}
fn d_task_day() -> u32 {
    240
}
fn d_interval() -> u64 {
    5
}
fn d_past() -> i64 {
    30
}
fn d_future() -> i64 {
    180
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CalendarConfig {
    /// OAuth client ID of the user's own Google Cloud project ("Desktop app").
    /// The client secret, if any, lives in the Keychain.
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub accounts: Vec<AccountConfig>,
    #[serde(default)]
    pub block_target: Option<Target>,
    #[serde(default)]
    pub working_hours: WorkingHours,
    /// Free minutes kept around meetings and blocks.
    #[serde(default = "d_buffer")]
    pub buffer_minutes: u32,
    #[serde(default = "d_min_block")]
    pub min_block_minutes: u32,
    #[serde(default = "d_max_block")]
    pub max_block_minutes: u32,
    /// At most this much of one task per day in a proposed plan.
    #[serde(default = "d_task_day")]
    pub max_task_minutes_per_day: u32,
    /// Attendee e-mail domain → client name (client notes may also list `domains`).
    #[serde(default)]
    pub domains: BTreeMap<String, String>,
    #[serde(default = "d_interval")]
    pub interval_minutes: u64,
    /// Events further in the past / future than this are not written to the vault.
    #[serde(default = "d_past")]
    pub past_days: i64,
    #[serde(default = "d_future")]
    pub future_days: i64,
}

impl Default for CalendarConfig {
    fn default() -> Self {
        serde_json::from_str("{}").expect("defaults")
    }
}

/// What the sync remembers about one event: where its note is and the
/// fields both sides agreed on last time (the base of the three-way merge).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Known {
    pub path: String,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub link: Option<String>,
    pub fields: store::EventFields,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CalendarState {
    #[serde(default)]
    pub sync_token: Option<String>,
    #[serde(default)]
    pub last_sync: Option<String>,
    #[serde(default)]
    pub known: BTreeMap<String, Known>,
    /// Recurrence rules of recurring series, by series id.
    #[serde(default)]
    pub series: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SyncState {
    /// Keyed by `account|calendar`.
    #[serde(default)]
    pub calendars: BTreeMap<String, CalendarState>,
}

pub fn state_key(account: &str, calendar: &str) -> String {
    format!("{account}|{calendar}")
}

/// One change waiting to be sent to Google (the offline queue).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QueuedOp {
    pub account: String,
    pub calendar: String,
    pub event_id: String,
    /// `insert`, `patch` or `delete`.
    pub op: String,
    pub title: String,
    pub queued_at: String,
    #[serde(default)]
    pub attempts: u32,
    #[serde(default)]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CalSyncReport {
    pub created: Vec<String>,
    pub updated: Vec<String>,
    pub removed: Vec<String>,
    pub pushed: Vec<String>,
    pub conflicts: Vec<String>,
    pub errors: Vec<String>,
    /// The network was down: changes stay queued.
    pub offline: bool,
    /// The sync token had expired and a full resync ran.
    pub full_resync: bool,
    pub queued: usize,
}

impl CalSyncReport {
    pub fn merge(&mut self, o: CalSyncReport) {
        self.created.extend(o.created);
        self.updated.extend(o.updated);
        self.removed.extend(o.removed);
        self.pushed.extend(o.pushed);
        self.conflicts.extend(o.conflicts);
        self.errors.extend(o.errors);
        self.offline |= o.offline;
        self.full_resync |= o.full_resync;
        self.queued = o.queued;
    }
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(vault: &Vault, file: &str) -> CoreResult<T> {
    let abs = vault.root().join(META_DIR).join(file);
    if !abs.exists() {
        return Ok(T::default());
    }
    let text = std::fs::read_to_string(&abs)?;
    if text.trim().is_empty() {
        return Ok(T::default());
    }
    Ok(serde_json::from_str(&text)?)
}

/// Written with plain file I/O (not through the journal): sync state is
/// not part of an undoable change.
fn write_json<T: Serialize>(vault: &Vault, file: &str, value: &T) -> CoreResult<()> {
    let dir = vault.root().join(META_DIR);
    std::fs::create_dir_all(&dir)?;
    let abs = dir.join(file);
    let tmp = super::writelock::temp_path(&dir.join(file)); // --- data safety ---
    std::fs::write(&tmp, serde_json::to_string_pretty(value)? + "\n")?;
    crate::core::platform::replace_file(tmp, abs)?; // --- windows ---
    Ok(())
}

fn valid_hhmm(s: &str) -> bool {
    chrono::NaiveTime::parse_from_str(s, "%H:%M").is_ok()
}

impl Vault {
    pub fn calendar_config(&self) -> CoreResult<CalendarConfig> {
        read_json(self, CONFIG_FILE)
    }

    pub fn save_calendar_config(&self, cfg: &CalendarConfig) -> CoreResult<()> {
        let wh = &cfg.working_hours;
        if !valid_hhmm(&wh.start) || !valid_hhmm(&wh.end) || wh.start >= wh.end {
            return Err(CoreError::Invalid(format!("working hours `{}`–`{}` must be HH:MM with start before end", wh.start, wh.end)));
        }
        if wh.days.iter().any(|d| !(1..=7).contains(d)) {
            return Err(CoreError::Invalid("working days are 1 (Monday) to 7 (Sunday)".into()));
        }
        if let Some(id) = &cfg.client_id {
            if !id.trim().is_empty() && !id.trim().ends_with(".apps.googleusercontent.com") {
                return Err(CoreError::Invalid("an OAuth client ID ends with .apps.googleusercontent.com".into()));
            }
        }
        if cfg.min_block_minutes == 0 || cfg.max_block_minutes < cfg.min_block_minutes {
            return Err(CoreError::Invalid("block lengths: 0 < minimum ≤ maximum".into()));
        }
        write_json(self, CONFIG_FILE, cfg)
    }

    pub fn calendar_state(&self) -> CoreResult<SyncState> {
        read_json(self, STATE_FILE)
    }

    pub fn save_calendar_state(&self, s: &SyncState) -> CoreResult<()> {
        write_json(self, STATE_FILE, s)
    }

    pub fn calendar_queue(&self) -> CoreResult<Vec<QueuedOp>> {
        read_json(self, QUEUE_FILE)
    }

    pub fn save_calendar_queue(&self, q: &[QueuedOp]) -> CoreResult<()> {
        write_json(self, QUEUE_FILE, &q)
    }
}

/// A new event id Google accepts (base32hex: `0-9a-v`, 5–1024 chars).
/// Ids are chosen locally so an event can be written to the vault (and its
/// id into a task) before Google has seen it, and an insert can be retried.
pub fn new_event_id() -> String {
    format!("us{}", uuid::Uuid::new_v4().simple())
}

pub fn valid_event_id(id: &str) -> bool {
    (5..=1024).contains(&id.len()) && id.chars().all(|c| c.is_ascii_digit() || ('a'..='v').contains(&c))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_ids_are_base32hex() {
        for _ in 0..50 {
            let id = new_event_id();
            assert!(valid_event_id(&id), "{id}");
        }
        assert!(!valid_event_id("abc"));
        assert!(!valid_event_id("hello_world"));
        assert!(!valid_event_id("xyz12"));
    }

    #[test]
    fn config_defaults_and_validation() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        let cfg = v.calendar_config().unwrap();
        assert_eq!(cfg.working_hours.start, "09:00");
        assert_eq!(cfg.buffer_minutes, 10);
        assert_eq!(cfg.interval_minutes, 5);
        let mut bad = cfg.clone();
        bad.working_hours.end = "08:00".into();
        assert!(v.save_calendar_config(&bad).is_err());
        let mut bad = cfg.clone();
        bad.client_id = Some("not-a-client".into());
        assert!(v.save_calendar_config(&bad).is_err());
        let mut ok = cfg.clone();
        ok.client_id = Some("123-abc.apps.googleusercontent.com".into());
        ok.domains.insert("acme.example".into(), "Acme Corp".into());
        v.save_calendar_config(&ok).unwrap();
        assert_eq!(v.calendar_config().unwrap(), ok);
    }

    #[test]
    fn google_json_round_trips() {
        let raw = r#"{"id":"abc123","status":"confirmed","summary":"Weekly","start":{"dateTime":"2026-11-25T10:00:00+01:00","timeZone":"Europe/Berlin"},
            "end":{"dateTime":"2026-11-25T11:00:00+01:00"},"attendees":[{"email":"dana@acme.example","responseStatus":"accepted","self":true}],
            "hangoutLink":"https://meet.google.com/abc-defg-hij","reminders":{"useDefault":false,"overrides":[{"method":"popup","minutes":10}]},
            "recurringEventId":"series1","colorId":"5","etag":"\"1\"","unknownField":1}"#;
        let ev: Event = serde_json::from_str(raw).unwrap();
        assert_eq!(ev.attendees.as_ref().unwrap()[0].is_self, Some(true));
        assert_eq!(ev.reminders.as_ref().unwrap().overrides[0].minutes, 10);
        let back = serde_json::to_value(&ev).unwrap();
        assert_eq!(back["start"]["timeZone"], "Europe/Berlin");
        assert_eq!(back["hangoutLink"], "https://meet.google.com/abc-defg-hij");
        assert!(back.get("description").is_none(), "unset fields are not sent");
    }
}
