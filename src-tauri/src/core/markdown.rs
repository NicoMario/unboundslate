//! Markdown parsing: frontmatter split/serialize, wikilinks, embeds,
//! block ids, inline tags and checkbox tasks.
//!
//! Reading is lenient (see [`parse_note`]): every readable Markdown file
//! becomes a node, and what cannot be read is reported as a problem instead
//! of dropping the note. Writing an existing file goes through
//! [`render_node`], which changes only the bytes that really change.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_yaml::{Mapping, Value};

use super::error::{CoreError, CoreResult};
use super::frontmatter::{self, Change};
use super::node::{DueDate, Frontmatter, Node, NodeType};

const FENCE: &str = "---";

/// Byte layout of a Markdown file: BOM, raw frontmatter block and body.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Spans {
    /// Length of a leading UTF-8 BOM (0 or 3).
    pub bom: usize,
    /// Byte range of the YAML between the fences.
    pub yaml: Option<(usize, usize)>,
    pub body_start: usize,
    /// The file opens a frontmatter block that is never closed.
    pub unterminated: bool,
}

/// Where the frontmatter and the body of `text` are.
pub fn spans(text: &str) -> Spans {
    let bom = if text.starts_with('\u{feff}') { '\u{feff}'.len_utf8() } else { 0 };
    let none = Spans { bom, yaml: None, body_start: bom, unterminated: false };
    let t = &text[bom..];
    let Some(nl) = t.find('\n') else { return none };
    if t[..nl].trim_end_matches(['\r', ' ', '\t']) != FENCE {
        return none;
    }
    let yaml_start = bom + nl + 1;
    let mut off = yaml_start;
    for line in text[yaml_start..].split_inclusive('\n') {
        let c = line.trim_end_matches(['\n', '\r', ' ', '\t']);
        if c == FENCE || c == "..." {
            return Spans { bom, yaml: Some((yaml_start, off)), body_start: off + line.len(), unterminated: false };
        }
        off += line.len();
    }
    Spans { unterminated: true, ..none }
}

/// Split a file into its raw YAML frontmatter and body.
/// Returns `(None, text)` when the file has no frontmatter block.
pub fn split_frontmatter(text: &str) -> (Option<&str>, &str) {
    let sp = spans(text);
    (sp.yaml.map(|(a, b)| &text[a..b]), &text[sp.body_start..])
}

/// A note read leniently, with what could not be read.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedNote {
    pub node: Node,
    /// Human-readable reading problems (empty for a clean file).
    pub problems: Vec<String>,
    /// The file carries its own `id:`.
    pub explicit_id: bool,
}

/// File name without `.md` / `.markdown`: Obsidian's name of the note.
pub fn note_stem(rel_path: &str) -> String {
    let name = rel_path.rsplit('/').next().unwrap_or(rel_path);
    name.strip_suffix(".md").or_else(|| name.strip_suffix(".markdown")).unwrap_or(name).to_string()
}

/// Id of a file without `id:`: derived from its (normalised) path, so two
/// notes with the same name in different folders never collide.
pub fn path_id(rel_path: &str) -> String {
    derive_id(&format!("path:{}", link_key(rel_path)))
}

/// Read a Markdown file at vault-relative `rel_path`. Never fails.
pub fn parse_note(text: &str, rel_path: &str) -> ParsedNote {
    parse_with(text, &note_stem(rel_path), &path_id(rel_path))
}

/// Parse a Markdown node. Files without (or with partial) frontmatter get
/// sensible defaults derived from `fallback_title` so that foreign vaults can
/// be indexed without being rewritten. Lenient: see [`parse_note`].
pub fn parse_node(text: &str, fallback_title: &str) -> CoreResult<Node> {
    Ok(parse_with(text, fallback_title, &derive_id(fallback_title)).node)
}

const TYPED_KEYS: &[&str] = &[
    "id", "title", "type", "client", "project", "status", "priority_score", "due_date", "start_date",
    "duration_minutes", "gcal_event_id", "github_issue_url", "tags", "relations", "block_ids", "demo",
];

fn parse_with(text: &str, fallback_title: &str, fallback_id: &str) -> ParsedNote {
    let sp = spans(text);
    let mut problems = Vec::new();
    let mut map = match sp.yaml {
        Some((a, b)) => {
            let (m, p) = frontmatter::parse_lenient(&text[a..b]);
            problems.extend(p);
            m
        }
        None => {
            if sp.unterminated {
                problems.push("the frontmatter has no closing `---`; the whole file is read as text".into());
            }
            Mapping::new()
        }
    };
    coerce_typed(&mut map, &mut problems);
    let explicit_id = map.contains_key("id");
    if !map.contains_key("title") {
        map.insert("title".into(), fallback_title.into());
    }
    if !explicit_id {
        map.insert("id".into(), fallback_id.into());
    }
    let mut fm: Frontmatter = match serde_yaml::from_value(Value::Mapping(map.clone())) {
        Ok(fm) => fm,
        Err(e) => {
            problems.push(format!("frontmatter fields could not be read ({e}); only unknown keys are kept"));
            Frontmatter {
                id: map.get("id").and_then(Value::as_str).unwrap_or(fallback_id).to_string(),
                title: map.get("title").and_then(Value::as_str).unwrap_or(fallback_title).to_string(),
                node_type: NodeType::Note,
                extra: map
                    .iter()
                    .filter_map(|(k, v)| k.as_str().map(|k| (k.to_string(), v.clone())))
                    .filter(|(k, _)| !TYPED_KEYS.contains(&k.as_str()))
                    .collect(),
                ..Default::default()
            }
        }
    };
    if fm.title.trim().is_empty() {
        fm.title = fallback_title.to_string();
    }
    if fm.id.trim().is_empty() {
        fm.id = fallback_id.to_string();
    }
    ParsedNote { node: Node { frontmatter: fm, body: text[sp.body_start..].to_string() }, problems, explicit_id }
}

fn kind_of(v: &Value) -> &'static str {
    match v {
        Value::Null => "empty value",
        Value::Bool(_) => "yes/no value",
        Value::Number(_) => "number",
        Value::String(_) => "text",
        Value::Sequence(_) => "list",
        Value::Mapping(_) => "map",
        Value::Tagged(_) => "tagged value",
    }
}

fn scalar_text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

/// Bring the typed keys into the shape [`Frontmatter`] expects. A value that
/// does not fit is left out of the node (it stays in the file) and reported.
fn coerce_typed(map: &mut Mapping, problems: &mut Vec<String>) {
    fn ignore(map: &mut Mapping, problems: &mut Vec<String>, key: &str, why: String) {
        problems.push(format!("`{key}`: {why}; ignored (kept in the file)"));
        map.remove(key);
    }
    for key in ["id", "title", "type", "client", "project", "status", "gcal_event_id", "github_issue_url"] {
        let Some(v) = map.get(key).cloned() else { continue };
        match scalar_text(&v) {
            Some(s) if !s.trim().is_empty() => {
                map.insert(key.into(), Value::String(s));
            }
            Some(_) => {
                map.remove(key);
            }
            None if v.is_null() => {
                map.remove(key);
            }
            None => ignore(map, problems, key, format!("a {} where text is expected", kind_of(&v))),
        }
    }
    if let Some(url) = map.get("github_issue_url").and_then(Value::as_str).map(str::to_string) {
        if !url.starts_with("https://github.com/") {
            ignore(map, problems, "github_issue_url", format!("`{url}` is not a https://github.com/ URL"));
        }
    }
    if let Some(v) = map.get("priority_score").cloned() {
        let n = v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()));
        match n {
            Some(n) if n.is_finite() && (0.0..=100.0).contains(&n) => {
                map.insert("priority_score".into(), n.into());
            }
            _ if v.is_null() => {
                map.remove("priority_score");
            }
            _ => ignore(map, problems, "priority_score", format!("`{}` is not a number between 0 and 100", scalar_text(&v).unwrap_or_else(|| kind_of(&v).into()))),
        }
    }
    for key in ["due_date", "start_date"] {
        let Some(v) = map.get(key).cloned() else { continue };
        match scalar_text(&v) {
            Some(s) if s.trim().parse::<DueDate>().is_ok() => {
                map.insert(key.into(), Value::String(s.trim().to_string()));
            }
            Some(s) if s.trim().is_empty() => {
                map.remove(key);
            }
            None if v.is_null() => {
                map.remove(key);
            }
            other => ignore(map, problems, key, format!("`{}` is not a date (YYYY-MM-DD or YYYY-MM-DDTHH:MM)", other.unwrap_or_else(|| kind_of(&v).into()))),
        }
    }
    if let Some(v) = map.get("duration_minutes").cloned() {
        let n = match &v {
            Value::Number(n) => n.as_u64().or_else(|| n.as_f64().filter(|f| *f >= 0.0 && f.fract() == 0.0).map(|f| f as u64)),
            Value::String(s) => s.trim().parse::<u64>().ok(),
            _ => None,
        };
        match n.filter(|n| *n <= u32::MAX as u64) {
            Some(n) => {
                map.insert("duration_minutes".into(), n.into());
            }
            None if v.is_null() => {
                map.remove("duration_minutes");
            }
            None => ignore(map, problems, "duration_minutes", format!("`{}` is not a whole number of minutes", scalar_text(&v).unwrap_or_else(|| kind_of(&v).into()))),
        }
    }
    if let Some(v) = map.get("tags").cloned() {
        let clean = |s: &str| s.trim().trim_start_matches('#').to_string();
        match v {
            // Obsidian writes `tags: foo` as a scalar; normalize to a list.
            Value::String(s) => {
                let list: Vec<Value> = s.split([',', ' ']).map(clean).filter(|t| !t.is_empty()).map(Value::String).collect();
                map.insert("tags".into(), Value::Sequence(list));
            }
            Value::Number(_) | Value::Bool(_) => {
                map.insert("tags".into(), Value::Sequence(vec![Value::String(scalar_text(&v).unwrap_or_default())]));
            }
            Value::Sequence(items) => {
                let mut list = Vec::new();
                let mut skipped = false;
                for it in &items {
                    match scalar_text(it).map(|s| clean(&s)) {
                        Some(t) if !t.is_empty() => list.push(Value::String(t)),
                        Some(_) => {}
                        None if it.is_null() => {}
                        None => skipped = true,
                    }
                }
                if skipped {
                    problems.push("`tags`: some entries are not text; they are ignored (kept in the file)".into());
                }
                map.insert("tags".into(), Value::Sequence(list));
            }
            Value::Null => {
                map.remove("tags");
            }
            other => ignore(map, problems, "tags", format!("a {} where a list is expected", kind_of(&other))),
        }
    }
    if let Some(v) = map.get("relations").cloned() {
        match v {
            Value::Sequence(items) => {
                let mut list = Vec::new();
                for it in &items {
                    let get = |k: &str| it.get(k).and_then(scalar_text);
                    match (get("type"), get("target")) {
                        (Some(kind), Some(target)) => {
                            let mut m = Mapping::new();
                            m.insert("type".into(), Value::String(kind));
                            m.insert("target".into(), Value::String(target));
                            list.push(Value::Mapping(m));
                        }
                        _ => problems.push("`relations`: an entry without `type` and `target` is ignored (kept in the file)".into()),
                    }
                }
                map.insert("relations".into(), Value::Sequence(list));
            }
            Value::Null => {
                map.remove("relations");
            }
            other => ignore(map, problems, "relations", format!("a {} where a list of `type`/`target` entries is expected", kind_of(&other))),
        }
    }
    if let Some(v) = map.get("block_ids").cloned() {
        match v {
            Value::Sequence(items) if items.iter().all(|i| scalar_text(i).is_some()) => {
                let list = items.iter().filter_map(scalar_text).map(Value::String).collect();
                map.insert("block_ids".into(), Value::Sequence(list));
            }
            Value::Null => {
                map.remove("block_ids");
            }
            other => ignore(map, problems, "block_ids", format!("a {} where a list of ids is expected", kind_of(&other))),
        }
    }
    if let Some(v) = map.get("demo").cloned() {
        if !matches!(v, Value::Bool(_)) {
            if v.is_null() {
                map.remove("demo");
            } else {
                ignore(map, problems, "demo", format!("a {} where yes/no is expected", kind_of(&v)));
            }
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

/// Serialize a node back to `---\n<yaml>---\n<body>` (new files; existing
/// files are written with [`render_node`]).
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

// --- fidelity --- minimal-diff writes

/// The text to write for a node, and what had to be re-serialised.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Rendered {
    pub text: String,
    /// Remarks for the caller, e.g. a nested value that was re-serialised.
    pub notes: Vec<String>,
}

fn fm_mapping(fm: &Frontmatter) -> CoreResult<Mapping> {
    match serde_yaml::to_value(fm)? {
        Value::Mapping(m) => Ok(m),
        _ => Err(CoreError::Invalid("frontmatter is not a map".into())),
    }
}

/// Equal values, where `5` and `5.0` count as the same number.
fn values_match(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x == y || x.as_f64() == y.as_f64(),
        (Value::Sequence(x), Value::Sequence(y)) => x.len() == y.len() && x.iter().zip(y).all(|(a, b)| values_match(a, b)),
        (Value::Mapping(x), Value::Mapping(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| values_match(v, w))),
        _ => a == b,
    }
}

fn same_fields(a: &Mapping, b: &Mapping) -> bool {
    let strip = |m: &Mapping| -> Mapping { m.iter().filter(|(k, _)| k.as_str() != Some("id")).map(|(k, v)| (k.clone(), v.clone())).collect() };
    values_match(&Value::Mapping(strip(a)), &Value::Mapping(strip(b)))
}

/// Line ending of a body: `\r\n` only when every line ends that way.
fn body_eol(body: &str) -> Option<&'static str> {
    let crlf = body.matches("\r\n").count();
    let lf = body.matches('\n').count();
    if lf == 0 {
        None
    } else if crlf == lf {
        Some("\r\n")
    } else {
        Some("\n")
    }
}

/// Text to write for `node` at `rel_path`, given the file's current text.
///
/// For an existing file only what changed is written: a changed key
/// replaces its own lines, a new key is appended, the body is replaced only
/// when it differs. Ids are never injected, keys never reordered, comments,
/// quoting, the BOM and line endings stay. Without `original` (a new file)
/// the node is serialized in full.
pub fn render_node(original: Option<&str>, node: &Node, rel_path: &str) -> CoreResult<Rendered> {
    node.frontmatter.validate()?;
    let Some(orig) = original else {
        return Ok(Rendered { text: serialize_node(node)?, notes: Vec::new() });
    };
    let before = parse_note(orig, rel_path);
    let old = fm_mapping(&before.node.frontmatter)?;
    let new = fm_mapping(&node.frontmatter)?;
    let mut changes = Vec::new();
    for (k, v) in &new {
        let Some(key) = k.as_str() else { continue };
        if key == "id" {
            continue; // never injected or changed by a write
        }
        if !old.get(k).is_some_and(|o| values_match(o, v)) {
            changes.push(Change::Set(key.to_string(), v.clone()));
        }
    }
    for k in old.keys() {
        if let Some(key) = k.as_str().filter(|k| *k != "id" && !new.contains_key(*k)) {
            changes.push(Change::Remove(key.to_string()));
        }
    }
    let sp = spans(orig);
    let mut notes = Vec::new();
    let mut out = String::with_capacity(orig.len() + 64);
    out.push_str(&orig[..sp.bom]);
    let fm_end = sp.body_start.max(sp.bom);
    if changes.is_empty() {
        out.push_str(&orig[sp.bom..fm_end]);
    } else {
        let (raw, eol, open, close) = match sp.yaml {
            Some((a, b)) => (&orig[a..b], frontmatter::detect_eol(&orig[sp.bom..fm_end]), &orig[sp.bom..a], &orig[b..fm_end]),
            None => {
                let eol = frontmatter::detect_eol(orig);
                (&orig[sp.bom..sp.bom], eol, "", "")
            }
        };
        let (edited, reserialised) = frontmatter::edit(raw, &changes, eol).ok_or_else(|| {
            CoreError::Invalid(format!("the frontmatter of `{rel_path}` cannot be edited without rewriting it"))
        })?;
        for key in reserialised {
            notes.push(format!("`{key}` holds a nested value and was re-serialised"));
        }
        if sp.yaml.is_some() {
            out.push_str(open);
            out.push_str(&edited);
            out.push_str(close);
        } else {
            out.push_str(FENCE);
            out.push_str(eol);
            out.push_str(&edited);
            out.push_str(FENCE);
            out.push_str(eol);
        }
    }
    if node.body == before.node.body {
        out.push_str(&orig[fm_end..]);
    } else {
        let eol = body_eol(&before.node.body).unwrap_or_else(|| frontmatter::detect_eol(orig));
        if eol == "\r\n" {
            out.push_str(&node.body.replace("\r\n", "\n").replace('\n', "\r\n"));
        } else {
            out.push_str(&node.body);
        }
    }
    // The written text must read back as the node that was meant.
    let check = parse_note(&out, rel_path);
    if !same_fields(&fm_mapping(&check.node.frontmatter)?, &new) || check.node.body.replace("\r\n", "\n") != node.body.replace("\r\n", "\n") {
        return Err(CoreError::Invalid(format!(
            "the frontmatter of `{rel_path}` cannot be edited without rewriting it; nothing was written"
        )));
    }
    Ok(Rendered { text: out, notes })
}

// --- fidelity --- names and link targets

/// Key for matching names, paths and link targets like Obsidian on macOS:
/// Unicode NFC, case-insensitive, without `./`, a leading `/`, `.md` or `.canvas.json`.
/// On-disk names are never changed; this is for comparison only.
pub fn link_key(s: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let s = s.trim();
    let s = s.strip_prefix("./").unwrap_or(s).trim_start_matches('/');
    let lower: String = s.nfc().collect::<String>().to_lowercase();
    let n: String = lower.nfc().collect();
    match n.strip_suffix(".md").or_else(|| n.strip_suffix(".markdown")).or_else(|| n.strip_suffix(".canvas.json")) {
        Some(stripped) => stripped.to_string(),
        None => n,
    }
}

/// Resolve a `./` or `../` link target against the folder of `source_rel`.
/// Other targets are returned unchanged (Obsidian resolves them by name or path).
pub fn resolve_relative(source_rel: &str, target: &str) -> String {
    if !(target.starts_with("./") || target.starts_with("../")) {
        return target.to_string();
    }
    let mut parts: Vec<&str> = source_rel.split('/').collect();
    parts.pop();
    for seg in target.split('/') {
        match seg {
            "." | "" => {}
            ".." => {
                if parts.pop().is_none() {
                    return target.to_string();
                }
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

/// First `# Heading` of a body (outside code), without trailing `#`s.
pub fn first_h1(body: &str) -> Option<String> {
    prose_lines(body).find_map(|(_, line)| {
        let t = line.trim_start();
        let rest = t.strip_prefix("# ")?;
        let text = rest.trim().trim_end_matches('#').trim();
        (!text.is_empty()).then(|| text.to_string())
    })
}

// --- fidelity --- body edits that keep every other byte

fn with_eol(text: &str, eol: &str) -> String {
    if eol == "\r\n" {
        text.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        text.to_string()
    }
}

fn heading_level(line: &str) -> Option<(usize, &str)> {
    let t = line.trim_start();
    let h = t.chars().take_while(|c| *c == '#').count();
    ((1..=6).contains(&h) && t[h..].starts_with([' ', '\t'])).then(|| (h, t[h..].trim()))
}

/// Byte offsets of the section under `heading` (any level, outside code):
/// `(start of the heading line, start of its content, end of the section)`.
pub fn section_span(body: &str, heading: &str) -> Option<(usize, usize, usize)> {
    let mut fence = false;
    let mut found: Option<(usize, usize, usize)> = None;
    let mut off = 0;
    for line in body.split_inclusive('\n') {
        let content = line.trim_end_matches(['\n', '\r']);
        let t = content.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        }
        if !fence {
            if let Some((level, text)) = heading_level(content) {
                match found {
                    None if text.trim_end_matches('#').trim().eq_ignore_ascii_case(heading.trim()) => {
                        found = Some((off, off + line.len(), level));
                    }
                    Some((s, c, lvl)) if level <= lvl => return Some((s, c, off)),
                    _ => {}
                }
            }
        }
        off += line.len();
    }
    found.map(|(s, c, _)| (s, c, body.len()))
}

/// Append a paragraph at the end of `body`, separated by a blank line.
/// Existing bytes are never changed or removed.
pub fn append_text(body: &str, text: &str) -> String {
    let eol = body_eol(body).unwrap_or("\n");
    let mut out = body.to_string();
    if !out.trim().is_empty() {
        if !out.ends_with('\n') {
            out.push_str(eol);
        }
        let trimmed = out.trim_end_matches([' ', '\t']);
        if !(trimmed.ends_with("\n\n") || trimmed.ends_with("\r\n\r\n")) {
            out.push_str(eol);
        }
    }
    out.push_str(&with_eol(text.trim_end(), eol));
    out.push_str(eol);
    out
}

/// Append a paragraph at the end of the section under `heading` (a new
/// `## heading` at the end when missing). Other bytes stay as they are.
pub fn append_in_section(body: &str, heading: &str, text: &str) -> String {
    let eol = body_eol(body).unwrap_or("\n");
    let Some((_, content_start, end)) = section_span(body, heading) else {
        return append_text(body, &format!("## {}\n\n{}", heading.trim(), text.trim_end()));
    };
    let section = &body[content_start..end];
    let kept = section.trim_end();
    let mut at = content_start + kept.len();
    let mut insert = String::new();
    at += body[at..end].len() - body[at..end].trim_start_matches([' ', '\t']).len();
    if kept.is_empty() {
        at = content_start;
        if !body[..at].ends_with('\n') {
            insert.push_str(eol);
        }
    } else if body[at..].starts_with("\r\n") {
        at += 2;
    } else if body[at..].starts_with('\n') {
        at += 1;
    } else {
        insert.push_str(eol);
    }
    insert.push_str(eol);
    insert.push_str(&with_eol(text.trim_end(), eol));
    insert.push_str(eol);
    if at == end && end < body.len() {
        insert.push_str(eol); // keep a blank line before the next heading
    }
    let mut out = body.to_string();
    out.insert_str(at, &insert);
    out
}

/// Replace the content under `heading` (any level), or append `## heading`
/// with the content when there is none. Bytes outside the section stay.
pub fn replace_section_content(body: &str, heading: &str, content: &str) -> String {
    let eol = body_eol(body).unwrap_or("\n");
    let Some((_, content_start, end)) = section_span(body, heading) else {
        return append_in_section(body, heading, content);
    };
    let mut out = String::with_capacity(body.len() + content.len());
    out.push_str(&body[..content_start]);
    if !out.ends_with('\n') {
        out.push_str(eol);
    }
    out.push_str(eol);
    out.push_str(&with_eol(content.trim_end(), eol));
    out.push_str(eol);
    if end < body.len() {
        out.push_str(eol);
        out.push_str(&body[end..]);
    }
    out
}

/// Title to show: an explicit frontmatter title, else the first H1, else the file name.
pub fn display_title(title: &str, stem: &str, body: &str) -> String {
    if title != stem && !title.trim().is_empty() {
        title.to_string()
    } else {
        first_h1(body).unwrap_or_else(|| stem.to_string())
    }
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
                // `[[note\|alias]]` inside a table escapes the pipe.
                Some((t, a)) => (t.trim_end_matches('\\').trim(), Some(a.trim().to_string())),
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

// --- fidelity --- Markdown links to vault files

static MDLINK_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\(\s*(<[^<>\n]+>|[^()\s<>]+(?:\([^()\s]*\)[^()\s]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)"#)
        .expect("valid regex")
});
static SCHEME_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9+.-]*:").expect("valid regex"));

/// Markdown links and images that point into the vault:
/// `[x](note.md)`, `[x](<file with spaces.md>)`, `[x](file%20name.md#Heading)`,
/// `![](image.png)`. External URLs (`https:`, `mailto:`, `obsidian:`) are skipped.
pub fn extract_markdown_links(body: &str) -> Vec<WikiLink> {
    let mut links = Vec::new();
    for (line_no, line) in prose_lines(body) {
        let mut line = strip_inline_code(line);
        // Wikilinks are found separately; blank them so `[[a]](b)` is not read twice.
        line = WIKILINK_RE.replace_all(&line, |c: &regex::Captures| " ".repeat(c[0].len())).into_owned();
        for cap in MDLINK_RE.captures_iter(&line) {
            let raw = cap[3].trim();
            let raw = raw.strip_prefix('<').and_then(|r| r.strip_suffix('>')).unwrap_or(raw);
            if raw.is_empty() || raw.starts_with("//") || SCHEME_RE.is_match(raw) {
                continue;
            }
            let decoded = if raw.contains('%') {
                percent_encoding::percent_decode_str(raw).decode_utf8_lossy().into_owned()
            } else {
                raw.to_string()
            };
            let (path, heading, block_id) = match decoded.split_once('#') {
                Some((p, frag)) => match frag.strip_prefix('^') {
                    Some(b) => (p.to_string(), None, Some(b.to_string())),
                    None => (p.to_string(), (!frag.is_empty()).then(|| frag.to_string()), None),
                },
                None => (decoded.clone(), None, None),
            };
            let text = cap[2].trim();
            links.push(WikiLink {
                target: path.trim().to_string(),
                heading,
                block_id,
                alias: (!text.is_empty()).then(|| text.to_string()),
                embed: &cap[1] == "!",
                line: line_no,
            });
        }
    }
    links
}

/// Every link Obsidian resolves in a body: wikilinks, embeds and Markdown links.
pub fn extract_links(body: &str) -> Vec<WikiLink> {
    let mut links = extract_wikilinks(body);
    links.extend(extract_markdown_links(body));
    links.sort_by_key(|l| l.line);
    links
}

/// Wiki links in scalar and list properties, including nested mappings.
pub fn property_links(properties: &serde_json::Value) -> Vec<WikiLink> {
    fn collect(value: &serde_json::Value, links: &mut Vec<WikiLink>) {
        match value {
            serde_json::Value::String(text) if text.contains("[[") => {
                for mut link in extract_wikilinks(text) {
                    link.line = 0; // property references have no body-line position
                    links.push(link);
                }
            }
            serde_json::Value::Array(items) => items.iter().for_each(|item| collect(item, links)),
            serde_json::Value::Object(map) => map.values().for_each(|value| collect(value, links)),
            _ => {}
        }
    }
    let mut links = Vec::new();
    if let Some(fields) = properties.as_object() {
        for (key, value) in fields {
            if key != "relations" { // already indexed as typed edges
                collect(value, &mut links);
            }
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
    fn invalid_values_are_reported_not_dropped() {
        // --- fidelity --- reading never fails; invalid typed values are reported and left in the file.
        for (text, key) in [
            ("---\nid: x\ntitle: y\npriority_score: 140\n---\n", "priority_score"),
            ("---\nid: x\ntitle: y\ndue_date: next week\n---\n", "due_date"),
            ("---\nid: x\ntitle: y\nduration_minutes: -5\n---\n", "duration_minutes"),
            ("---\nid: x\ntitle: y\ngithub_issue_url: http://evil.test/1\n---\n", "github_issue_url"),
        ] {
            let p = parse_note(text, "y.md");
            assert!(p.problems.iter().any(|m| m.contains(key)), "{key}: {:?}", p.problems);
            assert_eq!(p.node.frontmatter.id, "x");
        }
        // Writes still validate typed values.
        let mut node = parse_node("---\nid: x\ntitle: y\n---\n", "y").unwrap();
        node.frontmatter.priority_score = Some(140.0);
        assert!(serialize_node(&node).is_err());
        assert!(render_node(Some("---\nid: x\ntitle: y\n---\n"), &node, "y.md").is_err());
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

    // --- fidelity --- synthetic fixtures for every Obsidian shape found on real vaults

    /// Frontmatter shapes Obsidian accepts (or shows as invalid) that must
    /// never make a note disappear.
    const SHAPES: &[(&str, &str)] = &[
        ("date-placeholder", "---\ntype: meeting\ndate: {{date}}\ncreated: {{date}}\nupdated: 2026-11-14\n---\n# {{title}}\n"),
        ("templater", "---\ncreated: <% tp.date.now(\"YYYY-MM-DD\") %>\ntitle: <% tp.file.title %>\n---\n<%* tR += \"x\" %>\n"),
        ("title-number", "---\ntitle: 2024\n---\nbody\n"),
        ("tags-numbers", "---\ntags: [2024, 1]\n---\n"),
        ("tags-hash", "---\ntags: \"#a #b\"\n---\n"),
        ("tags-null", "---\ntags:\n---\n"),
        ("tags-dicts", "---\ntags:\n  - name: x\n  - y\n---\n"),
        ("id-number", "---\nid: 123\n---\n"),
        ("id-empty", "---\nid: \"\"\n---\n"),
        ("client-number", "---\nclient: 42\n---\n"),
        ("status-list", "---\nstatus: [a, b]\n---\n"),
        ("relations-string", "---\nrelations: foo\n---\n"),
        ("priority-text", "---\npriority_score: high\n---\n"),
        ("score-150", "---\npriority_score: 150\n---\n"),
        ("duration-float", "---\nduration_minutes: 1.5\n---\n"),
        ("due-text", "---\ndue_date: next week\n---\n"),
        ("start-bad", "---\nstart_date: 2026-13-45\n---\n"),
        ("type-number", "---\ntype: 5\n---\n"),
        ("null-title", "---\ntitle: null\n---\n"),
        ("title-empty", "---\ntitle: \"\"\n---\n"),
        ("gh-http", "---\ngithub_issue_url: http://example.test/1\n---\n"),
        ("dup-keys", "---\nstatus: a\nstatus: b\n---\n"),
        ("tab-indent", "---\ntags:\n\t- a\n\t- b\n---\n"),
        ("bool-key", "---\ntrue: yes\n---\n"),
        ("int-key", "---\n2024: Jahr\n---\n"),
        ("nested", "---\nmeta:\n  owner:\n    name: x\n  list:\n    - {a: 1}\n---\n"),
        ("aliases-dict", "---\naliases:\n  - {name: x}\n---\n"),
        ("cssclasses", "---\ncssclasses: wide, dark\n---\n"),
        ("empty-fm", "---\n---\nbody\n"),
        ("unterminated", "---\ntitle: x\nbody without end\n"),
        ("anchor", "---\nbase: &b {a: 1}\nother: *b\n---\n"),
        ("bom-crlf", "\u{feff}---\r\ntitle: Win\r\n# Kommentar\r\ntags: [a]\r\n---\r\n\r\nLine one\r\nLine two\r\n"),
        ("odd-date", "---\ndate: 2026-11-25T10:00:00+01:00\ndue_date: 2026-11-25 10:00\n---\n"),
        ("list-of-dicts", "---\nattendees:\n  - name: A\n    role: x\n  - name: B\n---\n"),
        ("broken-yaml", "---\ntitle: ok\nbad: [unclosed\n---\n"),
        ("not-a-map", "---\n- a\n- b\n---\n"),
    ];

    #[test]
    fn every_shape_is_read_and_reports_problems() {
        for (name, text) in SHAPES {
            let p = parse_note(text, &format!("dir/{name}.md"));
            assert!(!p.node.frontmatter.id.is_empty(), "{name}");
            assert!(!p.node.frontmatter.title.is_empty(), "{name}");
            serde_json::to_string(&p.node.frontmatter).unwrap_or_else(|e| panic!("{name}: {e}"));
            let expect_problem = [
                "status-list", "relations-string", "priority-text", "score-150", "duration-float", "due-text", "start-bad",
                "gh-http", "dup-keys", "tab-indent", "unterminated", "broken-yaml", "not-a-map", "tags-dicts",
            ];
            assert_eq!(!p.problems.is_empty(), expect_problem.contains(name), "{name}: {:?}", p.problems);
        }
        let p = parse_note(SHAPES[0].1, "40 Vorlagen/Meeting.md");
        assert_eq!(p.node.frontmatter.extra.get("created").and_then(|v| v.as_str()), Some("{{date}}"));
        assert_eq!(p.node.frontmatter.title, "Meeting");
        assert!(!p.explicit_id);
        assert_eq!(parse_note("---\ntitle: 2024\n---\n", "a.md").node.frontmatter.title, "2024");
        assert_eq!(parse_note("---\ntags: [2024, 1]\n---\n", "a.md").node.frontmatter.tags, vec!["2024", "1"]);
        assert_eq!(parse_note("---\nid: 123\n---\n", "a.md").node.frontmatter.id, "123");
    }

    #[test]
    fn a_no_op_write_changes_zero_bytes_for_every_shape() {
        for (name, text) in SHAPES {
            let rel = format!("dir/{name}.md");
            let node = parse_note(text, &rel).node;
            let out = render_node(Some(text), &node, &rel).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(&out.text, text, "{name}");
        }
    }

    #[test]
    fn a_one_field_write_changes_exactly_one_line() {
        for (name, text) in SHAPES.iter().filter(|(n, _)| !matches!(*n, "unterminated" | "not-a-map")) {
            let rel = format!("dir/{name}.md");
            let mut node = parse_note(text, &rel).node;
            node.frontmatter.status = Some("done".into());
            let out = render_node(Some(text), &node, &rel).unwrap_or_else(|e| panic!("{name}: {e}")).text;
            let before: Vec<&str> = text.split_inclusive('\n').collect();
            let after: Vec<&str> = out.split_inclusive('\n').collect();
            let changed = if before.len() == after.len() {
                before.iter().zip(&after).filter(|(a, b)| a != b).count()
            } else {
                assert_eq!(after.len(), before.len() + 1, "{name}: {out}");
                let mut extra = 0;
                let (mut i, mut j) = (0, 0);
                while i < before.len() || j < after.len() {
                    if i < before.len() && j < after.len() && before[i] == after[j] {
                        i += 1;
                    } else {
                        extra += 1;
                    }
                    j += 1;
                }
                extra
            };
            assert_eq!(changed, 1, "{name}:\n{text}\n->\n{out}");
            assert_eq!(parse_note(&out, &rel).node.frontmatter.status.as_deref(), Some("done"), "{name}");
        }
    }

    #[test]
    fn writes_keep_bom_crlf_comments_quotes_and_never_inject_ids() {
        let text = "\u{feff}---\r\ntitle: 'Win'\r\n# Kommentar\r\ncustomer: # nur bei Kundenbezug\r\nfinder_version: \"6.2\"\r\nsource_ids: [WM01, WM02]\r\n---\r\n\r\nLine one\r\n";
        let rel = "a/Win.md";
        let mut node = parse_note(text, rel).node;
        node.body = append_text(&node.body, "Line two");
        let out = render_node(Some(text), &node, rel).unwrap().text;
        assert_eq!(out, "\u{feff}---\r\ntitle: 'Win'\r\n# Kommentar\r\ncustomer: # nur bei Kundenbezug\r\nfinder_version: \"6.2\"\r\nsource_ids: [WM01, WM02]\r\n---\r\n\r\nLine one\r\n\r\nLine two\r\n");
        node.frontmatter.extra.insert("customer".into(), "Muster GmbH".into());
        let out2 = render_node(Some(&out), &node, rel).unwrap().text;
        assert!(out2.contains("\r\ncustomer: Muster GmbH # nur bei Kundenbezug\r\n"), "{out2}");
        assert!(!out2.contains("id:"));
        // A file without frontmatter gets only the new key, no id or title.
        let plain = "# Plain\n\ntext\n";
        let mut n = parse_note(plain, "Plain.md").node;
        n.frontmatter.status = Some("draft".into());
        assert_eq!(render_node(Some(plain), &n, "Plain.md").unwrap().text, "---\nstatus: draft\n---\n# Plain\n\ntext\n");
    }

    #[test]
    fn nested_changes_are_reserialised_and_reported() {
        let text = "---\ntitle: T\nupdated: 2026-01-01\n---\nbody\n";
        let mut n = parse_note(text, "T.md").node;
        n.frontmatter.relations.push(Relation::new("blocks", "[[Other]]"));
        let r = render_node(Some(text), &n, "T.md").unwrap();
        assert!(r.text.starts_with("---\ntitle: T\nupdated: 2026-01-01\nrelations:\n"), "{}", r.text);
        assert_eq!(r.notes.len(), 1, "{:?}", r.notes);
    }

    #[test]
    fn body_edits_touch_no_other_bytes() {
        let body = "# T\n\n## A\n\none\n\n## B\n\ntwo";
        assert_eq!(append_in_section(body, "A", "more"), "# T\n\n## A\n\none\n\nmore\n\n## B\n\ntwo");
        assert_eq!(append_in_section(body, "B", "more"), "# T\n\n## A\n\none\n\n## B\n\ntwo\n\nmore\n");
        assert_eq!(replace_section_content(body, "A", "fresh"), "# T\n\n## A\n\nfresh\n\n## B\n\ntwo");
        assert_eq!(append_text("x\n\n\n", "y"), "x\n\n\ny\n");
        let crlf = "# T\r\n\r\n## A\r\n\r\none\r\n";
        assert_eq!(append_in_section(crlf, "A", "two"), "# T\r\n\r\n## A\r\n\r\none\r\n\r\ntwo\r\n");
    }

    #[test]
    fn link_keys_are_nfc_and_case_insensitive() {
        let nfd = "00 U\u{308}bersicht.md";
        assert_eq!(link_key(nfd), link_key("00 Übersicht"));
        assert_eq!(link_key("Folder/Note.MD"), "folder/note");
        assert_eq!(resolve_relative("a/b/c.md", "../d/e.md"), "a/d/e.md");
        assert_eq!(resolve_relative("a/c.md", "./e.md"), "a/e.md");
        assert_eq!(path_id("A/00 Übersicht.md"), path_id(&format!("a/{nfd}")));
        assert_ne!(path_id("A/00 Übersicht.md"), path_id("B/00 Übersicht.md"));
    }

    #[test]
    fn all_obsidian_link_forms() {
        let body = "[[path/with/folders|alias]] [[note#^block]] [[note#heading]] ![[img.png|300]] [[#Local]]\n\
                    | [[Table note\\|shown]] |\n\
                    [x](<file with spaces.md>) [y](file%20name.md#Part) ![](assets/pic%201.png) [ext](https://example.com) [mail](mailto:a@b.c)\n";
        let links = extract_links(body);
        let t: Vec<(&str, Option<&str>, Option<&str>, bool)> =
            links.iter().map(|l| (l.target.as_str(), l.heading.as_deref(), l.block_id.as_deref(), l.embed)).collect();
        assert_eq!(
            t,
            vec![
                ("path/with/folders", None, None, false),
                ("note", None, Some("block"), false),
                ("note", Some("heading"), None, false),
                ("img.png", None, None, true),
                ("", Some("Local"), None, false),
                ("Table note", None, None, false),
                ("file with spaces.md", None, None, false),
                ("file name.md", Some("Part"), None, false),
                ("assets/pic 1.png", None, None, true),
            ]
        );
        assert_eq!(links[0].alias.as_deref(), Some("alias"));
        assert_eq!(links[3].alias.as_deref(), Some("300"));
    }

    #[test]
    fn display_title_prefers_frontmatter_then_h1() {
        assert_eq!(display_title("Explicit", "file", "# H\n"), "Explicit");
        assert_eq!(display_title("file", "file", "intro\n# Heading one\n"), "Heading one");
        assert_eq!(display_title("file", "file", "```\n# not\n```\n"), "file");
    }
}
