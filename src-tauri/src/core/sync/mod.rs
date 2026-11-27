//! Multi-device sync with conflict-free merging and end-to-end encryption.
//!
//! The vault files stay the source of truth. Each device keeps, in
//! `.unboundslate/sync/`, the state of every file as of its last sync
//! (content hash, version vector, a short history of synced versions) and
//! an operation log. A sync:
//!
//! 1. scans the vault and turns every change since the last sync into a
//!    new version (offline changes simply wait here until the next sync),
//! 2. reads the encrypted manifests of all other devices from the backend,
//! 3. merges per file: a version vector that dominates wins outright;
//!    concurrent versions are merged three-way with the last common synced
//!    version as base (see [`merge`]); true conflicts keep both versions
//!    and are recorded so a person or an agent can resolve them,
//! 4. writes the result into the vault (removed files go to the vault
//!    trash), uploads new blobs and its own manifest.
//!
//! Each device writes only its own manifest and blobs are content
//! addressed, so plain folders, WebDAV, S3 and Git need no locking. The
//! backend sees only sealed blobs (see [`crypto`]).

pub mod backend;
pub mod crypto;
pub mod git;
pub mod merge;
pub mod s3;
pub mod secrets;
pub mod webdav;

#[cfg(test)]
mod testserver;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use self::backend::{BackendConfig, SyncBackend};
use self::crypto::{random_id, sha256_hex, KdfParams, SyncKey};
use self::secrets::{backend_account, key_account, SecretStore};
use super::error::{CoreError, CoreResult};
use super::vault::{Vault, META_DIR};

pub const FORMAT: u32 = 1;
pub const STORE_KEY: &str = "store.json";
pub const DEFAULT_INTERVAL_MINUTES: u64 = 5;
const HISTORY_KEEP: usize = 12;
const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
const CACHE_TEXT_BYTES: usize = 8 * 1024 * 1024;
const OPLOG_KEEP: usize = 4000;

/// One sync, setup or resolution at a time (manual, background, MCP).
static SYNC_LOCK: Mutex<()> = Mutex::new(());

fn lock() -> std::sync::MutexGuard<'static, ()> {
    SYNC_LOCK.lock().unwrap_or_else(|p| p.into_inner())
}

// --- data safety ---
fn lock_within(wait: std::time::Duration) -> CoreResult<std::sync::MutexGuard<'static, ()>> {
    let until = std::time::Instant::now() + wait;
    loop {
        match SYNC_LOCK.try_lock() {
            Ok(g) => return Ok(g),
            Err(std::sync::TryLockError::Poisoned(p)) => return Ok(p.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) if std::time::Instant::now() < until => std::thread::sleep(std::time::Duration::from_millis(20)),
            Err(std::sync::TryLockError::WouldBlock) => return Err(CoreError::Busy("a sync is running; try again in a moment".into())),
        }
    }
}

// ---------------------------------------------------------------------------
// Version vectors

/// Per-device edit counters of one file.
pub type Vv = BTreeMap<String, u64>;

/// `a` happened before or equals `b`.
pub fn vv_le(a: &Vv, b: &Vv) -> bool {
    a.iter().all(|(k, v)| b.get(k).copied().unwrap_or(0) >= *v)
}

fn vv_join(a: &Vv, b: &Vv) -> Vv {
    let mut out = a.clone();
    for (k, v) in b {
        let e = out.entry(k.clone()).or_insert(0);
        *e = (*e).max(*v);
    }
    out
}

fn vv_bump(vv: &Vv, me: &str) -> Vv {
    let mut out = vv.clone();
    *out.entry(me.to_string()).or_insert(0) += 1;
    out
}

// ---------------------------------------------------------------------------
// Data model

/// The synced state of one path (inside the encrypted manifest).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    /// Keyed content id; None = deleted (tombstone).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blob: Option<String>,
    #[serde(default)]
    pub size: u64,
    pub vv: Vv,
    /// When this version was made (ms since epoch); last writer wins for binaries.
    pub mtime: i64,
    pub device: String,
    #[serde(default)]
    pub device_name: String,
    /// Set on the tombstone of a file that was renamed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub renamed_to: Option<String>,
}

/// A device's view of the vault after its last sync (stored encrypted).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub format: u32,
    pub device: String,
    pub device_name: String,
    /// Increases with every sync; a lower number than seen before means
    /// the backend served an old copy (rollback) and is refused.
    pub seq: u64,
    pub at: String,
    pub entries: BTreeMap<String, Entry>,
    #[serde(default)]
    pub conflicts: Vec<ConflictRecord>,
    #[serde(default)]
    pub resolved: BTreeSet<String>,
}

/// Public header of a sync store (`store.json`): no secrets, no names.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoreHeader {
    pub format: u32,
    pub store_id: String,
    /// Present when the key is derived from a passphrase.
    #[serde(default)]
    pub kdf: Option<KdfParams>,
    pub key_check: String,
    pub created_at: String,
}

/// Machine-local sync settings of a vault (`.unboundslate/sync/config.json`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SyncConfig {
    pub store_id: String,
    pub backend: BackendConfig,
    pub device_name: String,
    #[serde(default = "default_interval")]
    pub interval_minutes: u64,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_interval() -> u64 {
    DEFAULT_INTERVAL_MINUTES
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HistoryItem {
    pub vv: Vv,
    pub blob: String,
}

/// What this device last synced for one path.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalFile {
    pub entry: Entry,
    /// Plain SHA-256 of the file on disk (local change detection only).
    #[serde(default)]
    pub sha: Option<String>,
    #[serde(default)]
    pub disk_size: u64,
    #[serde(default)]
    pub disk_mtime: i64,
    /// Earlier synced versions: bases for three-way merges.
    #[serde(default)]
    pub history: Vec<HistoryItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceInfo {
    pub name: String,
    pub last_seen: String,
    pub seq: u64,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct SyncState {
    pub store_id: String,
    pub device_id: String,
    pub device_name: String,
    pub seq: u64,
    pub files: BTreeMap<String, LocalFile>,
    /// Highest manifest number seen per device (rollback protection).
    pub seen: BTreeMap<String, u64>,
    pub devices: BTreeMap<String, DeviceInfo>,
    /// Open conflicts, detected here or by another device.
    pub conflicts: Vec<ConflictRecord>,
    pub resolved: BTreeSet<String>,
    pub last_sync: Option<String>,
    /// When the last successful sync scanned the vault (ms); files touched
    /// after it are always re-hashed (equal size and time is not enough).
    #[serde(default)]
    pub last_scan_ms: i64,
    pub last_attempt: Option<String>,
    pub last_error: Option<String>,
    pub last_report: Option<SyncReport>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictKind {
    /// Both devices changed the same lines, keys or fields of a text file.
    Content,
    /// Both devices changed a binary file (last writer in place, the other as a copy).
    Binary,
    /// One device deleted the file, the other changed it (the change is kept).
    DeleteEdit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Mine,
    Theirs,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConflictSide {
    pub device: String,
    pub device_name: String,
    /// The full version of this side (for content conflicts: the merge with
    /// this side winning every conflicting hunk). None = deleted.
    pub blob: Option<String>,
}

/// A conflict as recorded by the device that detected it ("mine" is that device's side).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConflictRecord {
    pub id: String,
    pub path: String,
    pub kind: ConflictKind,
    pub at: String,
    pub detected_by: String,
    pub mine: ConflictSide,
    pub theirs: ConflictSide,
    /// Which side is in the file now.
    pub in_place: Side,
    /// The other version as a file next to it (binary conflicts, keep both).
    #[serde(default)]
    pub copy_path: Option<String>,
    #[serde(default)]
    pub hunks: usize,
    #[serde(default)]
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct SyncReport {
    pub at: String,
    /// Local changes sent.
    pub uploaded: Vec<String>,
    /// Remote changes written into the vault.
    pub downloaded: Vec<String>,
    /// Files changed on both sides and merged.
    pub merged: Vec<String>,
    /// Files removed on another device (moved to the vault trash here).
    pub trashed: Vec<String>,
    /// Files with a new conflict.
    pub conflicts: Vec<String>,
    pub notes: Vec<String>,
    pub errors: Vec<String>,
    pub devices: usize,
}

// --- views for the UI and MCP ---

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeviceView {
    pub id: String,
    pub name: String,
    pub last_seen: Option<String>,
    pub this_device: bool,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct SyncStatus {
    pub configured: bool,
    pub enabled: bool,
    pub backend_kind: Option<String>,
    pub backend_label: Option<String>,
    pub backend: Option<BackendConfig>,
    pub store_id: Option<String>,
    pub device_id: Option<String>,
    pub device_name: Option<String>,
    pub last_sync: Option<String>,
    pub last_attempt: Option<String>,
    pub last_error: Option<String>,
    /// Local changes not yet synced (the offline queue).
    pub pending: usize,
    pub pending_paths: Vec<String>,
    pub conflicts: usize,
    pub files: usize,
    pub devices: Vec<DeviceView>,
    pub interval_minutes: u64,
    pub last_report: Option<SyncReport>,
    /// A sync is running right now (set by the app).
    #[serde(default)]
    pub running: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SideView {
    pub device_name: String,
    pub this_device: bool,
    pub deleted: bool,
}

/// A conflict oriented to this device: `mine` is this device's version
/// whenever this device is one of the two sides.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConflictView {
    pub id: String,
    pub path: String,
    pub kind: ConflictKind,
    pub at: String,
    pub detail: String,
    pub hunks: usize,
    pub mine: SideView,
    pub theirs: SideView,
    /// Which of the two is in the file now.
    pub in_place: Side,
    pub copy_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConflictVersions {
    pub id: String,
    pub path: String,
    pub binary: bool,
    pub mine: Option<String>,
    pub theirs: Option<String>,
    /// The file as it is now.
    pub current: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    Mine,
    Theirs,
    Both,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SetupMode {
    /// Create a new encrypted store (first device).
    Create,
    /// Join an existing store (every further device).
    Join,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SetupRequest {
    pub backend: BackendConfig,
    /// WebDAV password or S3 secret access key (goes to the Keychain).
    #[serde(default)]
    pub secret: Option<String>,
    pub mode: SetupMode,
    /// Derive the key from this passphrase (Create) or unlock with it (Join).
    #[serde(default)]
    pub passphrase: Option<String>,
    /// Join with the recovery key shown on the first device.
    #[serde(default)]
    pub recovery_key: Option<String>,
    #[serde(default)]
    pub device_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SetupResult {
    pub store_id: String,
    pub device_id: String,
    /// Shown once on the first device: the key to enter on the others.
    pub recovery_key: Option<String>,
}

// ---------------------------------------------------------------------------
// Blobs: fetch, verify, cache, upload

fn blob_key(id: &str) -> String {
    format!("blobs/{}/{id}", &id[..2.min(id.len())])
}

fn manifest_key(device: &str) -> String {
    format!("devices/{device}.json")
}

struct Blobs<'a> {
    dir: PathBuf,
    backend: &'a dyn SyncBackend,
    key: &'a SyncKey,
    mem: HashMap<String, Arc<Vec<u8>>>,
    /// Made on this device during this sync: to upload.
    fresh: BTreeSet<String>,
}

impl<'a> Blobs<'a> {
    fn add(&mut self, bytes: Vec<u8>) -> String {
        let id = self.key.blob_id(&bytes);
        self.cache_text(&id, &bytes);
        self.mem.insert(id.clone(), Arc::new(bytes));
        self.fresh.insert(id.clone());
        id
    }

    /// Bytes read from the vault that already have an id.
    fn known(&mut self, id: &str, bytes: Vec<u8>) {
        self.cache_text(id, &bytes);
        self.mem.insert(id.to_string(), Arc::new(bytes));
    }

    fn cache_text(&self, id: &str, bytes: &[u8]) {
        if bytes.len() <= CACHE_TEXT_BYTES && std::str::from_utf8(bytes).is_ok() {
            let path = self.dir.join(id);
            if !path.exists() {
                let _ = std::fs::create_dir_all(&self.dir);
                let _ = std::fs::write(path, bytes);
            }
        }
    }

    fn get(&mut self, id: &str) -> CoreResult<Arc<Vec<u8>>> {
        if let Some(b) = self.mem.get(id) {
            return Ok(b.clone());
        }
        if let Ok(b) = std::fs::read(self.dir.join(id)) {
            if self.key.blob_id(&b) == id {
                let b = Arc::new(b);
                self.mem.insert(id.into(), b.clone());
                return Ok(b);
            }
        }
        let sealed = self.backend.get(&blob_key(id))?.ok_or_else(|| CoreError::NotFound(format!("sync blob {}… on the backend", &id[..8.min(id.len())])))?;
        let plain = self.key.open(&format!("blob/{id}"), &sealed)?;
        if self.key.blob_id(&plain) != id {
            return Err(CoreError::Invalid(format!("sync blob {}… does not match its id (tampered)", &id[..8.min(id.len())])));
        }
        self.cache_text(id, &plain);
        let b = Arc::new(plain);
        self.mem.insert(id.into(), b.clone());
        Ok(b)
    }

    fn upload(&mut self, wanted: &BTreeSet<String>) -> CoreResult<()> {
        for id in self.fresh.intersection(wanted) {
            let key = blob_key(id);
            if self.backend.exists(&key)? {
                continue;
            }
            let bytes = self.mem.get(id).cloned().ok_or_else(|| CoreError::Invalid(format!("blob {id} vanished before upload")))?;
            self.backend.put(&key, &self.key.seal(&format!("blob/{id}"), &bytes))?;
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Merge candidates

#[derive(Debug, Clone)]
struct Cand {
    entry: Entry,
    /// Content when already loaded.
    content: Option<Arc<Vec<u8>>>,
}

impl Cand {
    fn of(entry: Entry) -> Self {
        Self { entry, content: None }
    }
}

struct RenameEdit {
    from: String,
    to: String,
    base: Option<String>,
    edited: Cand,
}

struct DiskFile {
    size: u64,
    mtime: i64,
}

fn mtime_ms(meta: &std::fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// `notes/plan (conflict MacBook Air 2026-11-25 0940).md`
pub fn conflict_copy_name(path: &str, device_name: &str, at: &str) -> String {
    let (dir, file) = match path.rsplit_once('/') {
        Some((d, f)) => (format!("{d}/"), f),
        None => (String::new(), path),
    };
    let lower = file.to_ascii_lowercase();
    let ext_len = [".canvas.json", ".annotations.json"]
        .iter()
        .find(|e| lower.ends_with(*e) && lower.len() > e.len())
        .map(|e| e.len())
        .or_else(|| file.rfind('.').filter(|&i| i > 0).map(|i| file.len() - i))
        .unwrap_or(0);
    let (stem, ext) = file.split_at(file.len() - ext_len);
    let device: String = device_name
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_') { c } else { '-' })
        .take(40)
        .collect::<String>()
        .trim()
        .to_string();
    let device = if device.is_empty() { "other device".into() } else { device };
    let stamp = if at.len() >= 16 { format!("{} {}", &at[..10], at[11..16].replace(':', "")) } else { at.to_string() };
    format!("{dir}{stem} (conflict {device} {stamp}){ext}")
}

// ---------------------------------------------------------------------------

impl Vault {
    fn sync_dir(&self) -> PathBuf {
        self.root().join(META_DIR).join("sync")
    }

    /// Local working clone of a Git backend.
    pub fn sync_git_dir(&self) -> PathBuf {
        self.sync_dir().join("git")
    }

    fn sync_objects(&self) -> PathBuf {
        self.sync_dir().join("objects")
    }

    pub fn sync_config(&self) -> CoreResult<Option<SyncConfig>> {
        match std::fs::read_to_string(self.sync_dir().join("config.json")) {
            Ok(t) => Ok(Some(serde_json::from_str(&t)?)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    pub fn save_sync_config(&self, cfg: &SyncConfig) -> CoreResult<()> {
        self.write_meta("config.json", &(serde_json::to_string_pretty(cfg)? + "\n"))
    }

    pub fn sync_state(&self) -> CoreResult<Option<SyncState>> {
        match std::fs::read_to_string(self.sync_dir().join("state.json")) {
            Ok(t) => Ok(Some(serde_json::from_str(&t)?)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn save_sync_state(&self, st: &SyncState) -> CoreResult<()> {
        self.write_meta("state.json", &serde_json::to_string(st)?)
    }

    fn write_meta(&self, name: &str, text: &str) -> CoreResult<()> {
        let dir = self.sync_dir();
        std::fs::create_dir_all(&dir)?;
        let tmp = crate::core::writelock::temp_path(&dir.join(name)); // --- data safety ---
        std::fs::write(&tmp, text)?;
        crate::core::platform::replace_file(tmp, dir.join(name))?; // --- windows ---
        Ok(())
    }

    fn append_oplog(&self, ops: &[serde_json::Value]) {
        if ops.is_empty() {
            return;
        }
        let path = self.sync_dir().join("oplog.jsonl");
        let _ = std::fs::create_dir_all(self.sync_dir());
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            for op in ops {
                let _ = writeln!(f, "{op}");
            }
        }
        if let Ok(text) = std::fs::read_to_string(&path) {
            let lines: Vec<&str> = text.lines().collect();
            if lines.len() > OPLOG_KEEP + OPLOG_KEEP / 4 {
                let _ = self.write_meta("oplog.jsonl", &(lines[lines.len() - OPLOG_KEEP..].join("\n") + "\n"));
            }
        }
    }

    /// Recent operations (newest last): local changes queued and synced, remote changes applied.
    pub fn sync_oplog(&self, limit: usize) -> Vec<serde_json::Value> {
        let text = std::fs::read_to_string(self.sync_dir().join("oplog.jsonl")).unwrap_or_default();
        let all: Vec<serde_json::Value> = text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
        all[all.len().saturating_sub(limit)..].to_vec()
    }

    /// Create a new encrypted store or join an existing one, store the key
    /// in `secrets` and write the vault's sync config.
    pub fn sync_setup(&self, backend: &dyn SyncBackend, req: &SetupRequest, secrets: &dyn SecretStore, kdf: Option<KdfParams>) -> CoreResult<SetupResult> {
        let _g = lock();
        backend.refresh()?;
        let existing: Option<StoreHeader> = match backend.get(STORE_KEY)? {
            Some(b) => Some(serde_json::from_slice(&b).map_err(|e| CoreError::Invalid(format!("store.json is not a sync store header: {e}")))?),
            None => None,
        };
        let passphrase = req.passphrase.as_deref().map(str::trim).filter(|p| !p.is_empty());
        let recovery = req.recovery_key.as_deref().map(str::trim).filter(|p| !p.is_empty());
        let (header, key, phrase) = match req.mode {
            SetupMode::Create => {
                if existing.is_some() {
                    return Err(CoreError::Invalid(
                        "this location already holds an UnboundSlate sync store; choose Join and enter its recovery key or passphrase".into(),
                    ));
                }
                let store_id = random_id(8);
                let (key, kdf) = match passphrase {
                    Some(p) => {
                        let kdf = kdf.unwrap_or_else(KdfParams::recommended);
                        (SyncKey::from_passphrase(p, &kdf)?, Some(kdf))
                    }
                    None => (SyncKey::generate(), None),
                };
                let header = StoreHeader { format: FORMAT, key_check: key.key_check(&store_id), store_id, kdf, created_at: now_iso() };
                backend.put(STORE_KEY, &serde_json::to_vec_pretty(&header)?)?;
                backend.flush()?;
                let phrase = key.recovery_phrase();
                (header, key, Some(phrase))
            }
            SetupMode::Join => {
                let header = existing.ok_or_else(|| CoreError::Invalid("there is no sync store at this location yet; create it on the first device".into()))?;
                if header.format > FORMAT {
                    return Err(CoreError::Invalid("this sync store was made by a newer UnboundSlate; update the app".into()));
                }
                let key = match (recovery, passphrase) {
                    (Some(r), _) => SyncKey::from_recovery_phrase(r)?,
                    (None, Some(p)) => {
                        let kdf = header.kdf.as_ref().ok_or_else(|| CoreError::Invalid("this store uses a recovery key, not a passphrase".into()))?;
                        SyncKey::from_passphrase(p, kdf)?
                    }
                    (None, None) => return Err(CoreError::Invalid("enter the recovery key or the passphrase of the store".into())),
                };
                if !key.verify(&header.store_id, &header.key_check) {
                    return Err(CoreError::Invalid("wrong recovery key or passphrase for this sync store".into()));
                }
                (header, key, None)
            }
        };
        secrets.set(&key_account(&header.store_id), &key.export())?;
        if let Some(s) = req.secret.as_deref().filter(|s| !s.is_empty()) {
            secrets.set(&backend_account(&header.store_id), s)?;
        }
        let device_name = req.device_name.clone().map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "This Mac".into());
        let prev_cfg = self.sync_config()?;
        let cfg = SyncConfig {
            store_id: header.store_id.clone(),
            backend: req.backend.clone(),
            device_name: device_name.clone(),
            interval_minutes: prev_cfg.as_ref().map_or(DEFAULT_INTERVAL_MINUTES, |c| c.interval_minutes),
            enabled: true,
        };
        self.save_sync_config(&cfg)?;
        let mut st = self.sync_state()?.filter(|s| s.store_id == header.store_id).unwrap_or_else(|| SyncState {
            store_id: header.store_id.clone(),
            device_id: random_id(6),
            ..Default::default()
        });
        st.device_name = device_name;
        self.save_sync_state(&st)?;
        Ok(SetupResult { store_id: header.store_id, device_id: st.device_id, recovery_key: phrase })
    }

    /// The store key from the Keychain.
    pub fn sync_key(&self, secrets: &dyn SecretStore) -> CoreResult<SyncKey> {
        let cfg = self.sync_config()?.ok_or_else(|| CoreError::Invalid("sync is not set up for this vault".into()))?;
        let stored = secrets
            .get(&key_account(&cfg.store_id))?
            .ok_or_else(|| CoreError::Invalid("the sync key is not in the Keychain on this Mac; join the store again with the recovery key".into()))?;
        SyncKey::import(&stored)
    }

    /// Build the configured backend with its secret from `secrets`.
    pub fn open_sync_backend(&self, secrets: &dyn SecretStore) -> CoreResult<Box<dyn SyncBackend>> {
        let cfg = self.sync_config()?.ok_or_else(|| CoreError::Invalid("sync is not set up for this vault".into()))?;
        let secret = if cfg.backend.needs_secret() { secrets.get(&backend_account(&cfg.store_id))? } else { None };
        backend::open_backend(&cfg.backend, secret, &self.sync_git_dir())
    }

    /// Turn sync off for this vault. Local files and the remote store stay;
    /// with `forget` the key and password are removed from the Keychain.
    pub fn disable_sync(&self, secrets: &dyn SecretStore, forget: bool) -> CoreResult<()> {
        let _g = lock();
        if let Some(mut cfg) = self.sync_config()? {
            if forget {
                secrets.delete(&key_account(&cfg.store_id))?;
                secrets.delete(&backend_account(&cfg.store_id))?;
                let dir = self.sync_dir();
                let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
                // Keep the old state (bases, conflict versions) instead of deleting it.
                if dir.join("config.json").exists() {
                    std::fs::rename(dir.join("config.json"), dir.join(format!("config.disabled-{stamp}.json")))?;
                }
                return Ok(());
            }
            cfg.enabled = false;
            self.save_sync_config(&cfg)?;
        }
        Ok(())
    }

    fn scan_for_sync(&self) -> CoreResult<BTreeMap<String, DiskFile>> {
        let mut out = BTreeMap::new();
        let walker = WalkDir::new(self.root()).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !self.is_ignored(e.path()));
        for e in walker.filter_map(Result::ok) {
            if !e.file_type().is_file() {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            if meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let rel = self.rel_path(e.path())?;
            out.insert(rel, DiskFile { size: meta.len(), mtime: mtime_ms(&meta) });
        }
        Ok(out)
    }

    /// Local changes since the last sync (paths), without network access.
    pub fn sync_pending(&self) -> CoreResult<Vec<String>> {
        let Some(st) = self.sync_state()? else { return Ok(vec![]) };
        let disk = self.scan_for_sync()?;
        let mut out = Vec::new();
        for (path, d) in &disk {
            match st.files.get(path) {
                Some(f) if f.entry.blob.is_some() && f.disk_size == d.size && f.disk_mtime == d.mtime && d.mtime < st.last_scan_ms - 2000 => {}
                Some(f) if f.entry.blob.is_some() => {
                    let sha = std::fs::read(self.abs_path(path)?).map(|b| sha256_hex(&b)).ok();
                    if sha != f.sha {
                        out.push(path.clone());
                    }
                }
                _ => out.push(path.clone()),
            }
        }
        for (path, f) in &st.files {
            if f.entry.blob.is_some() && !disk.contains_key(path) {
                out.push(path.clone());
            }
        }
        out.sort();
        Ok(out)
    }

    pub fn sync_status(&self) -> SyncStatus {
        let cfg = self.sync_config().ok().flatten();
        let st = self.sync_state().ok().flatten();
        let Some(cfg) = cfg else { return SyncStatus { interval_minutes: DEFAULT_INTERVAL_MINUTES, ..Default::default() } };
        let pending = self.sync_pending().unwrap_or_default();
        let st = st.unwrap_or_default();
        let mut devices = vec![DeviceView { id: st.device_id.clone(), name: cfg.device_name.clone(), last_seen: st.last_sync.clone(), this_device: true }];
        devices.extend(st.devices.iter().map(|(id, d)| DeviceView { id: id.clone(), name: d.name.clone(), last_seen: Some(d.last_seen.clone()), this_device: false }));
        let label = match &cfg.backend {
            BackendConfig::Folder { path } => format!("Folder {path}"),
            BackendConfig::Webdav { url, username } => format!("WebDAV {username} at {url}"),
            BackendConfig::S3 { endpoint, bucket, prefix, .. } => format!("S3 {bucket}{} at {endpoint}", if prefix.is_empty() { String::new() } else { format!("/{prefix}") }),
            BackendConfig::Git { url, branch } => format!("Git {url} ({branch})"),
        };
        SyncStatus {
            configured: true,
            enabled: cfg.enabled,
            backend_kind: Some(cfg.backend.kind().into()),
            backend_label: Some(label),
            backend: Some(cfg.backend.clone()),
            store_id: Some(cfg.store_id.clone()),
            device_id: Some(st.device_id.clone()),
            device_name: Some(cfg.device_name.clone()),
            last_sync: st.last_sync.clone(),
            last_attempt: st.last_attempt.clone(),
            last_error: st.last_error.clone(),
            pending: pending.len(),
            pending_paths: pending.into_iter().take(20).collect(),
            conflicts: st.conflicts.iter().filter(|c| !st.resolved.contains(&c.id)).count(),
            files: st.files.values().filter(|f| f.entry.blob.is_some()).count(),
            devices,
            interval_minutes: cfg.interval_minutes,
            last_report: st.last_report.clone(),
            running: false,
        }
    }

    /// Sync once. Errors are also recorded in the state (shown in the UI);
    /// local changes stay queued and go out with the next successful sync.
    pub fn sync_once(&self, backend: &dyn SyncBackend, key: &SyncKey) -> CoreResult<SyncReport> {
        let _g = lock();
        let mut report = SyncReport { at: now_iso(), ..Default::default() };
        let result = self.sync_inner(backend, key, &mut report);
        if let Ok(Some(mut st)) = self.sync_state() {
            st.last_attempt = Some(report.at.clone());
            match &result {
                Ok(()) => {
                    st.last_error = None;
                    st.last_report = Some(report.clone());
                }
                Err(e) => st.last_error = Some(e.to_string()),
            }
            let _ = self.save_sync_state(&st);
        }
        result.map(|_| report)
    }

    fn sync_inner(&self, backend: &dyn SyncBackend, key: &SyncKey, report: &mut SyncReport) -> CoreResult<()> {
        let cfg = self.sync_config()?.ok_or_else(|| CoreError::Invalid("sync is not set up for this vault".into()))?;
        let mut st = self.sync_state()?.ok_or_else(|| CoreError::Invalid("sync state is missing; set up sync again".into()))?;
        let me = st.device_id.clone();
        let me_name = cfg.device_name.clone();
        backend.refresh()?;
        let header: StoreHeader = match backend.get(STORE_KEY)? {
            Some(b) => serde_json::from_slice(&b)?,
            None => return Err(CoreError::Invalid(format!("no sync store found at {}", backend.label()))),
        };
        if header.store_id != cfg.store_id || !key.verify(&header.store_id, &header.key_check) {
            return Err(CoreError::Invalid("the key on this Mac does not open this sync store".into()));
        }
        let now = report.at.clone();
        let now_ms = chrono::Utc::now().timestamp_millis();
        let mut blobs = Blobs { dir: self.sync_objects(), backend, key, mem: HashMap::new(), fresh: BTreeSet::new() };
        let mut ops: Vec<serde_json::Value> = Vec::new();

        // 1. Local changes since the last sync.
        let scan_ms = chrono::Utc::now().timestamp_millis();
        let disk = self.scan_for_sync()?;
        let mut shas: HashMap<String, String> = HashMap::new();
        let mut local: BTreeMap<String, Cand> = BTreeMap::new();
        let mut created: Vec<String> = Vec::new();
        let mut gone: Vec<String> = Vec::new();
        for (path, d) in &disk {
            let prev = st.files.get(path).filter(|f| f.entry.blob.is_some());
            if let Some(f) = prev.filter(|f| f.disk_size == d.size && f.disk_mtime == d.mtime && d.mtime < st.last_scan_ms - 2000) {
                local.insert(path.clone(), Cand::of(f.entry.clone()));
                if let Some(s) = &f.sha {
                    shas.insert(path.clone(), s.clone());
                }
                continue;
            }
            let Ok(bytes) = std::fs::read(self.abs_path(path)?) else { continue };
            let sha = sha256_hex(&bytes);
            shas.insert(path.clone(), sha.clone());
            if let Some(f) = prev.filter(|f| f.sha.as_deref() == Some(sha.as_str())) {
                local.insert(path.clone(), Cand::of(f.entry.clone()));
                continue;
            }
            let id = key.blob_id(&bytes);
            let base_vv = st.files.get(path).map(|f| f.entry.vv.clone()).unwrap_or_default();
            let entry = Entry {
                blob: Some(id.clone()),
                size: bytes.len() as u64,
                vv: vv_bump(&base_vv, &me),
                mtime: d.mtime,
                device: me.clone(),
                device_name: me_name.clone(),
                renamed_to: None,
            };
            if prev.is_none() {
                created.push(path.clone());
            }
            ops.push(serde_json::json!({"at": now, "op": if prev.is_none() { "create" } else { "modify" }, "path": path, "origin": "local"}));
            blobs.known(&id, bytes.clone());
            blobs.fresh.insert(id.clone());
            report.uploaded.push(path.clone());
            local.insert(path.clone(), Cand { entry, content: Some(Arc::new(bytes)) });
        }
        for (path, f) in &st.files {
            if disk.contains_key(path) {
                continue;
            }
            if f.entry.blob.is_none() {
                local.insert(path.clone(), Cand::of(f.entry.clone()));
                continue;
            }
            let entry = Entry { blob: None, size: 0, vv: vv_bump(&f.entry.vv, &me), mtime: now_ms, device: me.clone(), device_name: me_name.clone(), renamed_to: None };
            gone.push(path.clone());
            local.insert(path.clone(), Cand::of(entry));
        }
        // A removed file whose content reappears under a new path was renamed.
        let mut used = BTreeSet::new();
        for g in &gone {
            let old = st.files.get(g).and_then(|f| f.entry.blob.clone());
            let target = created.iter().find(|c| !used.contains(*c) && local.get(*c).and_then(|x| x.entry.blob.clone()) == old).cloned();
            if let Some(t) = &target {
                used.insert(t.clone());
                if let Some(c) = local.get_mut(g) {
                    c.entry.renamed_to = Some(t.clone());
                }
                ops.push(serde_json::json!({"at": now, "op": "rename", "path": g, "to": t, "origin": "local"}));
            } else {
                ops.push(serde_json::json!({"at": now, "op": "delete", "path": g, "origin": "local"}));
            }
            report.uploaded.push(g.clone());
        }

        // 2. The other devices' manifests.
        let mut remotes: Vec<Manifest> = Vec::new();
        for k in backend.list("devices")? {
            let Some(dev) = k.strip_prefix("devices/").and_then(|n| n.strip_suffix(".json")) else { continue };
            if dev == me {
                continue;
            }
            let Some(sealed) = backend.get(&k)? else { continue };
            let m: Manifest = match key.open(&format!("manifest/{dev}"), &sealed).and_then(|p| Ok(serde_json::from_slice(&p)?)) {
                Ok(m) => m,
                Err(e) => {
                    report.errors.push(format!("device {dev}: {e}"));
                    continue;
                }
            };
            if m.device != dev || m.format > FORMAT {
                report.errors.push(format!("device {dev}: manifest refused (wrong device or newer format)"));
                continue;
            }
            if m.seq < st.seen.get(dev).copied().unwrap_or(0) {
                report.errors.push(format!("{}: the backend served an older manifest than before (rollback refused)", m.device_name));
                continue;
            }
            remotes.push(m);
        }
        report.devices = remotes.len() + 1;

        // 3. Merge per path.
        let mut paths: BTreeSet<String> = local.keys().cloned().collect();
        for m in &remotes {
            paths.extend(m.entries.keys().cloned());
        }
        let mut finals: BTreeMap<String, Cand> = BTreeMap::new();
        let mut renames: Vec<RenameEdit> = Vec::new();
        let mut copies: Vec<(String, Cand)> = Vec::new();
        let mut new_conflicts: Vec<ConflictRecord> = Vec::new();
        for path in &paths {
            let mut cur = local.get(path).cloned();
            for m in &remotes {
                let Some(r) = m.entries.get(path) else { continue };
                let r = Cand::of(r.clone());
                cur = Some(match cur {
                    None => r,
                    Some(c) => {
                        let mut ctx = MergeCtx { vault: self, st: &st, me: &me, now: &now, blobs: &mut blobs, report, renames: &mut renames, copies: &mut copies, conflicts: &mut new_conflicts };
                        ctx.merge(path, c, r)?
                    }
                });
            }
            if let Some(c) = cur {
                finals.insert(path.clone(), c);
            }
        }
        // An edit of a file another device renamed follows the rename.
        for re in renames {
            let target = finals.get(&re.to).cloned().filter(|t| t.entry.blob.is_some());
            let edited = self.cand_bytes(&re.edited, &mut blobs)?;
            match target {
                Some(t) => {
                    let tb = self.cand_bytes(&t, &mut blobs)?;
                    let base = re.base.as_deref().and_then(|b| blobs.get(b).ok());
                    let merged = merge::merge_file(&re.to, base.as_deref().map(|v| v.as_slice()), &edited, &tb);
                    let bytes = merged.as_ref().map(|m| m.mine.clone()).unwrap_or_else(|| edited.to_vec());
                    let id = blobs.add(bytes.clone());
                    let vv = vv_bump(&vv_join(&t.entry.vv, &re.edited.entry.vv), &me);
                    report.notes.push(format!("{} was renamed to {}; the edit made meanwhile moved with it", re.from, re.to));
                    // --- data safety --- a conflicting (or base-less) merge keeps the
                    // other version as a conflict instead of dropping it.
                    let hunks = merged.as_ref().map_or(1, |m| m.conflicts);
                    if hunks > 0 {
                        let theirs_bytes = merged.as_ref().map(|m| m.theirs.clone()).unwrap_or_else(|| tb.to_vec());
                        let tid = blobs.add(theirs_bytes);
                        report.conflicts.push(re.to.clone());
                        new_conflicts.push(ConflictRecord {
                            id: format!("conf-{}", random_id(5)),
                            path: re.to.clone(),
                            kind: ConflictKind::Content,
                            at: now.clone(),
                            detected_by: me.clone(),
                            mine: ConflictSide { device: re.edited.entry.device.clone(), device_name: re.edited.entry.device_name.clone(), blob: Some(id.clone()) },
                            theirs: ConflictSide { device: t.entry.device.clone(), device_name: t.entry.device_name.clone(), blob: Some(tid) },
                            in_place: Side::Mine,
                            copy_path: None,
                            hunks,
                            detail: format!("{} was renamed to {} and edited on both sides; the moved edit is in the file", re.from, re.to),
                        });
                    } else {
                        report.merged.push(re.to.clone());
                    }
                    let entry = Entry { blob: Some(id), size: bytes.len() as u64, vv, mtime: now_ms, device: me.clone(), device_name: me_name.clone(), renamed_to: None };
                    finals.insert(re.to.clone(), Cand { entry, content: Some(Arc::new(bytes)) });
                }
                None => {
                    // The renamed file is gone too: keep the edit where it was.
                    let mut e = re.edited.entry.clone();
                    e.vv = vv_bump(&vv_join(&e.vv, &finals.get(&re.from).map(|f| f.entry.vv.clone()).unwrap_or_default()), &me);
                    finals.insert(re.from.clone(), Cand { entry: e, content: Some(edited) });
                }
            }
        }
        for (p, c) in copies {
            finals.insert(p, c);
        }

        // 4. Write the result into the vault. Files changed on disk while we
        // merged are left alone; the next sync picks them up.
        let mut skipped: BTreeSet<String> = BTreeSet::new();
        for (path, fin) in &finals {
            let on_disk = disk.contains_key(path);
            let disk_blob = if on_disk { local.get(path).and_then(|c| c.entry.blob.clone()) } else { None };
            if fin.entry.blob == disk_blob {
                continue;
            }
            // --- data safety --- fetch first (may download), then check and
            // write under the vault write lock, so an editor save or agent
            // write cannot slip in between the check and the write.
            let fetched = match &fin.entry.blob {
                Some(id) => Some(match &fin.content {
                    Some(b) => b.clone(),
                    None => blobs.get(id)?,
                }),
                None => None,
            };
            let _write = self.write_lock()?;
            let abs = self.abs_path(path)?;
            let still = std::fs::metadata(&abs).ok().map(|m| (m.len(), mtime_ms(&m)));
            let scanned = disk.get(path).map(|d| (d.size, d.mtime));
            if still != scanned {
                skipped.insert(path.clone());
                continue;
            }
            match &fin.entry.blob {
                None => {
                    if on_disk {
                        self.trash_file(path)?;
                        report.trashed.push(path.clone());
                        ops.push(serde_json::json!({"at": now, "op": "trash", "path": path, "origin": fin.entry.device_name}));
                    }
                }
                Some(_) => {
                    let bytes = fetched.clone().expect("fetched above");
                    self.write_synced(path, &bytes)?;
                    shas.insert(path.clone(), sha256_hex(&bytes));
                    if !report.merged.contains(path) && !report.conflicts.contains(path) {
                        report.downloaded.push(path.clone());
                    }
                    ops.push(serde_json::json!({"at": now, "op": "write", "path": path, "origin": fin.entry.device_name}));
                }
            }
        }
        for p in &skipped {
            match st.files.get(p) {
                Some(f) => {
                    finals.insert(p.clone(), Cand::of(f.entry.clone()));
                }
                None => {
                    finals.remove(p);
                }
            }
        }

        // 5. Upload new blobs (including both sides of new conflicts), then the manifest.
        let mut wanted: BTreeSet<String> = finals.values().filter_map(|c| c.entry.blob.clone()).collect();
        for c in &new_conflicts {
            wanted.extend(c.mine.blob.clone());
            wanted.extend(c.theirs.blob.clone());
        }
        blobs.upload(&wanted)?;
        st.conflicts.extend(new_conflicts);
        for m in &remotes {
            st.resolved.extend(m.resolved.iter().cloned());
            for c in &m.conflicts {
                if !st.conflicts.iter().any(|x| x.id == c.id) {
                    st.conflicts.push(c.clone());
                }
            }
        }
        let resolved = st.resolved.clone();
        st.conflicts.retain(|c| !resolved.contains(&c.id));
        // Keep both sides of every open conflict on this Mac (resolution works offline).
        for c in st.conflicts.clone() {
            for b in [&c.mine.blob, &c.theirs.blob].into_iter().flatten() {
                if merge::kind_of(&c.path) != merge::MergeKind::Binary {
                    if let Err(e) = blobs.get(b) {
                        report.errors.push(format!("conflict on {}: {e}", c.path));
                    }
                }
            }
        }
        st.seq += 1;
        let manifest = Manifest {
            format: FORMAT,
            device: me.clone(),
            device_name: me_name.clone(),
            seq: st.seq,
            at: now.clone(),
            entries: finals.iter().map(|(p, c)| (p.clone(), c.entry.clone())).collect(),
            conflicts: st.conflicts.iter().filter(|c| c.detected_by == me).cloned().collect(),
            resolved: st.resolved.clone(),
        };
        backend.put(&manifest_key(&me), &key.seal(&format!("manifest/{me}"), &serde_json::to_vec(&manifest)?))?;
        backend.flush()?;

        // 6. Remember what was synced.
        let mut files = BTreeMap::new();
        for (path, fin) in finals {
            let mut history = st.files.get(&path).map(|f| f.history.clone()).unwrap_or_default();
            if skipped.contains(&path) {
                if let Some(f) = st.files.get(&path) {
                    files.insert(path, f.clone());
                }
                continue;
            }
            if let Some(b) = &fin.entry.blob {
                if history.last().map(|h| &h.blob) != Some(b) {
                    history.push(HistoryItem { vv: fin.entry.vv.clone(), blob: b.clone() });
                }
                if history.len() > HISTORY_KEEP {
                    history.drain(..history.len() - HISTORY_KEEP);
                }
            }
            let (disk_size, disk_mtime) = if fin.entry.blob.is_some() {
                std::fs::metadata(self.abs_path(&path)?).map(|m| (m.len(), mtime_ms(&m))).unwrap_or((0, 0))
            } else {
                (0, 0)
            };
            let sha = if fin.entry.blob.is_some() { shas.get(&path).cloned() } else { None };
            files.insert(path, LocalFile { entry: fin.entry, sha, disk_size, disk_mtime, history });
        }
        st.files = files;
        for m in &remotes {
            st.seen.insert(m.device.clone(), m.seq);
            st.devices.insert(m.device.clone(), DeviceInfo { name: m.device_name.clone(), last_seen: m.at.clone(), seq: m.seq });
        }
        st.device_name = me_name;
        st.last_sync = Some(now);
        st.last_scan_ms = scan_ms;
        self.save_sync_state(&st)?;
        self.append_oplog(&ops);
        self.prune_sync_cache(&st);
        Ok(())
    }

    /// Drop cached versions no longer needed as merge bases or conflict sides.
    fn prune_sync_cache(&self, st: &SyncState) {
        let mut keep: BTreeSet<&str> = BTreeSet::new();
        for f in st.files.values() {
            keep.extend(f.history.iter().map(|h| h.blob.as_str()));
        }
        for c in &st.conflicts {
            keep.extend(c.mine.blob.as_deref());
            keep.extend(c.theirs.blob.as_deref());
        }
        let Ok(rd) = std::fs::read_dir(self.sync_objects()) else { return };
        for e in rd.filter_map(Result::ok) {
            let name = e.file_name().to_string_lossy().to_string();
            if !keep.contains(name.as_str()) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }

    /// Content of a merge candidate: loaded, from the vault, or from the backend.
    fn cand_bytes(&self, c: &Cand, blobs: &mut Blobs) -> CoreResult<Arc<Vec<u8>>> {
        if let Some(b) = &c.content {
            return Ok(b.clone());
        }
        let id = c.entry.blob.as_deref().ok_or_else(|| CoreError::Invalid("no content for a deleted file".into()))?;
        blobs.get(id)
    }

    /// Write synced bytes into the vault (text through the journaled writer).
    fn write_synced(&self, path: &str, bytes: &[u8]) -> CoreResult<()> {
        let abs = match std::str::from_utf8(bytes) {
            Ok(text) => self.write_file(path, text)?,
            Err(_) => {
                // --- data safety --- locked, contained, unique temp file
                let _write = self.write_lock()?;
                let abs = self.writable_path(path)?;
                if let Some(parent) = abs.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                crate::core::writelock::atomic_write(&abs, bytes)?;
                abs
            }
        };
        if let Err(e) = self.index_file(&abs) {
            tracing::warn!("sync: indexing {path}: {e}");
        }
        Ok(())
    }

    fn side_view(&self, me: &str, s: &ConflictSide) -> SideView {
        SideView { device_name: s.device_name.clone(), this_device: s.device == me, deleted: s.blob.is_none() }
    }

    fn conflict_view(&self, me: &str, c: &ConflictRecord) -> ConflictView {
        let flip = c.theirs.device == me && c.mine.device != me;
        let (mine, theirs) = if flip { (&c.theirs, &c.mine) } else { (&c.mine, &c.theirs) };
        let in_place = match (c.in_place, flip) {
            (Side::Mine, false) | (Side::Theirs, true) => Side::Mine,
            _ => Side::Theirs,
        };
        ConflictView {
            id: c.id.clone(),
            path: c.path.clone(),
            kind: c.kind,
            at: c.at.clone(),
            detail: c.detail.clone(),
            hunks: c.hunks,
            mine: self.side_view(me, mine),
            theirs: self.side_view(me, theirs),
            in_place,
            copy_path: c.copy_path.clone(),
        }
    }

    /// Open conflicts, oldest first.
    pub fn sync_conflicts(&self) -> Vec<ConflictView> {
        let Some(st) = self.sync_state().ok().flatten() else { return vec![] };
        st.conflicts.iter().filter(|c| !st.resolved.contains(&c.id)).map(|c| self.conflict_view(&st.device_id, c)).collect()
    }

    fn cached(&self, id: &str) -> Option<Vec<u8>> {
        std::fs::read(self.sync_objects().join(id)).ok()
    }

    fn find_conflict(&self, id: &str) -> CoreResult<(SyncState, ConflictRecord, bool)> {
        let st = self.sync_state()?.ok_or_else(|| CoreError::Invalid("sync is not set up for this vault".into()))?;
        let c = st
            .conflicts
            .iter()
            .find(|c| c.id == id && !st.resolved.contains(&c.id))
            .cloned()
            .ok_or_else(|| CoreError::NotFound(format!("open sync conflict `{id}`")))?;
        let flip = c.theirs.device == st.device_id && c.mine.device != st.device_id;
        Ok((st, c, flip))
    }

    /// Bytes of one side of a conflict (cache, or the copy file for binaries).
    fn side_bytes(&self, c: &ConflictRecord, side: Side) -> CoreResult<Option<Vec<u8>>> {
        let s = if side == Side::Mine { &c.mine } else { &c.theirs };
        let Some(id) = &s.blob else { return Ok(None) };
        if let Some(b) = self.cached(id) {
            return Ok(Some(b));
        }
        let file = if side == c.in_place { Some(c.path.clone()) } else { c.copy_path.clone() };
        if let Some(f) = file {
            if let Ok(b) = std::fs::read(self.abs_path(&f)?) {
                return Ok(Some(b));
            }
        }
        Err(CoreError::Invalid(format!("the {} version of {} is not on this Mac yet; sync first", if side == Side::Mine { "local" } else { "other" }, c.path)))
    }

    /// Both versions of a conflict as text ("open both").
    pub fn sync_conflict_versions(&self, id: &str) -> CoreResult<ConflictVersions> {
        let (_, c, flip) = self.find_conflict(id)?;
        let text = |b: Option<Vec<u8>>| b.and_then(|b| String::from_utf8(b).ok());
        let (m, t) = if flip { (Side::Theirs, Side::Mine) } else { (Side::Mine, Side::Theirs) };
        let binary = merge::kind_of(&c.path) == merge::MergeKind::Binary || c.kind == ConflictKind::Binary;
        Ok(ConflictVersions {
            id: c.id.clone(),
            path: c.path.clone(),
            binary,
            mine: if binary { None } else { text(self.side_bytes(&c, m).unwrap_or(None)) },
            theirs: if binary { None } else { text(self.side_bytes(&c, t).unwrap_or(None)) },
            current: if binary { None } else { std::fs::read_to_string(self.abs_path(&c.path)?).ok() },
        })
    }

    /// Resolve a conflict. `choice` is relative to this device. Later edits
    /// to the file are kept (the chosen version is merged onto them).
    /// Returns the conflict and a one-line summary (for the agent log).
    pub fn resolve_sync_conflict(&self, id: &str, choice: Choice) -> CoreResult<(ConflictView, String)> {
        // --- data safety --- called under the vault write lock (agent tool),
        // while a running sync holds SYNC_LOCK and may wait for the write
        // lock: wait for the sync lock with a limit instead of forever.
        let _g = lock_within(std::time::Duration::from_secs(10))?;
        let (mut st, c, flip) = self.find_conflict(id)?;
        let exists = |p: &str| self.abs_path(p).map(|a| a.is_file()).unwrap_or(false);
        let pick = match (choice, flip) {
            (Choice::Mine, false) | (Choice::Theirs, true) => Some(Side::Mine),
            (Choice::Theirs, false) | (Choice::Mine, true) => Some(Side::Theirs),
            (Choice::Both, _) => None,
        };
        let summary;
        match pick {
            Some(side) => {
                if side != c.in_place {
                    match self.side_bytes(&c, side)? {
                        None => {
                            if exists(&c.path) {
                                self.trash_file(&c.path)?;
                            }
                        }
                        Some(desired) => {
                            let current = std::fs::read(self.abs_path(&c.path)?).ok();
                            let in_place = self.side_bytes(&c, c.in_place).ok().flatten();
                            let out = match (&current, &in_place) {
                                (Some(cur), Some(ip)) if cur != ip => merge::merge_file(&c.path, Some(ip), &desired, cur).map(|m| m.mine).unwrap_or(desired),
                                _ => desired,
                            };
                            self.write_synced(&c.path, &out)?;
                        }
                    }
                }
                if let Some(cp) = c.copy_path.as_deref().filter(|p| exists(p)) {
                    self.trash_file(cp)?;
                }
                let who = if side == Side::Mine { &c.mine } else { &c.theirs };
                summary = format!("Resolved the sync conflict on {}: kept the version from {}", c.path, who.device_name);
            }
            None => {
                let other = if c.in_place == Side::Mine { Side::Theirs } else { Side::Mine };
                let mut copy = c.copy_path.clone().filter(|p| exists(p));
                if copy.is_none() {
                    if let Some(bytes) = self.side_bytes(&c, other)? {
                        let s = if other == Side::Mine { &c.mine } else { &c.theirs };
                        let mut name = conflict_copy_name(&c.path, &s.device_name, &c.at);
                        let mut n = 2;
                        while exists(&name) {
                            name = conflict_copy_name(&c.path, &format!("{} {n}", s.device_name), &c.at);
                            n += 1;
                        }
                        self.write_synced(&name, &bytes)?;
                        copy = Some(name);
                    }
                }
                summary = match copy {
                    Some(p) => format!("Resolved the sync conflict on {}: kept both, the other version is {p}", c.path),
                    None => format!("Resolved the sync conflict on {}: kept the file", c.path),
                };
            }
        }
        st.resolved.insert(c.id.clone());
        st.conflicts.retain(|x| x.id != c.id);
        self.save_sync_state(&st)?;
        self.append_oplog(&[serde_json::json!({"at": now_iso(), "op": "resolve", "path": c.path, "conflict": c.id, "choice": choice})]);
        Ok((self.conflict_view(&st.device_id, &c), summary))
    }
}

/// One concurrent merge with everything it may touch.
struct MergeCtx<'v, 'b, 'r> {
    vault: &'v Vault,
    st: &'r SyncState,
    me: &'r str,
    now: &'r str,
    blobs: &'r mut Blobs<'b>,
    report: &'r mut SyncReport,
    renames: &'r mut Vec<RenameEdit>,
    copies: &'r mut Vec<(String, Cand)>,
    conflicts: &'r mut Vec<ConflictRecord>,
}

impl MergeCtx<'_, '_, '_> {
    /// The newest synced version both `a` and `b` descend from.
    fn base(&self, path: &str, a: &Vv, b: &Vv) -> Option<String> {
        let f = self.st.files.get(path)?;
        f.history
            .iter()
            .chain(f.entry.blob.as_ref().map(|_| HistoryItem { vv: f.entry.vv.clone(), blob: f.entry.blob.clone().unwrap_or_default() }).as_ref())
            .filter(|h| vv_le(&h.vv, a) && vv_le(&h.vv, b))
            .max_by_key(|h| h.vv.values().sum::<u64>())
            .map(|h| h.blob.clone())
    }

    fn side(c: &Cand) -> ConflictSide {
        ConflictSide { device: c.entry.device.clone(), device_name: c.entry.device_name.clone(), blob: c.entry.blob.clone() }
    }

    #[allow(clippy::too_many_arguments)]
    fn record(&mut self, path: &str, kind: ConflictKind, mine: ConflictSide, theirs: ConflictSide, in_place: Side, copy_path: Option<String>, hunks: usize, detail: String) {
        self.report.conflicts.push(path.to_string());
        self.conflicts.push(ConflictRecord {
            id: format!("conf-{}", random_id(5)),
            path: path.to_string(),
            kind,
            at: self.now.to_string(),
            detected_by: self.me.to_string(),
            mine,
            theirs,
            in_place,
            copy_path,
            hunks,
            detail,
        });
    }

    fn merge(&mut self, path: &str, cur: Cand, r: Cand) -> CoreResult<Cand> {
        if vv_le(&r.entry.vv, &cur.entry.vv) {
            return Ok(cur);
        }
        if vv_le(&cur.entry.vv, &r.entry.vv) {
            return Ok(r);
        }
        let vv = vv_bump(&vv_join(&cur.entry.vv, &r.entry.vv), self.me);
        let me_name = self.st.device_name.clone();
        let fresh = |blob: Option<String>, size: u64, renamed_to: Option<String>| Entry {
            blob,
            size,
            vv: vv.clone(),
            mtime: chrono::Utc::now().timestamp_millis(),
            device: self.me.to_string(),
            device_name: me_name.clone(),
            renamed_to,
        };
        match (cur.entry.blob.clone(), r.entry.blob.clone()) {
            (None, None) => Ok(Cand::of(fresh(None, 0, cur.entry.renamed_to.clone().or(r.entry.renamed_to.clone())))),
            (Some(a), Some(b)) if a == b => {
                let mut e = cur.entry.clone();
                e.vv = vv.clone();
                Ok(Cand { entry: e, content: cur.content })
            }
            (Some(_), None) | (None, Some(_)) => {
                let cur_edited = cur.entry.blob.is_some();
                let (edited, deleted) = if cur_edited { (&cur, &r) } else { (&r, &cur) };
                if let Some(to) = deleted.entry.renamed_to.clone() {
                    let base = self.base(path, &cur.entry.vv, &r.entry.vv);
                    self.renames.push(RenameEdit { from: path.to_string(), to: to.clone(), base, edited: edited.clone() });
                    return Ok(Cand::of(fresh(None, 0, Some(to))));
                }
                let detail = format!("deleted on {}, changed on {}; the changed version was kept", deleted.entry.device_name, edited.entry.device_name);
                self.report.notes.push(format!("{path}: {detail}"));
                self.record(path, ConflictKind::DeleteEdit, Self::side(&cur), Self::side(&r), if cur_edited { Side::Mine } else { Side::Theirs }, None, 0, detail);
                let mut e = edited.entry.clone();
                e.vv = vv.clone();
                Ok(Cand { entry: e, content: edited.content.clone() })
            }
            (Some(_), Some(_)) => {
                let base_id = self.base(path, &cur.entry.vv, &r.entry.vv);
                let base = match &base_id {
                    Some(b) => self.blobs.get(b).ok(),
                    None => None,
                };
                let mine = self.vault.cand_bytes(&cur, self.blobs)?;
                let theirs = self.vault.cand_bytes(&r, self.blobs)?;
                match merge::merge_file(path, base.as_deref().map(|v| v.as_slice()), &mine, &theirs) {
                    Some(m) => {
                        for n in &m.notes {
                            self.report.notes.push(format!("{path}: {n}"));
                        }
                        let id = self.blobs.add(m.mine.clone());
                        if m.conflicts > 0 {
                            let tid = self.blobs.add(m.theirs.clone());
                            let detail = format!(
                                "{} place{} changed on both {} and {}; {}'s version is in the file",
                                m.conflicts,
                                if m.conflicts == 1 { "" } else { "s" },
                                cur.entry.device_name,
                                r.entry.device_name,
                                cur.entry.device_name
                            );
                            let mut ms = Self::side(&cur);
                            ms.blob = Some(id.clone());
                            let mut ts = Self::side(&r);
                            ts.blob = Some(tid);
                            self.record(path, ConflictKind::Content, ms, ts, Side::Mine, None, m.conflicts, detail);
                        } else {
                            self.report.merged.push(path.to_string());
                        }
                        Ok(Cand { entry: fresh(Some(id), m.mine.len() as u64, None), content: Some(Arc::new(m.mine)) })
                    }
                    None => {
                        // Binary: last writer wins in place, the other is kept next to it.
                        let cur_wins = (cur.entry.mtime, &cur.entry.device) >= (r.entry.mtime, &r.entry.device);
                        let (win, lose) = if cur_wins { (&cur, &r) } else { (&r, &cur) };
                        let lose_bytes = if cur_wins { theirs.clone() } else { mine.clone() };
                        let copy = conflict_copy_name(path, &lose.entry.device_name, self.now);
                        let copy_entry = Entry {
                            blob: lose.entry.blob.clone(),
                            size: lose_bytes.len() as u64,
                            vv: vv_bump(&Vv::new(), self.me),
                            mtime: lose.entry.mtime,
                            device: self.me.to_string(),
                            device_name: me_name.clone(),
                            renamed_to: None,
                        };
                        self.copies.push((copy.clone(), Cand { entry: copy_entry, content: Some(lose_bytes) }));
                        let detail = format!("changed on both {} and {}; the newer one ({}) is in place, the other is {copy}", cur.entry.device_name, r.entry.device_name, win.entry.device_name);
                        self.record(path, ConflictKind::Binary, Self::side(&cur), Self::side(&r), if cur_wins { Side::Mine } else { Side::Theirs }, Some(copy), 1, detail);
                        let mut e = win.entry.clone();
                        e.vv = vv.clone();
                        let content = if cur_wins { mine } else { theirs };
                        Ok(Cand { entry: e, content: Some(content) })
                    }
                }
            }
        }
    }
}
