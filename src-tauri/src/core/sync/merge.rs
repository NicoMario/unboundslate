//! Three-way merges with the last synced version as the base.
//!
//! - Markdown: frontmatter per top-level key (each key's lines merged as a
//!   unit, so formatting is kept), the body per line (diff3).
//! - `.canvas.json` and `*.annotations.json`: structural merge. Arrays of
//!   objects with an `id` (canvas nodes and edges, annotations) are merged
//!   per id and per field, so a node moved on one device and edited on the
//!   other keeps both changes. Deleted-vs-edited elements are kept.
//! - Other text: per line.
//! - Binary files are not merged here (last writer wins + a conflict copy).
//!
//! Every merge yields two results that differ only where both sides
//! changed the same thing: `mine` (local wins) and `theirs` (remote wins).
//! `mine` is written in place; the other is kept for the conflict list.

use serde_json::{Map, Value};

/// Outcome of merging one file.
#[derive(Debug, Clone, PartialEq)]
pub struct Merged {
    pub mine: Vec<u8>,
    pub theirs: Vec<u8>,
    /// Places where both sides changed the same line, key or field.
    pub conflicts: usize,
    /// Human-readable notes (kept elements, conflicting keys).
    pub notes: Vec<String>,
}

/// How a path is merged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MergeKind {
    Markdown,
    Json,
    Text,
    Binary,
}

pub fn kind_of(path: &str) -> MergeKind {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".markdown") {
        MergeKind::Markdown
    } else if lower.ends_with(".canvas.json") || lower.ends_with(".annotations.json") {
        MergeKind::Json
    } else if [".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".mp3", ".m4a", ".wav", ".ogg", ".zip", ".mp4", ".mov"]
        .iter()
        .any(|e| lower.ends_with(e))
    {
        MergeKind::Binary
    } else {
        MergeKind::Text
    }
}

/// Merge `mine` and `theirs` given their common `base` (None when no
/// common version is known). Returns None for binary content.
pub fn merge_file(path: &str, base: Option<&[u8]>, mine: &[u8], theirs: &[u8]) -> Option<Merged> {
    let kind = kind_of(path);
    if kind == MergeKind::Binary {
        return None;
    }
    let (Ok(a), Ok(b)) = (std::str::from_utf8(mine), std::str::from_utf8(theirs)) else { return None };
    let base = match base.map(std::str::from_utf8) {
        Some(Ok(s)) => Some(s),
        Some(Err(_)) => None,
        None => None,
    };
    // --- data safety --- without a common version nothing can be merged:
    // treating both files as insertions into an empty base doubled the whole
    // note. Two different versions are one conflict; both are kept (mine in
    // place, theirs in the conflict list).
    if base.is_none() && a != b {
        return Some(Merged {
            mine: mine.to_vec(),
            theirs: theirs.to_vec(),
            conflicts: 1,
            notes: vec!["no common version is known: both versions are kept, nothing was merged".into()],
        });
    }
    let (m, t, conflicts, notes) = match kind {
        MergeKind::Markdown => merge_markdown(base, a, b),
        MergeKind::Json => match merge_json_text(base, a, b) {
            Some(r) => r,
            None => {
                let r = merge_text(base.unwrap_or(""), a, b);
                (r.0, r.1, r.2, vec![])
            }
        },
        _ => {
            let r = merge_text(base.unwrap_or(""), a, b);
            (r.0, r.1, r.2, vec![])
        }
    };
    Some(Merged { mine: m.into_bytes(), theirs: t.into_bytes(), conflicts, notes })
}

// ---------------------------------------------------------------------------
// Line diff (Myers) and diff3

/// Pairs `(i, j)` of equal elements in a longest common subsequence.
pub fn lcs_pairs<T: PartialEq>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let mut pre = 0;
    while pre < a.len() && pre < b.len() && a[pre] == b[pre] {
        pre += 1;
    }
    let mut suf = 0;
    while suf < a.len() - pre && suf < b.len() - pre && a[a.len() - 1 - suf] == b[b.len() - 1 - suf] {
        suf += 1;
    }
    let mut out: Vec<(usize, usize)> = (0..pre).map(|i| (i, i)).collect();
    let mid = myers(&a[pre..a.len() - suf], &b[pre..b.len() - suf]);
    out.extend(mid.into_iter().map(|(i, j)| (i + pre, j + pre)));
    out.extend((0..suf).map(|k| (a.len() - suf + k, b.len() - suf + k)));
    out
}

/// Myers' O(ND) greedy diff with a compact trace. Gives up (no matches) on
/// pathological inputs with more than 5000 differences.
fn myers<T: PartialEq>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let (n, m) = (a.len() as isize, b.len() as isize);
    if n == 0 || m == 0 {
        return vec![];
    }
    let max = (n + m) as usize;
    let off = max as isize;
    let mut v = vec![0isize; 2 * max + 2];
    // trace[d] = v[-d..=d] at the start of round d.
    let mut trace: Vec<Vec<isize>> = Vec::new();
    let mut found = None;
    'outer: for d in 0..=(max as isize).min(5000) {
        trace.push(v[(off - d) as usize..=(off + d) as usize].to_vec());
        let mut k = -d;
        while k <= d {
            let idx = (k + off) as usize;
            let mut x = if k == -d || (k != d && v[idx - 1] < v[idx + 1]) { v[idx + 1] } else { v[idx - 1] + 1 };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[idx] = x;
            if x >= n && y >= m {
                found = Some(d);
                break 'outer;
            }
            k += 2;
        }
    }
    let Some(dfinal) = found else { return vec![] };
    let at = |t: &Vec<isize>, d: isize, k: isize| t[(k + d) as usize];
    let (mut x, mut y) = (n, m);
    let mut out = Vec::new();
    for d in (1..=dfinal).rev() {
        let t = &trace[d as usize];
        let k = x - y;
        let prev_k = if k == -d || (k != d && at(t, d, k - 1) < at(t, d, k + 1)) { k + 1 } else { k - 1 };
        let prev_x = at(t, d, prev_k);
        let prev_y = prev_x - prev_k;
        while x > prev_x && y > prev_y {
            x -= 1;
            y -= 1;
            out.push((x as usize, y as usize));
        }
        x = prev_x;
        y = prev_y;
    }
    while x > 0 && y > 0 {
        x -= 1;
        y -= 1;
        out.push((x as usize, y as usize));
    }
    out.reverse();
    out
}

fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

/// diff3 over lines. Returns (mine, theirs, conflicting hunks).
/// Insertions by both sides at the same place (nothing removed) are kept
/// in both orders' union: mine's lines first, then theirs.
pub fn merge_text(base: &str, a: &str, b: &str) -> (String, String, usize) {
    if a == b {
        return (a.into(), a.into(), 0);
    }
    if base == a {
        return (b.into(), b.into(), 0);
    }
    if base == b {
        return (a.into(), a.into(), 0);
    }
    // Compare lines with a trailing newline so an appended line does not
    // turn the old last line into a change.
    let all_missing = [base, a, b].iter().all(|s| !s.is_empty() && !s.ends_with('\n'));
    let norm = |s: &str| if s.is_empty() || s.ends_with('\n') { s.to_string() } else { format!("{s}\n") };
    let (base_s, a_s, b_s) = (norm(base), norm(a), norm(b));
    let (o, x, y) = (lines(&base_s), lines(&a_s), lines(&b_s));
    let mut ma = vec![None; o.len()];
    for (i, j) in lcs_pairs(&o, &x) {
        ma[i] = Some(j);
    }
    let mut mb = vec![None; o.len()];
    for (i, k) in lcs_pairs(&o, &y) {
        mb[i] = Some(k);
    }
    let (mut mine, mut theirs, mut conflicts) = (String::new(), String::new(), 0);
    let (mut i, mut j, mut k) = (0usize, 0usize, 0usize);
    loop {
        let stable = (i..o.len()).find(|&l| ma[l].is_some() && mb[l].is_some());
        let (l, ja, kb) = match stable {
            Some(l) => (l, ma[l].unwrap(), mb[l].unwrap()),
            None => (o.len(), x.len(), y.len()),
        };
        let (op, xp, yp) = (&o[i..l], &x[j..ja], &y[k..kb]);
        if !(op.is_empty() && xp.is_empty() && yp.is_empty()) {
            let (xs, ys) = (xp.concat(), yp.concat());
            if xp == op {
                mine.push_str(&ys);
                theirs.push_str(&ys);
            } else if yp == op || xp == yp {
                mine.push_str(&xs);
                theirs.push_str(&xs);
            } else if op.is_empty() {
                // --- data safety --- one insertion contains the other: no doubling.
                if xp.starts_with(yp) || xp.ends_with(yp) {
                    mine.push_str(&xs);
                    theirs.push_str(&xs);
                } else if yp.starts_with(xp) || yp.ends_with(xp) {
                    mine.push_str(&ys);
                    theirs.push_str(&ys);
                } else {
                    mine.push_str(&xs);
                    mine.push_str(&ys);
                    theirs.push_str(&ys);
                    theirs.push_str(&xs);
                }
            } else if let Some(merged) = merge_adjacent(op, xp, yp) {
                // --- data safety --- an insertion next to the other side's
                // change, or deletions on both sides, do not overlap.
                mine.push_str(&merged);
                theirs.push_str(&merged);
            } else {
                conflicts += 1;
                mine.push_str(&xs);
                theirs.push_str(&ys);
            }
        }
        match stable {
            Some(l) => {
                mine.push_str(o[l]);
                theirs.push_str(o[l]);
                i = l + 1;
                j = ja + 1;
                k = kb + 1;
            }
            None => break,
        }
    }
    if all_missing {
        for s in [&mut mine, &mut theirs] {
            if s.ends_with('\n') {
                s.pop();
            }
        }
    }
    (mine, theirs, conflicts)
}

// --- data safety ---
/// Resolve a diff3 region that only looks like a conflict:
/// - both sides only deleted lines of the base region: keep the lines both kept;
/// - one side kept the whole base region and inserted lines before or after
///   it, the other changed the region: the change plus the insertion.
fn merge_adjacent(op: &[&str], xp: &[&str], yp: &[&str]) -> Option<String> {
    let kept = |side: &[&str]| -> Option<Vec<bool>> {
        let pairs = lcs_pairs(op, side);
        (pairs.len() == side.len()).then(|| {
            let mut k = vec![false; op.len()];
            for (i, _) in pairs {
                k[i] = true;
            }
            k
        })
    };
    if let (Some(kx), Some(ky)) = (kept(xp), kept(yp)) {
        return Some(op.iter().enumerate().filter(|(i, _)| kx[*i] && ky[*i]).map(|(_, l)| *l).collect());
    }
    let around = |side: &[&str], other: &[&str]| -> Option<String> {
        if side.len() > op.len() && side.starts_with(op) {
            return Some(other.concat() + &side[op.len()..].concat());
        }
        if side.len() > op.len() && side.ends_with(op) {
            return Some(side[..side.len() - op.len()].concat() + &other.concat());
        }
        None
    };
    around(xp, yp).or_else(|| around(yp, xp))
}

// ---------------------------------------------------------------------------
// Markdown: frontmatter per key, body per line

/// Split `---\n…\n---\n` frontmatter from the body.
pub fn split_frontmatter(text: &str) -> (Option<&str>, &str) {
    let rest = if let Some(r) = text.strip_prefix("---\n") {
        r
    } else if let Some(r) = text.strip_prefix("---\r\n") {
        r
    } else {
        return (None, text);
    };
    let mut pos = 0;
    for line in rest.split_inclusive('\n') {
        let t = line.trim_end_matches(['\r', '\n']);
        if t == "---" || t == "..." {
            return (Some(&rest[..pos]), &rest[pos + line.len()..]);
        }
        pos += line.len();
    }
    (None, text)
}

/// Top-level YAML keys with their full text (key line + indented lines).
/// Leading comments or blank lines go to the key `""`.
fn key_blocks(yaml: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for line in yaml.split_inclusive('\n') {
        let top = !line.starts_with([' ', '\t', '-', '#']) && !line.trim().is_empty();
        let key = if top { line.split(':').next().map(|k| k.trim().trim_matches(['"', '\'']).to_string()) } else { None };
        match key {
            Some(k) if line.contains(':') => out.push((k, line.to_string())),
            _ => match out.last_mut() {
                Some(last) => last.1.push_str(line),
                None => out.push((String::new(), line.to_string())),
            },
        }
    }
    out
}

type Pick = (Option<String>, Option<String>, bool);

/// Three-way merge of one optional value: (mine, theirs, conflict).
fn pick(base: Option<&String>, a: Option<&String>, b: Option<&String>) -> Pick {
    if a == b {
        (a.cloned(), a.cloned(), false)
    } else if base == a {
        (b.cloned(), b.cloned(), false)
    } else if base == b {
        (a.cloned(), a.cloned(), false)
    } else {
        (a.cloned(), b.cloned(), true)
    }
}

fn merge_frontmatter(base: Option<&str>, a: Option<&str>, b: Option<&str>) -> (Option<String>, Option<String>, usize, Vec<String>) {
    if a == b {
        return (a.map(str::to_string), a.map(str::to_string), 0, vec![]);
    }
    if base == a {
        return (b.map(str::to_string), b.map(str::to_string), 0, vec![]);
    }
    if base == b {
        return (a.map(str::to_string), a.map(str::to_string), 0, vec![]);
    }
    let (ob, ab, bb) = (key_blocks(base.unwrap_or("")), key_blocks(a.unwrap_or("")), key_blocks(b.unwrap_or("")));
    let get = |v: &Vec<(String, String)>, k: &str| v.iter().find(|(key, _)| key == k).map(|(_, t)| t.clone());
    let mut keys: Vec<String> = ab.iter().map(|(k, _)| k.clone()).collect();
    for (k, _) in &bb {
        if !keys.contains(k) {
            keys.push(k.clone());
        }
    }
    let (mut mine, mut theirs, mut conflicts, mut notes) = (String::new(), String::new(), 0, vec![]);
    for k in keys {
        let (m, t, c) = match pick(get(&ob, &k).as_ref(), get(&ab, &k).as_ref(), get(&bb, &k).as_ref()) {
            // Removed on one side, edited on the other: the edit is kept.
            (None, Some(x), true) | (Some(x), None, true) => {
                notes.push(format!("kept frontmatter `{k}`: removed on one device, changed on the other"));
                (Some(x.clone()), Some(x), false)
            }
            other => other,
        };
        if c {
            conflicts += 1;
            notes.push(format!("frontmatter `{k}` changed on both devices"));
        }
        if let Some(m) = m {
            mine.push_str(&m);
        }
        if let Some(t) = t {
            theirs.push_str(&t);
        }
    }
    let wrap = |s: String, had: bool| if s.is_empty() && !had { None } else { Some(s) };
    let had = a.is_some() || b.is_some();
    (wrap(mine, had), wrap(theirs, had), conflicts, notes)
}

fn join_markdown(fm: Option<String>, body: &str) -> String {
    match fm {
        Some(f) => {
            let nl = if f.is_empty() || f.ends_with('\n') { "" } else { "\n" };
            format!("---\n{f}{nl}---\n{body}")
        }
        None => body.to_string(),
    }
}

fn merge_markdown(base: Option<&str>, a: &str, b: &str) -> (String, String, usize, Vec<String>) {
    let (of, obody) = base.map(split_frontmatter).unwrap_or((None, ""));
    let (af, abody) = split_frontmatter(a);
    let (bf, bbody) = split_frontmatter(b);
    let (fm_mine, fm_theirs, fc, notes) = merge_frontmatter(of, af, bf);
    let (body_mine, body_theirs, bc) = merge_text(obody, abody, bbody);
    (join_markdown(fm_mine, &body_mine), join_markdown(fm_theirs, &body_theirs), fc + bc, notes)
}

// ---------------------------------------------------------------------------
// JSON Canvas and annotation layers: per id, per field

struct JsonMerge {
    conflicts: usize,
    notes: Vec<String>,
}

fn id_array(v: &Value) -> Option<Vec<(&str, &Value)>> {
    let arr = v.as_array()?;
    arr.iter().map(|item| item.get("id").and_then(Value::as_str).map(|id| (id, item))).collect()
}

impl JsonMerge {
    /// Merge one value. Returns (mine, theirs); None = absent.
    fn value(&mut self, at: &str, base: Option<&Value>, a: Option<&Value>, b: Option<&Value>) -> (Option<Value>, Option<Value>) {
        if a == b {
            return (a.cloned(), a.cloned());
        }
        if base == a {
            return (b.cloned(), b.cloned());
        }
        if base == b {
            return (a.cloned(), a.cloned());
        }
        match (a, b) {
            // Removed on one side, changed on the other: keep the change.
            (None, Some(x)) | (Some(x), None) => {
                self.notes.push(format!("kept {at}: removed on one device, changed on the other"));
                (Some(x.clone()), Some(x.clone()))
            }
            (Some(Value::Object(ao)), Some(Value::Object(bo))) => {
                let empty = Map::new();
                let bobj = base.and_then(Value::as_object).unwrap_or(&empty);
                let (m, t) = self.object(at, bobj, ao, bo);
                (Some(Value::Object(m)), Some(Value::Object(t)))
            }
            (Some(av @ Value::Array(_)), Some(bv @ Value::Array(_))) if id_array(av).is_some() && id_array(bv).is_some() => {
                let base_items = base.and_then(id_array).unwrap_or_default();
                let (m, t) = self.id_list(at, &base_items, &id_array(av).unwrap(), &id_array(bv).unwrap());
                (Some(Value::Array(m)), Some(Value::Array(t)))
            }
            (Some(x), Some(y)) => {
                self.conflicts += 1;
                self.notes.push(format!("{at} changed on both devices"));
                (Some(x.clone()), Some(y.clone()))
            }
            (None, None) => (None, None),
        }
    }

    fn object(&mut self, at: &str, base: &Map<String, Value>, a: &Map<String, Value>, b: &Map<String, Value>) -> (Map<String, Value>, Map<String, Value>) {
        let mut keys: Vec<&String> = a.keys().collect();
        keys.extend(b.keys().filter(|k| !a.contains_key(*k)));
        let (mut m, mut t) = (Map::new(), Map::new());
        for k in keys {
            let path = if at.is_empty() { k.clone() } else { format!("{at}.{k}") };
            let (mv, tv) = self.value(&path, base.get(k), a.get(k), b.get(k));
            if let Some(v) = mv {
                m.insert(k.clone(), v);
            }
            if let Some(v) = tv {
                t.insert(k.clone(), v);
            }
        }
        (m, t)
    }

    /// Merge arrays of objects by id; order follows mine, new ones from
    /// theirs are inserted after their predecessor.
    fn id_list(&mut self, at: &str, base: &[(&str, &Value)], a: &[(&str, &Value)], b: &[(&str, &Value)]) -> (Vec<Value>, Vec<Value>) {
        let find = |list: &[(&str, &Value)], id: &str| list.iter().find(|(i, _)| *i == id).map(|(_, v)| (*v).clone());
        let mut order: Vec<&str> = a.iter().map(|(id, _)| *id).collect();
        for (pos, (id, _)) in b.iter().enumerate() {
            if order.contains(id) {
                continue;
            }
            let after = b[..pos].iter().rev().find_map(|(p, _)| order.iter().position(|o| o == p));
            match after {
                Some(i) => order.insert(i + 1, id),
                None => order.insert(0, id),
            }
        }
        let (mut m, mut t) = (Vec::new(), Vec::new());
        for id in order {
            let (bv, av, tv) = (find(base, id), find(a, id), find(b, id));
            let label = format!("{at}[{id}]");
            let (mv, tv) = self.value(&label, bv.as_ref(), av.as_ref(), tv.as_ref());
            if let Some(v) = mv {
                m.push(v);
            }
            if let Some(v) = tv {
                t.push(v);
            }
        }
        (m, t)
    }
}

/// Edges whose endpoint was removed on one side: bring the node back from
/// whichever version still has it, so no connection is lost.
fn restore_edge_endpoints(merged: &mut Value, sources: &[Option<&Value>]) -> Vec<String> {
    let mut notes = vec![];
    let Some(obj) = merged.as_object_mut() else { return notes };
    let ends: Vec<String> = obj
        .get("edges")
        .and_then(Value::as_array)
        .map(|es| es.iter().flat_map(|e| ["fromNode", "toNode"].map(|k| e.get(k).and_then(Value::as_str).unwrap_or("").to_string())).collect())
        .unwrap_or_default();
    let Some(nodes) = obj.get_mut("nodes").and_then(Value::as_array_mut) else { return notes };
    for end in ends {
        if end.is_empty() || nodes.iter().any(|n| n.get("id").and_then(Value::as_str) == Some(&end)) {
            continue;
        }
        let found = sources.iter().flatten().find_map(|s| {
            s.get("nodes")?.as_array()?.iter().find(|n| n.get("id").and_then(Value::as_str) == Some(&end)).cloned()
        });
        if let Some(n) = found {
            notes.push(format!("kept node {end}: a connection still points to it"));
            nodes.push(n);
        }
    }
    notes
}

fn merge_json_text(base: Option<&str>, a: &str, b: &str) -> Option<(String, String, usize, Vec<String>)> {
    let av: Value = serde_json::from_str(a).ok()?;
    let bv: Value = serde_json::from_str(b).ok()?;
    let ov: Option<Value> = base.and_then(|s| serde_json::from_str(s).ok());
    if !av.is_object() || !bv.is_object() {
        return None;
    }
    let mut jm = JsonMerge { conflicts: 0, notes: vec![] };
    let (m, t) = jm.value("", ov.as_ref(), Some(&av), Some(&bv));
    let (mut m, mut t) = (m.unwrap_or(Value::Null), t.unwrap_or(Value::Null));
    let sources = [Some(&av), Some(&bv), ov.as_ref()];
    jm.notes.extend(restore_edge_endpoints(&mut m, &sources));
    restore_edge_endpoints(&mut t, &sources);
    let out = |v: &Value| serde_json::to_string_pretty(v).map(|s| s + "\n").ok();
    // Unchanged results keep the exact bytes of a side.
    let pick = |v: &Value| if *v == av { Some(a.to_string()) } else if *v == bv { Some(b.to_string()) } else { out(v) };
    Some((pick(&m)?, pick(&t)?, jm.conflicts, jm.notes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn md(path: &str, base: &str, a: &str, b: &str) -> Merged {
        merge_file(path, Some(base.as_bytes()), a.as_bytes(), b.as_bytes()).unwrap()
    }
    fn s(v: &[u8]) -> &str {
        std::str::from_utf8(v).unwrap()
    }

    #[test]
    fn lcs_is_minimal() {
        let a: Vec<char> = "ABCABBA".chars().collect();
        let b: Vec<char> = "CBABAC".chars().collect();
        assert_eq!(lcs_pairs(&a, &b).len(), 4);
        assert!(lcs_pairs::<char>(&[], &['a']).is_empty());
    }

    #[test]
    fn markdown_edits_in_different_lines_merge_cleanly() {
        let base = "# Plan\n\nOne\nTwo\nThree\n";
        let a = "# Plan\n\nOne (mine)\nTwo\nThree\n";
        let b = "# Plan\n\nOne\nTwo\nThree (theirs)\n";
        let m = md("n.md", base, a, b);
        assert_eq!(m.conflicts, 0);
        assert_eq!(s(&m.mine), "# Plan\n\nOne (mine)\nTwo\nThree (theirs)\n");
        assert_eq!(m.mine, m.theirs);
    }

    #[test]
    fn markdown_same_line_is_a_conflict_and_keeps_both_versions() {
        let base = "a\nshared line\nz\n";
        let m = md("n.md", base, "a\nshared line, mine\nz\n", "a\nshared line, theirs\nz\n");
        assert_eq!(m.conflicts, 1);
        assert_eq!(s(&m.mine), "a\nshared line, mine\nz\n");
        assert_eq!(s(&m.theirs), "a\nshared line, theirs\nz\n");
    }

    #[test]
    fn concurrent_appends_are_both_kept() {
        let m = md("n.md", "- one\n", "- one\n- two\n", "- one\n- three\n");
        assert_eq!(m.conflicts, 0);
        assert_eq!(s(&m.mine), "- one\n- two\n- three\n");
        // No trailing newline anywhere: none is added.
        let m = md("t.txt", "x", "x\ny", "x\nz");
        assert_eq!(s(&m.mine), "x\ny\nz");
    }

    #[test]
    fn frontmatter_merges_per_key() {
        let base = "---\nid: n1\ntitle: Plan\nstatus: todo\ntags:\n  - a\n---\nBody\n";
        let a = "---\nid: n1\ntitle: Plan v2\nstatus: todo\ntags:\n  - a\n---\nBody\n";
        let b = "---\nid: n1\ntitle: Plan\nstatus: done\ntags:\n  - a\n  - b\ndue_date: 2026-12-01\n---\nBody, edited\n";
        let m = md("n.md", base, a, b);
        assert_eq!(m.conflicts, 0, "{:?}", m.notes);
        assert_eq!(s(&m.mine), "---\nid: n1\ntitle: Plan v2\nstatus: done\ntags:\n  - a\n  - b\ndue_date: 2026-12-01\n---\nBody, edited\n");

        let c = "---\nid: n1\ntitle: Plan (theirs)\nstatus: todo\ntags:\n  - a\n---\nBody\n";
        let m = md("n.md", base, a, c);
        assert_eq!(m.conflicts, 1);
        assert!(s(&m.mine).contains("title: Plan v2") && s(&m.theirs).contains("title: Plan (theirs)"));
        assert!(m.notes[0].contains("title"));
    }

    // --- data safety ---
    #[test]
    fn markdown_without_base_is_a_conflict_and_never_doubled() {
        let m = merge_file("n.md", None, b"mine\n", b"theirs\n").unwrap();
        assert_eq!(m.conflicts, 1, "no common version: a conflict, not two insertions");
        assert_eq!(s(&m.mine), "mine\n");
        assert_eq!(s(&m.theirs), "theirs\n");
        // A 100-line note that differs in one line stays 100 lines.
        let a: String = (0..100).map(|i| format!("line {i}\n")).collect();
        let b = a.replace("line 50\n", "line 50 (edited)\n");
        let m = merge_file("n.md", None, a.as_bytes(), b.as_bytes()).unwrap();
        assert_eq!((m.conflicts, s(&m.mine).lines().count(), s(&m.theirs).lines().count()), (1, 100, 100));
        // Identical files without a base are simply equal.
        assert_eq!(merge_file("n.md", None, a.as_bytes(), a.as_bytes()).unwrap().conflicts, 0);
        // JSON and plain text too.
        assert_eq!(merge_file("b.canvas.json", None, b"{\"nodes\":[]}", b"{\"nodes\":[{\"id\":\"x\"}]}").unwrap().conflicts, 1);
        assert_eq!(merge_file("t.txt", None, b"a", b"b").unwrap().conflicts, 1);
    }

    // --- data safety ---
    #[test]
    fn overlapping_insertions_and_adjacent_changes_are_not_doubled() {
        // Both appended, one appended more: the longer one, not both.
        let m = md("n.md", "- one\n", "- one\n- two\n", "- one\n- two\n- three\n");
        assert_eq!((m.conflicts, s(&m.mine)), (0, "- one\n- two\n- three\n"));
        // An append right after a line the other side removed.
        let m = md("n.md", "x\nA\n", "x\nA\nB\n", "x\n");
        assert_eq!((m.conflicts, s(&m.mine)), (0, "x\nB\n"));
        // Each side removed a different one of two adjacent lines.
        let m = md("n.md", "x\nA\nB\n", "x\nB\n", "x\nA\n");
        assert_eq!((m.conflicts, s(&m.mine)), (0, "x\n"));
        // A real overlap stays a conflict.
        let m = md("n.md", "x\nA\n", "x\nA1\n", "x\nA2\n");
        assert_eq!(m.conflicts, 1);
    }

    fn canvas(nodes: Value, edges: Value) -> String {
        serde_json::to_string_pretty(&json!({"nodes": nodes, "edges": edges})).unwrap()
    }

    #[test]
    fn canvas_node_moved_on_one_side_and_edited_on_the_other() {
        let base = canvas(json!([{"id": "n1", "type": "text", "x": 0, "y": 0, "text": "Idea"}, {"id": "n2", "type": "text", "x": 100, "y": 0, "text": "B"}]), json!([]));
        let a = canvas(json!([{"id": "n1", "type": "text", "x": 40, "y": 80, "text": "Idea"}, {"id": "n2", "type": "text", "x": 100, "y": 0, "text": "B"}]), json!([]));
        let b = canvas(
            json!([{"id": "n1", "type": "text", "x": 0, "y": 0, "text": "Idea, refined"}, {"id": "n2", "type": "text", "x": 100, "y": 0, "text": "B"}, {"id": "n3", "type": "sticky", "x": 0, "y": 200, "text": "New"}]),
            json!([{"id": "e1", "fromNode": "n1", "toNode": "n3"}]),
        );
        let m = md("board.canvas.json", &base, &a, &b);
        assert_eq!(m.conflicts, 0);
        let v: Value = serde_json::from_slice(&m.mine).unwrap();
        assert_eq!(v["nodes"][0], json!({"id": "n1", "type": "text", "x": 40, "y": 80, "text": "Idea, refined"}));
        assert_eq!(v["nodes"][2]["id"], "n3");
        assert_eq!(v["edges"][0]["id"], "e1");
    }

    #[test]
    fn canvas_deleted_node_vs_edit_and_dangling_edges() {
        let base = canvas(json!([{"id": "n1", "text": "A"}, {"id": "n2", "text": "B"}]), json!([]));
        // Mine deletes n2; theirs edits n2.
        let a = canvas(json!([{"id": "n1", "text": "A"}]), json!([]));
        let b = canvas(json!([{"id": "n1", "text": "A"}, {"id": "n2", "text": "B, edited"}]), json!([]));
        let m = md("b.canvas.json", &base, &a, &b);
        let v: Value = serde_json::from_slice(&m.mine).unwrap();
        assert_eq!(v["nodes"][1]["text"], "B, edited", "the edit survives the delete");
        assert!(m.notes.iter().any(|n| n.contains("n2")));

        // Mine deletes n2; theirs connects n1 → n2 without editing n2.
        let c = canvas(json!([{"id": "n1", "text": "A"}, {"id": "n2", "text": "B"}]), json!([{"id": "e1", "fromNode": "n1", "toNode": "n2"}]));
        let m = md("b.canvas.json", &base, &a, &c);
        let v: Value = serde_json::from_slice(&m.mine).unwrap();
        assert_eq!(v["nodes"].as_array().unwrap().len(), 2, "n2 restored for the new edge");

        // Same field on both sides: a conflict with both values kept.
        let d = canvas(json!([{"id": "n1", "text": "A mine"}, {"id": "n2", "text": "B"}]), json!([]));
        let e = canvas(json!([{"id": "n1", "text": "A theirs"}, {"id": "n2", "text": "B"}]), json!([]));
        let m = md("b.canvas.json", &base, &d, &e);
        assert_eq!(m.conflicts, 1);
        assert!(s(&m.mine).contains("A mine") && s(&m.theirs).contains("A theirs"));
    }

    #[test]
    fn annotations_merge_per_id() {
        let base = r#"{"version":1,"asset":"a.pdf","annotations":[{"id":"h1","kind":"highlight","page":1,"text":"x"}]}"#;
        let a = r#"{"version":1,"asset":"a.pdf","annotations":[{"id":"h1","kind":"highlight","page":1,"text":"x","note":"mine"}]}"#;
        let b = r#"{"version":1,"asset":"a.pdf","annotations":[{"id":"h1","kind":"highlight","page":1,"text":"x"},{"id":"h2","kind":"ink","page":2}]}"#;
        let m = md("assets/a.pdf.annotations.json", base, a, b);
        assert_eq!(m.conflicts, 0);
        let v: Value = serde_json::from_slice(&m.mine).unwrap();
        assert_eq!(v["annotations"][0]["note"], "mine");
        assert_eq!(v["annotations"][1]["id"], "h2");
    }

    #[test]
    fn binary_is_not_merged() {
        assert!(merge_file("assets/x.png", None, b"\x89PNG", b"\x89PNH").is_none());
        assert!(merge_file("notes/x.md", None, b"\xff\xfe", b"ok").is_none());
        assert_eq!(kind_of("a/b.CANVAS.json"), MergeKind::Json);
    }
}
