//! --- github sync ---
//! Desktop side of "the vault is a Git repository" (core/gitsync): connect
//! GitHub (existing Keychain token, OAuth device flow, `gh` CLI token or a
//! pasted fine-grained token), choose or create the repository, the quiet
//! background loop (2 min after the last change, every 10 min, on quit)
//! and "Sync now". A child module of `app` (uses its state, the GitHub
//! Keychain entry of the issue sync and the Mac's name).
//!
//! The token lives only in the macOS Keychain (service
//! `dev.unboundslate.github`, account `token`, shared with the GitHub
//! Issues sync). It is handed to each git command through the environment
//! (core/gitsync/git.rs) and never written to a file, a log or git config.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::{CmdResult, SlateState};
use crate::core::gitsync::github::{self as ghr, DeviceFlow, DevicePoll, RepoApi, RepoInfo};
use crate::core::gitsync::{GitDetect, GitSyncReport, GitSyncStatus, SetupChoice, SyncContext};
use crate::core::CoreError;

static RUNNING: AtomicBool = AtomicBool::new(false);
/// The device code of a sign-in in progress (never sent to the webview).
static DEVICE: Mutex<Option<(String, String, Instant)>> = Mutex::new(None);
/// The login of the stored token, once checked.
static LOGIN: Mutex<Option<(String, String)>> = Mutex::new(None);

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| CoreError::Invalid(e.to_string()))?
}

fn token() -> Option<String> {
    super::github_token()
}

fn store_token(token: &str) -> CmdResult<()> {
    super::keychain()?.set_password(token).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))
}

fn ctx() -> SyncContext {
    SyncContext { token: token(), host: super::sync_device_name() }
}

/// The GitHub login of the stored token (checked once per token).
fn login_of(token: &str) -> CmdResult<String> {
    let fp = format!("{:x}", <sha2::Sha256 as sha2::Digest>::digest(token.as_bytes()));
    if let Some((f, l)) = LOGIN.lock().unwrap_or_else(|p| p.into_inner()).clone() {
        if f == fp {
            return Ok(l);
        }
    }
    let login = ghr::RestRepoApi::new(token).login()?;
    *LOGIN.lock().unwrap_or_else(|p| p.into_inner()) = Some((fp, login.clone()));
    Ok(login)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitConnection {
    /// A token is in the Keychain.
    pub connected: bool,
    pub login: Option<String>,
    /// Why the stored token could not be checked (offline, revoked).
    pub error: Option<String>,
    /// An OAuth app client id is configured: "Sign in with GitHub".
    pub device_flow: bool,
    /// `gh` is installed and logged in.
    pub gh_cli: bool,
    pub pat_url: String,
    pub detect: GitDetect,
}

#[tauri::command]
pub async fn gitsync_connection(app: AppHandle) -> CmdResult<GitConnection> {
    let vault = app.state::<SlateState>().vault();
    blocking(move || {
        let t = token();
        let (login, error) = match &t {
            Some(t) => match login_of(t) {
                Ok(l) => (Some(l), None),
                Err(e) => (None, Some(e.to_string())),
            },
            None => (None, None),
        };
        Ok(GitConnection {
            connected: t.is_some(),
            login,
            error,
            device_flow: ghr::client_id().is_some(),
            gh_cli: t.is_none() && ghr::gh_cli_token().is_some(),
            pat_url: ghr::PAT_URL.into(),
            detect: vault.git_detect(),
        })
    })
    .await
}

/// Store the GitHub CLI's token (after checking it) in the Keychain.
#[tauri::command]
pub async fn gitsync_use_gh() -> CmdResult<String> {
    blocking(|| {
        let t = ghr::gh_cli_token().ok_or_else(|| CoreError::Invalid("the GitHub CLI is not logged in (run gh auth login)".into()))?;
        let login = login_of(&t)?;
        store_token(&t)?;
        Ok(login)
    })
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceStart {
    pub user_code: String,
    pub verification_uri: String,
    pub interval: u64,
    pub expires_in: u64,
}

#[tauri::command]
pub async fn gitsync_device_start() -> CmdResult<DeviceStart> {
    blocking(|| {
        let id = ghr::client_id().ok_or_else(|| CoreError::Invalid("no GitHub OAuth app is configured (UNBOUNDSLATE_GITHUB_CLIENT_ID); paste a token instead".into()))?;
        let code = ghr::RestDeviceFlow::default().start(&id)?;
        *DEVICE.lock().unwrap_or_else(|p| p.into_inner()) = Some((id, code.device_code.clone(), Instant::now() + Duration::from_secs(code.expires_in)));
        let _ = std::process::Command::new("open").arg(&code.verification_uri).status();
        Ok(DeviceStart { user_code: code.user_code, verification_uri: code.verification_uri, interval: code.interval.max(5), expires_in: code.expires_in })
    })
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevicePollResult {
    /// `pending`, `done`, `denied`, `expired`.
    pub status: String,
    pub login: Option<String>,
    pub interval: Option<u64>,
}

#[tauri::command]
pub async fn gitsync_device_poll() -> CmdResult<DevicePollResult> {
    blocking(|| {
        let Some((id, code, until)) = DEVICE.lock().unwrap_or_else(|p| p.into_inner()).clone() else {
            return Ok(DevicePollResult { status: "expired".into(), login: None, interval: None });
        };
        if Instant::now() > until {
            *DEVICE.lock().unwrap_or_else(|p| p.into_inner()) = None;
            return Ok(DevicePollResult { status: "expired".into(), login: None, interval: None });
        }
        let r = |s: &str| DevicePollResult { status: s.into(), login: None, interval: None };
        match ghr::RestDeviceFlow::default().poll(&id, &code)? {
            DevicePoll::Pending => Ok(r("pending")),
            DevicePoll::SlowDown(i) => Ok(DevicePollResult { interval: Some(i), ..r("pending") }),
            DevicePoll::Token(t) => {
                *DEVICE.lock().unwrap_or_else(|p| p.into_inner()) = None;
                let login = login_of(&t)?;
                store_token(&t)?;
                Ok(DevicePollResult { status: "done".into(), login: Some(login), interval: None })
            }
            DevicePoll::Denied => Ok(r("denied")),
            DevicePoll::Expired => Ok(r("expired")),
            DevicePoll::Failed(m) => Err(CoreError::Invalid(m)),
        }
    })
    .await
}

#[tauri::command]
pub async fn gitsync_repos() -> CmdResult<Vec<RepoInfo>> {
    blocking(|| {
        let t = token().ok_or_else(|| CoreError::Invalid("connect GitHub first".into()))?;
        ghr::RestRepoApi::new(t).list_repos()
    })
    .await
}

fn with_running<T>(app: &AppHandle, f: impl FnOnce() -> CmdResult<T>) -> CmdResult<T> {
    if RUNNING.swap(true, Ordering::SeqCst) {
        return Err(CoreError::Busy("a GitHub sync is already running".into()));
    }
    let _ = app.emit("gitsync-status", Option::<GitSyncReport>::None);
    let r = f();
    RUNNING.store(false, Ordering::SeqCst);
    r
}

#[tauri::command]
pub async fn gitsync_setup(app: AppHandle, choice: SetupChoice) -> CmdResult<GitSyncReport> {
    let handle = app.clone();
    let report = blocking(move || {
        let vault = handle.state::<SlateState>().vault();
        let t = token();
        let api = t.clone().map(ghr::RestRepoApi::new);
        let login = t.as_deref().and_then(|t| login_of(t).ok());
        let setup = vault.git_setup_for(api.as_ref().map(|a| a as &dyn RepoApi), login, &choice)?;
        with_running(&handle, || vault.git_sync_setup(&setup, &ctx()))
    })
    .await;
    let _ = app.emit("gitsync-status", report.as_ref().ok());
    report
}

#[tauri::command(async)]
pub fn gitsync_status(state: State<'_, SlateState>) -> CmdResult<GitSyncStatus> {
    let mut st = state.vault().git_sync_status();
    st.running = RUNNING.load(Ordering::SeqCst);
    Ok(st)
}

fn run(app: &AppHandle) -> CmdResult<GitSyncReport> {
    let vault = app.state::<SlateState>().vault();
    let r = with_running(app, || vault.git_sync_once(&ctx()));
    let _ = app.emit("gitsync-status", r.as_ref().ok());
    r
}

#[tauri::command]
pub async fn gitsync_now(app: AppHandle) -> CmdResult<GitSyncReport> {
    blocking(move || run(&app)).await
}

/// Stop syncing; the files and `.git` stay.
#[tauri::command(async)]
pub fn gitsync_disconnect(app: AppHandle, state: State<'_, SlateState>) -> CmdResult<()> {
    state.vault().git_sync_disconnect()?;
    let _ = app.emit("gitsync-status", Option::<GitSyncReport>::None);
    Ok(())
}

#[tauri::command(async)]
pub fn gitsync_set_enabled(app: AppHandle, state: State<'_, SlateState>, enabled: bool) -> CmdResult<()> {
    state.vault().git_sync_set_enabled(enabled)?;
    let _ = app.emit("gitsync-status", Option::<GitSyncReport>::None);
    Ok(())
}

#[tauri::command(async)]
pub fn gitsync_dismiss(state: State<'_, SlateState>, path: String) -> CmdResult<()> {
    state.vault().git_sync_dismiss(&path)
}

/// Open a github.com page (the repository, the token form, the device page).
#[tauri::command]
pub fn gitsync_open(url: String) -> CmdResult<()> {
    if !url.starts_with("https://github.com/") {
        return Err(CoreError::Invalid("only github.com links are opened".into()));
    }
    std::process::Command::new("open").arg(&url).status().map(|_| ()).map_err(CoreError::Io)
}

/// Background: 2 min after the last change (when something is waiting),
/// every N minutes, retries with back-off after a failure.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let mut rx: Option<(std::path::PathBuf, tokio::sync::broadcast::Receiver<crate::core::vault::VaultEvent>)> = None;
        let mut last_change: Option<Instant> = None;
        let mut last_run: Option<Instant> = None;
        let started = Instant::now();
        let mut retry_at: Option<Instant> = None;
        let mut failures: u32 = 0;
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let vault = handle.state::<SlateState>().vault();
            if rx.as_ref().map(|(p, _)| p.as_path()) != Some(vault.root()) {
                rx = Some((vault.root().to_path_buf(), vault.subscribe()));
                last_run = None;
            }
            if let Some((_, r)) = rx.as_mut() {
                loop {
                    use crate::core::vault::VaultEvent as E;
                    match r.try_recv() {
                        Ok(E::Indexed { .. } | E::Removed { .. }) => last_change = Some(Instant::now()),
                        Ok(_) => {}
                        Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) => last_change = Some(Instant::now()),
                        Err(_) => break,
                    }
                }
            }
            let Some(cfg) = vault.git_sync_config().filter(|c| c.enabled) else { continue };
            if RUNNING.load(Ordering::SeqCst) || retry_at.is_some_and(|t| Instant::now() < t) {
                continue;
            }
            let due = match last_run {
                Some(t) => t.elapsed() >= Duration::from_secs(cfg.interval_minutes.max(1) * 60),
                None => started.elapsed() >= Duration::from_secs(20),
            } || retry_at.is_some();
            let idle = last_change.is_some_and(|t| t.elapsed() >= Duration::from_secs(cfg.idle_minutes.max(1) * 60));
            if !(due || idle) {
                continue;
            }
            last_change = None;
            last_run = Some(Instant::now());
            match run(&handle) {
                Ok(_) => {
                    retry_at = None;
                    failures = 0;
                }
                Err(e) => {
                    tracing::warn!("git sync: {e}");
                    failures += 1;
                    retry_at = Some(Instant::now() + Duration::from_secs((60u64 << failures.min(3)).min(10 * 60)));
                }
            }
        }
    });
}

/// On quit: commit and push (fast-forward only), at most 20 s.
pub fn on_exit(app: &AppHandle) {
    let vault = app.state::<SlateState>().vault();
    if vault.git_sync_config().is_none_or(|c| !c.enabled) || RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(vault.git_sync_on_quit(&ctx()));
    });
    match rx.recv_timeout(Duration::from_secs(25)) {
        Ok(Err(e)) => tracing::warn!("git sync on quit: {e}"),
        Err(_) => tracing::warn!("git sync on quit: timed out; the commit is kept and pushed on the next start"),
        Ok(Ok(())) => {}
    }
}
