//! Review inbox for agent changes (the trust layer on top of the agent log).
//!
//! - **Review state.** Every logged action can be marked reviewed (accepted)
//!   or undone; [`Vault::agent_action_diff`] returns before/after per file.
//! - **Scopes.** A scoped agent (an MCP token or `--scope` on the headless
//!   server) may only write paths matching its globs, e.g. `20 Kunden/Acme/**`.
//!   The check runs on the files a tool actually changed; a write that strays
//!   outside is rolled back and refused ([`scope_violation`]).
//! - **External edits.** While an agent session is active (an MCP client made
//!   a call in the last [`SESSION_IDLE_SECS`]), file changes that did not come
//!   through the app or the agent tools (for example Claude Code editing a file
//!   directly) are logged as `external_edit` with the content before, rebuilt
//!   from the index. The rebuild is verified against the indexed content hash;
//!   when it cannot be verified the entry is marked `approximate`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use super::error::CoreError;
use super::index::content_hash;
use super::markdown;
use super::vault::{classify, FileChange, FileKind, Vault};

/// An agent session counts as active this long after its last call.
pub const SESSION_IDLE_SECS: u64 = 30 * 60;
/// Snapshots larger than this are not stored in the log (diff shows a note).
pub const SNAPSHOT_MAX_BYTES: usize = 512 * 1024;

// ---------------------------------------------------------------------------
// Paths and globs

/// NFC-normalized, lower-case, forward-slash form used for comparisons
/// (macOS stores many names decomposed, agents type them composed).
pub fn norm(s: &str) -> String {
    s.nfc().collect::<String>().to_lowercase().replace('\\', "/").trim_matches('/').to_string()
}

/// Match a vault path against a glob: `*` within a segment, `**` across
/// segments, `?` one character. A pattern without wildcards matches the path
/// itself and everything below it (a folder). Case- and NFC-insensitive.
pub fn glob_match(pattern: &str, path: &str) -> bool {
    let p = norm(pattern);
    let s = norm(path);
    if p.is_empty() || p == "**" {
        return true;
    }
    if !p.contains(['*', '?']) {
        return s == p || s.starts_with(&format!("{p}/"));
    }
    let pc: Vec<char> = p.chars().collect();
    let sc: Vec<char> = s.chars().collect();
    glob_rec(&pc, &sc)
}

fn glob_rec(p: &[char], s: &[char]) -> bool {
    match p.first() {
        None => s.is_empty(),
        Some('*') if p.get(1) == Some(&'*') => {
            let after = &p[2..];
            // Any run of characters, or (for `**/`) no folder at all.
            (0..=s.len()).any(|i| glob_rec(after, &s[i..])) || (after.first() == Some(&'/') && glob_rec(&after[1..], s))
        }
        Some('*') => (0..=s.len()).take_while(|&i| i == 0 || s[i - 1] != '/').any(|i| glob_rec(&p[1..], &s[i..])),
        Some('?') => !s.is_empty() && s[0] != '/' && glob_rec(&p[1..], &s[1..]),
        Some(c) => !s.is_empty() && s[0] == *c && glob_rec(&p[1..], &s[1..]),
    }
}

// ---------------------------------------------------------------------------
// Scopes

/// What a scoped agent may write.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Scope {
    /// Shown in errors and in the log ("Acme agent").
    #[serde(default)]
    pub name: String,
    /// Globs of vault paths the agent may create, change or remove.
    #[serde(default)]
    pub write: Vec<String>,
}

impl Scope {
    pub fn allows(&self, path: &str) -> bool {
        let hidden = path.split('/').any(|seg| seg.starts_with('.') && seg.len() > 1);
        !hidden && self.write.iter().any(|g| glob_match(g, path))
    }
}

thread_local! {
    static CURRENT_SCOPE: std::cell::RefCell<Option<Scope>> = const { std::cell::RefCell::new(None) };
}

/// Run `f` with `scope` active for agent writes on this thread.
pub fn with_scope<R>(scope: Option<&Scope>, f: impl FnOnce() -> R) -> R {
    let prev = CURRENT_SCOPE.with(|c| c.replace(scope.cloned()));
    let r = f();
    CURRENT_SCOPE.with(|c| *c.borrow_mut() = prev);
    r
}

pub fn current_scope() -> Option<Scope> {
    CURRENT_SCOPE.with(|c| c.borrow().clone())
}

/// The first changed path the active scope does not allow, if any.
pub fn scope_violation(changes: &[FileChange]) -> Option<(String, Scope)> {
    let scope = current_scope()?;
    changes.iter().find(|c| !scope.allows(&c.path)).map(|c| (c.path.clone(), scope))
}

/// Error text for a refused path (also used by dry runs).
pub fn scope_error(path: &str, scope: &Scope) -> CoreError {
    CoreError::Invalid(format!(
        "outside this agent's write scope: `{path}`. {} may only write {}. Nothing was changed; pick a path inside the scope (for a new note pass `folder`).",
        if scope.name.is_empty() { "This agent".to_string() } else { format!("`{}`", scope.name) },
        scope.write.iter().map(|g| format!("`{g}`")).collect::<Vec<_>>().join(", ")
    ))
}

// ---------------------------------------------------------------------------
// Previews for write tools without a native dry run

thread_local! {
    static DRY_RUN: std::cell::RefCell<Option<Vec<FileDiff>>> = const { std::cell::RefCell::new(None) };
}

/// Run `f` as a preview: agent writes inside it are applied, recorded as
/// diffs and put back at once, and nothing is logged.
pub fn preview<R>(f: impl FnOnce() -> R) -> (R, Vec<FileDiff>) {
    DRY_RUN.with(|d| *d.borrow_mut() = Some(Vec::new()));
    let _quiet = super::automation::QuietGuard::enter();
    let r = f();
    let diffs = DRY_RUN.with(|d| d.borrow_mut().take()).unwrap_or_default();
    (r, diffs)
}

pub fn preview_active() -> bool {
    DRY_RUN.with(|d| d.borrow().is_some())
}

pub(crate) fn push_preview(diffs: Vec<FileDiff>) {
    DRY_RUN.with(|d| {
        if let Some(list) = d.borrow_mut().as_mut() {
            list.extend(diffs);
        }
    });
}

// ---------------------------------------------------------------------------
// Agent sessions (for capturing external edits)

/// When external edits are captured.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CaptureMode {
    /// While an MCP client is active (default).
    #[default]
    Session,
    Always,
    Off,
}

static OBSIDIAN_CANVAS_WRITES: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Whether boards in Obsidian's `.canvas` format may be written (opt-in).
pub fn obsidian_canvas_writes() -> bool {
    OBSIDIAN_CANVAS_WRITES.load(std::sync::atomic::Ordering::Relaxed)
}

pub fn set_obsidian_canvas_writes(on: bool) {
    OBSIDIAN_CANVAS_WRITES.store(on, std::sync::atomic::Ordering::Relaxed);
}

static SESSIONS: Lazy<Mutex<HashMap<PathBuf, (Instant, String)>>> = Lazy::new(Default::default);
static CAPTURE: Lazy<Mutex<CaptureMode>> = Lazy::new(Default::default);

pub fn set_capture_mode(mode: CaptureMode) {
    *CAPTURE.lock().unwrap_or_else(|p| p.into_inner()) = mode;
}

pub fn capture_mode() -> CaptureMode {
    *CAPTURE.lock().unwrap_or_else(|p| p.into_inner())
}

/// Note that an agent used the vault at `root` just now.
pub fn touch_session(root: &Path, agent: Option<&str>) {
    let name = agent.filter(|a| !a.trim().is_empty()).unwrap_or("agent").to_string();
    SESSIONS.lock().unwrap_or_else(|p| p.into_inner()).insert(root.to_path_buf(), (Instant::now(), name));
}

/// The agent whose session on `root` is active, if any.
pub fn active_session(root: &Path) -> Option<String> {
    match capture_mode() {
        CaptureMode::Off => return None,
        CaptureMode::Always => {
            return Some(SESSIONS.lock().unwrap_or_else(|p| p.into_inner()).get(root).map(|s| s.1.clone()).unwrap_or_else(|| "no agent".into()))
        }
        CaptureMode::Session => {}
    }
    let sessions = SESSIONS.lock().unwrap_or_else(|p| p.into_inner());
    sessions.get(root).filter(|(at, _)| at.elapsed() < Duration::from_secs(SESSION_IDLE_SECS)).map(|(_, n)| n.clone())
}

#[cfg(test)]
pub(crate) fn end_session(root: &Path) {
    SESSIONS.lock().unwrap_or_else(|p| p.into_inner()).remove(root);
}

// ---------------------------------------------------------------------------
// External edits

/// What the index knew about a file before an outside change.
pub struct PreChange {
    rel: String,
    agent: String,
    /// Indexed content hash, rebuilt body and the frontmatter as indexed.
    old: Option<(String, String, serde_json::Value)>,
}

impl PreChange {
    /// The file was in the index before the change.
    pub fn was_indexed(&self) -> bool {
        self.old.is_some()
    }
}

impl Vault {
    /// Call before re-indexing `abs` after a watcher event. Returns what is
    /// needed to log the change when an agent session is active.
    pub fn external_pre_change(&self, abs: &Path) -> Option<PreChange> {
        if classify(abs) != FileKind::Markdown || self.is_ignored(abs) {
            return None;
        }
        let agent = active_session(self.root())?;
        let rel = self.rel_path(abs).ok()?;
        let old = self
            .index
            .read(|c| {
                // --- performance --- bodies have their own table
                c.query_row("SELECT n.content_hash, b.body, n.frontmatter FROM nodes n JOIN bodies b ON b.node_id = n.id WHERE n.path = ?1", [&rel], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
                })
            })
            .ok()
            .map(|(h, b, f)| (h, b, serde_json::from_str(&f).unwrap_or(serde_json::Value::Null)));
        Some(PreChange { rel, agent, old })
    }

    /// Call after the watcher re-indexed (or removed) the file. `changed` is
    /// false when the content was already indexed (the app or a tool wrote it).
    pub fn external_post_change(&self, pre: PreChange, changed: bool) {
        if !changed {
            return;
        }
        let abs = match self.abs_path(&pre.rel) {
            Ok(a) => a,
            Err(_) => return,
        };
        let now = std::fs::read_to_string(&abs).ok();
        let after_hash = now.as_deref().map(content_hash);
        let (before, approximate) = match &pre.old {
            None => (None, false),
            Some((hash, body, fm)) => {
                let (text, exact) = rebuild_before(now.as_deref(), hash, body, fm);
                (Some(text), !exact)
            }
        };
        if before.as_deref().map(content_hash) == after_hash {
            return;
        }
        if let Err(e) = self.record_external(&pre.rel, &pre.agent, before, after_hash, now, approximate) {
            tracing::warn!("external edit of {}: {e}", pre.rel);
        }
    }
}

/// Rebuild the file text the index saw: the body is stored verbatim; the
/// frontmatter block is taken from the new file when the change left it
/// alone. Returns the text and whether it matches the indexed hash.
fn rebuild_before(now: Option<&str>, hash: &str, body: &str, fm: &serde_json::Value) -> (String, bool) {
    let mut candidates: Vec<String> = Vec::new();
    if let Some(now) = now {
        let (_, new_body) = markdown::split_frontmatter(now);
        let prefix = &now[..now.len() - new_body.len()];
        candidates.push(format!("{prefix}{body}"));
    }
    candidates.push(body.to_string());
    if let Ok(front) = serde_json::from_value::<super::node::Frontmatter>(fm.clone()) {
        if let Ok(text) = markdown::serialize_node(&super::node::Node::new(front, body)) {
            candidates.push(text);
        }
    }
    match candidates.iter().find(|c| content_hash(c) == hash) {
        Some(c) => (c.clone(), true),
        None => (candidates.into_iter().next().unwrap_or_default(), false),
    }
}

// ---------------------------------------------------------------------------
// Diffs

/// Before and after of one file of a logged action.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileDiff {
    pub path: String,
    pub change: String,
    pub before: Option<String>,
    /// None when the file was removed, or its content after the action is unknown.
    pub after: Option<String>,
    /// Unified line diff (2 lines of context).
    pub diff: String,
    /// The file changed again after the action.
    pub changed_since: bool,
    /// The before content was rebuilt from the index and could not be verified.
    #[serde(default)]
    pub approximate: bool,
}

/// Snapshot of a text for the log (None when too large).
pub fn snapshot(text: &str) -> Option<String> {
    (text.len() <= SNAPSHOT_MAX_BYTES).then(|| text.to_string())
}

/// Filters of the review inbox (all optional).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ReviewFilter {
    pub agent: Option<String>,
    pub tool: Option<String>,
    /// Glob or folder; matches when any file of the action is inside.
    pub path: Option<String>,
    /// `unreviewed` (open), `reviewed`, `undone` or `all` (default).
    pub state: Option<String>,
    pub limit: Option<usize>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs_match_folders_and_wildcards() {
        assert!(glob_match("20 Kunden/Acme/**", "20 Kunden/Acme/05 Meetings/x.md"));
        assert!(glob_match("20 Kunden/Acme", "20 Kunden/Acme/x.md"));
        assert!(!glob_match("20 Kunden/Acme/**", "20 Kunden/Acme GmbH/x.md"));
        assert!(glob_match("notes/*.md", "notes/a.md"));
        assert!(!glob_match("notes/*.md", "notes/sub/a.md"));
        assert!(!glob_match("**/Vorlagen/**", "40 Vorlagen/x.md"));
        assert!(glob_match("**/40 Vorlagen/**", "40 Vorlagen/x.md"));
        assert!(glob_match("Recherche/**", "recherche/a/b.md"), "case-insensitive");
        // NFD on disk vs NFC typed.
        assert!(glob_match("Übersicht/**", "U\u{308}bersicht/a.md"));
    }

    #[test]
    fn scopes_refuse_hidden_and_outside_paths() {
        let s = Scope { name: "acme".into(), write: vec!["clients/acme/**".into()] };
        assert!(s.allows("clients/acme/meetings/a.md"));
        assert!(!s.allows("clients/globex/a.md"));
        assert!(!s.allows("clients/acme/.obsidian/x.json"));
        let err = scope_error("clients/globex/a.md", &s).to_string();
        assert!(err.contains("clients/acme/**"), "{err}");
    }

    #[test]
    fn before_text_is_rebuilt_and_verified() {
        let old = "---\ncustomer: Acme\n---\n# T\n\nold line\n";
        let new = "---\ncustomer: Acme\n---\n# T\n\nnew line\n";
        let (_, body) = markdown::split_frontmatter(old);
        let (text, exact) = rebuild_before(Some(new), &content_hash(old), body, &serde_json::Value::Null);
        assert!(exact);
        assert_eq!(text, old);
        // Frontmatter changed too: not verifiable.
        let (_, exact) = rebuild_before(Some("---\ncustomer: Globex\n---\nx"), &content_hash(old), body, &serde_json::Value::Null);
        assert!(!exact);
    }
}
