//! Meeting notes from calendar events (E4.3).
//!
//! Opening an event creates (once) a `type: meeting` note from the
//! "Meeting note" template with the attendees, the client (from attendee
//! e-mail domains) and the agenda from the event description; event and
//! note link to each other (`meeting_note` / `gcal_event_id` + `event`).
//!
//! Every `- [ ] item` in a meeting note becomes a task in the client's
//! board (`clients/<client>/tasks/`), with `source_meeting` and a link back
//! to the meeting. The extraction is idempotent: an item is matched to its
//! task by `meeting_item` (a slug of the text), so saving again creates
//! nothing new; ticking the box marks the task done.

use chrono::{NaiveDateTime, Timelike};
use serde_yaml::Value as Yaml;

use super::store::{extra_str, node_fields, span};
use crate::core::agent::replace_section;
use crate::core::error::{CoreError, CoreResult};
use crate::core::index::{NodeFilter, NodeSummary};
use crate::core::node::{DueDate, Frontmatter, Node, NodeType};
use crate::core::vault::{slugify, Vault};

/// Checkbox items outside code blocks: (checked, text).
pub fn checkbox_items(body: &str) -> Vec<(bool, String)> {
    let mut out = Vec::new();
    let mut fence = false;
    for line in body.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        let rest = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).or_else(|| t.strip_prefix("+ "));
        let Some(rest) = rest else { continue };
        let (checked, text) = if let Some(x) = rest.strip_prefix("[ ] ") {
            (false, x)
        } else if let Some(x) = rest.strip_prefix("[x] ").or_else(|| rest.strip_prefix("[X] ")) {
            (true, x)
        } else {
            continue;
        };
        let text = text.trim();
        if !text.is_empty() {
            out.push((checked, text.to_string()));
        }
    }
    out
}

/// Stable key of an item (survives whitespace and case changes).
pub fn item_key(text: &str) -> String {
    slugify(text)
}

/// Agenda lines from an event description (numbered list).
pub fn agenda_from(description: &str) -> String {
    let lines: Vec<String> = description
        .lines()
        .map(|l| l.trim().trim_start_matches(['-', '*', '•']).trim())
        .map(|l| {
            let digits = l.chars().take_while(|c| c.is_ascii_digit()).count();
            if digits > 0 && l[digits..].starts_with(['.', ')']) { l[digits + 1..].trim() } else { l }
        })
        .filter(|l| !l.is_empty() && !l.eq_ignore_ascii_case("agenda") && !l.eq_ignore_ascii_case("agenda:"))
        .map(str::to_string)
        .collect();
    if lines.is_empty() {
        return "1. ".into();
    }
    lines.iter().enumerate().map(|(i, l)| format!("{}. {l}", i + 1)).collect::<Vec<_>>().join("\n")
}

/// Put `text` as a paragraph before the first `## ` heading (or at the end).
fn insert_before_first_section(body: &str, text: &str) -> String {
    let lines: Vec<&str> = body.lines().collect();
    match lines.iter().position(|l| l.starts_with("## ")) {
        Some(i) => {
            let mut out = lines[..i].join("\n").trim_end().to_string();
            out.push_str(&format!("\n\n{text}\n\n"));
            out.push_str(&lines[i..].join("\n"));
            out.push('\n');
            out
        }
        None => format!("{}\n\n{text}\n", body.trim_end()),
    }
}

fn ys(s: &str) -> Yaml {
    Yaml::String(s.to_string())
}

impl Vault {
    /// Open the meeting note of an event, creating it from the template
    /// the first time. Returns the note and whether it was created.
    pub fn meeting_note_for(&self, event_ref: &str) -> CoreResult<(NodeSummary, bool)> {
        let (es, mut enode) = self.read_node(event_ref)?;
        if enode.frontmatter.node_type != NodeType::Event {
            return Err(CoreError::Invalid(format!("“{}” is not a calendar event", es.title)));
        }
        if let Some(r) = extra_str(&enode.frontmatter, "meeting_note") {
            if let Some(n) = self.index.resolve(&r)? {
                return Ok((n, false));
            }
        }
        let gid = enode.frontmatter.gcal_event_id.clone();
        if let Some(g) = &gid {
            let existing = self
                .index
                .list_all(&NodeFilter { node_type: Some("meeting".into()), ..Default::default() })? // --- performance --- no row cap
                .into_iter()
                .find(|n| n.gcal_event_id.as_deref() == Some(g.as_str()));
            if let Some(n) = existing {
                return Ok((n, false));
            }
        }
        let f = node_fields(&enode).ok_or_else(|| CoreError::Invalid(format!("“{}” has no start", es.title)))?;
        let (start, end) = span(&f).ok_or_else(|| CoreError::Invalid(format!("“{}” has no valid time", es.title)))?;
        let cfg = self.calendar_config()?;
        let emails: Vec<String> = f.attendees.iter().map(|a| a.email.clone()).collect();
        let account = extra_str(&enode.frontmatter, "gcal_account");
        let client = match enode.frontmatter.client.clone() {
            Some(c) => Some(c),
            None => self.client_for_attendees(&cfg, &emails, account.as_deref())?,
        };
        let date = start.format("%Y-%m-%d").to_string();
        let title = if f.title.contains(&date) { f.title.clone() } else { format!("{} {date}", f.title) };
        let template = self
            .list_templates()?
            .into_iter()
            .find(|t| t.id == "template-meeting" || t.title.eq_ignore_ascii_case("Meeting note"));
        let at = if f.all_day { start.with_hour(9).unwrap_or(start) } else { start };
        let created = match template {
            Some(t) => self.create_from_template(&t.id, &title, client.as_deref(), None, at)?,
            None => {
                let input = crate::core::agent::NoteInput {
                    title: Some(title.clone()),
                    node_type: Some("meeting".into()),
                    client: client.clone(),
                    body: Some(format!("# {title}\n\n## Attendees\n\n## Agenda\n\n## Notes\n\n## Action items\n\n- [ ] \n")),
                    ..Default::default()
                };
                self.write_note(&input)?.0.node.ok_or_else(|| CoreError::NotFound(title.clone()))?
            }
        };
        let (_, mut mnode) = self.read_node(&created.id)?;
        let fm = &mut mnode.frontmatter;
        fm.gcal_event_id = gid;
        fm.due_date = Some(if f.all_day { DueDate::Date(start.date()) } else { DueDate::DateTime(start) });
        if !f.all_day {
            fm.duration_minutes = Some((end - start).num_minutes().max(0) as u32);
        }
        if fm.project.is_none() {
            fm.project = enode.frontmatter.project.clone();
        }
        fm.extra.insert("event".into(), ys(&es.id));
        if !emails.is_empty() {
            fm.extra.insert("attendees".into(), Yaml::Sequence(emails.iter().map(|e| ys(e)).collect()));
        }
        let people: Vec<String> = f
            .attendees
            .iter()
            .map(|a| {
                let name = a.name.clone().map_or_else(|| a.email.clone(), |n| format!("{n} <{}>", a.email));
                match a.response.as_deref() {
                    Some("accepted") | None => format!("- {name}"),
                    Some("needsAction") => format!("- {name} (no answer)"),
                    Some(r) => format!("- {name} ({r})"),
                }
            })
            .collect();
        let mut body = mnode.body.clone();
        if !people.is_empty() {
            body = replace_section(&body, "Attendees", &people.join("\n"));
        }
        body = replace_section(&body, "Agenda", &agenda_from(&f.description));
        let mut links = vec![format!("Event: [[{}]]", es.title)];
        if let Some(u) = extra_str(&enode.frontmatter, "meet_url") {
            links.push(format!("Meet: {u}"));
        }
        if let Some(l) = &f.location {
            links.push(format!("Location: {l}"));
        }
        mnode.body = insert_before_first_section(&body, &links.join("  \n"));
        self.write_node(&created.path, &mnode)?;
        enode.frontmatter.extra.insert("meeting_note".into(), ys(&created.title));
        if enode.frontmatter.client.is_none() {
            enode.frontmatter.client = client;
        }
        self.write_node(&es.path, &enode)?;
        let n = self.index.get_summary(&created.id)?.ok_or_else(|| CoreError::NotFound(created.id.clone()))?;
        Ok((n, true))
    }

    /// Turn the checkbox items of a meeting note into tasks of its client
    /// (idempotent). Returns the paths of created or updated tasks.
    pub fn sync_meeting_tasks(&self, meeting_ref: &str, now: NaiveDateTime) -> CoreResult<Vec<String>> {
        let (ms, mnode) = self.read_node(meeting_ref)?;
        if mnode.frontmatter.node_type != NodeType::Meeting {
            return Ok(vec![]);
        }
        let items = checkbox_items(&mnode.body);
        if items.is_empty() {
            return Ok(vec![]);
        }
        let mut existing = std::collections::HashMap::new();
        for (s, fm) in self.index.markdown_with_frontmatter()? {
            if fm.get("source_meeting").and_then(|v| v.as_str()) == Some(ms.id.as_str()) {
                if let Some(k) = fm.get("meeting_item").and_then(|v| v.as_str()) {
                    existing.insert(k.to_string(), s);
                }
            }
        }
        let client = mnode.frontmatter.client.clone();
        let mut out = Vec::new();
        for (checked, text) in items {
            // `- [ ] [[Existing task]]` refers to a task that exists already.
            if text.starts_with("[[") && text.ends_with("]]") {
                continue;
            }
            let key = item_key(&text);
            if let Some(s) = existing.get(&key) {
                if checked && !crate::core::work::is_done(s.status.as_deref()) {
                    let (_, mut node) = self.read_node(&s.id)?;
                    node.frontmatter.status = Some("done".into());
                    self.write_node(&s.path, &node)?;
                    out.push(s.path.clone());
                }
                continue;
            }
            let cap = self.parse_capture(&text, client.as_deref(), now).ok();
            let title = cap.as_ref().map(|c| c.title.clone()).filter(|t| !t.trim().is_empty()).unwrap_or_else(|| text.clone());
            let mut fm = Frontmatter::new(title.clone(), NodeType::Task);
            fm.client = client.clone();
            fm.project = mnode.frontmatter.project.clone();
            fm.status = Some(if checked { "done" } else { "todo" }.into());
            if let Some(c) = &cap {
                fm.due_date = c.due_date.as_deref().and_then(|d| d.parse().ok());
                fm.duration_minutes = c.duration_minutes;
                fm.priority_score = c.priority_score;
                fm.tags = c.tags.clone();
            }
            fm.extra.insert("source_meeting".into(), ys(&ms.id));
            fm.extra.insert("meeting_item".into(), ys(&key));
            fm.extra.insert("meeting".into(), ys(&ms.title));
            let folder = match &client {
                Some(c) => format!("clients/{}/tasks", slugify(c)),
                None => "tasks".into(),
            };
            let rel = self.unique_path(&folder, &title, ".md")?;
            let body = format!("# {title}\n\nFrom the meeting [[{}]].\n", ms.title);
            self.write_node(&rel, &Node::new(fm, body))?;
            existing.insert(key, self.index.resolve(&rel)?.ok_or_else(|| CoreError::NotFound(rel.clone()))?);
            out.push(rel);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::super::store::{apply_fields, EventFields, NoteAttendee};
    use super::*;

    #[test]
    fn checkbox_parsing_skips_code_and_empty_items() {
        let body = "## Action items\n\n- [ ] Send the questionnaire\n- [x] Share the RFP\n- [ ] \n* [ ] Book a room\n```\n- [ ] not this\n```\n- plain\n";
        assert_eq!(
            checkbox_items(body),
            vec![(false, "Send the questionnaire".into()), (true, "Share the RFP".into()), (false, "Book a room".into())]
        );
        assert_eq!(agenda_from("Agenda:\n- Pilot scope\n2) Latency\n\n"), "1. Pilot scope\n2. Latency");
        assert_eq!(agenda_from(""), "1. ");
    }

    #[test]
    fn event_opens_a_meeting_note_and_items_become_client_tasks() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        std::fs::write(
            dir.path().join("clients/globex-retail/globex-retail.md"),
            "---\nid: client-globex\ntitle: Globex Retail\ntype: client\nclient: Globex Retail\ndomains: [globex.example]\n---\n# Globex Retail\n",
        )
        .unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let fields = EventFields {
            title: "Support agent review".into(),
            start: "2026-11-26T14:00".into(),
            end: "2026-11-26T14:45".into(),
            description: "Agenda:\n- Escalation rules\n- Pilot shops".into(),
            attendees: vec![
                NoteAttendee { email: "kim@globex.example".into(), name: Some("Kim Park".into()), response: Some("accepted".into()), ..Default::default() },
                NoteAttendee { email: "me@slatehouse.example".into(), organizer: true, ..Default::default() },
            ],
            ..Default::default()
        };
        let mut fm = Frontmatter::new("Support agent review", NodeType::Event);
        fm.gcal_event_id = Some("evglobex1".into());
        fm.extra.insert("gcal_account".into(), ys("me@slatehouse.example"));
        fm.extra.insert("meet_url".into(), ys("https://meet.google.com/xyz-abcd-efg"));
        let mut node = Node::new(fm, "");
        apply_fields(&mut node, &fields);
        v.write_node("calendar/2026/11/2026-11-26-support-agent-review.md", &node).unwrap();

        let (note, created) = v.meeting_note_for("Support agent review").unwrap();
        assert!(created);
        assert_eq!(note.node_type, "meeting");
        assert_eq!(note.client.as_deref(), Some("Globex Retail"), "client from the attendee domain");
        assert!(note.path.starts_with("clients/globex-retail/meetings/"), "{}", note.path);
        assert_eq!(note.gcal_event_id.as_deref(), Some("evglobex1"));
        let text = std::fs::read_to_string(dir.path().join(&note.path)).unwrap();
        for needle in ["Kim Park <kim@globex.example>", "1. Escalation rules", "2. Pilot shops", "Event: [[Support agent review]]", "Meet: https://meet.google.com/xyz-abcd-efg", "Thursday 2026-11-26, 14:00"] {
            assert!(text.contains(needle), "missing {needle}:\n{text}");
        }
        // Opening again returns the same note.
        let (again, created) = v.meeting_note_for("Support agent review").unwrap();
        assert!(!created);
        assert_eq!(again.id, note.id);

        // Action items → tasks in the client's board, once.
        let now = chrono::NaiveDate::from_ymd_opt(2026, 11, 26).unwrap().and_hms_opt(15, 0, 0).unwrap();
        assert!(text.lines().any(|line| line == "- [ ] "), "action item placeholder missing");
        let eol = crate::core::frontmatter::detect_eol(&text);
        let edited = text.replacen("- [ ] ", &format!("- [ ] Send escalation matrix fri 30m{eol}- [ ] Ask about pilot shops"), 1);
        std::fs::write(dir.path().join(&note.path), &edited).unwrap();
        v.index_file(&dir.path().join(&note.path)).unwrap();
        let made = v.sync_meeting_tasks(&note.id, now).unwrap();
        assert_eq!(made.len(), 2, "{made:?}");
        assert!(made.iter().all(|p| p.starts_with("clients/globex-retail/tasks/")), "{made:?}");
        let t = v.index.resolve("Send escalation matrix").unwrap().unwrap();
        assert_eq!(t.client.as_deref(), Some("Globex Retail"));
        assert_eq!(t.due_date.as_deref(), Some("2026-11-27"), "capture syntax is understood");
        assert_eq!(t.duration_minutes, Some(30));
        let body = std::fs::read_to_string(dir.path().join(&t.path)).unwrap();
        assert!(body.contains(&format!("[[{}]]", note.title)), "link back: {body}");
        assert!(v.sync_meeting_tasks(&note.id, now).unwrap().is_empty(), "idempotent");
        // Ticking the box marks the task done.
        std::fs::write(dir.path().join(&note.path), edited.replace("- [ ] Ask about pilot shops", "- [x] Ask about pilot shops")).unwrap();
        v.index_file(&dir.path().join(&note.path)).unwrap();
        assert_eq!(v.sync_meeting_tasks(&note.id, now).unwrap().len(), 1);
        assert_eq!(v.index.resolve("Ask about pilot shops").unwrap().unwrap().status.as_deref(), Some("done"));
    }
}
