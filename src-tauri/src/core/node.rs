//! The unified node model ("Everything is a Node").
//!
//! A node is a CommonMark file with a strictly typed YAML frontmatter block.
//! Unknown frontmatter keys are preserved in `extra` so that round-tripping a
//! file never loses data written by other tools (Obsidian plugins, scripts, agents).

use std::collections::BTreeMap;
use std::fmt;
use std::str::FromStr;

use chrono::{NaiveDate, NaiveDateTime};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use super::error::{CoreError, CoreResult};

/// Kind of a node. Serialized in lowercase snake case (`type: task`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum NodeType {
    #[default]
    Note,
    Task,
    Epic,
    Story,
    Project,
    Client,
    Meeting,
    Canvas,
    Pdf,
    Highlight,
    Event,
    /// Any other type string is kept verbatim so foreign vaults stay lossless.
    #[serde(untagged)]
    Other(String),
}

impl NodeType {
    pub fn as_str(&self) -> &str {
        match self {
            NodeType::Note => "note",
            NodeType::Task => "task",
            NodeType::Epic => "epic",
            NodeType::Story => "story",
            NodeType::Project => "project",
            NodeType::Client => "client",
            NodeType::Meeting => "meeting",
            NodeType::Canvas => "canvas",
            NodeType::Pdf => "pdf",
            NodeType::Highlight => "highlight",
            NodeType::Event => "event",
            NodeType::Other(s) => s.as_str(),
        }
    }

    /// Whether the node participates in the task engine (Kanban, Gantt, ...).
    pub fn is_actionable(&self) -> bool {
        matches!(self, NodeType::Task | NodeType::Epic | NodeType::Story)
    }
}

impl FromStr for NodeType {
    type Err = std::convert::Infallible;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Ok(match s.trim().to_ascii_lowercase().as_str() {
            "note" => NodeType::Note,
            "task" => NodeType::Task,
            "epic" => NodeType::Epic,
            "story" => NodeType::Story,
            "project" => NodeType::Project,
            "client" => NodeType::Client,
            "meeting" => NodeType::Meeting,
            "canvas" => NodeType::Canvas,
            "pdf" => NodeType::Pdf,
            "highlight" => NodeType::Highlight,
            "event" => NodeType::Event,
            other => NodeType::Other(other.to_string()),
        })
    }
}

impl fmt::Display for NodeType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// A due date: either a calendar day (`2026-11-25`) or a local date-time
/// (`2026-11-25T10:00`). Stored as an ISO-8601 string in YAML.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum DueDate {
    Date(NaiveDate),
    DateTime(NaiveDateTime),
}

impl DueDate {
    pub fn date(&self) -> NaiveDate {
        match self {
            DueDate::Date(d) => *d,
            DueDate::DateTime(dt) => dt.date(),
        }
    }
}

impl FromStr for DueDate {
    type Err = CoreError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let s = s.trim();
        if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
            return Ok(DueDate::Date(d));
        }
        for fmt in ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"] {
            if let Ok(dt) = NaiveDateTime::parse_from_str(s, fmt) {
                return Ok(DueDate::DateTime(dt));
            }
        }
        Err(CoreError::InvalidFrontmatter(format!(
            "due_date `{s}` is not ISO-8601 (expected YYYY-MM-DD or YYYY-MM-DDTHH:MM)"
        )))
    }
}

impl fmt::Display for DueDate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DueDate::Date(d) => write!(f, "{}", d.format("%Y-%m-%d")),
            DueDate::DateTime(dt) => write!(f, "{}", dt.format("%Y-%m-%dT%H:%M")),
        }
    }
}

impl Serialize for DueDate {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

impl<'de> Deserialize<'de> for DueDate {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(d)?;
        raw.parse().map_err(serde::de::Error::custom)
    }
}

/// A typed, directed relation between two nodes (`blocks`, `parent`, `related`, ...).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Relation {
    #[serde(rename = "type")]
    pub kind: String,
    /// Target as a node id, a title or a `[[wikilink]]`.
    pub target: String,
}

impl Relation {
    pub fn new(kind: impl Into<String>, target: impl Into<String>) -> Self {
        Self { kind: kind.into(), target: target.into() }
    }

    /// Target without surrounding `[[...]]`.
    pub fn target_name(&self) -> &str {
        self.target.trim().trim_start_matches("[[").trim_end_matches("]]")
    }
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Strictly typed YAML frontmatter shared by every Markdown node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct Frontmatter {
    pub id: String,
    pub title: String,
    #[serde(rename = "type", default)]
    pub node_type: NodeType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority_score: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due_date: Option<DueDate>,
    /// Planned start (Gantt). Optional; without it work starts when blockers end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_date: Option<DueDate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_minutes: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gcal_event_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub github_issue_url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub relations: Vec<Relation>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub block_ids: Vec<String>,
    /// Marks files that were generated by the demo workspace.
    #[serde(default, skip_serializing_if = "is_false")]
    pub demo: bool,
    /// Every other key, preserved verbatim and in order.
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_yaml::Value>,
}

impl Frontmatter {
    pub fn new(title: impl Into<String>, node_type: NodeType) -> Self {
        Self {
            id: new_node_id(),
            title: title.into(),
            node_type,
            ..Default::default()
        }
    }

    /// Validate invariants that serde cannot express.
    pub fn validate(&self) -> CoreResult<()> {
        if self.id.trim().is_empty() {
            return Err(CoreError::InvalidFrontmatter("`id` must not be empty".into()));
        }
        if self.title.trim().is_empty() {
            return Err(CoreError::InvalidFrontmatter("`title` must not be empty".into()));
        }
        if let Some(p) = self.priority_score {
            if !p.is_finite() || !(0.0..=100.0).contains(&p) {
                return Err(CoreError::InvalidFrontmatter(format!(
                    "`priority_score` must be between 0 and 100, got {p}"
                )));
            }
        }
        if let Some(url) = &self.github_issue_url {
            if !url.starts_with("https://github.com/") {
                return Err(CoreError::InvalidFrontmatter(format!(
                    "`github_issue_url` must be a https://github.com/ URL, got `{url}`"
                )));
            }
        }
        Ok(())
    }

    /// Normalized tags (without a leading `#`, lowercase).
    pub fn normalized_tags(&self) -> Vec<String> {
        let mut tags: Vec<String> = self
            .tags
            .iter()
            .map(|t| t.trim().trim_start_matches('#').to_lowercase())
            .filter(|t| !t.is_empty())
            .collect();
        tags.sort();
        tags.dedup();
        tags
    }

    pub fn is_done(&self) -> bool {
        matches!(
            self.status.as_deref().map(str::to_ascii_lowercase).as_deref(),
            Some("done") | Some("closed") | Some("cancelled") | Some("canceled")
        )
    }
}

/// Generate a short, sortable-enough, collision-resistant node id.
pub fn new_node_id() -> String {
    let uuid = uuid::Uuid::new_v4().simple().to_string();
    format!("n-{}", &uuid[..12])
}

/// A parsed Markdown node: frontmatter + body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub frontmatter: Frontmatter,
    pub body: String,
}

impl Node {
    pub fn new(frontmatter: Frontmatter, body: impl Into<String>) -> Self {
        Self { frontmatter, body: body.into() }
    }
}
