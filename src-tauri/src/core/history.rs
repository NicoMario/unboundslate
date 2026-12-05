//! --- history ---
//! Version history of notes and boards that works without any sync: local,
//! content-addressed snapshots, plus the Git commits of the file when the
//! vault is a Git repository (GitHub sync).
//!
//! Where it lives: `<state dir>/history/`, next to the index. For a local
//! vault that is `.unboundslate/history/` (ignored by Git as derived data),
//! for a vault in iCloud / Google Drive / OneDrive / Dropbox it is the local
//! cache folder (`core/cloud.rs`), so snapshots are never synced and never
//! written into a note file.
//!
//! ```text
//! history/
//!   objects/ab/ab12…ef.z      one deflate-compressed blob per distinct content (SHA-256)
//!   notes/<key>.json          the timeline of one note (key = its index id)
//!   state.json                when the retention policy last ran
//! ```
//!
//! When a snapshot is taken:
//! - every save from the app (`save_note_text`, `save_board_checked`), with
//!   coalescing: saves by the same author within [`WINDOW_MS`] of the first
//!   save of a window update that window's snapshot instead of adding one;
//! - the content on disk before a save, when it is not the latest snapshot
//!   (the first time a note is edited, or after a change made outside the app);
//! - on note close (seals the window, so the next edit starts a new one);
//! - before and after every agent write (`agent_write`), never coalesced;
//! - every restore.
//!
//! Retention ([`Policy`]): everything for 7 days, then the last snapshot of
//! each day for 90 days, then nothing; the newest snapshot of a note is
//! always kept; a size cap drops the oldest snapshots first.

use std::collections::{BTreeMap, HashSet};
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};

use chrono::{Local, TimeZone};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::error::{CoreError, CoreResult};
use super::vault::{Vault, META_DIR};

pub const DIR: &str = "history";
/// One snapshot per note per this much editing time.
pub const WINDOW_MS: i64 = 5 * 60 * 1000;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS: i64 = 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Policy {
    /// Every snapshot younger than this is kept.
    pub keep_all_days: i64,
    /// Then one per day (the last of the day) up to this age.
    pub daily_days: i64,
    /// Total size of the kept snapshots (uncompressed bytes).
    pub max_bytes: u64,
    /// Files larger than this get no snapshots.
    pub max_file_bytes: u64,
}

impl Default for Policy {
    fn default() -> Self {
        Self { keep_all_days: 7, daily_days: 90, max_bytes: 512 * 1024 * 1024, max_file_bytes: 8 * 1024 * 1024 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthorKind {
    /// A person in this app.
    You,
    /// An MCP agent (name = its client name).
    Agent,
    /// A sandboxed extension (name = its id).
    Extension,
    /// Found on disk: written outside the app (sync, Obsidian, a script).
    External,
    /// A Git commit (name = the commit author).
    Git,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Author {
    pub kind: AuthorKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl Author {
    pub fn you() -> Self {
        Self { kind: AuthorKind::You, name: None }
    }
    pub fn external() -> Self {
        Self { kind: AuthorKind::External, name: None }
    }
    /// An agent, or an extension when the name is `extension:<id>`.
    pub fn agent(name: Option<&str>) -> Self {
        match name.map(str::trim).filter(|n| !n.is_empty()) {
            Some(n) if n.starts_with("extension:") => Self { kind: AuthorKind::Extension, name: Some(n.trim_start_matches("extension:").to_string()) },
            Some(n) => Self { kind: AuthorKind::Agent, name: Some(n.to_string()) },
            None => Self { kind: AuthorKind::Agent, name: None },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Save,
    Close,
    /// The file as found before the first snapshot of it.
    Found,
    /// Changed outside the app since the last snapshot.
    Changed,
    BeforeAgent,
    Agent,
    Restore,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    pub id: String,
    /// Milliseconds since the epoch.
    pub at: i64,
    pub hash: String,
    pub size: u64,
    pub author: Author,
    pub reason: Reason,
    /// The note's path at the time.
    pub path: String,
    /// Start of the coalescing window (save snapshots).
    #[serde(default)]
    pub window_start: i64,
    /// No later save is folded into this snapshot.
    #[serde(default)]
    pub sealed: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Timeline {
    key: String,
    path: String,
    snapshots: Vec<Snapshot>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct StoreState {
    last_prune: i64,
}

/// One entry of a note's timeline as the UI and agents see it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VersionInfo {
    /// `s-…` for a local snapshot, `git-<sha>` for a commit.
    pub id: String,
    /// Local time, RFC 3339.
    pub at: String,
    pub at_ms: i64,
    /// `local` or `git`.
    pub source: String,
    pub author: Author,
    /// `save`, `close`, `found`, `changed`, `before_agent`, `agent`, `restore`, `commit`.
    pub reason: String,
    pub size: u64,
    /// Content hash (SHA-256 hex; for commits the blob's when known).
    pub hash: String,
    /// The commit subject.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    pub path: String,
    /// Same content as the file on disk now.
    pub current: bool,
}

/// What a restore did (for Undo).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Restored {
    pub path: String,
    pub version: String,
    /// The file before the restore.
    pub previous: String,
    /// The file now (exactly the version's bytes).
    pub raw: String,
}

fn sha(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// A file-name-safe key for a note id.
pub fn note_key(id: &str) -> String {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        id.to_string()
    } else {
        format!("h{}", &sha(id.as_bytes())[..32])
    }
}

/// Files that get a history: notes and boards.
pub fn tracked(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    (p.ends_with(".md") || p.ends_with(super::board::CANVAS_EXT) || p.ends_with(".canvas")) && !path.split('/').any(|c| c.starts_with('.') && c.len() > 1)
}

fn local_label(ms: i64) -> String {
    Local.timestamp_millis_opt(ms).single().map(|t| t.to_rfc3339_opts(chrono::SecondsFormat::Secs, false)).unwrap_or_default()
}

fn day_of(ms: i64) -> i64 {
    // Local calendar day (days since the epoch of the local date).
    Local.timestamp_millis_opt(ms).single().map(|t| chrono::Datelike::num_days_from_ce(&t.date_naive()) as i64).unwrap_or(ms / DAY_MS)
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// The content-addressed snapshot store of one vault.
pub struct Store {
    dir: PathBuf,
    pub policy: Policy,
}

impl Store {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into(), policy: Policy::default() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn blob_path(&self, hash: &str) -> PathBuf {
        self.dir.join("objects").join(&hash[..2]).join(format!("{hash}.z"))
    }

    fn timeline_path(&self, key: &str) -> PathBuf {
        self.dir.join("notes").join(format!("{key}.json"))
    }

    fn put_blob(&self, bytes: &[u8]) -> CoreResult<String> {
        let hash = sha(bytes);
        let path = self.blob_path(&hash);
        if !path.exists() {
            std::fs::create_dir_all(path.parent().expect("blob folder"))?;
            let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
            enc.write_all(bytes)?;
            super::writelock::atomic_write(&path, &enc.finish()?)?;
        }
        Ok(hash)
    }

    /// The bytes of a snapshot, verified against its hash.
    pub fn blob(&self, hash: &str) -> CoreResult<Vec<u8>> {
        if hash.len() < 3 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(CoreError::Invalid(format!("`{hash}` is not a snapshot hash")));
        }
        let packed = std::fs::read(self.blob_path(hash)).map_err(|_| CoreError::NotFound(format!("snapshot {hash}")))?;
        let mut out = Vec::new();
        flate2::read::DeflateDecoder::new(&packed[..]).read_to_end(&mut out)?;
        if sha(&out) != hash {
            return Err(CoreError::Invalid(format!("snapshot {hash} is damaged")));
        }
        Ok(out)
    }

    fn load(&self, key: &str) -> Timeline {
        std::fs::read_to_string(self.timeline_path(key)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| Timeline { key: key.to_string(), ..Default::default() })
    }

    fn save(&self, t: &Timeline) -> CoreResult<()> {
        let path = self.timeline_path(&t.key);
        std::fs::create_dir_all(path.parent().expect("notes folder"))?;
        super::writelock::atomic_write(&path, serde_json::to_string(t)?.as_bytes())?;
        Ok(())
    }

    /// The snapshots of a note, oldest first.
    pub fn snapshots(&self, key: &str) -> Vec<Snapshot> {
        self.load(key).snapshots
    }

    /// Record `text` as the content of note `key` at `now`. Returns the
    /// snapshot when one was added or updated (None: unchanged or too big).
    pub fn record_at(&self, key: &str, path: &str, text: &[u8], author: &Author, reason: Reason, now: i64) -> CoreResult<Option<Snapshot>> {
        if text.len() as u64 > self.policy.max_file_bytes {
            return Ok(None);
        }
        let mut t = self.load(key);
        t.path = path.to_string();
        let hash = sha(text);
        if let Some(last) = t.snapshots.last_mut() {
            if last.hash == hash {
                // Same content: a close or an agent write seals the window.
                if reason != Reason::Save && !last.sealed {
                    last.sealed = true;
                    self.save(&t)?;
                }
                return Ok(None);
            }
        }
        self.put_blob(text)?;
        let coalesce = reason == Reason::Save
            && t.snapshots.last().is_some_and(|l| !l.sealed && l.reason == Reason::Save && &l.author == author && now - l.window_start < WINDOW_MS && now >= l.window_start);
        let snap = if coalesce {
            let last = t.snapshots.last_mut().expect("last");
            last.hash = hash.clone();
            last.size = text.len() as u64;
            last.at = now;
            last.path = path.to_string();
            last.id = format!("s-{}-{}", last.window_start, &hash[..10]);
            last.clone()
        } else {
            let s = Snapshot {
                id: format!("s-{now}-{}", &hash[..10]),
                at: now,
                hash: hash.clone(),
                size: text.len() as u64,
                author: author.clone(),
                reason,
                path: path.to_string(),
                window_start: now,
                sealed: reason != Reason::Save,
            };
            t.snapshots.push(s.clone());
            s
        };
        self.save(&t)?;
        Ok(Some(snap))
    }

    /// Before a write: make sure the content being replaced is in the history
    /// (the first edit of a note, or a change made outside the app).
    pub fn capture_at(&self, key: &str, path: &str, disk: &[u8], now: i64) -> CoreResult<Option<Snapshot>> {
        let t = self.load(key);
        let reason = if t.snapshots.is_empty() { Reason::Found } else { Reason::Changed };
        if t.snapshots.last().is_some_and(|l| l.hash == sha(disk)) {
            return Ok(None);
        }
        // Found content is older than "now"; keep it just before the save.
        self.record_at(key, path, disk, &Author::external(), reason, now - 1)
    }

    /// Seal the open window of a note (note closed).
    pub fn seal(&self, key: &str) -> CoreResult<()> {
        let mut t = self.load(key);
        if let Some(last) = t.snapshots.last_mut() {
            if !last.sealed {
                last.sealed = true;
                self.save(&t)?;
            }
        }
        Ok(())
    }

    /// Apply the retention policy and the size cap, then delete blobs no
    /// timeline refers to. Returns the number of snapshots removed.
    pub fn prune_at(&self, now: i64) -> CoreResult<usize> {
        let p = self.policy;
        let keep_all = p.keep_all_days * DAY_MS;
        let daily = p.daily_days * DAY_MS;
        let mut timelines: Vec<Timeline> = self.all_keys().iter().map(|k| self.load(k)).collect();
        let mut removed = 0;
        for t in &mut timelines {
            let n = t.snapshots.len();
            let mut last_of_day: BTreeMap<i64, usize> = BTreeMap::new();
            for (i, s) in t.snapshots.iter().enumerate() {
                last_of_day.insert(day_of(s.at), i);
            }
            let daily_keep: HashSet<usize> = last_of_day.values().copied().collect();
            let before = t.snapshots.len();
            let mut i = 0;
            t.snapshots.retain(|s| {
                let idx = i;
                i += 1;
                let age = now - s.at;
                idx + 1 == n || age <= keep_all || (age <= daily && daily_keep.contains(&idx))
            });
            removed += before - t.snapshots.len();
        }
        // Size cap: the oldest snapshots go first (never a note's newest).
        let total = |ts: &[Timeline]| -> u64 {
            let mut seen = HashSet::new();
            ts.iter().flat_map(|t| &t.snapshots).filter(|s| seen.insert(s.hash.clone())).map(|s| s.size).sum()
        };
        let mut size = total(&timelines);
        if size > p.max_bytes {
            let mut candidates: Vec<(i64, usize, String)> = timelines
                .iter()
                .enumerate()
                .flat_map(|(ti, t)| t.snapshots.iter().take(t.snapshots.len().saturating_sub(1)).map(move |s| (s.at, ti, s.id.clone())))
                .collect();
            candidates.sort();
            for (_, ti, id) in candidates {
                if size <= p.max_bytes {
                    break;
                }
                timelines[ti].snapshots.retain(|s| s.id != id);
                removed += 1;
                size = total(&timelines);
            }
        }
        let mut referenced = HashSet::new();
        for t in &timelines {
            referenced.extend(t.snapshots.iter().map(|s| s.hash.clone()));
            if t.snapshots.is_empty() {
                let _ = std::fs::remove_file(self.timeline_path(&t.key));
            } else {
                self.save(t)?;
            }
        }
        // Unreferenced blobs (also replaced window tips).
        let objects = self.dir.join("objects");
        for entry in walkdir::WalkDir::new(&objects).min_depth(2).max_depth(2).into_iter().flatten() {
            let name = entry.file_name().to_string_lossy();
            let Some(hash) = name.strip_suffix(".z") else { continue };
            if !referenced.contains(hash) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
        let state = StoreState { last_prune: now };
        std::fs::create_dir_all(&self.dir)?;
        super::writelock::atomic_write(&self.dir.join("state.json"), serde_json::to_string(&state)?.as_bytes())?;
        Ok(removed)
    }

    /// Run [`Store::prune_at`] when it has not run for an hour.
    pub fn maybe_prune(&self, now: i64) {
        let state: StoreState = std::fs::read_to_string(self.dir.join("state.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        if now - state.last_prune >= PRUNE_EVERY_MS {
            if let Err(e) = self.prune_at(now) {
                tracing::warn!("history prune: {e}");
            }
        }
    }

    fn all_keys(&self) -> Vec<String> {
        let Ok(rd) = std::fs::read_dir(self.dir.join("notes")) else { return vec![] };
        rd.flatten().filter_map(|e| e.file_name().to_string_lossy().strip_suffix(".json").map(str::to_string)).collect()
    }

    /// Number of snapshots and stored (compressed) bytes, for Vault health.
    pub fn stats(&self) -> (usize, u64) {
        let count = self.all_keys().iter().map(|k| self.load(k).snapshots.len()).sum();
        let bytes = walkdir::WalkDir::new(self.dir.join("objects")).into_iter().flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum();
        (count, bytes)
    }
}

// ---------------------------------------------------------------------------
// Git commits of a file

#[derive(Debug, Clone, PartialEq)]
struct Commit {
    sha: String,
    author: String,
    at: i64,
    subject: String,
    /// The file's path in that commit (repository-relative).
    name: String,
}

fn git_commits(root: &Path, path: &str, limit: usize) -> Vec<Commit> {
    if !root.join(".git").exists() {
        return vec![];
    }
    let g = super::gitsync::git::Git::new(root);
    let n = format!("-n{limit}");
    let Ok(out) = g.run(&["log", "--follow", &n, "--format=%x1e%H%x1f%an%x1f%at%x1f%s", "--name-only", "--", path]) else { return vec![] };
    out.split('\x1e')
        .filter_map(|rec| {
            let mut lines = rec.lines().filter(|l| !l.trim().is_empty());
            let head = lines.next()?;
            let f: Vec<&str> = head.split('\x1f').collect();
            if f.len() < 4 {
                return None;
            }
            Some(Commit { sha: f[0].to_string(), author: f[1].to_string(), at: f[2].parse::<i64>().ok()? * 1000, subject: f[3].to_string(), name: lines.next()?.to_string() })
        })
        .collect()
}

fn git_show(root: &Path, c: &Commit) -> CoreResult<Vec<u8>> {
    let spec = format!("{}:{}", c.sha, c.name);
    super::gitsync::git::Git::new(root).bytes(&["show", &spec])
}

// ---------------------------------------------------------------------------
// Vault integration

impl Vault {
    /// The snapshot store of this vault (next to the index).
    pub fn history(&self) -> Store {
        Store::new(self.state_dir().join(DIR))
    }

    /// The history key of a vault path (its index id, else its path).
    fn history_key(&self, path: &str) -> String {
        let id = self.index.get_summary_by_path(path).ok().flatten().map(|s| s.id).unwrap_or_else(|| format!("path:{path}"));
        note_key(&id)
    }

    /// Before an app or agent write: snapshot the content being replaced.
    /// Never fails the write (history is best effort).
    pub fn history_before_write(&self, path: &str, disk: Option<&str>) {
        self.history_before_bytes(path, disk.map(str::as_bytes));
    }

    pub(super) fn history_before_bytes(&self, path: &str, disk: Option<&[u8]>) {
        // Dry runs leave no trace; agent writes are recorded by `agent_write`.
        if super::review::preview_active() || self.journal_active() {
            return;
        }
        let (Some(disk), true) = (disk, tracked(path)) else { return };
        if let Err(e) = self.history().capture_at(&self.history_key(path), path, disk, now_ms()) {
            tracing::warn!("history of {path}: {e}");
        }
    }

    /// After a write: record the new content (coalesced for saves).
    pub fn history_after_write(&self, path: &str, text: &str, author: &Author, reason: Reason) {
        self.history_after_bytes(path, text.as_bytes(), author, reason);
    }

    pub(super) fn history_after_bytes(&self, path: &str, bytes: &[u8], author: &Author, reason: Reason) {
        if !tracked(path) || super::review::preview_active() || (self.journal_active() && author.kind == AuthorKind::You) {
            return;
        }
        let store = self.history();
        let now = now_ms();
        if let Err(e) = store.record_at(&self.history_key(path), path, bytes, author, reason, now) {
            tracing::warn!("history of {path}: {e}");
        }
        store.maybe_prune(now);
    }

    /// Before and after an agent action (called from `agent_write`).
    pub(crate) fn history_agent_changes(&self, tool: &str, changes: &[super::vault::FileChange], agent: Option<&str>) {
        let author = Author::agent(agent);
        for c in changes.iter().filter(|c| tracked(&c.path)) {
            if let Some(before) = c.before.as_deref() {
                let key = self.history_key(&c.path);
                let store = self.history();
                let now = now_ms();
                let _ = store.capture_at(&key, &c.path, before.as_bytes(), now - 1);
                let _ = store.seal(&key);
            }
            if let Some(after) = c.after.as_deref() {
                let reason = if tool == "restore_version" { Reason::Restore } else { Reason::Agent };
                self.history_after_write(&c.path, after, &author, reason);
            }
        }
    }

    /// The note was closed in the editor: the next edit starts a new snapshot.
    pub fn history_close(&self, path: &str) -> CoreResult<()> {
        let key = self.history_key(path);
        let store = self.history();
        if let Ok(disk) = std::fs::read(self.abs_path(path)?) {
            // A change made outside the app while the note was open.
            store.capture_at(&key, path, &disk, now_ms())?;
        }
        store.seal(&key)
    }

    /// The timeline of a note or board, newest first: local snapshots and,
    /// in a Git repository, the commits that changed the file.
    pub fn list_versions(&self, path: &str, limit: usize) -> CoreResult<Vec<VersionInfo>> {
        self.abs_path(path)?;
        let current = std::fs::read(self.abs_path(path)?).ok().map(|b| sha(&b));
        let mut out: Vec<VersionInfo> = self
            .history()
            .snapshots(&self.history_key(path))
            .into_iter()
            .map(|s| VersionInfo {
                current: current.as_deref() == Some(&s.hash),
                id: s.id,
                at: local_label(s.at),
                at_ms: s.at,
                source: "local".into(),
                author: s.author,
                reason: serde_json::to_value(s.reason).ok().and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default(),
                size: s.size,
                hash: s.hash,
                message: None,
                path: s.path,
            })
            .collect();
        for c in git_commits(self.root(), path, limit.max(1)) {
            out.push(VersionInfo {
                id: format!("git-{}", c.sha),
                at: local_label(c.at),
                at_ms: c.at,
                source: "git".into(),
                author: Author { kind: AuthorKind::Git, name: Some(c.author) },
                reason: "commit".into(),
                size: 0,
                hash: String::new(),
                message: Some(c.subject),
                path: c.name,
                current: false,
            });
        }
        out.sort_by(|a, b| b.at_ms.cmp(&a.at_ms).then(b.id.cmp(&a.id)));
        out.truncate(limit.max(1));
        Ok(out)
    }

    /// The exact bytes of one version.
    pub fn get_version(&self, path: &str, version: &str) -> CoreResult<Vec<u8>> {
        if let Some(sha_id) = version.strip_prefix("git-") {
            let c = git_commits(self.root(), path, 500).into_iter().find(|c| c.sha.starts_with(sha_id) && sha_id.len() >= 7).ok_or_else(|| CoreError::NotFound(format!("commit {sha_id} of {path}")))?;
            return git_show(self.root(), &c);
        }
        let snap = self.history().snapshots(&self.history_key(path)).into_iter().find(|s| s.id == version).ok_or_else(|| CoreError::NotFound(format!("version {version} of {path}")))?;
        self.history().blob(&snap.hash)
    }

    /// Decode a snapshot without changing the stored bytes.
    pub fn get_version_text(&self, path: &str, version: &str) -> CoreResult<String> {
        let bytes = self.get_version(path, version)?;
        super::note_encoding::Encoding::detect(&bytes).decode(bytes).map_err(|_| CoreError::Invalid(format!("unsupported encoding in version {version} of {path}")))
    }

    /// Write a version back as a new save. With `author` None the caller is
    /// an agent tool running inside `agent_write` (that records the history).
    pub fn restore_version(&self, path: &str, version: &str, author: Option<&Author>) -> CoreResult<Restored> {
        if path.starts_with(&format!("{META_DIR}/")) {
            return Err(CoreError::Invalid(format!("`{path}` has no history")));
        }
        let raw = self.get_version_text(path, version)?;
        let _guard = self.write_lock()?;
        let (previous, encoding) = self.editor_text(path)?;
        let previous = previous.unwrap_or_default();
        if let Some(a) = author {
            self.history_before_bytes(path, Some(&encoding.encode(&previous)));
            let abs = self.write_encoded(path, &raw, encoding)?;
            self.index_file(&abs)?;
            self.history_after_bytes(path, &encoding.encode(&raw), a, Reason::Restore);
        } else {
            let abs = self.write_file(path, &raw)?;
            self.index_file(&abs)?;
        }
        Ok(Restored { path: path.to_string(), version: version.to_string(), previous, raw })
    }
}

impl Vault {
    /// Undo of a restore from the app: put `previous` back, unless the file
    /// changed again since the restore (then nothing is written).
    pub fn undo_restore(&self, path: &str, previous: &str, restored: &str) -> CoreResult<()> {
        let _guard = self.write_lock()?;
        let (now, encoding) = self.editor_text(path)?;
        let now = now.unwrap_or_default();
        if now != restored {
            return Err(CoreError::Conflict(format!("{path} changed after the restore; restore an older version from the history instead")));
        }
        self.history_before_bytes(path, Some(&encoding.encode(&now)));
        let abs = self.write_encoded(path, previous, encoding)?;
        self.index_file(&abs)?;
        self.history_after_bytes(path, &encoding.encode(previous), &Author::you(), Reason::Restore);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60 * 1000;

    fn store() -> (tempfile::TempDir, Store) {
        let d = tempfile::tempdir().unwrap();
        let s = Store::new(d.path().join("history"));
        (d, s)
    }

    #[test]
    fn twenty_edits_follow_the_coalescing_policy() {
        let (_d, s) = store();
        let t0 = 1_800_000_000_000;
        let you = Author::you();
        s.capture_at("n1", "notes/a.md", b"original\n", t0).unwrap();
        // 20 saves, one per simulated minute.
        for i in 0..20 {
            s.record_at("n1", "notes/a.md", format!("original\nedit {i}\n").as_bytes(), &you, Reason::Save, t0 + i * MIN).unwrap();
        }
        let snaps = s.snapshots("n1");
        // found + one per 5-minute window (0–4, 5–9, 10–14, 15–19).
        assert_eq!(snaps.len(), 5, "{snaps:#?}");
        assert_eq!(snaps[0].reason, Reason::Found);
        assert_eq!(s.blob(&snaps[1].hash).unwrap(), b"original\nedit 4\n", "a window keeps its last state");
        assert_eq!(s.blob(&snaps[4].hash).unwrap(), b"original\nedit 19\n");
        // Close seals the window: the next save (still within 5 minutes) is a new snapshot.
        s.record_at("n1", "notes/a.md", b"original\nedit 19\n", &you, Reason::Close, t0 + 19 * MIN + 1).unwrap();
        s.record_at("n1", "notes/a.md", b"after close\n", &you, Reason::Save, t0 + 20 * MIN - 1).unwrap();
        assert_eq!(s.snapshots("n1").len(), 6);
        // An identical save adds nothing; another author never coalesces.
        s.record_at("n1", "notes/a.md", b"after close\n", &you, Reason::Save, t0 + 20 * MIN).unwrap();
        assert_eq!(s.snapshots("n1").len(), 6);
        s.record_at("n1", "notes/a.md", b"by agent\n", &Author::agent(Some("claude-code")), Reason::Agent, t0 + 20 * MIN + 2).unwrap();
        s.record_at("n1", "notes/a.md", b"you again\n", &you, Reason::Save, t0 + 20 * MIN + 3).unwrap();
        assert_eq!(s.snapshots("n1").len(), 8);
    }

    #[test]
    fn retention_keeps_recent_then_daily_then_drops() {
        let (_d, s) = store();
        let now = 1_800_000_000_000;
        let you = Author::you();
        // Every 6 hours for 120 days back.
        let mut t = now - 120 * DAY_MS;
        let mut i = 0;
        while t <= now {
            s.record_at("n", "a.md", format!("v{i}").as_bytes(), &you, Reason::Close, t).unwrap();
            t += 6 * 60 * MIN;
            i += 1;
        }
        let before = s.snapshots("n").len();
        let removed = s.prune_at(now).unwrap();
        let after = s.snapshots("n");
        assert_eq!(before - removed, after.len());
        assert!(after.iter().all(|x| now - x.at <= 90 * DAY_MS), "nothing older than 90 days");
        let recent = after.iter().filter(|x| now - x.at <= 7 * DAY_MS).count();
        assert!(recent >= 28, "all of the last 7 days kept: {recent}");
        let old: Vec<i64> = after.iter().filter(|x| now - x.at > 7 * DAY_MS).map(|x| day_of(x.at)).collect();
        let distinct: HashSet<i64> = old.iter().copied().collect();
        assert_eq!(old.len(), distinct.len(), "one per day after 7 days");
        // Blobs of dropped snapshots are gone, kept ones readable.
        for x in &after {
            s.blob(&x.hash).unwrap();
        }
        let blobs = walkdir::WalkDir::new(s.dir().join("objects")).into_iter().flatten().filter(|e| e.file_type().is_file()).count();
        assert_eq!(blobs, after.len());
    }

    #[test]
    fn size_cap_drops_oldest_but_keeps_newest() {
        let (_d, mut s) = store();
        s.policy.max_bytes = 1000;
        let now = 1_800_000_000_000;
        for i in 0..10 {
            s.record_at("n", "a.md", format!("{i}{}", "x".repeat(300)).as_bytes(), &Author::you(), Reason::Close, now - (10 - i) * MIN).unwrap();
        }
        s.record_at("m", "b.md", "y".repeat(2000).as_bytes(), &Author::you(), Reason::Close, now - 100 * MIN).unwrap();
        s.prune_at(now).unwrap();
        assert_eq!(s.snapshots("m").len(), 1, "a note's newest snapshot is never dropped");
        let n = s.snapshots("n");
        assert!(!n.is_empty() && n.len() < 10);
        assert!(n.last().unwrap().at == now - MIN, "the newest stays");
    }

    #[test]
    fn restore_brings_back_exact_bytes_and_never_touches_other_files() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        // CRLF, a BOM, trailing spaces and odd frontmatter must survive.
        let original = "\u{feff}---\ntitle:  Odd   \ntags: [a,b]\n---\r\nLine one  \r\n\r\n- item\r\n";
        std::fs::create_dir_all(d.path().join("notes")).unwrap();
        std::fs::write(d.path().join("notes/a.md"), original).unwrap();
        v.full_scan().unwrap();
        let o1 = v.save_note_text("notes/a.md", "---\ntitle: Odd\n---\nChanged\n", Some(original)).unwrap();
        assert_eq!(o1.raw, "---\ntitle: Odd\n---\nChanged\n");
        let versions = v.list_versions("notes/a.md", 50).unwrap();
        assert_eq!(versions.len(), 2, "{versions:#?}");
        assert!(versions[0].current && versions[0].author.kind == AuthorKind::You);
        let found = versions.iter().find(|x| x.reason == "found").unwrap();
        assert_eq!(v.get_version("notes/a.md", &found.id).unwrap(), original.as_bytes());
        let r = v.restore_version("notes/a.md", &found.id, Some(&Author::you())).unwrap();
        assert_eq!(std::fs::read(d.path().join("notes/a.md")).unwrap(), original.as_bytes(), "exact bytes");
        assert_eq!(r.previous, "---\ntitle: Odd\n---\nChanged\n");
        let after = v.list_versions("notes/a.md", 50).unwrap();
        assert_eq!(after[0].reason, "restore");
        assert!(after[0].current);
        // Undo of the restore is a save of `previous`.
        v.save_note_text("notes/a.md", &r.previous, Some(&r.raw)).unwrap();
        assert_eq!(std::fs::read_to_string(d.path().join("notes/a.md")).unwrap(), r.previous);
        // Snapshots live in the state dir, never next to the note.
        let names: Vec<String> = std::fs::read_dir(d.path().join("notes")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["a.md"]);
        assert!(v.state_dir().join("history/objects").exists());
    }

    #[test]
    fn opening_and_saving_unchanged_writes_no_byte_and_no_snapshot() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        let original = "---\nkey:   'x'  # c\n---\n* a\n\n__b__\n";
        std::fs::write(d.path().join("n.md"), original).unwrap();
        v.full_scan().unwrap();
        v.history_close("n.md").unwrap(); // open + close
        v.save_note_text("n.md", original, Some(original)).unwrap();
        assert_eq!(std::fs::read_to_string(d.path().join("n.md")).unwrap(), original);
        let versions = v.list_versions("n.md", 10).unwrap();
        assert_eq!(versions.len(), 1, "only the found content: {versions:#?}");
    }

    #[test]
    fn agent_writes_snapshot_before_and_after() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::open(d.path()).unwrap();
        std::fs::write(d.path().join("n.md"), "before\n").unwrap();
        v.full_scan().unwrap();
        v.agent_write("write_note", Some("claude-code"), || {
            v.write_file("n.md", "after\n")?;
            Ok(((), "edited".to_string()))
        })
        .unwrap();
        let versions = v.list_versions("n.md", 10).unwrap();
        assert_eq!(versions.len(), 2);
        assert_eq!(versions[0].author, Author { kind: AuthorKind::Agent, name: Some("claude-code".into()) });
        assert_eq!(versions[1].reason, "found");
        // A dry run takes no snapshot.
        let (_, _) = crate::core::review::preview(|| {
            v.agent_write("write_note", Some("claude-code"), || {
                v.write_file("n.md", "preview\n")?;
                Ok(((), "x".to_string()))
            })
        });
        assert_eq!(v.list_versions("n.md", 10).unwrap().len(), 2);
        assert_eq!(std::fs::read_to_string(d.path().join("n.md")).unwrap(), "after\n");
    }

    #[test]
    fn git_commits_appear_in_the_timeline() {
        let d = tempfile::tempdir().unwrap();
        let g = super::super::gitsync::git::Git::new(d.path()).with_identity("Alex Morgan", "alex.morgan@example.com");
        if g.run(&["init", "-q", "-b", "main"]).is_err() {
            return; // no git binary
        }
        std::fs::write(d.path().join("n.md"), "one\n").unwrap();
        g.run(&["add", "n.md"]).unwrap();
        g.commit("first", &[]).unwrap();
        std::fs::write(d.path().join("n.md"), "two\n").unwrap();
        g.run(&["add", "n.md"]).unwrap();
        g.commit("second", &[]).unwrap();
        let v = Vault::open(d.path()).unwrap();
        v.full_scan().unwrap();
        let versions = v.list_versions("n.md", 10).unwrap();
        let commits: Vec<&VersionInfo> = versions.iter().filter(|x| x.source == "git").collect();
        assert_eq!(commits.len(), 2);
        assert_eq!(commits.iter().find(|c| c.message.as_deref() == Some("first")).map(|c| v.get_version("n.md", &c.id).unwrap()), Some(b"one\n".to_vec()));
    }
}
