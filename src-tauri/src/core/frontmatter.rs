//! Format-preserving YAML frontmatter (Obsidian fidelity).
//!
//! Reading is lenient: Obsidian and Templater placeholders (`{{date}}`,
//! `<% tp.date.now() %>`), duplicate keys, tab indentation and non-text keys
//! never make a note disappear. What cannot be read is reported as a problem
//! and the text stays as it is.
//!
//! Writing edits the raw text: a changed key replaces only its own lines, a
//! new key is appended as one entry, a removed key loses only its lines.
//! Comments, quoting style, key order, blank lines, unknown keys and line
//! endings stay byte for byte. Only nested values (maps, lists of maps) are
//! re-serialised, and the caller is told so.

use std::collections::HashMap;

use serde_yaml::{Mapping, Value};

/// One top-level piece of a raw frontmatter block: a `key:` entry with its
/// continuation lines, or a standalone blank / comment / unreadable line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment {
    pub key: Option<String>,
    /// Byte range in the raw block (whole lines, line ending included).
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LineKind {
    Key,
    Cont,
    Blank,
    Comment,
    Other,
}

fn content_of(line: &str) -> &str {
    line.trim_end_matches(['\n', '\r'])
}

/// The key of a top-level `key: value` line and the byte index after its colon.
pub fn key_of(line: &str) -> Option<(String, usize)> {
    let line = content_of(line);
    let first = line.chars().next()?;
    if first.is_whitespace() || matches!(first, '#' | '-' | '?' | '[' | '{' | ']' | '}' | ',') {
        return None;
    }
    let colon_ok = |rest: &str| rest.is_empty() || rest.starts_with(' ') || rest.starts_with('\t');
    if first == '"' || first == '\'' {
        let mut chars = line.char_indices().skip(1).peekable();
        let mut key = String::new();
        while let Some((i, c)) = chars.next() {
            if first == '"' && c == '\\' {
                if let Some((_, n)) = chars.next() {
                    key.push(n);
                }
                continue;
            }
            if c == first {
                if first == '\'' && chars.peek().map(|(_, n)| *n) == Some('\'') {
                    chars.next();
                    key.push('\'');
                    continue;
                }
                let after = &line[i + 1..];
                let trimmed = after.trim_start_matches([' ', '\t']);
                let colon_at = i + 1 + (after.len() - trimmed.len());
                return trimmed
                    .strip_prefix(':')
                    .filter(|r| colon_ok(r))
                    .map(|_| (key, colon_at + 1));
            }
            key.push(c);
        }
        return None;
    }
    let bytes = line.as_bytes();
    for (i, b) in bytes.iter().enumerate() {
        if *b == b':' && colon_ok(&line[i + 1..]) {
            let key = line[..i].trim_end();
            if key.is_empty() || key.contains(" #") {
                return None;
            }
            return Some((key.to_string(), i + 1));
        }
    }
    None
}

fn classify(line: &str) -> LineKind {
    let c = content_of(line);
    if c.trim().is_empty() {
        LineKind::Blank
    } else if c.starts_with('#') {
        LineKind::Comment
    } else if c.starts_with([' ', '\t']) || c == "-" || c.starts_with("- ") || c.starts_with("-\t") {
        LineKind::Cont
    } else if key_of(c).is_some() {
        LineKind::Key
    } else {
        LineKind::Other
    }
}

/// Split a raw frontmatter block into top-level segments.
pub fn segments(raw: &str) -> Vec<Segment> {
    let mut lines: Vec<(usize, usize, LineKind)> = Vec::new();
    let mut off = 0;
    for line in raw.split_inclusive('\n') {
        lines.push((off, off + line.len(), classify(line)));
        off += line.len();
    }
    let mut segs: Vec<Segment> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let (start, end, kind) = lines[i];
        match kind {
            LineKind::Key => {
                let key = key_of(&raw[start..end]).map(|(k, _)| k);
                segs.push(Segment { key, start, end });
            }
            LineKind::Cont | LineKind::Other => match segs.last_mut() {
                Some(last) if last.key.is_some() && last.end == start => last.end = end,
                _ => segs.push(Segment { key: None, start, end }),
            },
            LineKind::Blank | LineKind::Comment => {
                // Blank lines and comments inside an entry (followed by more of
                // its indented lines) belong to it; otherwise they stand alone.
                let mut j = i;
                while j < lines.len() && matches!(lines[j].2, LineKind::Blank | LineKind::Comment) {
                    j += 1;
                }
                let inside = j < lines.len()
                    && lines[j].2 == LineKind::Cont
                    && segs.last().is_some_and(|l| l.key.is_some() && l.end == start);
                if inside {
                    if let Some(last) = segs.last_mut() {
                        last.end = lines[j - 1].1;
                    }
                    i = j;
                    continue;
                }
                segs.push(Segment { key: None, start, end });
            }
        }
        i += 1;
    }
    segs
}

/// Line ending used by a text (`\r\n` when it has any).
pub fn detect_eol(text: &str) -> &'static str {
    if text.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

fn needs_protection(value: &str) -> bool {
    let t = value.trim();
    !t.is_empty()
        && !t.starts_with('"')
        && !t.starts_with('\'')
        && (t.contains("{{") || t.contains("<%") || t.starts_with('@') || t.starts_with('`') || t.starts_with('%'))
}

/// Prepare a raw block for the YAML parser without changing its line
/// structure: quote placeholder values and turn indentation tabs into spaces.
fn prepare(raw: &str, problems: &mut Vec<String>) -> String {
    let mut out = String::with_capacity(raw.len() + 16);
    let mut tabs = false;
    for line in raw.split_inclusive('\n') {
        let content = content_of(line);
        let eol = &line[content.len()..];
        let indent_len = content.len() - content.trim_start_matches([' ', '\t']).len();
        let (indent, rest) = content.split_at(indent_len);
        let indent = if indent.contains('\t') {
            tabs = true;
            indent.replace('\t', "  ")
        } else {
            indent.to_string()
        };
        let mut rest = rest.to_string();
        let mut prefix = String::new();
        while let Some(r) = rest.strip_prefix("- ") {
            prefix.push_str("- ");
            rest = r.trim_start().to_string();
        }
        let value_at = if !prefix.is_empty() && key_of(&rest).is_none() {
            Some(0)
        } else {
            key_of(&rest).map(|(_, at)| at + (rest[at..].len() - rest[at..].trim_start().len()))
        };
        if let Some(at) = value_at {
            let value = rest[at..].trim_end().to_string();
            if needs_protection(&value) {
                rest = format!("{}'{}'", &rest[..at], value.replace('\'', "''"));
            }
        }
        out.push_str(&indent);
        out.push_str(&prefix);
        out.push_str(&rest);
        out.push_str(eol);
    }
    if tabs {
        problems.push("tab indentation in the frontmatter (read as spaces)".into());
    }
    out
}

fn key_text(k: &Value) -> String {
    match k {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Tagged(t) => key_text(&t.value),
        other => serde_yaml::to_string(&sanitize(other.clone())).unwrap_or_default().trim_end().to_string(),
    }
}

/// Text keys everywhere and no YAML tags, so the value converts to JSON.
pub fn sanitize(v: Value) -> Value {
    match v {
        Value::Mapping(m) => Value::Mapping(m.into_iter().map(|(k, v)| (Value::String(key_text(&k)), sanitize(v))).collect()),
        Value::Sequence(s) => Value::Sequence(s.into_iter().map(sanitize).collect()),
        Value::Tagged(t) => sanitize(t.value),
        other => other,
    }
}

fn short(e: &serde_yaml::Error) -> String {
    e.to_string().lines().next().unwrap_or_default().to_string()
}

/// Read a raw frontmatter block leniently. Never fails: what cannot be read
/// is reported in the returned problems (and kept in the file).
pub fn parse_lenient(raw: &str) -> (Mapping, Vec<String>) {
    let mut problems = Vec::new();
    if raw.trim().is_empty() {
        return (Mapping::new(), problems);
    }
    let prepared = prepare(raw, &mut problems);
    let segs = segments(&prepared);
    let mut last: HashMap<&str, usize> = HashMap::new();
    for (i, s) in segs.iter().enumerate() {
        if let Some(k) = &s.key {
            if last.insert(k.as_str(), i).is_some() && !problems.iter().any(|p| p.contains(&format!("`{k}`"))) {
                problems.push(format!("duplicate key `{k}` (the last value is used)"));
            }
        }
    }
    let kept: Vec<&Segment> = segs
        .iter()
        .enumerate()
        .filter(|(i, s)| s.key.as_deref().is_none_or(|k| last.get(k) == Some(i)))
        .map(|(_, s)| s)
        .collect();
    let text: String = kept.iter().map(|s| &prepared[s.start..s.end]).collect();
    match serde_yaml::from_str::<Value>(&text) {
        Ok(Value::Mapping(m)) => match sanitize(Value::Mapping(m)) {
            Value::Mapping(m) => (m, problems),
            _ => unreachable!("sanitize keeps mappings"),
        },
        Ok(Value::Null) => (Mapping::new(), problems),
        Ok(_) => {
            problems.push("the frontmatter is not a list of `key: value` entries (ignored)".into());
            (Mapping::new(), problems)
        }
        Err(e) => {
            // Read entry by entry: one broken entry must not hide the others.
            let mut map = Mapping::new();
            let before = problems.len();
            for s in &kept {
                let piece = &prepared[s.start..s.end];
                match &s.key {
                    Some(k) => match serde_yaml::from_str::<Value>(piece) {
                        Ok(Value::Mapping(m)) => {
                            if let Value::Mapping(m) = sanitize(Value::Mapping(m)) {
                                map.extend(m);
                            }
                        }
                        Ok(_) | Err(_) => {
                            let at = key_of(piece).map(|(_, at)| at).unwrap_or(0);
                            let value = content_of(piece.lines().next().unwrap_or_default().get(at..).unwrap_or_default()).trim();
                            let reason = serde_yaml::from_str::<Value>(piece).err().map(|e| short(&e)).unwrap_or_default();
                            problems.push(format!("`{k}` is not valid YAML ({reason}); read as text"));
                            map.insert(Value::String(k.clone()), Value::String(value.to_string()));
                        }
                    },
                    None => {
                        let line = content_of(piece).trim();
                        if !line.is_empty() && !line.starts_with('#') {
                            problems.push(format!("unreadable frontmatter line `{}` (ignored)", line.chars().take(60).collect::<String>()));
                        }
                    }
                }
            }
            if problems.len() == before {
                problems.push(format!("the frontmatter is not valid YAML ({}); read entry by entry", short(&e)));
            }
            (map, problems)
        }
    }
}

// ---------------------------------------------------------------------------
// Writing

/// A change to one top-level key.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    Set(String, Value),
    Remove(String),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Quote {
    Plain,
    Single,
    Double,
}

fn is_scalar(v: &Value) -> bool {
    matches!(v, Value::String(_) | Value::Number(_) | Value::Bool(_) | Value::Null)
}

/// Value of a single rendered `key: value` entry (None when it does not parse).
fn entry_value(text: &str) -> Option<Value> {
    match serde_yaml::from_str::<Value>(text).ok()? {
        Value::Mapping(m) if m.len() == 1 => m.into_iter().next().map(|(_, v)| sanitize(v)),
        _ => None,
    }
}

fn scalar_candidates(v: &Value, prefer: Quote) -> Vec<String> {
    match v {
        Value::String(s) => {
            let plain = s.clone();
            let single = format!("'{}'", s.replace('\'', "''"));
            let double = serde_json::to_string(s).unwrap_or_else(|_| single.clone());
            let mut order = vec![prefer, Quote::Plain, Quote::Single, Quote::Double];
            order.dedup();
            order
                .into_iter()
                .filter(|q| !(*q == Quote::Plain && (s.is_empty() || s.trim() != s || s.contains('\n'))))
                .map(|q| match q {
                    Quote::Plain => plain.clone(),
                    Quote::Single => single.clone(),
                    Quote::Double => double.clone(),
                })
                .collect()
        }
        Value::Number(n) => vec![n.to_string()],
        Value::Bool(b) => vec![b.to_string()],
        Value::Null => vec![String::new()],
        _ => vec![],
    }
}

/// Split the value part of a single-line entry into value and trailing comment.
fn split_comment(value: &str) -> (&str, &str) {
    let mut quote: Option<char> = None;
    let mut prev_space = true;
    for (i, c) in value.char_indices() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if (c == '"' || c == '\'') && prev_space => quote = Some(c),
            None if c == '#' && prev_space => {
                let v = value[..i].trim_end();
                return (v, &value[v.len()..]);
            }
            None => {}
        }
        prev_space = c == ' ' || c == '\t';
    }
    (value.trim_end(), "")
}

fn render_key(key: &str) -> String {
    let plain_ok = !key.is_empty()
        && key_of(&format!("{key}: x")).map(|(k, _)| k).as_deref() == Some(key)
        && entry_value(&format!("{key}: x")).is_some()
        && serde_yaml::from_str::<Value>(&format!("{key}: x"))
            .ok()
            .and_then(|v| v.as_mapping().and_then(|m| m.keys().next().cloned()))
            == Some(Value::String(key.to_string()));
    if plain_ok {
        key.to_string()
    } else {
        serde_json::to_string(key).unwrap_or_else(|_| format!("'{key}'"))
    }
}

/// Indentation used for block list items in this frontmatter (`"  "` by default).
fn list_indent(raw: &str) -> String {
    let mut prev_key = false;
    for line in raw.lines() {
        let t = line.trim_start_matches(' ');
        if prev_key && (t.starts_with("- ") || t == "-") {
            return " ".repeat(line.len() - t.len());
        }
        prev_key = key_of(line).is_some_and(|(_, at)| line[at..].trim().is_empty());
    }
    "  ".into()
}

/// Render one top-level entry. `old` is the entry's current text, if any.
/// Returns the text (with `eol` line endings) and whether it was re-serialised.
fn render_entry(key: &str, value: &Value, old: Option<&str>, raw: &str, eol: &str) -> Option<(String, bool)> {
    let first_old = old.and_then(|o| o.lines().next()).map(content_of);
    let old_multiline = old.is_some_and(|o| content_of(o).contains('\n'));
    let (key_text, sep, old_value, comment) = match first_old.and_then(|l| key_of(l).map(|(_, at)| (l, at))) {
        Some((line, at)) => {
            let after = &line[at..];
            let value = after.trim_start_matches([' ', '\t']);
            let sep = &after[..after.len() - value.len()];
            let (v, c) = split_comment(value);
            let c = if !c.is_empty() && !c.starts_with([' ', '\t']) { format!(" {c}") } else { c.to_string() };
            let sep = if sep.is_empty() { " " } else { sep };
            (line[..at - 1].to_string(), sep.to_string(), v.to_string(), if old_multiline { String::new() } else { c })
        }
        None => (render_key(key), " ".to_string(), String::new(), String::new()),
    };
    let check = |text: &str| entry_value(text).as_ref() == Some(value);
    if is_scalar(value) {
        let prefer = if old_value.starts_with('\'') {
            Quote::Single
        } else if old_value.starts_with('"') {
            Quote::Double
        } else {
            Quote::Plain
        };
        for cand in scalar_candidates(value, prefer) {
            let text = if cand.is_empty() { format!("{key_text}:{comment}") } else { format!("{key_text}:{sep}{cand}{comment}") };
            if check(&text) {
                return Some((text + eol, false));
            }
        }
    }
    if let Value::Sequence(items) = value {
        if items.iter().all(is_scalar) {
            let flow = old_value.starts_with('[') || (!old_value.is_empty() && !old_multiline);
            if items.is_empty() {
                let text = format!("{key_text}:{sep}[]{comment}");
                if check(&text) {
                    return Some((text + eol, false));
                }
            }
            let rendered: Option<Vec<String>> = items
                .iter()
                .map(|it| {
                    scalar_candidates(it, Quote::Plain)
                        .into_iter()
                        .find(|c| entry_value(&format!("k: [{c}]")) == Some(Value::Sequence(vec![it.clone()])))
                })
                .collect();
            if let Some(rendered) = rendered.filter(|_| flow) {
                let text = format!("{key_text}:{sep}[{}]{comment}", rendered.join(", "));
                if check(&text) {
                    return Some((text + eol, false));
                }
            }
            let indent = old
                .and_then(|o| o.lines().nth(1))
                .map(|l| {
                    let t = l.trim_start_matches(' ');
                    " ".repeat(l.len() - t.len())
                })
                .filter(|_| old_multiline)
                .unwrap_or_else(|| list_indent(raw));
            let mut text = format!("{key_text}:");
            for it in items {
                let cand = scalar_candidates(it, Quote::Plain)
                    .into_iter()
                    .find(|c| entry_value(&format!("k:\n- {c}")) == Some(Value::Sequence(vec![it.clone()])))?;
                text.push('\n');
                text.push_str(&format!("{indent}- {cand}"));
            }
            if check(&text) {
                return Some((text.replace('\n', eol) + eol, false));
            }
        }
    }
    // Nested value: re-serialise this one entry.
    let mut m = Mapping::new();
    m.insert(Value::String(key.to_string()), value.clone());
    let yaml = serde_yaml::to_string(&Value::Mapping(m)).ok()?;
    let yaml = match yaml.split_once(':') {
        Some((_, rest)) => format!("{key_text}:{rest}"),
        None => yaml,
    };
    check(&yaml).then(|| (yaml.trim_end_matches('\n').replace('\n', eol) + eol, true))
}

/// Apply `changes` to a raw frontmatter block, touching only the lines of
/// the changed keys. Returns the new block and the keys that had to be
/// re-serialised (nested values), or `None` when an entry cannot be
/// rendered faithfully.
pub fn edit(raw: &str, changes: &[Change], eol: &str) -> Option<(String, Vec<String>)> {
    let mut cur = raw.to_string();
    let mut reserialised = Vec::new();
    for change in changes {
        let segs = segments(&cur);
        match change {
            Change::Set(key, value) => {
                let found = segs.iter().rposition(|s| s.key.as_deref() == Some(key.as_str()));
                match found {
                    Some(i) => {
                        let (start, end) = (segs[i].start, segs[i].end);
                        let old = &cur[start..end];
                        let old_eol = if old.ends_with('\n') { "" } else { "missing" };
                        let (mut text, re) = render_entry(key, value, Some(old), &cur, eol)?;
                        if old_eol == "missing" {
                            text.truncate(text.len() - eol.len());
                        }
                        if re {
                            reserialised.push(key.clone());
                        }
                        cur.replace_range(start..end, &text);
                    }
                    None => {
                        let (text, re) = render_entry(key, value, None, &cur, eol)?;
                        if re {
                            reserialised.push(key.clone());
                        }
                        if !cur.is_empty() && !cur.ends_with('\n') {
                            cur.push_str(eol);
                        }
                        cur.push_str(&text);
                    }
                }
            }
            Change::Remove(key) => {
                for s in segs.iter().rev().filter(|s| s.key.as_deref() == Some(key.as_str())) {
                    cur.replace_range(s.start..s.end, "");
                }
            }
        }
    }
    Some((cur, reserialised))
}

/// Whether two mappings hold the same entries (in any order).
pub fn same_entries(a: &Mapping, b: &Mapping) -> bool {
    a.len() == b.len() && a.iter().all(|(k, v)| b.get(k) == Some(v))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &str) -> Value {
        Value::String(v.into())
    }

    #[test]
    fn segments_keep_comments_blank_lines_and_lists() {
        let raw = "# top comment\ntitle: A\ntags:\n  - x\n\n  - y\n\n# about status\nstatus: draft # inline\n";
        let segs = segments(raw);
        let keys: Vec<Option<&str>> = segs.iter().map(|s| s.key.as_deref()).collect();
        assert_eq!(keys, vec![None, Some("title"), Some("tags"), None, None, Some("status")]);
        assert_eq!(&raw[segs[2].start..segs[2].end], "tags:\n  - x\n\n  - y\n");
    }

    #[test]
    fn placeholders_tabs_duplicates_and_odd_keys_are_read() {
        let (m, p) = parse_lenient("created: {{date}}\nupdated: <% tp.date.now(\"YYYY-MM-DD\") %>\nlist:\n\t- a\n2024: year\ntrue: yes\ntitle: one\ntitle: two\n");
        assert_eq!(m.get("created"), Some(&s("{{date}}")));
        assert_eq!(m.get("updated"), Some(&s("<% tp.date.now(\"YYYY-MM-DD\") %>")));
        assert_eq!(m.get("list"), Some(&Value::Sequence(vec![s("a")])));
        assert_eq!(m.get("2024"), Some(&s("year")));
        assert_eq!(m.get("true"), Some(&s("yes")));
        assert_eq!(m.get("title"), Some(&s("two")));
        assert!(p.iter().any(|x| x.contains("duplicate key `title`")), "{p:?}");
        assert!(p.iter().any(|x| x.contains("tab")), "{p:?}");
    }

    #[test]
    fn broken_entries_do_not_hide_the_others() {
        let (m, p) = parse_lenient("title: ok\nbad: [unclosed\nother: fine\n");
        assert_eq!(m.get("title"), Some(&s("ok")));
        assert_eq!(m.get("other"), Some(&s("fine")));
        assert_eq!(m.get("bad"), Some(&s("[unclosed")));
        assert!(p.iter().any(|x| x.contains("`bad`")), "{p:?}");
    }

    #[test]
    fn editing_a_scalar_changes_one_line_and_keeps_style() {
        let raw = "# comment\ntitle: 'Quoted'\nstatus: draft # nur bei Bedarf\ntags: [a, b]\n";
        let (out, re) = edit(raw, &[Change::Set("status".into(), s("done"))], "\n").unwrap();
        assert_eq!(out, "# comment\ntitle: 'Quoted'\nstatus: done # nur bei Bedarf\ntags: [a, b]\n");
        assert!(re.is_empty());
        let (out, _) = edit(raw, &[Change::Set("title".into(), s("It's new"))], "\n").unwrap();
        assert!(out.contains("title: 'It''s new'\n"), "{out}");
        let (out, _) = edit(raw, &[Change::Set("tags".into(), Value::Sequence(vec![s("a"), s("b"), s("c")]))], "\n").unwrap();
        assert!(out.ends_with("tags: [a, b, c]\n"), "{out}");
        let (out, _) = edit(raw, &[Change::Set("customer".into(), s("2024"))], "\n").unwrap();
        assert!(out.ends_with("tags: [a, b]\ncustomer: '2024'\n"), "{out}");
        let (out, _) = edit(raw, &[Change::Remove("status".into())], "\n").unwrap();
        assert_eq!(out, "# comment\ntitle: 'Quoted'\ntags: [a, b]\n");
    }

    #[test]
    fn block_lists_keep_their_indent_and_crlf_is_kept() {
        let raw = "tags:\r\n    - a\r\nx: 1\r\n";
        let (out, _) = edit(raw, &[Change::Set("tags".into(), Value::Sequence(vec![s("a"), s("b")]))], "\r\n").unwrap();
        assert_eq!(out, "tags:\r\n    - a\r\n    - b\r\nx: 1\r\n");
    }

    #[test]
    fn nested_values_are_reserialised_and_reported() {
        let mut rel = Mapping::new();
        rel.insert(s("type"), s("blocks"));
        rel.insert(s("target"), s("[[X]]"));
        let (out, re) = edit("a: 1\n", &[Change::Set("relations".into(), Value::Sequence(vec![Value::Mapping(rel)]))], "\n").unwrap();
        assert!(out.starts_with("a: 1\nrelations:\n"), "{out}");
        assert_eq!(re, vec!["relations".to_string()]);
        let (m, p) = parse_lenient(&out);
        assert!(p.is_empty());
        assert!(m.get("relations").is_some());
    }
}
