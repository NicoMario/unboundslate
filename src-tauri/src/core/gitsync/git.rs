//! The system `git`, run in the vault folder.
//!
//! - Never prompts: `GIT_TERMINAL_PROMPT=0`, SSH in batch mode (the user's
//!   own keys and agent still work), a hard time limit per command.
//! - Never walks up into a parent repository (`GIT_CEILING_DIRECTORIES`).
//! - A GitHub token is passed **per command** through git's environment
//!   configuration (`GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_n` /
//!   `GIT_CONFIG_VALUE_n`, git 2.31+) as an `http.<github>.extraHeader`,
//!   with the credential helpers for github.com switched off for that
//!   command, so the token is never on a command line, never in
//!   `.git/config`, never in a remote URL and never handed to the
//!   macOS keychain helper.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use base64::Engine as _;

use crate::core::error::{CoreError, CoreResult};

/// Local commands (status, add, commit, merge).
pub const LOCAL_TIMEOUT: Duration = Duration::from_secs(120);
/// Network commands (fetch, push).
pub const NETWORK_TIMEOUT: Duration = Duration::from_secs(180);

pub struct Output {
    pub ok: bool,
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

impl Output {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

/// The `git` binary: Apple's (Xcode command line tools) or Homebrew's; on
/// Windows Git for Windows (`git.exe` on the PATH or its default folders).
pub fn git_binary() -> PathBuf {
    if let Ok(p) = std::env::var("UNBOUNDSLATE_GIT") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    // --- windows ---
    #[cfg(windows)]
    let candidates = [r"C:\Program Files\Git\cmd\git.exe", r"C:\Program Files (x86)\Git\cmd\git.exe"];
    #[cfg(not(windows))]
    let candidates = ["/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"];
    for p in candidates {
        if Path::new(p).exists() {
            return PathBuf::from(p);
        }
    }
    PathBuf::from("git")
}

#[derive(Clone)]
pub struct Git {
    dir: PathBuf,
    token: Option<String>,
    /// Host the token is for (`https://github.com/`).
    token_host: String,
    /// Commit identity when the user has none configured.
    fallback_identity: (String, String),
}

impl Git {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self {
            dir: dir.into(),
            token: None,
            token_host: "https://github.com/".into(),
            fallback_identity: ("UnboundSlate".into(), "unboundslate@localhost".into()),
        }
    }

    pub fn with_token(mut self, token: Option<String>) -> Self {
        self.token = token.filter(|t| !t.trim().is_empty());
        self
    }

    pub fn with_identity(mut self, name: &str, email: &str) -> Self {
        self.fallback_identity = (name.into(), email.into());
        self
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(git_binary());
        crate::core::platform::background(&mut cmd); // --- windows --- no console window per call
        cmd.arg("-C").arg(&self.dir);
        // No pager, no colours, stable messages, no fsmonitor daemons.
        // core.autocrlf=false: files stay byte-exact. Git for Windows turns it
        // on system-wide, which would rewrite every note with CRLF on checkout.
        for c in ["core.pager=cat", "color.ui=false", "core.quotepath=false", "advice.detachedHead=false", "http.lowSpeedLimit=1000", "http.lowSpeedTime=30", "core.autocrlf=false"] {
            cmd.arg("-c").arg(c);
        }
        cmd.args(args);
        cmd.env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C")
            .env("GIT_EDITOR", "true")
            .env("GIT_MERGE_AUTOEDIT", "no")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .env_remove("GIT_ASKPASS")
            .env_remove("SSH_ASKPASS");
        if let Some(parent) = self.dir.parent() {
            cmd.env("GIT_CEILING_DIRECTORIES", parent);
        }
        if std::env::var_os("GIT_SSH_COMMAND").is_none() {
            cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ConnectTimeout=20");
        }
        if let Some(token) = &self.token {
            let basic = base64::engine::general_purpose::STANDARD.encode(format!("x-access-token:{token}"));
            cmd.env("GIT_CONFIG_COUNT", "2")
                .env("GIT_CONFIG_KEY_0", format!("http.{}.extraHeader", self.token_host))
                .env("GIT_CONFIG_VALUE_0", format!("Authorization: Basic {basic}"))
                .env("GIT_CONFIG_KEY_1", format!("credential.{}.helper", self.token_host.trim_end_matches('/')))
                .env("GIT_CONFIG_VALUE_1", "");
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd
    }

    /// Run and return whatever happened (non-zero exits are not errors here).
    pub fn raw(&self, args: &[&str], timeout: Duration) -> CoreResult<Output> {
        let mut child = self.command(args).spawn().map_err(|e| {
            CoreError::Invalid(format!("Git is not installed or cannot be started ({e}). Install the Xcode command line tools: xcode-select --install"))
        })?;
        let mut out = child.stdout.take().expect("piped stdout");
        let mut err = child.stderr.take().expect("piped stderr");
        let t_out = std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = out.read_to_end(&mut b);
            b
        });
        let t_err = std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = err.read_to_end(&mut b);
            b
        });
        let deadline = Instant::now() + timeout;
        let status = loop {
            match child.try_wait()? {
                Some(s) => break Some(s),
                None if Instant::now() >= deadline => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                None => std::thread::sleep(Duration::from_millis(15)),
            }
        };
        let stdout = t_out.join().unwrap_or_default();
        let stderr = String::from_utf8_lossy(&t_err.join().unwrap_or_default()).into_owned();
        match status {
            Some(s) => Ok(Output { ok: s.success(), code: s.code(), stdout, stderr }),
            None => Err(CoreError::Invalid(format!("git {} took longer than {} s and was stopped", args.first().unwrap_or(&""), timeout.as_secs()))),
        }
    }

    /// Run a local command; a non-zero exit is an error with git's message.
    pub fn run(&self, args: &[&str]) -> CoreResult<String> {
        let o = self.raw(args, LOCAL_TIMEOUT)?;
        if o.ok {
            Ok(o.text())
        } else {
            Err(CoreError::Invalid(explain(args.first().copied().unwrap_or(""), &o.stderr)))
        }
    }

    pub fn bytes(&self, args: &[&str]) -> CoreResult<Vec<u8>> {
        let o = self.raw(args, LOCAL_TIMEOUT)?;
        if o.ok {
            Ok(o.stdout)
        } else {
            Err(CoreError::Invalid(explain(args.first().copied().unwrap_or(""), &o.stderr)))
        }
    }

    /// `git commit` with the user's identity, or the fallback one when the
    /// user has none configured. Hooks and signing are skipped: this runs
    /// unattended in the background and must never wait for a pinentry.
    pub fn commit(&self, message: &str, extra: &[&str]) -> CoreResult<()> {
        let identity = self.identity_args();
        let mut args: Vec<&str> = vec!["-c", "commit.gpgsign=false"];
        args.extend(identity.iter().map(String::as_str));
        args.extend(["commit", "--quiet", "--no-verify", "-m", message]);
        args.extend(extra);
        self.run(&args).map(|_| ())
    }

    /// `-c user.name=… -c user.email=…` with the fallback identity when the
    /// user has no `user.email` configured, else nothing. `git merge` needs an
    /// identity too: without it a merge fails on a machine where git cannot
    /// guess one (a fresh Windows account, `user.useConfigOnly`).
    pub fn identity_args(&self) -> Vec<String> {
        let has_identity = self.raw(&["config", "user.email"], LOCAL_TIMEOUT).map(|o| o.ok && !o.text().trim().is_empty()).unwrap_or(false);
        if has_identity {
            return Vec::new();
        }
        vec![
            "-c".into(),
            format!("user.name={}", self.fallback_identity.0),
            "-c".into(),
            format!("user.email={}", self.fallback_identity.1),
        ]
    }

    pub fn rev(&self, name: &str) -> Option<String> {
        let spec = format!("{name}^{{commit}}");
        let o = self.raw(&["rev-parse", "--verify", "--quiet", &spec], LOCAL_TIMEOUT).ok()?;
        o.ok.then(|| o.text().trim().to_string()).filter(|s| !s.is_empty())
    }

    pub fn is_ancestor(&self, a: &str, b: &str) -> bool {
        self.raw(&["merge-base", "--is-ancestor", a, b], LOCAL_TIMEOUT).map(|o| o.ok).unwrap_or(false)
    }

    pub fn merge_base(&self, a: &str, b: &str) -> Option<String> {
        let o = self.raw(&["merge-base", a, b], LOCAL_TIMEOUT).ok()?;
        o.ok.then(|| o.text().trim().to_string()).filter(|s| !s.is_empty())
    }

    /// Paths changed between two commits (`-z`, renames as delete + add).
    pub fn changed(&self, from: &str, to: &str) -> CoreResult<Vec<(char, String)>> {
        let out = self.bytes(&["diff", "--name-status", "--no-renames", "-z", from, to])?;
        let parts: Vec<String> = out.split(|b| *b == 0).filter(|p| !p.is_empty()).map(|p| String::from_utf8_lossy(p).into_owned()).collect();
        Ok(parts.chunks(2).filter(|c| c.len() == 2).map(|c| (c[0].chars().next().unwrap_or('M'), c[1].clone())).collect())
    }

    pub fn git_dir_has(&self, name: &str) -> bool {
        self.dir.join(".git").join(name).exists()
    }
}

/// Git's message in plain language (the last meaningful stderr line plus a hint).
pub fn explain(cmd: &str, stderr: &str) -> String {
    let s = stderr.to_ascii_lowercase();
    let last = stderr
        .lines()
        .map(str::trim)
        .rev()
        .find(|l| !l.is_empty() && !l.starts_with("hint:"))
        .unwrap_or("failed")
        .trim_start_matches("fatal: ")
        .trim_start_matches("error: ")
        .to_string();
    if s.contains("could not resolve host") || s.contains("failed to connect") || s.contains("network is unreachable") || s.contains("connection timed out") || s.contains("operation timed out") || (s.contains("could not read from remote repository") && s.contains("ssh:")) {
        return "GitHub is not reachable (offline?). Your changes are committed on this Mac and go out with the next sync.".into();
    }
    if s.contains("authentication failed") || s.contains("invalid username or password") || s.contains("could not read username") || s.contains("403") || s.contains("permission denied (publickey)") {
        return "GitHub refused the login. Connect GitHub again under Settings → Sync (the token may have expired or lack access to this repository).".into();
    }
    if s.contains("repository not found") || s.contains("does not appear to be a git repository") || (s.contains("not found") && cmd != "merge") {
        return format!("The repository was not found or this login has no access to it ({last}).");
    }
    if s.contains("would be overwritten") {
        return "A file changed while the sync was merging; nothing was lost. The sync tries again shortly.".into();
    }
    if s.contains("pre-receive hook declined") || s.contains("remote rejected") {
        return format!("GitHub rejected the push ({last}). Your changes stay committed on this Mac.");
    }
    if s.contains("non-fast-forward") || s.contains("fetch first") || s.contains("rejected") {
        return "GitHub has newer changes; the sync merges them first and tries again.".into();
    }
    if s.contains("large files") || s.contains("exceeds github's file size limit") {
        return format!("GitHub rejected a file that is too large ({last}).");
    }
    format!("git {cmd}: {last}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_plain() {
        assert!(explain("fetch", "fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com").contains("not reachable"));
        assert!(explain("push", "remote: Invalid username or password.\nfatal: Authentication failed").contains("refused the login"));
        assert!(explain("push", " ! [rejected]        HEAD -> main (fetch first)").contains("newer changes"));
        assert!(explain("status", "fatal: something odd").contains("something odd"));
    }
}
