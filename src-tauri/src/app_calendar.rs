//! Desktop side of the Google Calendar integration: Keychain, OAuth sign-in,
//! background sync loop, sync on demand, and the meeting-note task
//! extraction on save. A child module of `app` (uses its state).
//!
//! Refresh tokens live in the macOS Keychain, one entry per Google account
//! (service `dev.unboundslate.gcal`, account = e-mail); the optional OAuth
//! client secret under the account name `oauth-client-secret`. Set
//! `UNBOUNDSLATE_KEYCHAIN_SERVICE` to use another service name (tests,
//! a second profile).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::{CmdResult, SlateState};
use crate::core::gcal::google::{self, GoogleApi};
use crate::core::gcal::planning::BlockInput;
use crate::core::gcal::scheduler::Plan;
use crate::core::gcal::store::{parse_local, CalEvent};
use crate::core::gcal::{AccountConfig, CalError, CalSyncReport, CalendarApi, CalendarRef, QueuedOp, Target, WorkingHours};
use crate::core::index::NodeSummary;
use crate::core::vault::VaultEvent;
use crate::core::{CoreError, Vault};

const DEFAULT_SERVICE: &str = "dev.unboundslate.gcal";
const SECRET_ACCOUNT: &str = "oauth-client-secret";
/// Meeting notes are read for action items once they were not saved for this long.
const MEETING_IDLE: Duration = Duration::from_secs(15);

static SYNC_LOCK: Mutex<()> = Mutex::new(());
static LAST_REPORT: Mutex<Option<CalSyncReport>> = Mutex::new(None);
static SYNCING: Mutex<bool> = Mutex::new(false);
static ACCESS: Mutex<Option<HashMap<String, (String, Instant)>>> = Mutex::new(None);

fn service() -> String {
    std::env::var("UNBOUNDSLATE_KEYCHAIN_SERVICE").ok().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| DEFAULT_SERVICE.into())
}

fn entry(account: &str) -> CmdResult<keyring::Entry> {
    keyring::Entry::new(&service(), account).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))
}

fn secret_of(account: &str) -> Option<String> {
    entry(account).ok()?.get_password().ok().filter(|t| !t.is_empty())
}

fn now() -> chrono::NaiveDateTime {
    chrono::Local::now().naive_local()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| CoreError::Invalid(e.to_string()))?
}

/// A valid access token for an account (refreshed with the Keychain token).
fn access_token(client_id: &str, account: &str) -> Result<String, CalError> {
    {
        let cache = ACCESS.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((t, until)) = cache.as_ref().and_then(|c| c.get(account)) {
            if *until > Instant::now() {
                return Ok(t.clone());
            }
        }
    }
    let refresh = secret_of(account).ok_or_else(|| CalError::Unauthorized(format!("{account} is not signed in: connect it again under Calendar → Settings")))?;
    let tokens = google::refresh(client_id, secret_of(SECRET_ACCOUNT).as_deref(), &refresh)?;
    let life = Duration::from_secs(tokens.expires_in.unwrap_or(3600).saturating_sub(120));
    ACCESS.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new).insert(account.to_string(), (tokens.access_token.clone(), Instant::now() + life));
    Ok(tokens.access_token)
}

// ---------------------------------------------------------------------------
// Status and settings

#[derive(Debug, Clone, Serialize)]
pub struct AccountStatus {
    pub email: String,
    pub connected: bool,
    pub calendars: Vec<CalendarRef>,
    pub last_sync: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CalendarStatus {
    pub client_id: Option<String>,
    pub has_client_secret: bool,
    pub accounts: Vec<AccountStatus>,
    pub block_target: Option<Target>,
    pub working_hours: WorkingHours,
    pub buffer_minutes: u32,
    pub min_block_minutes: u32,
    pub max_block_minutes: u32,
    pub domains: std::collections::BTreeMap<String, String>,
    pub interval_minutes: u64,
    pub queue: Vec<QueuedOp>,
    pub last_report: Option<CalSyncReport>,
    pub syncing: bool,
    pub keychain_service: String,
}

fn status_of(vault: &Vault) -> CmdResult<CalendarStatus> {
    let cfg = vault.calendar_config()?;
    let state = vault.calendar_state()?;
    let accounts = cfg
        .accounts
        .iter()
        .map(|a| AccountStatus {
            email: a.email.clone(),
            connected: secret_of(&a.email).is_some(),
            calendars: a.calendars.clone(),
            last_sync: state
                .calendars
                .iter()
                .filter(|(k, _)| k.starts_with(&format!("{}|", a.email)))
                .filter_map(|(_, c)| c.last_sync.clone())
                .max(),
        })
        .collect();
    Ok(CalendarStatus {
        client_id: cfg.client_id.clone(),
        has_client_secret: secret_of(SECRET_ACCOUNT).is_some(),
        accounts,
        block_target: cfg.block_target.clone(),
        working_hours: cfg.working_hours.clone(),
        buffer_minutes: cfg.buffer_minutes,
        min_block_minutes: cfg.min_block_minutes,
        max_block_minutes: cfg.max_block_minutes,
        domains: cfg.domains.clone(),
        interval_minutes: cfg.interval_minutes,
        queue: vault.calendar_queue()?,
        last_report: LAST_REPORT.lock().unwrap_or_else(|p| p.into_inner()).clone(),
        syncing: *SYNCING.lock().unwrap_or_else(|p| p.into_inner()),
        keychain_service: service(),
    })
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_status(state: State<'_, SlateState>) -> CmdResult<CalendarStatus> {
    status_of(&state.vault())
}

#[derive(Debug, Clone, Deserialize)]
pub struct CalendarSettings {
    pub client_id: Option<String>,
    /// `None` keeps the stored secret, `""` removes it.
    pub client_secret: Option<String>,
    pub block_target: Option<Target>,
    pub working_hours: Option<WorkingHours>,
    pub buffer_minutes: Option<u32>,
    pub min_block_minutes: Option<u32>,
    pub max_block_minutes: Option<u32>,
    pub domains: Option<std::collections::BTreeMap<String, String>>,
    /// `account → calendar ids to sync`
    pub selected: Option<HashMap<String, Vec<String>>>,
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_save_settings(state: State<'_, SlateState>, settings: CalendarSettings) -> CmdResult<CalendarStatus> {
    let vault = state.vault();
    let mut cfg = vault.calendar_config()?;
    if let Some(id) = settings.client_id {
        cfg.client_id = Some(id.trim().to_string()).filter(|s| !s.is_empty());
    }
    if let Some(secret) = settings.client_secret {
        let e = entry(SECRET_ACCOUNT)?;
        if secret.trim().is_empty() {
            let _ = e.delete_credential();
        } else {
            e.set_password(secret.trim()).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))?;
        }
    }
    cfg.block_target = settings.block_target.or(cfg.block_target.take()).filter(|t| !t.account.is_empty());
    if let Some(w) = settings.working_hours {
        cfg.working_hours = w;
    }
    if let Some(b) = settings.buffer_minutes {
        cfg.buffer_minutes = b.min(120);
    }
    if let Some(b) = settings.min_block_minutes {
        cfg.min_block_minutes = b;
    }
    if let Some(b) = settings.max_block_minutes {
        cfg.max_block_minutes = b;
    }
    if let Some(d) = settings.domains {
        cfg.domains = d.into_iter().map(|(k, v)| (k.trim().trim_start_matches('@').to_lowercase(), v.trim().to_string())).filter(|(k, v)| !k.is_empty() && !v.is_empty()).collect();
    }
    if let Some(sel) = settings.selected {
        for a in cfg.accounts.iter_mut() {
            if let Some(ids) = sel.get(&a.email) {
                for c in a.calendars.iter_mut() {
                    c.selected = ids.contains(&c.id);
                }
            }
        }
    }
    vault.save_calendar_config(&cfg)?;
    status_of(&vault)
}

/// Sign in with Google in the browser (PKCE, loopback) and add the account.
#[tauri::command]
pub async fn calendar_connect(app: AppHandle) -> CmdResult<CalendarStatus> {
    let vault = app.state::<SlateState>().vault();
    let v2 = vault.clone();
    let status = blocking(move || {
        let vault = v2;
        let mut cfg = vault.calendar_config()?;
        let client_id = cfg.client_id.clone().ok_or_else(|| CoreError::Invalid("add your OAuth client ID first (Calendar → Settings)".into()))?;
        let secret = secret_of(SECRET_ACCOUNT);
        let tokens = google::authorize(&client_id, secret.as_deref(), None, Duration::from_secs(300), |url| {
            std::process::Command::new("open").arg(url).status().map(|_| ())
        })?;
        let refresh = tokens.refresh_token.clone().ok_or_else(|| {
            CoreError::Invalid("Google did not return a refresh token. Remove UnboundSlate at myaccount.google.com/permissions and connect again.".into())
        })?;
        let api = GoogleApi::new(tokens.access_token.clone());
        let email = api.account_email()?;
        let calendars = api.list_calendars()?;
        entry(&email)?.set_password(&refresh).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))?;
        ACCESS.lock().unwrap_or_else(|p| p.into_inner()).get_or_insert_with(HashMap::new).insert(email.clone(), (tokens.access_token, Instant::now() + Duration::from_secs(3000)));
        let refs: Vec<CalendarRef> = calendars
            .into_iter()
            .map(|c| CalendarRef { selected: c.primary, id: c.id, summary: c.summary, primary: c.primary, color: c.color, access_role: c.access_role })
            .collect();
        match cfg.accounts.iter_mut().find(|a| a.email.eq_ignore_ascii_case(&email)) {
            Some(a) => {
                // Keep the user's selection for calendars we knew.
                let old = std::mem::take(&mut a.calendars);
                a.calendars = refs.into_iter().map(|mut c| {
                    if let Some(o) = old.iter().find(|o| o.id == c.id) {
                        c.selected = o.selected;
                    }
                    c
                }).collect();
            }
            None => cfg.accounts.push(AccountConfig { email: email.clone(), calendars: refs }),
        }
        if cfg.block_target.is_none() {
            cfg.block_target = Some(Target { account: email, calendar: "primary".into() });
        }
        vault.save_calendar_config(&cfg)?;
        status_of(&vault)
    })
    .await?;
    kick(&app);
    Ok(status)
}

/// Forget an account: remove its Keychain entry and stop syncing it (notes stay).
#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_disconnect(state: State<'_, SlateState>, email: String) -> CmdResult<CalendarStatus> {
    let vault = state.vault();
    if let Ok(e) = entry(&email) {
        let _ = e.delete_credential();
    }
    if let Some(c) = ACCESS.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
        c.remove(&email);
    }
    let mut cfg = vault.calendar_config()?;
    cfg.accounts.retain(|a| !a.email.eq_ignore_ascii_case(&email));
    if cfg.block_target.as_ref().is_some_and(|t| t.account.eq_ignore_ascii_case(&email)) {
        cfg.block_target = None;
    }
    vault.save_calendar_config(&cfg)?;
    status_of(&vault)
}

// ---------------------------------------------------------------------------
// Sync

fn run_sync(app: &AppHandle) -> CmdResult<CalSyncReport> {
    let Ok(_guard) = SYNC_LOCK.try_lock() else {
        return Ok(LAST_REPORT.lock().unwrap_or_else(|p| p.into_inner()).clone().unwrap_or_default());
    };
    *SYNCING.lock().unwrap_or_else(|p| p.into_inner()) = true;
    let vault = app.state::<SlateState>().vault();
    let result = (|| {
        let cfg = vault.calendar_config()?;
        let mut report = CalSyncReport::default();
        let Some(client_id) = cfg.client_id.clone() else { return Ok(report) };
        for a in &cfg.accounts {
            if secret_of(&a.email).is_none() {
                report.errors.push(format!("{}: not signed in", a.email));
                continue;
            }
            let api: Box<dyn CalendarApi> = match access_token(&client_id, &a.email) {
                Ok(t) => Box::new(GoogleApi::new(t)),
                Err(CalError::Offline(_)) => {
                    report.offline = true;
                    report.queued = vault.refresh_calendar_queue(now())?.len();
                    continue;
                }
                Err(e) => {
                    report.errors.push(format!("{}: {e}", a.email));
                    continue;
                }
            };
            match vault.calendar_sync_account(api.as_ref(), &a.email, now()) {
                Ok(r) => report.merge(r),
                Err(e) => report.errors.push(format!("{}: {e}", a.email)),
            }
        }
        Ok(report)
    })();
    *SYNCING.lock().unwrap_or_else(|p| p.into_inner()) = false;
    if let Ok(r) = &result {
        *LAST_REPORT.lock().unwrap_or_else(|p| p.into_inner()) = Some(r.clone());
        let _ = app.emit("calendar-sync", r);
    }
    result
}

#[tauri::command]
pub async fn calendar_sync(app: AppHandle) -> CmdResult<CalSyncReport> {
    blocking(move || run_sync(&app)).await
}

/// Push local changes soon (after an edit), without blocking the UI.
fn kick(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = run_sync(&handle) {
            tracing::warn!("calendar sync: {e}");
        }
    });
}

fn after_local_change(app: &AppHandle, vault: &Vault) {
    let _ = vault.refresh_calendar_queue(now());
    let configured = vault.calendar_config().map(|c| c.client_id.is_some() && !c.accounts.is_empty()).unwrap_or(false);
    if configured {
        kick(app);
    }
}

// ---------------------------------------------------------------------------
// Events, blocks and plans

fn day(s: &str) -> CmdResult<chrono::NaiveDate> {
    chrono::NaiveDate::parse_from_str(s.get(..10).unwrap_or(s), "%Y-%m-%d").map_err(|e| CoreError::Invalid(format!("date `{s}`: {e}")))
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_events(state: State<'_, SlateState>, from: String, to: String) -> CmdResult<Vec<CalEvent>> {
    state.vault().calendar_events(day(&from)?, day(&to)?)
}

/// Drag a task into the calendar: a time block of its estimate.
#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_create_block(app: AppHandle, state: State<'_, SlateState>, task: String, start: String, minutes: Option<u32>) -> CmdResult<String> {
    let vault = state.vault();
    let cfg = vault.calendar_config()?;
    let at = parse_local(&start).ok_or_else(|| CoreError::Invalid(format!("start `{start}` must be YYYY-MM-DDTHH:MM")))?;
    let (path, _) = vault.create_time_block(&cfg, &task, at, minutes)?;
    after_local_change(&app, &vault);
    Ok(path)
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_move_event(app: AppHandle, state: State<'_, SlateState>, id: String, start: String, end: String) -> CmdResult<NodeSummary> {
    let vault = state.vault();
    let n = vault.move_event(&id, &start, &end)?;
    after_local_change(&app, &vault);
    Ok(n)
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_delete_event(app: AppHandle, state: State<'_, SlateState>, id: String) -> CmdResult<String> {
    let vault = state.vault();
    let trash = vault.delete_event(&id)?;
    after_local_change(&app, &vault);
    Ok(trash)
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_propose(state: State<'_, SlateState>, from: String, days: Option<u32>, client: Option<String>) -> CmdResult<Plan> {
    state.vault().propose_schedule(day(&from)?, days.unwrap_or(1), client.as_deref(), now())
}

#[derive(Debug, Clone, Serialize)]
pub struct AppliedPlan {
    pub paths: Vec<String>,
    /// Agent-log id: `undo_agent_action` (or `calendar_undo`) removes the blocks.
    pub action_id: Option<String>,
    pub summary: String,
}

/// Run a reviewed plan: write its blocks as one undoable action.
#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_apply_plan(app: AppHandle, state: State<'_, SlateState>, blocks: Vec<BlockInput>) -> CmdResult<AppliedPlan> {
    let vault = state.vault();
    let (paths, action) = crate::core::gcal::tools::apply_plan(&vault, &blocks, Some("Smart schedule"))?;
    after_local_change(&app, &vault);
    Ok(AppliedPlan { summary: action.as_ref().map(|a| a.summary.clone()).unwrap_or_default(), action_id: action.map(|a| a.id), paths })
}

/// Undo a plan (or any logged calendar action) and delete its events on Google.
#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_undo(app: AppHandle, state: State<'_, SlateState>, id: String) -> CmdResult<()> {
    let vault = state.vault();
    vault.undo_agent_action(&id, true)?;
    after_local_change(&app, &vault);
    Ok(())
}

#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_free_slots(state: State<'_, SlateState>, from: String, days: Option<u32>) -> CmdResult<Vec<crate::core::gcal::scheduler::Slot>> {
    state.vault().free_slots_between(day(&from)?, days.unwrap_or(1), now())
}

/// Open (or create) the meeting note of an event.
#[tauri::command(async)] // --- performance --- off the main thread
pub fn calendar_meeting_note(state: State<'_, SlateState>, event: String) -> CmdResult<NodeSummary> {
    Ok(state.vault().meeting_note_for(&event)?.0)
}

// ---------------------------------------------------------------------------
// Background work

/// Background sync every `interval_minutes` and the meeting-note watcher.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || loop {
        let minutes = handle.state::<SlateState>().vault().calendar_config().map(|c| c.interval_minutes.clamp(1, 120)).unwrap_or(5);
        std::thread::sleep(Duration::from_secs(minutes * 60));
        let ready = handle.state::<SlateState>().vault().calendar_config().map(|c| c.client_id.is_some() && !c.accounts.is_empty()).unwrap_or(false);
        if ready {
            if let Err(e) = run_sync(&handle) {
                tracing::warn!("calendar sync: {e}");
            }
        }
    });
    let handle = app.clone();
    std::thread::spawn(move || meeting_watcher(handle));
}

/// Turn `- [ ]` items of saved meeting notes into tasks, once the note was
/// left alone for a moment (so half-typed items do not become tasks).
fn meeting_watcher(app: AppHandle) {
    loop {
        let vault = app.state::<SlateState>().vault();
        let mut rx = vault.subscribe();
        let mut dirty: HashMap<String, Instant> = HashMap::new();
        loop {
            std::thread::sleep(Duration::from_millis(500));
            if !Arc::ptr_eq(&vault, &app.state::<SlateState>().vault()) {
                break; // the vault was switched
            }
            loop {
                match rx.try_recv() {
                    Ok(VaultEvent::Indexed { id, node_type, .. }) if node_type == "meeting" => {
                        dirty.insert(id, Instant::now());
                    }
                    Ok(_) => {}
                    Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) => {}
                    Err(_) => break,
                }
            }
            let due: Vec<String> = dirty.iter().filter(|(_, t)| t.elapsed() >= MEETING_IDLE).map(|(id, _)| id.clone()).collect();
            for id in due {
                dirty.remove(&id);
                match vault.sync_meeting_tasks(&id, now()) {
                    Ok(made) if !made.is_empty() => {
                        let _ = app.emit("meeting-tasks", &made);
                    }
                    Ok(_) => {}
                    Err(e) => tracing::warn!("meeting tasks for {id}: {e}"),
                }
            }
        }
    }
}
