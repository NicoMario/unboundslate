//! MCP tools for the calendar (`list_events`, `get_free_slots`,
//! `propose_schedule`, `schedule_task`) and the calendar part of
//! `get_schema`. The MCP layer forwards these names here.

use chrono::{Duration, NaiveDate, NaiveDateTime};
use serde::Deserialize;
use serde_json::{json, Value};

use super::planning::BlockInput;
use super::scheduler::Plan;
use super::store::{parse_local, CalEvent};
use crate::core::agent::ActionView;
use crate::core::error::{CoreError, CoreResult};
use crate::core::vault::Vault;

pub const NAMES: &[&str] = &["list_events", "get_free_slots", "propose_schedule", "schedule_task"];
pub const WRITE: &[&str] = &["schedule_task"];

pub fn definitions() -> Vec<Value> {
    let range = json!({
        "from": {"type": "string", "description": "First day, YYYY-MM-DD (default today)"},
        "days": {"type": "integer", "minimum": 1, "maximum": 31, "default": 7}
    });
    let mut list_props = range.clone();
    list_props.as_object_mut().unwrap().extend(json!({
        "calendar": {"type": "string", "description": "Only this Google calendar id (e.g. primary)"},
        "client": {"type": "string", "description": "Only events and blocks of this client"}
    }).as_object().unwrap().clone());
    let mut slot_props = range.clone();
    slot_props.as_object_mut().unwrap().insert("min_minutes".into(), json!({"type": "integer", "default": 30, "description": "Only slots at least this long"}));
    let mut plan_props = range;
    plan_props.as_object_mut().unwrap().insert("client".into(), json!({"type": "string", "description": "Only tasks of this client"}));
    plan_props["days"]["default"] = json!(1);
    vec![
        json!({
            "name": "list_events",
            "title": "List calendar events",
            "description": "Calendar events and time blocks in a date range: Google Calendar events synced into the vault (type: event notes under calendar/) with attendees, location, Meet link, recurrence and the linked meeting note, plus time blocks for tasks. Returns the events and a Markdown agenda.",
            "inputSchema": {"type": "object", "properties": list_props},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "get_free_slots",
            "title": "Free time slots",
            "description": "Free slots within the working hours (calendar settings), after existing events and blocks plus the buffer around them, from now on.",
            "inputSchema": {"type": "object", "properties": slot_props},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "propose_schedule",
            "title": "Propose a schedule",
            "description": "A smart time-blocking plan for a day (days: 1) or a week (days: 5–7): open tasks ordered by deadline and priority, placed into free slots by their estimate (duration_minutes), split into pieces, blocked tasks left out with the reason. Writes nothing; pass blocks to schedule_task (one call per block, with start and minutes) to apply it.",
            "inputSchema": {"type": "object", "properties": plan_props},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "schedule_task",
            "title": "Time-block a task",
            "description": "Create a time block (an event note, sent to Google Calendar when a block calendar is set) for a task and write its gcal_event_id into the task. Without `start` the first free slot that fits is used. Length = `minutes` or the task's duration_minutes. Logged and undoable (undo removes the block; the Google event is deleted on the next sync).",
            "inputSchema": {"type": "object", "properties": {
                "task": {"type": "string", "description": "Task id, path or title"},
                "start": {"type": "string", "description": "YYYY-MM-DDTHH:MM local time (optional)"},
                "minutes": {"type": "integer", "minimum": 5, "maximum": 1440},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["task"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": true}
        }),
    ]
}

#[derive(Deserialize, Default)]
struct RangeArgs {
    from: Option<String>,
    days: Option<u32>,
    calendar: Option<String>,
    client: Option<String>,
    min_minutes: Option<i64>,
}

#[derive(Deserialize)]
struct ScheduleArgs {
    task: String,
    start: Option<String>,
    minutes: Option<u32>,
    #[serde(default)]
    dry_run: bool,
}

fn day_of(s: Option<&str>, now: NaiveDateTime) -> CoreResult<NaiveDate> {
    match s {
        Some(d) => NaiveDate::parse_from_str(d.get(..10).unwrap_or(d), "%Y-%m-%d").map_err(|e| CoreError::Invalid(format!("from `{d}`: {e}"))),
        None => Ok(now.date()),
    }
}

pub fn agenda_markdown(events: &[CalEvent]) -> String {
    let mut out = String::new();
    let mut day = String::new();
    for e in events {
        let d = &e.start[..10];
        if d != day {
            day = d.to_string();
            let label = NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|x| x.format("%A %d %B %Y").to_string()).unwrap_or_else(|_| d.to_string());
            out.push_str(&format!("{}## {label}\n\n", if out.is_empty() { "" } else { "\n" }));
        }
        let when = if e.all_day { "all day".to_string() } else { format!("{}–{}", &e.start[11..16], &e.end[11..16]) };
        let mut line = format!("- {when} **{}**", e.title);
        if let Some(t) = &e.task {
            line.push_str(&format!(" (time block for [[{}]])", t.title));
        }
        if let Some(c) = &e.client {
            line.push_str(&format!(" · {c}"));
        }
        if let Some(l) = &e.location {
            line.push_str(&format!(" · {l}"));
        }
        if let Some(m) = &e.meet_url {
            line.push_str(&format!(" · Meet {m}"));
        }
        if !e.attendees.is_empty() {
            line.push_str(&format!(" · {} attendees", e.attendees.len()));
        }
        if let Some(n) = &e.meeting_note {
            line.push_str(&format!(" · notes [[{n}]]"));
        }
        out.push_str(&line);
        out.push('\n');
    }
    if out.is_empty() {
        out.push_str("No events in this range.\n");
    }
    out
}

pub fn plan_markdown(p: &Plan) -> String {
    let mut out = format!("Plan from {} for {} day(s): {} blocks, {:.1} h of {:.1} h free.\n\n", p.from, p.days, p.blocks.len(), p.planned_minutes as f64 / 60.0, p.free_minutes as f64 / 60.0);
    for b in &p.blocks {
        let part = if b.parts > 1 { format!(" ({}/{})", b.part, b.parts) } else { String::new() };
        out.push_str(&format!("- {} {}–{} {}{part} — {}{}\n", &b.start[..10], &b.start[11..], &b.end[11..], b.title, b.reason, if b.late { " · LATE" } else { "" }));
    }
    if !p.skipped.is_empty() {
        out.push_str("\nNot scheduled:\n");
        for s in &p.skipped {
            out.push_str(&format!("- {}: {}\n", s.title, s.reason));
        }
    }
    out
}

/// Run a calendar tool. `Ok(None)` when the name is not one of ours.
pub fn call(vault: &Vault, name: &str, arguments: &Value, agent: Option<&str>) -> CoreResult<Option<(Value, Option<ActionView>)>> {
    let now = chrono::Local::now().naive_local();
    let a: RangeArgs = if matches!(name, "list_events" | "get_free_slots" | "propose_schedule") {
        serde_json::from_value(if arguments.is_null() { json!({}) } else { arguments.clone() }).map_err(|e| CoreError::Invalid(e.to_string()))?
    } else {
        RangeArgs::default()
    };
    let out = match name {
        "list_events" => {
            let from = day_of(a.from.as_deref(), now)?;
            let to = from + Duration::days(a.days.unwrap_or(7).clamp(1, 31) as i64 - 1);
            let events: Vec<CalEvent> = vault
                .calendar_events(from, to)?
                .into_iter()
                .filter(|e| a.calendar.as_ref().is_none_or(|c| e.calendar.as_deref() == Some(c.as_str())))
                .filter(|e| a.client.as_ref().is_none_or(|c| e.client.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(c))))
                .collect();
            (json!({ "from": from.to_string(), "to": to.to_string(), "events": events, "markdown": agenda_markdown(&events) }), None)
        }
        "get_free_slots" => {
            let from = day_of(a.from.as_deref(), now)?;
            let min = a.min_minutes.unwrap_or(30);
            let slots: Vec<Value> = vault
                .free_slots_between(from, a.days.unwrap_or(7), now)?
                .into_iter()
                .filter(|s| s.minutes() >= min)
                .map(|s| json!({ "start": s.start.format("%Y-%m-%dT%H:%M").to_string(), "end": s.end.format("%Y-%m-%dT%H:%M").to_string(), "minutes": s.minutes() }))
                .collect();
            let cfg = vault.calendar_config()?;
            (json!({ "slots": slots, "working_hours": cfg.working_hours, "buffer_minutes": cfg.buffer_minutes }), None)
        }
        "propose_schedule" => {
            let from = day_of(a.from.as_deref(), now)?;
            let plan = vault.propose_schedule(from, a.days.unwrap_or(1), a.client.as_deref(), now)?;
            let md = plan_markdown(&plan);
            (json!({ "plan": plan, "markdown": md, "apply": "schedule_task {task: task_id, start, minutes} per block" }), None)
        }
        "schedule_task" => {
            let s: ScheduleArgs = serde_json::from_value(arguments.clone()).map_err(|e| CoreError::Invalid(e.to_string()))?;
            if s.dry_run {
                let task = vault.index.resolve(&s.task)?.ok_or_else(|| CoreError::NotFound(s.task.clone()))?;
                let len = s.minutes.or(task.duration_minutes).unwrap_or(60);
                let start = match &s.start {
                    Some(x) => parse_local(x).ok_or_else(|| CoreError::Invalid(format!("start `{x}` must be YYYY-MM-DDTHH:MM")))?,
                    None => vault
                        .free_slots_between(now.date(), 14, now)?
                        .into_iter()
                        .find(|x| x.minutes() >= len as i64)
                        .map(|x| x.start)
                        .ok_or_else(|| CoreError::Invalid(format!("no free slot of {len} min in the next two weeks")))?,
                };
                let end = start + Duration::minutes(len as i64);
                (json!({ "dry_run": true, "task": task, "start": start.format("%Y-%m-%dT%H:%M").to_string(), "end": end.format("%Y-%m-%dT%H:%M").to_string(), "minutes": len }), None)
            } else {
                let ((path, summary), action) = vault.agent_write("schedule_task", agent, || {
                    let (p, s2) = vault.schedule_task(&s.task, s.start.as_deref(), s.minutes, now)?;
                    Ok(((p, s2.clone()), s2))
                })?;
                let _ = vault.refresh_calendar_queue(now);
                let node = vault.index.resolve(&path)?;
                (json!({ "path": path, "summary": summary, "event": node }), action)
            }
        }
        _ => return Ok(None),
    };
    Ok(Some(out))
}

/// Apply a list of blocks as one logged (undoable) action.
pub fn apply_plan(vault: &Vault, blocks: &[BlockInput], agent: Option<&str>) -> CoreResult<(Vec<String>, Option<ActionView>)> {
    let ((paths, _), action) = vault.agent_write("schedule", agent, || {
        let (p, s) = vault.apply_schedule(blocks)?;
        Ok(((p, s.clone()), s))
    })?;
    let _ = vault.refresh_calendar_queue(chrono::Local::now().naive_local());
    Ok((paths, action))
}

/// The calendar part of `get_schema`.
pub fn schema() -> Value {
    json!({
        "events": "type: event notes, one per event, under calendar/<yyyy>/<mm>/. Frontmatter: start, end (YYYY-MM-DDTHH:MM local; all-day: YYYY-MM-DD with all_day: true, end = last day), time_zone, location, meet_url, attendees [{email, name, response, organizer}], reminders ([\"popup 10\"] or absent = calendar default), recurrence ([RRULE:…]), recurring_event_id, color (Google colorId 1–11), free (true = does not block time), client, task (time blocks), meeting_note, gcal_event_id, gcal_account, gcal_calendar. The body below the title heading is the description.",
        "sync": "Two-way with Google Calendar every few minutes and when the app gets focus. Edits to these fields in the note are pushed; a field changed on both sides keeps Google's value. Deleting the note deletes the event. Notes without gcal_account are local only.",
        "time_blocks": "A time block is an event note with `task`; the task's gcal_event_id points at it. Create them with schedule_task (or propose_schedule first).",
        "meetings": "type: meeting notes link to their event (gcal_event_id, event). Each `- [ ] item` becomes a task of the meeting's client with source_meeting and a link back (in the desktop app, on save).",
        "settings": ".unboundslate/calendar.json: working_hours {start, end, days}, buffer_minutes, min/max_block_minutes, domains {domain: client}; client notes may list `domains` too.",
        "tools": NAMES
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_run_on_the_demo_vault() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let (r, _) = call(&v, "list_events", &json!({"from": "2026-11-25", "days": 2}), None).unwrap().unwrap();
        assert!(r["events"].as_array().unwrap().len() >= 3, "{r}");
        assert!(r["markdown"].as_str().unwrap().contains("## Wednesday 25 November 2026"), "{}", r["markdown"]);
        let (r, _) = call(&v, "propose_schedule", &json!({"from": "2099-03-02", "days": 1}), None).unwrap().unwrap();
        assert!(r["markdown"].as_str().unwrap().starts_with("Plan from 2099-03-02"), "{r}");
        let (r, _) = call(&v, "get_free_slots", &json!({"from": "2099-03-02", "days": 1}), None).unwrap().unwrap();
        assert_eq!(r["slots"].as_array().unwrap().len(), 1, "{r}");
        let (dry, a) = call(&v, "schedule_task", &json!({"task": "Latency test plan", "start": "2099-03-02T10:00", "dry_run": true}), None).unwrap().unwrap();
        assert!(a.is_none() && dry["dry_run"] == true);
        let (r, action) = call(&v, "schedule_task", &json!({"task": "Latency test plan", "start": "2099-03-02T10:00", "minutes": 45}), Some("claude-code")).unwrap().unwrap();
        assert!(r["path"].as_str().unwrap().starts_with("calendar/2099/03/"), "{r}");
        let action = action.expect("logged");
        assert_eq!(action.tool, "schedule_task");
        v.undo_agent_action(&action.id, false).unwrap();
        assert!(call(&v, "nope", &json!({}), None).unwrap().is_none());
    }
}
