//! Small helpers shared by the importers.

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::Value;

use crate::core::database::{Property, View};
use crate::core::error::CoreResult;
use crate::core::markdown;
use crate::core::node::{DueDate, Frontmatter, Node, NodeType};

/// A `type: database` note whose rows live in `rows_folder`.
pub fn database_node(title: &str, seed: &str, source: &str, rows_folder: &str, properties: &[Property], views: &[View], body: String) -> CoreResult<Node> {
    let mut fm = frontmatter(title, NodeType::Other("database".into()), seed, source);
    set(&mut fm, "source", serde_json::json!({ "folder": rows_folder }));
    set(&mut fm, "properties", serde_json::to_value(properties)?);
    set(&mut fm, "views", serde_json::to_value(views)?);
    Ok(Node::new(fm, body))
}

pub fn prop(key: &str, name: &str, kind: &str, options: Vec<String>) -> Property {
    Property { key: key.into(), name: name.into(), kind: kind.into(), options, ..Default::default() }
}

pub fn view(name: &str, kind: &str, group_by: Option<&str>) -> View {
    View { name: name.into(), kind: kind.into(), group_by: group_by.map(str::to_string), ..Default::default() }
}

/// A frontmatter with a stable id derived from `seed` (re-imports keep ids).
pub fn frontmatter(title: &str, node_type: NodeType, seed: &str, source: &str) -> Frontmatter {
    let mut fm = Frontmatter::new(clean_title(title), node_type);
    fm.id = markdown::derive_id(seed);
    fm.extra.insert("imported_from".into(), source.into());
    fm
}

/// Titles may not be empty or span lines.
pub fn clean_title(title: &str) -> String {
    let t = title.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = t.trim_matches(|c: char| c == '#' || c.is_whitespace());
    if t.is_empty() {
        "Untitled".into()
    } else {
        t.chars().take(200).collect()
    }
}

/// Set an extra frontmatter key from any JSON value (null and empty values are skipped).
pub fn set(fm: &mut Frontmatter, key: &str, value: impl Into<Value>) {
    let v: Value = value.into();
    let empty = match &v {
        Value::Null => true,
        Value::String(s) => s.trim().is_empty(),
        Value::Array(a) => a.is_empty(),
        _ => false,
    };
    if !empty {
        if let Ok(y) = serde_yaml::to_value(&v) {
            fm.extra.insert(key.to_string(), y);
        }
    }
}

pub fn decode_entities(s: &str) -> String {
    static NUM: Lazy<Regex> = Lazy::new(|| Regex::new(r"&#(x?)([0-9a-fA-F]+);").expect("regex"));
    let s = NUM.replace_all(s, |c: &regex::Captures<'_>| {
        let n = if c[1].is_empty() { c[2].parse::<u32>().ok() } else { u32::from_str_radix(&c[2], 16).ok() };
        n.and_then(char::from_u32).map(String::from).unwrap_or_default()
    });
    s.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&amp;", "&")
}

/// Rich text (HTML from Miro and Mural) to plain text with line breaks.
pub fn html_to_text(html: &str) -> String {
    static BREAK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)<br\s*/?>|</p>|</div>|</li>|</h[1-6]>").expect("regex"));
    static TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]+>").expect("regex"));
    let s = BREAK.replace_all(html, "\n");
    let s = TAG.replace_all(&s, "");
    let s = decode_entities(&s);
    let lines: Vec<&str> = s.lines().map(str::trim_end).collect();
    lines.join("\n").trim().to_string()
}

/// Decode `%20`-style escapes (Notion links).
pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| (b as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// An RFC 3339 instant (Trello, Jira Cloud, Miro) as local date-time.
pub fn instant_local(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim();
    DateTime::parse_from_rfc3339(s)
        .or_else(|_| DateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f%z"))
        .ok()
        .map(|d| d.with_timezone(&Local).naive_local())
}

/// Dates in the many spellings exports use. Returns a day or a date-time.
pub fn parse_date(s: &str) -> Option<DueDate> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(dt) = instant_local(s) {
        return Some(DueDate::DateTime(dt));
    }
    if let Ok(d) = s.parse::<DueDate>() {
        return Some(d);
    }
    const DATETIMES: &[&str] = &[
        "%d/%b/%y %I:%M %p",
        "%d/%b/%Y %I:%M %p",
        "%d/%b/%y %H:%M",
        "%B %d, %Y %I:%M %p",
        "%b %d, %Y %I:%M %p",
        "%B %d, %Y %H:%M",
        "%Y/%m/%d %H:%M",
        "%d.%m.%Y %H:%M",
        "%m/%d/%Y %I:%M %p",
        "%m/%d/%Y %H:%M",
    ];
    for f in DATETIMES {
        if let Ok(dt) = NaiveDateTime::parse_from_str(s, f) {
            return Some(DueDate::DateTime(dt));
        }
    }
    const DATES: &[&str] = &["%d/%b/%y", "%d/%b/%Y", "%B %d, %Y", "%b %d, %Y", "%Y/%m/%d", "%d.%m.%Y", "%m/%d/%Y", "%Y%m%d"];
    for f in DATES {
        if let Ok(d) = NaiveDate::parse_from_str(s, f) {
            return Some(DueDate::Date(d));
        }
    }
    None
}

/// Nearest JSON Canvas colour preset (1 red, 2 orange, 3 yellow, 4 green,
/// 5 cyan/blue, 6 purple) for a `#RRGGBB(AA)` colour. Greys map to none.
pub fn hex_to_preset(hex: &str) -> Option<&'static str> {
    let h = hex.trim().trim_start_matches('#');
    if h.len() < 6 {
        return None;
    }
    let c = |i: usize| u8::from_str_radix(h.get(i..i + 2)?, 16).ok().map(|v| v as f64 / 255.0);
    let (r, g, b) = (c(0)?, c(2)?, c(4)?);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let delta = max - min;
    if delta < 0.12 || max < 0.15 {
        return None;
    }
    let hue = if max == r {
        60.0 * (((g - b) / delta).rem_euclid(6.0))
    } else if max == g {
        60.0 * ((b - r) / delta + 2.0)
    } else {
        60.0 * ((r - g) / delta + 4.0)
    };
    Some(match hue {
        h if !(15.0..330.0).contains(&h) => "1",
        h if h < 40.0 => "2",
        h if h < 70.0 => "3",
        h if h < 165.0 => "4",
        h if h < 255.0 => "5",
        _ => "6",
    })
}

/// `#RRGGBBAA` → `#RRGGBB` (the board renders 6-digit colours).
pub fn hex6(hex: &str) -> Option<String> {
    let h = hex.trim().trim_start_matches('#');
    (h.len() >= 6 && h[..6].chars().all(|c| c.is_ascii_hexdigit())).then(|| format!("#{}", h[..6].to_ascii_uppercase()))
}

pub fn str_of<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

pub fn num_of(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|s| s.parse().ok())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers() {
        assert_eq!(html_to_text("<p>Hello <b>you</b></p><p>A &amp; B</p>"), "Hello you\nA & B");
        assert_eq!(percent_decode("My%20Page%20abc.md"), "My Page abc.md");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(parse_date("25/Nov/26 9:40 AM").unwrap().to_string(), "2026-11-25T09:40");
        assert_eq!(parse_date("November 25, 2026").unwrap().to_string(), "2026-11-25");
        assert_eq!(parse_date("2026/11/25").unwrap().to_string(), "2026-11-25");
        assert!(parse_date("soon").is_none());
        assert_eq!(hex_to_preset("#FCFE7DFF"), Some("3"));
        assert_eq!(hex_to_preset("#FF6B6B"), Some("1"));
        assert_eq!(hex_to_preset("#9AE6B4"), Some("4"));
        assert_eq!(hex_to_preset("#7DB9FC"), Some("5"));
        assert_eq!(hex_to_preset("#C9A7F5"), Some("6"));
        assert_eq!(hex_to_preset("#FFB347"), Some("2"));
        assert_eq!(hex_to_preset("#FAFAFA"), None);
        assert_eq!(hex6("#fafafaff").as_deref(), Some("#FAFAFA"));
        assert_eq!(clean_title("  # Big\n title "), "Big title");
    }
}
