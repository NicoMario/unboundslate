//! Agent actions: everything an agent may change in the vault, recorded in
//! an audit log with the content before the change so a person can undo it.
//!
//! - `write_note`: create or edit a note (fields, body, append into a section)
//! - `link_nodes`: typed relations, `[[links]]` and linking unlinked mentions
//! - `edit_canvas`: add, connect, update and remove whiteboard nodes
//! - `annotate_pdf`: highlight a passage or attach a note to it
//! - `schema`: the machine-readable description of the vault conventions
//!
//! Every write is run inside [`Vault::journaled`]; the resulting file changes
//! are appended to `.unboundslate/agent-log.jsonl`. Undo restores the
//! recorded content, and refuses when a file has changed since (unless forced).

use std::collections::{BTreeMap, HashSet};
use std::io::Write as _;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::annotations::{Annotation, AnnotationKind};
use super::board::{BoardDoc, CANVAS_EXT};
use super::canvas::{self, Canvas, CanvasEdge, CanvasNode, CanvasNodeKind, Topology};
use super::error::{CoreError, CoreResult};
use super::index::{content_hash, NodeFilter, NodeSummary};
use super::markdown;
use super::node::{Frontmatter, Node, NodeType, Relation};
use super::vault::{slugify, FileChange, Vault, VaultEvent, META_DIR};

const LOG_FILE: &str = "agent-log.jsonl";
const LOG_KEEP: usize = 1000;

// ---------------------------------------------------------------------------
// Audit log and undo

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AgentAction {
    pub id: String,
    pub at: String,
    pub tool: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    pub summary: String,
    pub changes: Vec<FileChange>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undone_at: Option<String>,
    // --- agent tooling --- review inbox
    /// Content of each file right after the action (for the diff view).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub after: BTreeMap<String, String>,
    /// When a person accepted the change in the review inbox.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_at: Option<String>,
    /// The `before` content was rebuilt from the index and is not verified.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub approximate: bool,
    // --- data safety ---
    /// A forced undo of an earlier action restored a file this action had
    /// changed; undoing this one could bring the reverted content back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub superseded_by: Option<String>,
}

/// What a person or an agent sees of a logged action (without file contents).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActionView {
    pub id: String,
    pub at: String,
    pub tool: String,
    pub agent: Option<String>,
    pub summary: String,
    pub files: Vec<FileView>,
    pub undone_at: Option<String>,
    /// False when it was undone or a file has changed since.
    pub undoable: bool,
    // --- agent tooling --- review inbox
    #[serde(default)]
    pub reviewed_at: Option<String>,
    /// A file edit made outside the tools while an agent session was active.
    #[serde(default)]
    pub external: bool,
    #[serde(default)]
    pub approximate: bool,
    // --- data safety ---
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub superseded_by: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileView {
    pub path: String,
    /// `created`, `modified` or `removed`.
    pub change: String,
    /// The file was changed again after the action.
    pub changed_since: bool,
}

fn now_stamp() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

impl Vault {
    fn log_path(&self) -> std::path::PathBuf {
        self.root().join(META_DIR).join(LOG_FILE)
    }

    fn read_log(&self) -> Vec<AgentAction> {
        let Ok(text) = std::fs::read_to_string(self.log_path()) else { return vec![] };
        text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
    }

    fn write_log(&self, actions: &[AgentAction]) -> CoreResult<()> {
        let mut out = String::new();
        for a in actions {
            out.push_str(&serde_json::to_string(a)?);
            out.push('\n');
        }
        // --- data safety --- unique temp file (two processes may rewrite the log)
        super::writelock::atomic_write(&self.log_path(), out.as_bytes())?;
        Ok(())
    }

    /// Run a write on behalf of an agent and log the files it changed.
    pub fn agent_write<R>(&self, tool: &str, agent: Option<&str>, f: impl FnOnce() -> CoreResult<(R, String)>) -> CoreResult<(R, Option<ActionView>)> {
        // --- data safety --- the whole action (reads, writes, log entry)
        // runs under the vault write lock: parallel tool calls and a second
        // process on the same vault are serialized, so no write is lost and
        // every before-snapshot in the log matches what the action replaced.
        let _guard = self.write_lock()?;
        let (result, changes) = self.journaled(f);
        // --- agent tooling --- a scoped agent wrote outside its scope: put everything back.
        if let Some((path, scope)) = super::review::scope_violation(&changes) {
            self.roll_back(&changes);
            return Err(super::review::scope_error(&path, &scope));
        }
        // --- agent tooling --- preview of a tool without its own dry run: show, then put back
        if super::review::preview_active() {
            let diffs = changes
                .iter()
                .map(|c| {
                    let after = self.abs_path(&c.path).ok().and_then(|p| std::fs::read_to_string(p).ok()).filter(|_| c.after_hash.is_some());
                    super::review::FileDiff {
                        path: c.path.clone(),
                        change: match (&c.before, &c.after_hash) {
                            (None, _) => "created",
                            (Some(_), None) => "removed",
                            _ => "modified",
                        }
                        .into(),
                        diff: line_diff(c.before.as_deref().unwrap_or(""), after.as_deref().unwrap_or("")),
                        before: None,
                        after: None,
                        changed_since: false,
                        approximate: false,
                    }
                })
                .collect();
            self.roll_back(&changes);
            super::review::push_preview(diffs);
            let (value, _) = result?;
            return Ok((value, None));
        }
        let logged = if changes.is_empty() {
            None
        } else {
            let summary = match &result {
                Ok((_, s)) => s.clone(),
                Err(e) => format!("{tool} failed part-way: {e}"),
            };
            self.history_agent_changes(tool, &changes, agent); // --- history --- snapshots before and after
            Some(self.record_action(tool, agent, summary, changes)?)
        };
        // --- data safety --- never report a plain failure for files that were written.
        let (value, _) = match (result, &logged) {
            (Err(e), Some(view)) => {
                let files: Vec<&str> = view.files.iter().map(|f| f.path.as_str()).collect();
                return Err(CoreError::Partial(format!("{e}. These files were changed and are logged as {} (undo with undo_agent_change): {}", view.id, files.join(", "))));
            }
            (r, _) => r?,
        };
        Ok((value, logged))
    }

    pub(crate) fn record_action(&self, tool: &str, agent: Option<&str>, summary: String, changes: Vec<FileChange>) -> CoreResult<ActionView> {
        // (append_action takes the log lock.)
        // --- data safety --- likely secrets are not copied into the log:
        // snapshots keep a placeholder, undo takes the value from the file.
        let changes: Vec<FileChange> = changes
            .into_iter()
            .map(|mut c| {
                let after = c.after.clone().unwrap_or_default();
                // Secrets the action removed stay (undo needs them); the others are in the file.
                c.before = c.before.map(|t| super::secret_scan::mask_present(&t, &after));
                c.after = c.after.map(|t| super::secret_scan::mask(&t));
                c
            })
            .collect();
        let action = AgentAction {
            id: format!("act-{}", &uuid::Uuid::new_v4().simple().to_string()[..10]),
            at: now_stamp(),
            tool: tool.to_string(),
            agent: agent.map(str::to_string).filter(|a| !a.trim().is_empty()),
            summary,
            // --- data safety --- review snapshots are masked like the log
            after: self.after_snapshots(&changes).into_iter().map(|(k, v)| (k, super::secret_scan::mask(&v))).collect(),
            changes,
            undone_at: None,
            reviewed_at: None,
            approximate: false,
            superseded_by: None,
        };
        self.append_action(action)
    }

    // --- agent tooling --- review inbox
    fn after_snapshots(&self, changes: &[FileChange]) -> BTreeMap<String, String> {
        changes
            .iter()
            .filter(|c| c.after_hash.is_some())
            .filter_map(|c| {
                let text = std::fs::read_to_string(self.abs_path(&c.path).ok()?).ok()?;
                (Some(content_hash(&text)) == c.after_hash).then(|| super::review::snapshot(&text)).flatten().map(|t| (c.path.clone(), t))
            })
            .collect()
    }

    /// Undo the file changes of a refused write without logging it.
    fn roll_back(&self, changes: &[FileChange]) {
        let _quiet = super::automation::QuietGuard::enter();
        for c in changes.iter().rev() {
            let Ok(abs) = self.abs_path(&c.path) else { continue };
            let result = match &c.before {
                Some(text) => self.write_file(&c.path, text).and_then(|a| self.index_file(&a)).map(|_| ()),
                None => std::fs::remove_file(&abs).map_err(CoreError::from).and_then(|_| self.remove_file(&abs)),
            };
            if let Err(e) = result {
                tracing::warn!("roll back of {}: {e}", c.path);
            }
            // Folders the write created are removed again when empty.
            if c.before.is_none() {
                let mut dir = abs.parent().map(|p| p.to_path_buf());
                while let Some(d) = dir.filter(|d| d.starts_with(self.root()) && d != self.root()) {
                    if std::fs::remove_dir(&d).is_err() {
                        break;
                    }
                    dir = d.parent().map(|p| p.to_path_buf());
                }
            }
        }
    }

    /// Log a file change made outside the tools during an agent session.
    /// Consecutive edits of the same file are folded into one entry.
    pub(crate) fn record_external(&self, rel: &str, agent: &str, before: Option<String>, after_hash: Option<String>, after: Option<String>, approximate: bool) -> CoreResult<()> {
        let summary_for = |change: &str| format!("External edit: {change} {rel}");
        {
            let _guard = self.log_lock.lock().unwrap_or_else(|p| p.into_inner());
            let mut log = self.read_log();
            if let Some(last) = log.last_mut() {
                let recent = chrono::NaiveDateTime::parse_from_str(&last.at, "%Y-%m-%dT%H:%M:%S")
                    .map(|t| (chrono::Local::now().naive_local() - t).num_seconds() < 300)
                    .unwrap_or(false);
                if last.tool == "external_edit" && recent && last.undone_at.is_none() && last.reviewed_at.is_none() && last.changes.len() == 1 && last.changes[0].path == rel && last.changes[0].after_hash == before.as_deref().map(content_hash) {
                    last.changes[0].after_hash = after_hash.clone();
                    match after.as_deref().and_then(super::review::snapshot) {
                        Some(t) => last.after.insert(rel.to_string(), t),
                        None => last.after.remove(rel),
                    };
                    let change = if last.changes[0].before.is_none() { "created" } else if after_hash.is_none() { "removed" } else { "modified" };
                    last.summary = summary_for(change);
                    let (id, summary) = (last.id.clone(), last.summary.clone());
                    self.write_log(&log)?;
                    self.emit_event(VaultEvent::AgentActivity { id, summary, undone: false });
                    return Ok(());
                }
            }
        }
        let change = if before.is_none() { "created" } else if after_hash.is_none() { "removed" } else { "modified" };
        let mut after_map = BTreeMap::new();
        if let Some(t) = after.as_deref().and_then(super::review::snapshot) {
            after_map.insert(rel.to_string(), super::secret_scan::mask(&t));
        }
        let action = AgentAction {
            id: format!("act-{}", &uuid::Uuid::new_v4().simple().to_string()[..10]),
            at: now_stamp(),
            tool: "external_edit".into(),
            agent: Some(format!("External edit during {agent} session")),
            summary: summary_for(change),
            changes: vec![FileChange { path: rel.to_string(), before: before.map(|b| super::secret_scan::mask_present(&b, after.as_deref().unwrap_or(""))), after_hash, after: None }],
            undone_at: None,
            after: after_map,
            reviewed_at: None,
            approximate,
            superseded_by: None,
        };
        self.append_action(action).map(|_| ())
    }

    fn append_action(&self, action: AgentAction) -> CoreResult<ActionView> {
        let _guard = self.log_lock.lock().unwrap_or_else(|p| p.into_inner());
        let path = self.log_path();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path)?;
        writeln!(f, "{}", serde_json::to_string(&action)?)?;
        drop(f);
        let all = self.read_log();
        if all.len() > LOG_KEEP + LOG_KEEP / 5 {
            self.write_log(&all[all.len() - LOG_KEEP..])?;
        }
        let view = self.view(&action);
        self.emit_event(VaultEvent::AgentActivity { id: action.id.clone(), summary: action.summary.clone(), undone: false });
        Ok(view)
    }

    fn current_hash(&self, rel: &str) -> Option<String> {
        let abs = self.abs_path(rel).ok()?;
        std::fs::read_to_string(abs).ok().map(|t| content_hash(&t))
    }

    fn view(&self, a: &AgentAction) -> ActionView {
        let files: Vec<FileView> = a
            .changes
            .iter()
            .map(|c| FileView {
                path: c.path.clone(),
                change: match (&c.before, &c.after_hash) {
                    (None, _) => "created",
                    (Some(_), None) => "removed",
                    _ => "modified",
                }
                .into(),
                changed_since: self.current_hash(&c.path) != c.after_hash,
            })
            .collect();
        ActionView {
            id: a.id.clone(),
            at: a.at.clone(),
            tool: a.tool.clone(),
            agent: a.agent.clone(),
            summary: a.summary.clone(),
            undoable: a.undone_at.is_none() && a.superseded_by.is_none() && files.iter().all(|f| !f.changed_since),
            files,
            undone_at: a.undone_at.clone(),
            reviewed_at: a.reviewed_at.clone(),
            external: a.tool == "external_edit",
            approximate: a.approximate,
            superseded_by: a.superseded_by.clone(),
        }
    }

    /// The most recent agent actions, newest first.
    pub fn agent_actions(&self, limit: usize) -> Vec<ActionView> {
        let log = self.read_log();
        log.iter().rev().take(limit).map(|a| self.view(a)).collect()
    }

    /// Put every file of an action back the way it was before. Without
    /// `force` the undo is refused when a file was changed since.
    // --- data safety --- semantics (see docs/ai-readiness.md, "Undo"):
    // - unchanged since the action: the file is restored exactly;
    // - changed since, without `force`: refused, naming the newer actions;
    // - changed since, with `force`: only this action's own lines are
    //   reverted (three-way merge with the action's result as the base), so
    //   later edits stay; when they overlap this action's lines, the file is
    //   put back to before the action and every later action on that file
    //   is marked superseded, so undoing those later can never bring the
    //   reverted content back.
    pub fn undo_agent_action(&self, id: &str, force: bool) -> CoreResult<ActionView> {
        // Lock order everywhere: vault write lock, then the log lock.
        let _write = self.write_lock()?;
        let _guard = self.log_lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut log = self.read_log();
        let pos = log.iter().position(|a| a.id == id).ok_or_else(|| CoreError::NotFound(format!("agent action `{id}`")))?;
        let plan = self.plan_undo(&log, pos, force)?;
        // --- work (Trello/Jira) --- an undo is not a change for the automation rules
        let _quiet = super::automation::QuietGuard::enter();
        let mut overwritten: Vec<String> = Vec::new();
        for step in &plan {
            match &step.target {
                Some(text) => {
                    let abs = self.write_file(&step.path, text)?;
                    self.index_file(&abs)?;
                }
                None => {
                    if self.abs_path(&step.path)?.exists() {
                        self.trash_file(&step.path)?;
                    }
                }
            }
            if step.overwrote_later {
                overwritten.push(step.path.clone());
            }
        }
        log[pos].undone_at = Some(now_stamp());
        for later in log.iter_mut().skip(pos + 1) {
            if later.undone_at.is_none() && later.superseded_by.is_none() && later.changes.iter().any(|c| overwritten.contains(&c.path)) {
                later.superseded_by = Some(id.to_string());
            }
        }
        let undone = log[pos].clone();
        self.write_log(&log)?;
        self.emit_event(VaultEvent::AgentActivity { id: undone.id.clone(), summary: undone.summary.clone(), undone: true });
        Ok(self.view(&undone))
    }

    // --- agent tooling --- review inbox
    /// Actions matching the review filter, newest first.
    pub fn review_actions(&self, filter: &super::review::ReviewFilter) -> Vec<ActionView> {
        let log = self.read_log();
        let limit = filter.limit.unwrap_or(100).clamp(1, 1000);
        let lower = |s: &Option<String>| s.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
        let (agent, tool, state) = (lower(&filter.agent), lower(&filter.tool), lower(&filter.state));
        log.iter()
            .rev()
            .filter(|a| agent.as_ref().is_none_or(|w| a.agent.as_deref().unwrap_or("agent").to_lowercase().contains(w.as_str())))
            .filter(|a| tool.as_ref().is_none_or(|t| a.tool.to_lowercase() == *t))
            .filter(|a| filter.path.as_deref().filter(|p| !p.trim().is_empty()).is_none_or(|p| a.changes.iter().any(|c| super::review::glob_match(p, &c.path))))
            .filter(|a| match state.as_deref() {
                Some("unreviewed") | Some("open") => a.undone_at.is_none() && a.reviewed_at.is_none(),
                Some("reviewed") | Some("accepted") => a.reviewed_at.is_some(),
                Some("undone") => a.undone_at.is_some(),
                _ => true,
            })
            .take(limit)
            .map(|a| self.view(a))
            .collect()
    }

    /// Mark actions as reviewed (accepted), or take that back.
    pub fn mark_reviewed(&self, ids: &[String], reviewed: bool) -> CoreResult<Vec<ActionView>> {
        let _guard = self.log_lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut log = self.read_log();
        let stamp = now_stamp();
        let mut out = Vec::new();
        for id in ids {
            let a = log.iter_mut().find(|a| &a.id == id).ok_or_else(|| CoreError::NotFound(format!("agent action `{id}`")))?;
            a.reviewed_at = reviewed.then(|| stamp.clone());
            out.push(a.id.clone());
        }
        self.write_log(&log)?;
        let views = log.iter().filter(|a| out.contains(&a.id)).map(|a| self.view(a)).collect();
        if let Some(first) = out.first() {
            self.emit_event(VaultEvent::AgentActivity { id: first.clone(), summary: "reviewed".into(), undone: false });
        }
        Ok(views)
    }

    /// Before and after of every file of one action.
    pub fn agent_action_diff(&self, id: &str) -> CoreResult<Vec<super::review::FileDiff>> {
        let log = self.read_log();
        let a = log.iter().find(|a| a.id == id).ok_or_else(|| CoreError::NotFound(format!("agent action `{id}`")))?;
        let view = self.view(a);
        Ok(a
            .changes
            .iter()
            .zip(view.files.iter())
            .map(|(c, f)| {
                let after = match a.after.get(&c.path) {
                    Some(t) => Some(t.clone()),
                    None if c.after_hash.is_some() && !f.changed_since => self.abs_path(&c.path).ok().and_then(|p| std::fs::read_to_string(p).ok()),
                    None => None,
                };
                let diff = match (&c.before, &after) {
                    (b, Some(after)) => line_diff(b.as_deref().unwrap_or(""), after),
                    (Some(b), None) if c.after_hash.is_none() => line_diff(b, ""),
                    _ => "(content after the change was not recorded)".into(),
                };
                super::review::FileDiff {
                    path: c.path.clone(),
                    change: f.change.clone(),
                    before: c.before.clone(),
                    after,
                    diff,
                    changed_since: f.changed_since,
                    approximate: a.approximate,
                }
            })
            .collect())
    }

    // --- data safety ---
    /// Dry run of [`Self::undo_agent_session`]: what each undo would write.
    /// Only the newest action is planned against the current files; older
    /// ones are listed (their plan depends on the newer undos).
    pub fn undo_session_preview(&self, agent: &str, since: Option<&str>, force: bool) -> CoreResult<Vec<Value>> {
        let ids: Vec<(String, String)> = self
            .read_log()
            .iter()
            .rev()
            .filter(|a| a.undone_at.is_none() && a.agent.as_deref().unwrap_or("agent").eq_ignore_ascii_case(agent))
            .filter(|a| since.is_none_or(|s| a.at.as_str() >= s))
            .map(|a| (a.id.clone(), a.summary.clone()))
            .collect();
        if ids.is_empty() {
            return Err(CoreError::NotFound(format!("open changes by agent `{agent}`")));
        }
        let mut out = Vec::new();
        for (i, (id, summary)) in ids.into_iter().enumerate() {
            let files = if i == 0 { Some(self.undo_preview(&id, force)?) } else { None };
            out.push(json!({"id": id, "summary": summary, "files": files}));
        }
        Ok(out)
    }

    /// Undo every open action of one agent (newest first), e.g. "undo
    /// everything this session did". Stops at the first refusal.
    pub fn undo_agent_session(&self, agent: &str, since: Option<&str>, force: bool) -> CoreResult<Vec<ActionView>> {
        let ids: Vec<String> = self
            .read_log()
            .iter()
            .rev()
            .filter(|a| a.undone_at.is_none() && a.agent.as_deref().unwrap_or("agent").eq_ignore_ascii_case(agent))
            .filter(|a| since.is_none_or(|s| a.at.as_str() >= s))
            .map(|a| a.id.clone())
            .collect();
        if ids.is_empty() {
            return Err(CoreError::NotFound(format!("open changes by agent `{agent}`")));
        }
        let mut out = Vec::new();
        for id in ids {
            out.push(self.undo_agent_action(&id, force)?);
        }
        Ok(out)
    }
    // --- data safety ---
    /// What undoing `log[pos]` would write (also the dry run of `undo_agent_change`).
    pub(crate) fn plan_undo(&self, log: &[AgentAction], pos: usize, force: bool) -> CoreResult<Vec<UndoStep>> {
        let action = &log[pos];
        if action.undone_at.is_some() {
            return Err(CoreError::Invalid(format!("`{}` was already undone", action.id)));
        }
        if let Some(by) = &action.superseded_by {
            return Err(CoreError::Invalid(format!(
                "`{}` cannot be undone any more: the forced undo of {by} put its files back to an earlier version",
                action.id
            )));
        }
        let mut steps = Vec::new();
        let mut blocked: Vec<String> = Vec::new();
        for c in action.changes.iter().rev() {
            let current = self.abs_path(&c.path).ok().and_then(|a| std::fs::read_to_string(a).ok());
            let sources: Vec<&str> = current.iter().map(String::as_str).collect();
            let before = match &c.before {
                Some(b) => Some(super::secret_scan::unmask(b, &sources).ok_or_else(|| {
                    CoreError::Invalid(format!(
                        "{}: the version before this action contained a secret that is no longer in the file, so it cannot be restored automatically",
                        c.path
                    ))
                })?),
                None => None,
            };
            if current.as_deref().map(content_hash) == c.after_hash {
                steps.push(UndoStep { path: c.path.clone(), target: before, overwrote_later: false });
                continue;
            }
            if !force {
                // --- agent tooling --- name what changed the files since
                let newer: Vec<String> = log[pos + 1..]
                    .iter()
                    .filter(|a| a.undone_at.is_none() && a.changes.iter().any(|x| x.path == c.path))
                    .map(|a| format!("{} ({}, {})", a.id, a.tool, a.agent.as_deref().unwrap_or("agent")))
                    .collect();
                blocked.push(if newer.is_empty() {
                    format!("{} (a person or another app edited it afterwards)", c.path)
                } else {
                    format!("{} (newer logged changes touch it: {}; undo those first, newest first)", c.path, newer.join(", "))
                });
                continue;
            }
            let after = c.after.as_deref().and_then(|a| super::secret_scan::unmask(a, &sources)).filter(|a| Some(content_hash(a)) == c.after_hash);
            let step = match (&current, &before, &after) {
                // Removed since: nothing of this action is left to revert.
                (None, _, _) => continue,
                // Created by the action: the current file goes to the trash (recoverable).
                (Some(_), None, _) => UndoStep { path: c.path.clone(), target: None, overwrote_later: false },
                (Some(cur), Some(b), Some(a)) => match super::sync::merge::merge_file(&c.path, Some(a.as_bytes()), cur.as_bytes(), b.as_bytes()) {
                    Some(m) if m.conflicts == 0 => UndoStep { path: c.path.clone(), target: Some(String::from_utf8_lossy(&m.mine).into_owned()), overwrote_later: false },
                    _ => UndoStep { path: c.path.clone(), target: Some(b.clone()), overwrote_later: true },
                },
                (Some(_), Some(b), None) => UndoStep { path: c.path.clone(), target: Some(b.clone()), overwrote_later: true },
            };
            steps.push(step);
        }
        if !blocked.is_empty() {
            return Err(CoreError::Invalid(format!(
                "changed since the agent wrote them: {}. Undo with force to revert only this action's lines (later edits are kept where they do not overlap).",
                blocked.join("; ")
            )));
        }
        Ok(steps)
    }

    // --- data safety ---
    /// Dry run of an undo: the files and the diff each would get.
    pub fn undo_preview(&self, id: &str, force: bool) -> CoreResult<Vec<Value>> {
        let log = self.read_log();
        let pos = log.iter().position(|a| a.id == id).ok_or_else(|| CoreError::NotFound(format!("agent action `{id}`")))?;
        let plan = self.plan_undo(&log, pos, force)?;
        Ok(plan
            .into_iter()
            .map(|s| {
                let current = self.abs_path(&s.path).ok().and_then(|a| std::fs::read_to_string(a).ok()).unwrap_or_default();
                json!({
                    "path": s.path,
                    "change": if s.target.is_none() { "trash" } else { "restore" },
                    "diff": line_diff(&current, s.target.as_deref().unwrap_or("")),
                    "discards_later_edits": s.overwrote_later,
                })
            })
            .collect())
    }
}

// --- data safety ---
/// One file of a planned undo: the content to write (None: move to trash).
pub(crate) struct UndoStep {
    pub path: String,
    pub target: Option<String>,
    /// Later edits to this file are discarded (they overlapped the action).
    pub overwrote_later: bool,
}

// ---------------------------------------------------------------------------
// Line diff (what an agent is about to change, for dry runs)

/// A compact unified diff of two texts (2 lines of context).
pub fn line_diff(before: &str, after: &str) -> String {
    let a: Vec<&str> = before.lines().collect();
    let b: Vec<&str> = after.lines().collect();
    if a.len() * b.len() > 4_000_000 {
        return format!("(large change: {} lines before, {} after)", a.len(), b.len());
    }
    // LCS table from the end.
    let mut t = vec![vec![0u32; b.len() + 1]; a.len() + 1];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            t[i][j] = if a[i] == b[j] { t[i + 1][j + 1] + 1 } else { t[i + 1][j].max(t[i][j + 1]) };
        }
    }
    let mut ops: Vec<(char, &str)> = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        if i < a.len() && j < b.len() && a[i] == b[j] {
            ops.push((' ', a[i]));
            i += 1;
            j += 1;
        } else if i < a.len() && (j == b.len() || t[i + 1][j] >= t[i][j + 1]) {
            ops.push(('-', a[i]));
            i += 1;
        } else {
            ops.push(('+', b[j]));
            j += 1;
        }
    }
    let keep: Vec<bool> = (0..ops.len())
        .map(|k| {
            let lo = k.saturating_sub(2);
            let hi = (k + 2).min(ops.len() - 1);
            (lo..=hi).any(|x| ops[x].0 != ' ')
        })
        .collect();
    let mut out = String::new();
    let mut gap = false;
    for (k, (op, line)) in ops.iter().enumerate() {
        if keep[k] {
            if gap && !out.is_empty() {
                out.push_str("…\n");
            }
            gap = false;
            out.push(*op);
            out.push(' ');
            out.push_str(line);
            out.push('\n');
        } else {
            gap = true;
        }
    }
    out
}

/// The outcome of a write tool: what changed, or with `dry_run` what would.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WriteResult {
    pub path: String,
    pub created: bool,
    pub dry_run: bool,
    pub diff: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node: Option<NodeSummary>,
    /// --- fidelity --- remarks about the write (e.g. a nested value re-serialised).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<String>,
}

// ---------------------------------------------------------------------------
// Notes

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct NoteInput {
    /// Existing note (id, path, file name or title). Omit to create.
    #[serde(default, alias = "id")]
    pub r#ref: Option<String>,
    pub title: Option<String>,
    #[serde(rename = "type")]
    pub node_type: Option<String>,
    pub folder: Option<String>,
    pub client: Option<String>,
    pub project: Option<String>,
    pub status: Option<String>,
    pub tags: Option<Vec<String>>,
    /// Further frontmatter keys (typed keys are validated; `null` removes a key).
    pub fields: Option<serde_json::Map<String, Value>>,
    /// Replaces the whole body.
    pub body: Option<String>,
    /// Appended at the end, or at the end of `section`.
    pub append: Option<String>,
    /// Heading to append into (created when missing) or to replace with `replace_section`.
    pub section: Option<String>,
    /// Replaces the content under `section`.
    pub replace_section: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

/// Append `text` at the end of the section under `heading`, creating `## heading` when missing.
// --- fidelity --- byte-preserving body edits (markdown.rs)
pub fn append_to_section(body: &str, heading: &str, text: &str) -> String {
    markdown::append_in_section(body, heading, text)
}

/// Replace the content under `heading` (any level), or add `## heading` at the end.
pub fn replace_section(body: &str, heading: &str, content: &str) -> String {
    markdown::replace_section_content(body, heading, content)
}

fn apply_fields(fm: &mut Frontmatter, fields: &serde_json::Map<String, Value>) -> CoreResult<()> {
    let mut v = serde_json::to_value(&*fm)?;
    let obj = v.as_object_mut().ok_or_else(|| CoreError::Invalid("frontmatter is not an object".into()))?;
    for (k, val) in fields {
        if k == "id" {
            return Err(CoreError::Invalid("`id` cannot be changed".into()));
        }
        if val.is_null() {
            obj.remove(k);
        } else {
            obj.insert(k.clone(), val.clone());
        }
    }
    *fm = serde_json::from_value(v).map_err(|e| CoreError::InvalidFrontmatter(e.to_string()))?;
    Ok(())
}

impl Vault {
    pub(crate) fn plan_note(&self, input: &NoteInput) -> CoreResult<(String, Option<String>, Node)> {
        let existing = match input.r#ref.as_deref().map(str::trim) {
            Some(r) if !r.is_empty() => Some(self.read_node(r)?),
            _ => None,
        };
        let (rel, before, mut node) = match existing {
            Some((summary, node)) => {
                let before = self.read_tracked(&summary.path)?; // --- data safety ---
                (summary.path, Some(before), node)
            }
            None => {
                let title = input
                    .title
                    .clone()
                    .filter(|t| !t.trim().is_empty())
                    .ok_or_else(|| CoreError::Invalid("`title` is required to create a note".into()))?;
                let node_type: NodeType = input.node_type.as_deref().unwrap_or("note").parse().unwrap_or_default();
                // --- conventions/ux --- folder and file name from the vault's conventions
                let kind = match node_type {
                    NodeType::Meeting => "meeting",
                    NodeType::Task => "task",
                    _ => "note",
                };
                let rel = self.conventional_path(kind, input.client.as_deref().filter(|c| !c.is_empty()), &title, input.folder.as_deref())?;
                // --- data safety --- validated like the real write (dry runs too)
                self.writable_path(&rel)?;
                self.note_absent(&rel);
                (rel, None, Node::new(Frontmatter::new(title.clone(), node_type), format!("# {title}\n\n")))
            }
        };
        let fm = &mut node.frontmatter;
        if let Some(t) = input.title.clone().filter(|t| !t.trim().is_empty()) {
            fm.title = t;
        }
        if let Some(t) = &input.node_type {
            fm.node_type = t.parse().unwrap_or_default();
        }
        if let Some(v) = &input.client {
            // --- conventions/ux --- new notes record the client under the vault's own key
            let c = self.conventions();
            let own = c.client_fields.iter().find(|k| k.as_str() != "client" && fm.extra.contains_key(k.as_str())).cloned();
            match own {
                Some(k) if !v.is_empty() => {
                    fm.extra.insert(k, serde_yaml::Value::String(v.clone()));
                }
                Some(k) => {
                    fm.extra.remove(&k);
                }
                None if before.is_none() => {
                    fm.client = None;
                    c.write_client(fm, Some(v.as_str()));
                }
                None => fm.client = (!v.is_empty()).then(|| v.clone()),
            }
        }
        if let Some(v) = &input.project {
            fm.project = (!v.is_empty()).then(|| v.clone());
        }
        if let Some(v) = &input.status {
            fm.status = (!v.is_empty()).then(|| v.clone());
        }
        if let Some(v) = &input.tags {
            fm.tags = v.iter().map(|t| t.trim().trim_start_matches('#').to_string()).filter(|t| !t.is_empty()).collect();
        }
        if let Some(fields) = &input.fields {
            apply_fields(fm, fields)?;
        }
        fm.validate()?;
        if let Some(b) = &input.body {
            node.body = b.clone();
        }
        if let Some(content) = &input.replace_section {
            let heading = input.section.as_deref().ok_or_else(|| CoreError::Invalid("`replace_section` needs `section`".into()))?;
            node.body = replace_section(&node.body, heading, content);
        }
        if let Some(a) = input.append.as_deref().filter(|a| !a.trim().is_empty()) {
            node.body = match input.section.as_deref().filter(|_| input.replace_section.is_none()) {
                Some(h) => append_to_section(&node.body, h, a),
                None => markdown::append_text(&node.body, a), // --- fidelity ---
            };
        }
        Ok((rel, before, node))
    }

    /// Create or edit a note on behalf of an agent (`dry_run` only shows the diff).
    pub fn write_note(&self, input: &NoteInput) -> CoreResult<(WriteResult, String)> {
        let (rel, before, node) = self.plan_note(input)?;
        // --- fidelity --- the same minimal-diff text that write_node writes
        let rendered = markdown::render_node(before.as_deref(), &node, &rel)?;
        let after = rendered.text;
        let diff = line_diff(before.as_deref().unwrap_or(""), &after);
        let created = before.is_none();
        let summary = format!("{} note “{}”", if created { "Created" } else { "Edited" }, node.frontmatter.title);
        if input.dry_run {
            return Ok((WriteResult { path: rel, created, dry_run: true, diff, node: None, notes: rendered.notes }, summary));
        }
        let id = self.write_node(&rel, &node)?;
        let node = self.index.get_summary(&id)?;
        Ok((WriteResult { path: rel, created, dry_run: false, diff, node, notes: rendered.notes }, summary))
    }
}

// ---------------------------------------------------------------------------
// Links

pub const RELATION_TYPES: &[&str] = &["blocks", "blocked_by", "parent", "related"];

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct LinkInput {
    pub source: String,
    pub target: String,
    /// `blocks`, `blocked_by`, `parent`, `related` (frontmatter relation),
    /// `link` (a `[[link]]` under "Related") or `mention` (turn the first
    /// plain mention of the target's title into a link).
    #[serde(default = "default_relation")]
    pub relation: String,
    /// Remove the relation instead of adding it (typed relations only).
    #[serde(default)]
    pub remove: bool,
    #[serde(default)]
    pub dry_run: bool,
}

fn default_relation() -> String {
    "related".into()
}

/// Wrap the first plain occurrence of `title` (whole words, outside code,
/// links and headings) in `[[...]]`. Returns `None` when there is none.
pub fn link_first_mention(body: &str, title: &str) -> Option<String> {
    let title = title.trim();
    if title.is_empty() {
        return None;
    }
    let lower_title = title.to_lowercase();
    let mut fence = false;
    let mut offset = 0;
    for line in body.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        } else if !fence && !t.starts_with('#') {
            if let Some(pos) = find_plain(line, &lower_title) {
                let at = offset + pos;
                let found = &body[at..at + title.len()];
                let link = if found == title { format!("[[{title}]]") } else { format!("[[{title}|{found}]]") };
                return Some(format!("{}{}{}", &body[..at], link, &body[at + title.len()..]));
            }
        }
        offset += line.len();
    }
    None
}

fn find_plain(line: &str, lower_title: &str) -> Option<usize> {
    let lower = line.to_lowercase();
    if lower.len() != line.len() {
        // Case folding changed byte lengths; fall back to an exact search.
        return find_plain_exact(line, lower_title);
    }
    let mut start = 0;
    while let Some(p) = lower[start..].find(lower_title) {
        let at = start + p;
        let end = at + lower_title.len();
        let before = line[..at].chars().next_back();
        let after = line[end..].chars().next();
        let word = !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric);
        if word && !inside(line, at, "[[", "]]") && !inside(line, at, "`", "`") && !inside(line, at, "[", "](") {
            return Some(at);
        }
        start = end;
    }
    None
}

fn find_plain_exact(line: &str, title: &str) -> Option<usize> {
    line.find(title).filter(|at| !inside(line, *at, "[[", "]]") && !inside(line, *at, "`", "`"))
}

/// Whether byte position `at` lies between an unclosed `open` and its `close`.
fn inside(line: &str, at: usize, open: &str, close: &str) -> bool {
    let head = &line[..at];
    match head.rfind(open) {
        Some(o) => !head[o + open.len()..].contains(close),
        None => false,
    }
}

impl Vault {
    pub fn link_nodes(&self, input: &LinkInput) -> CoreResult<(WriteResult, String)> {
        let target = self.index.resolve(&input.target)?.ok_or_else(|| CoreError::NotFound(input.target.clone()))?;
        let rel = input.relation.trim().to_ascii_lowercase();
        let mut note = NoteInput { r#ref: Some(input.source.clone()), dry_run: input.dry_run, ..Default::default() };
        let (_, _, current) = self.plan_note(&note)?;
        let source_title = current.frontmatter.title.clone();
        let summary;
        match rel.as_str() {
            r if RELATION_TYPES.contains(&r) => {
                let mut relations = current.frontmatter.relations.clone();
                let same = |x: &Relation| {
                    x.kind == r
                        && (x.target_name().eq_ignore_ascii_case(&target.title) || x.target_name() == target.id || x.target_name() == target.path)
                };
                if input.remove {
                    let n = relations.len();
                    relations.retain(|x| !same(x));
                    if relations.len() == n {
                        return Err(CoreError::Invalid(format!("“{source_title}” has no `{r}` relation to “{}”", target.title)));
                    }
                    summary = format!("Removed {r} “{source_title}” → “{}”", target.title);
                } else {
                    if relations.iter().any(same) {
                        return Err(CoreError::Invalid(format!("“{source_title}” already has `{r}` → “{}”", target.title)));
                    }
                    relations.push(Relation::new(r, target.title.clone()));
                    summary = format!("Linked “{source_title}” {r} “{}”", target.title);
                }
                let mut fields = serde_json::Map::new();
                fields.insert("relations".into(), serde_json::to_value(&relations)?);
                note.fields = Some(fields);
            }
            "link" => {
                if current.body.contains(&format!("[[{}]]", target.title)) {
                    return Err(CoreError::Invalid(format!("“{source_title}” already links to “{}”", target.title)));
                }
                note.section = Some("Related".into());
                note.append = Some(format!("- [[{}]]", target.title));
                summary = format!("Linked “{source_title}” to “{}”", target.title);
            }
            "mention" => {
                let body = link_first_mention(&current.body, &target.title)
                    .ok_or_else(|| CoreError::Invalid(format!("“{source_title}” has no plain mention of “{}”", target.title)))?;
                note.body = Some(body);
                summary = format!("Linked the mention of “{}” in “{source_title}”", target.title);
            }
            other => {
                return Err(CoreError::Invalid(format!(
                    "unknown relation `{other}`; use one of {}, link, mention",
                    RELATION_TYPES.join(", ")
                )))
            }
        }
        let (result, _) = self.write_note(&note)?;
        Ok((result, summary))
    }
}

// ---------------------------------------------------------------------------
// Canvas

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct NewCanvasNode {
    /// Your own id for this node, usable by later operations in the same call.
    pub id: Option<String>,
    /// sticky (default), text, frame (or group), shape, card (a live task or
    /// note: `node`), file (a note or a section: `file` + `subpath`), image
    /// (an image file in the vault), table (`cells`), icon (`icon`), link.
    #[serde(rename = "type", default)]
    pub kind: Option<String>,
    /// Table rows, first row is the header.
    pub cells: Option<Vec<Vec<String>>>,
    /// Icon name (see get_schema canvas.icons).
    pub icon: Option<String>,
    /// stroke, strokeWidth, dash (solid/dashed/dotted), fill, textColor, fontSize, align.
    pub style: Option<Value>,
    pub text: Option<String>,
    /// Frame name, or the link label.
    pub label: Option<String>,
    pub color: Option<String>,
    /// rect, database, decision, actor, service, circle.
    pub shape: Option<String>,
    /// Task or note for a live card (id, title or path).
    pub node: Option<String>,
    pub file: Option<String>,
    pub subpath: Option<String>,
    pub url: Option<String>,
    pub author: Option<String>,
    pub tags: Option<Vec<String>>,
    /// Frame (id or name) to place the node in.
    pub frame: Option<String>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum CanvasOp {
    Add(NewCanvasNode),
    Connect {
        from: String,
        to: String,
        label: Option<String>,
        id: Option<String>,
        /// dash (solid/dashed/dotted), width, route (curved/straight/elbow).
        style: Option<Value>,
    },
    Update {
        /// Node id, or its exact text / frame name.
        target: String,
        text: Option<String>,
        label: Option<String>,
        color: Option<String>,
        frame: Option<String>,
        x: Option<f64>,
        y: Option<f64>,
        width: Option<f64>,
        height: Option<f64>,
        shape: Option<String>,
        cells: Option<Vec<Vec<String>>>,
        style: Option<Value>,
    },
    Remove {
        /// Node or connector id, or a node's exact text / frame name.
        target: String,
    },
    // --- canvas (Mural) ---
    /// comment, resolve_comment, react, group, ungroup, rotate (see canvas_mural).
    #[serde(untagged)]
    Mural(super::canvas_mural::MuralOp),
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CanvasEditInput {
    /// Board (id, path or title). Omit and give `title` to create one.
    #[serde(default, alias = "ref")]
    pub canvas: Option<String>,
    pub title: Option<String>,
    pub client: Option<String>,
    pub ops: Vec<CanvasOp>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CanvasEditResult {
    pub path: String,
    pub created: bool,
    pub dry_run: bool,
    /// Your ids (or the op index) mapped to the ids on the board.
    pub ids: BTreeMap<String, String>,
    pub topology: Topology,
}

fn color_code(c: &str) -> String {
    match c.trim().to_ascii_lowercase().as_str() {
        "red" => "1".into(),
        "orange" => "2".into(),
        "yellow" | "amber" => "3".into(),
        "green" => "4".into(),
        "blue" | "cyan" => "5".into(),
        "purple" | "violet" => "6".into(),
        other => other.to_string(),
    }
}

fn default_size(kind: &CanvasNodeKind) -> (f64, f64) {
    match kind {
        CanvasNodeKind::Sticky => (200.0, 144.0),
        CanvasNodeKind::Text => (264.0, 80.0),
        CanvasNodeKind::Group => (640.0, 400.0),
        CanvasNodeKind::Shape => (160.0, 80.0),
        CanvasNodeKind::NodeCard => (264.0, 120.0),
        CanvasNodeKind::File => (320.0, 200.0),
        CanvasNodeKind::Link => (280.0, 80.0),
        CanvasNodeKind::Ink => (100.0, 100.0),
        CanvasNodeKind::Table => (480.0, 160.0),
        CanvasNodeKind::Icon => (96.0, 112.0),
        CanvasNodeKind::Line => (160.0, 8.0),
    }
}

fn overlaps(c: &Canvas, x: f64, y: f64, w: f64, h: f64, skip_groups: bool) -> bool {
    c.nodes.iter().any(|n| {
        !(skip_groups && n.kind == CanvasNodeKind::Group) && x < n.x + n.width + 16.0 && n.x < x + w + 16.0 && y < n.y + n.height + 16.0 && n.y < y + h + 16.0
    })
}

/// A free spot: inside `frame` (growing it when full) or right of the board.
fn place(c: &mut Canvas, frame: Option<usize>, w: f64, h: f64) -> (f64, f64) {
    let snap = |v: f64| (v / 8.0).round() * 8.0;
    if let Some(fi) = frame {
        let f = c.nodes[fi].clone();
        let (x0, y0) = (f.x + 24.0, f.y + 24.0);
        let cols = (((f.width - 48.0 + 24.0) / (w + 24.0)).floor() as usize).max(1);
        for slot in 0..400 {
            let (col, row) = (slot % cols, slot / cols);
            let (x, y) = (snap(x0 + col as f64 * (w + 24.0)), snap(y0 + row as f64 * (h + 24.0)));
            if !overlaps(c, x, y, w, h, true) {
                let frame = &mut c.nodes[fi];
                frame.width = frame.width.max(x + w + 24.0 - frame.x);
                frame.height = frame.height.max(y + h + 24.0 - frame.y);
                return (x, y);
            }
        }
    }
    let right = c.nodes.iter().map(|n| n.x + n.width).fold(f64::MIN, f64::max);
    let top = c.nodes.iter().map(|n| n.y).fold(f64::MAX, f64::min);
    let (x, mut y) = if c.nodes.is_empty() { (0.0, 0.0) } else { (snap(right + 80.0), snap(top)) };
    while overlaps(c, x, y, w, h, false) {
        y += 24.0;
    }
    (x, snap(y))
}

impl Vault {
    fn find_canvas_node(&self, c: &Canvas, ids: &BTreeMap<String, String>, target: &str) -> CoreResult<usize> {
        let t = ids.get(target).map(String::as_str).unwrap_or(target);
        if let Some(i) = c.nodes.iter().position(|n| n.id == t) {
            return Ok(i);
        }
        let matches: Vec<usize> = c
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| {
                n.text.as_deref().map(str::trim).is_some_and(|x| x.eq_ignore_ascii_case(t.trim()))
                    || n.label.as_deref().map(str::trim).is_some_and(|x| x.eq_ignore_ascii_case(t.trim()))
            })
            .map(|(i, _)| i)
            .collect();
        match matches.as_slice() {
            [i] => Ok(*i),
            [] => {
                let names: Vec<String> = c
                    .nodes
                    .iter()
                    .filter_map(|n| n.label.clone().or_else(|| n.text.clone()))
                    .map(|t| t.lines().next().unwrap_or("").to_string())
                    .filter(|t| !t.is_empty())
                    .take(15)
                    .collect();
                Err(CoreError::NotFound(format!("canvas node `{target}`; nodes by name: {}", names.join(" · "))))
            }
            _ => Err(CoreError::Invalid(format!("`{target}` matches {} nodes; use the node id", matches.len()))),
        }
    }

    fn frame_index(&self, c: &Canvas, ids: &BTreeMap<String, String>, frame: &str) -> CoreResult<usize> {
        let i = self.find_canvas_node(c, ids, frame)?;
        if c.nodes[i].kind != CanvasNodeKind::Group {
            return Err(CoreError::Invalid(format!("`{frame}` is not a frame")));
        }
        Ok(i)
    }

    /// Apply whiteboard operations on behalf of an agent.
    pub fn edit_canvas(&self, input: &CanvasEditInput) -> CoreResult<(CanvasEditResult, String)> {
        let (path, mut c, created) = match input.canvas.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
            Some(r) => {
                let b: BoardDoc = self.board(r)?;
                (b.path, b.canvas, false)
            }
            None => {
                let title = input
                    .title
                    .clone()
                    .filter(|t| !t.trim().is_empty())
                    .ok_or_else(|| CoreError::Invalid("give `canvas` to edit a board or `title` to create one".into()))?;
                let folder = input.client.as_deref().map_or("boards".to_string(), |c| format!("clients/{}", slugify(c)));
                let path = self.unique_path(&folder, &title, CANVAS_EXT)?;
                let c = Canvas {
                    version: "1.0".into(),
                    id: Some(format!("canvas-{}", &uuid::Uuid::new_v4().simple().to_string()[..10])),
                    title: Some(title),
                    client: input.client.clone(),
                    ..Default::default()
                };
                (path, c, true)
            }
        };
        let mut ids: BTreeMap<String, String> = BTreeMap::new();
        let mut taken: HashSet<String> = c.nodes.iter().map(|n| n.id.clone()).chain(c.edges.iter().map(|e| e.id.clone())).collect();
        let fresh = |prefix: &str, wanted: Option<&str>, taken: &mut HashSet<String>| -> String {
            if let Some(w) = wanted.map(canvas::sanitize_id).filter(|w| !w.is_empty() && !taken.contains(w)) {
                taken.insert(w.clone());
                return w;
            }
            loop {
                let id = format!("{prefix}-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
                if taken.insert(id.clone()) {
                    return id;
                }
            }
        };
        let (mut added, mut connected, mut updated, mut removed, mut commented) = (0, 0, 0, 0, 0);
        for (k, op) in input.ops.iter().enumerate() {
            match op {
                CanvasOp::Add(n) => {
                    let kind = match n.kind.as_deref().unwrap_or("sticky").to_ascii_lowercase().as_str() {
                        "sticky" | "note" => CanvasNodeKind::Sticky,
                        "text" => CanvasNodeKind::Text,
                        "frame" | "group" => CanvasNodeKind::Group,
                        "shape" => CanvasNodeKind::Shape,
                        "card" | "node_card" | "task" => CanvasNodeKind::NodeCard,
                        "file" | "image" => CanvasNodeKind::File,
                        "link" => CanvasNodeKind::Link,
                        "table" => CanvasNodeKind::Table,
                        "icon" => CanvasNodeKind::Icon,
                        other => return Err(CoreError::Invalid(format!("op {k}: unknown node type `{other}`"))),
                    };
                    let (dw, dh) = default_size(&kind);
                    let (w, h) = (n.width.unwrap_or(dw), n.height.unwrap_or(dh));
                    let frame = n.frame.as_deref().map(|f| self.frame_index(&c, &ids, f)).transpose()?;
                    let (x, y) = match (n.x, n.y) {
                        (Some(x), Some(y)) => (x, y),
                        _ => place(&mut c, frame, w, h),
                    };
                    let id = fresh(
                        match kind {
                            CanvasNodeKind::Group => "frame",
                            CanvasNodeKind::NodeCard => "card",
                            _ => "node",
                        },
                        n.id.as_deref(),
                        &mut taken,
                    );
                    let mut node = CanvasNode {
                        id: id.clone(),
                        kind: kind.clone(),
                        x,
                        y,
                        width: w,
                        height: h,
                        text: n.text.clone(),
                        file: None,
                        subpath: None,
                        url: n.url.clone(),
                        label: n.label.clone(),
                        color: n.color.as_deref().map(color_code),
                        shape: n.shape.clone(),
                        node_ref: None,
                        author: n.author.clone(),
                        votes: None,
                        tags: n.tags.clone().unwrap_or_default(),
                        cells: n.cells.clone().unwrap_or_default(),
                        icon: n.icon.clone(),
                        extra: BTreeMap::new(),
                    };
                    if let Some(st) = n.style.clone().filter(Value::is_object) {
                        node.extra.insert("style".into(), st);
                    }
                    match kind {
                        CanvasNodeKind::Group if node.label.is_none() => node.label = n.text.clone(),
                        CanvasNodeKind::NodeCard => {
                            let r = n.node.as_deref().ok_or_else(|| CoreError::Invalid(format!("op {k}: a card needs `node`")))?;
                            let target = self.index.resolve(r)?.ok_or_else(|| CoreError::NotFound(r.to_string()))?;
                            node.node_ref = Some(target.id);
                        }
                        CanvasNodeKind::File => {
                            let r = n.file.as_deref().or(n.node.as_deref()).ok_or_else(|| CoreError::Invalid(format!("op {k}: a file card needs `file`")))?;
                            let target = self.index.resolve(r)?.ok_or_else(|| CoreError::NotFound(r.to_string()))?;
                            node.file = Some(target.path);
                            node.subpath = n.subpath.clone().map(|s| if s.starts_with('#') { s } else { format!("#{s}") });
                        }
                        CanvasNodeKind::Link if n.url.is_none() => return Err(CoreError::Invalid(format!("op {k}: a link needs `url`"))),
                        CanvasNodeKind::Table if node.cells.is_empty() => return Err(CoreError::Invalid(format!("op {k}: a table needs `cells`"))),
                        CanvasNodeKind::Icon if node.icon.is_none() => return Err(CoreError::Invalid(format!("op {k}: an icon needs `icon`"))),
                        CanvasNodeKind::Shape if node.shape.is_none() => node.shape = Some("rect".into()),
                        _ => {}
                    }
                    ids.insert(n.id.clone().unwrap_or_else(|| k.to_string()), id);
                    c.nodes.push(node);
                    added += 1;
                }
                CanvasOp::Connect { from, to, label, id, style } => {
                    let a = c.nodes[self.find_canvas_node(&c, &ids, from)?].id.clone();
                    let b = c.nodes[self.find_canvas_node(&c, &ids, to)?].id.clone();
                    let eid = fresh("edge", id.as_deref(), &mut taken);
                    ids.insert(id.clone().unwrap_or_else(|| k.to_string()), eid.clone());
                    c.edges.push(CanvasEdge {
                        id: eid,
                        from_node: a,
                        from_side: None,
                        to_node: b,
                        to_side: None,
                        from_end: None,
                        to_end: None,
                        label: label.clone().filter(|l| !l.trim().is_empty()),
                        color: None,
                        extra: style.clone().filter(Value::is_object).map(|st| BTreeMap::from([("style".to_string(), st)])).unwrap_or_default(),
                    });
                    connected += 1;
                }
                CanvasOp::Update { target, text, label, color, frame, x, y, width, height, shape, cells, style } => {
                    let i = self.find_canvas_node(&c, &ids, target)?;
                    let spot = match frame {
                        Some(f) => {
                            let fi = self.frame_index(&c, &ids, f)?;
                            let (w, h) = (c.nodes[i].width, c.nodes[i].height);
                            let moving = c.nodes.remove(i);
                            let fi = if fi > i { fi - 1 } else { fi };
                            let p = place(&mut c, Some(fi), w, h);
                            c.nodes.insert(i, moving);
                            Some(p)
                        }
                        None => None,
                    };
                    let n = &mut c.nodes[i];
                    if let Some(t) = text {
                        if n.kind == CanvasNodeKind::Group {
                            n.label = Some(t.clone());
                        } else {
                            n.text = Some(t.clone());
                        }
                    }
                    if let Some(l) = label {
                        n.label = Some(l.clone());
                    }
                    if let Some(col) = color {
                        n.color = (!col.is_empty()).then(|| color_code(col));
                    }
                    if let Some((px, py)) = spot {
                        n.x = px;
                        n.y = py;
                    }
                    if let Some(sh) = shape {
                        n.shape = Some(sh.clone());
                    }
                    if let Some(c) = cells {
                        n.cells = c.clone();
                    }
                    if let Some(st) = style.as_ref().and_then(Value::as_object) {
                        let merged = n.extra.entry("style".to_string()).or_insert_with(|| json!({}));
                        if let Some(obj) = merged.as_object_mut() {
                            for (k2, v2) in st {
                                if v2.is_null() {
                                    obj.remove(k2);
                                } else {
                                    obj.insert(k2.clone(), v2.clone());
                                }
                            }
                        }
                    }
                    n.x = x.unwrap_or(n.x);
                    n.y = y.unwrap_or(n.y);
                    n.width = width.unwrap_or(n.width);
                    n.height = height.unwrap_or(n.height);
                    updated += 1;
                }
                CanvasOp::Remove { target } => {
                    let t = ids.get(target).cloned().unwrap_or_else(|| target.clone());
                    if let Some(e) = c.edges.iter().position(|e| e.id == t) {
                        c.edges.remove(e);
                    } else {
                        let i = self.find_canvas_node(&c, &ids, target)?;
                        let id = c.nodes.remove(i).id;
                        c.edges.retain(|e| e.from_node != id && e.to_node != id);
                    }
                    removed += 1;
                }
                // --- canvas (Mural) ---
                CanvasOp::Mural(op) => {
                    let find = |c: &Canvas, t: &str| self.find_canvas_node(c, &ids, t);
                    let mut own = ids.clone();
                    let what = super::canvas_mural::apply(&mut c, op, &find, &mut own, k)?;
                    ids = own;
                    if what == "commented" {
                        commented += 1;
                    } else {
                        updated += 1;
                    }
                }
            }
        }
        let mut parts = Vec::new();
        for (n, what) in [(added, "added"), (connected, "connected"), (updated, "updated"), (removed, "removed"), (commented, "commented")] {
            if n > 0 {
                parts.push(format!("{n} {what}"));
            }
        }
        let title = c.title.clone().unwrap_or_else(|| path.clone());
        let summary = format!("{} board “{title}”{}", if created { "Created" } else { "Edited" }, if parts.is_empty() { String::new() } else { format!(": {}", parts.join(", ")) });
        super::board::writable_board(&path)?; // --- agent tooling --- dry runs refuse what the real run refuses
        if input.dry_run {
            let text = canvas::serialize_canvas(&c)?;
            let c = canvas::parse_canvas(&text)?;
            let resolve = |r: &str| self.index.resolve(r).ok().flatten().map(|n| n.title);
            let topology = canvas::topology(&c, &resolve);
            return Ok((CanvasEditResult { path, created, dry_run: true, ids, topology }, summary));
        }
        let saved = self.save_board(&path, &c)?;
        Ok((CanvasEditResult { path: saved.path, created, dry_run: false, ids, topology: saved.topology }, summary))
    }
}

// ---------------------------------------------------------------------------
// PDF annotations

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct AnnotateInput {
    /// PDF path (assets/rfp.pdf), title or id.
    pub asset: String,
    /// The exact passage to mark (as it reads in the PDF text).
    pub quote: String,
    /// Limit the search to this page (1-based).
    pub page: Option<u32>,
    /// A comment on the passage.
    pub note: Option<String>,
    /// Highlight colour (#F5A524 amber by default).
    pub color: Option<String>,
    pub author: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AnnotateResult {
    pub asset: String,
    pub page: u32,
    pub annotation_id: String,
    pub dry_run: bool,
    pub updated_notes: Vec<String>,
    pub markdown: String,
}

fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

impl Vault {
    /// Highlight a passage on behalf of an agent. The rectangles are filled in
    /// by the viewer the first time the page is shown (it finds the passage in
    /// the text layer); agents read the passage right away.
    pub fn annotate_pdf(&self, input: &AnnotateInput, agent: Option<&str>) -> CoreResult<(AnnotateResult, String)> {
        let asset = self.index.resolve(&input.asset)?.ok_or_else(|| CoreError::NotFound(input.asset.clone()))?;
        if asset.node_type != "pdf" {
            return Err(CoreError::Invalid(format!("`{}` is not a PDF", asset.title)));
        }
        let quote = input.quote.split_whitespace().collect::<Vec<_>>().join(" ");
        if quote.chars().count() < 3 {
            return Err(CoreError::Invalid("`quote` is too short".into()));
        }
        let pages = super::assets::pdf_pages(&self.abs_path(&asset.path)?).map_err(CoreError::Invalid)?;
        let needle = squash(&quote);
        let page = pages
            .iter()
            .filter(|(n, _)| input.page.is_none_or(|p| p == *n))
            .find(|(_, text)| squash(text).contains(&needle))
            .map(|(n, _)| *n)
            .ok_or_else(|| {
                CoreError::Invalid(format!(
                    "the passage was not found in the PDF text{}; quote it exactly as get_node_context shows the PDF text",
                    input.page.map(|p| format!(" on page {p}")).unwrap_or_default()
                ))
            })?;
        let mut layer = self.annotation_layer(&asset.path)?;
        if layer.annotations.iter().any(|a| a.page == page && a.text.as_deref().map(squash).as_deref() == Some(needle.as_str())) {
            return Err(CoreError::Invalid(format!("this passage on page {page} is already highlighted")));
        }
        let id = format!("hl-{}", &uuid::Uuid::new_v4().simple().to_string()[..10]);
        layer.annotations.push(Annotation {
            id: id.clone(),
            kind: AnnotationKind::Highlight,
            page,
            rects: vec![],
            path: None,
            color: Some(input.color.clone().unwrap_or_else(|| "#F5A524".into())),
            text: Some(quote.clone()),
            note: input.note.clone().filter(|n| !n.trim().is_empty()),
            ocr_text: None,
            ocr_of: vec![],
            ocr_hash: None,
            author: input.author.clone().or_else(|| agent.map(str::to_string)),
            created_at: Some(now_stamp()),
        });
        let short: String = quote.chars().take(60).collect();
        let summary = format!("Highlighted “{short}{}” on page {page} of {}", if quote.chars().count() > 60 { "…" } else { "" }, asset.title);
        if input.dry_run {
            let markdown = super::annotations::to_markdown(&super::annotations::extract(&layer));
            return Ok((AnnotateResult { asset: asset.path, page, annotation_id: id, dry_run: true, updated_notes: vec![], markdown }, summary));
        }
        let saved = self.save_annotations(layer)?;
        Ok((AnnotateResult { asset: asset.path, page, annotation_id: id, dry_run: false, updated_notes: saved.updated_notes, markdown: saved.markdown }, summary))
    }
}

// ---------------------------------------------------------------------------
// Schema

impl Vault {
    /// The conventions of this vault in machine-readable form: frontmatter
    /// fields with types, node types, statuses, relations, canvas elements,
    /// folders, and the values in use (clients, statuses, tags).
    pub fn schema(&self) -> CoreResult<Value> {
        // --- work (Trello/Jira) ---
        let mut v = self.schema_base()?;
        super::automation::extend_schema(&mut v);
        // --- windows --- what this platform can do (OCR, secret store, shortcuts)
        v["platform"] = super::platform::capabilities(self.recognizer_name());
        Ok(v)
    }

    fn schema_base(&self) -> CoreResult<Value> {
        let all = self.index.list_all(&NodeFilter { ..Default::default() })?; // --- performance --- no row cap
        let mut types: BTreeMap<String, usize> = BTreeMap::new();
        let mut statuses: BTreeMap<String, usize> = BTreeMap::new();
        let mut tags: BTreeMap<String, usize> = BTreeMap::new();
        let mut folders: BTreeMap<String, usize> = BTreeMap::new();
        for n in &all {
            *types.entry(n.node_type.clone()).or_default() += 1;
            if let Some(s) = &n.status {
                *statuses.entry(s.clone()).or_default() += 1;
            }
            for t in &n.tags {
                *tags.entry(t.clone()).or_default() += 1;
            }
            let folder = n.path.rsplit_once('/').map_or("", |(f, _)| f).to_string();
            *folders.entry(folder).or_default() += 1;
        }
        let mut tag_list: Vec<(String, usize)> = tags.into_iter().collect();
        tag_list.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        tag_list.truncate(100);
        let clients: Vec<String> = self.index.clients()?.into_iter().map(|c| c.name).collect();
        Ok(json!({
            "files": {
                "notes": "*.md: YAML frontmatter between --- lines, then CommonMark. The file is the source of truth; edit it with write_note / upsert_task or directly.",
                "canvases": "*.canvas.json: JSON Canvas 1.0 (https://jsoncanvas.org/spec/1.0/) plus the node types sticky, shape, node_card, ink and the fields votes, author, tags, hidden.",
                "annotations": "<asset>.annotations.json next to a PDF or image: highlights, ink, notes; the PDF itself is never changed.",
                "derived": ".unboundslate/ holds the index, the trash and the agent log; it is rebuilt from the files and not synced."
            },
            "frontmatter": {
                "id": {"type": "string", "required": true, "note": "stable, never change it"},
                "title": {"type": "string", "required": true},
                "type": {"type": "string", "values": ["note", "task", "epic", "story", "initiative", "subtask", "bug", "project", "client", "meeting", "canvas", "pdf", "event"], "note": "other values are kept"},
                "client": {"type": "string", "note": "client name; drives the client scope and the priority engine", "in_use": clients},
                "project": {"type": "string"},
                "status": {"type": "string", "values": ["backlog", "todo", "in_progress", "review", "blocked", "done", "cancelled", "verified"], "in_use": statuses},
                "priority_score": {"type": "number", "range": [0, 100], "note": "manual urgency; the engine adds client tier, deadline, leverage and blockers"},
                "due_date": {"type": "string", "format": "YYYY-MM-DD or YYYY-MM-DDTHH:MM (local time)"},
                "start_date": {"type": "string", "format": "YYYY-MM-DD"},
                "duration_minutes": {"type": "integer", "note": "estimate; 480 minutes = one working day in the Gantt"},
                "gcal_event_id": {"type": "string"},
                "github_issue_url": {"type": "string", "format": "https://github.com/<owner>/<repo>/issues/<n>"},
                "tags": {"type": "array of string", "note": "without #", "in_use": tag_list.iter().map(|(t, n)| json!({"tag": t, "count": n})).collect::<Vec<_>>()},
                "relations": {"type": "array of {type, target}", "types": RELATION_TYPES, "note": "target is a note title; parent builds the hierarchy (client → initiative → epic → story → task → subtask)"},
                "block_ids": {"type": "array of string", "note": "derived from ^ids in the body"},
                "other keys": "kept verbatim; set them with write_note `fields`"
            },
            "body": {
                "links": "[[Title]], [[Title#Heading]], [[Title#^block-id]], [[Title|shown text]]",
                "transclusion": "![[Title#^block-id]] or ![[Title#Heading]] embeds live content",
                "block_ids": "end a paragraph with ^my-id to make it referable",
                "tasks_in_notes": "- [ ] checkbox lines",
                "callouts": "> [!note] Title (note, tip, warning, danger, info, quote)",
                "math": "$inline$ and $$ block $$",
                "highlights_section": "## Extracted Highlights & Annotations is generated from PDF layers; do not edit it by hand"
            },
            "databases": {
                "what": "a note with type: database; frontmatter holds properties (key, name, type, options, formula, relation/target/function for rollups), views (name, kind table|board|gallery|list, filter, sort, group_by, columns) and source (folder | type | client | tag). Rows are ordinary notes whose frontmatter holds the values.",
                "property_types": crate::core::database::PROPERTY_TYPES,
                "formulas": "arithmetic, comparisons, && || !, if(c,a,b), round, min, max, sum, abs, floor, ceil, len, concat, lower, upper, contains, empty, today(), date(), days_until(d), days_between(a,b), prop(\"Name\"); text in quotes",
                "tools": "query_database to read (Markdown table included), upsert_row to add or change rows"
            },
            "canvas": {
                "node_types": ["sticky", "text", "frame", "shape", "card", "file", "image", "table", "icon", "link", "line", "ink"],
                "shapes": {"rect": "process", "rounded": "process", "terminator": "start/end", "decision": "decision", "parallelogram": "input/output", "database": "data store", "document": "document", "service": "predefined process", "hexagon": "preparation", "trapezoid": "manual operation", "circle": "connector", "actor": "actor", "cloud": "external system", "callout": "comment", "triangle": "marker", "star": "marker", "arrow": "marker", "delay": "delay", "handoff": "handoff", "component": "service", "queue": "queue"},
                "style": {"stroke": "#hex or colour preset", "strokeWidth": "1-12", "dash": "solid | dashed | dotted", "fill": "#hex, preset or none", "textColor": "#hex", "fontSize": "number", "align": "left | center | right", "route (connectors)": "curved | straight | elbow", "width (connectors)": "1-8"},
                "tables": "cells: rows of strings, first row is the header",
                "lines": "free lines (points relative to x/y) whose ends touch two items count as a connection",
                "reading": "get_canvas_topology returns markdown (frames, items in reading order, tables, process flows with branches, connections) besides the graph and Mermaid",
                "colors": {"1": "red", "2": "orange", "3": "amber", "4": "green", "5": "blue", "6": "purple"},
                "meaning": "a node belongs to the innermost frame containing its centre; edges are directed from → to with an optional label",
                // --- canvas (Mural) ---
                "mural": super::canvas_mural::schema(),
                // --- C1-facilitation ---
                "facilitation": super::canvas_facilitation::schema()
            },
            "vault": {
                "node_types_in_use": types,
                "folders": folders,
                // --- conventions/ux --- the vault's own rules (.unboundslate/conventions.json)
                "conventions": self.conventions().describe(self.has_conventions())
            },
            "writing": {
                "tools": ["write_note", "upsert_task", "quick_capture", "link_nodes", "edit_canvas", "annotate_pdf", "upsert_row"],
                "dry_run": "every write tool accepts dry_run: true and returns the diff or the resulting topology without writing",
                "undo": "every write is logged; get_agent_activity lists it and undo_agent_change reverts it. People see the same log in the app under Agents."
            },
            // --- pages (Notion/OneNote) ---
            "pages": {
                "columns": "side-by-side columns are Pandoc/Quarto fenced divs: a line `:::: {.columns}`, then per column `::: {.column width=\"50%\"}` … `:::`, closed by `::::`. Read the columns in order; write the same syntax to make columns.",
                "audio": "recordings are assets (assets/*.m4a or *.webm) embedded with ![[assets/x.m4a]]; a line like `[00:03:12]` after it is a timestamp into the recording above it",
                "folded_lists": "folding list items is view state in .unboundslate/folds.json (get_page_state); the Markdown always contains every item",
                "notebooks": "top-level folders are notebooks, their subfolders sections, the notes pages; move_note moves a page between sections and rewrites path links",
                "database_views": "views also have kind calendar (date_by: the date property) and timeline (date_by start, end_by end); query_database returns them as a table in date order",
                "two_way_relations": "a relation property with `database` (target database) and `inverse` (relation key there) is two-way: upsert_row on either side updates the other side's frontmatter",
                "row_pages": "get_page_state returns the database a page is a row of, with its computed values"
            },
            // --- calendar ---
            "calendar": crate::core::gcal::tools::schema()
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::demo;

    fn demo_vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        (dir, v)
    }

    #[test]
    fn diff_shows_changed_lines_with_context() {
        let d = line_diff("a\nb\nc\nd\ne\nf\ng\n", "a\nb\nc\nX\ne\nf\ng\n");
        assert_eq!(d, "  b\n  c\n- d\n+ X\n  e\n  f\n");
        assert!(line_diff("", "new\n").starts_with("+ new"));
    }

    #[test]
    fn sections_append_and_replace() {
        let body = "# T\n\n## A\n\none\n\n## B\n\ntwo\n";
        assert_eq!(append_to_section(body, "A", "more"), "# T\n\n## A\n\none\n\nmore\n\n## B\n\ntwo\n");
        assert!(append_to_section(body, "C", "new").ends_with("## C\n\nnew\n"));
        assert_eq!(replace_section(body, "A", "fresh"), "# T\n\n## A\n\nfresh\n\n## B\n\ntwo\n");
    }

    #[test]
    fn mentions_become_links_outside_code_and_links() {
        let body = "See `Webhook Pipeline` and [[Webhook Pipeline Old]].\nThe webhook pipeline is late.\n";
        let out = link_first_mention(body, "Webhook Pipeline").unwrap();
        assert!(out.contains("The [[Webhook Pipeline|webhook pipeline]] is late."), "{out}");
        assert!(out.contains("`Webhook Pipeline`"));
        assert!(link_first_mention("Pipelines are fun", "Pipeline").is_none(), "whole words only");
    }

    #[test]
    fn agent_note_write_is_logged_and_undone() {
        let (dir, v) = demo_vault();
        let input = NoteInput {
            title: Some("SSO decision".into()),
            client: Some("Acme Corp".into()),
            append: Some("We use Azure AD.".into()),
            section: Some("Decision".into()),
            ..Default::default()
        };
        let (res, logged) = v.agent_write("write_note", Some("claude-code"), || v.write_note(&input)).unwrap();
        assert!(res.created && res.path.starts_with("clients/acme-corp/"), "{}", res.path);
        let text = std::fs::read_to_string(dir.path().join(&res.path)).unwrap();
        assert!(text.contains("## Decision\n\nWe use Azure AD."), "{text}");
        let action = logged.unwrap();
        assert_eq!(action.agent.as_deref(), Some("claude-code"));
        assert!(action.undoable);

        // Edit an existing note, then undo both in reverse order.
        let edit = NoteInput { r#ref: Some("Architecture Workshop".into()), status: Some("review".into()), ..Default::default() };
        let before = std::fs::read_to_string(dir.path().join("clients/acme-corp/architecture-workshop.md")).unwrap();
        let (_, edit_log) = v.agent_write("write_note", None, || v.write_note(&edit)).unwrap();
        assert_eq!(v.agent_actions(10).len(), 2);
        v.undo_agent_action(&edit_log.unwrap().id, false).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join("clients/acme-corp/architecture-workshop.md")).unwrap(), before);
        v.undo_agent_action(&action.id, false).unwrap();
        assert!(!dir.path().join(&res.path).exists(), "created file goes to the trash");
        assert!(v.index.resolve("SSO decision").unwrap().is_none());
        assert!(v.undo_agent_action(&action.id, false).is_err(), "only once");
    }

    #[test]
    fn undo_refuses_after_later_edits_unless_forced() {
        let (dir, v) = demo_vault();
        let edit = NoteInput { r#ref: Some("Architecture Workshop".into()), append: Some("Agent line.".into()), ..Default::default() };
        let (_, log) = v.agent_write("write_note", None, || v.write_note(&edit)).unwrap();
        let path = dir.path().join("clients/acme-corp/architecture-workshop.md");
        let mut text = std::fs::read_to_string(&path).unwrap();
        text.push_str("Human line.\n");
        std::fs::write(&path, text).unwrap();
        let id = log.unwrap().id;
        assert!(!v.agent_actions(1)[0].undoable);
        assert!(v.undo_agent_action(&id, false).is_err());
        v.undo_agent_action(&id, true).unwrap();
        assert!(!std::fs::read_to_string(&path).unwrap().contains("Agent line."));
    }

    #[test]
    fn dry_run_writes_nothing() {
        let (_d, v) = demo_vault();
        let input = NoteInput { r#ref: Some("Architecture Workshop".into()), append: Some("Draft".into()), dry_run: true, ..Default::default() };
        let (res, logged) = v.agent_write("write_note", None, || v.write_note(&input)).unwrap();
        assert!(res.dry_run && res.diff.contains("+ Draft"));
        assert!(logged.is_none());
    }

    #[test]
    fn typed_fields_are_validated() {
        let (_d, v) = demo_vault();
        let mut fields = serde_json::Map::new();
        fields.insert("due_date".into(), json!("next friday"));
        let input = NoteInput { r#ref: Some("Architecture Workshop".into()), fields: Some(fields), ..Default::default() };
        assert!(v.write_note(&input).is_err());
        let mut fields = serde_json::Map::new();
        fields.insert("reviewed_by".into(), json!("Alex"));
        let input = NoteInput { r#ref: Some("Architecture Workshop".into()), fields: Some(fields), ..Default::default() };
        let (res, _) = v.write_note(&input).unwrap();
        assert!(res.diff.contains("+ reviewed_by: Alex"), "{}", res.diff);
    }

    #[test]
    fn links_relations_and_mentions() {
        let (_d, v) = demo_vault();
        let (res, _) = v
            .link_nodes(&LinkInput { source: "GH-142 Webhook ingestion pipeline".into(), target: "Architecture Workshop".into(), relation: "related".into(), remove: false, dry_run: false })
            .unwrap();
        assert!(res.diff.contains("type: related"), "{}", res.diff);
        assert!(v
            .link_nodes(&LinkInput { source: "GH-142 Webhook ingestion pipeline".into(), target: "Architecture Workshop".into(), relation: "related".into(), remove: false, dry_run: false })
            .is_err());
        let (res, _) = v
            .link_nodes(&LinkInput { source: "GH-142 Webhook ingestion pipeline".into(), target: "Architecture Workshop".into(), relation: "link".into(), remove: false, dry_run: true })
            .unwrap();
        assert!(res.diff.contains("+ - [[Architecture Workshop]]"), "{}", res.diff);
    }

    #[test]
    fn canvas_ops_add_connect_update_remove() {
        let (_d, v) = demo_vault();
        let input: CanvasEditInput = serde_json::from_value(json!({
            "title": "Agent board",
            "client": "Acme Corp",
            "ops": [
                {"op": "add", "type": "frame", "label": "Ideas", "id": "ideas"},
                {"op": "add", "text": "Use Azure AD", "frame": "ideas", "id": "a", "color": "green"},
                {"op": "add", "text": "Sign webhooks", "frame": "Ideas", "id": "b"},
                {"op": "add", "type": "card", "node": "GH-142 Webhook ingestion pipeline", "id": "c"},
                {"op": "connect", "from": "a", "to": "b", "label": "then"},
                {"op": "connect", "from": "b", "to": "c"},
                {"op": "update", "target": "Sign webhooks", "text": "Sign every webhook"},
            ]
        }))
        .unwrap();
        let (res, logged) = v.agent_write("edit_canvas", None, || v.edit_canvas(&input)).unwrap();
        assert!(res.created && logged.is_some());
        let ideas = res.topology.clusters.iter().find(|c| c.label == "Ideas").expect("frame cluster");
        assert_eq!(ideas.members.len(), 2, "{:?}", ideas);
        assert!(res.topology.edges.iter().any(|e| e.label.as_deref() == Some("then")));
        assert!(res.topology.mermaid.contains("Sign every webhook"));
        assert!(res.topology.nodes.iter().any(|n| n.label.contains("Webhook ingestion")));

        let remove: CanvasEditInput = serde_json::from_value(json!({"canvas": res.path, "ops": [{"op": "remove", "target": "Use Azure AD"}]})).unwrap();
        let (res2, _) = v.edit_canvas(&remove).unwrap();
        assert_eq!(res2.topology.edges.len(), 1, "edges of a removed node go with it");
        let bad: CanvasEditInput = serde_json::from_value(json!({"canvas": res.path, "ops": [{"op": "connect", "from": "nope", "to": "b"}]})).unwrap();
        assert!(v.edit_canvas(&bad).is_err());
    }

    #[test]
    fn canvas_tables_icons_shapes_and_styles() {
        let (dir, v) = demo_vault();
        let input: CanvasEditInput = serde_json::from_value(json!({
            "title": "Order process",
            "ops": [
                {"op": "add", "type": "shape", "shape": "terminator", "text": "Order in", "id": "a"},
                {"op": "add", "type": "shape", "shape": "decision", "text": "Paid?", "id": "b", "style": {"strokeWidth": 2}},
                {"op": "add", "type": "icon", "icon": "truck", "text": "Carrier", "id": "c"},
                {"op": "add", "type": "table", "label": "SLA", "cells": [["Step", "Hours"], ["Pick", "4"]], "id": "t"},
                {"op": "connect", "from": "a", "to": "b", "style": {"route": "elbow"}},
                {"op": "connect", "from": "b", "to": "c", "label": "yes", "style": {"dash": "dashed"}},
                {"op": "update", "target": "Paid?", "style": {"fill": "4"}}
            ]
        }))
        .unwrap();
        let (res, _) = v.edit_canvas(&input).unwrap();
        let m = &res.topology.markdown;
        assert!(m.contains("| Step | Hours |"), "{m}");
        assert!(m.contains("Decision: Paid?"), "{m}");
        assert!(m.contains("Icon “truck”: Carrier"), "{m}");
        assert!(m.contains("Paid? → Carrier: “yes” (dashed)"), "{m}");
        let saved = std::fs::read_to_string(dir.path().join(&res.path)).unwrap();
        assert!(saved.contains("\"fill\": \"4\"") && saved.contains("\"strokeWidth\": 2"), "styles merge: {saved}");
        let bad: CanvasEditInput = serde_json::from_value(json!({"canvas": res.path, "ops": [{"op": "add", "type": "table"}]})).unwrap();
        assert!(v.edit_canvas(&bad).is_err(), "a table needs cells");
    }

    #[test]
    fn related_notes_skip_self_and_links() {
        let (_d, v) = demo_vault();
        // --- performance --- related notes are only computed on request
        let ctx = v.node_context_with("Deploy EU cluster", true).unwrap();
        assert!(!ctx.related.is_empty());
        let linked: Vec<String> = ctx.outgoing.iter().filter_map(|l| l.target_id.clone()).chain(ctx.backlinks.iter().map(|l| l.source_id.clone())).collect();
        assert!(ctx.related.iter().all(|r| r.id != ctx.node.id && !linked.contains(&r.id)), "{:?}", ctx.related);
    }

    #[test]
    fn images_are_stored_as_assets() {
        let (dir, v) = demo_vault();
        let png = crate::core::ocr::render_strokes(&["M0 0 L10 10"]).unwrap();
        let rel = v.add_asset("/Users/x/Desktop/Screen Shot.png", &png).unwrap();
        assert_eq!(rel, "assets/screen-shot.png");
        assert!(dir.path().join(&rel).exists());
        assert_eq!(v.add_asset("Screen Shot.png", &png).unwrap(), "assets/screen-shot-1.png");
        assert!(v.index.resolve(&rel).unwrap().is_some());
        assert!(v.add_asset("evil.sh", b"x").is_err());
    }

    #[test]
    fn agents_highlight_pdf_passages() {
        let (dir, v) = demo_vault();
        let input = AnnotateInput {
            asset: demo::SAMPLE_PDF.into(),
            quote: "Inventory  updates are polled every 5 minutes".into(),
            page: None,
            note: Some("Too slow for live stock".into()),
            color: None,
            author: None,
            dry_run: false,
        };
        let (res, logged) = v.agent_write("annotate_pdf", Some("claude"), || v.annotate_pdf(&input, Some("claude"))).unwrap();
        assert_eq!(res.page, 2);
        assert!(res.markdown.contains("Too slow for live stock"), "{}", res.markdown);
        let action = logged.unwrap();
        assert!(action.files.len() >= 2, "layer and the embedding note: {:?}", action.files);
        let note = std::fs::read_to_string(dir.path().join("clients/acme-corp/rfp-review.md")).unwrap();
        assert!(note.contains("polled every 5 minutes"));
        assert!(v.annotate_pdf(&input, None).is_err(), "no duplicate highlight");
        let missing = AnnotateInput { quote: "this sentence is not in the pdf".into(), ..input };
        assert!(v.annotate_pdf(&missing, None).is_err());
    }

    #[test]
    fn schema_lists_fields_and_values_in_use() {
        let (_d, v) = demo_vault();
        let s = v.schema().unwrap();
        assert!(s["frontmatter"]["client"]["in_use"].as_array().unwrap().iter().any(|c| c == "Acme Corp"));
        assert!(s["frontmatter"]["status"]["in_use"].get("todo").is_some());
        assert_eq!(s["canvas"]["colors"]["3"], "amber");
    }
}
