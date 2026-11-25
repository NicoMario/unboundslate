//! Time blocks for one day. Two sources:
//!
//! * event notes (`type: event` with `start` / `end`, one file per event),
//!   written by the Google Calendar sync, by drag and drop on the Calendar
//!   screen and by agents (see `gcal/store.rs`);
//! * the older per-day `blocks` frontmatter list of a `type: event` note:
//!
//! ```yaml
//! blocks:
//! - start: 2026-11-25T09:00
//!   end: 2026-11-25T12:00
//!   task: task-gh-142        # node reference (id, path or title), optional
//!   title: Deep work         # optional label when there is no task
//!   gcal_event_id: abc123    # optional
//! ```

use chrono::{NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};

use super::index::{NodeFilter, NodeSummary};
use super::{CoreResult, Vault};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TimeBlock {
    /// Local time, `YYYY-MM-DDTHH:MM`.
    pub start: String,
    pub end: String,
    pub minutes: i64,
    pub title: String,
    /// The resolved task node, when the block points at one.
    pub task: Option<NodeSummary>,
    pub gcal_event_id: Option<String>,
    /// Id of the event node that holds this block.
    pub source_id: String,
    /// `block` (for a task), `event` (a calendar event) or `legacy` (a `blocks:` entry).
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub location: Option<String>,
    #[serde(default)]
    pub meet_url: Option<String>,
}

fn parse_local(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim();
    ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"]
        .iter()
        .find_map(|f| NaiveDateTime::parse_from_str(s, f).ok())
        .or_else(|| chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.naive_local()))
}

/// All timed blocks and events that start on `date`, sorted by start time.
/// All-day events are left out (the Calendar screen shows them separately).
pub fn blocks_for(vault: &Vault, date: NaiveDate) -> CoreResult<Vec<TimeBlock>> {
    let mut out = legacy_blocks_for(vault, date)?;
    for e in vault.calendar_events(date, date)? {
        if e.all_day || e.kind == "legacy" || e.free || !e.start.starts_with(&date.format("%Y-%m-%d").to_string()) {
            continue;
        }
        out.push(TimeBlock {
            start: e.start,
            end: e.end,
            minutes: e.minutes,
            title: e.title,
            task: e.task,
            gcal_event_id: e.gcal_event_id,
            source_id: e.id,
            kind: e.kind,
            location: e.location,
            meet_url: e.meet_url,
        });
    }
    out.sort_by(|a, b| a.start.cmp(&b.start));
    Ok(out)
}

/// Entries of the per-day `blocks:` lists that start on `date`.
pub fn legacy_blocks_for(vault: &Vault, date: NaiveDate) -> CoreResult<Vec<TimeBlock>> {
    let events = vault.index.list_all(&NodeFilter { node_type: Some("event".into()), ..Default::default() })?; // --- performance --- no row cap
    let mut out = Vec::new();
    for ev in events {
        let Some(fm) = vault.index.frontmatter_json(&ev.id)? else { continue };
        let Some(blocks) = fm.get("blocks").and_then(|b| b.as_array()) else { continue };
        for b in blocks {
            let field = |k: &str| b.get(k).and_then(|v| v.as_str()).map(str::to_string);
            let (Some(start), Some(end)) = (field("start").as_deref().and_then(parse_local), field("end").as_deref().and_then(parse_local)) else {
                continue;
            };
            if start.date() != date || end <= start {
                continue;
            }
            let task = match field("task") {
                Some(r) => vault.index.resolve(&r)?,
                None => None,
            };
            let title = field("title")
                .or_else(|| task.as_ref().map(|t| t.title.clone()))
                .unwrap_or_else(|| "Time block".into());
            out.push(TimeBlock {
                start: start.format("%Y-%m-%dT%H:%M").to_string(),
                end: end.format("%Y-%m-%dT%H:%M").to_string(),
                minutes: (end - start).num_minutes(),
                title,
                task,
                gcal_event_id: field("gcal_event_id"),
                source_id: ev.id.clone(),
                kind: "legacy".into(),
                location: None,
                meet_url: None,
            });
        }
    }
    out.sort_by(|a, b| a.start.cmp(&b.start));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_resolve_tasks_and_filter_by_day() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("t.md"), "---\nid: t1\ntitle: Webhook pipeline\ntype: task\nclient: Acme\n---\n").unwrap();
        std::fs::write(
            root.join("day.md"),
            "---\nid: d1\ntitle: Day\ntype: event\nblocks:\n- start: 2026-11-25T13:00\n  end: 2026-11-25T14:30\n  title: Review\n- start: 2026-11-25T09:00\n  end: 2026-11-25T12:00\n  task: Webhook pipeline\n- start: 2026-11-26T09:00\n  end: 2026-11-26T10:00\n  title: Tomorrow\n- start: bad\n  end: 2026-11-25T10:00\n---\n",
        )
        .unwrap();
        let v = Vault::open_ephemeral(root).unwrap();
        v.full_scan().unwrap();
        let day = NaiveDate::from_ymd_opt(2026, 11, 25).unwrap();
        let blocks = blocks_for(&v, day).unwrap();
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].start, "2026-11-25T09:00");
        assert_eq!(blocks[0].minutes, 180);
        assert_eq!(blocks[0].task.as_ref().map(|t| t.id.as_str()), Some("t1"));
        assert_eq!(blocks[0].title, "Webhook pipeline");
        assert_eq!(blocks[1].title, "Review");
        assert!(blocks[1].task.is_none());
    }
}
