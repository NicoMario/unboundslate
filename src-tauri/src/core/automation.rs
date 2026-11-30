//! No-code automation rules for work items ("PR merged → Done").
//!
//! Rules live in `<vault>/.unboundslate/automations.json`:
//!
//! ```json
//! {"rules": [{
//!   "id": "r-1a2b3c4d", "name": "Merged means done", "enabled": true,
//!   "trigger": {"kind": "pr_merged"},
//!   "conditions": {"client": "Acme Corp", "tag": null, "type": null},
//!   "actions": [{"kind": "set_status", "value": "done"}, {"kind": "add_tag", "value": "shipped"}]
//! }]}
//! ```
//!
//! Triggers: `status_changed` (optionally `to` one status), `task_created`,
//! `due_passed`, `pr_merged`, `issue_closed`. Conditions (all optional, all
//! must hold): client, tag, type. Actions: `set_status`, `set_field`,
//! `add_tag`, `move_to_folder`, `create_from_template`, `append_checklist`.
//!
//! How it runs: indexing a changed work item (any write: UI, agents, sync,
//! another editor) records an event in an in-memory queue; the GitHub sync
//! records PR and issue events; the due-date check records overdue tasks
//! once per due date. [`Vault::run_automations`] drains the queue (the file
//! watcher calls it after every batch of changes and every few minutes).
//! Each rule run is one entry in the agent log, by "Automation: <rule>", so
//! it can be read and undone like any agent change; runs (including
//! failures) are also kept in `automation-state.json`.
//!
//! Loops are cut three ways: a rule never reacts to a change it made itself,
//! a chain of rules is at most [`MAX_DEPTH`] deep, and one pass runs at most
//! [`MAX_RUNS_PER_PASS`] rules. Undo does not trigger rules.

use std::cell::RefCell;
use std::collections::{BTreeSet, HashSet};
use std::sync::Mutex;

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::agent::NoteInput;
use super::checklist::{self, ChecklistOp};
use super::error::{CoreError, CoreResult};
use super::index::{NodeFilter, NodeSummary};
use super::node::{DueDate, Node};
use super::vault::{TaskInput, Vault, META_DIR};
use super::work::{is_done, WORK_TYPES};

pub const FILE: &str = "automations.json";
const STATE_FILE: &str = "automation-state.json";
/// Longest chain of rules triggering rules.
pub const MAX_DEPTH: u8 = 3;
pub const MAX_RUNS_PER_PASS: usize = 100;
const QUEUE_CAP: usize = 2000;
const RUNS_KEEP: usize = 100;
/// Agent name of the built-in recurrence rule in the agent log.
pub const RECURRENCE_AGENT: &str = "Automation: Recurrence";

// ---------------------------------------------------------------------------
// Rules

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Trigger {
    /// Status changed (to `to`, or to anything when omitted).
    StatusChanged {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        to: Option<String>,
    },
    TaskCreated,
    /// The due date passed while the task was open (once per due date).
    DuePassed,
    /// A pull request referencing the linked GitHub issue was merged.
    PrMerged,
    /// The linked GitHub issue was closed on GitHub.
    IssueClosed,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Conditions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    #[serde(rename = "type", default, skip_serializing_if = "Option::is_none")]
    pub node_type: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Action {
    SetStatus { value: String },
    /// Any frontmatter key (`null` removes it); typed keys are validated.
    SetField { field: String, value: Value },
    AddTag { value: String },
    /// Move the task file into a vault folder.
    MoveToFolder { folder: String },
    /// New page from a template; `{{task}}` in the title is the task's title.
    CreateFromTemplate {
        template: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
    },
    AppendChecklist { text: String },
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rule {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    pub trigger: Trigger,
    #[serde(default)]
    pub conditions: Conditions,
    pub actions: Vec<Action>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AutomationFile {
    #[serde(default)]
    pub rules: Vec<Rule>,
}

// ---------------------------------------------------------------------------
// Events and runs

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EventKind {
    StatusChanged { from: Option<String>, to: String },
    TaskCreated,
    DuePassed,
    PrMerged { number: u64 },
    IssueClosed,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PendingEvent {
    pub node_id: String,
    pub kind: EventKind,
    pub depth: u8,
    /// Rule whose actions caused this event.
    pub caused_by: Option<String>,
}

/// One rule run, as shown in the Automations view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunRecord {
    pub at: String,
    pub rule_id: String,
    pub rule: String,
    pub node_id: String,
    pub node_title: String,
    pub trigger: String,
    pub summary: String,
    /// Agent-log entry (undo with `undo_agent_change`).
    pub action_id: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct StateFile {
    /// `node_id@due_date` already reported as overdue.
    #[serde(default)]
    due_seen: BTreeSet<String>,
    #[serde(default)]
    runs: Vec<RunRecord>,
}

/// In-memory part, owned by the vault.
#[derive(Default)]
pub struct AutomationState {
    queue: Mutex<Vec<PendingEvent>>,
    run_lock: Mutex<()>,
}

#[derive(Default)]
struct Ctx {
    depth: u8,
    rule: Option<String>,
    suppress: u32,
    moving: HashSet<String>,
    deferred: Option<Vec<PendingEvent>>,
}

thread_local! {
    static CTX: RefCell<Ctx> = RefCell::new(Ctx::default());
}

/// Hold this thread's events until a multi-file board edit commits.
pub(crate) struct DeferredEvents;

impl DeferredEvents {
    pub(crate) fn enter() -> Self {
        CTX.with(|c| c.borrow_mut().deferred = Some(Vec::new()));
        Self
    }

    pub(crate) fn publish(self, vault: &Vault) {
        let events = CTX.with(|c| c.borrow_mut().deferred.take()).unwrap_or_default();
        let mut queue = vault.automation.queue.lock().unwrap_or_else(|p| p.into_inner());
        queue.extend(events);
        let excess = queue.len().saturating_sub(QUEUE_CAP);
        queue.drain(..excess);
    }
}

impl Drop for DeferredEvents {
    fn drop(&mut self) {
        CTX.with(|c| c.borrow_mut().deferred = None);
    }
}

/// While alive, changes on this thread are not automation events (undo).
pub struct QuietGuard(());

impl QuietGuard {
    pub fn enter() -> Self {
        CTX.with(|c| c.borrow_mut().suppress += 1);
        QuietGuard(())
    }
}

impl Drop for QuietGuard {
    fn drop(&mut self) {
        CTX.with(|c| c.borrow_mut().suppress -= 1);
    }
}

fn with_rule<R>(depth: u8, rule: &str, f: impl FnOnce() -> R) -> R {
    let prev = CTX.with(|c| {
        let mut c = c.borrow_mut();
        let prev = (c.depth, c.rule.clone());
        c.depth = depth;
        c.rule = Some(rule.to_string());
        prev
    });
    let r = f();
    CTX.with(|c| {
        let mut c = c.borrow_mut();
        c.depth = prev.0;
        c.rule = prev.1;
    });
    r
}

/// `In progress` → `in_progress`.
pub fn norm_status(s: &str) -> String {
    s.trim().to_lowercase().replace([' ', '-'], "_")
}

fn trigger_name(k: &EventKind) -> String {
    match k {
        EventKind::StatusChanged { to, .. } => format!("status → {to}"),
        EventKind::TaskCreated => "task created".into(),
        EventKind::DuePassed => "due date passed".into(),
        EventKind::PrMerged { number } => format!("PR #{number} merged"),
        EventKind::IssueClosed => "issue closed".into(),
    }
}

pub fn trigger_matches(t: &Trigger, k: &EventKind) -> bool {
    match (t, k) {
        (Trigger::StatusChanged { to }, EventKind::StatusChanged { to: now, .. }) => {
            to.as_deref().map(norm_status).filter(|s| !s.is_empty()).is_none_or(|want| want == norm_status(now))
        }
        (Trigger::TaskCreated, EventKind::TaskCreated)
        | (Trigger::DuePassed, EventKind::DuePassed)
        | (Trigger::PrMerged, EventKind::PrMerged { .. })
        | (Trigger::IssueClosed, EventKind::IssueClosed) => true,
        _ => false,
    }
}

pub fn conditions_match(c: &Conditions, n: &NodeSummary) -> bool {
    let set = |o: &Option<String>| o.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    if let Some(client) = set(&c.client) {
        if n.client.as_deref().map(str::to_lowercase).as_deref() != Some(client.as_str()) {
            return false;
        }
    }
    if let Some(tag) = set(&c.tag) {
        let tag = tag.trim_start_matches('#').to_string();
        if !n.tags.iter().any(|t| t.to_lowercase() == tag) {
            return false;
        }
    }
    if let Some(t) = set(&c.node_type) {
        if n.node_type.to_lowercase() != t {
            return false;
        }
    }
    true
}

fn describe_action(a: &Action) -> String {
    match a {
        Action::SetStatus { value } => format!("set status {value}"),
        Action::SetField { field, value } => match value {
            Value::Null => format!("cleared {field}"),
            Value::String(s) => format!("set {field} to {s}"),
            v => format!("set {field} to {v}"),
        },
        Action::AddTag { value } => format!("added tag {}", value.trim_start_matches('#')),
        Action::MoveToFolder { folder } => format!("moved to {}", folder.trim_matches('/')),
        Action::CreateFromTemplate { template, .. } => format!("created a page from {template}"),
        Action::AppendChecklist { text } => format!("added checklist item “{text}”"),
    }
}

fn validate(rule: &Rule) -> CoreResult<()> {
    if rule.name.trim().is_empty() {
        return Err(CoreError::Invalid("a rule needs a name".into()));
    }
    if rule.actions.is_empty() {
        return Err(CoreError::Invalid(format!("rule “{}” has no actions", rule.name)));
    }
    for a in &rule.actions {
        let empty = match a {
            Action::SetStatus { value } | Action::AddTag { value } => value.trim().is_empty(),
            Action::SetField { field, .. } => field.trim().is_empty() || matches!(field.trim(), "id" | "type"),
            Action::MoveToFolder { folder } => folder.trim().is_empty() || folder.contains("..") || folder.trim_start().starts_with('.'),
            Action::CreateFromTemplate { template, .. } => template.trim().is_empty(),
            Action::AppendChecklist { text } => text.trim().is_empty(),
        };
        if empty {
            return Err(CoreError::Invalid(format!("rule “{}”: incomplete action ({})", rule.name, describe_action(a))));
        }
    }
    Ok(())
}

fn now_stamp(now: NaiveDateTime) -> String {
    now.format("%Y-%m-%dT%H:%M:%S").to_string()
}

impl Vault {
    fn automation_path(&self) -> String {
        format!("{META_DIR}/{FILE}")
    }

    pub fn automations(&self) -> CoreResult<AutomationFile> {
        let abs = self.abs_path(&self.automation_path())?;
        if !abs.exists() {
            return Ok(AutomationFile::default());
        }
        let text = std::fs::read_to_string(abs)?;
        if text.trim().is_empty() {
            return Ok(AutomationFile::default());
        }
        Ok(serde_json::from_str(&text)?)
    }

    /// Validate and store all rules (ids are assigned where missing).
    pub fn save_automations(&self, file: &AutomationFile) -> CoreResult<AutomationFile> {
        let file = self.prepare_automations(file)?;
        self.write_file(&self.automation_path(), &(serde_json::to_string_pretty(&file)? + "\n"))?;
        Ok(file)
    }

    // --- data safety ---
    /// Validate rules and assign missing ids, without writing.
    pub fn prepare_automations(&self, file: &AutomationFile) -> CoreResult<AutomationFile> {
        let mut file = file.clone();
        let mut ids = HashSet::new();
        for r in &mut file.rules {
            validate(r)?;
            if r.id.trim().is_empty() || ids.contains(&r.id) {
                r.id = format!("r-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
            }
            ids.insert(r.id.clone());
        }
        Ok(file)
    }

    // --- data safety ---
    /// Dry run of `upsert_automation` / `delete_automation`: the rule and
    /// the diff of `.unboundslate/automations.json`. Writes nothing.
    pub fn automation_preview(&self, rule: Option<Rule>, remove: Option<&str>) -> CoreResult<serde_json::Value> {
        let current = self.automations()?;
        let mut file = current.clone();
        let (rule, created) = match (rule, remove) {
            (_, Some(id)) => {
                let pos = file.rules.iter().position(|r| r.id == id).ok_or_else(|| CoreError::NotFound(format!("automation `{id}`")))?;
                (file.rules.remove(pos), false)
            }
            (Some(rule), None) => {
                validate(&rule)?;
                let created = rule.id.trim().is_empty() || !file.rules.iter().any(|r| r.id == rule.id);
                match file.rules.iter().position(|r| !rule.id.is_empty() && r.id == rule.id) {
                    Some(i) => file.rules[i] = rule.clone(),
                    None => file.rules.push(rule.clone()),
                }
                (rule, created)
            }
            (None, None) => return Err(CoreError::Invalid("nothing to preview".into())),
        };
        let next = self.prepare_automations(&file)?;
        let before = serde_json::to_string_pretty(&current)? + "\n";
        let after = serde_json::to_string_pretty(&next)? + "\n";
        Ok(serde_json::json!({
            "dry_run": true,
            "created": created && remove.is_none(),
            "removed": remove.is_some(),
            "rule": rule,
            "path": self.automation_path(),
            "diff": super::agent::line_diff(&before, &after),
        }))
    }

    /// Insert or replace (by id) one rule.
    pub fn upsert_automation(&self, rule: Rule) -> CoreResult<Rule> {
        let _guard = self.write_lock()?; // --- data safety ---
        validate(&rule)?;
        let mut file = self.automations()?;
        let pos = file.rules.iter().position(|r| !rule.id.is_empty() && r.id == rule.id);
        let index = match pos {
            Some(i) => {
                file.rules[i] = rule;
                i
            }
            None => {
                file.rules.push(rule);
                file.rules.len() - 1
            }
        };
        let saved = self.save_automations(&file)?;
        Ok(saved.rules[index].clone())
    }

    pub fn delete_automation(&self, id: &str) -> CoreResult<Rule> {
        let _guard = self.write_lock()?; // --- data safety ---
        let mut file = self.automations()?;
        let pos = file.rules.iter().position(|r| r.id == id).ok_or_else(|| CoreError::NotFound(format!("automation `{id}`")))?;
        let removed = file.rules.remove(pos);
        self.save_automations(&file)?;
        Ok(removed)
    }

    fn read_state(&self) -> StateFile {
        let path = self.root().join(META_DIR).join(STATE_FILE);
        std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    fn write_state(&self, s: &StateFile) {
        let dir = self.root().join(META_DIR);
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(text) = serde_json::to_string_pretty(s) {
            let tmp = super::writelock::temp_path(&dir.join(STATE_FILE)); // --- data safety ---
            if std::fs::write(&tmp, text).is_ok() {
                let _ = super::platform::replace_file(tmp, dir.join(STATE_FILE)); // --- windows ---
            }
        }
    }

    /// Recent rule runs, newest first (also failures).
    pub fn automation_runs(&self, limit: usize) -> Vec<RunRecord> {
        self.read_state().runs.into_iter().rev().take(limit).collect()
    }

    /// Record an event for the rules (attributed to the rule running on this thread).
    pub fn push_automation_event(&self, node_id: &str, kind: EventKind) {
        let (depth, rule, suppress) = CTX.with(|c| {
            let c = c.borrow();
            (c.depth, c.rule.clone(), c.suppress)
        });
        if suppress > 0 {
            return;
        }
        let event = PendingEvent { node_id: node_id.to_string(), kind, depth, caused_by: rule };
        let Some(event) = CTX.with(|c| {
            if let Some(events) = &mut c.borrow_mut().deferred {
                events.push(event);
                None
            } else {
                Some(event)
            }
        }) else { return };
        let mut q = self.automation.queue.lock().unwrap_or_else(|p| p.into_inner());
        if q.len() >= QUEUE_CAP {
            q.remove(0);
        }
        q.push(event);
    }

    /// Called by the indexer for every changed Markdown file (not during full scans).
    pub(crate) fn observe_indexed(&self, before: Option<&NodeSummary>, id: &str, node: &Node) {
        let t = node.frontmatter.node_type.as_str();
        if !(WORK_TYPES.contains(&t) || t == "milestone") {
            return;
        }
        let now = node.frontmatter.status.clone().unwrap_or_else(|| "todo".into());
        match before {
            None => {
                if !CTX.with(|c| c.borrow().moving.contains(id)) {
                    self.push_automation_event(id, EventKind::TaskCreated);
                }
            }
            Some(b) => {
                let was = b.status.clone().unwrap_or_else(|| "todo".into());
                if norm_status(&was) != norm_status(&now) {
                    self.push_automation_event(id, EventKind::StatusChanged { from: Some(was), to: now });
                }
            }
        }
    }

    pub fn pending_automation_events(&self) -> usize {
        self.automation.queue.lock().unwrap_or_else(|p| p.into_inner()).len()
    }

    /// Queue `due_passed` once per task and due date.
    fn queue_due_passed(&self, now: NaiveDateTime, state: &mut StateFile) {
        let Ok(nodes) = self.index.list_all(&NodeFilter { kind: Some("markdown".into()), ..Default::default() }) else { return }; // --- performance --- no row cap
        for n in nodes {
            if !WORK_TYPES.contains(&n.node_type.as_str()) || is_done(n.status.as_deref()) {
                continue;
            }
            let Some(due) = n.due_date.as_deref().and_then(|d| d.parse::<DueDate>().ok()) else { continue };
            let passed = match due {
                DueDate::Date(d) => d < now.date(),
                DueDate::DateTime(dt) => dt < now,
            };
            let key = format!("{}@{}", n.id, due);
            if passed && state.due_seen.insert(key) {
                self.push_automation_event(&n.id, EventKind::DuePassed);
            }
        }
        while state.due_seen.len() > 5000 {
            let first = state.due_seen.iter().next().cloned();
            if let Some(f) = first {
                state.due_seen.remove(&f);
            }
        }
    }

    /// Evaluate the queued events against the enabled rules and run the
    /// matching ones. Returns the runs of this pass.
    pub fn run_automations(&self, now: NaiveDateTime) -> Vec<RunRecord> {
        let _guard = self.automation.run_lock.lock().unwrap_or_else(|p| p.into_inner());
        if self.journal_active() {
            return vec![]; // inside another logged write: the next pass picks the events up
        }
        let rules: Vec<Rule> = match self.automations() {
            Ok(f) => f.rules.into_iter().filter(|r| r.enabled).collect(),
            Err(e) => {
                tracing::warn!("automations.json: {e}");
                vec![]
            }
        };
        let mut state = self.read_state();
        let due_rules = rules.iter().any(|r| r.trigger == Trigger::DuePassed);
        if due_rules {
            self.queue_due_passed(now, &mut state);
        }
        let mut out: Vec<RunRecord> = Vec::new();
        let mut runs = 0;
        loop {
            let batch: Vec<PendingEvent> = std::mem::take(&mut *self.automation.queue.lock().unwrap_or_else(|p| p.into_inner()));
            if batch.is_empty() || runs >= MAX_RUNS_PER_PASS {
                break;
            }
            for ev in batch {
                if ev.depth >= MAX_DEPTH {
                    tracing::warn!("automation chain cut at depth {} for {}", ev.depth, ev.node_id);
                    continue;
                }
                if let EventKind::StatusChanged { to, .. } = &ev.kind {
                    if is_done(Some(to)) {
                        if let Some(r) = self.run_recurrence(&ev, now) {
                            out.push(r);
                        }
                    }
                }
                for rule in &rules {
                    if runs >= MAX_RUNS_PER_PASS {
                        break;
                    }
                    if ev.caused_by.as_deref() == Some(rule.id.as_str()) || !trigger_matches(&rule.trigger, &ev.kind) {
                        continue;
                    }
                    let Ok(Some(node)) = self.index.get_summary(&ev.node_id) else { continue };
                    if !conditions_match(&rule.conditions, &node) {
                        continue;
                    }
                    runs += 1;
                    out.push(self.run_rule(rule, &node, &ev, now));
                }
            }
        }
        if !out.is_empty() || due_rules {
            state.runs.extend(out.iter().cloned());
            let n = state.runs.len();
            if n > RUNS_KEEP {
                state.runs.drain(..n - RUNS_KEEP);
            }
            self.write_state(&state);
        }
        out
    }

    fn run_recurrence(&self, ev: &PendingEvent, now: NaiveDateTime) -> Option<RunRecord> {
        let fm = self.index.frontmatter_json(&ev.node_id).ok().flatten()?;
        if fm.get("repeat").and_then(|v| v.as_str()).is_none_or(|r| r.trim().is_empty()) || fm.get("recurrence_next").is_some() {
            return None;
        }
        let node = self.index.get_summary(&ev.node_id).ok().flatten()?;
        let result = with_rule(ev.depth + 1, "recurrence", || {
            self.agent_write("recurrence", Some(RECURRENCE_AGENT), || {
                let next = self.spawn_next_occurrence(&ev.node_id, now.date())?;
                let s = match &next {
                    Some(n) => format!("Next “{}” due {}", n.title, n.due_date.as_deref().unwrap_or("–")),
                    None => "No next occurrence".into(),
                };
                Ok((next, s))
            })
        });
        let (summary, action_id, error) = match result {
            Ok((Some(_), Some(a))) => (a.summary, Some(a.id), None),
            Ok(_) => return None,
            Err(e) => (format!("Recurrence failed: {e}"), None, Some(e.to_string())),
        };
        Some(RunRecord {
            at: now_stamp(now),
            rule_id: "recurrence".into(),
            rule: "Recurrence".into(),
            node_id: node.id,
            node_title: node.title,
            trigger: trigger_name(&ev.kind),
            summary,
            action_id,
            error,
        })
    }

    fn run_rule(&self, rule: &Rule, node: &NodeSummary, ev: &PendingEvent, now: NaiveDateTime) -> RunRecord {
        let agent = format!("Automation: {}", rule.name);
        let result = with_rule(ev.depth + 1, &rule.id, || {
            self.agent_write("automation", Some(&agent), || {
                let done = self.apply_actions(rule, &node.id, now)?;
                Ok(((), format!("{} on “{}”: {}", rule.name, node.title, done.join(", "))))
            })
        });
        let (summary, action_id, error) = match result {
            Ok((_, Some(a))) => (a.summary, Some(a.id), None),
            Ok((_, None)) => (format!("{} on “{}”: nothing to change", rule.name, node.title), None, None),
            Err(e) => {
                tracing::warn!("automation {}: {e}", rule.name);
                (format!("{} on “{}” failed: {e}", rule.name, node.title), None, Some(e.to_string()))
            }
        };
        RunRecord {
            at: now_stamp(now),
            rule_id: rule.id.clone(),
            rule: rule.name.clone(),
            node_id: node.id.clone(),
            node_title: node.title.clone(),
            trigger: trigger_name(&ev.kind),
            summary,
            action_id,
            error,
        }
    }

    fn apply_actions(&self, rule: &Rule, id: &str, now: NaiveDateTime) -> CoreResult<Vec<String>> {
        let mut done = Vec::new();
        for a in &rule.actions {
            match a {
                Action::SetStatus { value } => {
                    self.upsert_task(TaskInput { id: Some(id.into()), status: Some(norm_status(value)), ..Default::default() })?;
                }
                Action::SetField { field, value } => {
                    let mut fields = Map::new();
                    fields.insert(field.trim().to_string(), value.clone());
                    self.write_note(&NoteInput { r#ref: Some(id.into()), fields: Some(fields), ..Default::default() })?;
                }
                Action::AddTag { value } => {
                    let (_, n) = self.read_node(id)?;
                    let tag = value.trim().trim_start_matches('#').to_lowercase();
                    if !n.frontmatter.tags.iter().any(|t| t.trim_start_matches('#').eq_ignore_ascii_case(&tag)) {
                        let mut tags = n.frontmatter.tags.clone();
                        tags.push(tag);
                        self.upsert_task(TaskInput { id: Some(id.into()), tags: Some(tags), ..Default::default() })?;
                    }
                }
                Action::MoveToFolder { folder } => {
                    self.move_node(id, folder)?;
                }
                Action::CreateFromTemplate { template, title } => {
                    let (s, _) = self.read_node(id)?;
                    let t = title.clone().unwrap_or_else(|| "Follow-up: {{task}}".into()).replace("{{task}}", &s.title);
                    let assignee = self.index.frontmatter_json(id)?.and_then(|f| f.get("assignee").and_then(|v| v.as_str()).map(str::to_string));
                    self.create_from_template(template, &t, s.client.as_deref(), assignee.as_deref(), now)?;
                }
                Action::AppendChecklist { text } => {
                    let (_, n) = self.read_node(id)?;
                    if !checklist::items(&n.body).iter().any(|i| i.text == text.trim()) {
                        self.edit_checklist(id, &ChecklistOp::Add { text: text.clone() })?;
                    }
                }
            }
            done.push(describe_action(a));
        }
        Ok(done)
    }

    /// Move a note into `folder` (keeps its id; the old file goes to the trash).
    pub fn move_node(&self, id: &str, folder: &str) -> CoreResult<String> {
        let (s, node) = self.read_node(id)?;
        let folder = folder.trim().trim_matches('/');
        self.abs_path(folder)?;
        let (current, file) = s.path.rsplit_once('/').unwrap_or(("", s.path.as_str()));
        if current == folder {
            return Ok(s.path);
        }
        let target = if folder.is_empty() { file.to_string() } else { format!("{folder}/{file}") };
        let rel = if self.abs_path(&target)?.exists() { self.unique_path(folder, &node.frontmatter.title, ".md")? } else { target };
        CTX.with(|c| c.borrow_mut().moving.insert(s.id.clone()));
        let r = self.trash_file(&s.path).and_then(|_| self.write_node(&rel, &node));
        CTX.with(|c| c.borrow_mut().moving.remove(&s.id));
        r?;
        Ok(rel)
    }
}

/// What `get_schema` says about work fields and automations.
pub fn extend_schema(schema: &mut Value) {
    if let Some(fm) = schema.get_mut("frontmatter").and_then(|v| v.as_object_mut()) {
        fm.insert("story_points".into(), json!({"type": "number", "range": [0, 1000], "note": "estimate in points (Jira); summed in the outline roll-up"}));
        fm.insert("assignee".into(), json!({"type": "string", "note": "person (GitHub login for synced issues)"}));
        fm.insert("repeat".into(), json!({"type": "string", "examples": ["every 2 weeks", "every monday", "every mon, thu", "every weekday", "monthly on 1", "yearly", "after completion 3 days"], "note": "recurring task: when it is set to done the next occurrence is created as a new note (calendar rules continue from the due date, completion rules from the day it was done)"}));
        fm.insert("recurrence_of / recurrence_next".into(), json!({"type": "string (node id)", "note": "links the occurrences of a recurring task; written by the app"}));
        fm.insert("milestone".into(), json!({"type": "boolean", "note": "true (or type: milestone) makes the item a zero-length milestone on the Gantt; a string value is a GitHub milestone title instead"}));
        fm.insert("github_prs".into(), json!({"type": "array of {number, title, state: open|merged|closed, url}", "note": "pull requests that reference the linked issue; written by the GitHub sync"}));
    }
    schema["automations"] = json!({
        "file": ".unboundslate/automations.json",
        "rule": {"id": "string", "name": "string", "enabled": "boolean", "trigger": "{kind}", "conditions": {"client": "string", "tag": "string", "type": "string"}, "actions": "[{kind, ...}]"},
        "triggers": {"status_changed": "{to?: status}", "task_created": "{}", "due_passed": "{} (once per due date)", "pr_merged": "{} (a PR referencing the linked issue was merged)", "issue_closed": "{} (linked issue closed on GitHub)"},
        "actions": {"set_status": "{value}", "set_field": "{field, value} (null removes)", "add_tag": "{value}", "move_to_folder": "{folder}", "create_from_template": "{template, title?} ({{task}} = task title)", "append_checklist": "{text}"},
        "log": "every run is in the agent log as agent \"Automation: <rule name>\" and can be undone with undo_agent_change",
        "tools": ["list_automations", "upsert_automation"]
    });
    if let Some(tools) = schema.pointer_mut("/writing/tools").and_then(|v| v.as_array_mut()) {
        tools.push(json!("upsert_automation"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").unwrap()
    }

    fn vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        super::super::demo::write_demo_vault(dir.path()).unwrap();
        // Start without the demo's example rules.
        std::fs::remove_file(dir.path().join(META_DIR).join(FILE)).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        (dir, v)
    }

    fn rule(name: &str, trigger: Trigger, actions: Vec<Action>) -> Rule {
        Rule { id: String::new(), name: name.into(), enabled: true, trigger, conditions: Conditions::default(), actions }
    }

    fn status(v: &Vault, id: &str) -> Option<String> {
        v.index.get_summary(id).unwrap().unwrap().status
    }

    #[test]
    fn rules_are_validated_and_stored() {
        let (dir, v) = vault();
        assert!(v.upsert_automation(rule("", Trigger::TaskCreated, vec![Action::AddTag { value: "x".into() }])).is_err());
        assert!(v.upsert_automation(rule("No actions", Trigger::TaskCreated, vec![])).is_err());
        assert!(v.upsert_automation(rule("Escape", Trigger::TaskCreated, vec![Action::MoveToFolder { folder: "../x".into() }])).is_err());
        let r = v.upsert_automation(rule("Tag new", Trigger::TaskCreated, vec![Action::AddTag { value: "#triage".into() }])).unwrap();
        assert!(r.id.starts_with("r-"));
        let text = std::fs::read_to_string(dir.path().join(".unboundslate/automations.json")).unwrap();
        assert!(text.contains("\"kind\": \"task_created\""), "{text}");
        let mut off = r.clone();
        off.enabled = false;
        v.upsert_automation(off).unwrap();
        assert_eq!(v.automations().unwrap().rules.len(), 1);
        assert!(!v.automations().unwrap().rules[0].enabled);
        v.delete_automation(&r.id).unwrap();
        assert!(v.automations().unwrap().rules.is_empty());
    }

    #[test]
    fn status_change_runs_rule_logged_and_undoable() {
        let (dir, v) = vault();
        let mut r = rule("Done means verified", Trigger::StatusChanged { to: Some("Done".into()) }, vec![
            Action::AddTag { value: "shipped".into() },
            Action::AppendChecklist { text: "Write release note".into() },
            Action::SetField { field: "verified_by".into(), value: json!("automation") },
        ]);
        r.conditions.client = Some("acme corp".into());
        v.upsert_automation(r).unwrap();
        v.upsert_task(TaskInput { id: Some("task-latency".into()), status: Some("done".into()), ..Default::default() }).unwrap();
        // A Globex task does not match the condition.
        v.upsert_task(TaskInput { id: Some("Build RAG index".into()), status: Some("done".into()), ..Default::default() }).unwrap();
        let runs = v.run_automations(at("2026-11-25T10:00"));
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert!(runs[0].error.is_none(), "{runs:?}");
        let (s, n) = v.read_node("task-latency").unwrap();
        assert!(s.tags.contains(&"shipped".to_string()));
        assert!(n.body.contains("- [ ] Write release note"));
        assert_eq!(n.frontmatter.extra.get("verified_by").and_then(|x| x.as_str()), Some("automation"));
        let log = v.agent_actions(5);
        assert_eq!(log[0].agent.as_deref(), Some("Automation: Done means verified"));
        assert_eq!(v.automation_runs(5).len(), 1);
        // Nothing runs twice.
        assert!(v.run_automations(at("2026-11-25T10:01")).is_empty());
        // Undo puts the file back.
        v.undo_agent_action(&log[0].id, false).unwrap();
        let text = std::fs::read_to_string(dir.path().join(&s.path)).unwrap();
        assert!(!text.contains("shipped") && !text.contains("release note"), "{text}");
        assert!(v.run_automations(at("2026-11-25T10:02")).is_empty(), "undo does not trigger rules");
    }

    #[test]
    fn chains_stop_and_rules_ignore_their_own_changes() {
        let (_d, v) = vault();
        // A → B → A ... would loop forever without the guards.
        v.upsert_automation(rule("To review", Trigger::StatusChanged { to: Some("todo".into()) }, vec![Action::SetStatus { value: "review".into() }])).unwrap();
        v.upsert_automation(rule("Back to todo", Trigger::StatusChanged { to: Some("review".into()) }, vec![Action::SetStatus { value: "todo".into() }])).unwrap();
        v.upsert_task(TaskInput { id: Some("task-latency".into()), status: Some("todo".into()), ..Default::default() }).unwrap();
        let runs = v.run_automations(at("2026-11-25T10:00"));
        assert!(runs.len() <= MAX_DEPTH as usize, "{runs:?}");
        assert!(v.pending_automation_events() == 0);
    }

    #[test]
    fn created_tasks_move_and_template_follow_ups() {
        let (dir, v) = vault();
        let mut r = rule("Triage bugs", Trigger::TaskCreated, vec![
            Action::MoveToFolder { folder: "inbox/bugs".into() },
            Action::CreateFromTemplate { template: "Decision record".into(), title: Some("Decide on {{task}}".into()) },
        ]);
        r.conditions.tag = Some("bug".into());
        v.upsert_automation(r).unwrap();
        v.upsert_task(TaskInput { title: Some("Plain task".into()), ..Default::default() }).unwrap();
        let t = v.upsert_task(TaskInput { title: Some("Crash on login".into()), tags: Some(vec!["bug".into()]), ..Default::default() }).unwrap();
        let runs = v.run_automations(at("2026-11-25T10:00"));
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert!(runs[0].error.is_none(), "{runs:?}");
        let moved = v.index.get_summary(&t.id).unwrap().unwrap();
        assert_eq!(moved.path, "inbox/bugs/crash-on-login.md");
        assert!(!dir.path().join("tasks/crash-on-login.md").exists());
        assert!(v.index.resolve("Decide on Crash on login").unwrap().is_some());
        // The moved file is not a "created" task for other rules.
        assert!(v.run_automations(at("2026-11-25T10:01")).is_empty());
        // Undo restores the old location.
        v.undo_agent_action(&runs[0].action_id.clone().unwrap(), false).unwrap();
        assert!(dir.path().join("tasks/crash-on-login.md").exists());
        assert!(!dir.path().join("inbox/bugs/crash-on-login.md").exists());
    }

    #[test]
    fn due_passed_fires_once_per_due_date() {
        let (_d, v) = vault();
        v.upsert_automation(rule("Flag late", Trigger::DuePassed, vec![Action::AddTag { value: "late".into() }])).unwrap();
        let runs = v.run_automations(at("2026-11-27T09:00"));
        // Latency test plan is due 26 Nov, still open.
        assert!(runs.iter().any(|r| r.node_title == "Latency test plan"), "{runs:?}");
        assert!(v.run_automations(at("2026-11-27T10:00")).is_empty());
        // A new due date that passes again fires again.
        v.upsert_task(TaskInput { id: Some("task-latency".into()), due_date: Some("2026-11-26T08:00".into()), ..Default::default() }).unwrap();
        let again = v.run_automations(at("2026-11-27T11:00"));
        assert_eq!(again.iter().filter(|r| r.node_title == "Latency test plan").count(), 1, "{again:?}");
    }

    #[test]
    fn recurring_task_spawns_next_on_done() {
        let (_d, v) = vault();
        v.upsert_task(TaskInput { id: Some("task-weekly-review".into()), repeat: Some("every friday".into()), ..Default::default() }).unwrap();
        v.run_automations(at("2026-11-25T09:00"));
        v.upsert_task(TaskInput { id: Some("task-weekly-review".into()), status: Some("done".into()), ..Default::default() }).unwrap();
        let runs = v.run_automations(at("2026-11-25T10:00"));
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert_eq!(runs[0].rule, "Recurrence");
        let (_, old) = v.read_node("task-weekly-review").unwrap();
        let next_id = old.frontmatter.extra.get("recurrence_next").and_then(|x| x.as_str()).unwrap().to_string();
        let next = v.index.get_summary(&next_id).unwrap().unwrap();
        assert_eq!(next.due_date.as_deref(), Some("2026-12-04T16:00"));
        assert_eq!(status(&v, &next_id).as_deref(), Some("todo"));
        assert_eq!(v.agent_actions(1)[0].agent.as_deref(), Some(RECURRENCE_AGENT));
        // Re-opening and closing again does not spawn a second one.
        v.upsert_task(TaskInput { id: Some("task-weekly-review".into()), status: Some("todo".into()), ..Default::default() }).unwrap();
        v.upsert_task(TaskInput { id: Some("task-weekly-review".into()), status: Some("done".into()), ..Default::default() }).unwrap();
        assert!(v.run_automations(at("2026-11-25T11:00")).is_empty());
    }

    #[test]
    fn agents_manage_rules_over_mcp() {
        use crate::mcp::tools::call;
        let (_d, v) = vault();
        let r = call(&v, "upsert_automation", &json!({"name": "Merged means done", "trigger": {"kind": "pr_merged"}, "actions": [{"kind": "set_status", "value": "done"}]}), false, Some("claude-code")).unwrap();
        assert_eq!(r["created"], true);
        assert!(r["logged"]["id"].is_string(), "{r}");
        let id = r["rule"]["id"].as_str().unwrap().to_string();
        let list = call(&v, "list_automations", &json!({}), false, None).unwrap();
        assert_eq!(list["rules"][0]["trigger"]["kind"], "pr_merged");
        assert!(call(&v, "upsert_automation", &json!({"name": "x", "trigger": {"kind": "nope"}, "actions": []}), false, None).is_err());
        assert!(call(&v, "upsert_automation", &json!({"id": id, "remove": true}), true, None).is_err(), "read-only");
        call(&v, "upsert_automation", &json!({"id": id, "remove": true}), false, None).unwrap();
        assert!(v.automations().unwrap().rules.is_empty());
        // upsert_task takes repeat and story points.
        let t = call(&v, "upsert_task", &json!({"title": "Invoice run", "repeat": "monthly on 1", "story_points": 3}), false, None).unwrap();
        let fm = v.index.frontmatter_json(t["task"]["id"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!((fm["repeat"].as_str(), fm["story_points"].as_u64()), (Some("monthly on 1"), Some(3)));
        assert!(call(&v, "upsert_task", &json!({"title": "Bad", "repeat": "whenever"}), false, None).is_err());
    }

    #[test]
    fn demo_rules_parse_and_run() {
        let dir = tempfile::tempdir().unwrap();
        super::super::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        assert_eq!(v.automations().unwrap().rules.len(), 3);
        v.upsert_task(TaskInput { id: Some("task-latency".into()), status: Some("done".into()), ..Default::default() }).unwrap();
        let runs = v.run_automations(at("2026-11-25T10:00"));
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert!(v.index.get_summary("task-latency").unwrap().unwrap().tags.contains(&"shipped".to_string()));
    }

    #[test]
    fn schema_mentions_automations() {
        let (_d, v) = vault();
        let s = v.schema().unwrap();
        assert!(s["automations"]["triggers"]["pr_merged"].is_string());
        assert!(s["frontmatter"]["repeat"].is_object());
        assert!(s["frontmatter"]["story_points"].is_object());
    }
}
