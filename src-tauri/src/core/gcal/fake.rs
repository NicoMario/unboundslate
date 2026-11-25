//! An in-memory Google Calendar for tests: etags, `updated`, sync tokens
//! (with expiry → 410), `If-Match` (→ 412), duplicate ids (→ 409),
//! cancelled events in deltas, and an offline switch.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

use super::{CalError, CalResult, CalendarApi, CalendarInfo, Event, EventPage};

#[derive(Debug, Clone)]
struct Stored {
    event: Event,
    /// Change sequence number (drives sync tokens).
    seq: u64,
}

#[derive(Default)]
pub struct FakeCalendar {
    calendars: RefCell<BTreeMap<String, Vec<Stored>>>,
    infos: RefCell<Vec<CalendarInfo>>,
    seq: Cell<u64>,
    /// Tokens issued before this sequence number answer 410 Gone.
    min_valid_token: Cell<u64>,
    pub offline: Cell<bool>,
    /// Every call, e.g. `list primary token=tok-3`, `patch primary abc`.
    pub calls: RefCell<Vec<String>>,
}

impl FakeCalendar {
    pub fn new(calendars: &[&str]) -> Self {
        let f = Self::default();
        for (i, c) in calendars.iter().enumerate() {
            f.calendars.borrow_mut().insert(c.to_string(), vec![]);
            f.infos.borrow_mut().push(CalendarInfo {
                id: c.to_string(),
                summary: c.to_string(),
                primary: i == 0,
                color: Some("#38BDF8".into()),
                access_role: Some("owner".into()),
            });
        }
        f
    }

    fn tick(&self) -> u64 {
        self.seq.set(self.seq.get() + 1);
        self.seq.get()
    }

    fn stamp(ev: &mut Event, seq: u64) {
        ev.etag = Some(format!("\"etag-{seq}\""));
        ev.updated = Some(format!("2026-11-25T08:{:02}:{:02}.000Z", (seq / 60) % 60, seq % 60));
        if ev.status.is_none() {
            ev.status = Some("confirmed".into());
        }
        ev.html_link = Some(format!("https://www.google.com/calendar/event?eid={}", ev.id));
    }

    /// Someone adds an event on Google.
    pub fn remote_add(&self, calendar: &str, mut ev: Event) {
        let seq = self.tick();
        Self::stamp(&mut ev, seq);
        self.calendars.borrow_mut().entry(calendar.into()).or_default().push(Stored { event: ev, seq });
    }

    /// Someone edits an event on Google.
    pub fn remote_edit(&self, calendar: &str, id: &str, f: impl FnOnce(&mut Event)) {
        let seq = self.tick();
        let mut all = self.calendars.borrow_mut();
        let s = all.get_mut(calendar).and_then(|v| v.iter_mut().find(|s| s.event.id == id)).expect("event exists");
        f(&mut s.event);
        Self::stamp(&mut s.event, seq);
        s.seq = seq;
    }

    /// Someone deletes an event on Google (it stays as `cancelled` for deltas).
    pub fn remote_cancel(&self, calendar: &str, id: &str) {
        self.remote_edit(calendar, id, |e| e.status = Some("cancelled".into()));
    }

    /// Invalidate every sync token issued so far (next delta → 410).
    pub fn expire_tokens(&self) {
        self.min_valid_token.set(self.seq.get() + 1);
    }

    pub fn event(&self, calendar: &str, id: &str) -> Option<Event> {
        self.calendars.borrow().get(calendar)?.iter().find(|s| s.event.id == id).map(|s| s.event.clone())
    }

    pub fn live_events(&self, calendar: &str) -> Vec<Event> {
        self.calendars
            .borrow()
            .get(calendar)
            .map(|v| v.iter().filter(|s| s.event.status.as_deref() != Some("cancelled")).map(|s| s.event.clone()).collect())
            .unwrap_or_default()
    }

    pub fn calls_matching(&self, prefix: &str) -> usize {
        self.calls.borrow().iter().filter(|c| c.starts_with(prefix)).count()
    }

    fn check(&self, call: String) -> CalResult<()> {
        self.calls.borrow_mut().push(call);
        if self.offline.get() {
            return Err(CalError::Offline("no route to host".into()));
        }
        Ok(())
    }
}

/// Apply a patch body the way `events.patch` does: only the fields sent.
fn apply_patch(target: &mut Event, p: &Event) {
    macro_rules! take {
        ($($f:ident),*) => { $( if p.$f.is_some() { target.$f = p.$f.clone(); } )* };
    }
    take!(status, summary, description, location, start, end, attendees, reminders, recurrence, color_id, transparency, extended_properties);
    if target.location.as_deref() == Some("") {
        target.location = None;
    }
    if target.color_id.as_deref() == Some("") {
        target.color_id = None;
    }
}

impl CalendarApi for FakeCalendar {
    fn list_calendars(&self) -> CalResult<Vec<CalendarInfo>> {
        self.check("calendars".into())?;
        Ok(self.infos.borrow().clone())
    }

    fn list_events(&self, calendar: &str, sync_token: Option<&str>, _time_min: Option<&str>) -> CalResult<EventPage> {
        self.check(format!("list {calendar} token={}", sync_token.unwrap_or("-")))?;
        let all = self.calendars.borrow();
        let events = all.get(calendar).ok_or(CalError::NotFound)?;
        // singleEvents=true: series masters are expanded, only instances come back.
        let events: Vec<&Stored> = events.iter().filter(|s| s.event.recurrence.is_none()).collect();
        let out: Vec<Event> = match sync_token {
            Some(t) => {
                let since: u64 = t.trim_start_matches("tok-").parse().map_err(|_| CalError::Gone)?;
                if since < self.min_valid_token.get() {
                    return Err(CalError::Gone);
                }
                events.iter().filter(|s| s.seq > since).map(|s| s.event.clone()).collect()
            }
            // A full listing leaves out deleted events.
            None => events.iter().filter(|s| s.event.status.as_deref() != Some("cancelled")).map(|s| s.event.clone()).collect(),
        };
        Ok(EventPage { events: out, next_sync_token: Some(format!("tok-{}", self.seq.get())) })
    }

    fn get_event(&self, calendar: &str, id: &str) -> CalResult<Event> {
        self.check(format!("get {calendar} {id}"))?;
        self.event(calendar, id).ok_or(CalError::NotFound)
    }

    fn insert_event(&self, calendar: &str, event: &Event) -> CalResult<Event> {
        self.check(format!("insert {calendar} {}", event.id))?;
        if self.event(calendar, &event.id).is_some() {
            return Err(CalError::Duplicate);
        }
        let mut ev = event.clone();
        ev.status = Some("confirmed".into());
        self.remote_add(calendar, ev);
        Ok(self.event(calendar, &event.id).expect("just added"))
    }

    fn patch_event(&self, calendar: &str, id: &str, patch: &Event, etag: Option<&str>) -> CalResult<Event> {
        self.check(format!("patch {calendar} {id}"))?;
        let current = self.event(calendar, id).ok_or(CalError::NotFound)?;
        if current.status.as_deref() == Some("cancelled") {
            return Err(CalError::Gone);
        }
        if etag.is_some_and(|e| current.etag.as_deref() != Some(e)) {
            return Err(CalError::PreconditionFailed);
        }
        self.remote_edit(calendar, id, |e| apply_patch(e, patch));
        Ok(self.event(calendar, id).expect("exists"))
    }

    fn delete_event(&self, calendar: &str, id: &str, etag: Option<&str>) -> CalResult<()> {
        self.check(format!("delete {calendar} {id}"))?;
        let current = self.event(calendar, id).ok_or(CalError::NotFound)?;
        if current.status.as_deref() == Some("cancelled") {
            return Err(CalError::Gone);
        }
        if etag.is_some_and(|e| current.etag.as_deref() != Some(e)) {
            return Err(CalError::PreconditionFailed);
        }
        self.remote_cancel(calendar, id);
        Ok(())
    }
}
