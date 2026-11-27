//! Git backend: the encrypted store is a Git repository (GitHub, GitLab,
//! Gitea, a bare repo on a NAS). A working clone lives in the vault's
//! `.unboundslate/sync/git`; `refresh` pulls, `flush` commits and pushes.
//! Uses the `git` command, so the user's SSH keys and credential helper
//! apply. Commits contain only sealed blobs and opaque names.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

use super::backend::{check_key, FolderBackend, SyncBackend};
use crate::core::error::{CoreError, CoreResult};

pub struct GitBackend {
    url: String,
    branch: String,
    dir: PathBuf,
    dirty: AtomicBool,
}

fn git(dir: Option<&Path>, args: &[&str]) -> CoreResult<String> {
    let mut cmd = Command::new("git");
    #[cfg(test)]
    crate::core::test_git::isolate_config(&mut cmd);
    if let Some(d) = dir {
        cmd.arg("-C").arg(d);
    }
    let out = cmd
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "")
        .output()
        .map_err(|e| CoreError::Invalid(format!("git is not available: {e}")))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(CoreError::Invalid(format!("git {}: {}", args.first().unwrap_or(&""), err.trim().lines().last().unwrap_or("failed"))))
    }
}

impl GitBackend {
    pub fn new(url: &str, branch: &str, dir: PathBuf) -> CoreResult<Self> {
        let url = url.trim();
        if url.is_empty() || url.starts_with('-') {
            return Err(CoreError::Invalid("enter the URL of a Git repository".into()));
        }
        let branch = if branch.trim().is_empty() { "main" } else { branch.trim() };
        if branch.starts_with('-') || branch.contains(char::is_whitespace) {
            return Err(CoreError::Invalid(format!("invalid branch `{branch}`")));
        }
        Ok(Self { url: url.into(), branch: branch.into(), dir, dirty: AtomicBool::new(false) })
    }

    fn folder(&self) -> CoreResult<FolderBackend> {
        FolderBackend::new(self.dir.clone())
    }

    fn remote_has_branch(&self) -> CoreResult<bool> {
        Ok(!git(Some(&self.dir), &["ls-remote", "--heads", "origin", &self.branch])?.trim().is_empty())
    }

    fn ensure_clone(&self) -> CoreResult<()> {
        if self.dir.join(".git").exists() {
            return Ok(());
        }
        if let Some(parent) = self.dir.parent() {
            std::fs::create_dir_all(parent)?;
        }
        // Git for Windows rejects ordinary drive paths with Rust's verbatim prefix.
        let dir = self.dir.as_path();
        #[cfg(windows)]
        let dir = dunce::simplified(dir);
        let dir = dir.to_string_lossy();
        git(None, &["clone", "--quiet", "--", &self.url, &dir])?;
        if !self.remote_has_branch()? {
            git(Some(&self.dir), &["checkout", "--quiet", "-B", &self.branch])?;
        }
        Ok(())
    }
}

impl SyncBackend for GitBackend {
    fn label(&self) -> String {
        format!("Git {} ({})", self.url, self.branch)
    }

    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>> {
        self.folder()?.get(key)
    }

    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()> {
        check_key(key)?;
        self.folder()?.put(key, data)?;
        self.dirty.store(true, Ordering::SeqCst);
        Ok(())
    }

    fn list(&self, dir: &str) -> CoreResult<Vec<String>> {
        self.folder()?.list(dir)
    }

    fn exists(&self, key: &str) -> CoreResult<bool> {
        self.folder()?.exists(key)
    }

    fn refresh(&self) -> CoreResult<()> {
        self.ensure_clone()?;
        if self.remote_has_branch()? {
            git(Some(&self.dir), &["pull", "--quiet", "--rebase", "origin", &self.branch])?;
        }
        Ok(())
    }

    fn flush(&self) -> CoreResult<()> {
        if !self.dirty.swap(false, Ordering::SeqCst) {
            return Ok(());
        }
        git(Some(&self.dir), &["add", "-A"])?;
        let staged = git(Some(&self.dir), &["status", "--porcelain"])?;
        if !staged.trim().is_empty() {
            git(
                Some(&self.dir),
                &["-c", "user.name=UnboundSlate", "-c", "user.email=sync@unboundslate.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "UnboundSlate sync"],
            )?;
        }
        // Another device may have pushed meanwhile: its files never collide
        // with ours (own manifest, content-addressed blobs), so rebase and retry.
        let refspec = format!("HEAD:{}", self.branch);
        let mut last = None;
        for _ in 0..3 {
            match git(Some(&self.dir), &["push", "--quiet", "origin", &refspec]) {
                Ok(_) => return Ok(()),
                Err(e) => {
                    last = Some(e);
                    git(Some(&self.dir), &["pull", "--quiet", "--rebase", "origin", &self.branch])?;
                }
            }
        }
        self.dirty.store(true, Ordering::SeqCst);
        Err(last.unwrap_or_else(|| CoreError::Invalid("git push failed".into())))
    }
}
