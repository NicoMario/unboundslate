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
            .list(&NodeFilter { kind: Some("markdown".into()), limit: Some(10_000), ..Default::default() })?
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
                    apply_remote(fm, issue, take_state);
                    remember(fm, issue);
                    if local_moved && local_state == "closed" && issue.state == "open" {
                        // Keep "closed wins": remember the old state so the push below closes it.
                        fm.extra.insert("github_state".into(), s(&synced_state));
                    }
                    self.write_node(&summary.path, &node)?;
                    report.updated.push(summary.path.clone());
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
        Ok(())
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

    #[test]
    fn config_round_trip_and_validation() {
        let (_d, v, _) = setup();
        assert_eq!(v.github_config().unwrap().repos.len(), 1);
        let bad = GithubConfig { repos: vec![RepoMapping { repo: "nope".into(), ..Default::default() }], ..Default::default() };
        assert!(v.save_github_config(&bad).is_err());
    }
}
