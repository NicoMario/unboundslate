//! Markdown parsing: frontmatter split/serialize, wikilinks, embeds,
//! block ids, inline tags and checkbox tasks.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::node::{Frontmatter, Node, NodeType};

const FENCE: &str = "---";

/// Split a file into its raw YAML frontmatter and body.
/// Returns `(None, text)` when the file has no frontmatter block.
pub fn split_frontmatter(text: &str) -> (Option<&str>, &str) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = text.strip_prefix(FENCE) else {
        return (None, text);
    };
    let Some(rest) = rest.strip_prefix('\n').or_else(|| rest.strip_prefix("\r\n")) else {
        return (None, text);
    };
    // Empty frontmatter: "---\n---\n"
    if let Some(body) = rest.strip_prefix(FENCE) {
        let body = body.strip_prefix('\n').or_else(|| body.strip_prefix("\r\n")).unwrap_or(body);
        return (Some(""), body);
    }
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\n', '\r']);
        if trimmed == FENCE || trimmed == "..." {
            let yaml = &rest[..offset];
            let body = &rest[offset + line.len()..];
            return (Some(yaml), body);
        }
        offset += line.len();
    }
    (None, text)
}

/// Parse a Markdown node. Files without (or with partial) frontmatter get
/// sensible defaults derived from `fallback_title` so that foreign vaults can
/// be indexed without being rewritten.
pub fn parse_node(text: &str, fallback_title: &str) -> CoreResult<Node> {
    let (yaml, body) = split_frontmatter(text);
    let mut fm: Frontmatter = match yaml {
        Some(y) if !y.trim().is_empty() => {
            let mut value: serde_yaml::Value = serde_yaml::from_str(y)?;
            fill_missing_keys(&mut value, fallback_title);
            serde_yaml::from_value(value)?
        }
        _ => Frontmatter {
            id: derive_id(fallback_title),
            title: fallback_title.to_string(),
            node_type: NodeType::Note,
            ..Default::default()
        },
    };
    if fm.title.trim().is_empty() {
        fm.title = fallback_title.to_string();
    }
    fm.validate()?;
    Ok(Node { frontmatter: fm, body: body.to_string() })
}

fn fill_missing_keys(value: &mut serde_yaml::Value, fallback_title: &str) {
    if let serde_yaml::Value::Mapping(map) = value {
        let title_key = serde_yaml::Value::from("title");
        let id_key = serde_yaml::Value::from("id");
        if !map.contains_key(&title_key) {
            map.insert(title_key.clone(), fallback_title.into());
        }
        if !map.contains_key(&id_key) {
            let title = map
                .get(&title_key)
                .and_then(|v| v.as_str())
                .unwrap_or(fallback_title)
                .to_string();
            map.insert(id_key, derive_id(&title).into());
        }
        // Obsidian writes `tags: foo` as a scalar; normalize to a list.
        let tags_key = serde_yaml::Value::from("tags");
        if let Some(serde_yaml::Value::String(s)) = map.get(&tags_key).cloned() {
            let list: Vec<serde_yaml::Value> = s
                .split([',', ' '])
                .filter(|t| !t.is_empty())
                .map(|t| t.trim_start_matches('#').into())
                .collect();
            map.insert(tags_key, serde_yaml::Value::Sequence(list));
        }
    }
}

/// Deterministic id for files that carry no `id` yet (stable across re-indexes).
pub fn derive_id(seed: &str) -> String {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(seed.as_bytes());
    let hex: String = hash.iter().take(6).map(|b| format!("{b:02x}")).collect();
    format!("n-{hex}")
}

/// Serialize a node back to `---\n<yaml>---\n<body>`.
pub fn serialize_node(node: &Node) -> CoreResult<String> {
    node.frontmatter.validate()?;
    let yaml = serde_yaml::to_string(&node.frontmatter)?;
    let mut out = String::with_capacity(yaml.len() + node.body.len() + 8);
    out.push_str(FENCE);
    out.push('\n');
    out.push_str(&yaml);
    if !yaml.ends_with('\n') {
        out.push('\n');
    }
    out.push_str(FENCE);
    out.push('\n');
    out.push_str(&node.body);
    Ok(out)
}

/// A `[[wikilink]]` or `![[embed]]` found in a body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WikiLink {
    /// Target page name / path / id (without heading or block part).
    pub target: String,
    pub heading: Option<String>,
    pub block_id: Option<String>,
    pub alias: Option<String>,
    /// `true` for `![[...]]` transclusions.
    pub embed: bool,
    /// 1-based line number.
    pub line: usize,
}

/// A paragraph / list item / block that carries a `^block-id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Block {
    pub id: String,
    /// Block text without the trailing `^id` marker.
    pub text: String,
    pub line: usize,
}

/// A `- [ ]` / `- [x]` checkbox inside a body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Checkbox {
    pub text: String,
    pub done: bool,
    pub line: usize,
}

static WIKILINK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(!?)\[\[([^\[\]\n]+?)\]\]").expect("valid regex"));
static BLOCK_ID_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?:^|\s)\^([A-Za-z0-9][A-Za-z0-9-]*)\s*$").expect("valid regex"));
static TAG_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?:^|[\s(])#([A-Za-z][A-Za-z0-9_/-]*)").expect("valid regex")
});
static CHECKBOX_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^\s*[-*+]\s+\[([ xX])\]\s+(.+)$").expect("valid regex"));

/// Lines of the body that are not inside fenced code blocks, with 1-based numbers.
fn prose_lines(body: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut in_fence = false;
    let mut fence_marker = String::new();
    body.lines().enumerate().filter_map(move |(i, line)| {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let marker = &trimmed[..3];
            if !in_fence {
                in_fence = true;
                fence_marker = marker.to_string();
                return None;
            } else if marker == fence_marker {
                in_fence = false;
                return None;
            }
        }
        if in_fence {
            None
        } else {
            Some((i + 1, line))
        }
    })
}

/// Remove inline code spans so that `[[x]]` inside backticks is ignored.
fn strip_inline_code(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut in_code = false;
    for ch in line.chars() {
        if ch == '`' {
            in_code = !in_code;
            out.push(' ');
        } else if in_code {
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    out
}

pub fn extract_wikilinks(body: &str) -> Vec<WikiLink> {
    let mut links = Vec::new();
    for (line_no, line) in prose_lines(body) {
        let line = strip_inline_code(line);
        for cap in WIKILINK_RE.captures_iter(&line) {
            let embed = &cap[1] == "!";
            let inner = cap[2].trim();
            let (target_part, alias) = match inner.split_once('|') {
                Some((t, a)) => (t.trim(), Some(a.trim().to_string())),
                None => (inner, None),
            };
            let (target, heading, block_id) = match target_part.split_once('#') {
                Some((t, rest)) => {
                    if let Some(b) = rest.strip_prefix('^') {
                        (t.trim(), None, Some(b.trim().to_string()))
                    } else {
                        (t.trim(), Some(rest.trim().to_string()), None)
                    }
                }
                None => (target_part, None, None),
            };
            links.push(WikiLink {
                target: target.to_string(),
                heading,
                block_id,
                alias,
                embed,
                line: line_no,
            });
        }
    }
    links
}

pub fn extract_blocks(body: &str) -> Vec<Block> {
    let mut blocks = Vec::new();
    for (line_no, line) in prose_lines(body) {
        if let Some(cap) = BLOCK_ID_RE.captures(line) {
            let id = cap[1].to_string();
            let m = cap.get(0).expect("whole match");
            let text = line[..m.start()].trim().to_string();
            blocks.push(Block { id, text, line: line_no });
        }
    }
    blocks
}

pub fn extract_inline_tags(body: &str) -> Vec<String> {
    let mut tags: Vec<String> = Vec::new();
    for (_, line) in prose_lines(body) {
        let trimmed = line.trim_start();
        // A Markdown heading starts with `# `; that is not a tag.
        let line = strip_inline_code(line);
        for cap in TAG_RE.captures_iter(&line) {
            if trimmed.starts_with('#') && trimmed.chars().nth(1) == Some(' ') && cap.get(0).map(|m| m.start()) == Some(0) {
                continue;
            }
            tags.push(cap[1].to_lowercase());
        }
    }
    tags.sort();
    tags.dedup();
    tags
}

pub fn extract_checkboxes(body: &str) -> Vec<Checkbox> {
    prose_lines(body)
        .filter_map(|(line_no, line)| {
            CHECKBOX_RE.captures(line).map(|cap| Checkbox {
                done: &cap[1] != " ",
                text: cap[2].trim().to_string(),
                line: line_no,
            })
        })
        .collect()
}

/// Plain text used for full-text and semantic indexing.
pub fn plain_text(body: &str) -> String {
    use pulldown_cmark::{Event, Parser, TagEnd};
    let mut out = String::with_capacity(body.len());
    for event in Parser::new(body) {
        match event {
            Event::Text(t) | Event::Code(t) => out.push_str(&t),
            Event::SoftBreak | Event::HardBreak => out.push(' '),
            Event::End(TagEnd::Paragraph | TagEnd::Heading(_) | TagEnd::Item | TagEnd::CodeBlock) => {
                out.push('\n')
            }
            _ => {}
        }
    }
    out
}

/// Return the section of `body` below a heading (until the next heading of
/// the same or higher level).
pub fn section_under_heading(body: &str, heading: &str) -> Option<String> {
    let mut level = 0usize;
    let mut collecting = false;
    let mut out = Vec::new();
    for line in body.lines() {
        let trimmed = line.trim_start();
        let hashes = trimmed.chars().take_while(|c| *c == '#').count();
        let is_heading = hashes > 0 && trimmed.chars().nth(hashes) == Some(' ');
        if is_heading {
            let text = trimmed[hashes..].trim();
            if collecting && hashes <= level {
                break;
            }
            if !collecting && text.eq_ignore_ascii_case(heading.trim()) {
                collecting = true;
                level = hashes;
                continue;
            }
        }
        if collecting {
            out.push(line);
        }
    }
    collecting.then(|| out.join("\n").trim().to_string())
}

/// Replace (or append) a `## <heading>` section in a body. Used by generators
/// such as the PDF highlight extractor and the canvas Mermaid exporter.
pub fn upsert_section(body: &str, heading: &str, content: &str) -> String {
    let marker = format!("## {heading}");
    let lines: Vec<&str> = body.lines().collect();
    let start = lines.iter().position(|l| l.trim() == marker);
    let new_section = format!("{marker}\n\n{}\n", content.trim_end());
    match start {
        Some(s) => {
            let end = lines[s + 1..]
                .iter()
                .position(|l| {
                    let t = l.trim_start();
                    (t.starts_with("## ") || t.starts_with("# ")) && !t.starts_with("###")
                })
                .map(|p| s + 1 + p)
                .unwrap_or(lines.len());
            let mut out = lines[..s].join("\n");
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&new_section);
            if end < lines.len() {
                out.push('\n');
                out.push_str(&lines[end..].join("\n"));
                out.push('\n');
            }
            out
        }
        None => {
            let mut out = body.trim_end().to_string();
            if !out.is_empty() {
                out.push_str("\n\n");
            }
            out.push_str(&new_section);
            out
        }
    }
}

pub fn ensure_valid_title(title: &str) -> CoreResult<()> {
    if title.trim().is_empty() {
        return Err(CoreError::Invalid("title must not be empty".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::node::{DueDate, Relation};

    const SAMPLE: &str = "---\nid: n-123\ntitle: Webhook pipeline\ntype: task\nclient: Acme Corp\nproject: Platform\nstatus: in_progress\npriority_score: 82.5\ndue_date: 2026-12-01T10:00\nduration_minutes: 90\ngcal_event_id: abc123\ngithub_issue_url: https://github.com/acme/platform/issues/142\ntags:\n- architecture\n- n8n\nrelations:\n- type: blocks\n  target: '[[Deploy API]]'\nblock_ids:\n- req-1\ncustom_field: keep me\n---\n# Webhook pipeline\n\nSee [[Architecture Workshop#Data Flow|the workshop]] and ![[Spec#^req-1]].\n\nIngest events from n8n. ^req-1\n\n- [ ] Write tests\n- [x] Draft schema\n\n```\n[[not a link]] #notatag\n```\n";

    #[test]
    fn frontmatter_round_trip_is_lossless() {
        let node = parse_node(SAMPLE, "fallback").unwrap();
        let fm = &node.frontmatter;
        assert_eq!(fm.id, "n-123");
        assert_eq!(fm.node_type, NodeType::Task);
        assert_eq!(fm.client.as_deref(), Some("Acme Corp"));
        assert_eq!(fm.priority_score, Some(82.5));
        assert_eq!(fm.duration_minutes, Some(90));
        assert!(matches!(fm.due_date, Some(DueDate::DateTime(_))));
        assert_eq!(fm.relations, vec![Relation::new("blocks", "[[Deploy API]]")]);
        assert_eq!(fm.extra.get("custom_field").and_then(|v| v.as_str()), Some("keep me"));

        let written = serialize_node(&node).unwrap();
        let reparsed = parse_node(&written, "fallback").unwrap();
        assert_eq!(node, reparsed);
        // A second serialization is byte-identical (stable output).
        assert_eq!(written, serialize_node(&reparsed).unwrap());
    }

    #[test]
    fn file_without_frontmatter_gets_defaults() {
        let node = parse_node("# Hello\n\nworld", "Hello").unwrap();
        assert_eq!(node.frontmatter.title, "Hello");
        assert_eq!(node.frontmatter.node_type, NodeType::Note);
        assert_eq!(node.frontmatter.id, derive_id("Hello"));
        assert_eq!(node.body, "# Hello\n\nworld");
    }

    #[test]
    fn partial_frontmatter_and_scalar_tags() {
        let node = parse_node("---\ntags: alpha, beta\ntype: meeting\n---\nbody", "Weekly").unwrap();
        assert_eq!(node.frontmatter.title, "Weekly");
        assert_eq!(node.frontmatter.tags, vec!["alpha", "beta"]);
        assert_eq!(node.frontmatter.node_type, NodeType::Meeting);
    }

    #[test]
    fn unknown_type_is_preserved() {
        let node = parse_node("---\nid: x\ntitle: y\ntype: whiteboard_session\n---\n", "y").unwrap();
        assert_eq!(node.frontmatter.node_type, NodeType::Other("whiteboard_session".into()));
        let out = serialize_node(&node).unwrap();
        assert!(out.contains("type: whiteboard_session"));
    }

    #[test]
    fn invalid_values_are_rejected() {
        assert!(parse_node("---\nid: x\ntitle: y\npriority_score: 140\n---\n", "y").is_err());
        assert!(parse_node("---\nid: x\ntitle: y\ndue_date: next week\n---\n", "y").is_err());
        assert!(parse_node("---\nid: x\ntitle: y\nduration_minutes: -5\n---\n", "y").is_err());
        assert!(parse_node("---\nid: x\ntitle: y\ngithub_issue_url: http://evil.test/1\n---\n", "y").is_err());
    }

    #[test]
    fn wikilinks_embeds_and_code_are_handled() {
        let node = parse_node(SAMPLE, "x").unwrap();
        let links = extract_wikilinks(&node.body);
        assert_eq!(links.len(), 2);
        assert_eq!(links[0].target, "Architecture Workshop");
        assert_eq!(links[0].heading.as_deref(), Some("Data Flow"));
        assert_eq!(links[0].alias.as_deref(), Some("the workshop"));
        assert!(!links[0].embed);
        assert_eq!(links[1].target, "Spec");
        assert_eq!(links[1].block_id.as_deref(), Some("req-1"));
        assert!(links[1].embed);
        assert!(extract_wikilinks("`[[inline code]]`").is_empty());
    }

    #[test]
    fn blocks_tags_and_checkboxes() {
        let node = parse_node(SAMPLE, "x").unwrap();
        let blocks = extract_blocks(&node.body);
        assert_eq!(blocks, vec![Block { id: "req-1".into(), text: "Ingest events from n8n.".into(), line: 5 }]);
        assert!(extract_inline_tags(&node.body).is_empty(), "heading and code must not yield tags");
        assert_eq!(extract_inline_tags("Ship it #release and #Client/Acme"), vec!["client/acme", "release"]);
        let boxes = extract_checkboxes(&node.body);
        assert_eq!(boxes.len(), 2);
        assert!(!boxes[0].done && boxes[1].done);
    }

    #[test]
    fn sections_can_be_read_and_upserted() {
        let body = "# T\n\nintro\n\n## Data Flow\n\nA -> B\n\n### Detail\n\nx\n\n## Next\n\ny\n";
        assert_eq!(section_under_heading(body, "Data Flow").unwrap(), "A -> B\n\n### Detail\n\nx");
        let updated = upsert_section(body, "Data Flow", "C -> D");
        assert!(updated.contains("## Data Flow\n\nC -> D\n"));
        assert!(updated.contains("## Next\n\ny"));
        assert!(!updated.contains("A -> B"));
        let appended = upsert_section("# T\n", "Extracted Highlights & Annotations", "- one");
        assert!(appended.ends_with("## Extracted Highlights & Annotations\n\n- one\n"));
    }
}
