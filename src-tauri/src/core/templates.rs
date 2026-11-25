//! Page templates: notes with `type: template` whose body and frontmatter
//! contain placeholders. Creating a page from one fills them in.
//!
//! ```yaml
//! type: template
//! title: Meeting note
//! for: meeting                              # type of the new page
//! folder: clients/{{client_slug}}/meetings  # where it goes
//! ```
//!
//! Placeholders: `{{title}}`, `{{date}}`, `{{time}}`, `{{weekday}}`,
//! `{{tomorrow}}`, `{{week}}`, `{{client}}`, `{{client_slug}}`, `{{assignee}}`.

use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDateTime};
use serde_json::{Map, Value};

use super::agent::NoteInput;
use super::error::{CoreError, CoreResult};
use super::index::NodeSummary;
use super::vault::{slugify, Vault};

/// Values for the placeholders.
pub fn placeholders(title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> BTreeMap<&'static str, String> {
    let d = now.date();
    BTreeMap::from([
        ("title", title.to_string()),
        ("date", d.format("%Y-%m-%d").to_string()),
        ("time", now.format("%H:%M").to_string()),
        ("weekday", d.format("%A").to_string()),
        ("tomorrow", (d + chrono::Duration::days(1)).format("%Y-%m-%d").to_string()),
        ("week", format!("{}-W{:02}", d.iso_week().year(), d.iso_week().week())),
        ("client", client.unwrap_or("").to_string()),
        ("client_slug", client.map(slugify).unwrap_or_default()),
        ("assignee", assignee.unwrap_or("").to_string()),
    ])
}

pub fn fill(text: &str, values: &BTreeMap<&'static str, String>) -> String {
    let mut out = text.to_string();
    for (k, v) in values {
        out = out.replace(&format!("{{{{{k}}}}}"), v);
    }
    out
}

fn fill_json(v: &Value, values: &BTreeMap<&'static str, String>) -> Value {
    match v {
        Value::String(s) => Value::String(fill(s, values)),
        Value::Array(a) => Value::Array(a.iter().map(|x| fill_json(x, values)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), fill_json(x, values))).collect()),
        other => other.clone(),
    }
}

impl Vault {
    pub fn list_templates(&self) -> CoreResult<Vec<NodeSummary>> {
        Ok(self.index.markdown_with_frontmatter()?.into_iter().filter(|(s, _)| s.node_type == "template").map(|(s, _)| s).collect())
    }

    /// Create a page from a template. Returns the new page.
    pub fn create_from_template(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<NodeSummary> {
        let _guard = self.write_lock()?; // --- data safety ---
        let input = self.template_input(template, title, client, assignee, now)?;
        let (r, _) = self.write_note(&input)?;
        r.node.ok_or_else(|| CoreError::NotFound(template.to_string()))
    }

    // --- data safety ---
    /// The `write_note` input that `create_from_template` runs (dry runs
    /// pass it with `dry_run: true`).
    pub fn template_input(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<NoteInput> {
        let (summary, node) = self.read_node(template)?;
        if node.frontmatter.node_type.as_str() != "template" {
            return Err(CoreError::Invalid(format!("“{}” is not a template", summary.title)));
        }
        let title = if title.trim().is_empty() { node.frontmatter.title.clone() } else { title.trim().to_string() };
        // The title may itself use placeholders ("Weekly {{date}}"): fill it first.
        let title = fill(&title, &placeholders("", client, assignee, now));
        let values = placeholders(&title, client, assignee, now);
        let extra = &node.frontmatter.extra;
        let get = |k: &str| extra.get(k).and_then(|v| v.as_str()).map(|s| fill(s, &values));
        let kind = get("for").unwrap_or_else(|| "note".into());
        // A folder that needs the client is skipped when there is none (the type's default applies).
        let raw_folder = extra.get("folder").and_then(|v| v.as_str()).unwrap_or("");
        let folder = (!raw_folder.is_empty() && (client.is_some() || !raw_folder.contains("{{client")))
            .then(|| fill(raw_folder, &values).trim_matches('/').to_string())
            .filter(|f| !f.is_empty() && !f.contains("{{"));
        let mut fields = Map::new();
        for (k, v) in extra {
            if matches!(k.as_str(), "for" | "folder") {
                continue;
            }
            let json = serde_json::to_value(v)?;
            fields.insert(k.clone(), fill_json(&json, &values));
        }
        let fm = &node.frontmatter;
        let input = NoteInput {
            title: Some(title),
            node_type: Some(kind),
            folder,
            client: client.map(str::to_string).or_else(|| fm.client.clone()),
            project: fm.project.clone(),
            status: fm.status.clone(),
            tags: (!fm.tags.is_empty()).then(|| fm.tags.clone()),
            fields: Some(fields),
            body: Some(fill(&node.body, &values)),
            ..Default::default()
        };
        Ok(input)
    }

    /// The body of a template with its placeholders filled, to insert into
    /// an existing page (`/template`). A leading `# {{title}}` heading is
    /// left out: the page already has its title.
    pub fn template_body(&self, template: &str, title: &str, client: Option<&str>, assignee: Option<&str>, now: NaiveDateTime) -> CoreResult<String> {
        let (summary, node) = self.read_node(template)?;
        if node.frontmatter.node_type.as_str() != "template" {
            return Err(CoreError::Invalid(format!("“{}” is not a template", summary.title)));
        }
        let body = node.body.trim_start();
        let body = match body.split_once('\n') {
            Some((first, rest)) if first.starts_with("# ") && first.contains("{{title}}") => rest.trim_start_matches('\n'),
            None if body.starts_with("# ") && body.contains("{{title}}") => "",
            _ => body,
        };
        Ok(fill(body, &placeholders(title, client, assignee, now)).trim_end().to_string() + "\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meeting_template_fills_placeholders() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        assert!(v.list_templates().unwrap().iter().any(|t| t.title == "Meeting note"));
        let now = chrono::NaiveDate::from_ymd_opt(2026, 11, 25).unwrap().and_hms_opt(9, 30, 0).unwrap();
        let n = v.create_from_template("Meeting note", "Acme weekly {{date}}", Some("Acme Corp"), Some("Alex"), now).unwrap();
        assert_eq!(n.title, "Acme weekly 2026-11-25");
        assert_eq!(n.node_type, "meeting");
        assert!(n.path.starts_with("clients/acme-corp/meetings/"), "{}", n.path);
        let text = std::fs::read_to_string(dir.path().join(&n.path)).unwrap();
        assert!(text.contains("Wednesday 2026-11-25, 09:30"), "{text}");
        assert!(!text.contains("{{"), "{text}");
        assert!(v.create_from_template("Architecture Workshop", "x", None, None, now).is_err());

        // `/template` inserts the filled body into an open page, without the title heading.
        let body = v.template_body("Meeting note", "Kickoff", Some("Acme Corp"), None, now).unwrap();
        assert!(body.starts_with("Wednesday 2026-11-25, 09:30 · Acme Corp\n\n## Attendees"), "{body}");
        assert!(!body.contains("{{") && !body.contains("# Kickoff"), "{body}");
        assert!(v.template_body("Welcome", "x", None, None, now).is_err());
    }
}
