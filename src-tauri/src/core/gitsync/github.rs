//! The few GitHub REST calls the vault-as-repository setup needs (list and
//! create repositories, who am I) and the OAuth device flow. Behind traits
//! so tests use fakes and never reach api.github.com.

use serde::{Deserialize, Serialize};

use crate::core::error::{CoreError, CoreResult};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RepoInfo {
    /// `owner/name`
    pub full_name: String,
    pub private: bool,
    pub html_url: String,
    pub clone_url: String,
    #[serde(default)]
    pub ssh_url: String,
    #[serde(default)]
    pub default_branch: Option<String>,
    /// No commits yet (GitHub reports size 0).
    #[serde(default)]
    pub empty: bool,
    #[serde(default)]
    pub pushed_at: Option<String>,
}

pub trait RepoApi {
    fn login(&self) -> CoreResult<String>;
    /// Repositories the user can push to, most recently pushed first.
    fn list_repos(&self) -> CoreResult<Vec<RepoInfo>>;
    fn create_repo(&self, name: &str, private: bool, description: &str) -> CoreResult<RepoInfo>;
    fn get_repo(&self, full_name: &str) -> CoreResult<RepoInfo>;
}

/// A GitHub repository name from a vault folder name: `unboundslate-<vault>`.
pub fn default_repo_name(vault_folder: &str) -> String {
    let mut slug = String::new();
    for c in vault_folder.chars().flat_map(char::to_lowercase) {
        let c = match c {
            'ä' => 'a',
            'ö' => 'o',
            'ü' => 'u',
            'ß' => 's',
            c => c,
        };
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            slug.push(c);
        } else if !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug = slug.trim_matches(['-', '.']).to_string();
    let slug = if slug.is_empty() { "vault".to_string() } else { slug };
    let name = if slug.starts_with("unboundslate") { slug } else { format!("unboundslate-{slug}") };
    name.chars().take(100).collect()
}

/// `owner/name` of a GitHub remote URL (HTTPS or SSH), None for other hosts.
pub fn github_repo_of(url: &str) -> Option<String> {
    let u = url.trim();
    let rest = u
        .strip_prefix("https://github.com/")
        .or_else(|| u.strip_prefix("http://github.com/"))
        .or_else(|| u.strip_prefix("git@github.com:"))
        .or_else(|| u.strip_prefix("ssh://git@github.com/"))
        .or_else(|| u.split_once("@github.com/").map(|(_, r)| r).filter(|_| u.starts_with("https://")))?;
    let rest = rest.trim_end_matches('/').trim_end_matches(".git");
    let mut parts = rest.split('/');
    let (o, n) = (parts.next()?, parts.next()?);
    (parts.next().is_none() && !o.is_empty() && !n.is_empty()).then(|| format!("{o}/{n}"))
}

/// A remote URL without credentials (`https://user:token@…` → `https://…`).
pub fn strip_credentials(url: &str) -> String {
    if let Some(rest) = url.strip_prefix("https://") {
        if let Some((cred, host)) = rest.split_once('@') {
            if !cred.contains('/') {
                return format!("https://{host}");
            }
        }
    }
    url.to_string()
}

// ---------------------------------------------------------------------------
// The real API

pub struct RestRepoApi {
    token: String,
    base: String,
    agent: ureq::Agent,
}

#[derive(Deserialize)]
struct RawRepo {
    full_name: String,
    private: bool,
    html_url: String,
    clone_url: String,
    #[serde(default)]
    ssh_url: String,
    default_branch: Option<String>,
    #[serde(default)]
    size: u64,
    pushed_at: Option<String>,
    #[serde(default)]
    permissions: Option<RawPermissions>,
}

#[derive(Deserialize)]
struct RawPermissions {
    #[serde(default)]
    push: bool,
}

impl From<RawRepo> for RepoInfo {
    fn from(r: RawRepo) -> Self {
        RepoInfo { full_name: r.full_name, private: r.private, html_url: r.html_url, clone_url: r.clone_url, ssh_url: r.ssh_url, default_branch: r.default_branch, empty: r.size == 0, pushed_at: r.pushed_at }
    }
}

fn http_err(e: ureq::Error) -> CoreError {
    match e {
        ureq::Error::StatusCode(401) => CoreError::Invalid("GitHub rejected the token (401). Connect GitHub again.".into()),
        ureq::Error::StatusCode(403) => CoreError::Invalid("GitHub refused access (403): the token lacks a permission (Contents: write, Administration: write to create repositories) or a rate limit was hit".into()),
        ureq::Error::StatusCode(404) => CoreError::NotFound("repository on GitHub (404), or the token has no access to it".into()),
        ureq::Error::StatusCode(422) => CoreError::Invalid("GitHub refused the request (422): a repository with this name probably exists already".into()),
        other => CoreError::Invalid(format!("GitHub is not reachable: {other}")),
    }
}

impl RestRepoApi {
    pub fn new(token: impl Into<String>) -> Self {
        let agent = ureq::Agent::config_builder().timeout_global(Some(std::time::Duration::from_secs(20))).build().into();
        Self { token: token.into(), base: "https://api.github.com".into(), agent }
    }

    fn auth<B>(&self, r: ureq::RequestBuilder<B>) -> ureq::RequestBuilder<B> {
        r.header("Authorization", &format!("Bearer {}", self.token))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("User-Agent", "UnboundSlate")
    }
}

impl RepoApi for RestRepoApi {
    fn login(&self) -> CoreResult<String> {
        let v: serde_json::Value = self.auth(self.agent.get(&format!("{}/user", self.base))).call().map_err(http_err)?.body_mut().read_json().map_err(http_err)?;
        v.get("login").and_then(|l| l.as_str()).map(str::to_string).ok_or_else(|| CoreError::Invalid("unexpected /user response".into()))
    }

    fn list_repos(&self) -> CoreResult<Vec<RepoInfo>> {
        let mut out = Vec::new();
        for page in 1..=5 {
            let url = format!("{}/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member&page={page}", self.base);
            let batch: Vec<RawRepo> = self.auth(self.agent.get(&url)).call().map_err(http_err)?.body_mut().read_json().map_err(http_err)?;
            let n = batch.len();
            out.extend(batch.into_iter().filter(|r| r.permissions.as_ref().is_none_or(|p| p.push)).map(RepoInfo::from));
            if n < 100 {
                break;
            }
        }
        Ok(out)
    }

    fn create_repo(&self, name: &str, private: bool, description: &str) -> CoreResult<RepoInfo> {
        let body = serde_json::json!({ "name": name, "private": private, "description": description, "auto_init": false, "has_issues": true, "has_wiki": false, "has_projects": false });
        let r: RawRepo = self.auth(self.agent.post(&format!("{}/user/repos", self.base))).send_json(&body).map_err(http_err)?.body_mut().read_json().map_err(http_err)?;
        Ok(r.into())
    }

    fn get_repo(&self, full_name: &str) -> CoreResult<RepoInfo> {
        if !crate::core::github::valid_repo(full_name) {
            return Err(CoreError::Invalid(format!("`{full_name}` is not an owner/name repository")));
        }
        let r: RawRepo = self.auth(self.agent.get(&format!("{}/repos/{full_name}", self.base))).call().map_err(http_err)?.body_mut().read_json().map_err(http_err)?;
        Ok(r.into())
    }
}

// ---------------------------------------------------------------------------
// OAuth device flow (no client secret): the app shows a code, the user
// enters it at github.com/login/device, the app polls for the token.
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow

/// Scopes asked for: private repositories (contents, create) and issues.
pub const DEVICE_SCOPE: &str = "repo";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum DevicePoll {
    Pending,
    /// Poll less often: the new interval in seconds.
    SlowDown(u64),
    Token(String),
    Denied,
    Expired,
    Failed(String),
}

pub trait DeviceFlow {
    fn start(&self, client_id: &str) -> CoreResult<DeviceCode>;
    fn poll(&self, client_id: &str, device_code: &str) -> CoreResult<DevicePoll>;
}

/// Interpret the token endpoint's JSON answer.
pub fn parse_poll(v: &serde_json::Value, interval: u64) -> DevicePoll {
    if let Some(t) = v.get("access_token").and_then(|t| t.as_str()).filter(|t| !t.is_empty()) {
        return DevicePoll::Token(t.to_string());
    }
    match v.get("error").and_then(|e| e.as_str()).unwrap_or("") {
        "authorization_pending" => DevicePoll::Pending,
        "slow_down" => DevicePoll::SlowDown(v.get("interval").and_then(|i| i.as_u64()).unwrap_or(interval + 5)),
        "expired_token" => DevicePoll::Expired,
        "access_denied" => DevicePoll::Denied,
        "device_flow_disabled" => DevicePoll::Failed("the device flow is not enabled for this GitHub OAuth app (Settings → Developer settings → OAuth Apps → Enable Device Flow)".into()),
        "" => DevicePoll::Failed("unexpected answer from GitHub".into()),
        other => DevicePoll::Failed(v.get("error_description").and_then(|d| d.as_str()).unwrap_or(other).to_string()),
    }
}

pub struct RestDeviceFlow {
    agent: ureq::Agent,
    base: String,
}

impl Default for RestDeviceFlow {
    fn default() -> Self {
        let agent = ureq::Agent::config_builder().timeout_global(Some(std::time::Duration::from_secs(20))).http_status_as_error(false).build().into();
        Self { agent, base: "https://github.com".into() }
    }
}

impl DeviceFlow for RestDeviceFlow {
    fn start(&self, client_id: &str) -> CoreResult<DeviceCode> {
        let v: serde_json::Value = self
            .agent
            .post(&format!("{}/login/device/code", self.base))
            .header("Accept", "application/json")
            .header("User-Agent", "UnboundSlate")
            .send_form([("client_id", client_id), ("scope", DEVICE_SCOPE)])
            .map_err(http_err)?
            .body_mut()
            .read_json()
            .map_err(http_err)?;
        if let Some(e) = v.get("error").and_then(|e| e.as_str()) {
            return Err(CoreError::Invalid(format!("GitHub sign-in could not start: {}", v.get("error_description").and_then(|d| d.as_str()).unwrap_or(e))));
        }
        serde_json::from_value(v).map_err(|e| CoreError::Invalid(format!("unexpected device code answer: {e}")))
    }

    fn poll(&self, client_id: &str, device_code: &str) -> CoreResult<DevicePoll> {
        let v: serde_json::Value = self
            .agent
            .post(&format!("{}/login/oauth/access_token", self.base))
            .header("Accept", "application/json")
            .header("User-Agent", "UnboundSlate")
            .send_form([("client_id", client_id), ("device_code", device_code), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")])
            .map_err(http_err)?
            .body_mut()
            .read_json()
            .map_err(http_err)?;
        Ok(parse_poll(&v, 5))
    }
}

/// The OAuth app's client id: `UNBOUNDSLATE_GITHUB_CLIENT_ID` at run time,
/// else the one baked in at build time. None: device flow unavailable.
pub fn client_id() -> Option<String> {
    std::env::var("UNBOUNDSLATE_GITHUB_CLIENT_ID")
        .ok()
        .or_else(|| option_env!("UNBOUNDSLATE_GITHUB_CLIENT_ID").map(str::to_string))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// A fine-grained token form with the needed permissions filled in.
/// https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
pub const PAT_URL: &str = "https://github.com/settings/personal-access-tokens/new?name=UnboundSlate&description=Vault+sync+and+issue+sync+from+UnboundSlate&expires_in=366&contents=write&administration=write&issues=write&metadata=read";

/// The token of the GitHub CLI (`gh auth token`) when gh is installed and
/// logged in to github.com.
pub fn gh_cli_token() -> Option<String> {
    // --- windows --- GitHub CLI's default install folder there
    let gh = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", r"C:\Program Files\GitHub CLI\gh.exe"].into_iter().find(|p| std::path::Path::new(p).exists())?;
    let out = crate::core::platform::background(&mut std::process::Command::new(gh))
        .args(["auth", "token", "--hostname", "github.com"])
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    let t = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !t.is_empty() && !t.contains(char::is_whitespace)).then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_names_from_folders() {
        assert_eq!(default_repo_name("Research-Notes"), "unboundslate-research-notes");
        assert_eq!(default_repo_name("Meine Notizen (Büro)"), "unboundslate-meine-notizen-buro");
        assert_eq!(default_repo_name("UnboundSlate Demo"), "unboundslate-demo");
        assert_eq!(default_repo_name("…"), "unboundslate-vault");
    }

    #[test]
    fn github_urls() {
        assert_eq!(github_repo_of("https://github.com/acme/notes.git").as_deref(), Some("acme/notes"));
        assert_eq!(github_repo_of("git@github.com:acme/notes.git").as_deref(), Some("acme/notes"));
        assert_eq!(github_repo_of("ssh://git@github.com/acme/notes").as_deref(), Some("acme/notes"));
        assert_eq!(github_repo_of("https://x-access-token:abc@github.com/acme/notes.git").as_deref(), Some("acme/notes"));
        assert_eq!(github_repo_of("https://gitlab.com/acme/notes.git"), None);
        assert_eq!(github_repo_of("/tmp/remote.git"), None);
        assert_eq!(strip_credentials("https://u:t@github.com/a/b.git"), "https://github.com/a/b.git");
        assert_eq!(strip_credentials("git@github.com:a/b.git"), "git@github.com:a/b.git");
    }

    #[test]
    fn device_poll_answers() {
        use serde_json::json;
        assert_eq!(parse_poll(&json!({"error": "authorization_pending"}), 5), DevicePoll::Pending);
        assert_eq!(parse_poll(&json!({"error": "slow_down", "interval": 10}), 5), DevicePoll::SlowDown(10));
        assert_eq!(parse_poll(&json!({"error": "expired_token"}), 5), DevicePoll::Expired);
        assert_eq!(parse_poll(&json!({"error": "access_denied"}), 5), DevicePoll::Denied);
        assert_eq!(parse_poll(&json!({"access_token": "gho_x", "token_type": "bearer"}), 5), DevicePoll::Token("gho_x".into()));
        assert!(matches!(parse_poll(&json!({"error": "device_flow_disabled"}), 5), DevicePoll::Failed(_)));
    }
}
