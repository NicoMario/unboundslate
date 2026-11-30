//! --- github sync ---
//! "The vault is a Git repository": plain, readable Markdown and JSON in a
//! (private) GitHub repository with full history, so the same vault works
//! with Claude Code, other Macs and github.com. Unlike the end-to-end
//! encrypted engine in `core/sync` (sealed blobs), GitHub sees the files.
//!
//! One sync (`Vault::git_sync_once`):
//!
//! 1. commit every local change (`git add -A`, ignored derived data stays
//!    out, see [`write_gitignore`]); the message names the Mac and, where
//!    the agent log knows, which changes came from agents;
//! 2. fetch the branch from `origin`;
//! 3. under the vault write lock: fast-forward, or merge. Files changed on
//!    both sides are merged three-way with `core/sync/merge.rs` (base, ours,
//!    theirs from the git index stages): Markdown per frontmatter key and
//!    line, boards per element. Where both sides changed the same line, this
//!    Mac's version stays in place and the other one is written next to it
//!    as `<name> (conflict github <date>).md`; binary files keep both the
//!    same way. The merge is committed; on any unexpected error it is
//!    aborted, so the repository is never left half-merged;
//! 4. push (never forced; a rejected push fetches, merges and retries).
//!
//! Local changes are committed before anything touches the network, so
//! being offline, a failed or interrupted push, or a crash loses nothing:
//! the next run picks up where this one stopped.

pub mod git;
pub mod github;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::{Deserialize, Serialize};

use self::git::{Git, NETWORK_TIMEOUT};
use super::error::{CoreError, CoreResult};
use super::sync::merge;
use super::vault::{classify, FileKind, Vault, META_DIR};

pub const STATE_FILE: &str = "git-sync.json";
pub const DEFAULT_BRANCH: &str = "main";
pub const DEFAULT_INTERVAL_MINUTES: u64 = 10;
pub const DEFAULT_IDLE_MINUTES: u64 = 2;
/// GitHub refuses files over 100 MB; larger untracked files stay local.
pub const MAX_FILE_BYTES: u64 = 95 * 1024 * 1024;
/// Written while UnboundSlate merges, so a merge it started (and a crash
/// interrupted) is told apart from one the user started in a terminal.
const MERGE_MARKER: &str = "UNBOUNDSLATE_MERGE";
const MAX_CONFLICTS_KEPT: usize = 100;

const GITIGNORE_BEGIN: &str = "# --- UnboundSlate (managed block; add your own rules outside it) ---";
const GITIGNORE_END: &str = "# --- end UnboundSlate ---";
/// Derived and machine-local data, never committed.
const GITIGNORE_RULES: &[&str] = &[
    ".DS_Store",
    "# temp files of atomic writes",
    ".*.tmp",
    ".*.tmp-*",
    "*.tmp-*",
    "# index (rebuilt from the files), locks, caches, sync engine state, trash",
    ".unboundslate/index.sqlite*",
    ".unboundslate/*.lock",
    ".unboundslate/cache/",
    ".unboundslate/sync/",
    ".unboundslate/trash/",
];
/// Files in `.unboundslate/` that are user data and are kept in Git.
pub const KEPT_META_FILES: &[&str] = &["conventions.json", "agent-log.jsonl", "automations.json", "folds.json", /* --- history --- inline comments */ "comments/", "comments/**"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GitSyncConfig {
    pub enabled: bool,
    /// `origin`, without credentials (HTTPS or SSH).
    pub remote_url: String,
    pub branch: String,
    /// `owner/name` when the remote is on GitHub.
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub web_url: Option<String>,
    #[serde(default = "default_interval")]
    pub interval_minutes: u64,
    #[serde(default = "default_idle")]
    pub idle_minutes: u64,
    /// GitHub login (commit e-mail fallback `<login>@users.noreply.github.com`).
    #[serde(default)]
    pub login: Option<String>,
}

fn default_interval() -> u64 {
    DEFAULT_INTERVAL_MINUTES
}
fn default_idle() -> u64 {
    DEFAULT_IDLE_MINUTES
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitConflictKind {
    /// Same lines changed on both sides: ours in place, theirs as a copy.
    Content,
    /// A binary file changed on both sides: ours in place, theirs as a copy.
    Binary,
    /// Deleted on one side, changed on the other: the changed file is kept.
    DeleteEdit,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GitConflict {
    pub path: String,
    pub kind: GitConflictKind,
    /// Where the other side's version was written (None for delete/edit).
    pub copy_path: Option<String>,
    pub at: String,
    pub detail: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GitSyncReport {
    pub at: String,
    /// Files in this Mac's new commit.
    pub committed: Vec<String>,
    /// Files changed by commits from the remote.
    pub received: Vec<String>,
    /// Files changed on both sides and merged without a conflict.
    pub merged: Vec<String>,
    pub conflicts: Vec<GitConflict>,
    /// Commits sent to the remote.
    pub pushed: usize,
    /// Untracked files too large for GitHub, kept on this Mac only.
    pub skipped_large: Vec<String>,
    /// Files removed by the remote, copied into the vault trash first.
    pub trashed: Vec<String>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GitSyncState {
    pub last_sync: Option<String>,
    pub last_attempt: Option<String>,
    pub last_error: Option<String>,
    pub last_report: Option<GitSyncReport>,
    /// Open conflicts (until the copy is deleted or the conflict dismissed).
    #[serde(default)]
    pub conflicts: Vec<GitConflict>,
    /// Time of the last commit made by the sync (agent attribution window).
    pub last_commit_at: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct StateFile {
    #[serde(default)]
    config: Option<GitSyncConfig>,
    #[serde(default)]
    state: GitSyncState,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GitSyncStatus {
    pub configured: bool,
    pub enabled: bool,
    pub remote_url: Option<String>,
    pub repo: Option<String>,
    pub web_url: Option<String>,
    pub branch: Option<String>,
    pub last_sync: Option<String>,
    pub last_attempt: Option<String>,
    pub last_error: Option<String>,
    /// Local commits not on the remote yet (as of the last fetch).
    pub ahead: usize,
    /// Remote commits not merged yet (as of the last fetch).
    pub behind: usize,
    /// Changed files not committed yet.
    pub waiting: usize,
    pub waiting_paths: Vec<String>,
    pub conflicts: Vec<GitConflict>,
    pub last_report: Option<GitSyncReport>,
    pub interval_minutes: u64,
    pub idle_minutes: u64,
    pub running: bool,
    pub is_repo: bool,
}

/// What the vault folder already is (for the setup choices).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GitDetect {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub remote_url: Option<String>,
    pub github_repo: Option<String>,
    pub has_commits: bool,
    pub git_available: bool,
    /// The cloud service that syncs the vault folder ("iCloud Drive"), if any.
    #[serde(default)]
    pub cloud: Option<String>,
    /// Default name for a new repository (`unboundslate-<vault folder>`).
    pub suggested_name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GitSetup {
    /// Remote URL (HTTPS clone URL for GitHub repositories, or SSH).
    pub remote_url: String,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub web_url: Option<String>,
    #[serde(default)]
    pub login: Option<String>,
}

/// What the user picked in Settings → Sync → GitHub.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum SetupChoice {
    /// A new repository on the user's account.
    Create { name: String, private: bool },
    /// One of the user's repositories (`owner/name`).
    Existing { full_name: String },
    /// The vault already is a repository with a remote origin.
    Adopt,
    /// Any Git URL (SSH with the user's keys, another host).
    Url { url: String, branch: Option<String> },
}

/// Per run: the token (HTTPS GitHub remotes only) and this Mac's name.
#[derive(Debug, Clone, Default)]
pub struct SyncContext {
    pub token: Option<String>,
    pub host: String,
}

fn now_iso() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%:z").to_string()
}

fn plain(e: &CoreError) -> String {
    match e {
        CoreError::Invalid(m) => m.clone(),
        other => other.to_string(),
    }
}

fn nul_list(bytes: &[u8]) -> Vec<String> {
    bytes.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned()).collect()
}

/// Write the managed `.gitignore` block and the allow-list in
/// `.unboundslate/.gitignore` (derived data out, user data in). Rules the
/// user added outside the block are kept.
pub fn write_gitignore(root: &Path) -> CoreResult<()> {
    let path = root.join(".gitignore");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let block = format!("{GITIGNORE_BEGIN}\n{}\n{GITIGNORE_END}\n", GITIGNORE_RULES.join("\n"));
    let text = match (existing.find(GITIGNORE_BEGIN), existing.find(GITIGNORE_END)) {
        (Some(a), Some(b)) if b > a => {
            let end = b + GITIGNORE_END.len();
            let rest = existing[end..].strip_prefix('\n').unwrap_or(&existing[end..]);
            format!("{}{block}{rest}", &existing[..a])
        }
        _ if existing.trim().is_empty() => block,
        _ => format!("{}\n\n{block}", existing.trim_end()),
    };
    if text != existing {
        super::writelock::atomic_write(&path, text.as_bytes())?;
    }
    // `.unboundslate/.gitignore`: ignore everything but the user data files
    // (an inner .gitignore wins over the root one for its folder).
    let meta = root.join(META_DIR);
    std::fs::create_dir_all(&meta)?;
    let inner = meta.join(".gitignore");
    let old = std::fs::read_to_string(&inner).unwrap_or_default();
    let mut lines: Vec<String> = vec![
        "# Derived and machine-local data stays out of Git (index, locks, sync state, trash,".into(),
        "# SYNC-NOTE.txt); in cloud-synced vaults the index and lock live in the cache anyway.".into(),
        "# The files allowed below are user data and are kept in Git sync.".into(),
        "*".into(),
        "!.gitignore".into(),
    ];
    lines.extend(KEPT_META_FILES.iter().map(|f| format!("!{f}")));
    for l in old.lines().map(str::trim) {
        if l.starts_with('!') && !lines.iter().any(|x| x == l) {
            lines.push(l.to_string());
        }
    }
    let new = lines.join("\n") + "\n";
    if new != old {
        super::writelock::atomic_write(&inner, new.as_bytes())?;
    }
    Ok(())
}

/// The commit message: `UnboundSlate: <n> files from <host>`, plus which
/// changes came from agents when the agent log knows.
pub fn commit_message(files: usize, host: &str, agent_lines: &[String]) -> String {
    let host = if host.trim().is_empty() { "this Mac" } else { host.trim() };
    let mut msg = format!("UnboundSlate: {files} {} from {host}", if files == 1 { "file" } else { "files" });
    if !agent_lines.is_empty() {
        msg.push_str("\n\nChanged by agents:\n");
        for l in agent_lines.iter().take(20) {
            msg.push_str(&format!("- {l}\n"));
        }
        if agent_lines.len() > 20 {
            msg.push_str(&format!("- and {} more\n", agent_lines.len() - 20));
        }
    }
    msg
}

/// One entry of the index at a path: (mode, object id).
type Entry = (String, String);

impl Vault {
    /// Machine-local, next to the index: `.unboundslate/` for a local vault,
    /// the cache folder for a vault in iCloud Drive, Google Drive & co.
    /// (core/cloud.rs), so two Macs never share it through the cloud.
    fn git_state_path(&self) -> std::path::PathBuf {
        self.state_dir().join(STATE_FILE)
    }

    fn git_state_file(&self) -> StateFile {
        std::fs::read_to_string(self.git_state_path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    fn save_git_state_file(&self, f: &StateFile) -> CoreResult<()> {
        let path = self.git_state_path();
        if let Some(p) = path.parent() {
            std::fs::create_dir_all(p)?;
        }
        super::writelock::atomic_write(&path, (serde_json::to_string_pretty(f)? + "\n").as_bytes())?;
        Ok(())
    }

    pub fn git_sync_config(&self) -> Option<GitSyncConfig> {
        self.git_state_file().config
    }

    pub fn save_git_sync_config(&self, cfg: Option<GitSyncConfig>) -> CoreResult<()> {
        let mut f = self.git_state_file();
        f.config = cfg;
        self.save_git_state_file(&f)
    }

    fn git(&self, ctx: &SyncContext, cfg: Option<&GitSyncConfig>) -> Git {
        let g = Git::new(self.root());
        let https_github = cfg.is_some_and(|c| c.remote_url.starts_with("https://github.com/"));
        let email = cfg.and_then(|c| c.login.clone()).map(|l| format!("{l}@users.noreply.github.com")).unwrap_or_else(|| "unboundslate@localhost".into());
        let name = cfg.and_then(|c| c.login.clone()).unwrap_or_else(|| "UnboundSlate".into());
        g.with_token(if https_github { ctx.token.clone() } else { None }).with_identity(&name, &email)
    }

    /// What the vault folder is: a repository? With which remote?
    pub fn git_detect(&self) -> GitDetect {
        let g = Git::new(self.root());
        let folder = self.root().file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let mut d = GitDetect { suggested_name: github::default_repo_name(&folder), cloud: self.sync_location().map(|l| l.name.clone()), ..Default::default() };
        d.git_available = g.raw(&["--version"], git::LOCAL_TIMEOUT).map(|o| o.ok).unwrap_or(false);
        d.is_repo = self.root().join(".git").exists() && g.raw(&["rev-parse", "--git-dir"], git::LOCAL_TIMEOUT).map(|o| o.ok).unwrap_or(false);
        if !d.is_repo {
            return d;
        }
        d.branch = g.run(&["symbolic-ref", "--short", "-q", "HEAD"]).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        d.remote_url = g.run(&["remote", "get-url", "origin"]).ok().map(|s| github::strip_credentials(s.trim())).filter(|s| !s.is_empty());
        d.github_repo = d.remote_url.as_deref().and_then(github::github_repo_of);
        d.has_commits = g.rev("HEAD").is_some();
        d
    }

    /// Set the vault up as a Git repository syncing with `setup.remote_url`
    /// and run the first sync (pull/merge first when the remote has
    /// content; never a force push).
    pub fn git_sync_setup(&self, setup: &GitSetup, ctx: &SyncContext) -> CoreResult<GitSyncReport> {
        let url = github::strip_credentials(setup.remote_url.trim());
        if url.is_empty() || url.starts_with('-') {
            return Err(CoreError::Invalid("enter the URL of the repository".into()));
        }
        let detect = self.git_detect();
        if !detect.git_available {
            return Err(CoreError::Invalid("Git is not installed. Install the Xcode command line tools (xcode-select --install) and try again.".into()));
        }
        let branch = setup.branch.clone().map(|b| b.trim().to_string()).filter(|b| !b.is_empty()).or(detect.branch.clone().filter(|_| detect.has_commits)).unwrap_or_else(|| DEFAULT_BRANCH.into());
        if branch.starts_with('-') || branch.contains(char::is_whitespace) || branch.contains("..") {
            return Err(CoreError::Invalid(format!("invalid branch `{branch}`")));
        }
        let g = Git::new(self.root());
        if !detect.is_repo {
            g.run(&["init", "--quiet"])?;
        }
        if g.rev("HEAD").is_none() {
            g.run(&["symbolic-ref", "HEAD", &format!("refs/heads/{branch}")])?;
        } else if let Some(current) = &detect.branch {
            if current != &branch {
                return Err(CoreError::Invalid(format!("The vault's repository is on branch `{current}`; switch it to `{branch}` first or sync `{current}`.")));
            }
        }
        match &detect.remote_url {
            Some(existing) if existing != &url => {
                return Err(CoreError::Invalid(format!("The vault's repository already has the remote origin {existing}. Choose “Use the existing repository” or remove that remote first.")));
            }
            Some(_) => {}
            None => {
                g.run(&["remote", "add", "origin", &url])?;
            }
        }
        write_gitignore(self.root())?;
        let repo = setup.repo.clone().or_else(|| github::github_repo_of(&url));
        let web_url = setup.web_url.clone().or_else(|| repo.as_ref().map(|r| format!("https://github.com/{r}")));
        let cfg = GitSyncConfig {
            enabled: true,
            remote_url: url,
            branch,
            repo,
            web_url,
            interval_minutes: DEFAULT_INTERVAL_MINUTES,
            idle_minutes: DEFAULT_IDLE_MINUTES,
            login: setup.login.clone(),
        };
        let mut f = self.git_state_file();
        f.config = Some(cfg);
        f.state = GitSyncState::default();
        self.save_git_state_file(&f)?;
        self.git_sync_once(ctx)
    }

    /// Turn a choice into a setup: create or look up the repository on
    /// GitHub (`api`, a fake in tests), or adopt the folder's own remote.
    pub fn git_setup_for(&self, api: Option<&dyn github::RepoApi>, login: Option<String>, choice: &SetupChoice) -> CoreResult<GitSetup> {
        let api = || api.ok_or_else(|| CoreError::Invalid("connect GitHub first".into()));
        Ok(match choice {
            SetupChoice::Create { name, private } => {
                let name = name.trim();
                if name.is_empty() || name.len() > 100 || !name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) || name == "." || name == ".." {
                    return Err(CoreError::Invalid(format!("`{name}` is not a valid repository name (letters, digits, . _ -)")));
                }
                let r = api()?.create_repo(name, *private, "UnboundSlate vault (plain Markdown, synced by UnboundSlate)")?;
                GitSetup { remote_url: r.clone_url, branch: Some(DEFAULT_BRANCH.into()), repo: Some(r.full_name), web_url: Some(r.html_url), login }
            }
            SetupChoice::Existing { full_name } => {
                let r = api()?.get_repo(full_name.trim())?;
                GitSetup { remote_url: r.clone_url, branch: r.default_branch.filter(|_| !r.empty), repo: Some(r.full_name), web_url: Some(r.html_url), login }
            }
            SetupChoice::Adopt => {
                let d = self.git_detect();
                let url = d.remote_url.ok_or_else(|| CoreError::Invalid("the vault folder has no Git remote to adopt".into()))?;
                GitSetup { remote_url: url, branch: d.branch, repo: d.github_repo, web_url: None, login }
            }
            SetupChoice::Url { url, branch } => GitSetup { remote_url: url.clone(), branch: branch.clone(), repo: None, web_url: None, login },
        })
    }

    /// Stop syncing. The files and `.git` stay as they are.
    pub fn git_sync_disconnect(&self) -> CoreResult<()> {
        let mut f = self.git_state_file();
        f.config = None;
        f.state.conflicts.clear();
        self.save_git_state_file(&f)
    }

    pub fn git_sync_set_enabled(&self, enabled: bool) -> CoreResult<()> {
        let mut f = self.git_state_file();
        if let Some(c) = f.config.as_mut() {
            c.enabled = enabled;
        }
        self.save_git_state_file(&f)
    }

    /// Forget a conflict notice (the files are not touched).
    pub fn git_sync_dismiss(&self, path: &str) -> CoreResult<()> {
        let mut f = self.git_state_file();
        f.state.conflicts.retain(|c| c.path != path && c.copy_path.as_deref() != Some(path));
        self.save_git_state_file(&f)
    }

    /// Status without network access.
    pub fn git_sync_status(&self) -> GitSyncStatus {
        let f = self.git_state_file();
        let mut st = GitSyncStatus { interval_minutes: DEFAULT_INTERVAL_MINUTES, idle_minutes: DEFAULT_IDLE_MINUTES, ..Default::default() };
        st.is_repo = self.root().join(".git").exists();
        st.last_sync = f.state.last_sync.clone();
        st.last_attempt = f.state.last_attempt.clone();
        st.last_error = f.state.last_error.clone();
        st.last_report = f.state.last_report.clone();
        // A conflict is open while its copy exists (deleting the copy resolves it).
        st.conflicts = f.state.conflicts.iter().filter(|c| c.copy_path.as_ref().is_none_or(|p| self.root().join(p).exists())).cloned().collect();
        let Some(cfg) = f.config else { return st };
        st.configured = true;
        st.enabled = cfg.enabled;
        st.remote_url = Some(cfg.remote_url.clone());
        st.repo = cfg.repo.clone();
        st.web_url = cfg.web_url.clone();
        st.branch = Some(cfg.branch.clone());
        st.interval_minutes = cfg.interval_minutes;
        st.idle_minutes = cfg.idle_minutes;
        if !st.is_repo {
            return st;
        }
        let g = Git::new(self.root());
        if let Ok(out) = g.bytes(&["status", "--porcelain", "-z", "--untracked-files=all"]) {
            let mut paths = Vec::new();
            let entries = nul_list(&out);
            let mut i = 0;
            while i < entries.len() {
                let e = &entries[i];
                // Renames carry the old path as an extra entry.
                if e.starts_with('R') || e.starts_with('C') {
                    i += 1;
                }
                if e.len() > 3 {
                    paths.push(e[3..].to_string());
                }
                i += 1;
            }
            st.waiting = paths.len();
            st.waiting_paths = paths.into_iter().take(6).collect();
        }
        let tracking = format!("refs/remotes/origin/{}", cfg.branch);
        if g.rev("HEAD").is_some() && g.rev(&tracking).is_some() {
            if let Ok(t) = g.run(&["rev-list", "--left-right", "--count", &format!("HEAD...{tracking}")]) {
                let mut n = t.split_whitespace().map(|x| x.parse::<usize>().unwrap_or(0));
                st.ahead = n.next().unwrap_or(0);
                st.behind = n.next().unwrap_or(0);
            }
        } else if let Ok(t) = g.run(&["rev-list", "--count", "HEAD"]) {
            st.ahead = t.trim().parse().unwrap_or(0);
        }
        st
    }

    /// Read-only summary for agents (`get_vault_overview.git_sync`).
    pub fn git_sync_overview(&self) -> serde_json::Value {
        let st = self.git_sync_status();
        if !st.configured {
            return serde_json::json!({ "configured": false, "is_repo": st.is_repo });
        }
        serde_json::json!({
            "configured": true,
            "enabled": st.enabled,
            "remote": st.repo.clone().unwrap_or_else(|| st.remote_url.clone().unwrap_or_default()),
            "web_url": st.web_url,
            "branch": st.branch,
            "last_sync": st.last_sync,
            "last_error": st.last_error,
            "ahead": st.ahead,
            "behind": st.behind,
            "uncommitted_files": st.waiting,
            "open_conflicts": st.conflicts,
            "note": "The vault folder is a Git repository synced by the desktop app (commit, pull/merge, push). Agents do not need to commit; conflict copies are named `<name> (conflict github <date>).md`.",
        })
    }

    /// One full sync. The outcome (also a failure) is recorded in the state.
    pub fn git_sync_once(&self, ctx: &SyncContext) -> CoreResult<GitSyncReport> {
        let mut f = self.git_state_file();
        let Some(cfg) = f.config.clone() else {
            return Err(CoreError::Invalid("Git sync is not set up for this vault".into()));
        };
        let at = now_iso();
        f.state.last_attempt = Some(at.clone());
        let mut report = GitSyncReport { at: at.clone(), ..Default::default() };
        let result = self.git_sync_run(&cfg, ctx, &mut report, &mut f.state);
        // Re-read: the run may have taken a while; keep our own fields.
        let mut fresh = self.git_state_file();
        fresh.state.last_attempt = Some(at.clone());
        fresh.state.last_commit_at = f.state.last_commit_at.clone().or(fresh.state.last_commit_at);
        match &result {
            Ok(()) => {
                fresh.state.last_sync = Some(at);
                fresh.state.last_error = None;
            }
            Err(e) => fresh.state.last_error = Some(plain(e)),
        }
        for c in &report.conflicts {
            fresh.state.conflicts.retain(|x| x.path != c.path);
            fresh.state.conflicts.push(c.clone());
        }
        let n = fresh.state.conflicts.len();
        if n > MAX_CONFLICTS_KEPT {
            fresh.state.conflicts.drain(..n - MAX_CONFLICTS_KEPT);
        }
        fresh.state.last_report = Some(report.clone());
        let _ = self.save_git_state_file(&fresh);
        result.map(|_| report)
    }

    fn git_sync_run(&self, cfg: &GitSyncConfig, ctx: &SyncContext, report: &mut GitSyncReport, state: &mut GitSyncState) -> CoreResult<()> {
        let g = self.git(ctx, Some(cfg));
        self.git_preflight(&g, cfg, report)?;
        write_gitignore(self.root())?;
        self.git_commit_local(&g, ctx, report, state)?;
        let mut has_remote = self.git_fetch(&g, cfg)?;
        for attempt in 0..3 {
            if has_remote {
                self.git_integrate(&g, cfg, ctx, report, state)?;
            }
            let tracking = format!("refs/remotes/origin/{}", cfg.branch);
            let Some(head) = g.rev("HEAD") else { return Ok(()) }; // empty vault, empty remote
            let remote = g.rev(&tracking);
            if remote.as_deref() == Some(head.as_str()) {
                return Ok(());
            }
            let ahead = match &remote {
                Some(r) => g.run(&["rev-list", "--count", &format!("{r}..HEAD")])?.trim().parse().unwrap_or(0),
                None => g.run(&["rev-list", "--count", "HEAD"])?.trim().parse().unwrap_or(0),
            };
            let refspec = format!("HEAD:refs/heads/{}", cfg.branch);
            let o = g.raw(&["push", "--quiet", "origin", &refspec], NETWORK_TIMEOUT)?;
            if o.ok {
                report.pushed += ahead;
                let _ = g.run(&["config", &format!("branch.{}.remote", cfg.branch), "origin"]);
                let _ = g.run(&["config", &format!("branch.{}.merge", cfg.branch), &format!("refs/heads/{}", cfg.branch)]);
                // Keep the tracking ref right even without a fetch refspec.
                let _ = g.run(&["update-ref", &tracking, &head]);
                return Ok(());
            }
            let s = o.stderr.to_ascii_lowercase();
            let rejected = s.contains("fetch first") || s.contains("non-fast-forward") || (s.contains("rejected") && !s.contains("hook"));
            if !rejected || attempt == 2 {
                return Err(CoreError::Invalid(git::explain("push", &o.stderr)));
            }
            report.notes.push("GitHub had newer changes; merged them and pushed again".into());
            has_remote = self.git_fetch(&g, cfg)?;
        }
        Ok(())
    }

    /// Refuse to run in the middle of something the user started; clean up
    /// a merge this app started and a crash interrupted.
    fn git_preflight(&self, g: &Git, cfg: &GitSyncConfig, report: &mut GitSyncReport) -> CoreResult<()> {
        if !self.root().join(".git").exists() {
            return Err(CoreError::Invalid("The vault is no longer a Git repository (.git is missing). Set up GitHub sync again.".into()));
        }
        if g.git_dir_has("MERGE_HEAD") {
            if g.git_dir_has(MERGE_MARKER) {
                g.run(&["merge", "--abort"])?;
                let _ = std::fs::remove_file(self.root().join(".git").join(MERGE_MARKER));
                report.notes.push("an interrupted merge was rolled back; it runs again now".into());
            } else {
                return Err(CoreError::Invalid("A merge started outside UnboundSlate is in progress in the vault's repository. Finish it (git commit) or cancel it (git merge --abort) in a terminal.".into()));
            }
        }
        for busy in ["rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"] {
            if g.git_dir_has(busy) {
                return Err(CoreError::Invalid(format!("A git operation is in progress in the vault's repository ({busy}); finish or abort it in a terminal first.")));
            }
        }
        if g.rev("HEAD").is_some() {
            let current = g.run(&["symbolic-ref", "--short", "-q", "HEAD"]).unwrap_or_default().trim().to_string();
            if current != cfg.branch {
                return Err(CoreError::Invalid(if current.is_empty() {
                    format!("The vault's repository is not on a branch (detached HEAD). Check out `{}` in a terminal.", cfg.branch)
                } else {
                    format!("The vault's repository is on branch `{current}`, the sync uses `{}`. Switch back with git switch {}.", cfg.branch, cfg.branch)
                }));
            }
        }
        Ok(())
    }

    /// Keep untracked files GitHub would refuse out of the commit (listed
    /// in `.git/info/exclude`, which is local and not committed).
    fn git_exclude_large(&self, g: &Git, report: &mut GitSyncReport) -> CoreResult<()> {
        let out = g.bytes(&["ls-files", "-z", "--others", "--exclude-standard"])?;
        let mut big = Vec::new();
        for p in nul_list(&out) {
            if std::fs::metadata(self.root().join(&p)).map(|m| m.len() > MAX_FILE_BYTES).unwrap_or(false) {
                big.push(p);
            }
        }
        if big.is_empty() {
            return Ok(());
        }
        let exclude = self.root().join(".git/info/exclude");
        let mut text = std::fs::read_to_string(&exclude).unwrap_or_default();
        for p in &big {
            let escaped: String = p.chars().flat_map(|c| if "*?[\\#!".contains(c) { vec!['\\', c] } else { vec![c] }).collect();
            let line = format!("/{escaped}");
            if !text.lines().any(|l| l == line) {
                if !text.is_empty() && !text.ends_with('\n') {
                    text.push('\n');
                }
                text.push_str(&format!("# UnboundSlate: over {} MB, GitHub refuses it\n{line}\n", MAX_FILE_BYTES / 1024 / 1024));
            }
        }
        if let Some(p) = exclude.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(&exclude, text)?;
        report.skipped_large.extend(big);
        Ok(())
    }

    /// Commit everything that changed (returns the number of files).
    fn git_commit_local(&self, g: &Git, ctx: &SyncContext, report: &mut GitSyncReport, state: &mut GitSyncState) -> CoreResult<usize> {
        self.git_exclude_large(g, report)?;
        g.run(&["add", "-A"])?;
        let staged = nul_list(&g.bytes(&["diff", "--cached", "--name-only", "--no-renames", "-z"])?);
        if staged.is_empty() {
            return Ok(0);
        }
        let agents = self.agent_lines(&staged, state.last_commit_at.as_deref());
        g.commit(&commit_message(staged.len(), &ctx.host, &agents), &[])?;
        state.last_commit_at = Some(now_iso());
        report.committed.extend(staged.iter().cloned());
        Ok(staged.len())
    }

    /// "<agent>: <summary> (<files>)" for agent actions since `since` that
    /// touched one of `files`.
    fn agent_lines(&self, files: &[String], since: Option<&str>) -> Vec<String> {
        let since = since.and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok());
        let set: BTreeSet<&str> = files.iter().map(String::as_str).collect();
        let mut lines = Vec::new();
        for a in self.agent_actions(300).into_iter().rev() {
            if a.undone_at.is_some() || a.external {
                continue;
            }
            if let (Some(s), Ok(t)) = (since, chrono::DateTime::parse_from_rfc3339(&a.at)) {
                if t <= s {
                    continue;
                }
            }
            let touched: Vec<&str> = a.files.iter().map(|f| f.path.as_str()).filter(|p| set.contains(p)).collect();
            if touched.is_empty() {
                continue;
            }
            let who = a.agent.clone().unwrap_or_else(|| "agent".into());
            lines.push(format!("{who}: {} ({})", a.summary.trim(), touched.join(", ")));
        }
        lines
    }

    /// Fetch the branch; false when the remote does not have it yet.
    fn git_fetch(&self, g: &Git, cfg: &GitSyncConfig) -> CoreResult<bool> {
        let spec = format!("+refs/heads/{0}:refs/remotes/origin/{0}", cfg.branch);
        let o = g.raw(&["fetch", "--quiet", "--no-tags", "origin", &spec], NETWORK_TIMEOUT)?;
        if o.ok {
            return Ok(true);
        }
        if o.stderr.to_ascii_lowercase().contains("couldn't find remote ref") {
            return Ok(false);
        }
        Err(CoreError::Invalid(git::explain("fetch", &o.stderr)))
    }

    /// Bring the fetched remote branch in: fast-forward or merge, under the
    /// vault write lock.
    fn git_integrate(&self, g: &Git, cfg: &GitSyncConfig, ctx: &SyncContext, report: &mut GitSyncReport, state: &mut GitSyncState) -> CoreResult<()> {
        let tracking = format!("refs/remotes/origin/{}", cfg.branch);
        let Some(theirs) = g.rev(&tracking) else { return Ok(()) };
        let _guard = self.write_lock()?;
        // Anything written since the first commit goes in first.
        self.git_commit_local(g, ctx, report, state)?;
        let head = g.rev("HEAD");
        if let Some(h) = &head {
            if g.is_ancestor(&theirs, h) {
                return Ok(());
            }
        }
        let fast_forward = head.as_ref().is_none_or(|h| g.is_ancestor(h, &theirs));
        let before = head.clone();
        if fast_forward {
            let o = g.raw(&["merge", "--ff-only", "--quiet", &theirs], git::LOCAL_TIMEOUT)?;
            if !o.ok {
                return Err(CoreError::Invalid(git::explain("merge", &o.stderr)));
            }
        } else {
            self.git_merge(g, head.as_deref().unwrap_or_default(), &theirs, report)?;
        }
        let after = g.rev("HEAD").unwrap_or_default();
        self.git_after_pull(g, before.as_deref(), &after, report);
        Ok(())
    }

    /// Merge `theirs` into `head`; conflicts resolved without losing a side.
    fn git_merge(&self, g: &Git, head: &str, theirs: &str, report: &mut GitSyncReport) -> CoreResult<()> {
        let base = g.merge_base(head, theirs);
        let marker = self.root().join(".git").join(MERGE_MARKER);
        std::fs::write(&marker, theirs)?;
        let identity = g.identity_args();
        let mut args: Vec<&str> = identity.iter().map(String::as_str).collect();
        args.extend(["merge", "--no-ff", "--no-commit", "--no-edit", "--quiet"]);
        if base.is_none() {
            args.push("--allow-unrelated-histories");
        }
        args.push(theirs);
        let o = g.raw(&args, git::LOCAL_TIMEOUT)?;
        if !g.git_dir_has("MERGE_HEAD") {
            // git refused before starting (e.g. a file changed meanwhile).
            let _ = std::fs::remove_file(&marker);
            return Err(CoreError::Invalid(git::explain("merge", &o.stderr)));
        }
        let mut written = Vec::new();
        let result = self.git_resolve(g, base.as_deref(), head, theirs, report, &mut written).and_then(|()| {
            let left = g.bytes(&["ls-files", "-u", "-z"])?;
            if !left.is_empty() {
                return Err(CoreError::Invalid("some files could not be merged".into()));
            }
            let msg = match report.conflicts.len() {
                0 => "UnboundSlate: merge from GitHub".to_string(),
                n => format!("UnboundSlate: merge from GitHub ({n} {} kept as copies)", if n == 1 { "conflict" } else { "conflicts" }),
            };
            g.commit(&msg, &[])
        });
        let _ = std::fs::remove_file(&marker);
        if let Err(e) = result {
            // Back to this Mac's last commit; nothing of either side is lost
            // (ours is committed, theirs is in refs/remotes/origin).
            let _ = g.run(&["merge", "--abort"]);
            for p in written {
                let _ = std::fs::remove_file(self.root().join(p));
            }
            report.conflicts.clear();
            report.merged.clear();
            return Err(CoreError::Invalid(format!("The merge with GitHub was rolled back, nothing was changed: {}", plain(&e))));
        }
        Ok(())
    }

    fn git_resolve(&self, g: &Git, base: Option<&str>, head: &str, theirs: &str, report: &mut GitSyncReport, written: &mut Vec<String>) -> CoreResult<()> {
        // Conflicted paths with their stages (1 base, 2 ours, 3 theirs).
        let mut unmerged: BTreeMap<String, [Option<Entry>; 3]> = BTreeMap::new();
        for line in nul_list(&g.bytes(&["ls-files", "-u", "-z"])?) {
            let Some((meta, path)) = line.split_once('\t') else { continue };
            let parts: Vec<&str> = meta.split_whitespace().collect();
            if parts.len() != 3 {
                continue;
            }
            let stage: usize = parts[2].parse().unwrap_or(0);
            if (1..=3).contains(&stage) {
                unmerged.entry(path.to_string()).or_default()[stage - 1] = Some((parts[0].to_string(), parts[1].to_string()));
            }
        }
        for (path, stages) in &unmerged {
            self.git_resolve_path(g, path, stages, report, written)?;
        }
        // Boards and other JSON that git merged line by line but that no
        // longer parse: merge them structurally instead.
        if let Some(b) = base {
            let ours: BTreeSet<String> = g.changed(b, head)?.into_iter().map(|(_, p)| p).collect();
            for (_, p) in g.changed(b, theirs)? {
                if unmerged.contains_key(&p) || !ours.contains(&p) || !p.to_ascii_lowercase().ends_with(".json") {
                    continue;
                }
                let Ok(text) = std::fs::read(self.root().join(&p)) else { continue };
                if serde_json::from_slice::<serde_json::Value>(&text).is_ok() {
                    report.merged.push(p);
                    continue;
                }
                let stages = [self.git_entry(g, b, &p)?, self.git_entry(g, head, &p)?, self.git_entry(g, theirs, &p)?];
                self.git_resolve_path(g, &p, &stages, report, written)?;
            }
        }
        Ok(())
    }

    fn git_entry(&self, g: &Git, rev: &str, path: &str) -> CoreResult<Option<Entry>> {
        let out = g.bytes(&["ls-tree", "-z", rev, "--", path])?;
        Ok(nul_list(&out).into_iter().find_map(|l| {
            let (meta, p) = l.split_once('\t')?;
            let parts: Vec<&str> = meta.split_whitespace().collect();
            (p == path && parts.len() == 3 && parts[1] == "blob").then(|| (parts[0].to_string(), parts[2].to_string()))
        }))
    }

    fn git_blob(&self, g: &Git, e: &Option<Entry>) -> CoreResult<Option<Vec<u8>>> {
        match e {
            Some((_, oid)) => Ok(Some(g.bytes(&["cat-file", "blob", oid])?)),
            None => Ok(None),
        }
    }

    /// Write a merge result into the working tree (atomic, inside the vault).
    fn git_put(&self, rel: &str, bytes: &[u8]) -> CoreResult<()> {
        if rel == ".git" || rel.starts_with(".git/") {
            return Err(CoreError::PathEscape(rel.into()));
        }
        let abs = self.abs_path(rel)?;
        if std::fs::symlink_metadata(&abs).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
            std::fs::remove_file(&abs)?;
        }
        if let Some(p) = abs.parent() {
            std::fs::create_dir_all(p)?;
        }
        super::writelock::atomic_write(&abs, bytes)?;
        Ok(())
    }

    fn git_copy_path(&self, path: &str) -> String {
        let at = now_iso();
        let mut name = super::sync::conflict_copy_name(path, "github", &at);
        let mut n = 2;
        while self.root().join(&name).exists() {
            name = super::sync::conflict_copy_name(path, &format!("github {n}"), &at);
            n += 1;
        }
        name
    }

    fn git_resolve_path(&self, g: &Git, path: &str, stages: &[Option<Entry>; 3], report: &mut GitSyncReport, written: &mut Vec<String>) -> CoreResult<()> {
        let special = stages.iter().flatten().any(|(mode, _)| mode == "120000" || mode == "160000");
        if special {
            // Symbolic links and submodules: keep this Mac's side.
            let side = if stages[1].is_some() { "--ours" } else { "--theirs" };
            g.run(&["checkout", side, "--", path])?;
            g.run(&["add", "--", path])?;
            report.notes.push(format!("{path}: link or submodule changed on both sides; kept this Mac's"));
            return Ok(());
        }
        let base = self.git_blob(g, &stages[0])?;
        let ours = self.git_blob(g, &stages[1])?;
        let theirs = self.git_blob(g, &stages[2])?;
        let at = now_iso();
        match (ours, theirs) {
            (Some(o), Some(t)) => {
                if o == t {
                    self.git_put(path, &o)?;
                } else {
                    match merge::merge_file(path, base.as_deref(), &o, &t) {
                        Some(m) if m.conflicts == 0 => {
                            self.git_put(path, &m.mine)?;
                            report.merged.push(path.to_string());
                            report.notes.extend(m.notes.iter().map(|n| format!("{path}: {n}")));
                        }
                        Some(m) => {
                            let copy = self.git_copy_path(path);
                            self.git_put(path, &m.mine)?;
                            self.git_put(&copy, &m.theirs)?;
                            written.push(copy.clone());
                            g.run(&["add", "-f", "--", &copy])?;
                            report.conflicts.push(GitConflict {
                                path: path.to_string(),
                                kind: GitConflictKind::Content,
                                copy_path: Some(copy.clone()),
                                at,
                                detail: format!(
                                    "{} {} changed on both sides; this Mac's version is in place, the version from GitHub is {copy}",
                                    m.conflicts,
                                    if m.conflicts == 1 { "place" } else { "places" }
                                ),
                            });
                        }
                        None => {
                            let copy = self.git_copy_path(path);
                            self.git_put(path, &o)?;
                            self.git_put(&copy, &t)?;
                            written.push(copy.clone());
                            g.run(&["add", "-f", "--", &copy])?;
                            report.conflicts.push(GitConflict {
                                path: path.to_string(),
                                kind: GitConflictKind::Binary,
                                copy_path: Some(copy.clone()),
                                at,
                                detail: format!("changed on both sides; this Mac's file is in place, the one from GitHub is {copy}"),
                            });
                        }
                    }
                }
                g.run(&["add", "--", path])?;
            }
            (Some(o), None) => {
                self.git_put(path, &o)?;
                g.run(&["add", "--", path])?;
                report.conflicts.push(GitConflict { path: path.into(), kind: GitConflictKind::DeleteEdit, copy_path: None, at, detail: "deleted on GitHub, changed on this Mac: the changed file was kept".into() });
            }
            (None, Some(t)) => {
                self.git_put(path, &t)?;
                g.run(&["add", "--", path])?;
                report.conflicts.push(GitConflict { path: path.into(), kind: GitConflictKind::DeleteEdit, copy_path: None, at, detail: "deleted on this Mac, changed on GitHub: the changed file was restored".into() });
            }
            (None, None) => {
                let _ = std::fs::remove_file(self.root().join(path));
                g.run(&["rm", "--cached", "--quiet", "--ignore-unmatch", "--", path])?;
            }
        }
        Ok(())
    }

    /// After a pull: removed files into the vault trash, the index updated.
    fn git_after_pull(&self, g: &Git, before: Option<&str>, after: &str, report: &mut GitSyncReport) {
        let changed = match before {
            Some(b) => g.changed(b, after).unwrap_or_default(),
            None => nul_list(&g.bytes(&["ls-tree", "-r", "-z", "--name-only", after]).unwrap_or_default()).into_iter().map(|p| ('A', p)).collect(),
        };
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%3f").to_string();
        let copies: BTreeSet<String> = report.conflicts.iter().filter_map(|c| c.copy_path.clone()).collect();
        for (status, path) in changed {
            let abs = self.root().join(&path);
            if status == 'D' {
                if let Some(b) = before {
                    if let Ok(bytes) = g.bytes(&["cat-file", "blob", &format!("{b}:{path}")]) {
                        let dest = self.root().join(META_DIR).join("trash").join(&stamp).join(&path);
                        if dest.parent().map(std::fs::create_dir_all).is_some_and(|r| r.is_ok()) && std::fs::write(&dest, bytes).is_ok() {
                            report.trashed.push(path.clone());
                        }
                    }
                }
            }
            // Changes that came from this Mac's own commit are not "received".
            if !copies.contains(&path) && !report.committed.contains(&path) {
                report.received.push(path.clone());
            }
            if self.is_ignored(&abs) || classify(&abs) == FileKind::Other {
                continue;
            }
            let r = if abs.exists() { self.index_file(&abs).map(|_| ()) } else { self.remove_file(&abs) };
            if let Err(e) = r {
                tracing::warn!("git sync: re-index of {path} failed: {e}");
            }
        }
        report.received.sort();
        report.received.dedup();
    }

    /// On quit: commit and push if that is a fast-forward (no merge, short
    /// time limit). Anything else waits for the next start.
    pub fn git_sync_on_quit(&self, ctx: &SyncContext) -> CoreResult<()> {
        let mut f = self.git_state_file();
        let Some(cfg) = f.config.clone().filter(|c| c.enabled) else { return Ok(()) };
        let g = self.git(ctx, Some(&cfg));
        let mut report = GitSyncReport { at: now_iso(), ..Default::default() };
        self.git_preflight(&g, &cfg, &mut report)?;
        self.git_commit_local(&g, ctx, &mut report, &mut f.state)?;
        let mut fresh = self.git_state_file();
        fresh.state.last_commit_at = f.state.last_commit_at;
        self.save_git_state_file(&fresh)?;
        let tracking = format!("refs/remotes/origin/{}", cfg.branch);
        let ff = match g.rev(&tracking) {
            Some(r) => g.rev("HEAD").is_some_and(|h| h != r && g.is_ancestor(&r, &h)),
            None => false,
        };
        if ff {
            let refspec = format!("HEAD:refs/heads/{}", cfg.branch);
            let o = g.raw(&["push", "--quiet", "origin", &refspec], std::time::Duration::from_secs(20))?;
            if o.ok {
                if let Some(h) = g.rev("HEAD") {
                    let _ = g.run(&["update-ref", &tracking, &h]);
                }
            }
        }
        Ok(())
    }
}
