//! The vault: a folder of `.md`, `.canvas.json` and asset files plus the
//! derived SQLite index. All writes go to the filesystem first and are then
//! re-indexed, so the filesystem stays the single source of truth.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;
use walkdir::WalkDir;

use super::annotations::{self, AnnotationLayer, ExtractedHighlight};
use super::canvas::{self, Topology};
use super::error::{CoreError, CoreResult};
use super::index::{content_hash, FileState, Index, LinkRef, NodeFilter, NodeSummary};
use super::markdown;
// --- vault continuity --- preserve on-disk encoding during desktop editing
use super::note_encoding::{self, Encoding};
use super::node::{DueDate, Frontmatter, Node, NodeType, Relation};

pub const META_DIR: &str = ".unboundslate";
const IGNORED_DIRS: &[&str] = &[META_DIR, ".git", ".obsidian", ".trash", "node_modules", ".DS_Store"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileKind {
    Markdown,
    Canvas,
    AnnotationLayer,
    /// PDFs, images and audio files (indexed as `pdf` / `image` / `audio` nodes).
    Asset,
    /// A regular attachment represented by its filename and path.
    Attachment,
    Other,
}

pub const ASSET_EXTENSIONS: &[(&str, &str)] = &[
    ("pdf", "pdf"),
    ("png", "image"),
    ("jpg", "image"),
    ("jpeg", "image"),
    ("gif", "image"),
    ("webp", "image"),
    ("svg", "image"),
    ("heic", "image"),
    ("mp3", "audio"),
    ("m4a", "audio"),
    ("wav", "audio"),
    ("ogg", "audio"),
    ("webm", "audio"),
    // --- fidelity --- the rest of Obsidian's accepted file formats, so links to them resolve
    ("avif", "image"),
    ("bmp", "image"),
    ("flac", "audio"),
    ("3gp", "audio"),
    ("mp4", "video"),
    ("mov", "video"),
    ("mkv", "video"),
    ("ogv", "video"),
    ("canvas", "file"),
    ("base", "file"),
];

pub fn asset_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    ASSET_EXTENSIONS.iter().find(|(e, _)| *e == ext).map(|(_, t)| *t)
}

pub fn classify(path: &Path) -> FileKind {
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    if annotations::is_sidecar(path) {
        FileKind::AnnotationLayer
    } else if name.ends_with(".canvas.json") {
        FileKind::Canvas
    } else if super::excalidraw::board_format(&name).is_some() {
        // --- agent tooling --- Obsidian `.canvas` and Excalidraw drawings are boards too (read-only)
        FileKind::Canvas
    } else if name.ends_with(".md") || name.ends_with(".markdown") {
        FileKind::Markdown
    } else if asset_type(path).is_some() {
        FileKind::Asset
    } else if !name.is_empty() && !name.starts_with('.') {
        // --- vault continuity --- even an extensionless attachment can be a link target.
        FileKind::Attachment
    } else {
        FileKind::Other
    }
}

/// Change notification for the UI (Tauri events) and MCP subscribers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum VaultEvent {
    Indexed { path: String, id: String, node_type: String },
    Removed { path: String },
    ScanComplete { indexed: usize, removed: usize, errors: usize },
    // --- performance --- emitted about twice a second while a full scan runs
    ScanProgress { done: usize, total: usize, indexed: usize },
    Error { path: String, message: String },
    /// An agent changed the vault (or one of its changes was undone).
    AgentActivity { id: String, summary: String, undone: bool },
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ScanReport {
    pub indexed: usize,
    pub unchanged: usize,
    pub removed: usize,
    pub errors: Vec<(String, String)>,
}

/// Input for creating or updating a task (used by the UI, quick capture and MCP `upsert_task`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TaskInput {
    /// Existing node id (or title/path) to update; omit to create.
    pub id: Option<String>,
    pub title: Option<String>,
    pub node_type: Option<String>,
    pub client: Option<String>,
    pub project: Option<String>,
    pub status: Option<String>,
    pub priority_score: Option<f64>,
    pub due_date: Option<String>,
    /// Planned start, `YYYY-MM-DD`; empty string clears it.
    pub start_date: Option<String>,
    pub duration_minutes: Option<u32>,
    pub github_issue_url: Option<String>,
    pub gcal_event_id: Option<String>,
    pub tags: Option<Vec<String>>,
    pub relations: Option<Vec<Relation>>,
    /// Replaces the body when set.
    pub body: Option<String>,
    /// Appended to the body when set.
    pub append: Option<String>,
    /// Folder for new tasks (vault-relative). Default: `tasks/` or `clients/<client>/tasks/`.
    pub folder: Option<String>,
    // --- work (Trello/Jira) ---
    /// Story points (number ≥ 0); a negative value clears them.
    #[serde(default)]
    pub story_points: Option<f64>,
    /// Recurrence rule (`every 2 weeks`, `after completion 3 days`); empty string clears it.
    #[serde(default)]
    pub repeat: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Transclusion {
    pub target: String,
    pub target_id: Option<String>,
    pub heading: Option<String>,
    pub block_id: Option<String>,
    pub content: Option<String>,
}

/// Everything an agent needs to understand one node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeContext {
    pub node: NodeSummary,
    pub frontmatter: serde_json::Value,
    pub body: String,
    pub outgoing: Vec<LinkRef>,
    pub backlinks: Vec<LinkRef>,
    pub transclusions: Vec<Transclusion>,
    pub unlinked_mentions: Vec<NodeSummary>,
    pub open_blockers: Vec<String>,
    // --- data safety ---
    /// Set when the note holds likely secrets (API keys, passwords, keys).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secrets_warning: Option<String>,
    /// Notes about the same thing (semantic search), not already linked.
    #[serde(default)]
    pub related: Vec<NodeSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canvas_topology: Option<Topology>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HighlightReport {
    pub asset: String,
    pub highlights: Vec<ExtractedHighlight>,
    pub markdown: String,
}

pub struct Vault {
    root: PathBuf,
    pub index: Index,
    events: broadcast::Sender<VaultEvent>,
    /// Records file changes made on one thread while an agent tool runs
    /// (see [`Vault::journaled`]), so the action can be undone.
    journal: std::sync::Mutex<Vec<Journal>>,
    /// Serializes rewrites of the agent log.
    pub(crate) log_lock: std::sync::Mutex<()>,
    /// Reads handwriting and images (Vision on macOS); off unless set.
    recognizer: std::sync::RwLock<Option<Arc<dyn super::ocr::TextRecognizer>>>,
    /// Serializes writes of annotation layers (viewer saves vs. background OCR).
    pub(crate) annotation_lock: std::sync::Mutex<()>,
    // --- work (Trello/Jira) ---
    /// Events waiting for the automation rules (see core/automation.rs).
    pub(crate) automation: super::automation::AutomationState,
    // --- conventions/ux ---
    /// The vault's own vocabulary (core/conventions.rs), applied when indexing.
    pub(crate) conventions: std::sync::RwLock<Arc<super::conventions::Conventions>>,
    // --- data safety ---
    /// Serializes every write and read-modify-write (also across processes).
    write_lock: super::writelock::WriteLock,
    /// Likely secrets per note path (filled on first use, kept up to date on indexing).
    secrets: std::sync::Mutex<Option<std::collections::HashMap<String, Vec<super::secret_scan::SecretHit>>>>,
    // --- onboarding ---
    /// Where the index and the write lock live: `.unboundslate/` for a local
    /// folder, a local cache directory for a synced one (core/cloud.rs).
    state_dir: PathBuf,
    /// The sync client or network volume the vault lives in, if any.
    location: Option<super::cloud::SyncLocation>,
}

struct Journal {
    thread: std::thread::ThreadId,
    changes: Vec<FileChange>,
}

/// One file touched by an agent action: its content before (None = it did
/// not exist) and the hash of its content after (None = removed).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileChange {
    pub path: String,
    pub before: Option<String>,
    pub after_hash: Option<String>,
    // --- data safety ---
    /// The content after the action (lets a later, out-of-order undo revert
    /// only this action's lines). Missing in logs written before 2026-11.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
}

/// File-name friendly slug of a title.
pub fn slugify(title: &str) -> String {
    let mut slug = String::with_capacity(title.len());
    let mut dash = false;
    for c in title.trim().chars() {
        let c = match c {
            'ä' | 'Ä' => Some("ae"),
            'ö' | 'Ö' => Some("oe"),
            'ü' | 'Ü' => Some("ue"),
            'ß' => Some("ss"),
            _ => None,
        }
        .map(str::to_string)
        .unwrap_or_else(|| c.to_lowercase().to_string());
        for ch in c.chars() {
            if ch.is_alphanumeric() {
                slug.push(ch);
                dash = false;
            } else if !dash && !slug.is_empty() {
                slug.push('-');
                dash = true;
            }
        }
    }
    let slug = slug.trim_end_matches('-');
    let slug: String = slug.chars().take(80).collect();
    if slug.is_empty() {
        "untitled".into()
    } else if super::platform::is_reserved_windows_name(&slug) {
        format!("{slug}_") // --- windows --- `con.md` cannot exist on Windows
    } else {
        slug
    }
}

impl Vault {
    /// Open (or initialize) a vault at `root`.
    pub fn open(root: impl Into<PathBuf>) -> CoreResult<Arc<Self>> {
        Self::open_in(root, &super::cloud::cache_base())
    }

    // --- onboarding ---
    /// [`Vault::open`] with an explicit cache base for synced folders
    /// (`$UNBOUNDSLATE_CACHE_DIR` or `~/Library/Caches/<app>` by default).
    pub fn open_in(root: impl Into<PathBuf>, cache_base: &Path) -> CoreResult<Arc<Self>> {
        let root: PathBuf = root.into();
        std::fs::create_dir_all(&root)?;
        let root = super::platform::canonicalize(&root)?; // --- windows --- no `\\?\` prefix
        let location = super::cloud::detect(&root);
        let state_dir = super::cloud::state_dir_for(&root, cache_base, location.as_ref());
        Self::open_at(root, state_dir, location)
    }

    fn open_at(root: PathBuf, state_dir: PathBuf, location: Option<super::cloud::SyncLocation>) -> CoreResult<Arc<Self>> {
        let meta = root.join(META_DIR);
        std::fs::create_dir_all(&meta)?;
        let gitignore = meta.join(".gitignore");
        if !gitignore.exists() {
            std::fs::write(&gitignore, "# Derived data; rebuilt from the vault files.\n*\n")?;
        }
        // --- onboarding --- index and lock outside a synced folder
        if state_dir != meta {
            std::fs::create_dir_all(&state_dir)?;
            // --- vault continuity --- an ordinary mirror can deliver stale index files late
            if location.is_some() { super::cloud::migrate_index(&meta, &state_dir); }
            let note = meta.join("SYNC-NOTE.txt");
            if !note.exists() {
                let _ = super::writelock::atomic_write(&note, super::cloud::SYNC_NOTE.as_bytes());
            }
            // Lets anyone find the vault a cache folder belongs to.
            let owner = state_dir.join("vault-path.txt");
            if !owner.exists() {
                let _ = std::fs::write(&owner, root.to_string_lossy().as_bytes());
            }
        }
        let index = Index::open(&state_dir.join("index.sqlite"))?;
        let (events, _) = broadcast::channel(1024);
        // --- conventions/ux ---
        let conventions = std::sync::RwLock::new(Arc::new(super::conventions::Conventions::load(&root)));
        let write_lock = super::writelock::WriteLock::new(&state_dir);
        Ok(Arc::new(Self { root, index, events, journal: Default::default(), log_lock: Default::default(), recognizer: Default::default(), annotation_lock: Default::default(), automation: Default::default(), conventions, write_lock, secrets: Default::default(), state_dir, location }))
    }

    // --- onboarding ---
    /// Where the index and the write lock live (see core/cloud.rs).
    pub fn state_dir(&self) -> &Path {
        &self.state_dir
    }

    /// The sync client or network volume the vault lives in, if any.
    pub fn sync_location(&self) -> Option<&super::cloud::SyncLocation> {
        self.location.as_ref()
    }

    /// Vault backed by an in-memory index (tests).
    pub fn open_ephemeral(root: impl Into<PathBuf>) -> CoreResult<Arc<Self>> {
        let root: PathBuf = root.into();
        std::fs::create_dir_all(&root)?;
        let root = super::platform::canonicalize(&root)?; // --- windows ---
        let (events, _) = broadcast::channel(1024);
        // --- conventions/ux ---
        let conventions = std::sync::RwLock::new(Arc::new(super::conventions::Conventions::load(&root)));
        let state_dir = root.join(META_DIR);
        let write_lock = super::writelock::WriteLock::new(&state_dir);
        Ok(Arc::new(Self { root, index: Index::open_in_memory()?, events, journal: Default::default(), log_lock: Default::default(), recognizer: Default::default(), annotation_lock: Default::default(), automation: Default::default(), conventions, write_lock, secrets: Default::default(), state_dir, location: None }))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn subscribe(&self) -> broadcast::Receiver<VaultEvent> {
        self.events.subscribe()
    }

    fn emit(&self, event: VaultEvent) {
        let _ = self.events.send(event);
    }

    /// Turn on text recognition for handwriting and images.
    pub fn set_recognizer(&self, rec: Option<Arc<dyn super::ocr::TextRecognizer>>) {
        *self.recognizer.write().unwrap_or_else(|p| p.into_inner()) = rec;
    }

    fn recognizer(&self) -> Option<Arc<dyn super::ocr::TextRecognizer>> {
        self.recognizer.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    // --- windows ---
    /// The text recognizer in use (`None`: no OCR on this platform or it is off).
    pub fn recognizer_name(&self) -> Option<&'static str> {
        self.recognizer().map(|r| r.name())
    }

    /// Read the handwriting on one asset's layer (new or changed strokes
    /// only) and refresh the highlight blocks. Returns whether text changed.
    pub fn recognize_handwriting(&self, asset_rel: &str) -> CoreResult<bool> {
        let Some(rec) = self.recognizer() else { return Ok(false) };
        let mut read = self.annotation_layer(asset_rel)?;
        if !super::ocr::recognize_layer(&mut read, rec.as_ref()) {
            return Ok(false);
        }
        // Recognition took a while: merge the results into the layer as it is
        // now, so strokes drawn meanwhile are kept (and read next time).
        let _write = self.write_lock()?; // --- data safety --- (lock order: write, then annotation)
        let _guard = self.annotation_lock.lock().unwrap_or_else(|p| p.into_inner());
        let mut layer = self.annotation_layer(asset_rel)?;
        let mut changed = false;
        for a in layer.annotations.iter_mut() {
            if let Some(r) = read.annotations.iter().find(|r| r.id == a.id && r.path == a.path) {
                if (&a.ocr_text, &a.ocr_of, &a.ocr_hash) != (&r.ocr_text, &r.ocr_of, &r.ocr_hash) {
                    a.ocr_text = r.ocr_text.clone();
                    a.ocr_of = r.ocr_of.clone();
                    a.ocr_hash = r.ocr_hash.clone();
                    changed = true;
                }
            }
        }
        if !changed {
            return Ok(false);
        }
        self.save_annotation_layer(&layer)?;
        self.sync_highlight_blocks(asset_rel)?;
        Ok(true)
    }

    /// [`Vault::recognize_handwriting`] for every annotated asset. Returns how many changed.
    pub fn recognize_all_handwriting(&self) -> usize {
        if self.recognizer().is_none() {
            return 0;
        }
        let layers = self.index.annotation_layers(None).unwrap_or_default();
        layers
            .iter()
            .filter(|l| l.annotations.iter().any(|a| a.kind == annotations::AnnotationKind::Ink))
            .filter(|l| match self.recognize_handwriting(&l.asset) {
                Ok(changed) => changed,
                Err(e) => {
                    tracing::warn!("handwriting on {}: {e}", l.asset);
                    false
                }
            })
            .count()
    }

    pub(crate) fn emit_event(&self, event: VaultEvent) {
        self.emit(event);
    }

    /// Vault-relative, forward-slash path for an absolute path inside the vault.
    pub fn rel_path(&self, abs: &Path) -> CoreResult<String> {
        let rel = abs
            .strip_prefix(&self.root)
            .map_err(|_| CoreError::PathEscape(abs.display().to_string()))?;
        Ok(rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"))
    }

    /// Absolute path for a vault-relative path, rejecting anything that escapes the vault.
    // --- data safety --- symlinks are resolved: a path whose deepest
    // existing part resolves outside the vault root is refused, for reads
    // and writes alike (symlinks that stay inside the vault keep working).
    pub fn abs_path(&self, rel: &str) -> CoreResult<PathBuf> {
        let rel_path = Path::new(rel);
        if rel_path.is_absolute()
            || rel_path.components().any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
        {
            return Err(CoreError::PathEscape(rel.to_string()));
        }
        // --- windows --- joined component by component, so `/` in `rel` is a
        // separator even under a `\\?\` root (where Windows takes it literally).
        let abs = rel.split('/').filter(|c| !c.is_empty() && *c != ".").fold(self.root.clone(), |p, c| p.join(c));
        self.ensure_contained(&abs, rel)?;
        Ok(abs)
    }

    // --- data safety ---
    /// Resolve the deepest existing ancestor of `abs` (following symlinks;
    /// cycles and dangling links are refused) and require it to lie inside
    /// the vault root.
    fn ensure_contained(&self, abs: &Path, rel: &str) -> CoreResult<()> {
        let mut p: &Path = abs;
        loop {
            match super::platform::canonicalize(p) { // --- windows --- same spelling as the root
                Ok(real) => {
                    return if real.starts_with(&self.root) {
                        Ok(())
                    } else {
                        Err(CoreError::PathEscape(format!("{rel} (resolves to {} through a symbolic link)", real.display())))
                    };
                }
                Err(e) => {
                    if std::fs::symlink_metadata(p).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
                        return Err(CoreError::PathEscape(format!("{rel} (unresolvable symbolic link: {e})")));
                    }
                    match p.parent() {
                        Some(parent) if parent.starts_with(&self.root) && parent != p => p = parent,
                        _ => return Ok(()),
                    }
                }
            }
        }
    }

    // --- data safety ---
    /// The absolute path for writing `rel`: contained in the vault (see
    /// [`Vault::abs_path`]), not a symbolic link itself (a rename would
    /// replace the link) and not inside a hidden folder such as `.git`,
    /// `.obsidian` or `.unboundslate` (except the app's own rule file).
    pub fn writable_path(&self, rel: &str) -> CoreResult<PathBuf> {
        let abs = self.abs_path(rel)?;
        let internal = rel == format!("{META_DIR}/automations.json")
            // --- history --- inline comment sidecars (journaled, so agent comments are undoable)
            || (rel.starts_with(&format!("{META_DIR}/comments/")) && rel.ends_with(".json") && rel.matches('/').count() == 2 && !rel.rsplit('/').next().unwrap_or(".").starts_with('.'));
        if !internal && rel.split('/').any(|c| c.starts_with('.') && c.len() > 1) {
            return Err(CoreError::PathEscape(format!("{rel} (hidden files and folders are not written)")));
        }
        if std::fs::symlink_metadata(&abs).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
            return Err(CoreError::PathEscape(format!("{rel} is a symbolic link; edit the file it points to instead")));
        }
        super::platform::check_new_path(&self.root, rel, &abs)?; // --- windows --- portable new names
        Ok(abs)
    }

    // --- data safety ---
    /// Take the vault write lock (re-entrant). Hold the guard around every
    /// read-modify-write so concurrent writers cannot interleave.
    pub fn write_lock(&self) -> CoreResult<super::writelock::WriteGuard<'_>> {
        self.write_lock.acquire()
    }

    // --- data safety ---
    /// Read a vault file and, while the write lock is held, remember its
    /// hash so a later `write_file` refuses to overwrite a change made by
    /// another program in between.
    pub fn read_tracked(&self, rel: &str) -> CoreResult<String> {
        let abs = self.abs_path(rel)?;
        let text = std::fs::read_to_string(&abs)?;
        self.write_lock.note_read(rel, Some(content_hash(&text)));
        Ok(text)
    }

    // --- data safety ---
    /// Remember that `rel` does not exist yet (a create must not overwrite a
    /// file another program creates meanwhile).
    pub(crate) fn note_absent(&self, rel: &str) {
        self.write_lock.note_read(rel, None);
    }

    pub fn is_ignored(&self, abs: &Path) -> bool {
        match abs.strip_prefix(&self.root) {
            Ok(rel) => rel.components().any(|c| {
                let s = c.as_os_str().to_string_lossy();
                IGNORED_DIRS.contains(&s.as_ref()) || (s.starts_with('.') && s.len() > 1)
            }),
            Err(_) => true,
        }
    }

    /// Walk the whole vault, index changed files and drop deleted ones.
    /// Files whose modification time and size match the index are skipped
    /// without reading them (see [`Vault::full_scan_verified`]).
    pub fn full_scan(&self) -> CoreResult<ScanReport> {
        self.scan(false)
    }

    // --- performance ---
    /// Like [`Vault::full_scan`], but reads and hashes every file even when
    /// its modification time and size are unchanged (manual "Rescan").
    pub fn full_scan_verified(&self) -> CoreResult<ScanReport> {
        self.scan(true)
    }

    /// The scan runs in write batches (other writers get in between, readers
    /// never wait), defers link resolution to the end and reports progress.
    fn scan(&self, verify: bool) -> CoreResult<ScanReport> {
        let mut report = ScanReport::default();
        let mut seen = std::collections::HashSet::new();
        let walker = WalkDir::new(&self.root).follow_links(false).into_iter().filter_entry(|e| {
            e.depth() == 0 || !self.is_ignored(e.path())
        });
        // Markdown first, canvases second (cards resolve titles), sidecars last.
        let entries: Vec<walkdir::DirEntry> = walker.filter_map(Result::ok).collect();
        // --- fidelity --- Markdown that is not a regular file is reported, not silently skipped.
        self.index.clear_problems("skipped")?;
        for e in entries.iter().filter(|e| !e.file_type().is_file() && classify(e.path()) == FileKind::Markdown) {
            let why = if e.path_is_symlink() {
                "symbolic link: not followed (open the target folder as its own vault, or copy the file)"
            } else {
                "not a regular file (e.g. a named pipe): skipped"
            };
            if let Ok(rel) = self.rel_path(e.path()) {
                self.index.set_problems(&rel, "skipped", &[why.to_string()])?;
            }
        }
        let mut files: Vec<(FileKind, PathBuf)> = entries
            .into_iter()
            .filter(|e| e.file_type().is_file())
            .map(|e| (classify(e.path()), e.into_path()))
            .filter(|(k, _)| *k != FileKind::Other)
            .collect();
        files.sort_by_key(|(k, p)| {
            let order = match k {
                FileKind::Markdown | FileKind::Asset => 0,
                FileKind::Canvas => 1,
                _ => 2,
            };
            (order, p.clone())
        });
        let states = self.index.file_states()?;
        self.index.scan_started(files.len());
        self.index.begin_bulk();
        let mut last_event = std::time::Instant::now();
        let result = (|| -> CoreResult<()> {
            let mut batch = self.index.begin_batch()?;
            for (kind, path) in files {
                let rel = self.rel_path(&path)?;
                let key = if kind == FileKind::AnnotationLayer {
                    rel.trim_end_matches(annotations::SIDECAR_SUFFIX).to_string()
                } else {
                    rel.clone()
                };
                let known = if verify { None } else { states.get(&key) };
                seen.insert(key);
                let changed = match self.index_file_inner(&path, false, Some(known)) {
                    Ok(Some(_)) => {
                        report.indexed += 1;
                        true
                    }
                    Ok(None) => {
                        report.unchanged += 1;
                        false
                    }
                    Err(e) => {
                        tracing::warn!("failed to index {rel}: {e}");
                        report.errors.push((rel, e.to_string()));
                        false
                    }
                };
                self.index.scan_step(changed);
                batch.tick()?;
                if last_event.elapsed() >= std::time::Duration::from_millis(500) {
                    last_event = std::time::Instant::now();
                    let st = self.index.scan_state();
                    self.emit(VaultEvent::ScanProgress { done: st.done, total: st.total, indexed: st.indexed });
                }
            }
            for stale in self.index.all_paths()? {
                if !seen.contains(&stale) {
                    self.index.remove_path(&stale)?;
                    report.removed += 1;
                }
            }
            batch.finish()
        })();
        let files_ms = self.index.scan_state().elapsed_ms;
        let t_resolve = std::time::Instant::now();
        let resolved = self.index.end_bulk();
        tracing::info!("scan: {} files in {files_ms} ms, links resolved in {} ms", report.indexed + report.unchanged, t_resolve.elapsed().as_millis());
        if report.indexed >= 2000 {
            // Many new rows: merge the full-text segments (faster searches afterwards).
            let t = std::time::Instant::now();
            if let Err(e) = self.index.optimize_fulltext() {
                tracing::warn!("full-text optimize: {e}");
            }
            tracing::info!("full-text index merged in {} ms", t.elapsed().as_millis());
        }
        self.index.scan_finished();
        result?;
        resolved?;
        self.emit(VaultEvent::ScanComplete {
            indexed: report.indexed,
            removed: report.removed,
            errors: report.errors.len(),
        });
        Ok(report)
    }

    /// Index a single file after a change. Returns the stored id when the file was (re)indexed.
    pub fn index_file(&self, abs: &Path) -> CoreResult<Option<String>> {
        match self.index_file_inner(abs, true, None) {
            Ok(r) => Ok(r),
            Err(e) => {
                let path = self.rel_path(abs).unwrap_or_else(|_| abs.display().to_string());
                self.emit(VaultEvent::Error { path, message: e.to_string() });
                Err(e)
            }
        }
    }

    /// `known`: during a full scan, the state the index has for this file
    /// (`Some(None)` = not indexed yet); `None` = look it up.
    fn index_file_inner(&self, abs: &Path, emit: bool, known: Option<Option<&FileState>>) -> CoreResult<Option<String>> {
        if self.is_ignored(abs) {
            return Ok(None);
        }
        let rel = self.rel_path(abs)?;
        let kind = classify(abs);
        if kind == FileKind::Other {
            return Ok(None);
        }
        if !abs.exists() {
            self.remove_file(abs)?;
            return Ok(None);
        }
        // --- onboarding --- an online-only file (File Provider "dataless") is
        // not read: that would start a download and can block the scan. It
        // keeps its last index entry and is listed under Vault health.
        if std::fs::metadata(abs).map(|m| super::cloud::is_dataless(&m)).unwrap_or(false) {
            return Ok(None);
        }
        // --- performance --- stored hash without a query during a scan
        let stored_hash = |idx: &Index| -> CoreResult<Option<String>> {
            match known {
                Some(k) => Ok(k.map(|s| s.hash.clone())),
                None => idx.hash_for_path(&rel),
            }
        };
        if matches!(kind, FileKind::Asset | FileKind::Attachment) {
            let meta = std::fs::symlink_metadata(abs)?;
            if !meta.is_file() {
                self.index.remove_path(&rel)?;
                return Ok(None);
            }
            let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
            let hash = format!("asset-{}-{mtime}", meta.len());
            if stored_hash(&self.index)?.as_deref() == Some(hash.as_str()) {
                return Ok(None);
            }
            let node_type = asset_type(abs).unwrap_or("file");
            let mut text = super::assets::extract_text(abs, node_type);
            if node_type == "image" && !rel.ends_with(".svg") && meta.len() < 40_000_000 {
                if let Some(rec) = self.recognizer() {
                    match std::fs::read(abs).map_err(|e| e.to_string()).and_then(|b| rec.recognize(&b)) {
                        Ok(lines) => text = lines.join("\n"),
                        Err(e) => tracing::warn!("text in {rel}: {e}"),
                    }
                }
            }
            let id = self.index.upsert_asset(&rel, node_type, &text, &hash)?;
            if emit {
                self.emit(VaultEvent::Indexed { path: rel, id: id.clone(), node_type: node_type.into() });
            }
            return Ok(Some(id));
        }
        // --- performance --- warm start: an unchanged modification time and
        // size means an unchanged file; it is not read or hashed.
        let stamp = std::fs::metadata(abs).ok().map(|m| {
            let mtime = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos() as i64);
            (mtime, m.len() as i64)
        });
        if kind != FileKind::AnnotationLayer {
            if let (Some(Some(k)), Some((mtime, size))) = (known, stamp) {
                if k.mtime == Some(mtime) && k.size == Some(size) {
                    return Ok(None);
                }
            }
        }
        // --- fidelity --- undecodable Markdown is reported and indexed for inspection.
        let (text, lossy) = if kind == FileKind::Markdown {
            note_encoding::for_display(std::fs::read(abs)?)
        } else {
            (std::fs::read_to_string(abs)?, false)
        };
        let hash = content_hash(&text);
        let known_hash = stored_hash(&self.index)?;
        if kind != FileKind::AnnotationLayer && known_hash.as_deref() == Some(hash.as_str()) {
            if let Some((mtime, size)) = stamp {
                self.index.set_file_state(&rel, mtime, size)?;
            }
            return Ok(None);
        }
        let (id, node_type) = match kind {
            FileKind::Markdown => {
                // --- fidelity --- lenient parse, path-derived ids, ids kept across moves
                let parsed = markdown::parse_note(&text, &rel);
                let mut node = parsed.node;
                if !parsed.explicit_id && known_hash.is_none() {
                    if let Some(id) = self.moved_id(&rel, &hash)? {
                        node.frontmatter.id = id;
                    }
                }
                // --- conventions/ux --- the vault's client/status vocabulary, index only
                self.conventions().apply(&rel, &mut node.frontmatter);
                // --- work (Trello/Jira) --- what the automation rules compare against
                let before = if emit { self.index.get_summary_by_path(&rel)?.or(self.index.get_summary(&node.frontmatter.id)?) } else { None };
                let id = self.index.upsert_markdown(&rel, &node, &hash)?;
                self.note_secrets(&rel, Some(&text)); // --- data safety ---
                self.index.set_problems(&rel, "frontmatter", &parsed.problems)?;
                let encoding = if lossy { vec!["not valid UTF-8: indexed with replacement characters; read-only in UnboundSlate".to_string()] } else { vec![] };
                self.index.set_problems(&rel, "encoding", &encoding)?;
                if emit {
                    self.observe_indexed(before.as_ref(), &id, &node);
                }
                // Live cards on boards show this node's title: refresh their topology.
                for canvas_path in self.index.canvases_referencing(&id)? {
                    if canvas_path != rel {
                        let _ = self.reindex_canvas_rel(&canvas_path);
                    }
                }
                (id, node.frontmatter.node_type.as_str().to_string())
            }
            FileKind::Canvas => {
                let canvas = super::excalidraw::parse_board(&rel, &text)?; // --- agent tooling ---
                let resolve = |r: &str| self.index.resolve(r).ok().flatten().map(|s| s.title);
                let topo = canvas::topology(&canvas, &resolve);
                (self.index.upsert_canvas(&rel, &canvas, &topo, &hash)?, "canvas".to_string())
            }
            FileKind::AnnotationLayer => {
                let mut layer = annotations::parse_layer(&text)?;
                let asset_rel = rel.trim_end_matches(annotations::SIDECAR_SUFFIX).to_string();
                layer.asset = asset_rel.clone();
                self.index.upsert_annotation_layer(&layer)?;
                (asset_rel, "annotation_layer".to_string())
            }
            FileKind::Asset | FileKind::Attachment | FileKind::Other => return Ok(None),
        };
        if let (Some((mtime, size)), true) = (stamp, kind != FileKind::AnnotationLayer) {
            self.index.set_file_state(&rel, mtime, size)?;
        }
        if emit {
            self.emit(VaultEvent::Indexed { path: rel, id: id.clone(), node_type });
        }
        Ok(Some(id))
    }

    fn reindex_canvas_rel(&self, rel: &str) -> CoreResult<()> {
        let abs = self.abs_path(rel)?;
        let text = std::fs::read_to_string(&abs)?;
        let canvas = super::excalidraw::parse_board(rel, &text)?; // --- agent tooling ---
        let resolve = |r: &str| self.index.resolve(r).ok().flatten().map(|s| s.title);
        let topo = canvas::topology(&canvas, &resolve);
        self.index.upsert_canvas(rel, &canvas, &topo, &content_hash(&text))?;
        Ok(())
    }

    pub fn remove_file(&self, abs: &Path) -> CoreResult<()> {
        let rel = self.rel_path(abs)?;
        if classify(abs) == FileKind::AnnotationLayer {
            self.index.remove_annotation_layer(rel.trim_end_matches(annotations::SIDECAR_SUFFIX))?;
        } else {
            self.index.remove_path(&rel)?;
            self.note_secrets(&rel, None); // --- data safety ---
        }
        self.emit(VaultEvent::Removed { path: rel });
        Ok(())
    }

    // --- data safety ---
    fn note_secrets(&self, rel: &str, text: Option<&str>) {
        let mut cache = self.secrets.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(map) = cache.as_mut() {
            match text.map(super::secret_scan::find).filter(|h| !h.is_empty()) {
                Some(hits) => {
                    map.insert(rel.to_string(), hits);
                }
                None => {
                    map.remove(rel);
                }
            }
        }
    }

    // --- data safety ---
    /// Notes that hold likely secrets (path and findings), sorted by path.
    pub fn secret_findings(&self) -> Vec<(String, Vec<super::secret_scan::SecretHit>)> {
        let mut cache = self.secrets.lock().unwrap_or_else(|p| p.into_inner());
        if cache.is_none() {
            let mut map = std::collections::HashMap::new();
            for path in self.index.all_paths().unwrap_or_default() {
                if classify(Path::new(&path)) != FileKind::Markdown {
                    continue;
                }
                let Ok(abs) = self.abs_path(&path) else { continue };
                let Ok(text) = std::fs::read_to_string(abs) else { continue };
                let hits = super::secret_scan::find(&text);
                if !hits.is_empty() {
                    map.insert(path, hits);
                }
            }
            *cache = Some(map);
        }
        let mut out: Vec<_> = cache.as_ref().map(|m| m.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    /// Write a file atomically (temp file + rename) inside the vault.
    // --- data safety --- under the vault write lock, with a unique temp
    // file that is flushed before the rename, refusing symlinks and paths
    // outside the vault, and refusing to overwrite a file that changed on
    // disk since this lock holder read it (`CoreError::Conflict`).
    pub fn write_file(&self, rel: &str, contents: &str) -> CoreResult<PathBuf> {
        self.write_encoded(rel, contents, Encoding::Utf8)
    }

    // --- vault continuity --- remember physical bytes for the external-write check.
    pub(super) fn write_encoded(&self, rel: &str, contents: &str, encoding: Encoding) -> CoreResult<PathBuf> {
        let _guard = self.write_lock()?;
        let abs = self.writable_path(rel)?;
        if encoding != Encoding::Utf8 && self.journal_active() {
            return Err(CoreError::Invalid("Edit UTF-16 notes in the page editor.".into()));
        }
        let expected = self.write_lock.expected(rel);
        if expected.is_some() || classify(&abs) == FileKind::Markdown {
            let disk = match std::fs::read(&abs) {
                Ok(bytes) => Some(bytes),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => return Err(e.into()),
            };
            if disk.as_ref().is_some_and(|b| Encoding::detect(b) != encoding ||
                (classify(&abs) == FileKind::Markdown && encoding == Encoding::Utf8 && std::str::from_utf8(b).is_err())) {
                return Err(CoreError::Conflict(format!("{rel}: the file encoding differs; reopen the page to edit it.")));
            }
            if expected.is_some_and(|hash| disk.as_deref().map(super::index::bytes_hash) != hash) {
                return Err(CoreError::Conflict(format!(
                    "{rel} was changed by another program while it was being edited; nothing was written. Read it again and retry."
                )));
            }
        }
        self.journal_before(rel, &abs);
        if let Some(parent) = abs.parent() {
            std::fs::create_dir_all(parent)?;
            // create_dir_all may have followed a link created meanwhile.
            self.ensure_contained(parent, rel)?;
        }
        let bytes = encoding.encode(contents);
        super::writelock::atomic_write(&abs, &bytes)?;
        self.write_lock.note_read(rel, Some(super::index::bytes_hash(&bytes)));
        self.journal_after(rel, Some(contents));
        Ok(abs)
    }

    /// Run `f` and collect every file it writes, trashes or restores on this
    /// thread. Used to make agent actions auditable and undoable.
    pub fn journaled<R>(&self, f: impl FnOnce() -> CoreResult<R>) -> (CoreResult<R>, Vec<FileChange>) {
        let thread = std::thread::current().id();
        {
            let mut j = self.journal.lock().unwrap_or_else(|p| p.into_inner());
            j.retain(|j| j.thread != thread);
            j.push(Journal { thread, changes: Vec::new() });
        }
        let result = f();
        let changes = {
            let mut j = self.journal.lock().unwrap_or_else(|p| p.into_inner());
            let pos = j.iter().position(|j| j.thread == thread);
            pos.map(|p| j.remove(p).changes).unwrap_or_default()
        };
        // Files written and then put back unchanged are not changes.
        let changes = changes
            .into_iter()
            .filter(|c| c.before.as_deref().map(content_hash) != c.after_hash)
            .collect();
        (result, changes)
    }

    // --- work (Trello/Jira) ---
    /// Whether a journaled write is running on this thread.
    pub(crate) fn journal_active(&self) -> bool {
        let thread = std::thread::current().id();
        self.journal.lock().unwrap_or_else(|p| p.into_inner()).iter().any(|j| j.thread == thread)
    }

    fn journal_before(&self, rel: &str, abs: &Path) {
        let mut guard = self.journal.lock().unwrap_or_else(|p| p.into_inner());
        let Some(j) = guard.iter_mut().find(|j| j.thread == std::thread::current().id()) else { return };
        if j.changes.iter().any(|c| c.path == rel) {
            return;
        }
        let before = std::fs::read_to_string(abs).ok();
        let after_hash = before.as_deref().map(content_hash);
        j.changes.push(FileChange { path: rel.to_string(), after: before.clone(), before, after_hash });
    }

    fn journal_after(&self, rel: &str, contents: Option<&str>) {
        let mut guard = self.journal.lock().unwrap_or_else(|p| p.into_inner());
        let Some(j) = guard.iter_mut().find(|j| j.thread == std::thread::current().id()) else { return };
        if let Some(c) = j.changes.iter_mut().find(|c| c.path == rel) {
            c.after_hash = contents.map(content_hash);
            c.after = contents.map(str::to_string);
        }
    }

    /// Store a binary asset (image, PDF, audio) under `assets/` with a free
    /// name derived from `name`, index it (images are read by OCR) and
    /// return its vault path.
    pub fn add_asset(&self, name: &str, bytes: &[u8]) -> CoreResult<String> {
        let file = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let (stem, ext) = file.rsplit_once('.').map_or((file, ""), |(a, b)| (a, b));
        let ext = ext.to_ascii_lowercase();
        if asset_type(Path::new(&format!("x.{ext}"))).is_none() {
            return Err(CoreError::Invalid(format!("`{file}` is not an image, PDF or audio file")));
        }
        if bytes.len() > 100 * 1024 * 1024 {
            return Err(CoreError::Invalid("files over 100 MB are not imported".into()));
        }
        // --- data safety --- locked, contained, unique temp file.
        let guard = self.write_lock()?;
        let rel = self.unique_path("assets", if stem.trim().is_empty() { "image" } else { stem }, &format!(".{ext}"))?;
        let abs = self.writable_path(&rel)?;
        if let Some(parent) = abs.parent() {
            std::fs::create_dir_all(parent)?;
        }
        super::writelock::atomic_write(&abs, bytes)?;
        drop(guard);
        self.index_file(&abs)?;
        Ok(rel)
    }

    /// Move a file into `.unboundslate/trash/<timestamp>/<rel>` and drop it
    /// from the index. Nothing is deleted, so the move can be undone with
    /// [`Vault::restore_file`]. Returns the trash path (vault-relative).
    pub fn trash_file(&self, rel: &str) -> CoreResult<String> {
        let _guard = self.write_lock()?; // --- data safety ---
        let abs = self.abs_path(rel)?;
        if !abs.is_file() {
            return Err(CoreError::NotFound(rel.to_string()));
        }
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%3f");
        let trash_rel = format!("{META_DIR}/trash/{stamp}/{rel}");
        let dest = self.root.join(&trash_rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        self.journal_before(rel, &abs);
        std::fs::rename(&abs, &dest)?;
        self.journal_after(rel, None);
        self.remove_file(&abs)?;
        Ok(trash_rel)
    }

    /// Move a trashed file back to `rel` and index it again.
    pub fn restore_file(&self, trash_rel: &str, rel: &str) -> CoreResult<Option<String>> {
        let prefix = format!("{META_DIR}/trash/");
        if !trash_rel.starts_with(&prefix) {
            return Err(CoreError::Invalid(format!("`{trash_rel}` is not in the trash")));
        }
        let _guard = self.write_lock()?; // --- data safety ---
        let src = self.abs_path(trash_rel)?;
        let dest = self.writable_path(rel)?;
        if dest.exists() {
            return Err(CoreError::Invalid(format!("`{rel}` already exists")));
        }
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        self.journal_before(rel, &dest);
        std::fs::rename(&src, &dest)?;
        self.journal_after(rel, std::fs::read_to_string(&dest).ok().as_deref());
        self.index_file(&dest)
    }

    /// Write a node, then index it. Returns the indexed id.
    ///
    /// --- fidelity --- An existing file changes only where the node differs
    /// (see [`markdown::render_node`]); an unchanged node writes nothing.
    /// Files that are not valid UTF-8 are never rewritten.
    pub fn write_node(&self, rel: &str, node: &Node) -> CoreResult<String> {
        let original = self.current_text(rel)?;
        let text = markdown::render_node(original.as_deref(), node, rel)?.text;
        if original.as_deref() == Some(text.as_str()) {
            let id = self.index.get_summary_by_path(rel)?.map(|s| s.id);
            return Ok(id.unwrap_or_else(|| node.frontmatter.id.clone()));
        }
        let abs = self.write_file(rel, &text)?;
        Ok(self.index_file(&abs)?.unwrap_or_else(|| node.frontmatter.id.clone()))
    }

    // --- fidelity ---
    /// Current text of a vault file (None when it does not exist). Refuses
    /// files that are not valid UTF-8, so they are never rewritten lossily.
    pub fn current_text(&self, rel: &str) -> CoreResult<Option<String>> {
        let abs = self.abs_path(rel)?;
        let text = match std::fs::read(&abs) {
            Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| {
                CoreError::Invalid(format!("`{rel}` is not valid UTF-8 text; UnboundSlate does not rewrite it"))
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }?;
        // --- data safety --- while the write lock is held, remember what was read
        self.write_lock.note_read(rel, text.as_deref().map(content_hash));
        Ok(text)
    }

    // --- vault continuity --- desktop edits preserve the existing encoding. Agent
    // writers still validate UTF-8 with current_text for their text journal.
    pub(super) fn editor_text(&self, rel: &str) -> CoreResult<(Option<String>, Encoding)> {
        let bytes = match std::fs::read(self.abs_path(rel)?) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.note_absent(rel);
                return Ok((None, Encoding::Utf8));
            }
            Err(e) => return Err(e.into()),
        };
        let encoding = Encoding::detect(&bytes);
        self.write_lock.note_read(rel, Some(super::index::bytes_hash(&bytes)));
        let text = encoding.decode(bytes).map_err(|_| CoreError::Invalid(format!("{rel} has an unsupported text encoding; editing is disabled.")))?;
        Ok((Some(text), encoding))
    }

    /// The id a new, id-less note at `rel` takes over from a moved file:
    /// exactly one note with the same content that is gone from its path,
    /// and that kept either its file name (moved) or its folder (renamed).
    fn moved_id(&self, rel: &str, hash: &str) -> CoreResult<Option<String>> {
        let dir = |p: &str| p.rsplit_once('/').map(|(d, _)| markdown::link_key(d)).unwrap_or_default();
        let name = |p: &str| markdown::link_key(&markdown::note_stem(p));
        let gone: Vec<(String, String, bool)> = self
            .index
            .moved_id_candidates(hash)?
            .into_iter()
            .filter(|(_, p, _)| p != rel && !self.root.join(p).exists())
            .filter(|(_, p, _)| name(p) == name(rel) || dir(p) == dir(rel))
            .collect();
        if gone.len() != 1 {
            return Ok(None);
        }
        let (id, path, indexed) = gone.into_iter().next().expect("one candidate");
        if indexed {
            self.index.remove_path(&path)?;
        }
        self.index.forget_removal(&id)?;
        Ok(Some(id))
    }

    pub fn read_node(&self, reference: &str) -> CoreResult<(NodeSummary, Node)> {
        let summary = self
            .index
            .resolve(reference)?
            .ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        if summary.kind != "markdown" {
            return Err(CoreError::Invalid(format!("`{}` is a {}, not a Markdown node", summary.title, summary.kind)));
        }
        // --- fidelity --- same lenient reading as the index; the id is the indexed one
        // (--- data safety --- current_text remembers the hash for the write's check)
        let text = self.current_text(&summary.path)?.ok_or_else(|| CoreError::NotFound(summary.path.clone()))?;
        let mut node = markdown::parse_note(&text, &summary.path).node;
        node.frontmatter.id = summary.id.clone();
        Ok((summary, node))
    }

    /// A free vault-relative path for a new file in `folder` named after `title`.
    pub fn unique_path(&self, folder: &str, title: &str, ext: &str) -> CoreResult<String> {
        let folder = folder.trim_matches('/');
        let base = slugify(title);
        for n in 0..1000 {
            let name = if n == 0 { format!("{base}{ext}") } else { format!("{base}-{n}{ext}") };
            let rel = if folder.is_empty() { name } else { format!("{folder}/{name}") };
            if !self.abs_path(&rel)?.exists() {
                return Ok(rel);
            }
        }
        Err(CoreError::Invalid(format!("no free file name for `{title}`")))
    }

    pub fn create_note(&self, title: &str, folder: &str, node_type: NodeType, body: &str) -> CoreResult<(String, String)> {
        markdown::ensure_valid_title(title)?;
        let fm = Frontmatter::new(title, node_type);
        // --- conventions/ux --- human-readable file names in vaults that use them
        let rel = self.conventional_path("note", None, title, Some(folder))?;
        let body = if body.is_empty() { format!("# {title}\n\n") } else { body.to_string() };
        let id = self.write_node(&rel, &Node::new(fm, body))?;
        Ok((id, rel))
    }

    /// Create or update a task node. Only fields that are `Some` are changed.
    pub fn upsert_task(&self, input: TaskInput) -> CoreResult<NodeSummary> {
        let _guard = self.write_lock()?; // --- data safety ---
        // --- conventions/ux --- a `- [ ]` line in a note (`cb:<note>:<line>`) only ticks
        if let Some(id) = input.id.as_deref().filter(|i| i.starts_with("cb:")) {
            return self.upsert_checkbox_task(id, &input);
        }
        let (rel, _, node) = self.plan_task(input)?;
        let id = self.write_node(&rel, &node)?;
        self.index.get_summary(&id)?.ok_or_else(|| CoreError::NotFound(id))
    }

    // --- data safety ---
    /// What `upsert_task` would write: the path, the file before (None when
    /// new) and the node. Writes nothing (used for dry runs).
    pub fn plan_task(&self, input: TaskInput) -> CoreResult<(String, Option<String>, Node)> {
        let existing = match input.id.as_deref() {
            Some(r) if !r.trim().is_empty() => Some(self.read_node(r)?),
            _ => None,
        };
        let mut before = None;
        let (rel, mut node) = match existing {
            Some((summary, node)) => {
                before = std::fs::read_to_string(self.abs_path(&summary.path)?).ok();
                (summary.path, node)
            }
            None => {
                let title = input
                    .title
                    .clone()
                    .filter(|t| !t.trim().is_empty())
                    .ok_or_else(|| CoreError::Invalid("`title` is required to create a task".into()))?;
                // --- conventions/ux --- folder and file name from the vault's conventions
                let rel = self.conventional_path("task", input.client.as_deref().filter(|c| !c.is_empty()), &title, input.folder.as_deref())?;
                let mut fm = Frontmatter::new(title.clone(), NodeType::Task);
                fm.status = Some("todo".into());
                self.conventions().write_client(&mut fm, input.client.as_deref());
                (rel, Node::new(fm, format!("# {title}\n\n")))
            }
        };
        let fm = &mut node.frontmatter;
        if let Some(t) = input.title.filter(|t| !t.trim().is_empty()) {
            fm.title = t;
        }
        if let Some(t) = input.node_type {
            fm.node_type = t.parse().unwrap_or(NodeType::Task);
        }
        if let Some(v) = input.client {
            // --- conventions/ux --- keep the vault's own client key (`customer:`) when it has one
            let key = self.conventions().client_fields.iter().find(|k| k.as_str() != "client" && fm.extra.contains_key(k.as_str())).cloned();
            match key {
                Some(k) if !v.is_empty() => {
                    fm.extra.insert(k, serde_yaml::Value::String(v));
                }
                Some(k) => {
                    fm.extra.remove(&k);
                    fm.client = None;
                }
                None if fm.client.is_none() && !v.is_empty() && self.conventions().write_client_field != "client" => {
                    let k = self.conventions().write_client_field.clone();
                    fm.extra.insert(k, serde_yaml::Value::String(v));
                }
                None => fm.client = (!v.is_empty()).then_some(v),
            }
        }
        if let Some(v) = input.project {
            fm.project = (!v.is_empty()).then_some(v);
        }
        if let Some(v) = input.status {
            fm.status = Some(v);
        }
        if let Some(v) = input.priority_score {
            fm.priority_score = Some(v);
        }
        if let Some(v) = input.due_date {
            fm.due_date = if v.is_empty() { None } else { Some(v.parse::<DueDate>()?) };
        }
        if let Some(v) = input.start_date {
            fm.start_date = if v.is_empty() { None } else { Some(v.parse::<DueDate>()?) };
        }
        if let Some(v) = input.duration_minutes {
            fm.duration_minutes = Some(v);
        }
        if let Some(v) = input.github_issue_url {
            fm.github_issue_url = (!v.is_empty()).then_some(v);
        }
        if let Some(v) = input.gcal_event_id {
            fm.gcal_event_id = (!v.is_empty()).then_some(v);
        }
        if let Some(v) = input.tags {
            fm.tags = v;
        }
        if let Some(v) = input.relations {
            fm.relations = v;
        }
        if let Some(b) = input.body {
            node.body = b;
        }
        if let Some(a) = input.append {
            if !node.body.ends_with('\n') && !node.body.is_empty() {
                node.body.push('\n');
            }
            node.body.push_str(&a);
            node.body.push('\n');
        }
        // --- work (Trello/Jira) ---
        if let Some(p) = input.story_points {
            if !p.is_finite() || p > 1000.0 {
                return Err(CoreError::Invalid(format!("`story_points` must be a number from 0 to 1000, got {p}")));
            }
            if p < 0.0 {
                node.frontmatter.extra.remove("story_points");
            } else {
                let v = if p.fract() == 0.0 { serde_yaml::Value::from(p as u64) } else { serde_yaml::Value::from(p) };
                node.frontmatter.extra.insert("story_points".into(), v);
            }
        }
        if let Some(r) = input.repeat {
            if r.trim().is_empty() {
                node.frontmatter.extra.remove("repeat");
            } else {
                super::recurrence::parse(&r)?;
                node.frontmatter.extra.insert("repeat".into(), serde_yaml::Value::String(r.trim().to_string()));
            }
        }
        if before.is_none() {
            self.writable_path(&rel)?;
            self.note_absent(&rel);
        }
        Ok((rel, before, node))
    }

    /// Resolve `![[Note#^block]]` and `![[Note#Heading]]` transclusions.
    pub(crate) fn transclusions(&self, body: &str, source_path: &str) -> Vec<Transclusion> {
        markdown::extract_wikilinks(body)
            .into_iter()
            .filter(|l| l.embed)
            .map(|l| {
                // --- fidelity --- Obsidian's pick for links (same folder first), never an error
                let target = self.index.resolve_link(&l.target, source_path).ok().flatten();
                let content = target.as_ref().and_then(|t| {
                    if let Some(b) = &l.block_id {
                        self.index.block(&t.id, b).ok().flatten()
                    } else {
                        let body = self.index.body(&t.id).ok().flatten()?;
                        match &l.heading {
                            Some(h) => markdown::section_under_heading(&body, h),
                            None => Some(body),
                        }
                    }
                });
                Transclusion {
                    target: l.target,
                    target_id: target.map(|t| t.id),
                    heading: l.heading,
                    block_id: l.block_id,
                    content,
                }
            })
            .collect()
    }

    /// Everything about one node except the semantic "related" notes (those
    /// are a separate, slower query: [`Vault::related_to`]).
    pub fn node_context(&self, reference: &str) -> CoreResult<NodeContext> {
        self.node_context_with(reference, false)
    }

    // --- performance --- `related` only on request (it is a semantic search).
    pub fn node_context_with(&self, reference: &str, include_related: bool) -> CoreResult<NodeContext> {
        let node = self
            .index
            .resolve(reference)?
            .ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        let body = self.index.body(&node.id)?.unwrap_or_default();
        let canvas_topology = if node.kind == "canvas" {
            self.index.canvas(&node.id)?.map(|(_, t)| t)
        } else {
            None
        };
        Ok(NodeContext {
            frontmatter: self.index.frontmatter_json(&node.id)?.unwrap_or(serde_json::Value::Null),
            outgoing: self.index.outgoing(&node.id)?,
            backlinks: self.index.backlinks(&node.id)?,
            transclusions: if node.kind == "markdown" { self.transclusions(&body, &node.path) } else { vec![] },
            unlinked_mentions: self.index.unlinked_mentions(&node.id)?,
            open_blockers: self.index.open_blockers(&node.id)?,
            secrets_warning: super::secret_scan::warning(&body),
            related: if include_related { self.related(&node, &body, 6) } else { vec![] },
            canvas_topology,
            body,
            node,
        })
    }

    // --- performance ---
    /// Related notes of a node given by reference (lazy part of the note view).
    pub fn related_to(&self, reference: &str, limit: usize) -> CoreResult<Vec<NodeSummary>> {
        let node = self.index.resolve(reference)?.ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        let body = self.index.body(&node.id)?.unwrap_or_default();
        Ok(self.related(&node, &body, limit))
    }

    /// Notes whose meaning is closest to this one, without the ones it links
    /// to or that link to it (those are already in the context).
    pub fn related(&self, node: &NodeSummary, body: &str, limit: usize) -> Vec<NodeSummary> {
        let text: String = markdown::plain_text(body).chars().take(700).collect();
        let query = format!("{}\n{}", node.title, text);
        let linked: std::collections::HashSet<String> = self
            .index
            .outgoing(&node.id)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|l| l.target_id)
            .chain(self.index.backlinks(&node.id).unwrap_or_default().into_iter().map(|l| l.source_id))
            .collect();
        let filter = NodeFilter { limit: Some(limit + linked.len() + 1), ..Default::default() };
        self.index
            .search(&query, &filter, super::index::SearchMode::Semantic)
            .unwrap_or_default()
            .into_iter()
            .filter(|n| n.id != node.id && !linked.contains(&n.id) && n.node_type != "template")
            .take(limit)
            .collect()
    }

    pub fn canvas_topology(&self, reference: &str) -> CoreResult<(NodeSummary, Topology)> {
        let node = self
            .index
            .resolve(reference)?
            .filter(|n| n.kind == "canvas")
            .ok_or_else(|| CoreError::NotFound(format!("canvas `{reference}`")))?;
        let (_, topo) = self
            .index
            .canvas(&node.id)?
            .ok_or_else(|| CoreError::NotFound(format!("canvas `{reference}`")))?;
        Ok((node, topo))
    }

    pub fn list_canvases(&self) -> CoreResult<Vec<NodeSummary>> {
        self.index.list_all(&NodeFilter { kind: Some("canvas".into()), ..Default::default() })
    }

    pub fn annotation_layer(&self, asset_rel: &str) -> CoreResult<AnnotationLayer> {
        let abs = annotations::sidecar_path(&self.abs_path(asset_rel)?);
        if !abs.exists() {
            return Ok(AnnotationLayer { version: 1, asset: asset_rel.into(), annotations: vec![] });
        }
        let mut layer = annotations::parse_layer(&std::fs::read_to_string(abs)?)?;
        layer.asset = asset_rel.into();
        Ok(layer)
    }

    pub fn save_annotation_layer(&self, layer: &AnnotationLayer) -> CoreResult<()> {
        let sidecar = format!("{}{}", layer.asset, annotations::SIDECAR_SUFFIX);
        let abs = self.write_file(&sidecar, &annotations::serialize_layer(layer)?)?;
        self.index_file(&abs)?;
        Ok(())
    }

    /// Highlights of one asset (by vault path, or a node that embeds it), or of all assets.
    pub fn pdf_highlights(&self, asset: Option<&str>) -> CoreResult<Vec<HighlightReport>> {
        let asset = match asset.map(str::trim).filter(|a| !a.is_empty()) {
            None => None,
            Some(a) if self.abs_path(a).map(|p| p.exists()).unwrap_or(false) => Some(a.to_string()),
            Some(a) => {
                // A note reference: use the first asset it embeds.
                let node = self.index.resolve(a)?.ok_or_else(|| CoreError::NotFound(a.to_string()))?;
                let body = self.index.body(&node.id)?.unwrap_or_default();
                let embedded = markdown::extract_wikilinks(&body)
                    .into_iter()
                    .map(|l| l.target)
                    .find(|t| t.ends_with(".pdf") || t.ends_with(".png") || t.ends_with(".jpg"))
                    .ok_or_else(|| CoreError::NotFound(format!("`{a}` embeds no PDF or image")))?;
                Some(embedded)
            }
        };
        let layers = self.index.annotation_layers(asset.as_deref())?;
        Ok(layers
            .into_iter()
            .map(|layer| {
                let highlights = annotations::extract(&layer);
                HighlightReport { markdown: annotations::to_markdown(&highlights), asset: layer.asset, highlights }
            })
            .collect())
    }

    /// Write the `## Extracted Highlights & Annotations` block of every note
    /// that embeds `asset_rel`. Returns the ids of updated notes.
    pub fn sync_highlight_blocks(&self, asset_rel: &str) -> CoreResult<Vec<String>> {
        let _guard = self.write_lock()?; // --- data safety ---
        let layer = self.annotation_layer(asset_rel)?;
        let md = annotations::to_markdown(&annotations::extract(&layer));
        let mut updated = Vec::new();
        let embedders: Vec<NodeSummary> = self
            .index
            // --- performance --- no row cap
            .list_all(&NodeFilter { kind: Some("markdown".into()), ..Default::default() })?
            .into_iter()
            .filter(|n| {
                self.index
                    .body(&n.id)
                    .ok()
                    .flatten()
                    .map(|b| markdown::extract_wikilinks(&b).iter().any(|l| l.embed && l.target == asset_rel))
                    .unwrap_or(false)
            })
            .collect();
        for n in embedders {
            let (_, mut node) = self.read_node(&n.id)?;
            let new_body = markdown::upsert_section(&node.body, annotations::EXTRACT_HEADING, &md);
            if new_body != node.body {
                node.body = new_body;
                updated.push(self.write_node(&n.path, &node)?);
            }
        }
        Ok(updated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        (dir, v)
    }

    #[test]
    fn slugs_are_file_safe() {
        assert_eq!(slugify("API-Konzept: finalisieren!"), "api-konzept-finalisieren");
        assert_eq!(slugify("Über Größe"), "ueber-groesse");
        assert_eq!(slugify("///"), "untitled");
    }

    #[test]
    fn paths_cannot_escape() {
        let (_d, v) = vault();
        assert!(v.abs_path("../etc/passwd").is_err());
        assert!(v.abs_path("/etc/passwd").is_err());
        assert!(v.abs_path("notes/a.md").is_ok());
    }

    #[test]
    fn scan_indexes_and_removes_files() {
        let (dir, v) = vault();
        std::fs::create_dir_all(dir.path().join("notes")).unwrap();
        std::fs::write(dir.path().join("notes/a.md"), "# A\n[[B]]").unwrap();
        std::fs::write(dir.path().join("notes/B.md"), "---\ntitle: B\n---\nbody").unwrap();
        std::fs::create_dir_all(dir.path().join(".obsidian")).unwrap();
        std::fs::write(dir.path().join(".obsidian/x.md"), "ignored").unwrap();
        let r = v.full_scan().unwrap();
        assert_eq!(r.indexed, 2);
        assert_eq!(v.index.stats().unwrap().unresolved_links, 0);
        let again = v.full_scan().unwrap();
        assert_eq!((again.indexed, again.unchanged), (0, 2));
        std::fs::remove_file(dir.path().join("notes/B.md")).unwrap();
        assert_eq!(v.full_scan().unwrap().removed, 1);
    }

    #[test]
    fn upsert_task_creates_and_updates_files() {
        let (dir, v) = vault();
        let created = v
            .upsert_task(TaskInput {
                title: Some("Draft API spec".into()),
                client: Some("Acme Corp".into()),
                due_date: Some("2026-12-01T10:00".into()),
                duration_minutes: Some(90),
                tags: Some(vec!["arch".into()]),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(created.path, "clients/acme-corp/tasks/draft-api-spec.md");
        assert_eq!(created.status.as_deref(), Some("todo"));
        let updated = v
            .upsert_task(TaskInput { id: Some(created.id.clone()), status: Some("done".into()), append: Some("- [x] reviewed".into()), ..Default::default() })
            .unwrap();
        assert_eq!(updated.status.as_deref(), Some("done"));
        let text = std::fs::read_to_string(dir.path().join(&created.path)).unwrap();
        assert!(text.contains("status: done"));
        assert!(text.contains("due_date: 2026-12-01T10:00"));
        assert!(text.contains("- [x] reviewed"));
        assert!(v.upsert_task(TaskInput { due_date: Some("soon".into()), title: Some("x".into()), ..Default::default() }).is_err());
        assert!(v.upsert_task(TaskInput::default()).is_err());
    }

    #[test]
    fn trash_and_restore_round_trip() {
        let (dir, v) = vault();
        let t = v.upsert_task(TaskInput { title: Some("Throwaway".into()), ..Default::default() }).unwrap();
        let trash = v.trash_file(&t.path).unwrap();
        assert!(trash.starts_with(".unboundslate/trash/"));
        assert!(!dir.path().join(&t.path).exists());
        assert!(v.index.get_summary(&t.id).unwrap().is_none());
        assert!(v.full_scan().unwrap().indexed == 0, "trash is ignored by the scanner");
        assert_eq!(v.restore_file(&trash, &t.path).unwrap().as_deref(), Some(t.id.as_str()));
        assert!(v.index.get_summary(&t.id).unwrap().is_some());
        assert!(v.restore_file("notes/x.md", "y.md").is_err());
        assert!(v.trash_file("../outside.md").is_err());
    }

    #[test]
    fn context_resolves_transclusions() {
        let (dir, v) = vault();
        std::fs::write(dir.path().join("spec.md"), "---\nid: spec\ntitle: Spec\n---\n## Scope\n\nOnly EU. ^scope\n\n## Other\n\nx\n").unwrap();
        std::fs::write(dir.path().join("offer.md"), "---\nid: offer\ntitle: Offer\n---\n![[Spec#^scope]]\n![[Spec#Scope]]\n").unwrap();
        v.full_scan().unwrap();
        let ctx = v.node_context("Offer").unwrap();
        assert_eq!(ctx.transclusions[0].content.as_deref(), Some("Only EU."));
        assert_eq!(ctx.transclusions[1].content.as_deref(), Some("Only EU. ^scope"));
        let spec = v.node_context("spec").unwrap();
        assert_eq!(spec.backlinks.len(), 2);
    }

    #[test]
    fn highlight_blocks_are_written_into_embedding_notes() {
        let (dir, v) = vault();
        std::fs::create_dir_all(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets/rfp.pdf"), b"%PDF-1.4\n").unwrap();
        std::fs::write(dir.path().join("rfp-notes.md"), "---\nid: rn\ntitle: RFP notes\n---\n![[assets/rfp.pdf]]\n").unwrap();
        std::fs::write(
            dir.path().join("assets/rfp.pdf.annotations.json"),
            r##"{"asset":"assets/rfp.pdf","annotations":[{"id":"h1","kind":"highlight","page":2,"text":"SSO is mandatory","color":"#F59E0B"}]}"##,
        )
        .unwrap();
        v.full_scan().unwrap();
        let reports = v.pdf_highlights(Some("RFP notes")).unwrap();
        assert_eq!(reports[0].highlights[0].text.as_deref(), Some("SSO is mandatory"));
        assert_eq!(v.sync_highlight_blocks("assets/rfp.pdf").unwrap(), vec!["rn"]);
        let text = std::fs::read_to_string(dir.path().join("rfp-notes.md")).unwrap();
        assert!(text.contains("## Extracted Highlights & Annotations\n\n### Page 2\n\n- **Highlight (amber)**: \"SSO is mandatory\""));
        // Idempotent.
        assert!(v.sync_highlight_blocks("assets/rfp.pdf").unwrap().is_empty());
    }
}
