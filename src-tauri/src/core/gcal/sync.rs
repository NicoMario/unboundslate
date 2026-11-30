//! Two-way delta sync of one Google account with the vault.
//!
//! One run: (1) work out what changed locally since the last agreed state
//! and write it to the offline queue, (2) push the queue (insert / patch
//! with `If-Match` / delete), (3) pull the changes since the last
//! `syncToken` (a full listing when there is none or Google answers 410).
//! If the network is down, step 2 stops, nothing is lost and the queue is
//! sent on the next run.
//!
//! Conflict rule (an event changed on both sides since the last sync):
//! fields are merged one by one against the last agreed state. A field
//! changed on one side only takes that side's value; a field changed on
//! both sides takes **Google's value** (Google is what other attendees
//! see) and the local version of the note is copied to the vault trash.
//! Deletion wins on both sides: deleted on Google → the note goes to the
//! vault trash; note deleted → the event is deleted on Google. Events the
//! user cannot edit (403) follow Google.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Duration, NaiveDateTime};
use serde_json::Value;

use super::store::{self, apply_extras, apply_fields, extras_from_google, fields_from_google, node_fields, patch_for, EventFields};
use super::{state_key, valid_event_id, CalError, CalSyncReport, CalendarApi, CalendarConfig, CalendarState, Event, Known, QueuedOp, SyncState};
use crate::core::error::CoreResult;
use crate::core::markdown;
use crate::core::node::{Frontmatter, Node, NodeType};
use crate::core::vault::{Vault, META_DIR};

/// A local change that Google has not seen yet.
#[derive(Debug, Clone, PartialEq)]
pub struct Pending {
    pub calendar: String,
    pub id: String,
    /// `insert`, `patch` or `delete`.
    pub op: &'static str,
    pub title: String,
    pub path: Option<String>,
}

/// An event note of one account, read from its file.
struct LocalNote {
    path: String,
    calendar: String,
    id: Option<String>,
    fields: EventFields,
    task: Option<String>,
    instance: bool,
}

const GROUPS: &[&[&str]] = &[
    &["title"],
    &["start", "end", "all_day", "time_zone"],
    &["location"],
    &["description"],
    &["attendees"],
    &["reminders"],
    &["recurrence"],
    &["color"],
    &["free"],
];

/// Field-by-field three-way merge (times move together). Returns the
/// merged fields and the names of the fields changed on both sides, where
/// `remote` wins.
pub fn merge3(base: &EventFields, local: &EventFields, remote: &EventFields) -> (EventFields, Vec<String>) {
    let to_map = |f: &EventFields| match serde_json::to_value(f) {
        Ok(Value::Object(m)) => m,
        _ => serde_json::Map::new(),
    };
    let (b, l, r) = (to_map(base), to_map(local), to_map(remote));
    let pick = |m: &serde_json::Map<String, Value>, g: &[&str]| g.iter().map(|k| m.get(*k).cloned().unwrap_or(Value::Null)).collect::<Vec<_>>();
    let mut out = r.clone();
    let mut conflicts = Vec::new();
    for g in GROUPS {
        let (bv, lv, rv) = (pick(&b, g), pick(&l, g), pick(&r, g));
        let take_local = lv != bv && (rv == bv || lv == rv);
        if lv != bv && rv != bv && lv != rv {
            conflicts.push(if g.len() > 1 { "time".to_string() } else { g[0].to_string() });
        }
        if take_local {
            for k in g.iter() {
                out.insert((*k).to_string(), l.get(*k).cloned().unwrap_or(Value::Null));
            }
        }
    }
    let merged = serde_json::from_value(Value::Object(out)).unwrap_or_else(|_| remote.clone());
    (merged, conflicts)
}

fn now_stamp(now: NaiveDateTime) -> String {
    now.format("%Y-%m-%dT%H:%M:%S").to_string()
}

impl Vault {
    /// The event notes of one account, by calendar.
    fn account_notes(&self, account: &str) -> CoreResult<Vec<LocalNote>> {
        let mut out = Vec::new();
        for (s, fm, _) in self.event_notes()? {
            if fm.get("gcal_account").and_then(Value::as_str).map(str::to_lowercase) != Some(account.to_lowercase()) {
                continue;
            }
            let Ok((_, node)) = self.read_node(&s.id) else { continue };
            let Some(fields) = node_fields(&node) else { continue };
            let calendar = store::extra_str(&node.frontmatter, "gcal_calendar").unwrap_or_else(|| "primary".into());
            out.push(LocalNote {
                path: s.path.clone(),
                calendar,
                id: node.frontmatter.gcal_event_id.clone(),
                task: store::extra_str(&node.frontmatter, "task"),
                instance: store::extra_str(&node.frontmatter, "recurring_event_id").is_some(),
                fields,
            });
        }
        Ok(out)
    }

    /// Calendars of an account that take part in the sync.
    fn synced_calendars(cfg: &CalendarConfig, account: &str) -> Vec<String> {
        let mut cals: Vec<String> = cfg
            .accounts
            .iter()
            .filter(|a| a.email.eq_ignore_ascii_case(account))
            .flat_map(|a| a.calendars.iter().filter(|c| c.selected).map(|c| c.id.clone()))
            .collect();
        if let Some(t) = cfg.block_target.as_ref().filter(|t| t.account.eq_ignore_ascii_case(account)) {
            if !cals.contains(&t.calendar) {
                cals.push(t.calendar.clone());
            }
        }
        cals
    }

    /// Local changes of one account Google has not seen (no network).
    pub fn calendar_pending(&self, account: &str) -> CoreResult<Vec<Pending>> {
        let cfg = self.calendar_config()?;
        let state = self.calendar_state()?;
        let notes = self.account_notes(account)?;
        self.pending_from(&cfg, &state, account, &notes)
    }

    fn pending_from(&self, cfg: &CalendarConfig, state: &SyncState, account: &str, notes: &[LocalNote]) -> CoreResult<Vec<Pending>> {
        let cals = Self::synced_calendars(cfg, account);
        let mut out = Vec::new();
        let mut present: HashSet<(String, String)> = HashSet::new();
        for n in notes.iter().filter(|n| cals.contains(&n.calendar)) {
            let Some(id) = n.id.clone().filter(|i| valid_event_id(i) || state_has(state, account, &n.calendar, i)) else { continue };
            present.insert((n.calendar.clone(), id.clone()));
            let known = state.calendars.get(&state_key(account, &n.calendar)).and_then(|c| c.known.get(&id));
            let op = match known {
                None => "insert",
                Some(k) if k.fields != n.fields => "patch",
                Some(_) => continue,
            };
            out.push(Pending { calendar: n.calendar.clone(), id, op, title: n.fields.title.clone(), path: Some(n.path.clone()) });
        }
        for cal in &cals {
            let Some(cs) = state.calendars.get(&state_key(account, cal)) else { continue };
            for (id, k) in &cs.known {
                if !present.contains(&(cal.clone(), id.clone())) && !self.abs_path(&k.path).is_ok_and(|p| p.exists() && note_has_id(self, &k.path, id)) {
                    out.push(Pending { calendar: cal.clone(), id: id.clone(), op: "delete", title: k.fields.title.clone(), path: None });
                }
            }
        }
        Ok(out)
    }

    /// Recompute the offline queue for every account (after local edits).
    pub fn refresh_calendar_queue(&self, now: NaiveDateTime) -> CoreResult<Vec<QueuedOp>> {
        let cfg = self.calendar_config()?;
        let mut queue = self.calendar_queue()?;
        for a in &cfg.accounts {
            let pending = self.calendar_pending(&a.email)?;
            queue = merge_queue(queue, &a.email, &pending, now);
        }
        let accounts: HashSet<String> = cfg.accounts.iter().map(|a| a.email.to_lowercase()).collect();
        queue.retain(|q| accounts.contains(&q.account.to_lowercase()));
        self.save_calendar_queue(&queue)?;
        Ok(queue)
    }

    /// Copy the current content of a note to the vault trash (kept when a conflict overwrites it).
    fn keep_copy(&self, rel: &str, now: NaiveDateTime) {
        let Ok(abs) = self.abs_path(rel) else { return };
        let Ok(text) = std::fs::read_to_string(&abs) else { return };
        let dest = self.root().join(META_DIR).join("trash").join(format!("{}-conflict", now.format("%Y%m%d-%H%M%S"))).join(rel);
        if let Some(p) = dest.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        let _ = std::fs::write(dest, text);
    }

    /// Write fields (and Google-only extras) into a note; only when the text changes.
    fn write_event_note(&self, rel: &str, fields: &EventFields, extras: Option<&store::RemoteExtras>) -> CoreResult<bool> {
        let (_, mut node) = self.read_node(rel)?;
        let before = markdown::serialize_node(&node)?;
        apply_fields(&mut node, fields);
        if let Some(x) = extras {
            apply_extras(&mut node, x);
        }
        if markdown::serialize_node(&node)? == before {
            return Ok(false);
        }
        self.write_node(rel, &node)?;
        Ok(true)
    }

    /// Client of an event from its attendees' e-mail domains: the settings
    /// map first, then client notes with a `domains` list.
    pub fn client_for_attendees(&self, cfg: &CalendarConfig, emails: &[String], own: Option<&str>) -> CoreResult<Option<String>> {
        let own_domain = own.and_then(|o| o.rsplit_once('@')).map(|(_, d)| d.to_lowercase());
        let domains: Vec<String> = emails
            .iter()
            .filter_map(|e| e.rsplit_once('@').map(|(_, d)| d.to_lowercase()))
            .filter(|d| Some(d) != own_domain.as_ref())
            .collect();
        for d in &domains {
            if let Some((_, c)) = cfg.domains.iter().find(|(k, _)| k.eq_ignore_ascii_case(d)) {
                return Ok(Some(c.clone()));
            }
        }
        for (s, fm) in self.index.markdown_with_frontmatter()? {
            if s.node_type != "client" {
                continue;
            }
            let listed: Vec<String> = match fm.get("domains") {
                Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str().map(|s| s.trim().trim_start_matches('@').to_lowercase())).collect(),
                Some(Value::String(s)) => s.split(',').map(|x| x.trim().trim_start_matches('@').to_lowercase()).collect(),
                _ => continue,
            };
            if domains.iter().any(|d| listed.contains(d)) {
                return Ok(s.client.clone().or(Some(s.title.clone())));
            }
        }
        Ok(None)
    }

    /// Sync one Google account. `now` is the local time of the run.
    pub fn calendar_sync_account(&self, api: &dyn CalendarApi, account: &str, now: NaiveDateTime) -> CoreResult<CalSyncReport> {
        let cfg = self.calendar_config()?;
        let mut state = self.calendar_state()?;
        let mut report = CalSyncReport::default();
        let cals = Self::synced_calendars(&cfg, account);

        // 1. Outbox.
        let notes = self.account_notes(account)?;
        let pending = self.pending_from(&cfg, &state, account, &notes)?;
        let mut queue = merge_queue(self.calendar_queue()?, account, &pending, now);
        self.save_calendar_queue(&queue)?;
        let by_id: HashMap<(String, String), &LocalNote> =
            notes.iter().filter_map(|n| n.id.clone().map(|id| ((n.calendar.clone(), id), n))).collect();

        // 2. Push.
        for p in &pending {
            let cs = state.calendars.entry(state_key(account, &p.calendar)).or_default();
            let note = by_id.get(&(p.calendar.clone(), p.id.clone())).copied();
            let result = self.push_one(api, account, p, note, cs, now, &mut report);
            if let Err(e) = result {
                let offline = matches!(e, CalError::Offline(_));
                if let Some(q) = queue.iter_mut().find(|q| q.account == account && q.event_id == p.id) {
                    q.attempts += 1;
                    q.last_error = Some(e.to_string());
                }
                if offline {
                    report.offline = true;
                    break;
                }
                report.errors.push(format!("{} “{}”: {e}", p.op, p.title));
            }
        }
        self.save_calendar_state(&state)?;

        // 3. Pull.
        if !report.offline {
            for cal in &cals {
                match self.pull_calendar(api, &cfg, account, cal, &mut state, now, &mut report) {
                    Ok(()) => {}
                    Err(CalError::Offline(_)) => {
                        report.offline = true;
                        break;
                    }
                    Err(e) => report.errors.push(format!("{cal}: {e}")),
                }
                self.save_calendar_state(&state)?;
            }
        }

        // What is still waiting (failed pushes, offline).
        let left = self.calendar_pending(account)?;
        let mut kept = merge_queue(queue.clone(), account, &left, now);
        for q in kept.iter_mut() {
            if let Some(old) = queue.iter().find(|o| o.account == q.account && o.event_id == q.event_id) {
                q.attempts = old.attempts;
                q.last_error = old.last_error.clone();
            }
        }
        queue = kept;
        self.save_calendar_queue(&queue)?;
        report.queued = queue.len();
        Ok(report)
    }

    #[allow(clippy::too_many_arguments)]
    fn push_one(&self, api: &dyn CalendarApi, account: &str, p: &Pending, note: Option<&LocalNote>, cs: &mut CalendarState, now: NaiveDateTime, report: &mut CalSyncReport) -> Result<(), CalError> {
        let cal = p.calendar.as_str();
        match (p.op, note) {
            ("insert", Some(n)) => {
                let ev = store::event_for_insert(&p.id, &n.fields, n.task.as_deref());
                match api.insert_event(cal, &ev) {
                    Ok(remote) => {
                        cs.known.insert(p.id.clone(), Known { path: n.path.clone(), etag: remote.etag.clone(), link: remote.html_link.clone(), fields: n.fields.clone() });
                        report.pushed.push(format!("Created “{}” on {account}", n.fields.title));
                    }
                    // The event exists on Google already (a retry after a lost answer,
                    // or sync state that was lost): Google's version is the base.
                    Err(CalError::Duplicate) => {
                        let remote = api.get_event(cal, &p.id)?;
                        let series = remote.recurring_event_id.as_ref().and_then(|s| cs.series.get(s)).cloned();
                        let rf = fields_from_google(&remote, series.as_deref()).unwrap_or_else(|| n.fields.clone());
                        if rf != n.fields {
                            self.keep_copy(&n.path, now);
                            let _ = self.write_event_note(&n.path, &rf, Some(&extras_from_google(&remote)));
                        }
                        cs.known.insert(p.id.clone(), Known { path: n.path.clone(), etag: remote.etag.clone(), link: remote.html_link.clone(), fields: rf });
                    }
                    Err(e) => return Err(e),
                }
            }
            ("patch", Some(n)) => {
                let Some(k) = cs.known.get(&p.id).cloned() else { return Ok(()) };
                let patch = patch_for(&k.fields, &n.fields, n.instance);
                if store::is_empty_patch(&patch) {
                    cs.known.insert(p.id.clone(), Known { fields: n.fields.clone(), ..k });
                    return Ok(());
                }
                match api.patch_event(cal, &p.id, &patch, k.etag.as_deref()) {
                    Ok(remote) => {
                        cs.known.insert(p.id.clone(), Known { path: n.path.clone(), etag: remote.etag, link: remote.html_link.or(k.link), fields: n.fields.clone() });
                        report.pushed.push(format!("Updated “{}”", n.fields.title));
                    }
                    Err(CalError::PreconditionFailed) => {
                        // Changed on Google meanwhile: merge and send what is left.
                        let remote = api.get_event(cal, &p.id)?;
                        let series = remote.recurring_event_id.as_ref().and_then(|s| cs.series.get(s)).cloned();
                        let Some(rf) = fields_from_google(&remote, series.as_deref()) else { return Ok(()) };
                        let (merged, conflicts) = merge3(&k.fields, &n.fields, &rf);
                        if !conflicts.is_empty() {
                            self.keep_copy(&n.path, now);
                            report.conflicts.push(format!("“{}”: {} changed on both sides; Google's value kept (local copy in the trash)", rf.title, conflicts.join(", ")));
                        }
                        let _ = self.write_event_note(&n.path, &merged, Some(&extras_from_google(&remote)));
                        let rest = patch_for(&rf, &merged, n.instance);
                        let etag = if store::is_empty_patch(&rest) {
                            remote.etag.clone()
                        } else {
                            api.patch_event(cal, &p.id, &rest, remote.etag.as_deref())?.etag
                        };
                        cs.known.insert(p.id.clone(), Known { path: n.path.clone(), etag, link: remote.html_link.clone(), fields: merged });
                        report.pushed.push(format!("Merged “{}”", rf.title));
                    }
                    Err(CalError::Gone) | Err(CalError::NotFound) => {
                        self.keep_copy(&n.path, now);
                        let _ = self.trash_file(&n.path);
                        cs.known.remove(&p.id);
                        report.removed.push(n.path.clone());
                        report.conflicts.push(format!("“{}” was deleted on Google; the edited note is in the trash", n.fields.title));
                    }
                    Err(CalError::Forbidden(m)) => {
                        // Read-only for this user: Google's version stays.
                        let remote = api.get_event(cal, &p.id)?;
                        if let Some(rf) = fields_from_google(&remote, None) {
                            self.keep_copy(&n.path, now);
                            let _ = self.write_event_note(&n.path, &rf, Some(&extras_from_google(&remote)));
                            cs.known.insert(p.id.clone(), Known { path: n.path.clone(), etag: remote.etag, link: remote.html_link, fields: rf });
                        }
                        report.conflicts.push(format!("“{}” is read-only on Google ({m}); the local change was reverted", n.fields.title));
                    }
                    Err(e) => return Err(e),
                }
            }
            ("delete", _) => {
                let etag = cs.known.get(&p.id).and_then(|k| k.etag.clone());
                match api.delete_event(cal, &p.id, etag.as_deref()) {
                    Ok(()) | Err(CalError::Gone) | Err(CalError::NotFound) => {}
                    // Deletion wins over a newer edit on Google.
                    Err(CalError::PreconditionFailed) => match api.delete_event(cal, &p.id, None) {
                        Ok(()) | Err(CalError::Gone) | Err(CalError::NotFound) => {}
                        Err(e) => return Err(e),
                    },
                    Err(e) => return Err(e),
                }
                cs.known.remove(&p.id);
                report.pushed.push(format!("Deleted “{}”", p.title));
            }
            _ => {}
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn pull_calendar(&self, api: &dyn CalendarApi, cfg: &CalendarConfig, account: &str, cal: &str, state: &mut SyncState, now: NaiveDateTime, report: &mut CalSyncReport) -> Result<(), CalError> {
        let key = state_key(account, cal);
        let window_lo = now - Duration::days(cfg.past_days);
        let window_hi = now + Duration::days(cfg.future_days);
        let time_min = store::to_rfc3339(window_lo);
        let token = state.calendars.get(&key).and_then(|c| c.sync_token.clone());
        let (page, full) = match token.as_deref() {
            Some(t) => match api.list_events(cal, Some(t), None) {
                Ok(p) => (p, false),
                Err(CalError::Gone) => {
                    report.full_resync = true;
                    (api.list_events(cal, None, Some(&time_min))?, true)
                }
                Err(e) => return Err(e),
            },
            None => (api.list_events(cal, None, Some(&time_min))?, true),
        };
        let cs = state.calendars.entry(key).or_default();
        let own_notes: HashMap<String, String> = self
            .account_notes(account)
            .map_err(|e| CalError::Other(e.to_string()))?
            .into_iter()
            .filter(|n| n.calendar == cal)
            .filter_map(|n| n.id.map(|id| (id, n.path)))
            .collect();
        let mut seen = HashSet::new();
        for ev in &page.events {
            seen.insert(ev.id.clone());
            if let Err(e) = self.pull_one(api, cfg, account, cal, ev, cs, &own_notes, (window_lo, window_hi), now, report) {
                if matches!(e, CalError::Offline(_)) {
                    return Err(e);
                }
                report.errors.push(format!("{}: {e}", ev.summary.as_deref().unwrap_or(&ev.id)));
            }
        }
        if full {
            // Gone from a full listing: deleted on Google (or now outside the window).
            let missing: Vec<(String, Known)> = cs.known.iter().filter(|(id, _)| !seen.contains(*id)).map(|(i, k)| (i.clone(), k.clone())).collect();
            for (id, k) in missing {
                let in_window = store::span(&k.fields).is_some_and(|(_, e)| e >= window_lo);
                if in_window && self.abs_path(&k.path).is_ok_and(|p| p.exists()) {
                    let _ = self.trash_file(&k.path);
                    report.removed.push(k.path.clone());
                }
                cs.known.remove(&id);
            }
        }
        cs.sync_token = page.next_sync_token;
        cs.last_sync = Some(now_stamp(now));
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn pull_one(
        &self,
        api: &dyn CalendarApi,
        cfg: &CalendarConfig,
        account: &str,
        cal: &str,
        ev: &Event,
        cs: &mut CalendarState,
        own_notes: &HashMap<String, String>,
        window: (NaiveDateTime, NaiveDateTime),
        now: NaiveDateTime,
        report: &mut CalSyncReport,
    ) -> Result<(), CalError> {
        let err = |e: crate::core::CoreError| CalError::Other(e.to_string());
        let path = own_notes.get(&ev.id).cloned().or_else(|| cs.known.get(&ev.id).map(|k| k.path.clone()).filter(|p| self.abs_path(p).is_ok_and(|a| a.exists())));
        if ev.status.as_deref() == Some("cancelled") {
            if let Some(p) = &path {
                if self.abs_path(p).is_ok_and(|a| a.exists()) {
                    self.trash_file(p).map_err(err)?;
                    report.removed.push(p.clone());
                }
            }
            cs.known.remove(&ev.id);
            return Ok(());
        }
        if let Some(k) = cs.known.get(&ev.id) {
            if k.etag.is_some() && k.etag == ev.etag && path.is_some() {
                return Ok(()); // our own write coming back
            }
        }
        let series = match &ev.recurring_event_id {
            Some(sid) => match cs.series.get(sid) {
                Some(r) => Some(r.clone()),
                None => {
                    let r = api.get_event(cal, sid).ok().and_then(|m| m.recurrence).unwrap_or_default();
                    cs.series.insert(sid.clone(), r.clone());
                    Some(r)
                }
            },
            None => None,
        };
        let Some(rf) = fields_from_google(ev, series.as_deref()) else { return Ok(()) };
        let extras = extras_from_google(ev);
        match path {
            Some(p) => {
                let (_, node) = self.read_node(&p).map_err(err)?;
                let local = node_fields(&node).unwrap_or_else(|| rf.clone());
                let base = cs.known.get(&ev.id).map(|k| k.fields.clone()).unwrap_or_else(|| local.clone());
                let (merged, conflicts) = merge3(&base, &local, &rf);
                if !conflicts.is_empty() {
                    self.keep_copy(&p, now);
                    report.conflicts.push(format!("“{}”: {} changed on both sides; Google's value kept (local copy in the trash)", rf.title, conflicts.join(", ")));
                }
                if self.write_event_note(&p, &merged, Some(&extras)).map_err(err)? {
                    report.updated.push(p.clone());
                }
                let mut known = Known { path: p.clone(), etag: ev.etag.clone(), link: ev.html_link.clone(), fields: rf.clone() };
                let rest = patch_for(&rf, &merged, ev.recurring_event_id.is_some());
                if !store::is_empty_patch(&rest) {
                    // Local edits Google has not seen: send them now (else they stay queued).
                    if let Ok(r) = api.patch_event(cal, &ev.id, &rest, ev.etag.as_deref()) {
                        known.etag = r.etag;
                        known.fields = merged;
                        report.pushed.push(format!("Updated “{}”", rf.title));
                    }
                }
                cs.known.insert(ev.id.clone(), known);
            }
            None => {
                let Some((a, b)) = store::span(&rf) else { return Ok(()) };
                if b < window.0 || a > window.1 {
                    return Ok(());
                }
                let mut fm = Frontmatter::new(rf.title.clone(), NodeType::Event);
                fm.gcal_event_id = Some(ev.id.clone());
                fm.extra.insert("gcal_account".into(), serde_yaml::Value::String(account.to_string()));
                fm.extra.insert("gcal_calendar".into(), serde_yaml::Value::String(cal.to_string()));
                let emails: Vec<String> = rf.attendees.iter().map(|x| x.email.clone()).collect();
                fm.client = self.client_for_attendees(cfg, &emails, Some(account)).map_err(err)?;
                let mut node = Node::new(fm, "");
                apply_fields(&mut node, &rf);
                apply_extras(&mut node, &extras);
                let rel = self.unique_path(&store::folder_for(&rf.start), &format!("{} {}", &rf.start[..10], rf.title), ".md").map_err(err)?;
                self.write_node(&rel, &node).map_err(err)?;
                report.created.push(rel.clone());
                cs.known.insert(ev.id.clone(), Known { path: rel, etag: ev.etag.clone(), link: ev.html_link.clone(), fields: rf });
            }
        }
        Ok(())
    }
}

fn state_has(state: &SyncState, account: &str, cal: &str, id: &str) -> bool {
    state.calendars.get(&state_key(account, cal)).is_some_and(|c| c.known.contains_key(id))
}

fn note_has_id(vault: &Vault, rel: &str, id: &str) -> bool {
    let Ok(text) = std::fs::read_to_string(vault.root().join(rel)) else { return false };
    markdown::parse_node(&text, "x").ok().and_then(|n| n.frontmatter.gcal_event_id).as_deref() == Some(id)
}

/// Replace one account's entries of the queue with `pending`, keeping
/// attempts and errors of entries that are still pending.
pub fn merge_queue(old: Vec<QueuedOp>, account: &str, pending: &[Pending], now: NaiveDateTime) -> Vec<QueuedOp> {
    let mut prev: BTreeMap<(String, String), QueuedOp> = BTreeMap::new();
    let mut out = Vec::new();
    for q in old {
        if q.account.eq_ignore_ascii_case(account) {
            prev.insert((q.event_id.clone(), q.op.clone()), q);
        } else {
            out.push(q);
        }
    }
    for p in pending {
        let carried = prev.remove(&(p.id.clone(), p.op.to_string()));
        out.push(QueuedOp {
            account: account.to_string(),
            calendar: p.calendar.clone(),
            event_id: p.id.clone(),
            op: p.op.to_string(),
            title: p.title.clone(),
            queued_at: carried.as_ref().map(|c| c.queued_at.clone()).unwrap_or_else(|| now_stamp(now)),
            attempts: carried.as_ref().map_or(0, |c| c.attempts),
            last_error: carried.and_then(|c| c.last_error),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::fake::FakeCalendar;
    use super::super::{AccountConfig, Attendee, CalendarRef, EventTime, Target};
    use super::*;
    use crate::core::gcal::store::{parse_local, to_rfc3339};

    const ME: &str = "me@slatehouse.example";

    fn at(s: &str) -> NaiveDateTime {
        parse_local(s).unwrap()
    }

    fn timed(id: &str, title: &str, start: &str, end: &str) -> Event {
        Event {
            id: id.into(),
            summary: Some(title.into()),
            start: Some(EventTime { date_time: Some(to_rfc3339(at(start))), time_zone: Some("Europe/Berlin".into()), ..Default::default() }),
            end: Some(EventTime { date_time: Some(to_rfc3339(at(end))), time_zone: Some("Europe/Berlin".into()), ..Default::default() }),
            attendees: Some(vec![
                Attendee { email: "dana.reyes@acme.example".into(), display_name: Some("Dana Reyes".into()), response_status: Some("accepted".into()), ..Default::default() },
                Attendee { email: ME.into(), is_self: Some(true), organizer: Some(true), ..Default::default() },
            ]),
            hangout_link: Some("https://meet.google.com/abc-defg-hij".into()),
            description: Some("Agenda:\n- Pilot scope\n- Latency budget".into()),
            ..Default::default()
        }
    }

    fn setup() -> (tempfile::TempDir, std::sync::Arc<Vault>, FakeCalendar) {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("acme.md"), "---\nid: client-acme\ntitle: Acme Corp\ntype: client\nclient: Acme Corp\ndomains: [acme.example]\n---\n# Acme Corp\n").unwrap();
        std::fs::write(dir.path().join("task.md"), "---\nid: t1\ntitle: Webhook pipeline\ntype: task\nclient: Acme Corp\nduration_minutes: 90\n---\n# Webhook pipeline\n").unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let mut cfg = CalendarConfig::default();
        cfg.accounts.push(AccountConfig {
            email: ME.into(),
            calendars: vec![CalendarRef { id: "primary".into(), summary: "Me".into(), primary: true, color: None, access_role: Some("owner".into()), selected: true }],
        });
        cfg.block_target = Some(Target { account: ME.into(), calendar: "primary".into() });
        v.save_calendar_config(&cfg).unwrap();
        (dir, v, FakeCalendar::new(&["primary"]))
    }

    fn now() -> NaiveDateTime {
        at("2026-11-25T08:00")
    }

    fn note_text(v: &Vault, rel: &str) -> String {
        std::fs::read_to_string(v.root().join(rel)).unwrap()
    }

    #[test]
    fn first_sync_creates_notes_with_field_parity() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        g.remote_add("primary", Event { id: "ev00002".into(), summary: Some("Offsite".into()), start: Some(EventTime { date: Some("2026-11-26".into()), ..Default::default() }), end: Some(EventTime { date: Some("2026-11-27".into()), ..Default::default() }), ..Default::default() });
        g.remote_add("primary", timed("ev00003", "Old retro", "2025-01-10T10:00", "2025-01-10T11:00"));
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert_eq!(r.created.len(), 2, "{r:?}");
        let rel = r.created.iter().find(|p| p.contains("acme-weekly")).unwrap();
        assert!(rel.starts_with("calendar/2026/11/2026-11-25-"), "{rel}");
        let text = note_text(&v, rel);
        for needle in ["type: event", "start: 2026-11-25T10:00", "client: Acme Corp", "meet_url: https://meet.google.com/abc-defg-hij", "dana.reyes@acme.example", "time_zone: Europe/Berlin", "gcal_event_id: ev00001", "- Pilot scope"] {
            assert!(text.contains(needle), "missing {needle}:\n{text}");
        }
        let day = at("2026-11-25T00:00").date();
        let evs = v.calendar_events(day, day + Duration::days(1)).unwrap();
        assert_eq!(evs.len(), 2);
        assert!(evs[0].all_day, "all-day first");
        assert_eq!(evs[1].meet_url.as_deref(), Some("https://meet.google.com/abc-defg-hij"));
        // Today sees the timed event, not the all-day one.
        let blocks = crate::core::schedule::blocks_for(&v, day).unwrap();
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].kind, "event");
        // Nothing to do on the next run, and the sync token is used.
        let again = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(again.created.is_empty() && again.updated.is_empty() && again.pushed.is_empty(), "{again:?}");
        assert!(g.calls.borrow().iter().any(|c| c.starts_with("list primary token=tok-")));
    }

    #[test]
    fn delta_pull_updates_and_deletes() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        g.remote_add("primary", timed("ev00002", "Globex call", "2026-11-25T15:00", "2026-11-25T15:30"));
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        g.remote_edit("primary", "ev00001", |e| {
            e.summary = Some("Acme weekly sync (moved)".into());
            e.start.as_mut().unwrap().date_time = Some(to_rfc3339(at("2026-11-25T11:00")));
            e.end.as_mut().unwrap().date_time = Some(to_rfc3339(at("2026-11-25T11:45")));
            e.location = Some("Room 4.12".into());
        });
        g.remote_cancel("primary", "ev00002");
        let r2 = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert_eq!(r2.updated.len(), 1, "{r2:?}");
        assert_eq!(r2.removed.len(), 1, "{r2:?}");
        let acme = r.created.iter().find(|p| p.contains("acme")).unwrap();
        let text = note_text(&v, acme);
        assert!(text.contains("start: 2026-11-25T11:00") && text.contains("location: Room 4.12"), "{text}");
        assert!(!v.root().join(r.created.iter().find(|p| p.contains("globex")).unwrap()).exists());
        assert!(r2.pushed.is_empty(), "remote changes are not echoed back");
    }

    #[test]
    fn expired_sync_token_triggers_full_resync() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        g.remote_add("primary", timed("ev00002", "Globex call", "2026-11-25T15:00", "2026-11-25T15:30"));
        v.calendar_sync_account(&g, ME, now()).unwrap();
        g.remote_cancel("primary", "ev00002");
        g.remote_add("primary", timed("ev00003", "New review", "2026-11-26T09:00", "2026-11-26T10:00"));
        g.expire_tokens();
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(r.full_resync, "{r:?}");
        assert_eq!(r.created.len(), 1, "{r:?}");
        assert_eq!(r.removed.len(), 1, "missing from the full listing = deleted: {r:?}");
        assert_eq!(g.calls_matching("list primary token=-"), 2, "{:?}", g.calls.borrow());
    }

    #[test]
    fn local_edits_and_blocks_are_pushed() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        let rel = r.created[0].clone();
        // Move the event and add a time block for a task.
        v.move_event(&rel, "2026-11-25T12:00", "2026-11-25T13:00").unwrap();
        let cfg = v.calendar_config().unwrap();
        let (block, _) = v.create_time_block(&cfg, "t1", at("2026-11-25T09:00"), None).unwrap();
        let q = v.refresh_calendar_queue(now()).unwrap();
        assert_eq!(q.iter().map(|q| q.op.as_str()).collect::<Vec<_>>(), vec!["patch", "insert"], "{q:?}");
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert_eq!(r.pushed.len(), 2, "{r:?}");
        assert_eq!(r.queued, 0);
        let remote = g.event("primary", "ev00001").unwrap();
        assert_eq!(remote.start.unwrap().date_time.unwrap(), to_rfc3339(at("2026-11-25T12:00")));
        let task_id = v.index.get_summary("t1").unwrap().unwrap().gcal_event_id.unwrap();
        let ins = g.event("primary", &task_id).expect("block inserted with the local id");
        assert_eq!(ins.summary.as_deref(), Some("Webhook pipeline"));
        assert_eq!(ins.extended_properties.unwrap()["private"]["unboundslate_task"], "t1");
        // The inserted event comes back in the delta: nothing changes locally.
        let before = note_text(&v, &block);
        let again = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(again.updated.is_empty() && again.pushed.is_empty(), "{again:?}");
        assert_eq!(note_text(&v, &block), before);
        // Delete the block note: the event is deleted on Google.
        v.delete_event(&block).unwrap();
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(r.pushed.iter().any(|p| p.starts_with("Deleted")), "{r:?}");
        assert!(g.live_events("primary").iter().all(|e| e.id != task_id));
    }

    #[test]
    fn offline_changes_queue_and_send_on_reconnect() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        g.offline.set(true);
        v.move_event(&r.created[0], "2026-11-25T14:00", "2026-11-25T14:45").unwrap();
        let cfg = v.calendar_config().unwrap();
        v.create_time_block(&cfg, "t1", at("2026-11-25T09:00"), Some(60)).unwrap();
        let off = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(off.offline, "{off:?}");
        assert_eq!(off.queued, 2);
        let q = v.calendar_queue().unwrap();
        assert_eq!(q.len(), 2);
        assert!(q.iter().any(|x| x.attempts == 1 && x.last_error.as_deref().unwrap_or("").contains("offline")), "{q:?}");
        // A second offline edit of the same event coalesces into one patch.
        v.move_event(&r.created[0], "2026-11-25T15:00", "2026-11-25T15:45").unwrap();
        assert_eq!(v.refresh_calendar_queue(now()).unwrap().len(), 2);
        g.offline.set(false);
        let on = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(!on.offline && on.queued == 0, "{on:?}");
        assert_eq!(on.pushed.len(), 2, "{on:?}");
        assert_eq!(g.event("primary", "ev00001").unwrap().start.unwrap().date_time.unwrap(), to_rfc3339(at("2026-11-25T15:00")));
        assert!(v.calendar_queue().unwrap().is_empty());
    }

    #[test]
    fn conflicts_merge_fields_and_google_wins_on_the_same_field() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        let rel = r.created[0].clone();
        // Locally: new time and title. On Google: new title and location.
        let (s, mut node) = v.read_node(&rel).unwrap();
        let mut f = node_fields(&node).unwrap();
        f.title = "Acme sync (local)".into();
        f.start = "2026-11-25T11:00".into();
        f.end = "2026-11-25T11:45".into();
        apply_fields(&mut node, &f);
        v.write_node(&s.path, &node).unwrap();
        g.remote_edit("primary", "ev00001", |e| {
            e.summary = Some("Acme sync (Google)".into());
            e.location = Some("Room 4.12".into());
        });
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert_eq!(r.conflicts.len(), 1, "{r:?}");
        assert!(r.conflicts[0].contains("title"), "{r:?}");
        let remote = g.event("primary", "ev00001").unwrap();
        assert_eq!(remote.summary.as_deref(), Some("Acme sync (Google)"), "same field: Google wins");
        assert_eq!(remote.start.unwrap().date_time.unwrap(), to_rfc3339(at("2026-11-25T11:00")), "local-only field is pushed");
        let text = note_text(&v, &rel);
        assert!(text.contains("title: Acme sync (Google)") && text.contains("location: Room 4.12") && text.contains("start: 2026-11-25T11:00"), "{text}");
        let trash = v.root().join(".unboundslate/trash");
        assert!(walkdir::WalkDir::new(&trash).into_iter().filter_map(Result::ok).any(|e| e.path().to_string_lossy().replace('\\', "/").ends_with(&rel)), "local copy kept");
        // In sync afterwards.
        let again = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(again.pushed.is_empty() && again.conflicts.is_empty(), "{again:?}");
    }

    #[test]
    fn stale_etag_on_push_is_merged() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        v.move_event(&r.created[0], "2026-11-25T16:00", "2026-11-25T16:45").unwrap();
        // Google changes the description between our pull and push (412 on If-Match).
        g.remote_edit("primary", "ev00001", |e| e.description = Some("New agenda".into()));
        let mut state = v.calendar_state().unwrap();
        let key = state_key(ME, "primary");
        let stale = state.calendars[&key].known["ev00001"].etag.clone();
        assert_ne!(stale, g.event("primary", "ev00001").unwrap().etag);
        state.calendars.get_mut(&key).unwrap().sync_token = Some("tok-999".into()); // pull would see nothing new
        v.save_calendar_state(&state).unwrap();
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(r.pushed.iter().any(|p| p.starts_with("Merged")), "{r:?}");
        assert!(r.conflicts.is_empty(), "different fields: no conflict {r:?}");
        let remote = g.event("primary", "ev00001").unwrap();
        assert_eq!(remote.description.as_deref(), Some("New agenda"));
        assert_eq!(remote.start.unwrap().date_time.unwrap(), to_rfc3339(at("2026-11-25T16:00")));
        assert!(note_text(&v, &r.updated.first().cloned().unwrap_or_else(|| v.event_note_by_gcal_id("ev00001").unwrap().unwrap().path)).contains("New agenda"));
    }

    #[test]
    fn recurring_instances_keep_the_rrule() {
        let (_d, v, g) = setup();
        let mut master = timed("series1", "Standup", "2026-11-23T09:00", "2026-11-23T09:15");
        master.recurrence = Some(vec!["RRULE:FREQ=WEEKLY;BYDAY=MO,WE".into()]);
        g.remote_add("primary", master);
        // The listing returns instances (singleEvents); the master is fetched once.
        let mut inst = timed("series1_20261125t080000z", "Standup", "2026-11-25T09:00", "2026-11-25T09:15");
        inst.recurring_event_id = Some("series1".into());
        g.remote_add("primary", inst);
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        let rel = r.created.iter().find(|p| p.contains("2026-11-25")).unwrap();
        let text = note_text(&v, rel);
        assert!(text.contains("RRULE:FREQ=WEEKLY;BYDAY=MO,WE") && text.contains("recurring_event_id: series1"), "{text}");
        // Moving one instance patches only that instance and never sends the RRULE.
        v.move_event(rel, "2026-11-25T09:30", "2026-11-25T09:45").unwrap();
        v.calendar_sync_account(&g, ME, now()).unwrap();
        let moved = g.event("primary", "series1_20261125t080000z").unwrap();
        assert_eq!(moved.start.unwrap().date_time.unwrap(), to_rfc3339(at("2026-11-25T09:30")));
        assert_eq!(g.calls_matching("get primary series1"), 1);
    }

    #[test]
    fn lost_sync_state_relinks_without_duplicates() {
        let (_d, v, g) = setup();
        g.remote_add("primary", timed("ev00001", "Acme weekly sync", "2026-11-25T10:00", "2026-11-25T10:45"));
        v.calendar_sync_account(&g, ME, now()).unwrap();
        v.save_calendar_state(&SyncState::default()).unwrap();
        let r = v.calendar_sync_account(&g, ME, now()).unwrap();
        assert!(r.created.is_empty(), "the existing note is reused: {r:?}");
        assert_eq!(g.live_events("primary").len(), 1);
        assert!(v.calendar_queue().unwrap().is_empty());
    }

    #[test]
    fn merge3_rules() {
        let base = EventFields { title: "A".into(), start: "2026-11-25T10:00".into(), end: "2026-11-25T11:00".into(), ..Default::default() };
        let mut local = base.clone();
        local.end = "2026-11-25T11:30".into();
        let mut remote = base.clone();
        remote.start = "2026-11-25T09:00".into();
        let (m, c) = merge3(&base, &local, &remote);
        assert_eq!(c, vec!["time"], "times move together");
        assert_eq!((m.start.as_str(), m.end.as_str()), ("2026-11-25T09:00", "2026-11-25T11:00"));
        let mut local = base.clone();
        local.location = Some("Here".into());
        let (m, c) = merge3(&base, &local, &remote);
        assert!(c.is_empty());
        assert_eq!(m.location.as_deref(), Some("Here"));
        assert_eq!(m.start, "2026-11-25T09:00");
    }
}
