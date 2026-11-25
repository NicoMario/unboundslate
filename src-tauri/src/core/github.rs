//! Two-way sync between GitHub Issues and task nodes.
//!
//! Each mapped repository (`owner/name` → client, project, folder) is pulled
//! incrementally (`since` = last sync). An issue becomes a Markdown task with
//! `github_issue_url`; the last synced remote state is kept in the task's
//! frontmatter (`github_state`, `github_title`, `github_labels`,
//! `github_updated_at`) so both sides can tell what changed:
//!
//! * remote changed, local not → the task follows the issue
//!   (title, labels → tags, assignee, milestone, open/closed → status);
//! * local changed, remote not → the issue follows the task
//!   (done ↔ closed, title);
//! * both changed → title from GitHub, and *closed wins* for the state;
//!   the conflict is reported.
//!
//! The issue body is copied once when the task is created; after that the
//! Markdown body belongs to the vault. Pull requests are skipped.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_yaml::Value as Yaml;

use super::error::{CoreError, CoreResult};
use super::index::{NodeFilter, NodeSummary};
use super::node::{Frontmatter, Node, NodeType};
use super::vault::{slugify, Vault, META_DIR};
use super::work::is_done;

pub const CONFIG_FILE: &str = "github.json";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Issue {
    pub number: u64,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    /// `open` or `closed`.
    pub state: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub milestone: Option<String>,
    pub html_url: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct IssuePatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// The GitHub REST API, as far as the sync needs it (fake in tests).
pub trait GithubApi {
    /// Issues (not pull requests) updated since `since` (ISO-8601), all states.
    fn list_issues(&self, repo: &str, since: Option<&str>) -> CoreResult<Vec<Issue>>;
    fn update_issue(&self, repo: &str, number: u64, patch: &IssuePatch) -> CoreResult<Issue>;
    // --- work (Trello/Jira) ---
    /// Pull requests that reference the issue (open, merged or closed).
    fn linked_pull_requests(&self, _repo: &str, _number: u64) -> CoreResult<Vec<PullRef>> {
        Ok(vec![])
    }
    /// Comments on the issue, oldest first.
    fn issue_comments(&self, _repo: &str, _number: u64) -> CoreResult<Vec<IssueComment>> {
        Ok(vec![])
    }
    fn create_issue(&self, _repo: &str, _issue: &NewIssue) -> CoreResult<Issue> {
        Err(CoreError::Invalid("this GitHub connection cannot create issues".into()))
    }
}

// --- work (Trello/Jira) ---
/// A pull request linked to an issue, as stored in the task's `github_prs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PullRef {
    pub number: u64,
    pub title: String,
    /// `open`, `merged` or `closed` (closed without merging).
    pub state: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueComment {
    pub id: u64,
    pub author: String,
    pub body: String,
    pub created_at: String,
    pub url: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewIssue {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub assignees: Vec<String>,
}

/// Heading of the section the sync keeps the issue comments in.
pub const COMMENTS_HEADING: &str = "GitHub comments";

/// The body without the section under `heading` (any level), byte for byte otherwise.
pub fn remove_section(body: &str, heading: &str) -> String {
    let lines: Vec<&str> = body.split_inclusive('\n').collect();
    let level_of = |l: &str| {
        let t = l.trim_end();
        let h = t.chars().take_while(|c| *c == '#').count();
        ((1..=6).contains(&h) && t[h..].starts_with(' ')).then(|| (h, t[h..].trim().to_string()))
    };
    let mut fence = false;
    let mut start = None;
    let mut end = lines.len();
    for (i, l) in lines.iter().enumerate() {
        let t = l.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        if let Some((lvl, text)) = level_of(l) {
            match start {
                None if text.eq_ignore_ascii_case(heading) => start = Some((i, lvl)),
                Some((_, sl)) if lvl <= sl => {
                    end = i;
                    break;
                }
                _ => {}
            }
        }
    }
    let Some((s, _)) = start else { return body.to_string() };
    let mut out: String = lines[..s].concat();
    let rest: String = lines[end..].concat();
    if rest.is_empty() {
        let trimmed = out.trim_end().len();
        out.truncate(trimmed);
        if !out.is_empty() {
            out.push('\n');
        }
    }
    out + &rest
}

/// Markdown of the comments section (without its heading).
pub fn comments_markdown(comments: &[IssueComment]) -> String {
    comments
        .iter()
        .map(|c| {
            let quoted: Vec<String> = c.body.trim().lines().map(|l| if l.trim().is_empty() { ">".to_string() } else { format!("> {l}") }).collect();
            format!("**{}** · {} · [comment]({})\n\n{}", c.author, c.created_at.get(..10).unwrap_or(&c.created_at), c.url, quoted.join("\n"))
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn with_comments(body: &str, comments: &[IssueComment]) -> String {
    if comments.is_empty() {
        return remove_section(body, COMMENTS_HEADING);
    }
    super::agent::replace_section(body, COMMENTS_HEADING, &comments_markdown(comments))
}

fn prs_of(fm: &Frontmatter) -> Vec<PullRef> {
    fm.extra.get("github_prs").and_then(|v| serde_yaml::from_value(v.clone()).ok()).unwrap_or_default()
}

/// The mapped repository a local task belongs to (client, then project).
pub fn repo_for<'a>(cfg: &'a GithubConfig, client: Option<&str>, project: Option<&str>) -> Option<&'a RepoMapping> {
    let eq = |a: &Option<String>, b: Option<&str>| a.as_deref().map(str::to_lowercase) == b.map(str::to_lowercase);
    let same_client: Vec<&RepoMapping> = cfg.repos.iter().filter(|m| eq(&m.client, client)).collect();
    same_client.iter().find(|m| project.is_some() && eq(&m.project, project)).copied().or_else(|| (same_client.len() == 1).then(|| same_client[0]))
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RepoMapping {
    /// `owner/name`
    pub repo: String,
    #[serde(default)]
    pub client: Option<String>,
    #[serde(default)]
    pub project: Option<String>,
    /// Folder for new tasks; default `clients/<client>/tasks` or `tasks/github/<name>`.
    #[serde(default)]
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GithubConfig {
    #[serde(default)]
    pub repos: Vec<RepoMapping>,
    /// Last successful sync per repository (UTC, ISO-8601).
    #[serde(default)]
    pub last_sync: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SyncReport {
    pub created: Vec<String>,
    pub updated: Vec<String>,
    pub pushed: Vec<String>,
    pub conflicts: Vec<String>,
    pub errors: Vec<String>,
}

pub fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let ok = |s: Option<&str>| s.is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)));
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

fn issue_prefix(repo: &str) -> String {
    format!("https://github.com/{repo}/issues/")
}

fn number_of(url: &str, repo: &str) -> Option<u64> {
    url.strip_prefix(&issue_prefix(repo))?.split(['/', '#', '?']).next()?.parse().ok()
}

fn s(v: &str) -> Yaml {
    Yaml::String(v.to_string())
}

fn extra_str<'a>(fm: &'a Frontmatter, key: &str) -> Option<&'a str> {
    fm.extra.get(key).and_then(|v| v.as_str())
}

fn extra_list(fm: &Frontmatter, key: &str) -> Vec<String> {
    fm.extra
        .get(key)
        .and_then(|v| v.as_sequence())
        .map(|seq| seq.iter().filter_map(|x| x.as_str().map(str::to_lowercase)).collect())
        .unwrap_or_default()
}

fn set_opt(fm: &mut Frontmatter, key: &str, v: Option<&str>) {
    match v {
        Some(v) => {
            fm.extra.insert(key.into(), s(v));
        }
        None => {
            fm.extra.remove(key);
        }
    }
}

/// Record the remote state the task now agrees with.
fn remember(fm: &mut Frontmatter, issue: &Issue) {
    fm.extra.insert("github_state".into(), s(&issue.state));
    fm.extra.insert("github_title".into(), s(&issue.title));
    fm.extra.insert(
        "github_labels".into(),
        Yaml::Sequence(issue.labels.iter().map(|l| s(&l.to_lowercase())).collect()),
    );
    fm.extra.insert("github_updated_at".into(), s(&issue.updated_at));
}

/// Apply remote fields to the task (labels replace the previously synced labels only).
fn apply_remote(fm: &mut Frontmatter, issue: &Issue, take_state: bool) {
    fm.title = issue.title.clone();
    let old: Vec<String> = extra_list(fm, "github_labels");
    let mut tags: Vec<String> = fm.tags.iter().filter(|t| !old.contains(&t.to_lowercase())).cloned().collect();
    for l in &issue.labels {
        if !tags.iter().any(|t| t.eq_ignore_ascii_case(l)) {
            tags.push(l.to_lowercase());
        }
    }
    fm.tags = tags;
    set_opt(fm, "assignee", issue.assignee.as_deref());
    set_opt(fm, "milestone", issue.milestone.as_deref());
    if take_state {
        let done = is_done(fm.status.as_deref());
        if issue.state == "closed" && !done {
            fm.status = Some("done".into());
        } else if issue.state == "open" && done {
            fm.status = Some("todo".into());
        }
    }
}

impl Vault {
    fn github_config_path(&self) -> String {
        format!("{META_DIR}/{CONFIG_FILE}")
    }

    pub fn github_config(&self) -> CoreResult<GithubConfig> {
        let abs = self.abs_path(&self.github_config_path())?;
        if !abs.exists() {
            return Ok(GithubConfig::default());
        }
        Ok(serde_json::from_str(&std::fs::read_to_string(abs)?)?)
    }

    pub fn save_github_config(&self, cfg: &GithubConfig) -> CoreResult<()> {
        for r in &cfg.repos {
            if !valid_repo(&r.repo) {
                return Err(CoreError::Invalid(format!("`{}` is not an owner/name repository", r.repo)));
            }
        }
        let abs = self.abs_path(&self.github_config_path())?;
        if let Some(parent) = abs.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(abs, serde_json::to_string_pretty(cfg)? + "\n")?;
        Ok(())
    }

    /// Run one sync over every mapped repository. `now` is the UTC time the
    /// sync started (stored as the next `since`).
    pub fn github_sync(&self, api: &dyn GithubApi, now: &str) -> CoreResult<SyncReport> {
        let mut cfg = self.github_config()?;
        let mut report = SyncReport::default();
        for mapping in cfg.repos.clone() {
            match self.sync_repo(api, &mapping, cfg.last_sync.get(&mapping.repo).map(String::as_str), &mut report) {
                Ok(()) => {
                    cfg.last_sync.insert(mapping.repo.clone(), now.to_string());
                }
                Err(e) => report.errors.push(format!("{}: {e}", mapping.repo)),
            }
        }
        self.save_github_config(&cfg)?;
        Ok(report)
    }

    fn linked_tasks(&self, repo: &str) -> CoreResult<HashMap<u64, NodeSummary>> {
        let prefix = issue_prefix(repo);
        Ok(self
            .index
            .list_all(&NodeFilter { kind: Some("markdown".into()), ..Default::default() })? // --- performance --- no row cap
            .into_iter()
            .filter_map(|n| {
                let url = n.github_issue_url.clone()?;
                url.starts_with(&prefix).then(|| number_of(&url, repo).map(|num| (num, n)))?
            })
            .collect())
    }

    fn sync_repo(&self, api: &dyn GithubApi, m: &RepoMapping, since: Option<&str>, report: &mut SyncReport) -> CoreResult<()> {
        let linked = self.linked_tasks(&m.repo)?;
        let remote = api.list_issues(&m.repo, since)?;
        let mut touched_remotely = std::collections::HashSet::new();

        // Pull.
        for issue in &remote {
            match linked.get(&issue.number) {
                None => {
                    if since.is_some() && issue.state == "closed" {
                        continue; // closed before we ever saw it
                    }
                    let folder = m.folder.clone().unwrap_or_else(|| match &m.client {
                        Some(c) => format!("clients/{}/tasks", slugify(c)),
                        None => format!("tasks/github/{}", slugify(m.repo.split('/').nth(1).unwrap_or("repo"))),
                    });
                    let rel = self.unique_path(&folder, &format!("gh-{} {}", issue.number, issue.title), ".md")?;
                    let mut fm = Frontmatter::new(issue.title.clone(), NodeType::Task);
                    fm.client = m.client.clone();
                    fm.project = m.project.clone();
                    fm.github_issue_url = Some(issue.html_url.clone());
                    fm.status = Some(if issue.state == "closed" { "done" } else { "todo" }.into());
                    apply_remote(&mut fm, issue, false);
                    remember(&mut fm, issue);
                    let body = format!("# {}\n\n{}\n", issue.title, issue.body.as_deref().unwrap_or("").trim());
                    self.write_node(&rel, &Node::new(fm, body))?;
                    report.created.push(rel);
                    touched_remotely.insert(issue.number);
                }
                Some(summary) => {
                    let (_, mut node) = self.read_node(&summary.id)?;
                    let fm = &mut node.frontmatter;
                    if extra_str(fm, "github_updated_at") == Some(issue.updated_at.as_str()) {
                        continue;
                    }
                    let synced_state = extra_str(fm, "github_state").unwrap_or("open").to_string();
                    let local_state = if is_done(fm.status.as_deref()) { "closed" } else { "open" };
                    let remote_moved = issue.state != synced_state;
                    let local_moved = local_state != synced_state;
                    if remote_moved && local_moved && issue.state != local_state {
                        report.conflicts.push(format!("#{} {}: changed on both sides; closed wins", issue.number, issue.title));
                    }
                    let take_state = remote_moved && !(local_moved && local_state == "closed");
                    let local_title_moved = extra_str(fm, "github_title").is_some_and(|t| t != fm.title);
                    if local_title_moved && extra_str(fm, "github_title") != Some(issue.title.as_str()) {
                        report.conflicts.push(format!("#{}: title changed on both sides; GitHub's title kept", issue.number));
                    }
                    // --- work (Trello/Jira) ---
                    let closed_remotely = take_state && issue.state == "closed" && synced_state == "open";
                    apply_remote(fm, issue, take_state);
                    remember(fm, issue);
                    if local_moved && local_state == "closed" && issue.state == "open" {
                        // Keep "closed wins": remember the old state so the push below closes it.
                        fm.extra.insert("github_state".into(), s(&synced_state));
                    }
                    self.write_node(&summary.path, &node)?;
                    report.updated.push(summary.path.clone());
                    if closed_remotely {
                        self.push_automation_event(&summary.id, super::automation::EventKind::IssueClosed);
                    }
                    if !(local_moved && local_state == "closed") {
                        touched_remotely.insert(issue.number);
                    }
                }
            }
        }

        // Push local changes the remote has not seen.
        for (number, summary) in self.linked_tasks(&m.repo)? {
            if touched_remotely.contains(&number) {
                continue;
            }
            let (_, mut node) = self.read_node(&summary.id)?;
            let fm = &mut node.frontmatter;
            let Some(synced_state) = extra_str(fm, "github_state").map(str::to_string) else {
                continue; // linked by hand, never synced: pull it first
            };
            let local_state = if is_done(fm.status.as_deref()) { "closed" } else { "open" };
            let mut patch = IssuePatch::default();
            if local_state != synced_state {
                patch.state = Some(local_state.into());
                patch.state_reason = Some(if local_state == "closed" { "completed" } else { "reopened" }.into());
            }
            if extra_str(fm, "github_title").is_some_and(|t| t != fm.title) {
                patch.title = Some(fm.title.clone());
            }
            if patch == IssuePatch::default() {
                continue;
            }
            let issue = api.update_issue(&m.repo, number, &patch)?;
            remember(fm, &issue);
            self.write_node(&summary.path, &node)?;
            report.pushed.push(format!("#{number} {}", issue.title));
        }
        // --- work (Trello/Jira) ---
        self.sync_prs_and_comments(api, m, since, &remote, report)?;
        Ok(())
    }

    /// Linked pull requests and comments of the issues that changed since
    /// the last sync (plus issues with an open pull request, until it is
    /// merged or closed). A newly merged PR is an automation event (not on a
    /// repository's first sync).
    fn sync_prs_and_comments(&self, api: &dyn GithubApi, m: &RepoMapping, since: Option<&str>, remote: &[Issue], report: &mut SyncReport) -> CoreResult<()> {
        let fresh: std::collections::HashSet<u64> = remote.iter().map(|i| i.number).collect();
        for (number, summary) in self.linked_tasks(&m.repo)? {
            let (_, mut node) = self.read_node(&summary.id)?;
            let old = prs_of(&node.frontmatter);
            if !fresh.contains(&number) && !old.iter().any(|p| p.state == "open") {
                continue;
            }
            let prs = api.linked_pull_requests(&m.repo, number)?;
            let mut changed = false;
            let mut merged = Vec::new();
            if prs != old {
                for p in prs.iter().filter(|p| p.state == "merged") {
                    if !old.iter().any(|o| o.number == p.number && o.state == "merged") {
                        merged.push(p.number);
                    }
                }
                if prs.is_empty() {
                    node.frontmatter.extra.remove("github_prs");
                } else {
                    node.frontmatter.extra.insert("github_prs".into(), serde_yaml::to_value(&prs)?);
                }
                changed = true;
            }
            if fresh.contains(&number) {
                let comments = api.issue_comments(&m.repo, number)?;
                let body = with_comments(&node.body, &comments);
                if body != node.body {
                    node.body = body;
                    changed = true;
                }
            }
            if changed {
                self.write_node(&summary.path, &node)?;
                if !report.updated.contains(&summary.path) && !report.created.contains(&summary.path) {
                    report.updated.push(summary.path.clone());
                }
            }
            if since.is_some() {
                for n in merged {
                    self.push_automation_event(&summary.id, super::automation::EventKind::PrMerged { number: n });
                }
            }
        }
        Ok(())
    }

    /// Create a GitHub issue for a local task in its mapped repository (or
    /// `repo`) and link the task to it.
    pub fn github_create_issue(&self, api: &dyn GithubApi, reference: &str, repo: Option<&str>) -> CoreResult<NodeSummary> {
        let (summary, mut node) = self.read_node(reference)?;
        if let Some(url) = &node.frontmatter.github_issue_url {
            return Err(CoreError::Invalid(format!("“{}” is already linked to {url}", summary.title)));
        }
        let cfg = self.github_config()?;
        let mapping = match repo.filter(|r| !r.trim().is_empty()) {
            Some(r) => cfg
                .repos
                .iter()
                .find(|m| m.repo.eq_ignore_ascii_case(r.trim()))
                .ok_or_else(|| CoreError::Invalid(format!("`{r}` is not a mapped repository (Agents → GitHub)")))?,
            None => repo_for(&cfg, node.frontmatter.client.as_deref(), node.frontmatter.project.as_deref())
                .ok_or_else(|| CoreError::Invalid(format!("no repository is mapped to {}", node.frontmatter.client.as_deref().unwrap_or("tasks without a client"))))?,
        };
        let fm = &node.frontmatter;
        let mut body = remove_section(&node.body, COMMENTS_HEADING);
        if let Some(first) = body.lines().next() {
            if first.starts_with("# ") && first.trim_start_matches('#').trim() == fm.title {
                body = body[first.len()..].trim_start().to_string();
            }
        }
        let new = NewIssue {
            title: fm.title.clone(),
            body: Some(body.trim().to_string()).filter(|b| !b.is_empty()),
            labels: fm.normalized_tags(),
            assignees: extra_str(fm, "assignee").map(|a| vec![a.to_string()]).unwrap_or_default(),
        };
        let issue = api.create_issue(&mapping.repo, &new)?;
        let fm = &mut node.frontmatter;
        fm.github_issue_url = Some(issue.html_url.clone());
        remember(fm, &issue);
        let id = self.write_node(&summary.path, &node)?;
        self.index.get_summary(&id)?.ok_or(CoreError::NotFound(id))
    }
}

// ---------------------------------------------------------------------------
// The real API (blocking HTTP, rustls).

pub struct RestApi {
    token: String,
    base: String,
    agent: ureq::Agent,
}

#[derive(Deserialize)]
struct RawIssue {
    number: u64,
    title: String,
    body: Option<String>,
    state: String,
    #[serde(default)]
    labels: Vec<RawLabel>,
    assignee: Option<RawUser>,
    milestone: Option<RawMilestone>,
    html_url: String,
    updated_at: String,
    pull_request: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct RawLabel {
    name: String,
}

#[derive(Deserialize)]
struct RawUser {
    login: String,
}

#[derive(Deserialize)]
struct RawMilestone {
    title: String,
}

impl From<RawIssue> for Issue {
    fn from(r: RawIssue) -> Self {
        Issue {
            number: r.number,
            title: r.title,
            body: r.body,
            state: r.state,
            labels: r.labels.into_iter().map(|l| l.name).collect(),
            assignee: r.assignee.map(|u| u.login),
            milestone: r.milestone.map(|m| m.title),
            html_url: r.html_url,
            updated_at: r.updated_at,
        }
    }
}

fn http_err(e: ureq::Error) -> CoreError {
    match e {
        ureq::Error::StatusCode(401) => CoreError::Invalid("GitHub rejected the token (401)".into()),
        ureq::Error::StatusCode(403) => CoreError::Invalid("GitHub refused access (403): token scope or rate limit".into()),
        ureq::Error::StatusCode(404) => CoreError::NotFound("repository on GitHub (404)".into()),
        other => CoreError::Invalid(format!("GitHub request failed: {other}")),
    }
}

impl RestApi {
    pub fn new(token: impl Into<String>) -> Self {
        let agent = ureq::Agent::config_builder().timeout_global(Some(std::time::Duration::from_secs(20))).build().into();
        Self { token: token.into(), base: "https://api.github.com".into(), agent }
    }

    fn get(&self, url: &str) -> ureq::RequestBuilder<ureq::typestate::WithoutBody> {
        self.agent
            .get(url)
            .header("Authorization", &format!("Bearer {}", self.token))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "UnboundSlate")
    }

    /// The login of the token's user (to check a token before storing it).
    pub fn login(&self) -> CoreResult<String> {
        let v: serde_json::Value = self.get(&format!("{}/user", self.base)).call().map_err(http_err)?.body_mut().read_json().map_err(http_err)?;
        v.get("login").and_then(|l| l.as_str()).map(str::to_string).ok_or_else(|| CoreError::Invalid("unexpected /user response".into()))
    }
}

impl GithubApi for RestApi {
    fn list_issues(&self, repo: &str, since: Option<&str>) -> CoreResult<Vec<Issue>> {
        let mut out = Vec::new();
        for page in 1..=50 {
            let mut req = self
                .get(&format!("{}/repos/{repo}/issues", self.base))
                .query("state", "all")
                .query("per_page", "100")
                .query("page", page.to_string());
            if let Some(s) = since {
                req = req.query("since", s);
            }
            let raw: Vec<RawIssue> = req.call().map_err(http_err)?.body_mut().read_json().map_err(http_err)?;
            let n = raw.len();
            out.extend(raw.into_iter().filter(|r| r.pull_request.is_none()).map(Issue::from));
            if n < 100 {
                break;
            }
        }
        Ok(out)
    }

    fn update_issue(&self, repo: &str, number: u64, patch: &IssuePatch) -> CoreResult<Issue> {
        let raw: RawIssue = self
            .agent
            .patch(&format!("{}/repos/{repo}/issues/{number}", self.base))
            .header("Authorization", &format!("Bearer {}", self.token))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "UnboundSlate")
            .send_json(patch)
            .map_err(http_err)?
            .body_mut()
            .read_json()
            .map_err(http_err)?;
        Ok(raw.into())
    }

    // --- work (Trello/Jira) ---
    fn linked_pull_requests(&self, repo: &str, number: u64) -> CoreResult<Vec<PullRef>> {
        let mut out: Vec<PullRef> = Vec::new();
        for page in 1..=5 {
            let events: Vec<serde_json::Value> = self
                .get(&format!("{}/repos/{repo}/issues/{number}/timeline", self.base))
                .query("per_page", "100")
                .query("page", page.to_string())
                .call()
                .map_err(http_err)?
                .body_mut()
                .read_json()
                .map_err(http_err)?;
            let n = events.len();
            for e in events.iter().filter(|e| e["event"] == "cross-referenced") {
                let src = &e["source"]["issue"];
                if !src["pull_request"].is_object() {
                    continue;
                }
                let merged = !src["pull_request"]["merged_at"].is_null();
                let state = if merged { "merged" } else { src["state"].as_str().unwrap_or("open") };
                let url = src["html_url"].as_str().unwrap_or_default().to_string();
                if url.is_empty() || out.iter().any(|p| p.url == url) {
                    continue;
                }
                out.push(PullRef { number: src["number"].as_u64().unwrap_or(0), title: src["title"].as_str().unwrap_or_default().to_string(), state: state.into(), url });
            }
            if n < 100 {
                break;
            }
        }
        Ok(out)
    }

    fn issue_comments(&self, repo: &str, number: u64) -> CoreResult<Vec<IssueComment>> {
        let mut out = Vec::new();
        for page in 1..=5 {
            let raw: Vec<serde_json::Value> = self
                .get(&format!("{}/repos/{repo}/issues/{number}/comments", self.base))
                .query("per_page", "100")
                .query("page", page.to_string())
                .call()
                .map_err(http_err)?
                .body_mut()
                .read_json()
                .map_err(http_err)?;
            let n = raw.len();
            out.extend(raw.iter().map(|c| IssueComment {
                id: c["id"].as_u64().unwrap_or(0),
                author: c["user"]["login"].as_str().unwrap_or("ghost").to_string(),
                body: c["body"].as_str().unwrap_or_default().to_string(),
                created_at: c["created_at"].as_str().unwrap_or_default().to_string(),
                url: c["html_url"].as_str().unwrap_or_default().to_string(),
            }));
            if n < 100 {
                break;
            }
        }
        Ok(out)
    }

    fn create_issue(&self, repo: &str, issue: &NewIssue) -> CoreResult<Issue> {
        let raw: RawIssue = self
            .agent
            .post(&format!("{}/repos/{repo}/issues", self.base))
            .header("Authorization", &format!("Bearer {}", self.token))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "UnboundSlate")
            .send_json(issue)
            .map_err(http_err)?
            .body_mut()
            .read_json()
            .map_err(http_err)?;
        Ok(raw.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    struct Fake {
        issues: RefCell<Vec<Issue>>,
        patches: RefCell<Vec<(u64, IssuePatch)>>,
        clock: RefCell<u32>,
        // --- work (Trello/Jira) ---
        prs: RefCell<HashMap<u64, Vec<PullRef>>>,
        comments: RefCell<HashMap<u64, Vec<IssueComment>>>,
        created: RefCell<Vec<NewIssue>>,
    }

    impl Fake {
        fn tick(&self) -> String {
            *self.clock.borrow_mut() += 1;
            format!("2026-11-25T10:{:02}:00Z", 6 * *self.clock.borrow())
        }
        fn add(&self, number: u64, title: &str, state: &str, labels: &[&str]) {
            let at = self.tick();
            self.issues.borrow_mut().push(Issue {
                number,
                title: title.into(),
                body: Some("From GitHub".into()),
                state: state.into(),
                labels: labels.iter().map(|l| l.to_string()).collect(),
                assignee: Some("dana".into()),
                milestone: Some("Pilot".into()),
                html_url: format!("https://github.com/acme/api/issues/{number}"),
                updated_at: at,
            });
        }
        fn edit(&self, number: u64, f: impl FnOnce(&mut Issue)) {
            let at = self.tick();
            let mut all = self.issues.borrow_mut();
            let i = all.iter_mut().find(|i| i.number == number).unwrap();
            f(i);
            i.updated_at = at;
        }
    }

    impl GithubApi for Fake {
        fn list_issues(&self, _repo: &str, since: Option<&str>) -> CoreResult<Vec<Issue>> {
            Ok(self.issues.borrow().iter().filter(|i| since.is_none_or(|s| i.updated_at.as_str() > s)).cloned().collect())
        }
        fn update_issue(&self, _repo: &str, number: u64, patch: &IssuePatch) -> CoreResult<Issue> {
            self.patches.borrow_mut().push((number, patch.clone()));
            self.edit(number, |i| {
                if let Some(s) = &patch.state {
                    i.state = s.clone();
                }
                if let Some(t) = &patch.title {
                    i.title = t.clone();
                }
            });
            Ok(self.issues.borrow().iter().find(|i| i.number == number).unwrap().clone())
        }
        // --- work (Trello/Jira) ---
        fn linked_pull_requests(&self, _repo: &str, number: u64) -> CoreResult<Vec<PullRef>> {
            Ok(self.prs.borrow().get(&number).cloned().unwrap_or_default())
        }
        fn issue_comments(&self, _repo: &str, number: u64) -> CoreResult<Vec<IssueComment>> {
            Ok(self.comments.borrow().get(&number).cloned().unwrap_or_default())
        }
        fn create_issue(&self, _repo: &str, issue: &NewIssue) -> CoreResult<Issue> {
            self.created.borrow_mut().push(issue.clone());
            let number = 900 + self.created.borrow().len() as u64;
            let at = self.tick();
            let i = Issue {
                number,
                title: issue.title.clone(),
                body: issue.body.clone(),
                state: "open".into(),
                labels: issue.labels.clone(),
                assignee: issue.assignees.first().cloned(),
                milestone: None,
                html_url: format!("https://github.com/acme/api/issues/{number}"),
                updated_at: at,
            };
            self.issues.borrow_mut().push(i.clone());
            Ok(i)
        }
    }

    fn setup() -> (tempfile::TempDir, std::sync::Arc<Vault>, Fake) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.save_github_config(&GithubConfig {
            repos: vec![RepoMapping { repo: "acme/api".into(), client: Some("Acme Corp".into()), project: Some("API".into()), folder: None }],
            last_sync: BTreeMap::new(),
        })
        .unwrap();
        (dir, v, Fake::default())
    }

    fn task(v: &Vault, number: u64) -> (NodeSummary, Node) {
        let s = v.index.list(&NodeFilter { limit: Some(100), ..Default::default() }).unwrap();
        let n = s.into_iter().find(|n| n.github_issue_url.as_deref() == Some(&format!("https://github.com/acme/api/issues/{number}"))).unwrap();
        v.read_node(&n.id).unwrap()
    }

    #[test]
    fn repo_names_are_validated() {
        assert!(valid_repo("acme/event-platform"));
        assert!(!valid_repo("acme"));
        assert!(!valid_repo("acme/x/y"));
        assert!(!valid_repo("acme/../x y"));
        assert_eq!(number_of("https://github.com/acme/api/issues/42#c1", "acme/api"), Some(42));
    }

    #[test]
    fn pull_creates_and_updates_tasks() {
        let (_d, v, gh) = setup();
        gh.add(7, "Rate limiting", "open", &["backend"]);
        gh.add(8, "Old bug", "closed", &[]);
        let r = v.github_sync(&gh, "2026-11-25T10:05:00Z").unwrap();
        assert_eq!(r.created.len(), 2, "{r:?}");
        assert_eq!(r.created[0], "clients/acme-corp/tasks/gh-7-rate-limiting.md");
        let (s, node) = task(&v, 7);
        assert_eq!(s.status.as_deref(), Some("todo"));
        assert_eq!(s.client.as_deref(), Some("Acme Corp"));
        assert_eq!(node.frontmatter.tags, vec!["backend"]);
        assert_eq!(extra_str(&node.frontmatter, "assignee"), Some("dana"));
        assert!(node.body.contains("From GitHub"));
        assert_eq!(task(&v, 8).0.status.as_deref(), Some("done"));

        // Remote edits flow in; local tags survive, old labels are replaced.
        let (s7, mut n7) = task(&v, 7);
        n7.frontmatter.tags.push("mine".into());
        v.write_node(&s7.path, &n7).unwrap();
        gh.edit(7, |i| {
            i.title = "Rate limiting v2".into();
            i.labels = vec!["api".into()];
            i.state = "closed".into();
        });
        let r = v.github_sync(&gh, "2026-11-25T10:30:00Z").unwrap();
        assert_eq!(r.updated.len(), 1);
        let (s, node) = task(&v, 7);
        assert_eq!(s.title, "Rate limiting v2");
        assert_eq!(s.status.as_deref(), Some("done"));
        assert_eq!(node.frontmatter.tags, vec!["mine", "api"]);
        assert!(gh.patches.borrow().is_empty(), "nothing to push");
    }

    #[test]
    fn local_changes_are_pushed() {
        let (_d, v, gh) = setup();
        gh.add(9, "Write docs", "open", &[]);
        v.github_sync(&gh, "2026-11-25T10:05:00Z").unwrap();
        let (s, mut n) = task(&v, 9);
        n.frontmatter.status = Some("done".into());
        n.frontmatter.title = "Write API docs".into();
        v.write_node(&s.path, &n).unwrap();
        let r = v.github_sync(&gh, "2026-11-25T10:30:00Z").unwrap();
        assert_eq!(r.pushed.len(), 1, "{r:?}");
        let p = &gh.patches.borrow()[0].1;
        assert_eq!(p.state.as_deref(), Some("closed"));
        assert_eq!(p.state_reason.as_deref(), Some("completed"));
        assert_eq!(p.title.as_deref(), Some("Write API docs"));
        // In sync now: the next run does nothing.
        let again = v.github_sync(&gh, "2026-11-25T11:00:00Z").unwrap();
        assert!(again.pushed.is_empty() && again.updated.is_empty(), "{again:?}");
    }

    #[test]
    fn conflicts_close_wins() {
        let (_d, v, gh) = setup();
        gh.add(10, "Flaky test", "open", &[]);
        v.github_sync(&gh, "2026-11-25T10:05:00Z").unwrap();
        // Locally done, remotely only retitled: the issue gets closed.
        let (s, mut n) = task(&v, 10);
        n.frontmatter.status = Some("done".into());
        v.write_node(&s.path, &n).unwrap();
        gh.edit(10, |i| i.title = "Flaky test in CI".into());
        let r = v.github_sync(&gh, "2026-11-25T10:30:00Z").unwrap();
        assert_eq!(task(&v, 10).0.title, "Flaky test in CI");
        assert!(r.pushed.iter().any(|p| p.contains("#10")), "{r:?}");
        assert_eq!(gh.issues.borrow()[0].state, "closed");
        assert_eq!(task(&v, 10).0.status.as_deref(), Some("done"));
    }

    // --- work (Trello/Jira) ---
    fn pr(number: u64, state: &str) -> PullRef {
        PullRef { number, title: format!("PR {number}"), state: state.into(), url: format!("https://github.com/acme/api/pull/{number}") }
    }

    fn at(h: u32, m: u32) -> chrono::NaiveDateTime {
        chrono::NaiveDate::from_ymd_opt(2026, 11, 25).unwrap().and_hms_opt(h, m, 0).unwrap()
    }

    fn rule(name: &str, trigger: crate::core::automation::Trigger, action: crate::core::automation::Action) -> crate::core::automation::Rule {
        crate::core::automation::Rule { id: String::new(), name: name.into(), enabled: true, trigger, conditions: Default::default(), actions: vec![action] }
    }

    #[test]
    fn pull_requests_and_comments_follow_the_issue() {
        use crate::core::automation::{Action, Trigger};
        let (_d, v, gh) = setup();
        gh.add(11, "Retry queue", "open", &[]);
        gh.prs.borrow_mut().insert(11, vec![pr(20, "open")]);
        gh.comments.borrow_mut().insert(
            11,
            vec![IssueComment { id: 1, author: "dana".into(), body: "Looks good.\nShip it".into(), created_at: "2026-11-25T10:00:00Z".into(), url: "https://github.com/acme/api/issues/11#issuecomment-1".into() }],
        );
        v.github_sync(&gh, "2026-11-25T10:05:00Z").unwrap();
        let (_, n) = task(&v, 11);
        assert_eq!(prs_of(&n.frontmatter), vec![pr(20, "open")]);
        assert!(n.body.contains("## GitHub comments\n\n**dana** · 2026-11-25"), "{}", n.body);
        assert!(n.body.contains("> Looks good.\n> Ship it"));
        v.run_automations(at(10, 6));

        // A rule "PR merged → done"; the PR is merged without touching the issue,
        // which is still polled because its PR was open.
        v.upsert_automation(rule("Merged means done", Trigger::PrMerged, Action::SetStatus { value: "done".into() })).unwrap();
        gh.prs.borrow_mut().insert(11, vec![pr(20, "merged")]);
        let r = v.github_sync(&gh, "2026-11-25T10:30:00Z").unwrap();
        assert!(r.updated.iter().any(|p| p.contains("gh-11")), "{r:?}");
        assert_eq!(prs_of(&task(&v, 11).1.frontmatter)[0].state, "merged");
        let runs = v.run_automations(at(10, 31));
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert_eq!(task(&v, 11).0.status.as_deref(), Some("done"));
        // Merged PRs are no longer polled.
        gh.prs.borrow_mut().insert(11, vec![]);
        v.github_sync(&gh, "2026-11-25T11:00:00Z").unwrap();
        assert_eq!(prs_of(&task(&v, 11).1.frontmatter)[0].state, "merged");
    }

    #[test]
    fn issue_closed_on_github_is_an_event() {
        use crate::core::automation::{Action, Trigger};
        let (_d, v, gh) = setup();
        gh.add(12, "Docs", "open", &[]);
        v.github_sync(&gh, "2026-11-25T10:05:00Z").unwrap();
        v.run_automations(at(10, 6));
        v.upsert_automation(rule("Closed issues get a tag", Trigger::IssueClosed, Action::AddTag { value: "closed-upstream".into() })).unwrap();
        gh.edit(12, |i| i.state = "closed".into());
        v.github_sync(&gh, "2026-11-25T10:30:00Z").unwrap();
        let runs = v.run_automations(at(10, 31));
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert!(task(&v, 12).0.tags.contains(&"closed-upstream".to_string()));
    }

    #[test]
    fn local_task_becomes_an_issue() {
        let (_d, v, gh) = setup();
        let t = v
            .upsert_task(crate::core::vault::TaskInput {
                title: Some("Add audit log".into()),
                client: Some("Acme Corp".into()),
                tags: Some(vec!["backend".into()]),
                append: Some("Every write is recorded.".into()),
                ..Default::default()
            })
            .unwrap();
        let linked = v.github_create_issue(&gh, &t.id, None).unwrap();
        assert_eq!(linked.github_issue_url.as_deref(), Some("https://github.com/acme/api/issues/901"));
        let sent = gh.created.borrow()[0].clone();
        assert_eq!(sent.title, "Add audit log");
        assert_eq!(sent.labels, vec!["backend"]);
        assert_eq!(sent.body.as_deref(), Some("Every write is recorded."));
        assert!(v.github_create_issue(&gh, &t.id, None).is_err(), "already linked");
        // In sync afterwards: nothing to push or create.
        let r = v.github_sync(&gh, "2026-11-25T10:30:00Z").unwrap();
        assert!(r.pushed.is_empty() && r.created.is_empty(), "{r:?}");
        let orphan = v.upsert_task(crate::core::vault::TaskInput { title: Some("No client".into()), ..Default::default() }).unwrap();
        assert!(v.github_create_issue(&gh, &orphan.id, None).is_err());
        assert!(v.github_create_issue(&gh, &orphan.id, Some("acme/api")).is_ok());
    }

    #[test]
    fn sections_are_removed_exactly() {
        let body = "# T\n\nText\n\n## GitHub comments\n\n> hi\n\n## Notes\n\nmine\n";
        assert_eq!(remove_section(body, "GitHub comments"), "# T\n\nText\n\n## Notes\n\nmine\n");
        assert_eq!(remove_section("# T\n\n## GitHub comments\n\n> x\n", "GitHub comments"), "# T\n");
        assert_eq!(remove_section("no section\n", "GitHub comments"), "no section\n");
    }

    #[test]
    fn config_round_trip_and_validation() {
        let (_d, v, _) = setup();
        assert_eq!(v.github_config().unwrap().repos.len(), 1);
        let bad = GithubConfig { repos: vec![RepoMapping { repo: "nope".into(), ..Default::default() }], ..Default::default() };
        assert!(v.save_github_config(&bad).is_err());
    }
}
