//! Response budgets for agent tools: compact by default, and never larger
//! than `max_tokens` (estimated as bytes / 4, the same yardstick the agent
//! audit used). Long strings are cut and long lists shortened, and the
//! response says what was cut so the agent can ask for more.

use serde_json::{json, Map, Value};

/// Default budget for one response when the caller sets none.
pub const DEFAULT_MAX_TOKENS: usize = 6_000;
/// Hard ceiling, also with `detail: "full"`.
pub const MAX_TOKENS_CEILING: usize = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Budget {
    pub max_tokens: Option<usize>,
    pub full: bool,
}

impl Budget {
    /// Byte budget for the serialized response.
    pub fn bytes(&self) -> usize {
        let tokens = match (self.max_tokens, self.full) {
            (Some(t), _) => t.clamp(200, MAX_TOKENS_CEILING),
            (None, true) => MAX_TOKENS_CEILING,
            (None, false) => DEFAULT_MAX_TOKENS,
        };
        tokens * 4
    }
}

/// Take `max_tokens` and `detail` out of the arguments (the original tool
/// handlers never see them).
pub fn take(args: &mut Value) -> Budget {
    let mut b = Budget { max_tokens: None, full: false };
    if let Some(o) = args.as_object_mut() {
        b.max_tokens = o.remove("max_tokens").and_then(|v| v.as_u64()).map(|v| v as usize);
        b.full = matches!(o.remove("detail").as_ref().and_then(Value::as_str), Some("full"));
    }
    b
}

pub fn estimate_tokens(v: &Value) -> usize {
    serde_json::to_string(v).map(|s| s.len()).unwrap_or(0).div_ceil(4)
}

/// Drop `null` values and empty `tags` lists everywhere (compact mode).
pub fn prune(v: &mut Value) {
    match v {
        Value::Object(map) => {
            map.retain(|k, x| !(x.is_null() || (k == "tags" && x.as_array().is_some_and(|a| a.is_empty()))));
            for x in map.values_mut() {
                prune(x);
            }
        }
        Value::Array(list) => list.iter_mut().for_each(prune),
        _ => {}
    }
}

fn size(v: &Value) -> usize {
    serde_json::to_string(v).map(|s| s.len()).unwrap_or(0)
}

/// The biggest cuttable thing in `v`: an array with more than one item or a
/// string over 240 bytes. Returns (JSON pointer, its serialized size).
fn biggest(v: &Value, ptr: &str, best: &mut Option<(String, usize)>) {
    match v {
        Value::Array(list) => {
            let s = size(v);
            if list.len() > 1 && best.as_ref().is_none_or(|(_, b)| s > *b) {
                *best = Some((ptr.to_string(), s));
            }
            for (i, x) in list.iter().enumerate() {
                biggest(x, &format!("{ptr}/{i}"), best);
            }
        }
        Value::Object(map) => {
            for (k, x) in map {
                if k == "truncated" {
                    continue;
                }
                biggest(x, &format!("{ptr}/{}", k.replace('~', "~0").replace('/', "~1")), best);
            }
        }
        Value::String(s) if s.len() > 240 => {
            let n = s.len() + 2;
            if best.as_ref().is_none_or(|(_, b)| n > *b) {
                *best = Some((ptr.to_string(), n));
            }
        }
        _ => {}
    }
}

fn cut_string(s: &str, keep_bytes: usize) -> String {
    let mut end = keep_bytes.min(s.len());
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    // Prefer to stop at a line or sentence end.
    let head = &s[..end];
    let stop = head.rfind('\n').filter(|p| *p > end * 3 / 4).unwrap_or(end);
    let more = s[stop..].chars().count();
    format!("{}… [cut: {more} more characters]", &s[..stop])
}

/// Shrink `v` until it fits `max_bytes`. Notes what was cut in a top-level
/// `truncated` list (objects only).
pub fn fit(v: &mut Value, max_bytes: usize) {
    let mut notes: Vec<String> = Vec::new();
    for _ in 0..60 {
        let total = size(v);
        if total <= max_bytes {
            break;
        }
        let mut best = None;
        biggest(v, "", &mut best);
        let Some((ptr, part)) = best else { break };
        let excess = total - max_bytes;
        let Some(target) = v.pointer_mut(&ptr) else { break };
        let label = if ptr.is_empty() { "result".to_string() } else { ptr.trim_start_matches('/').replace('/', ".") };
        match target {
            Value::Array(list) => {
                let n = list.len();
                // Keep a share proportional to what must go, at least one item.
                let keep_ratio = (part.saturating_sub(excess) as f64 / part as f64).clamp(0.0, 0.9);
                let keep = ((n as f64 * keep_ratio) as usize).clamp(1, n - 1);
                list.truncate(keep);
                notes.push(format!("{label}: first {keep} of {n}"));
            }
            Value::String(s) => {
                let keep = part.saturating_sub(excess + 40).max(200);
                let n = s.chars().count();
                *s = cut_string(s, keep);
                notes.push(format!("{label}: cut ({n} characters in full)"));
            }
            _ => break,
        }
    }
    if notes.is_empty() {
        return;
    }
    notes.sort();
    notes.dedup_by(|a, b| a.split(':').next() == b.split(':').next());
    if let Value::Object(map) = v {
        map.insert(
            "truncated".into(),
            json!({"what": notes, "how_to_get_more": "raise max_tokens, use detail: \"full\", narrow the filters, or page with offset / section"}),
        );
    }
}

/// Apply the budget: compact unless `detail: "full"`, then fit.
pub fn finish(mut v: Value, budget: Budget) -> Value {
    if !budget.full {
        prune(&mut v);
    }
    fit(&mut v, budget.bytes());
    v
}

/// A JSON object from pairs, skipping `None`s (for building lean entries).
pub fn obj(pairs: Vec<(&str, Option<Value>)>) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        if let Some(v) = v {
            if !v.is_null() {
                m.insert(k.to_string(), v);
            }
        }
    }
    Value::Object(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prune_drops_nulls_and_empty_tags() {
        let mut v = json!({"a": null, "tags": [], "b": [{"c": null, "d": 1}]});
        prune(&mut v);
        assert_eq!(v, json!({"b": [{"d": 1}]}));
    }

    #[test]
    fn fit_cuts_the_biggest_parts_and_says_so() {
        let mut v = json!({"body": "x".repeat(20_000), "backlinks": (0..300).map(|i| json!({"path": format!("notes/n{i}.md")})).collect::<Vec<_>>()});
        fit(&mut v, 4_000);
        assert!(size(&v) <= 4_600, "{}", size(&v));
        assert!(!v["truncated"]["what"].as_array().unwrap().is_empty());
        assert!(v["body"].as_str().unwrap().contains("[cut:"));
        let mut small = json!({"a": 1});
        fit(&mut small, 100);
        assert!(small.get("truncated").is_none());
    }

    #[test]
    fn take_removes_budget_arguments() {
        let mut a = json!({"ref": "x", "max_tokens": 500, "detail": "full"});
        let b = take(&mut a);
        assert_eq!(a, json!({"ref": "x"}));
        assert_eq!(b, Budget { max_tokens: Some(500), full: true });
        assert_eq!(b.bytes(), 2000);
    }
}
