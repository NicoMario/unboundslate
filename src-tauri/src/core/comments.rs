//! --- history ---
//! Inline comments on notes, stored next to the vault's other user data in
//! `.unboundslate/comments/<note key>.json`, never in the Markdown.
//!
//! A thread is anchored like a W3C Web Annotation `TextQuoteSelector`: the
//! quoted text plus up to 32 characters of context before (`prefix`) and
//! after (`suffix`), and a position hint. Anchors are found again in the
//! note's plain text (the Markdown with its markup characters left out):
//!
//! 1. the exact quote (whitespace-insensitive); several matches are told
//!    apart by the context, then by the hint;
//! 2. fuzzy: the text between the old context (`prefix … suffix`), or
//!    between the quote's first and last words, when it is similar enough
//!    to the old quote (edits inside the quote);
//! 3. otherwise the thread is **orphaned**: kept with its quote and shown in
//!    the comments column, never deleted.
//!
//! The same algorithm runs in the editor (`src/comments/anchor.ts`) for the
//! highlights; `src-tauri/tests/anchor-cases.json` holds the shared cases.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::error::{CoreError, CoreResult};
use super::history::note_key;
use super::markdown;
use super::vault::{Vault, META_DIR};

pub const DIR: &str = "comments";
const CONTEXT: usize = 32;
const MAX_QUOTE: usize = 2000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Anchor {
    pub quote: String,
    #[serde(default)]
    pub prefix: String,
    #[serde(default)]
    pub suffix: String,
    /// Character offset of the quote in the plain text when anchored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<usize>,
    /// A block id (`^id`) of the paragraph, when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CommentAuthor {
    /// `you`, `agent` or `extension`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl CommentAuthor {
    pub fn you(name: Option<String>) -> Self {
        Self { kind: "you".into(), name }
    }
    pub fn agent(name: Option<&str>) -> Self {
        match name.map(str::trim).filter(|n| !n.is_empty()) {
            Some(n) if n.starts_with("extension:") => Self { kind: "extension".into(), name: Some(n.trim_start_matches("extension:").into()) },
            n => Self { kind: "agent".into(), name: n.map(str::to_string) },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Comment {
    pub id: String,
    pub author: CommentAuthor,
    pub at: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edited_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Thread {
    pub id: String,
    pub anchor: Anchor,
    /// `open` or `resolved`.
    pub status: String,
    pub created_at: String,
    pub comments: Vec<Comment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_by: Option<CommentAuthor>,
    /// The quote was not found after the last save (kept, never deleted).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub orphaned: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CommentFile {
    #[serde(default = "one")]
    pub version: u32,
    pub note_id: String,
    pub path: String,
    pub threads: Vec<Thread>,
}

fn one() -> u32 {
    1
}

/// Where a thread is in the current note.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Located {
    pub thread: Thread,
    /// `exact`, `fuzzy` or `orphaned`.
    pub state: String,
    /// Character range in the plain text, and the 1-based line in the Markdown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
    /// The text the anchor covers now (differs from the quote after a fuzzy match).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found: Option<String>,
}

// ---------------------------------------------------------------------------
// Plain text of a Markdown body

/// The text a reader sees, with a map from each character to its byte
/// offset in `md`. Markup is dropped: heading and list markers, quote `>`,
/// emphasis characters, backticks, link targets (`[t](u)` → `t`,
/// `[[a|b]]` → `b`), block ids and image embeds.
pub fn plain_text(md: &str) -> (Vec<char>, Vec<usize>) {
    let mut out = Vec::with_capacity(md.len());
    let mut map = Vec::with_capacity(md.len());
    let mut offset = 0;
    for line in md.split_inclusive('\n') {
        let body = line.trim_end_matches(['\n', '\r']);
        let mut i = 0;
        // Leading markers.
        loop {
            let rest = &body[i..];
            let ws = rest.len() - rest.trim_start_matches([' ', '\t']).len();
            let r = &rest[ws..];
            let skip = if r.starts_with("> ") {
                ws + 2
            } else if r == ">" {
                ws + 1
            } else if let Some(h) = r.strip_prefix('#') {
                let n = 1 + h.len() - h.trim_start_matches('#').len();
                if n <= 6 && r[n..].starts_with(' ') { ws + n + 1 } else { 0 }
            } else if r.starts_with("- [ ] ") || r.starts_with("- [x] ") || r.starts_with("- [X] ") || r.starts_with("* [ ] ") {
                ws + 6
            } else if r.starts_with("- ") || r.starts_with("* ") || r.starts_with("+ ") {
                ws + 2
            } else {
                let digits = r.len() - r.trim_start_matches(|c: char| c.is_ascii_digit()).len();
                if digits > 0 && digits < 10 && (r[digits..].starts_with(". ") || r[digits..].starts_with(") ")) { ws + digits + 2 } else { 0 }
            };
            if skip == 0 {
                break;
            }
            i += skip;
        }
        // Callout header `[!note] Title` → `Title`.
        if body[i..].starts_with("[!") {
            if let Some(close) = body[i..].find(']') {
                i += close + 1;
                let r = &body[i..];
                i += r.len() - r.trim_start_matches(['+', '-', ' ']).len();
            }
        }
        // Trailing block id ` ^id`.
        let mut end = body.len();
        if let Some(pos) = body.rfind(" ^") {
            if body[pos + 2..].chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && pos + 2 < body.len() && pos >= i {
                end = pos;
            }
        }
        while i < end {
            let rest = &body[i..end];
            let c = rest.chars().next().expect("char");
            // Wikilinks and embeds.
            if rest.starts_with("![[") || rest.starts_with("[[") {
                let embed = rest.starts_with('!');
                let open = if embed { 3 } else { 2 };
                if let Some(close) = rest[open..].find("]]") {
                    let inner = &rest[open..open + close];
                    if !embed {
                        let (shown, at) = match inner.rfind('|') {
                            Some(p) => (&inner[p + 1..], open + p + 1),
                            None => (inner, open),
                        };
                        for (k, ch) in shown.char_indices() {
                            out.push(ch);
                            map.push(offset + i + at + k);
                        }
                    }
                    i += open + close + 2;
                    continue;
                }
            }
            // Images and links.
            if rest.starts_with("![") || rest.starts_with('[') {
                let img = rest.starts_with('!');
                let open = if img { 2 } else { 1 };
                if let Some(close) = rest[open..].find("](") {
                    if let Some(paren) = rest[open + close + 2..].find(')') {
                        if !img {
                            let shown = &rest[open..open + close];
                            for (k, ch) in shown.char_indices() {
                                if !matches!(ch, '*' | '`') {
                                    out.push(ch);
                                    map.push(offset + i + open + k);
                                }
                            }
                        }
                        i += open + close + 2 + paren + 1;
                        continue;
                    }
                }
            }
            let prev = if i == 0 { ' ' } else { body[..i].chars().next_back().unwrap_or(' ') };
            let next = rest[c.len_utf8()..].chars().next().unwrap_or(' ');
            let markup = match c {
                '*' | '`' => true,
                '~' | '=' => next == c || prev == c,
                '_' => !prev.is_alphanumeric() || !next.is_alphanumeric(),
                '\\' => next.is_ascii_punctuation(),
                _ => false,
            };
            if !markup {
                out.push(c);
                map.push(offset + i);
            }
            i += c.len_utf8();
        }
        if line.ends_with('\n') {
            out.push('\n');
            map.push(offset + body.len());
        }
        offset += line.len();
    }
    (out, map)
}

// ---------------------------------------------------------------------------
// Anchoring

/// Whitespace runs as one space, with a map back to the original indices.
fn normalize(text: &[char]) -> (Vec<char>, Vec<usize>) {
    let mut out = Vec::with_capacity(text.len());
    let mut map = Vec::with_capacity(text.len());
    let mut space = false;
    for (i, &c) in text.iter().enumerate() {
        if c.is_whitespace() {
            if !space {
                out.push(' ');
                map.push(i);
            }
            space = true;
        } else {
            out.push(c);
            map.push(i);
            space = false;
        }
    }
    (out, map)
}

fn norm(s: &str) -> Vec<char> {
    normalize(&s.chars().collect::<Vec<_>>()).0
}

fn find_all(hay: &[char], needle: &[char], from: usize, to: usize, cap: usize) -> Vec<usize> {
    let mut out = Vec::new();
    if needle.is_empty() || needle.len() > hay.len() {
        return out;
    }
    let to = to.min(hay.len() - needle.len());
    let mut i = from;
    while i <= to && out.len() < cap {
        if hay[i] == needle[0] && hay[i..i + needle.len()] == *needle {
            out.push(i);
        }
        i += 1;
    }
    out
}

fn common_suffix(a: &[char], b: &[char]) -> usize {
    a.iter().rev().zip(b.iter().rev()).take_while(|(x, y)| x == y).count()
}

fn common_prefix(a: &[char], b: &[char]) -> usize {
    a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count()
}

/// 1 − Levenshtein distance / longer length.
pub fn similarity(a: &[char], b: &[char]) -> f64 {
    if a.is_empty() && b.is_empty() {
        return 1.0;
    }
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0; b.len() + 1];
    for (i, ca) in a.iter().enumerate() {
        cur[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != cb)).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    1.0 - prev[b.len()] as f64 / a.len().max(b.len()) as f64
}

/// Result of [`locate`]: a character range of `text`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Match {
    pub start: usize,
    pub end: usize,
    pub exact: bool,
}

/// Find `anchor` in `text` (exact, then fuzzy). None = orphaned.
pub fn locate(text: &[char], anchor: &Anchor) -> Option<Match> {
    let (n, map) = normalize(text);
    let q = norm(&anchor.quote);
    let q: Vec<char> = q.iter().copied().collect::<String>().trim().chars().collect();
    if q.is_empty() || n.is_empty() {
        return None;
    }
    let p = norm(&anchor.prefix);
    let s = norm(&anchor.suffix);
    let hint = anchor.hint.unwrap_or(0);
    let back = |ns: usize, ne: usize, exact: bool| Match { start: map[ns], end: map[ne - 1] + 1, exact };
    let ctx_score = |start: usize, end: usize| common_suffix(&n[..start], &p) + common_prefix(&n[end..], &s);
    // 1. Exact.
    let hits = find_all(&n, &q, 0, n.len(), 1000);
    if !hits.is_empty() {
        let best = hits.iter().copied().max_by_key(|&h| (ctx_score(h, h + q.len()), std::cmp::Reverse((map[h] as i64 - hint as i64).unsigned_abs()))).expect("hit");
        return Some(back(best, best + q.len(), true));
    }
    let reach = q.len() * 2 + 64;
    let mut best: Option<(f64, usize, usize)> = None;
    let score = |a: usize, b: usize, min: f64, bonus: f64| -> Option<(f64, usize, usize)> {
        let (mut a, mut b) = (a, b);
        while a < b && n[a] == ' ' {
            a += 1;
        }
        while b > a && n[b - 1] == ' ' {
            b -= 1;
        }
        if b <= a {
            return None;
        }
        let sim = similarity(&n[a..b], &q);
        (sim >= min).then_some((sim + bonus, a, b))
    };
    let consider = |c: Option<(f64, usize, usize)>, best: &mut Option<(f64, usize, usize)>| {
        if let Some(c) = c {
            if best.is_none_or(|b| c.0 > b.0) {
                *best = Some(c);
            }
        }
    };
    // 2a. Between the old context.
    let pt: Vec<char> = p.iter().skip(p.len().saturating_sub(24)).copied().collect();
    let sh: Vec<char> = s.iter().take(24).copied().collect();
    let pt_trim = pt.iter().collect::<String>().trim().chars().collect::<Vec<_>>();
    let sh_trim = sh.iter().collect::<String>().trim().chars().collect::<Vec<_>>();
    if pt_trim.len() >= 3 && sh_trim.len() >= 3 {
        for ps in find_all(&n, &pt_trim, 0, n.len(), 50) {
            let a = ps + pt_trim.len();
            if let Some(&ss) = find_all(&n, &sh_trim, a, a + reach, 1).first() {
                consider(score(a, ss, 0.4, 0.1), &mut best);
            }
        }
    }
    // 2b. Between the quote's first and last characters.
    if q.len() >= 8 {
        for k in [16usize, 10, 6] {
            let k = k.min(q.len() / 2);
            if k < 4 {
                continue;
            }
            let head = &q[..k];
            let tail = &q[q.len() - k..];
            for h in find_all(&n, head, 0, n.len(), 50) {
                if let Some(&t) = find_all(&n, tail, h + k, h + reach, 1).first() {
                    consider(score(h, t + k, 0.6, 0.0), &mut best);
                }
            }
            if best.is_some() {
                break;
            }
        }
    }
    best.map(|(_, a, b)| back(a, b, false))
}

/// An anchor for the characters `start..end` of `text`.
pub fn make_anchor(text: &[char], start: usize, end: usize) -> Anchor {
    let s: String = text[start..end].iter().collect();
    Anchor {
        quote: s.chars().take(MAX_QUOTE).collect(),
        prefix: text[start.saturating_sub(CONTEXT)..start].iter().collect(),
        suffix: text[end..(end + CONTEXT).min(text.len())].iter().collect(),
        hint: Some(start),
        block_id: None,
    }
}

// ---------------------------------------------------------------------------
// Store

fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn new_id(prefix: &str) -> String {
    format!("{prefix}-{}", &uuid::Uuid::new_v4().simple().to_string()[..10])
}

/// The plain text of a note file (body only).
fn note_plain(raw: &str) -> (Vec<char>, Vec<usize>, usize) {
    let body_start = markdown::spans(raw).body_start;
    let (t, m) = plain_text(&raw[body_start..]);
    (t, m, body_start)
}

/// A request to add a thread.
#[derive(Debug, Clone, Deserialize)]
pub struct NewThread {
    pub anchor: Anchor,
    pub text: String,
}

impl Vault {
    /// Vault path of the comment sidecar of a note.
    pub fn comments_path(&self, note_id: &str) -> String {
        format!("{META_DIR}/{DIR}/{}.json", note_key(note_id))
    }

    fn note_for_comments(&self, reference: &str) -> CoreResult<super::index::NodeSummary> {
        let n = self.index.resolve(reference)?.ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        if n.kind != "markdown" {
            return Err(CoreError::Invalid(format!("`{}` is not a note; comments are on notes", n.path)));
        }
        Ok(n)
    }

    /// The comment file of a note (empty when it has none).
    pub fn comment_file(&self, reference: &str) -> CoreResult<CommentFile> {
        let n = self.note_for_comments(reference)?;
        let rel = self.comments_path(&n.id);
        let file = std::fs::read_to_string(self.root().join(&rel)).ok().and_then(|t| serde_json::from_str::<CommentFile>(&t).ok());
        Ok(file.unwrap_or(CommentFile { version: 1, note_id: n.id, path: n.path, threads: vec![] }))
    }

    fn write_comment_file(&self, file: &CommentFile) -> CoreResult<()> {
        let rel = self.comments_path(&file.note_id);
        let text = serde_json::to_string_pretty(file)? + "\n";
        self.write_file(&rel, &text)?;
        Ok(())
    }

    /// Threads with where they are in the note now.
    pub fn comments(&self, reference: &str) -> CoreResult<(CommentFile, Vec<Located>)> {
        let file = self.comment_file(reference)?;
        let raw = self.current_text(&file.path).ok().flatten().unwrap_or_default();
        let (plain, map, body_start) = note_plain(&raw);
        let located = file
            .threads
            .iter()
            .map(|t| match locate(&plain, &t.anchor) {
                Some(m) => {
                    let byte = body_start + map.get(m.start).copied().unwrap_or(0);
                    Located {
                        thread: t.clone(),
                        state: if m.exact { "exact" } else { "fuzzy" }.into(),
                        start: Some(m.start),
                        end: Some(m.end),
                        line: Some(raw[..byte.min(raw.len())].matches('\n').count() + 1),
                        found: Some(plain[m.start..m.end].iter().collect()),
                    }
                }
                None => Located { thread: t.clone(), state: "orphaned".into(), start: None, end: None, line: None, found: None },
            })
            .collect();
        Ok((file, located))
    }

    /// Run a read-modify-write of a note's comments under the write lock.
    fn edit_comments<R>(&self, reference: &str, f: impl FnOnce(&mut CommentFile) -> CoreResult<R>) -> CoreResult<R> {
        let _guard = self.write_lock()?;
        let mut file = self.comment_file(reference)?;
        let r = f(&mut file)?;
        self.ensure_comments_in_git();
        self.write_comment_file(&file)?;
        Ok(r)
    }

    /// New thread from the app (anchor computed in the editor).
    pub fn add_comment_thread(&self, reference: &str, new: NewThread, author: CommentAuthor) -> CoreResult<Thread> {
        let text = new.text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::Invalid("a comment needs text".into()));
        }
        if new.anchor.quote.trim().is_empty() {
            return Err(CoreError::Invalid("select the text to comment on".into()));
        }
        let mut anchor = new.anchor;
        anchor.quote = anchor.quote.chars().take(MAX_QUOTE).collect();
        let now = stamp();
        let thread = Thread {
            id: new_id("th"),
            anchor,
            status: "open".into(),
            created_at: now.clone(),
            comments: vec![Comment { id: new_id("c"), author, at: now, text, edited_at: None }],
            resolved_at: None,
            resolved_by: None,
            orphaned: false,
        };
        self.edit_comments(reference, |f| {
            f.threads.push(thread.clone());
            Ok(thread)
        })
    }

    /// Anchor from a quote in the note (agents): the n-th occurrence (1-based) when it is not unique.
    pub fn anchor_for_quote(&self, reference: &str, quote: &str, occurrence: Option<usize>) -> CoreResult<Anchor> {
        let n = self.note_for_comments(reference)?;
        let raw = self.current_text(&n.path)?.unwrap_or_default();
        let (plain, _, _) = note_plain(&raw);
        let (np, map) = normalize(&plain);
        let q: Vec<char> = norm(quote).iter().collect::<String>().trim().chars().collect();
        if q.is_empty() {
            return Err(CoreError::Invalid("`quote` is empty".into()));
        }
        let hits = find_all(&np, &q, 0, np.len(), 1000);
        let pick = match (hits.len(), occurrence) {
            (0, _) => return Err(CoreError::NotFound(format!("the quote “{quote}” in {} (quote the text as it reads, without Markdown markup)", n.path))),
            (1, None) => hits[0],
            (k, None) => return Err(CoreError::Invalid(format!("the quote occurs {k} times in {}; pass `occurrence` (1–{k}) or a longer quote", n.path))),
            (k, Some(o)) if o == 0 || o > k => return Err(CoreError::Invalid(format!("`occurrence` must be 1–{k}"))),
            (_, Some(o)) => hits[o - 1],
        };
        let start = map[pick];
        let end = map[pick + q.len() - 1] + 1;
        Ok(make_anchor(&plain, start, end))
    }

    pub fn reply_comment(&self, reference: &str, thread: &str, text: &str, author: CommentAuthor) -> CoreResult<Thread> {
        let text = text.trim().to_string();
        if text.is_empty() {
            return Err(CoreError::Invalid("a reply needs text".into()));
        }
        self.edit_comments(reference, |f| {
            let t = f.threads.iter_mut().find(|t| t.id == thread).ok_or_else(|| CoreError::NotFound(format!("thread {thread}")))?;
            t.comments.push(Comment { id: new_id("c"), author, at: stamp(), text, edited_at: None });
            Ok(t.clone())
        })
    }

    pub fn set_thread_resolved(&self, reference: &str, thread: &str, resolved: bool, author: CommentAuthor) -> CoreResult<Thread> {
        self.edit_comments(reference, |f| {
            let t = f.threads.iter_mut().find(|t| t.id == thread).ok_or_else(|| CoreError::NotFound(format!("thread {thread}")))?;
            t.status = if resolved { "resolved" } else { "open" }.into();
            t.resolved_at = resolved.then(stamp);
            t.resolved_by = resolved.then_some(author);
            Ok(t.clone())
        })
    }

    /// Change the text of one comment (the app, own comments).
    pub fn edit_comment(&self, reference: &str, thread: &str, comment: &str, text: &str) -> CoreResult<Thread> {
        self.edit_comments(reference, |f| {
            let t = f.threads.iter_mut().find(|t| t.id == thread).ok_or_else(|| CoreError::NotFound(format!("thread {thread}")))?;
            let c = t.comments.iter_mut().find(|c| c.id == comment).ok_or_else(|| CoreError::NotFound(format!("comment {comment}")))?;
            c.text = text.trim().to_string();
            c.edited_at = Some(stamp());
            Ok(t.clone())
        })
    }

    /// Remove a comment; the thread goes with its first comment. Returns
    /// the whole file before, for Undo.
    pub fn delete_comment(&self, reference: &str, thread: &str, comment: Option<&str>) -> CoreResult<CommentFile> {
        self.edit_comments(reference, |f| {
            let before = f.clone();
            let ti = f.threads.iter().position(|t| t.id == thread).ok_or_else(|| CoreError::NotFound(format!("thread {thread}")))?;
            match comment {
                Some(c) if f.threads[ti].comments.first().map(|x| x.id.as_str()) != Some(c) => f.threads[ti].comments.retain(|x| x.id != c),
                _ => {
                    f.threads.remove(ti);
                }
            }
            Ok(before)
        })
    }

    /// Put a whole comment file back (Undo in the app).
    pub fn restore_comment_file(&self, file: &CommentFile) -> CoreResult<()> {
        let _guard = self.write_lock()?;
        self.write_comment_file(file)
    }

    /// After a save: follow edits around the anchors (refresh quote and
    /// context after a fuzzy match, flag threads whose text is gone).
    /// Writes the sidecar only when something changed.
    pub fn comments_after_save(&self, path: &str, raw: &str) {
        if super::review::preview_active() {
            return;
        }
        let Ok(Some(n)) = self.index.get_summary_by_path(path) else { return };
        let rel = self.comments_path(&n.id);
        let Ok(text) = std::fs::read_to_string(self.root().join(&rel)) else { return };
        let Ok(mut file) = serde_json::from_str::<CommentFile>(&text) else { return };
        let (plain, _, _) = note_plain(raw);
        let mut changed = false;
        for t in &mut file.threads {
            match locate(&plain, &t.anchor) {
                Some(m) if !m.exact || t.orphaned => {
                    let mut a = make_anchor(&plain, m.start, m.end);
                    a.block_id = t.anchor.block_id.clone();
                    t.anchor = a;
                    t.orphaned = false;
                    changed = true;
                }
                Some(_) => {}
                None if !t.orphaned => {
                    t.orphaned = true;
                    changed = true;
                }
                None => {}
            }
        }
        if file.path != path {
            file.path = path.to_string();
            changed = true;
        }
        if changed {
            if let Err(e) = self.write_comment_file(&file) {
                tracing::warn!("comments of {path}: {e}");
            }
        }
    }

    /// Comments are user data: keep `.unboundslate/comments/` in Git sync.
    fn ensure_comments_in_git(&self) {
        let gi = self.root().join(META_DIR).join(".gitignore");
        if let Ok(text) = std::fs::read_to_string(&gi) {
            if text.lines().any(|l| l.trim() == "*") && !text.contains("!comments/") {
                let _ = super::writelock::atomic_write(&gi, format!("{}\n!comments/\n!comments/**\n", text.trim_end()).as_bytes());
            }
        }
    }

    /// The open threads of a note for agents (`get_node_context`): quote,
    /// where it is, and the conversation. None when the note has none.
    pub fn comments_for_agents(&self, reference: &str) -> Option<Value> {
        let (_, located) = self.comments(reference).ok()?;
        if located.is_empty() {
            return None;
        }
        let resolved = located.iter().filter(|l| l.thread.status == "resolved").count();
        let open: Vec<Value> = located
            .iter()
            .filter(|l| l.thread.status != "resolved")
            .map(|l| {
                json!({
                    "thread": l.thread.id,
                    "quote": l.found.clone().unwrap_or_else(|| l.thread.anchor.quote.clone()),
                    "anchor": l.state,
                    "line": l.line,
                    "comments": l.thread.comments.iter().map(|c| json!({"by": c.author.name.clone().unwrap_or_else(|| c.author.kind.clone()), "at": c.at, "text": c.text})).collect::<Vec<_>>(),
                })
            })
            .collect();
        Some(json!({"open": open, "resolved": resolved, "tools": "list_comments, add_comment, resolve_comment"}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chars(s: &str) -> Vec<char> {
        s.chars().collect()
    }

    /// `«…»` marks → (text without marks, char range).
    fn marked(s: &str) -> (Vec<char>, Option<(usize, usize)>) {
        let mut out = Vec::new();
        let (mut a, mut b) = (None, None);
        for c in s.chars() {
            match c {
                '«' => a = Some(out.len()),
                '»' => b = Some(out.len()),
                _ => out.push(c),
            }
        }
        (out, a.zip(b))
    }

    #[test]
    fn shared_anchor_cases() {
        let cases: Value = serde_json::from_str(include_str!("../../tests/anchor-cases.json")).unwrap();
        for c in cases["cases"].as_array().unwrap() {
            let name = c["name"].as_str().unwrap();
            let (before, sel) = marked(c["before"].as_str().unwrap());
            let (s, e) = sel.unwrap();
            let anchor = make_anchor(&before, s, e);
            let (after, want) = marked(c["after"].as_str().unwrap());
            let got = locate(&after, &anchor);
            match c["expect"].as_str().unwrap() {
                "orphaned" => assert!(got.is_none(), "{name}: expected orphaned, got {:?}", got.map(|m| after[m.start..m.end].iter().collect::<String>())),
                kind => {
                    let m = got.unwrap_or_else(|| panic!("{name}: not found"));
                    assert_eq!(m.exact, kind == "exact", "{name}");
                    let (ws, we) = want.unwrap();
                    assert_eq!((m.start, m.end), (ws, we), "{name}: found {:?}", after[m.start..m.end].iter().collect::<String>());
                }
            }
        }
    }

    #[test]
    fn plain_text_drops_markup() {
        let (t, map) = plain_text("# Title ^h1\n- **Bold** and [[Note|alias]] with [a link](x.md) and `code`\n> [!note] Callout\nsnake_case _em_\n");
        let s: String = t.iter().collect();
        assert_eq!(s, "Title\nBold and alias with a link and code\nCallout\nsnake_case em\n");
        assert_eq!(map.len(), t.len());
        let md = "# Title ^h1\n";
        assert_eq!(&md[map[0]..map[0] + 5], "Title");
    }

    fn vault_with(text: &str) -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("notes")).unwrap();
        std::fs::write(d.path().join("notes/m.md"), text).unwrap();
        let v = Vault::open(d.path()).unwrap();
        v.full_scan().unwrap();
        (d, v)
    }

    #[test]
    fn threads_follow_edits_and_orphans_are_kept() {
        let original = "---\ntitle: Meeting\n---\nWe met **Globex** today.\n\nThe budget is approved for Q1.\n\nNext steps follow.\n";
        let (d, v) = vault_with(original);
        let anchor = v.anchor_for_quote("notes/m.md", "budget is approved", None).unwrap();
        let t = v.add_comment_thread("notes/m.md", NewThread { anchor, text: "Which budget?".into() }, CommentAuthor::you(None)).unwrap();
        v.reply_comment("notes/m.md", &t.id, "The marketing one.", CommentAuthor::agent(Some("claude-code"))).unwrap();
        assert_eq!(std::fs::read_to_string(d.path().join("notes/m.md")).unwrap(), original, "comments never change the note");
        // Insert before.
        let e1 = original.replace("We met", "Intro paragraph.\n\nWe met");
        v.save_note_text("notes/m.md", &e1, Some(original)).unwrap();
        let (_, l) = v.comments("notes/m.md").unwrap();
        assert_eq!(l[0].state, "exact");
        assert_eq!(l[0].line, Some(8));
        // Edit inside the quote.
        let e2 = e1.replace("budget is approved", "budget is finally approved");
        v.save_note_text("notes/m.md", &e2, Some(&e1)).unwrap();
        let (f, l) = v.comments("notes/m.md").unwrap();
        assert_eq!(l[0].state, "exact", "re-anchored on save: {:?}", f.threads[0].anchor);
        assert_eq!(f.threads[0].anchor.quote, "budget is finally approved");
        // Delete the quoted text: orphaned, not lost.
        let e3 = e2.replace("The budget is finally approved for Q1.\n\n", "");
        v.save_note_text("notes/m.md", &e3, Some(&e2)).unwrap();
        let (f, l) = v.comments("notes/m.md").unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].state, "orphaned");
        assert!(f.threads[0].orphaned);
        assert_eq!(f.threads[0].comments.len(), 2);
        let ctx = v.comments_for_agents("notes/m.md").unwrap();
        assert_eq!(ctx["open"][0]["anchor"], "orphaned");
        assert_eq!(ctx["open"][0]["comments"][1]["by"], "claude-code");
        // Resolve and reopen.
        v.set_thread_resolved("notes/m.md", &t.id, true, CommentAuthor::you(None)).unwrap();
        assert_eq!(v.comments_for_agents("notes/m.md").unwrap()["resolved"], 1);
        let t2 = v.set_thread_resolved("notes/m.md", &t.id, false, CommentAuthor::you(None)).unwrap();
        assert_eq!(t2.status, "open");
        assert_eq!(std::fs::read_to_string(d.path().join("notes/m.md")).unwrap(), e3);
    }

    #[test]
    fn ambiguous_quotes_need_an_occurrence() {
        let (_d, v) = vault_with("Ship it now. Ship it later.\n");
        assert!(v.anchor_for_quote("notes/m.md", "Ship it", None).is_err());
        let a = v.anchor_for_quote("notes/m.md", "Ship it", Some(2)).unwrap();
        assert_eq!(a.prefix, "Ship it now. ");
        assert!(v.anchor_for_quote("notes/m.md", "not there", None).is_err());
    }

    #[test]
    fn agent_comments_are_logged_and_undoable() {
        let (d, v) = vault_with("Alpha beta gamma.\n");
        let (_, view) = v
            .agent_write("add_comment", Some("claude-code"), || {
                let a = v.anchor_for_quote("notes/m.md", "beta", None)?;
                let t = v.add_comment_thread("notes/m.md", NewThread { anchor: a, text: "Why beta?".into() }, CommentAuthor::agent(Some("claude-code")))?;
                Ok((t, "Commented".to_string()))
            })
            .unwrap();
        let view = view.expect("logged");
        assert_eq!(v.comment_file("notes/m.md").unwrap().threads.len(), 1);
        v.undo_agent_action(&view.id, false).unwrap();
        assert_eq!(v.comment_file("notes/m.md").unwrap().threads.len(), 0);
        assert_eq!(std::fs::read_to_string(d.path().join("notes/m.md")).unwrap(), "Alpha beta gamma.\n");
        let _ = chars("");
    }
}
