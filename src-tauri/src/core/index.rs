//! SQLite index (FTS5 full-text + local vector store + link graph).
//!
//! The index is a derived cache: it can always be deleted and rebuilt from
//! the files in the vault. It lives in `<vault>/.unboundslate/index.sqlite`.
//!
//! --- performance ---
//! Concurrency: one writer connection (behind a re-entrant lock, so a full
//! scan can hold it across a batch of files and still call the index's own
//! methods) plus a small pool of read-only connections. SQLite runs in WAL
//! mode, so reads never wait for indexing; they see the last committed batch.
//! Link resolution is incremental (only links that can be affected by the
//! changed file) and, after a full scan, done once in Rust with hash maps.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::time::{Duration, Instant};

use parking_lot::{ReentrantMutex, ReentrantMutexGuard};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::annotations::AnnotationLayer;
use super::canvas::{Canvas, Topology};
use super::embedding::{self, Embedder, HashingEmbedder};
use super::error::{CoreError, CoreResult};
use super::markdown;
use super::node::Node;
use super::vecindex::{self, VecCache};

// --- fidelity --- 3: NFC/case-insensitive match keys, display titles, index problems.
// --- performance --- 4: bodies in their own table, reversed match paths for the
// suffix link rule, file mtime/size for the warm-start fast path, passage
// signatures for semantic search.
const SCHEMA_VERSION: i64 = 4;

const TABLES: &[&str] = &[
    "nodes", "nodes_fts", "links", "blocks", "checkboxes", "canvases", "annotation_layers", "embeddings", "chunks", "bodies", "chunk_sig", "index_problems",
    "recent_removals",
];

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    rkey_path TEXT NOT NULL,       -- key_path reversed (indexed suffix lookups)
    stem TEXT NOT NULL,
    kind TEXT NOT NULL,            -- markdown | canvas | asset
    title TEXT NOT NULL,
    node_type TEXT NOT NULL,
    client TEXT,
    project TEXT,
    status TEXT,
    priority_score REAL,
    due_date TEXT,
    duration_minutes INTEGER,
    gcal_event_id TEXT,
    github_issue_url TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    frontmatter TEXT NOT NULL DEFAULT '{}',
    content_hash TEXT NOT NULL,
    file_mtime INTEGER,
    file_size INTEGER,
    indexed_at TEXT NOT NULL,
    -- --- fidelity --- match keys (NFC, lowercase, without .md): Obsidian rules
    key_path TEXT NOT NULL DEFAULT '',
    key_stem TEXT NOT NULL DEFAULT '',
    key_dir TEXT NOT NULL DEFAULT '',
    key_title TEXT NOT NULL DEFAULT '',
    display_title TEXT NOT NULL DEFAULT '',
    key_display TEXT NOT NULL DEFAULT '',
    display_dups INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS nodes_key_path ON nodes(key_path);
CREATE INDEX IF NOT EXISTS nodes_key_stem ON nodes(key_stem);
CREATE INDEX IF NOT EXISTS nodes_key_title ON nodes(key_title);
CREATE INDEX IF NOT EXISTS nodes_key_display ON nodes(key_display);
CREATE INDEX IF NOT EXISTS nodes_hash ON nodes(content_hash);
-- What could not be read (or was skipped) per file, for the UI and agents.
CREATE TABLE IF NOT EXISTS index_problems (
    path TEXT NOT NULL,
    kind TEXT NOT NULL,            -- frontmatter | encoding | skipped
    message TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS index_problems_path ON index_problems(path);
-- Ids of recently removed notes, so a moved file keeps its id.
CREATE TABLE IF NOT EXISTS recent_removals (
    content_hash TEXT NOT NULL,
    id TEXT NOT NULL,
    path TEXT NOT NULL,
    removed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS nodes_title ON nodes(lower(title));
CREATE INDEX IF NOT EXISTS nodes_stem ON nodes(lower(stem));
CREATE INDEX IF NOT EXISTS nodes_rkey_path ON nodes(rkey_path);
CREATE INDEX IF NOT EXISTS nodes_client ON nodes(client);
CREATE INDEX IF NOT EXISTS nodes_type ON nodes(node_type);
CREATE INDEX IF NOT EXISTS nodes_kind ON nodes(kind);
CREATE TABLE IF NOT EXISTS bodies (node_id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
    id UNINDEXED, title, body, tags, client,
    tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TABLE IF NOT EXISTS links (
    source_id TEXT NOT NULL,
    target TEXT NOT NULL,
    target_id TEXT,
    heading TEXT,
    block_id TEXT,
    alias TEXT,
    kind TEXT NOT NULL,            -- link | embed | relation:<type>
    line INTEGER,
    key_target TEXT NOT NULL DEFAULT '',     -- --- fidelity ---
    key_source_dir TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS links_source ON links(source_id);
CREATE INDEX IF NOT EXISTS links_target_id ON links(target_id);
CREATE INDEX IF NOT EXISTS links_key_target ON links(key_target);
CREATE TABLE IF NOT EXISTS blocks (
    node_id TEXT NOT NULL,
    block_id TEXT NOT NULL,
    text TEXT NOT NULL,
    line INTEGER NOT NULL,
    PRIMARY KEY (node_id, block_id)
);
CREATE TABLE IF NOT EXISTS checkboxes (
    node_id TEXT NOT NULL,
    line INTEGER NOT NULL,
    text TEXT NOT NULL,
    done INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS checkboxes_node ON checkboxes(node_id);
CREATE TABLE IF NOT EXISTS canvases (
    node_id TEXT PRIMARY KEY,
    canvas TEXT NOT NULL,
    topology TEXT NOT NULL,
    mermaid TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS annotation_layers (
    asset_path TEXT PRIMARY KEY,
    layer TEXT NOT NULL
);
-- Passages of every node with their embedding. `model` is empty and
-- `vector` NULL until the (possibly slow) embedder has processed the row.
CREATE TABLE IF NOT EXISTS chunks (
    node_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    text TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    vector BLOB,
    PRIMARY KEY (node_id, ord)
);
CREATE INDEX IF NOT EXISTS chunks_model ON chunks(model);
-- Ternary signature of each passage vector (see vecindex.rs), kept narrow so
-- the in-memory search structure loads without reading the vectors.
CREATE TABLE IF NOT EXISTS chunk_sig (
    chunk_rowid INTEGER PRIMARY KEY,
    node_id TEXT NOT NULL,
    model TEXT NOT NULL,
    sig BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS chunk_sig_node ON chunk_sig(node_id);
"#;

/// Compact node description returned by list and search queries.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NodeSummary {
    pub id: String,
    pub path: String,
    pub kind: String,
    pub title: String,
    pub node_type: String,
    pub client: Option<String>,
    pub project: Option<String>,
    pub status: Option<String>,
    pub priority_score: Option<f64>,
    pub due_date: Option<String>,
    pub duration_minutes: Option<u32>,
    pub gcal_event_id: Option<String>,
    pub github_issue_url: Option<String>,
    pub tags: Vec<String>,
    /// --- fidelity --- Title to show: frontmatter title, else first H1, else file name.
    #[serde(default)]
    pub display_title: String,
    /// `display_title`, plus the folder when other notes show the same title.
    #[serde(default)]
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NodeFilter {
    pub client: Option<String>,
    pub project: Option<String>,
    pub node_type: Option<String>,
    pub status: Option<String>,
    pub tag: Option<String>,
    pub kind: Option<String>,
    pub limit: Option<usize>,
    // --- performance --- paging for lists (no silent row cap any more)
    #[serde(default)]
    pub offset: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum SearchMode {
    Fulltext,
    Semantic,
    #[default]
    Hybrid,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkRef {
    pub source_id: String,
    pub source_title: String,
    pub source_path: String,
    pub target: String,
    pub target_id: Option<String>,
    pub target_title: Option<String>,
    pub heading: Option<String>,
    pub block_id: Option<String>,
    pub kind: String,
    pub line: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClientInfo {
    pub name: String,
    pub node_count: u32,
    pub open_tasks: u32,
    pub tier: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IndexStats {
    pub nodes: u32,
    pub notes: u32,
    pub tasks: u32,
    pub canvases: u32,
    pub links: u32,
    pub unresolved_links: u32,
    pub annotation_layers: u32,
    /// --- fidelity --- Files with reading problems (see `Index::problems`).
    #[serde(default)]
    pub index_problems: u32,
}

/// --- fidelity --- Something about a file that could not be read as-is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IndexProblem {
    pub path: String,
    /// `frontmatter`, `encoding` or `skipped`.
    pub kind: String,
    pub message: String,
}

/// How far the semantic index is (the neural model embeds in the background).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EmbeddingStatus {
    pub model: String,
    /// Passages embedded with the current model.
    pub embedded: u32,
    pub total: u32,
}

// --- performance ---
/// Progress of the running (or last) full scan, for `get_vault_overview`,
/// `/api/health` and the app's `scan_progress` events.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ScanState {
    pub running: bool,
    /// Files looked at so far / files found.
    pub done: usize,
    pub total: usize,
    /// Files (re)indexed so far (the others were unchanged).
    pub indexed: usize,
    /// Milliseconds since the scan started (or how long the last one took).
    pub elapsed_ms: u64,
}

#[derive(Default)]
struct ScanProgress {
    running: AtomicBool,
    done: AtomicUsize,
    total: AtomicUsize,
    indexed: AtomicUsize,
    started: Mutex<Option<Instant>>,
    elapsed_ms: AtomicU64,
}

/// File state stored for the warm-start fast path.
#[derive(Debug, Clone, PartialEq)]
pub struct FileState {
    pub hash: String,
    pub mtime: Option<i64>,
    pub size: Option<i64>,
}

/// Link changes deferred while a full scan runs on one thread.
struct Deferred {
    thread: std::thread::ThreadId,
    new_ids: Vec<String>,
    old_ids: Vec<String>,
    overflow: bool,
}

/// Above this many changed files the scan re-resolves every link at once.
const DEFERRED_MAX: usize = 300;
/// A scan commits after this many files or this much time, whatever comes first.
const BATCH_FILES: usize = 400;
const BATCH_TIME: Duration = Duration::from_millis(250);
/// Wall-clock budget of one search query (a pathological query is stopped).
const QUERY_BUDGET: Duration = Duration::from_millis(1500);
const READERS: usize = 4;
/// The in-memory passage signatures are released after this long without a semantic search.
const VECTOR_IDLE: Duration = Duration::from_secs(600);

struct Reader {
    conn: Mutex<Connection>,
    /// Milliseconds since `epoch()` after which the running statement is interrupted (0 = none).
    deadline: Arc<AtomicU64>,
}

fn epoch() -> Instant {
    static E: once_cell::sync::Lazy<Instant> = once_cell::sync::Lazy::new(Instant::now);
    *E
}

fn now_ms() -> u64 {
    epoch().elapsed().as_millis() as u64 + 1
}

/// A connection for reading: one of the read-only pool, or the writer when
/// the current thread holds it (it then sees its own uncommitted batch).
enum ReadGuard<'a> {
    Pool(MutexGuard<'a, Connection>, Option<&'a AtomicU64>),
    Writer(ReentrantMutexGuard<'a, Connection>),
}

impl std::ops::Deref for ReadGuard<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        match self {
            ReadGuard::Pool(g, _) => g,
            ReadGuard::Writer(g) => g,
        }
    }
}

impl Drop for ReadGuard<'_> {
    fn drop(&mut self) {
        if let ReadGuard::Pool(_, Some(d)) = self {
            d.store(0, Ordering::Relaxed);
        }
    }
}

pub struct Index {
    writer: ReentrantMutex<Connection>,
    readers: Vec<Reader>,
    next_reader: AtomicUsize,
    embedder: RwLock<Arc<dyn Embedder>>,
    deferred: Mutex<Option<Deferred>>,
    vectors: Arc<Mutex<Option<VecCache>>>,
    /// Seconds (since `epoch()`) of the last semantic search; the signatures
    /// are dropped after [`VECTOR_IDLE`] without one (memory of an idle app).
    vectors_used: Arc<AtomicU64>,
    vectors_reaper: std::sync::Once,
    /// A chunk write happened while the vector cache was not loaded: drop
    /// the cache at the next commit so it is reloaded with that write.
    vec_stale: AtomicBool,
    progress: ScanProgress,
}

/// An open write transaction of a full scan. It commits every
/// [`BATCH_FILES`] files or [`BATCH_TIME`] and lets other writers in between.
pub struct WriteBatch<'a> {
    index: &'a Index,
    guard: Option<ReentrantMutexGuard<'a, Connection>>,
    started: Instant,
    files: usize,
}

impl WriteBatch<'_> {
    /// Count one file; commit if the batch is full.
    pub fn tick(&mut self) -> CoreResult<()> {
        self.files += 1;
        if self.files >= BATCH_FILES || self.started.elapsed() >= BATCH_TIME {
            self.commit()?;
            let g = self.index.writer.lock();
            g.execute_batch("BEGIN IMMEDIATE")?;
            self.guard = Some(g);
            self.started = Instant::now();
            self.files = 0;
        }
        Ok(())
    }

    fn commit(&mut self) -> CoreResult<()> {
        if let Some(g) = self.guard.take() {
            g.execute_batch("COMMIT")?;
            drop(g);
            self.index.after_commit();
        }
        Ok(())
    }

    pub fn finish(mut self) -> CoreResult<()> {
        self.commit()
    }
}

impl Drop for WriteBatch<'_> {
    fn drop(&mut self) {
        let _ = self.commit();
    }
}

/// Register sqlite-vec for every connection opened afterwards.
fn register_sqlite_vec() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| unsafe {
        // SAFETY: sqlite3_vec_init has the signature SQLite expects of an
        // extension entry point; registering it before any connection opens.
        #[allow(clippy::missing_transmute_annotations)]
        rusqlite::ffi::sqlite3_auto_extension(Some(std::mem::transmute(sqlite_vec::sqlite3_vec_init as *const ())));
    });
}

pub(crate) const SUMMARY_COLS: &str = "id, path, kind, title, node_type, client, project, status, priority_score, \
     due_date, duration_minutes, gcal_event_id, github_issue_url, tags, display_title, display_dups";
/// --- fidelity --- Number of columns in [`SUMMARY_COLS`]; extra selected columns follow.
pub(crate) const SUMMARY_N: usize = 16; // --- agent tooling --- pub(crate) for mcp/agent_tools.rs

fn summary_cols(alias: &str) -> String {
    SUMMARY_COLS.split(", ").map(|c| format!("{alias}.{c}")).collect::<Vec<_>>().join(", ")
}

pub(crate) fn summary_from_row(row: &Row<'_>) -> rusqlite::Result<NodeSummary> {
    let tags: String = row.get(13)?;
    // --- fidelity --- display title and a folder hint for identical titles
    let path: String = row.get(1)?;
    let title: String = row.get(3)?;
    let display: String = row.get(14)?;
    let display = if display.is_empty() { title } else { display };
    let dups: i64 = row.get(15)?;
    let label = match path.rsplit_once('/') {
        Some((folder, _)) if dups > 1 => format!("{display} ({folder})"),
        None if dups > 1 => format!("{display} (vault root)"),
        _ => display.clone(),
    };
    Ok(NodeSummary {
        id: row.get(0)?,
        path,
        kind: row.get(2)?,
        title: row.get(3)?,
        node_type: row.get(4)?,
        client: row.get(5)?,
        project: row.get(6)?,
        status: row.get(7)?,
        priority_score: row.get(8)?,
        due_date: row.get(9)?,
        duration_minutes: row.get(10)?,
        gcal_event_id: row.get(11)?,
        github_issue_url: row.get(12)?,
        tags: serde_json::from_str(&tags).unwrap_or_default(),
        display_title: display,
        label,
        snippet: None,
        score: None,
    })
}

// --- performance --- query limits: a pasted 120 KB text must not hang the search.
const MAX_QUERY_CHARS: usize = 1000;
const MAX_TERMS: usize = 16;
const MAX_TERM_CHARS: usize = 64;

/// Words that carry no meaning on their own; dropped from the OR fallback
/// of natural-language questions ("Wie haben wir den Kunden onboarded?").
const QUESTION_STOPWORDS: &[&str] = &[
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "und", "oder", "aber", "ist", "sind",
    "war", "waren", "hat", "haben", "hatte", "wird", "werden", "wurde", "wie", "was", "wer", "wo", "wann", "warum", "welche",
    "welcher", "welches", "mit", "von", "vom", "zu", "zum", "zur", "im", "in", "an", "am", "auf", "aus", "bei", "für", "fuer",
    "über", "ueber", "um", "nach", "vor", "noch", "nicht", "kein", "keine", "wir", "ich", "du", "sie", "er", "es", "uns", "unser",
    "unsere", "mein", "meine", "sich", "auch", "nur", "schon", "dass", "da", "so", "als", "wenn", "denn", "gibt", "gab", "man",
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "is", "are", "was", "were", "be", "been", "have", "has",
    "had", "do", "does", "did", "what", "which", "who", "how", "when", "where", "why", "we", "our", "you", "your", "i", "my",
    "it", "its", "this", "that", "these", "those", "there", "about", "from", "by", "at", "as", "not", "can", "could", "would",
];

/// Search terms of free user text: at most [`MAX_TERMS`] distinct words of
/// at most [`MAX_TERM_CHARS`] characters from the first [`MAX_QUERY_CHARS`].
pub fn fts_terms(input: &str) -> Vec<String> {
    let input: String = input.chars().take(MAX_QUERY_CHARS).collect();
    let mut seen = HashSet::new();
    input
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|t| t.trim_matches('-'))
        .filter(|t| !t.is_empty())
        .map(|t| t.chars().take(MAX_TERM_CHARS).collect::<String>())
        .filter(|t| seen.insert(t.to_lowercase()))
        .take(MAX_TERMS)
        .collect()
}

/// FTS5-like snippet: about `words` words around the first word that starts
/// with one of `terms` (case- and accent-insensitive), matches in «», cuts as …
fn snippet_for(text: &str, terms: &[String], words: usize) -> Option<String> {
    fn fold(s: &str) -> String {
        s.chars()
            .flat_map(char::to_lowercase)
            .map(|c| match c {
                'ä' | 'á' | 'à' | 'â' => 'a',
                'ö' | 'ó' | 'ò' | 'ô' => 'o',
                'ü' | 'ú' | 'ù' | 'û' => 'u',
                'é' | 'è' | 'ê' | 'ë' => 'e',
                'í' | 'ì' | 'î' | 'ï' => 'i',
                c => c,
            })
            .collect()
    }
    let keys: Vec<String> = terms.iter().map(|t| fold(t)).filter(|t| !t.is_empty()).collect();
    let toks: Vec<&str> = text.split_whitespace().take(200_000).collect();
    if toks.is_empty() {
        return None;
    }
    let hit = |w: &str| {
        let f = fold(w.trim_matches(|c: char| !c.is_alphanumeric()));
        keys.iter().any(|k| f.starts_with(k.as_str()))
    };
    let first = toks.iter().position(|w| hit(w)).unwrap_or(0);
    let start = first.saturating_sub(words / 3);
    let end = (start + words).min(toks.len());
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    for (i, w) in toks[start..end].iter().enumerate() {
        if i > 0 {
            out.push(' ');
        }
        if hit(w) {
            out.push('«');
            out.push_str(w);
            out.push('»');
        } else {
            out.push_str(w);
        }
    }
    if end < toks.len() {
        out.push('…');
    }
    Some(out)
}

fn quote_term(t: &str) -> String {
    format!("\"{}\"*", t.replace('"', ""))
}

/// Convert free user text into a safe FTS5 query (prefix-matching AND of terms).
pub fn fts_query(input: &str) -> Option<String> {
    let terms = fts_terms(input);
    (!terms.is_empty()).then(|| terms.iter().map(|t| quote_term(t)).collect::<Vec<_>>().join(" "))
}

/// OR of the meaningful terms, for questions whose words never all occur together.
fn fts_or_query(input: &str) -> Option<String> {
    let terms: Vec<String> = fts_terms(input)
        .into_iter()
        .filter(|t| t.chars().count() >= 2 && !QUESTION_STOPWORDS.contains(&t.to_lowercase().as_str()))
        .collect();
    // The longest words are usually the rarest (cheapest to rank, most telling).
    let mut terms = terms;
    terms.sort_by_key(|t| std::cmp::Reverse(t.chars().count()));
    terms.truncate(8);
    (terms.len() >= 2).then(|| terms.iter().map(|t| quote_term(t)).collect::<Vec<_>>().join(" OR "))
}

pub fn content_hash(text: &str) -> String {
    bytes_hash(text.as_bytes())
}

pub(crate) fn bytes_hash(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Name used for `[[link]]` resolution: file name without `.md` /
/// `.canvas.json`; assets keep their extension (`[[diagram.png]]`).
fn file_stem(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    if let Some(s) = name.strip_suffix(".canvas.json") {
        s.to_string()
    } else if let Some(s) = name.strip_suffix(".md") {
        s.to_string()
    } else if let Some(s) = name.strip_suffix(".markdown") {
        s.to_string()
    } else {
        name.to_string()
    }
}

fn reversed(s: &str) -> String {
    s.chars().rev().collect()
}

/// The Obsidian match key (NFC, lowercase, without `.md`), shared with the
/// `key_*` columns and the `slate_key()` SQL function.
fn link_key(s: &str) -> String {
    markdown::link_key(s)
}

/// --- fidelity --- `slate_key(text)`: the Obsidian match key (NFC, lowercase).
fn register_slate_key(conn: &Connection) -> rusqlite::Result<()> {
    conn.create_scalar_function(
        "slate_key",
        1,
        rusqlite::functions::FunctionFlags::SQLITE_UTF8 | rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| Ok(markdown::link_key(&ctx.get::<Option<String>>(0)?.unwrap_or_default())),
    )
}

fn is_interrupt(e: &rusqlite::Error) -> bool {
    matches!(e, rusqlite::Error::SqliteFailure(f, _) if f.code == rusqlite::ErrorCode::OperationInterrupted)
}

fn budget_error(e: rusqlite::Error) -> CoreError {
    if is_interrupt(&e) {
        CoreError::Invalid(format!("the search was stopped after {} s; use fewer or more specific words", QUERY_BUDGET.as_secs_f32()))
    } else {
        e.into()
    }
}

impl Index {
    pub fn open(path: &Path) -> CoreResult<Self> {
        register_sqlite_vec();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        // --- performance --- an index of another layout is deleted, not migrated
        // table by table: a fresh file gets 16 KB pages (4x fewer write calls
        // while indexing than SQLite's 4 KB default).
        let mut conn = Connection::open(path)?;
        let version: Option<String> = conn
            .query_row("SELECT value FROM meta WHERE key = 'schema_version'", [], |r| r.get(0))
            .optional()
            .unwrap_or(None);
        if version.is_some_and(|v| v != SCHEMA_VERSION.to_string()) {
            drop(conn);
            for suffix in ["", "-wal", "-shm"] {
                let mut p = path.as_os_str().to_owned();
                p.push(suffix);
                let _ = std::fs::remove_file(std::path::PathBuf::from(p));
            }
            conn = Connection::open(path)?;
        }
        // --- data safety --- a second process (app + headless MCP) on the same
        // index waits for the other's write instead of failing with "database is locked".
        conn.busy_timeout(std::time::Duration::from_secs(60))?;
        conn.pragma_update(None, "page_size", 16384)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        let mut idx = Self::init(conn)?;
        // --- performance --- read-only pool (WAL readers never block the writer or each other).
        for _ in 0..READERS {
            let mut r = Connection::open_with_flags(
                path,
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_URI,
            )?;
            r.busy_timeout(std::time::Duration::from_secs(60))?;
            r.pragma_update(None, "mmap_size", 268_435_456i64)?;
            register_slate_key(&r)?;
            r.set_prepared_statement_cache_capacity(64);
            let deadline = Arc::new(AtomicU64::new(0));
            let d = deadline.clone();
            r.progress_handler(
                20_000,
                Some(move || {
                    let t = d.load(Ordering::Relaxed);
                    t != 0 && now_ms() > t
                }),
            )?;
            idx.readers.push(Reader { conn: Mutex::new(r), deadline });
        }
        Ok(idx)
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        register_sqlite_vec();
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> CoreResult<Self> {
        register_slate_key(&conn)?;
        conn.execute_batch("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);")?;
        let version: Option<String> = conn
            .query_row("SELECT value FROM meta WHERE key = 'schema_version'", [], |r| r.get(0))
            .optional()?;
        if version.as_deref().is_some_and(|v| v != SCHEMA_VERSION.to_string()) {
            // The index is derived data: an old layout is dropped and rebuilt by the next scan.
            for t in TABLES {
                conn.execute_batch(&format!("DROP TABLE IF EXISTS {t};"))?;
            }
        }
        conn.execute_batch(SCHEMA)?;
        if version.as_deref() != Some(&SCHEMA_VERSION.to_string()) {
            // Column weights of the ranking: title 8, body 1, tags 4, client 2.
            conn.execute("INSERT INTO nodes_fts(nodes_fts, rank) VALUES ('rank', 'bm25(0.0, 8.0, 1.0, 4.0, 2.0)')", [])?;
            conn.execute(
                "INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?1)",
                [SCHEMA_VERSION.to_string()],
            )?;
        }
        // A warm v4 index predates wiki links in YAML. Preserve node IDs and
        // invalidate only notes whose stored properties can contain a link.
        if !conn.query_row("SELECT EXISTS(SELECT 1 FROM meta WHERE key = 'property_links')", [], |row| row.get::<_, bool>(0))? {
            conn.execute_batch("BEGIN IMMEDIATE;
            UPDATE nodes SET content_hash = '', file_mtime = NULL, file_size = NULL
            WHERE NOT EXISTS (SELECT 1 FROM meta WHERE key = 'property_links')
              AND kind = 'markdown' AND instr(frontmatter, '[[') > 0;
            INSERT OR IGNORE INTO meta(key, value) VALUES ('property_links', '1');
            COMMIT;")?;
        }
        // Retry only files an older index decoded with replacement characters.
        if !conn.query_row("SELECT EXISTS(SELECT 1 FROM meta WHERE key = 'utf16_notes')", [], |row| row.get::<_, bool>(0))? {
            conn.execute_batch("BEGIN IMMEDIATE;
            UPDATE nodes SET content_hash = '', file_mtime = NULL, file_size = NULL
            WHERE NOT EXISTS (SELECT 1 FROM meta WHERE key = 'utf16_notes')
              AND path IN (SELECT path FROM index_problems WHERE kind = 'encoding');
            INSERT OR IGNORE INTO meta(key, value) VALUES ('utf16_notes', '1');
            COMMIT;")?;
        }
        conn.set_prepared_statement_cache_capacity(64);
        Ok(Self {
            writer: ReentrantMutex::new(conn),
            readers: Vec::new(),
            next_reader: AtomicUsize::new(0),
            embedder: RwLock::new(Arc::new(HashingEmbedder)),
            deferred: Mutex::new(None),
            vectors: Arc::new(Mutex::new(None)),
            vectors_used: Arc::new(AtomicU64::new(0)),
            vectors_reaper: std::sync::Once::new(),
            vec_stale: AtomicBool::new(false),
            progress: ScanProgress::default(),
        })
    }

    fn write(&self) -> ReentrantMutexGuard<'_, Connection> {
        self.writer.lock()
    }

    /// A connection for reading (see [`ReadGuard`]).
    fn reader(&self) -> ReadGuard<'_> {
        self.read_with(None)
    }

    fn read_with(&self, budget: Option<Duration>) -> ReadGuard<'_> {
        if self.readers.is_empty() || self.writer.is_owned_by_current_thread() {
            return ReadGuard::Writer(self.writer.lock());
        }
        let n = self.readers.len();
        let start = self.next_reader.fetch_add(1, Ordering::Relaxed) % n;
        let (r, g) = (0..n)
            .map(|i| &self.readers[(start + i) % n])
            .find_map(|r| r.conn.try_lock().ok().map(|g| (r, g)))
            .unwrap_or_else(|| {
                let r = &self.readers[start];
                (r, r.conn.lock().unwrap_or_else(|p| p.into_inner()))
            });
        match budget {
            Some(b) => {
                r.deadline.store(now_ms() + b.as_millis() as u64, Ordering::Relaxed);
                ReadGuard::Pool(g, Some(&*r.deadline))
            }
            None => ReadGuard::Pool(g, None),
        }
    }

    // --- agent tooling ---
    /// Run a read-only query against the index (agent tools in `mcp/agent_tools.rs`
    /// build their own listing, checkbox and OR-search SQL on top of this).
    /// --- performance --- runs on the read pool.
    pub fn read<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> CoreResult<T> {
        Ok(f(&self.reader())?)
    }
    // --- end agent tooling ---

    /// Run `f` atomically on the writer (a savepoint, so it nests inside a scan batch).
    fn write_tx<R>(&self, f: impl FnOnce(&Connection) -> CoreResult<R>) -> CoreResult<R> {
        let conn = self.write();
        let outer = conn.is_autocommit();
        // --- data safety --- a top-level write takes the write lock up front
        // (IMMEDIATE), so another process's write makes it wait, not fail.
        conn.execute_batch(if outer { "BEGIN IMMEDIATE; SAVEPOINT w" } else { "SAVEPOINT w" })?;
        match f(&conn) {
            Ok(r) => {
                conn.execute_batch(if outer { "RELEASE w; COMMIT" } else { "RELEASE w" })?;
                drop(conn);
                if outer {
                    self.after_commit();
                }
                Ok(r)
            }
            Err(e) => {
                let _ = conn.execute_batch(if outer { "ROLLBACK" } else { "ROLLBACK TO w; RELEASE w" });
                Err(e)
            }
        }
    }

    fn after_commit(&self) {
        if self.vec_stale.swap(false, Ordering::SeqCst) {
            *self.vectors.lock().unwrap_or_else(|p| p.into_inner()) = None;
        }
    }

    /// Merge the FTS5 segments into one (after a scan that indexed many files).
    pub fn optimize_fulltext(&self) -> CoreResult<()> {
        let conn = self.write();
        conn.execute("INSERT INTO nodes_fts(nodes_fts) VALUES ('optimize')", [])?;
        conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    }

    /// Open a write batch for a full scan (see [`WriteBatch`]).
    pub fn begin_batch(&self) -> CoreResult<WriteBatch<'_>> {
        let g = self.write();
        g.execute_batch("BEGIN IMMEDIATE")?;
        Ok(WriteBatch { index: self, guard: Some(g), started: Instant::now(), files: 0 })
    }

    fn embedder(&self) -> Arc<dyn Embedder> {
        self.embedder.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    // --- content --- board clustering embeds stickies with the same model
    pub fn embedder_handle(&self) -> Arc<dyn Embedder> {
        self.embedder()
    }

    pub fn embedder_name(&self) -> &'static str {
        self.embedder().name()
    }

    /// Switch the embedding model. Passages of other models are re-embedded
    /// by [`Index::embed_pending`]; until then semantic search uses what is done.
    pub fn set_embedder(&self, e: Arc<dyn Embedder>) {
        *self.embedder.write().unwrap_or_else(|p| p.into_inner()) = e;
        *self.vectors.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }

    // --- performance --- scan progress

    /// A scan is about to start on another thread: report it as running already.
    pub fn scan_queued(&self) {
        self.progress.running.store(true, Ordering::SeqCst);
    }

    pub fn scan_started(&self, total: usize) {
        let p = &self.progress;
        p.total.store(total, Ordering::Relaxed);
        p.done.store(0, Ordering::Relaxed);
        p.indexed.store(0, Ordering::Relaxed);
        *p.started.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        p.running.store(true, Ordering::SeqCst);
    }

    pub fn scan_step(&self, indexed: bool) {
        self.progress.done.fetch_add(1, Ordering::Relaxed);
        if indexed {
            self.progress.indexed.fetch_add(1, Ordering::Relaxed);
        }
    }

    pub fn scan_finished(&self) {
        let p = &self.progress;
        if let Some(t) = *p.started.lock().unwrap_or_else(|e| e.into_inner()) {
            p.elapsed_ms.store(t.elapsed().as_millis() as u64, Ordering::Relaxed);
        }
        p.running.store(false, Ordering::SeqCst);
    }

    pub fn scan_state(&self) -> ScanState {
        let p = &self.progress;
        let running = p.running.load(Ordering::SeqCst);
        let elapsed_ms = if running {
            p.started.lock().unwrap_or_else(|e| e.into_inner()).map_or(0, |t| t.elapsed().as_millis() as u64)
        } else {
            p.elapsed_ms.load(Ordering::Relaxed)
        };
        ScanState {
            running,
            done: p.done.load(Ordering::Relaxed),
            total: p.total.load(Ordering::Relaxed),
            indexed: p.indexed.load(Ordering::Relaxed),
            elapsed_ms,
        }
    }

    // --- performance --- deferred link resolution during a full scan

    /// From now on, single-file writes on this thread skip link resolution;
    /// [`Index::end_bulk`] resolves what they touched.
    pub fn begin_bulk(&self) {
        // Fewer checkpoints and a bigger page cache while many files are written.
        let _ = self.write().execute_batch("PRAGMA wal_autocheckpoint = 16384; PRAGMA cache_size = -65536;");
        *self.deferred.lock().unwrap_or_else(|p| p.into_inner()) =
            Some(Deferred { thread: std::thread::current().id(), new_ids: Vec::new(), old_ids: Vec::new(), overflow: false });
    }

    /// Resolve the links that the files written since [`Index::begin_bulk`] can affect.
    pub fn end_bulk(&self) -> CoreResult<()> {
        let Some(d) = self.deferred.lock().unwrap_or_else(|p| p.into_inner()).take() else { return Ok(()) };
        let result = if d.overflow {
            self.resolve_all()
        } else if !d.new_ids.is_empty() || !d.old_ids.is_empty() {
            self.write_tx(|c| Self::resolve_affected(c, &d.new_ids, &d.old_ids))
        } else {
            Ok(())
        };
        // Back to the small defaults; give the scan's page cache back to the system.
        let _ = self.write().execute_batch(
            "PRAGMA wal_autocheckpoint = 1000; PRAGMA cache_size = -2000; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA shrink_memory;",
        );
        result
    }

    /// Defer resolution if a scan runs on this thread; returns true when deferred.
    fn defer(&self, new_id: Option<&str>, old_id: Option<&str>) -> bool {
        let mut g = self.deferred.lock().unwrap_or_else(|p| p.into_inner());
        let Some(d) = g.as_mut().filter(|d| d.thread == std::thread::current().id()) else { return false };
        if !d.overflow {
            d.new_ids.extend(new_id.map(str::to_string));
            d.old_ids.extend(old_id.map(str::to_string));
            if d.new_ids.len() + d.old_ids.len() > DEFERRED_MAX {
                d.overflow = true;
                d.new_ids = Vec::new();
                d.old_ids = Vec::new();
            }
        }
        true
    }

    fn after_node_change(&self, conn: &Connection, new_id: Option<&str>, old_id: Option<&str>) -> CoreResult<()> {
        if self.defer(new_id, old_id) {
            return Ok(());
        }
        let new: Vec<String> = new_id.map(str::to_string).into_iter().collect();
        let old: Vec<String> = old_id.map(str::to_string).into_iter().collect();
        Self::resolve_affected(conn, &new, &old)
    }

    /// Store the passages of a node; fast embedders embed them right away.
    fn insert_chunks(&self, tx: &Connection, id: &str, title: &str, text: &str) -> CoreResult<()> {
        let chunks = embedding::chunk_text(text);
        let e = self.embedder();
        let vectors = if e.is_fast() {
            let inputs: Vec<String> = chunks.iter().map(|c| e.passage(title, c)).collect();
            Some(e.embed_batch(&inputs))
        } else {
            None
        };
        let mut sigs: Vec<(i64, vecindex::Signature)> = Vec::new();
        {
            let mut ins = tx.prepare_cached("INSERT INTO chunks (node_id, ord, text, model, vector) VALUES (?1, ?2, ?3, ?4, ?5)")?;
            let mut ins_sig = tx.prepare_cached("INSERT OR REPLACE INTO chunk_sig (chunk_rowid, node_id, model, sig) VALUES (?1, ?2, ?3, ?4)")?;
            for (i, c) in chunks.iter().enumerate() {
                let (model, blob) = match &vectors {
                    Some(v) => (e.name(), Some(vecindex::q8_to_blob(&v[i]))),
                    None => ("", None),
                };
                ins.execute(params![id, i as i64, c, model, blob])?;
                if let Some(v) = &vectors {
                    let rowid = tx.last_insert_rowid();
                    let sig = vecindex::signature(&v[i]);
                    ins_sig.execute(params![rowid, id, model, vecindex::sig_to_blob(&sig)])?;
                    sigs.push((rowid, sig));
                }
            }
        }
        let mut cache = self.vectors.lock().unwrap_or_else(|p| p.into_inner());
        match cache.as_mut() {
            Some(c) if c.model == e.name() => {
                for (rowid, sig) in &sigs {
                    c.upsert(id, *rowid, sig);
                }
            }
            Some(_) => {}
            None => self.vec_stale.store(true, Ordering::SeqCst),
        }
        Ok(())
    }

    /// Embed up to `batch` passages that the current model has not processed.
    /// Runs the model without holding the database lock. Returns how many were done.
    pub fn embed_pending(&self, batch: usize) -> CoreResult<usize> {
        let e = self.embedder();
        let rows: Vec<(i64, String, i64, String, String)> = {
            let conn = self.reader();
            let mut stmt = conn.prepare_cached(
                "SELECT c.rowid, c.node_id, c.ord, c.text, n.title FROM chunks c JOIN nodes n ON n.id = c.node_id \
                 WHERE c.model != ?1 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![e.name(), batch as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
            rows.collect::<Result<_, _>>()?
        };
        if rows.is_empty() {
            return Ok(0);
        }
        let inputs: Vec<String> = rows.iter().map(|(_, _, _, text, title)| e.passage(title, text)).collect();
        let vectors = e.embed_batch(&inputs);
        self.write_tx(|conn| {
            let mut upd = conn.prepare_cached("UPDATE chunks SET model = ?1, vector = ?2 WHERE node_id = ?3 AND ord = ?4 AND text = ?5")?;
            let mut ins_sig = conn.prepare_cached("INSERT OR REPLACE INTO chunk_sig (chunk_rowid, node_id, model, sig) VALUES (?1, ?2, ?3, ?4)")?;
            let mut cache = self.vectors.lock().unwrap_or_else(|p| p.into_inner());
            for ((rowid, id, ord, text, _), v) in rows.iter().zip(vectors) {
                // Skip rows that were re-indexed meanwhile (their text changed).
                if upd.execute(params![e.name(), vecindex::q8_to_blob(&v), id, ord, text])? == 0 {
                    continue;
                }
                let sig = vecindex::signature(&v);
                ins_sig.execute(params![rowid, id, e.name(), vecindex::sig_to_blob(&sig)])?;
                match cache.as_mut() {
                    Some(c) if c.model == e.name() => c.upsert(id, *rowid, &sig),
                    Some(_) => {}
                    None => self.vec_stale.store(true, Ordering::SeqCst),
                }
            }
            Ok(())
        })?;
        Ok(rows.len())
    }

    pub fn embedding_status(&self) -> CoreResult<EmbeddingStatus> {
        let e = self.embedder();
        let conn = self.reader();
        // Both counts use the `chunks_model` index instead of reading every passage.
        let embedded: u32 = conn.query_row("SELECT COUNT(*) FROM chunks WHERE model = ?1", [e.name()], |r| r.get(0))?;
        let total: u32 = conn.query_row("SELECT COUNT(*) FROM chunks INDEXED BY chunks_model", [], |r| r.get(0))?;
        Ok(EmbeddingStatus { model: e.name().to_string(), embedded, total })
    }

    /// Content hash currently stored for a path (to skip unchanged files).
    pub fn hash_for_path(&self, path: &str) -> CoreResult<Option<String>> {
        Ok(self
            .reader()
            .prepare_cached("SELECT content_hash FROM nodes WHERE path = ?1")?
            .query_row([path], |r| r.get(0))
            .optional()?)
    }

    // --- performance --- warm start: stored hash, mtime and size of every file.
    pub fn file_states(&self) -> CoreResult<HashMap<String, FileState>> {
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT path, content_hash, file_mtime, file_size FROM nodes")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, FileState { hash: r.get(1)?, mtime: r.get(2)?, size: r.get(3)? })))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Remember the file's mtime and size so the next start can skip reading it.
    pub fn set_file_state(&self, path: &str, mtime: i64, size: i64) -> CoreResult<()> {
        self.write()
            .prepare_cached("UPDATE nodes SET file_mtime = ?2, file_size = ?3 WHERE path = ?1")?
            .execute(params![path, mtime, size])?;
        Ok(())
    }

    pub fn all_paths(&self) -> CoreResult<Vec<String>> {
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT path FROM nodes UNION SELECT asset_path FROM annotation_layers")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Pick the id to store for `path`. Duplicate ids in two files are kept
    /// apart (the second file gets a path-derived suffix) instead of failing.
    fn claim_id(conn: &Connection, wanted: &str, path: &str) -> CoreResult<String> {
        let owner: Option<String> = conn
            .prepare_cached("SELECT path FROM nodes WHERE id = ?1")?
            .query_row([wanted], |r| r.get(0))
            .optional()?;
        match owner {
            Some(p) if p != path => {
                let alt = format!("{wanted}~{}", &content_hash(path)[..6]);
                tracing::warn!("duplicate node id `{wanted}` in {path} (already used by {p}); indexed as `{alt}`");
                Ok(alt)
            }
            _ => Ok(wanted.to_string()),
        }
    }

    fn delete_node_rows(&self, conn: &Connection, id: &str, rowid: i64) -> CoreResult<()> {
        conn.prepare_cached("DELETE FROM nodes WHERE id = ?1")?.execute([id])?;
        conn.prepare_cached("DELETE FROM bodies WHERE node_id = ?1")?.execute([id])?;
        // By rowid: `id` is an unindexed FTS column, deleting by it scans the table.
        conn.prepare_cached("DELETE FROM nodes_fts WHERE rowid = ?1")?.execute([rowid])?;
        conn.prepare_cached("DELETE FROM links WHERE source_id = ?1")?.execute([id])?;
        conn.prepare_cached("DELETE FROM blocks WHERE node_id = ?1")?.execute([id])?;
        conn.prepare_cached("DELETE FROM checkboxes WHERE node_id = ?1")?.execute([id])?;
        conn.prepare_cached("DELETE FROM canvases WHERE node_id = ?1")?.execute([id])?;
        conn.prepare_cached("DELETE FROM chunks WHERE node_id = ?1")?.execute([id])?;
        conn.prepare_cached("DELETE FROM chunk_sig WHERE node_id = ?1")?.execute([id])?;
        let mut cache = self.vectors.lock().unwrap_or_else(|p| p.into_inner());
        match cache.as_mut() {
            Some(c) => c.remove_node(id),
            None => self.vec_stale.store(true, Ordering::SeqCst),
        }
        Ok(())
    }

    /// Remove the rows of whatever is stored at `path`; returns its old id.
    fn remove_path_rows(&self, conn: &Connection, path: &str) -> CoreResult<Option<String>> {
        let old: Option<(String, i64, String)> = conn
            .prepare_cached("SELECT id, rowid, key_display FROM nodes WHERE path = ?1")?
            .query_row([path], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        if let Some((id, rowid, key_display)) = &old {
            self.delete_node_rows(conn, id, *rowid)?;
            Self::refresh_dups(conn, key_display)?; // --- fidelity ---
        }
        conn.prepare_cached("DELETE FROM index_problems WHERE path = ?1 AND kind != 'skipped'")?.execute([path])?;
        Ok(old.map(|(id, _, _)| id))
    }

    // --- fidelity --- match keys, display titles and duplicate counts

    /// Store the Obsidian match keys of a node (its links get theirs when inserted).
    fn set_keys(conn: &Connection, id: &str, path: &str, title: &str, display: &str) -> CoreResult<()> {
        let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        let key_display = link_key(display);
        let key_path = link_key(path);
        conn.prepare_cached(
            "UPDATE nodes SET key_path = ?2, key_stem = ?3, key_dir = ?4, key_title = ?5, display_title = ?6, key_display = ?7, \
             rkey_path = ?8 WHERE id = ?1",
        )?
        .execute(params![id, key_path, link_key(&file_stem(path)), link_key(dir), link_key(title), display, key_display, reversed(&key_path)])?;
        Self::refresh_dups(conn, &key_display)
    }

    fn refresh_dups(conn: &Connection, key_display: &str) -> CoreResult<()> {
        conn.prepare_cached(
            "UPDATE nodes SET display_dups = (SELECT COUNT(*) FROM nodes d WHERE d.key_display = ?1) WHERE key_display = ?1",
        )?
        .execute([key_display])?;
        Ok(())
    }

    /// Replace the problems of `kind` recorded for `path`.
    pub fn set_problems(&self, path: &str, kind: &str, messages: &[String]) -> CoreResult<()> {
        let conn = self.write();
        conn.prepare_cached("DELETE FROM index_problems WHERE path = ?1 AND kind = ?2")?.execute([path, kind])?;
        for m in messages {
            conn.prepare_cached("INSERT INTO index_problems (path, kind, message) VALUES (?1, ?2, ?3)")?.execute([path, kind, m])?;
        }
        Ok(())
    }

    /// Forget every problem of `kind` (before a scan records them again).
    pub fn clear_problems(&self, kind: &str) -> CoreResult<()> {
        self.write().execute("DELETE FROM index_problems WHERE kind = ?1", [kind])?;
        Ok(())
    }

    /// Everything that could not be read as-is: unreadable frontmatter,
    /// non-UTF-8 text, skipped symlinks and special files.
    pub fn problems(&self) -> CoreResult<Vec<IndexProblem>> {
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT path, kind, message FROM index_problems ORDER BY path, kind, rowid")?;
        let rows = stmt.query_map([], |r| Ok(IndexProblem { path: r.get(0)?, kind: r.get(1)?, message: r.get(2)? }))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn problems_for(&self, path: &str) -> CoreResult<Vec<IndexProblem>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached("SELECT path, kind, message FROM index_problems WHERE path = ?1 ORDER BY kind, rowid")?;
        let rows = stmt.query_map([path], |r| Ok(IndexProblem { path: r.get(0)?, kind: r.get(1)?, message: r.get(2)? }))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Ids a moved note may keep: notes with the same content that are no
    /// longer at their path (`(id, path, still_indexed)`), newest removal first.
    pub fn moved_id_candidates(&self, hash: &str) -> CoreResult<Vec<(String, String, bool)>> {
        let conn = self.write();
        conn.prepare_cached("DELETE FROM recent_removals WHERE removed_at < datetime('now', '-1 day')")?.execute([])?;
        let mut out: Vec<(String, String, bool)> = Vec::new();
        let mut stmt = conn.prepare_cached("SELECT id, path FROM nodes WHERE content_hash = ?1 AND kind = 'markdown'")?;
        for row in stmt.query_map([hash], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (id, path) = row?;
            out.push((id, path, true));
        }
        let mut stmt = conn.prepare_cached("SELECT id, path FROM recent_removals WHERE content_hash = ?1 ORDER BY removed_at DESC, rowid DESC")?;
        for row in stmt.query_map([hash], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (id, path) = row?;
            if !out.iter().any(|(i, _, _)| *i == id) {
                out.push((id, path, false));
            }
        }
        Ok(out)
    }

    /// The id was taken over by a moved file: it is no longer a removal.
    pub fn forget_removal(&self, id: &str) -> CoreResult<()> {
        self.write().execute("DELETE FROM recent_removals WHERE id = ?1", [id])?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn insert_node_row(
        conn: &Connection,
        id: &str,
        path: &str,
        kind: &str,
        title: &str,
        node_type: &str,
        client: Option<&str>,
        project: Option<&str>,
        status: Option<&str>,
        priority: Option<f64>,
        due: Option<String>,
        duration: Option<u32>,
        gcal: Option<&str>,
        github: Option<&str>,
        tags_json: &str,
        fm_json: &str,
        hash: &str,
    ) -> CoreResult<i64> {
        conn.prepare_cached(
            "INSERT INTO nodes (id, path, rkey_path, stem, kind, title, node_type, client, project, status, priority_score, \
             due_date, duration_minutes, gcal_event_id, github_issue_url, tags, frontmatter, content_hash, indexed_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, datetime('now'))",
        )?
        .execute(params![
            id,
            path,
            reversed(&link_key(path)),
            file_stem(path),
            kind,
            title,
            node_type,
            client,
            project,
            status,
            priority,
            due,
            duration,
            gcal,
            github,
            tags_json,
            fm_json,
            hash,
        ])?;
        Ok(conn.last_insert_rowid())
    }

    #[allow(clippy::too_many_arguments)]
    fn insert_body_and_fts(conn: &Connection, rowid: i64, id: &str, body: &str, title: &str, fts_body: &str, tags: &str, client: &str) -> CoreResult<()> {
        conn.prepare_cached("INSERT OR REPLACE INTO bodies (node_id, body) VALUES (?1, ?2)")?.execute(params![id, body])?;
        conn.prepare_cached("INSERT INTO nodes_fts (rowid, id, title, body, tags, client) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?
            .execute(params![rowid, id, title, fts_body, tags, client])?;
        Ok(())
    }

    /// Index (or re-index) a Markdown node stored at vault-relative `path`.
    /// Returns the id under which it was stored.
    pub fn upsert_markdown(&self, path: &str, node: &Node, hash: &str) -> CoreResult<String> {
        // Pure work (parsing, chunking, embedding) happens before the lock is taken.
        let fm = &node.frontmatter;
        let mut tags = fm.normalized_tags();
        tags.extend(markdown::extract_inline_tags(&node.body));
        tags.sort();
        tags.dedup();
        let tags_json = serde_json::to_string(&tags)?;
        let fm_json = serde_json::to_string(fm)?;
        let plain = markdown::plain_text(&node.body);
        // --- fidelity --- wikilinks, embeds and Markdown links; `./`/`../` targets are vault paths
        let mut links = markdown::extract_links(&node.body);
        if fm_json.contains("[[") {
            links.extend(markdown::property_links(&serde_json::from_str(&fm_json)?));
        }
        let key_dir = link_key(path.rsplit_once('/').map(|(d, _)| d).unwrap_or(""));
        let display = markdown::display_title(&fm.title, &file_stem(path), &node.body);
        let blocks = markdown::extract_blocks(&node.body);
        let checkboxes = markdown::extract_checkboxes(&node.body);
        self.write_tx(|tx| {
            let old = self.remove_path_rows(tx, path)?;
            let id = Self::claim_id(tx, &fm.id, path)?;
            let rowid = Self::insert_node_row(
                tx,
                &id,
                path,
                "markdown",
                &fm.title,
                fm.node_type.as_str(),
                fm.client.as_deref(),
                fm.project.as_deref(),
                fm.status.as_deref(),
                fm.priority_score,
                fm.due_date.map(|d| d.to_string()),
                fm.duration_minutes,
                fm.gcal_event_id.as_deref(),
                fm.github_issue_url.as_deref(),
                &tags_json,
                &fm_json,
                hash,
            )?;
            Self::insert_body_and_fts(tx, rowid, &id, &node.body, &fm.title, &plain, &tags.join(" "), fm.client.as_deref().unwrap_or_default())?;
            {
                let mut ins = tx.prepare_cached(
                    "INSERT INTO links (source_id, target, heading, block_id, alias, kind, line, key_target, key_source_dir) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                )?;
                for link in &links {
                    let target = markdown::resolve_relative(path, &link.target);
                    ins.execute(params![
                        id,
                        target,
                        link.heading,
                        link.block_id,
                        link.alias,
                        if link.embed { "embed" } else { "link" },
                        (link.line > 0).then_some(link.line as i64),
                        link_key(&target),
                        key_dir
                    ])?;
                }
                let mut rel = tx.prepare_cached("INSERT INTO links (source_id, target, kind, key_target, key_source_dir) VALUES (?1, ?2, ?3, ?4, ?5)")?;
                for r in &fm.relations {
                    let t = r.target_name();
                    rel.execute(params![id, t, format!("relation:{}", r.kind), link_key(t), key_dir])?;
                }
                let mut blk = tx.prepare_cached("INSERT OR REPLACE INTO blocks (node_id, block_id, text, line) VALUES (?1, ?2, ?3, ?4)")?;
                for block in &blocks {
                    blk.execute(params![id, block.id, block.text, block.line as i64])?;
                }
                let mut cbx = tx.prepare_cached("INSERT INTO checkboxes (node_id, line, text, done) VALUES (?1, ?2, ?3, ?4)")?;
                for cb in &checkboxes {
                    cbx.execute(params![id, cb.line as i64, cb.text, cb.done])?;
                }
            }
            Self::set_keys(tx, &id, path, &fm.title, &display)?; // --- fidelity ---
            self.insert_chunks(tx, &id, &fm.title, &plain)?;
            self.after_node_change(tx, Some(&id), old.as_deref())?;
            Ok(id)
        })
    }

    /// Index a `.canvas.json` board together with its computed topology.
    pub fn upsert_canvas(&self, path: &str, canvas: &Canvas, topo: &Topology, hash: &str) -> CoreResult<String> {
        let title = canvas.title.clone().unwrap_or_else(|| file_stem(path));
        let text: String = topo
            .nodes
            .iter()
            .map(|n| n.label.as_str())
            .chain(topo.clusters.iter().map(|c| c.label.as_str()))
            .chain(topo.edges.iter().filter_map(|e| e.label.as_deref()))
            .collect::<Vec<_>>()
            .join("\n");
        let canvas_json = serde_json::to_string(canvas)?;
        let topo_json = serde_json::to_string(topo)?;
        self.write_tx(|tx| {
            let old = self.remove_path_rows(tx, path)?;
            let wanted = canvas.id.clone().unwrap_or_else(|| markdown::derive_id(path));
            let id = Self::claim_id(tx, &wanted, path)?;
            let rowid = Self::insert_node_row(
                tx,
                &id,
                path,
                "canvas",
                &title,
                "canvas",
                canvas.client.as_deref(),
                canvas.project.as_deref(),
                None,
                None,
                None,
                None,
                None,
                None,
                "[]",
                "{}",
                hash,
            )?;
            Self::insert_body_and_fts(tx, rowid, &id, &text, &title, &text, "", canvas.client.as_deref().unwrap_or_default())?;
            tx.prepare_cached("INSERT INTO canvases (node_id, canvas, topology, mermaid) VALUES (?1, ?2, ?3, ?4)")?
                .execute(params![id, canvas_json, topo_json, topo.mermaid])?;
            {
                let key_dir = link_key(path.rsplit_once('/').map(|(d, _)| d).unwrap_or(""));
                let mut ins = tx.prepare_cached("INSERT INTO links (source_id, target, kind, key_target, key_source_dir) VALUES (?1, ?2, ?3, ?4, ?5)")?;
                for n in &canvas.nodes {
                    if let Some(r) = &n.node_ref {
                        ins.execute(params![id, r, "canvas_card", link_key(r), key_dir])?;
                    }
                    if let Some(f) = &n.file {
                        ins.execute(params![id, f, "canvas_file", link_key(f), key_dir])?;
                    }
                }
            }
            Self::set_keys(tx, &id, path, &title, &title)?; // --- fidelity ---
            self.insert_chunks(tx, &id, &title, &text)?;
            self.after_node_change(tx, Some(&id), old.as_deref())?;
            Ok(id)
        })
    }

    /// Index a binary asset (PDF, image, audio) with its extracted text.
    pub fn upsert_asset(&self, path: &str, node_type: &str, text: &str, hash: &str) -> CoreResult<String> {
        self.write_tx(|tx| {
            let old = self.remove_path_rows(tx, path)?;
            let id = Self::claim_id(tx, &markdown::derive_id(&format!("asset:{path}")), path)?;
            let title = file_stem(path);
            let rowid = Self::insert_node_row(
                tx, &id, path, "asset", &title, node_type, None, None, None, None, None, None, None, None, "[]", "{}", hash,
            )?;
            Self::insert_body_and_fts(tx, rowid, &id, text, &title, text, "", "")?;
            Self::set_keys(tx, &id, path, &title, &title)?; // --- fidelity ---
            self.insert_chunks(tx, &id, &title, text)?;
            self.after_node_change(tx, Some(&id), old.as_deref())?;
            Ok(id)
        })
    }

    pub fn upsert_annotation_layer(&self, layer: &AnnotationLayer) -> CoreResult<()> {
        self.write().execute(
            "INSERT OR REPLACE INTO annotation_layers (asset_path, layer) VALUES (?1, ?2)",
            params![layer.asset, serde_json::to_string(layer)?],
        )?;
        Ok(())
    }

    pub fn remove_annotation_layer(&self, asset_path: &str) -> CoreResult<()> {
        self.write().execute("DELETE FROM annotation_layers WHERE asset_path = ?1", [asset_path])?;
        Ok(())
    }

    pub fn annotation_layers(&self, asset_path: Option<&str>) -> CoreResult<Vec<AnnotationLayer>> {
        let conn = self.reader();
        let mut stmt = conn.prepare(
            "SELECT layer FROM annotation_layers WHERE (?1 IS NULL OR asset_path = ?1) ORDER BY asset_path",
        )?;
        let rows = stmt.query_map([asset_path], |r| r.get::<_, String>(0))?;
        let mut out = Vec::new();
        for raw in rows {
            out.push(serde_json::from_str(&raw?)?);
        }
        Ok(out)
    }

    /// Remove whatever is indexed for `path` (file deleted or renamed).
    pub fn remove_path(&self, path: &str) -> CoreResult<()> {
        self.write_tx(|tx| {
            // --- fidelity --- a move shows up as remove + create: keep the id for the new path
            tx.execute(
                "INSERT INTO recent_removals (content_hash, id, path, removed_at) \
                 SELECT content_hash, id, path, datetime('now') FROM nodes WHERE path = ?1 AND kind = 'markdown'",
                [path],
            )?;
            tx.execute("DELETE FROM index_problems WHERE path = ?1", [path])?;
            let old = self.remove_path_rows(tx, path)?;
            tx.execute("DELETE FROM annotation_layers WHERE asset_path = ?1", [path])?;
            if old.is_some() {
                self.after_node_change(tx, None, old.as_deref())?;
            }
            Ok(())
        })
    }

    // --- performance --- link resolution, per changed file instead of per vault.
    //
    // Rules (first match wins), as Obsidian resolves links (--- fidelity ---):
    // `[[#Heading]]` is the note itself; 1. exact id; 2. full path (match key);
    // 3. path suffix after a `/` (`[[folder/note]]`); 4. file name; 5. title.
    // Names match by NFC, case-insensitive key (`key_*` columns). Rules 3–5
    // prefer a note in the linking note's folder, then the shortest path,
    // then the smaller id; rule 2 the shortest path, then the smaller id.

    /// Resolve one link with indexed lookups.
    fn resolve_target(conn: &Connection, target: &str, key_target: &str, key_source_dir: &str) -> CoreResult<Option<String>> {
        if let Some(id) =
            conn.prepare_cached("SELECT id FROM nodes WHERE id = ?1")?.query_row([target], |r| r.get::<_, String>(0)).optional()?
        {
            return Ok(Some(id));
        }
        let min = |sql: &str, p: &[&dyn rusqlite::ToSql]| -> CoreResult<Option<String>> {
            Ok(conn.prepare_cached(sql)?.query_row(p, |r| r.get::<_, Option<String>>(0))?)
        };
        if let Some(id) = min(
            "SELECT substr(MIN(printf('%09d', length(path)) || id), 10) FROM nodes WHERE key_path IN (?1, ?1 || '.canvas.json')",
            &[&key_target],
        )? {
            return Ok(Some(id));
        }
        if key_target.contains('/') {
            let lo = reversed(&format!("/{key_target}"));
            let hi = format!("{lo}\u{10FFFF}");
            if let Some(id) = min(
                "SELECT substr(MIN((key_dir != ?3) || printf('%09d', length(path)) || id), 11) FROM nodes \
                 WHERE rkey_path >= ?1 AND rkey_path < ?2 AND substr(rkey_path, 1, length(?1)) = ?1",
                &[&lo, &hi, &key_source_dir],
            )? {
                return Ok(Some(id));
            }
        }
        if let Some(id) = min(
            "SELECT substr(MIN((key_dir != ?2) || printf('%09d', length(path)) || id), 11) FROM nodes WHERE key_stem = ?1",
            &[&key_target, &key_source_dir],
        )? {
            return Ok(Some(id));
        }
        min(
            "SELECT substr(MIN((key_dir != ?2) || printf('%09d', length(path)) || id), 11) FROM nodes WHERE key_title = ?1",
            &[&key_target, &key_source_dir],
        )
    }

    /// Every link key (`links.key_target`) that could resolve to the node `id`.
    fn candidate_keys(conn: &Connection, id: &str) -> CoreResult<Vec<String>> {
        let row: Option<(String, String, String)> = conn
            .prepare_cached("SELECT key_path, key_stem, key_title FROM nodes WHERE id = ?1")?
            .query_row([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        let Some((key_path, stem, title)) = row else { return Ok(vec![]) };
        let mut keys: Vec<String> = vec![link_key(id), key_path.clone(), stem, title];
        if let Some(p) = key_path.strip_suffix(".canvas.json") {
            keys.push(p.to_string());
        }
        for (i, c) in key_path.char_indices() {
            if c == '/' {
                keys.push(key_path[i + 1..].to_string());
            }
        }
        keys.sort();
        keys.dedup();
        Ok(keys)
    }

    /// Re-resolve the links that a change of nodes `new_ids` (written) and
    /// `old_ids` (removed or replaced) can affect: their own outgoing links,
    /// links that pointed at the old nodes, and links whose target key names
    /// one of the new nodes.
    fn resolve_affected(conn: &Connection, new_ids: &[String], old_ids: &[String]) -> CoreResult<()> {
        type LinkRow = (String, Option<String>, String, String, String, String);
        let mut rows: HashMap<i64, LinkRow> = HashMap::new();
        let mut collect = |sql: &str, p: &str| -> CoreResult<()> {
            let mut stmt = conn.prepare_cached(sql)?;
            let it = stmt.query_map([p], |r| {
                Ok((r.get::<_, i64>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))
            })?;
            for r in it {
                let (rowid, row) = r?;
                rows.insert(rowid, row);
            }
            Ok(())
        };
        const COLS: &str = "rowid, target, target_id, key_target, key_source_dir, kind, source_id";
        for id in new_ids {
            collect(&format!("SELECT {COLS} FROM links WHERE source_id = ?1"), id)?;
            collect(&format!("SELECT {COLS} FROM links WHERE target_id = ?1"), id)?;
            for key in Self::candidate_keys(conn, id)? {
                collect(&format!("SELECT {COLS} FROM links WHERE key_target = ?1"), &key)?;
            }
        }
        for id in old_ids {
            collect(&format!("SELECT {COLS} FROM links WHERE target_id = ?1"), id)?;
        }
        let mut memo: HashMap<(String, String), Option<String>> = HashMap::new();
        let mut upd = conn.prepare_cached("UPDATE links SET target_id = ?1 WHERE rowid = ?2")?;
        for (rowid, (target, old, key_target, key_dir, kind, source)) in rows {
            let new = if key_target.is_empty() && (kind == "link" || kind == "embed") {
                Some(source)
            } else {
                let k = (target, key_dir);
                match memo.get(&k) {
                    Some(v) => v.clone(),
                    None => {
                        let v = Self::resolve_target(conn, &k.0, &key_target, &k.1)?;
                        memo.insert(k, v.clone());
                        v
                    }
                }
            };
            if new != old {
                upd.execute(params![new, rowid])?;
            }
        }
        Ok(())
    }

    /// Resolve every link in the vault at once (end of a full scan): hash
    /// maps of all ids and match keys, then one update per link whose target changed.
    pub fn resolve_all(&self) -> CoreResult<()> {
        self.write_tx(|conn| {
            let nodes: Vec<(String, String, String, String, String, String)> = {
                let mut stmt = conn.prepare("SELECT id, path, key_path, key_stem, key_dir, key_title FROM nodes")?;
                let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?;
                rows.collect::<Result<_, _>>()?
            };
            let ids: HashSet<&str> = nodes.iter().map(|n| n.0.as_str()).collect();
            // (path length in characters, id, folder key)
            type Cand<'a> = (usize, &'a str, &'a str);
            let mut by_path: HashMap<&str, Cand> = HashMap::new();
            let mut suffix: HashMap<&str, Vec<Cand>> = HashMap::new();
            let mut stem: HashMap<&str, Vec<Cand>> = HashMap::new();
            let mut title: HashMap<&str, Vec<Cand>> = HashMap::new();
            for (id, path, key_path, key_stem, key_dir, key_title) in &nodes {
                let c: Cand = (path.chars().count(), id.as_str(), key_dir.as_str());
                let e = by_path.entry(key_path.as_str()).or_insert(c);
                if (c.0, c.1) < (e.0, e.1) {
                    *e = c;
                }
                for (i, ch) in key_path.char_indices() {
                    if ch == '/' {
                        suffix.entry(&key_path[i + 1..]).or_default().push(c);
                    }
                }
                stem.entry(key_stem.as_str()).or_default().push(c);
                title.entry(key_title.as_str()).or_default().push(c);
            }
            for v in suffix.values_mut().chain(stem.values_mut()).chain(title.values_mut()) {
                v.sort();
            }
            // Same folder first, then shortest path, then the smaller id.
            let pick = |v: Option<&Vec<Cand>>, dir: &str| -> Option<String> {
                let v = v?;
                v.iter().find(|c| c.2 == dir).or(v.first()).map(|c| c.1.to_string())
            };
            let resolve = |target: &str, key: &str, dir: &str| -> Option<String> {
                if ids.contains(target) {
                    return Some(target.to_string());
                }
                let a = by_path.get(key);
                let b = by_path.get(format!("{key}.canvas.json").as_str());
                if let Some(c) = [a, b].into_iter().flatten().min_by(|x, y| (x.0, x.1).cmp(&(y.0, y.1))) {
                    return Some(c.1.to_string());
                }
                if key.contains('/') {
                    if let Some(id) = pick(suffix.get(key), dir) {
                        return Some(id);
                    }
                }
                pick(stem.get(key), dir).or_else(|| pick(title.get(key), dir))
            };
            type Link = (i64, String, Option<String>, String, String, String, String);
            let links: Vec<Link> = {
                let mut stmt = conn.prepare("SELECT rowid, target, target_id, key_target, key_source_dir, kind, source_id FROM links")?;
                let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))?;
                rows.collect::<Result<_, _>>()?
            };
            let mut upd = conn.prepare_cached("UPDATE links SET target_id = ?1 WHERE rowid = ?2")?;
            let mut memo: HashMap<(&str, &str), Option<String>> = HashMap::new();
            for (rowid, target, old, key, dir, kind, source) in &links {
                let new = if key.is_empty() && (kind == "link" || kind == "embed") {
                    Some(source.clone())
                } else {
                    memo.entry((target.as_str(), dir.as_str())).or_insert_with(|| resolve(target, key, dir)).clone()
                };
                if new != *old {
                    upd.execute(params![new, rowid])?;
                }
            }
            Ok(())
        })
    }

    /// The single-statement resolution of the fidelity work (every link in
    /// one UPDATE, unindexed suffix scan). Kept only to prove that the
    /// incremental and in-memory resolution give identical targets.
    #[doc(hidden)]
    pub fn resolve_all_reference_sql(&self) -> CoreResult<()> {
        self.write().execute_batch(
            "UPDATE links SET target_id = CASE WHEN links.key_target = '' AND links.kind IN ('link', 'embed') THEN links.source_id ELSE COALESCE(
                (SELECT id FROM nodes WHERE id = links.target),
                (SELECT substr(MIN(printf('%09d', length(path)) || id), 10) FROM nodes WHERE key_path IN (links.key_target, links.key_target || '.canvas.json')),
                (SELECT substr(MIN((key_dir != links.key_source_dir) || printf('%09d', length(path)) || id), 11) FROM nodes
                    WHERE instr(links.key_target, '/') > 0 AND substr(key_path, -length(links.key_target) - 1) = '/' || links.key_target),
                (SELECT substr(MIN((key_dir != links.key_source_dir) || printf('%09d', length(path)) || id), 11) FROM nodes WHERE key_stem = links.key_target),
                (SELECT substr(MIN((key_dir != links.key_source_dir) || printf('%09d', length(path)) || id), 11) FROM nodes WHERE key_title = links.key_target)
            ) END;",
        )?;
        Ok(())
    }

    /// `(rowid, target_id)` of every link, for comparisons.
    #[doc(hidden)]
    pub fn link_targets(&self) -> CoreResult<Vec<(i64, Option<String>)>> {
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT rowid, target_id FROM links ORDER BY rowid")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn get_summary(&self, id: &str) -> CoreResult<Option<NodeSummary>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(&format!("SELECT {SUMMARY_COLS} FROM nodes WHERE id = ?1"))?;
        Ok(stmt.query_row([id], summary_from_row).optional()?)
    }

    /// Resolve a reference given by an agent or the UI: id, path, path
    /// suffix, file name, title or display title (NFC, case-insensitive).
    /// The first kind of match that finds anything decides; when it finds
    /// several notes the reference is ambiguous and an error lists them, so
    /// nobody edits the wrong one of several notes called the same.
    pub fn resolve(&self, reference: &str) -> CoreResult<Option<NodeSummary>> {
        // --- fidelity --- tiers, NFC keys and `Ambiguous` instead of a silent pick
        let r = reference.trim().trim_start_matches("[[").trim_end_matches("]]");
        let r = r.split(['#', '|']).next().unwrap_or(r).trim();
        if r.is_empty() {
            return Ok(None);
        }
        let key = link_key(r);
        // --- performance --- the suffix tier uses the reversed-key index
        let lo = reversed(&format!("/{key}"));
        let hi = format!("{lo}\u{10FFFF}");
        let conn = self.reader();
        for cond in [
            "id = ?1 AND ?2 IS NOT NULL",
            "path = ?1 AND ?2 IS NOT NULL",
            "key_path = ?2 OR key_path = ?2 || '.canvas.json'",
            "instr(?2, '/') > 0 AND rkey_path >= ?3 AND rkey_path < ?4 AND substr(rkey_path, 1, length(?3)) = ?3",
            "key_stem = ?2",
            "key_title = ?2",
            "key_display = ?2",
        ] {
            let uses_range = cond.contains("?3");
            let sql = format!("SELECT {SUMMARY_COLS} FROM nodes WHERE {cond} ORDER BY length(path), path LIMIT 26");
            let mut stmt = conn.prepare_cached(&sql)?;
            let mut rows: Vec<NodeSummary> = if uses_range {
                stmt.query_map(params![r, key, lo, hi], summary_from_row)?.collect::<Result<_, _>>()?
            } else {
                stmt.query_map(params![r, key], summary_from_row)?.collect::<Result<_, _>>()?
            };
            match rows.len() {
                0 => continue,
                1 => return Ok(rows.pop()),
                _ => {
                    return Err(CoreError::Ambiguous {
                        reference: r.to_string(),
                        candidates: rows.into_iter().map(|s| s.path).collect(),
                    })
                }
            }
        }
        Ok(None)
    }

    /// Resolve a link target written in the note at `source_path` the way
    /// Obsidian does (never ambiguous: same folder first, then the shortest
    /// path). For displaying links and transclusions, not for writes.
    pub fn resolve_link(&self, target: &str, source_path: &str) -> CoreResult<Option<NodeSummary>> {
        let t = target.trim().trim_start_matches("[[").trim_end_matches("]]");
        let t = t.split(['#', '|']).next().unwrap_or(t).trim();
        let source_dir = link_key(source_path.rsplit_once('/').map(|(d, _)| d).unwrap_or(""));
        let key = link_key(&markdown::resolve_relative(source_path, t));
        if key.is_empty() {
            return self.get_summary_by_path(source_path);
        }
        let lo = reversed(&format!("/{key}"));
        let hi = format!("{lo}\u{10FFFF}");
        let conn = self.reader();
        for cond in [
            "id = ?1",
            "key_path = ?2 OR key_path = ?2 || '.canvas.json'",
            "instr(?2, '/') > 0 AND rkey_path >= ?4 AND rkey_path < ?5 AND substr(rkey_path, 1, length(?4)) = ?4",
            "key_stem = ?2",
            "key_title = ?2",
        ] {
            let sql = format!("SELECT {SUMMARY_COLS} FROM nodes WHERE {cond} ORDER BY (key_dir = ?3) DESC, length(path), path LIMIT 1");
            let found = if cond.contains("?4") {
                conn.prepare_cached(&sql)?.query_row(params![t, key, source_dir, lo, hi], summary_from_row).optional()?
            } else {
                conn.prepare_cached(&sql)?.query_row(params![t, key, source_dir], summary_from_row).optional()?
            };
            if let Some(s) = found {
                return Ok(Some(s));
            }
        }
        Ok(None)
    }

    pub fn get_summary_by_path(&self, path: &str) -> CoreResult<Option<NodeSummary>> {
        let conn = self.reader();
        let found = conn
            .prepare_cached(&format!("SELECT {SUMMARY_COLS} FROM nodes WHERE path = ?1"))?
            .query_row([path], summary_from_row)
            .optional()?;
        Ok(found)
    }

    pub fn body(&self, id: &str) -> CoreResult<Option<String>> {
        Ok(self
            .reader()
            .prepare_cached("SELECT body FROM bodies WHERE node_id = ?1")?
            .query_row([id], |r| r.get(0))
            .optional()?)
    }

    pub fn frontmatter_json(&self, id: &str) -> CoreResult<Option<serde_json::Value>> {
        let raw: Option<String> = self
            .reader()
            .prepare_cached("SELECT frontmatter FROM nodes WHERE id = ?1")?
            .query_row([id], |r| r.get(0))
            .optional()?;
        Ok(raw.map(|r| serde_json::from_str(&r)).transpose()?)
    }

    /// Every Markdown node with its frontmatter (databases read rows from this).
    pub fn markdown_with_frontmatter(&self) -> CoreResult<Vec<(NodeSummary, serde_json::Value)>> {
        let conn = self.reader();
        let sql = format!("SELECT {SUMMARY_COLS}, frontmatter FROM nodes WHERE kind = 'markdown' ORDER BY path");
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |row| {
            let s = summary_from_row(row)?;
            let fm: Option<String> = row.get(SUMMARY_N)?;
            Ok((s, fm))
        })?;
        let mut out = Vec::new();
        for r in rows {
            let (s, fm) = r?;
            let v = fm.and_then(|f| serde_json::from_str(&f).ok()).unwrap_or(serde_json::Value::Null);
            out.push((s, v));
        }
        Ok(out)
    }

    /// Checked and total `- [ ]` items per node.
    pub fn checkbox_counts(&self) -> CoreResult<std::collections::HashMap<String, (u32, u32)>> {
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT node_id, SUM(done), COUNT(*) FROM checkboxes GROUP BY node_id")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, u32>(1)?, r.get::<_, u32>(2)?))))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn filter_sql(filter: &NodeFilter, alias: &str) -> (String, Vec<String>) {
        let mut clauses = Vec::new();
        let mut args = Vec::new();
        let mut push = |clause: &str, value: &Option<String>| {
            if let Some(v) = value.as_ref().filter(|v| !v.is_empty()) {
                args.push(v.clone());
                clauses.push(clause.replace("{}", &format!("?{}", args.len())).replace("{a}", alias));
            }
        };
        push("lower({a}.client) = lower({})", &filter.client);
        push("lower({a}.project) = lower({})", &filter.project);
        push("{a}.node_type = {}", &filter.node_type);
        push("lower({a}.status) = lower({})", &filter.status);
        push("{a}.kind = {}", &filter.kind);
        push(
            "EXISTS (SELECT 1 FROM json_each({a}.tags) WHERE json_each.value = lower(trim({}, '#')))",
            &filter.tag,
        );
        let sql = if clauses.is_empty() { "1".to_string() } else { clauses.join(" AND ") };
        (sql, args)
    }

    fn has_filter(filter: &NodeFilter) -> bool {
        [&filter.client, &filter.project, &filter.node_type, &filter.status, &filter.kind, &filter.tag]
            .iter()
            .any(|v| v.as_deref().is_some_and(|v| !v.is_empty()))
    }

    /// One page of nodes (`limit`, default 500, and `offset`), sorted by kind and title.
    pub fn list(&self, filter: &NodeFilter) -> CoreResult<Vec<NodeSummary>> {
        self.list_page(filter, Some(filter.limit.unwrap_or(500)))
    }

    // --- performance --- every matching node, without a row cap.
    pub fn list_all(&self, filter: &NodeFilter) -> CoreResult<Vec<NodeSummary>> {
        self.list_page(&NodeFilter { offset: None, ..filter.clone() }, None)
    }

    /// All Markdown nodes of the given types (optionally of one client).
    pub fn list_types(&self, client: Option<&str>, types: &[&str]) -> CoreResult<Vec<NodeSummary>> {
        if types.is_empty() {
            return Ok(vec![]);
        }
        let placeholders = (0..types.len()).map(|i| format!("?{}", i + 2)).collect::<Vec<_>>().join(", ");
        let sql = format!(
            "SELECT {} FROM nodes n WHERE n.kind = 'markdown' AND n.node_type IN ({placeholders}) \
             AND (?1 IS NULL OR lower(n.client) = lower(?1)) ORDER BY lower(n.title)",
            summary_cols("n")
        );
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(&sql)?;
        let mut values: Vec<rusqlite::types::Value> =
            vec![client.filter(|c| !c.is_empty()).map_or(rusqlite::types::Value::Null, |c| rusqlite::types::Value::Text(c.into()))];
        values.extend(types.iter().map(|t| rusqlite::types::Value::Text(t.to_string())));
        let rows = stmt.query_map(rusqlite::params_from_iter(values.iter()), summary_from_row)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn list_page(&self, filter: &NodeFilter, limit: Option<usize>) -> CoreResult<Vec<NodeSummary>> {
        let (where_sql, args) = Self::filter_sql(filter, "n");
        let limit = limit.map_or(-1, |l| l.min(i64::MAX as usize) as i64);
        let offset = filter.offset.unwrap_or(0) as i64;
        let sql = format!(
            "SELECT {} FROM nodes n WHERE {where_sql} ORDER BY n.kind DESC, lower(n.title), n.rowid LIMIT {limit} OFFSET {offset}",
            summary_cols("n")
        );
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(args.iter()), summary_from_row)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Number of nodes matching a filter (paging in the UI).
    pub fn count(&self, filter: &NodeFilter) -> CoreResult<usize> {
        let (where_sql, args) = Self::filter_sql(filter, "n");
        let conn = self.reader();
        let n: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM nodes n WHERE {where_sql}"), rusqlite::params_from_iter(args.iter()), |r| r.get(0))?;
        Ok(n as usize)
    }

    fn fulltext(&self, query: &str, filter: &NodeFilter, limit: usize) -> CoreResult<Vec<NodeSummary>> {
        let Some(q) = fts_query(query) else { return Ok(vec![]) };
        let terms = fts_terms(query);
        let hits = self.fulltext_match(&q, &terms, filter, limit)?;
        if !hits.is_empty() {
            return Ok(hits);
        }
        // --- performance --- a question rarely has all its words in one note:
        // fall back to any of the meaningful words, ranked by BM25.
        match fts_or_query(query) {
            Some(or) => self.fulltext_match(&or, &terms, filter, limit),
            None => Ok(hits),
        }
    }

    /// Top `limit` matches of an FTS5 query. The ranking runs on the FTS
    /// table alone; only the top rows are joined and get a snippet.
    fn fulltext_match(&self, q: &str, terms: &[String], filter: &NodeFilter, limit: usize) -> CoreResult<Vec<NodeSummary>> {
        let (where_sql, mut args) = Self::filter_sql(filter, "n");
        args.push(q.to_string());
        let qi = args.len();
        let sql = if Self::has_filter(filter) {
            format!(
                "SELECT {}, f.rank FROM (SELECT rowid AS r, rank FROM nodes_fts WHERE nodes_fts MATCH ?{qi}) f \
                 JOIN nodes n ON n.rowid = f.r WHERE {where_sql} ORDER BY f.rank LIMIT {limit}",
                summary_cols("n")
            )
        } else {
            format!(
                "SELECT {}, f.rank FROM (SELECT rowid AS r, rank FROM nodes_fts WHERE nodes_fts MATCH ?{qi} ORDER BY rank LIMIT {limit}) f \
                 JOIN nodes n ON n.rowid = f.r WHERE {where_sql} ORDER BY f.rank",
                summary_cols("n")
            )
        };
        let conn = self.read_with(Some(QUERY_BUDGET));
        let mut hits: Vec<NodeSummary> = {
            let mut stmt = conn.prepare_cached(&sql)?;
            let rows = stmt.query_map(rusqlite::params_from_iter(args.iter()), |row| {
                let mut s = summary_from_row(row)?;
                let rank: f64 = row.get(SUMMARY_N)?;
                s.score = Some(-rank);
                Ok(s)
            })?;
            rows.collect::<Result<_, _>>().map_err(budget_error)?
        };
        // Snippets from the indexed text of the top rows only. (FTS5's snippet()
        // with `rowid = ?` re-reads the whole doclist of a common term: 25 ms per row.)
        let mut text = conn.prepare_cached("SELECT body FROM nodes_fts WHERE rowid = (SELECT rowid FROM nodes WHERE id = ?1)")?;
        for h in hits.iter_mut() {
            let body: Option<String> = text.query_row([&h.id], |r| r.get(0)).optional()?;
            h.snippet = body.and_then(|b| snippet_for(&b, terms, 12));
        }
        Ok(hits)
    }

    /// Load the passage signatures of the current model (first semantic query).
    fn ensure_vectors(&self, model: &str) -> CoreResult<()> {
        self.vectors_used.store(epoch().elapsed().as_secs(), Ordering::Relaxed);
        self.vectors_reaper.call_once(|| {
            let (cache, used) = (Arc::downgrade(&self.vectors), self.vectors_used.clone());
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(30));
                let Some(cache) = cache.upgrade() else { break };
                if epoch().elapsed().as_secs().saturating_sub(used.load(Ordering::Relaxed)) > VECTOR_IDLE.as_secs() {
                    *cache.lock().unwrap_or_else(|p| p.into_inner()) = None;
                }
            });
        });
        // Lock order everywhere: database connection first, then the cache.
        let conn = self.reader();
        let mut cache = self.vectors.lock().unwrap_or_else(|p| p.into_inner());
        if cache.as_ref().is_some_and(|c| c.model == model && !c.needs_compaction()) {
            return Ok(());
        }
        let mut stmt = conn.prepare("SELECT chunk_rowid, node_id, sig FROM chunk_sig WHERE model = ?1")?;
        let mut rows = stmt.query([model])?;
        let mut c: Option<VecCache> = None;
        while let Some(r) = rows.next()? {
            let rowid: i64 = r.get(0)?;
            let node: String = r.get(1)?;
            let sig = vecindex::sig_from_blob(r.get_ref(2)?.as_blob()?);
            let c = c.get_or_insert_with(|| VecCache::new(model, sig.bits.len() / 2));
            c.upsert(&node, rowid, &sig);
        }
        *cache = Some(c.unwrap_or_else(|| VecCache::new(model, 0)));
        Ok(())
    }

    fn semantic(&self, query: &str, filter: &NodeFilter, limit: usize) -> CoreResult<Vec<NodeSummary>> {
        let e = self.embedder();
        let query: String = query.chars().take(4 * MAX_QUERY_CHARS).collect();
        let qv = e.embed_query(&query);
        if qv.iter().all(|x| *x == 0.0) {
            return Ok(vec![]);
        }
        let allowed: Option<HashSet<String>> = if Self::has_filter(filter) {
            let (where_sql, args) = Self::filter_sql(filter, "n");
            let conn = self.reader();
            let mut stmt = conn.prepare_cached(&format!("SELECT n.id FROM nodes n WHERE {where_sql}"))?;
            let rows = stmt.query_map(rusqlite::params_from_iter(args.iter()), |r| r.get::<_, String>(0))?;
            Some(rows.collect::<Result<_, _>>()?)
        } else {
            None
        };
        self.ensure_vectors(e.name())?;
        let candidates = {
            let cache = self.vectors.lock().unwrap_or_else(|p| p.into_inner());
            let Some(c) = cache.as_ref() else { return Ok(vec![]) };
            // Re-rank the two best passages of this many notes (recall@10 against
            // the brute-force search: see docs/performance.md). The environment
            // variable overrides it for benchmarks.
            let max_nodes = std::env::var("UNBOUNDSLATE_SEMANTIC_POOL").ok().and_then(|v| v.parse().ok()).unwrap_or((limit * 150).clamp(1500, 3000));
            c.candidates(&qv, allowed.as_ref(), 2, max_nodes)
        };
        if candidates.is_empty() {
            return Ok(vec![]);
        }
        // Exact re-ranking of the candidate passages.
        let mut best: HashMap<String, (f32, String)> = HashMap::new();
        {
            let conn = self.reader();
            let placeholders = (0..candidates.len()).map(|i| format!("?{}", i + 2)).collect::<Vec<_>>().join(",");
            let mut stmt = conn.prepare(&format!(
                "SELECT node_id, text, vector FROM chunks WHERE model = ?1 AND rowid IN ({placeholders}) AND vector IS NOT NULL"
            ))?;
            let mut values: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Text(e.name().into())];
            values.extend(candidates.iter().map(|r| rusqlite::types::Value::Integer(*r)));
            let mut rows = stmt.query(rusqlite::params_from_iter(values.iter()))?;
            while let Some(r) = rows.next()? {
                let node: String = r.get(0)?;
                let v = vecindex::q8_from_blob(r.get_ref(2)?.as_blob()?);
                let sim = embedding::cosine(&qv, &v);
                if best.get(&node).is_none_or(|(s, _)| sim > *s) {
                    best.insert(node, (sim, r.get(1)?));
                }
            }
        }
        let min = e.min_score();
        let mut ranked: Vec<(String, f32, String)> =
            best.into_iter().filter(|(_, (s, _))| *s > min).map(|(id, (s, t))| (id, s, t)).collect();
        ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then_with(|| a.0.cmp(&b.0)));
        ranked.truncate(limit);
        let mut out = Vec::with_capacity(ranked.len());
        for (id, sim, text) in ranked {
            if let Some(mut s) = self.get_summary(&id)? {
                s.snippet = Some(embedding::excerpt(&text, 240));
                s.score = Some(((sim as f64) * 1000.0).round() / 1000.0);
                out.push(s);
            }
        }
        Ok(out)
    }

    /// The previous brute-force semantic search over every passage. Kept
    /// only to measure the recall of [`Index::search`] against it.
    #[doc(hidden)]
    pub fn semantic_exact(&self, query: &str, limit: usize) -> CoreResult<Vec<String>> {
        let e = self.embedder();
        let qv = e.embed_query(query);
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT node_id, vector FROM chunks WHERE model = ?1 AND vector IS NOT NULL")?;
        let mut rows = stmt.query([e.name()])?;
        let mut best: HashMap<String, f32> = HashMap::new();
        while let Some(r) = rows.next()? {
            let sim = embedding::cosine(&qv, &vecindex::q8_from_blob(r.get_ref(1)?.as_blob()?));
            let id: String = r.get(0)?;
            let b = best.entry(id).or_insert(f32::NEG_INFINITY);
            if sim > *b {
                *b = sim;
            }
        }
        let min = e.min_score();
        let mut v: Vec<(String, f32)> = best.into_iter().filter(|(_, s)| *s > min).collect();
        v.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        Ok(v.into_iter().take(limit).map(|(id, _)| id).collect())
    }

    // --- performance ---
    /// Top `limit` matches of a ready FTS5 expression (e.g. `"a"* OR "b"*`),
    /// ranked by BM25 on the FTS table alone, with snippets for `terms`.
    pub fn search_fts_expression(&self, expr: &str, terms: &[String], limit: usize) -> CoreResult<Vec<NodeSummary>> {
        self.fulltext_match(expr, terms, &NodeFilter::default(), limit.clamp(1, 600))
    }

    // --- performance ---
    /// Full-text search for notes with *all* words (no OR fallback): for
    /// callers that run and explain their own fallback (agent `search_nodes`).
    pub fn search_fulltext_all_words(&self, query: &str, filter: &NodeFilter) -> CoreResult<Vec<NodeSummary>> {
        let limit = filter.limit.unwrap_or(20).clamp(1, 200);
        let Some(q) = fts_query(query) else { return Ok(vec![]) };
        self.fulltext_match(&q, &fts_terms(query), filter, limit)
    }

    /// Full-text, semantic or hybrid (reciprocal rank fusion) search.
    pub fn search(&self, query: &str, filter: &NodeFilter, mode: SearchMode) -> CoreResult<Vec<NodeSummary>> {
        let limit = filter.limit.unwrap_or(20).clamp(1, 200);
        match mode {
            SearchMode::Fulltext => self.fulltext(query, filter, limit),
            SearchMode::Semantic => self.semantic(query, filter, limit),
            SearchMode::Hybrid => {
                let ft = self.fulltext(query, filter, limit * 2)?;
                let sem = self.semantic(query, filter, limit * 2)?;
                let mut fused: Vec<(f64, NodeSummary)> = Vec::new();
                let k = 60.0;
                for (rank, hit) in ft.into_iter().enumerate() {
                    fused.push((1.0 / (k + rank as f64 + 1.0) * 1.2, hit));
                }
                for (rank, hit) in sem.into_iter().enumerate() {
                    let add = 1.0 / (k + rank as f64 + 1.0);
                    if let Some(existing) = fused.iter_mut().find(|(_, h)| h.id == hit.id) {
                        existing.0 += add;
                    } else {
                        fused.push((add, hit));
                    }
                }
                fused.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
                Ok(fused
                    .into_iter()
                    .take(limit)
                    .map(|(score, mut hit)| {
                        hit.score = Some((score * 1000.0).round() / 1000.0);
                        hit
                    })
                    .collect())
            }
        }
    }

    fn link_refs(&self, sql: &str, id: &str) -> CoreResult<Vec<LinkRef>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(sql)?;
        let rows = stmt.query_map([id], |r| {
            Ok(LinkRef {
                source_id: r.get(0)?,
                source_title: r.get(1)?,
                source_path: r.get(2)?,
                target: r.get(3)?,
                target_id: r.get(4)?,
                target_title: r.get(5)?,
                heading: r.get(6)?,
                block_id: r.get(7)?,
                kind: r.get(8)?,
                line: r.get(9)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn backlinks(&self, id: &str) -> CoreResult<Vec<LinkRef>> {
        self.link_refs(
            "SELECT l.source_id, s.title, s.path, l.target, l.target_id, t.title, l.heading, l.block_id, l.kind, l.line \
             FROM links l JOIN nodes s ON s.id = l.source_id LEFT JOIN nodes t ON t.id = l.target_id \
             WHERE l.target_id = ?1 AND l.source_id != ?1 ORDER BY lower(s.title), l.line",
            id,
        )
    }

    pub fn outgoing(&self, id: &str) -> CoreResult<Vec<LinkRef>> {
        self.link_refs(
            "SELECT l.source_id, s.title, s.path, l.target, l.target_id, t.title, l.heading, l.block_id, l.kind, l.line \
             FROM links l JOIN nodes s ON s.id = l.source_id LEFT JOIN nodes t ON t.id = l.target_id \
             WHERE l.source_id = ?1 ORDER BY l.line",
            id,
        )
    }

    /// Notes that mention `title` in plain text without linking to it.
    pub fn unlinked_mentions(&self, id: &str) -> CoreResult<Vec<NodeSummary>> {
        let Some(node) = self.get_summary(id)? else { return Ok(vec![]) };
        let phrase = format!("\"{}\"", node.title.replace('"', ""));
        let conn = self.read_with(Some(QUERY_BUDGET));
        let sql = format!(
            "SELECT {} FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid \
             WHERE nodes_fts MATCH ?1 AND n.id != ?2 \
             AND NOT EXISTS (SELECT 1 FROM links l WHERE l.source_id = n.id AND l.target_id = ?2) LIMIT 50",
            summary_cols("n")
        );
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map(params![format!("body : {phrase}"), id], summary_from_row)?;
        match rows.collect::<Result<_, _>>() {
            Ok(v) => Ok(v),
            // A title that occurs in thousands of notes: show none rather than block the note switch.
            Err(e) if is_interrupt(&e) => Ok(vec![]),
            Err(e) => Err(e.into()),
        }
    }

    pub fn block(&self, node_id: &str, block_id: &str) -> CoreResult<Option<String>> {
        Ok(self
            .reader()
            .prepare_cached("SELECT text FROM blocks WHERE node_id = ?1 AND block_id = ?2")?
            .query_row([node_id, block_id], |r| r.get(0))
            .optional()?)
    }

    pub fn canvas(&self, id: &str) -> CoreResult<Option<(Canvas, Topology)>> {
        let row: Option<(String, String)> = self
            .reader()
            .prepare_cached("SELECT canvas, topology FROM canvases WHERE node_id = ?1")?
            .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        match row {
            Some((c, t)) => Ok(Some((serde_json::from_str(&c)?, serde_json::from_str(&t)?))),
            None => Ok(None),
        }
    }

    /// Canvas ids that embed a live card for `node_id` (to refresh their topology).
    pub fn canvases_referencing(&self, node_id: &str) -> CoreResult<Vec<String>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(
            "SELECT DISTINCT n.path FROM links l JOIN nodes n ON n.id = l.source_id \
             WHERE l.kind = 'canvas_card' AND l.target_id = ?1",
        )?;
        let rows = stmt.query_map([node_id], |r| r.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn title_of(&self, id: &str) -> Option<String> {
        self.reader()
            .prepare_cached("SELECT title FROM nodes WHERE id = ?1")
            .ok()?
            .query_row([id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn clients(&self) -> CoreResult<Vec<ClientInfo>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(
            "SELECT n.client, COUNT(*), \
               SUM(CASE WHEN n.node_type IN ('task','story','epic') AND lower(COALESCE(n.status,'')) NOT IN ('done','closed','cancelled','canceled') THEN 1 ELSE 0 END), \
               (SELECT json_extract(c.frontmatter, '$.tier') FROM nodes c WHERE c.node_type = 'client' AND (lower(c.title) = lower(n.client) OR lower(c.client) = lower(n.client)) LIMIT 1) \
             FROM nodes n WHERE n.client IS NOT NULL AND n.client != '' GROUP BY lower(n.client) ORDER BY lower(n.client)",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(ClientInfo {
                name: r.get(0)?,
                node_count: r.get(1)?,
                open_tasks: r.get(2)?,
                tier: r.get::<_, Option<rusqlite::types::Value>>(3)?.and_then(|v| match v {
                    rusqlite::types::Value::Text(t) => Some(t),
                    rusqlite::types::Value::Integer(i) => Some(i.to_string()),
                    _ => None,
                }),
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn stats(&self) -> CoreResult<IndexStats> {
        let conn = self.reader();
        let count = |sql: &str| -> CoreResult<u32> { Ok(conn.prepare_cached(sql)?.query_row([], |r| r.get(0))?) };
        Ok(IndexStats {
            nodes: count("SELECT COUNT(*) FROM nodes")?,
            notes: count("SELECT COUNT(*) FROM nodes WHERE kind = 'markdown' AND node_type NOT IN ('task','story','epic')")?,
            tasks: count("SELECT COUNT(*) FROM nodes WHERE node_type IN ('task','story','epic')")?,
            canvases: count("SELECT COUNT(*) FROM nodes WHERE kind = 'canvas'")?,
            links: count("SELECT COUNT(*) FROM links")?,
            unresolved_links: count("SELECT COUNT(*) FROM links WHERE target_id IS NULL")?,
            annotation_layers: count("SELECT COUNT(*) FROM annotation_layers")?,
            index_problems: count("SELECT COUNT(DISTINCT path) FROM index_problems")?, // --- fidelity ---
        })
    }

    /// All link edges between existing nodes (for the knowledge graph).
    pub fn graph_edges(&self) -> CoreResult<Vec<(String, String, String)>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(
            "SELECT DISTINCT source_id, target_id, kind FROM links WHERE target_id IS NOT NULL AND target_id != source_id",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Raw query for blockers: open nodes that block `id` via `relation:blocks`
    /// (A blocks B) or via B's own `relation:blocked_by`.
    pub fn open_blockers(&self, id: &str) -> CoreResult<Vec<String>> {
        let conn = self.reader();
        let mut stmt = conn.prepare_cached(
            "SELECT b.title FROM links l JOIN nodes b ON b.id = l.source_id \
               WHERE l.kind = 'relation:blocks' AND l.target_id = ?1 \
               AND lower(COALESCE(b.status,'')) NOT IN ('done','closed','cancelled','canceled') \
             UNION \
             SELECT b.title FROM links l JOIN nodes b ON b.id = l.target_id \
               WHERE l.kind = 'relation:blocked_by' AND l.source_id = ?1 \
               AND lower(COALESCE(b.status,'')) NOT IN ('done','closed','cancelled','canceled')",
        )?;
        let rows = stmt.query_map([id], |r| r.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Number of open tasks that this node blocks.
    pub fn blocking_count(&self, id: &str) -> CoreResult<u32> {
        Ok(self.reader().prepare_cached(
            "SELECT COUNT(*) FROM links l JOIN nodes t ON t.id = l.target_id \
             WHERE l.kind = 'relation:blocks' AND l.source_id = ?1 \
             AND lower(COALESCE(t.status,'')) NOT IN ('done','closed','cancelled','canceled')",
        )?.query_row([id], |r| r.get(0))?)
    }

    /// `(source title, target)` of links that point at nothing.
    pub fn unresolved(&self) -> CoreResult<Vec<(String, String)>> {
        let conn = self.reader();
        let mut stmt = conn.prepare(
            "SELECT n.title, l.target FROM links l JOIN nodes n ON n.id = l.source_id WHERE l.target_id IS NULL ORDER BY n.title",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    // --- conventions/ux ---
    /// Forget the content hashes of Markdown notes so the next scan
    /// re-indexes them (the conventions changed, the files did not).
    /// --- performance --- also the mtime/size, or the warm start would skip them.
    pub fn invalidate_markdown(&self) -> CoreResult<()> {
        self.write().execute("UPDATE nodes SET content_hash = '', file_mtime = NULL, file_size = NULL WHERE kind = 'markdown'", [])?;
        Ok(())
    }

    // --- conventions/ux ---
    /// Every checkbox line: `(node id, body line, text, done)`.
    pub fn all_checkboxes(&self) -> CoreResult<Vec<(String, u32, String, bool)>> {
        let conn = self.reader();
        let mut stmt = conn.prepare("SELECT node_id, line, text, done FROM checkboxes ORDER BY node_id, line")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn clear(&self) -> CoreResult<()> {
        self.write().execute_batch(
            "DELETE FROM nodes; DELETE FROM bodies; DELETE FROM nodes_fts; DELETE FROM links; DELETE FROM blocks; \
             DELETE FROM checkboxes; DELETE FROM canvases; DELETE FROM annotation_layers; DELETE FROM chunks; DELETE FROM chunk_sig; \
             DELETE FROM index_problems; DELETE FROM recent_removals;",
        )?;
        *self.vectors.lock().unwrap_or_else(|p| p.into_inner()) = None;
        Ok(())
    }
}

impl From<rusqlite::types::FromSqlError> for CoreError {
    fn from(e: rusqlite::types::FromSqlError) -> Self {
        CoreError::Invalid(e.to_string())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::markdown::parse_node;

    fn idx_with(files: &[(&str, &str)]) -> Index {
        let idx = Index::open_in_memory().unwrap();
        for (path, text) in files {
            let stem = file_stem(path);
            let node = parse_node(text, &stem).unwrap();
            idx.upsert_markdown(path, &node, &content_hash(text)).unwrap();
        }
        idx
    }

    fn files() -> Vec<(&'static str, &'static str)> {
        vec![
            ("clients/acme/architecture.md", "---\nid: arch\ntitle: Architecture Workshop\nclient: Acme Corp\ntags: [architecture]\n---\n# Architecture\n\nThe webhook pipeline ingests n8n events. ^flow\n\nSee [[Webhook Pipeline]].\n"),
            ("tasks/webhook.md", "---\nid: t1\ntitle: Webhook Pipeline\ntype: task\nclient: Acme Corp\nstatus: in_progress\npriority_score: 80\nrelations:\n- type: blocks\n  target: Deploy API\n---\nImplement per ![[architecture#^flow]].\n"),
            ("tasks/deploy.md", "---\nid: t2\ntitle: Deploy API\ntype: task\nclient: Acme Corp\nstatus: todo\n---\nMentions Architecture Workshop without a link.\n"),
            ("notes/taxes.md", "---\nid: tax\ntitle: Tax deadlines\nclient: Globex\n---\nQuarterly VAT filing.\n"),
        ]
    }

    #[test]
    fn fulltext_search_with_filters() {
        let idx = idx_with(&files());
        let hits = idx.search("webhook", &NodeFilter::default(), SearchMode::Fulltext).unwrap();
        assert!(hits.iter().any(|h| h.id == "arch"));
        assert_eq!(hits[0].id, "t1", "title match ranks first");
        let filtered = idx
            .search("webhook", &NodeFilter { node_type: Some("task".into()), ..Default::default() }, SearchMode::Fulltext)
            .unwrap();
        assert!(filtered.iter().all(|h| h.node_type == "task"));
        let tagged = idx.list(&NodeFilter { tag: Some("#Architecture".into()), ..Default::default() }).unwrap();
        assert_eq!(tagged.len(), 1);
        assert!(idx.search("\"unbalanced * (", &NodeFilter::default(), SearchMode::Fulltext).is_ok());
    }

    #[test]
    fn semantic_and_hybrid_search() {
        let idx = idx_with(&files());
        let hits = idx.search("events ingestion pipeline", &NodeFilter::default(), SearchMode::Semantic).unwrap();
        assert!(!hits.is_empty());
        assert_ne!(hits[0].id, "tax");
        let hybrid = idx.search("VAT", &NodeFilter::default(), SearchMode::Hybrid).unwrap();
        assert_eq!(hybrid[0].id, "tax");
    }

    #[test]
    fn links_backlinks_blocks_and_relations() {
        let idx = idx_with(&files());
        let back = idx.backlinks("t1").unwrap();
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].source_id, "arch");
        let back_arch = idx.backlinks("arch").unwrap();
        assert_eq!(back_arch[0].kind, "embed");
        assert_eq!(back_arch[0].block_id.as_deref(), Some("flow"));
        assert_eq!(idx.block("arch", "flow").unwrap().unwrap(), "The webhook pipeline ingests n8n events.");
        assert_eq!(idx.open_blockers("t2").unwrap(), vec!["Webhook Pipeline"]);
        assert_eq!(idx.blocking_count("t1").unwrap(), 1);
        let mentions = idx.unlinked_mentions("arch").unwrap();
        assert_eq!(mentions.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), vec!["t2"]);
    }

    #[test]
    fn links_resolve_after_target_appears_and_break_on_delete() {
        let idx = idx_with(&[("a.md", "Link to [[Later]]")]);
        assert_eq!(idx.stats().unwrap().unresolved_links, 1);
        let later = parse_node("---\nid: later\ntitle: Later\n---\n", "Later").unwrap();
        idx.upsert_markdown("later.md", &later, "h").unwrap();
        assert_eq!(idx.stats().unwrap().unresolved_links, 0);
        idx.remove_path("later.md").unwrap();
        assert_eq!(idx.stats().unwrap().unresolved_links, 1);
        assert!(idx.resolve("Later").unwrap().is_none());
    }

    #[test]
    fn duplicate_ids_do_not_collide() {
        let idx = idx_with(&[
            ("a.md", "---\nid: same\ntitle: A\n---\n"),
            ("b.md", "---\nid: same\ntitle: B\n---\n"),
        ]);
        assert_eq!(idx.stats().unwrap().nodes, 2);
        assert_eq!(idx.resolve("B").unwrap().unwrap().path, "b.md");
    }

    #[test]
    fn reindex_replaces_old_rows_and_clients_are_listed() {
        let idx = idx_with(&files());
        let updated = parse_node("---\nid: t1\ntitle: Webhook Pipeline\ntype: task\nclient: Acme Corp\nstatus: done\n---\nshipped\n", "x").unwrap();
        idx.upsert_markdown("tasks/webhook.md", &updated, "h2").unwrap();
        assert_eq!(idx.stats().unwrap().nodes, 4);
        assert!(idx.open_blockers("t2").unwrap().is_empty());
        let clients = idx.clients().unwrap();
        let acme = clients.iter().find(|c| c.name == "Acme Corp").unwrap();
        assert_eq!(acme.open_tasks, 1);
        assert_eq!(idx.resolve("[[tasks/deploy]]").unwrap().unwrap().id, "t2");
    }

    // --- performance ---

    #[test]
    fn incremental_resolution_matches_full_resolution() {
        let idx = idx_with(&[
            ("a/x.md", "---\nid: x\ntitle: Ziel\n---\n[[y]] [[b/y]] [[Ziel]] [[Missing]] [[#Top]]"),
            ("a/y.md", "---\nid: y1\ntitle: Y one\n---\n[[x]]"),
            ("b/y.md", "---\nid: y2\ntitle: Y two\n---\n[[a/x]]"),
        ]);
        let check = |idx: &Index| {
            let ours = idx.link_targets().unwrap();
            idx.resolve_all_reference_sql().unwrap();
            assert_eq!(idx.link_targets().unwrap(), ours, "same targets as the single-statement SQL");
        };
        check(&idx);
        // Same folder wins: `[[y]]` from a/x.md is a/y.md.
        assert_eq!(idx.outgoing("x").unwrap()[0].target_id.as_deref(), Some("y1"));
        // A new note takes over an unresolved link, removing one re-resolves its backlinks.
        let m = parse_node("---\nid: m\ntitle: Missing\n---\n", "Missing").unwrap();
        idx.upsert_markdown("c/missing.md", &m, "h").unwrap();
        check(&idx);
        idx.remove_path("a/y.md").unwrap();
        check(&idx);
        assert_eq!(idx.outgoing("x").unwrap()[0].target_id.as_deref(), Some("y2"));
        // Deferred (scan) mode resolves at the end.
        idx.begin_bulk();
        let y = parse_node("---\nid: y1\ntitle: Y one\n---\n", "y").unwrap();
        idx.upsert_markdown("a/y.md", &y, "h").unwrap();
        idx.end_bulk().unwrap();
        check(&idx);
        assert_eq!(idx.outgoing("x").unwrap()[0].target_id.as_deref(), Some("y1"));
    }

    #[test]
    fn readers_do_not_wait_for_an_open_write_batch() {
        let dir = tempfile::tempdir().unwrap();
        let idx = Arc::new(Index::open(&dir.path().join("i.sqlite")).unwrap());
        let n = parse_node("---\nid: n1\ntitle: First\n---\nbody", "n").unwrap();
        idx.upsert_markdown("n1.md", &n, "h").unwrap();
        let batch = idx.begin_batch().unwrap();
        let n2 = parse_node("---\nid: n2\ntitle: Second\n---\nbody", "n").unwrap();
        idx.upsert_markdown("n2.md", &n2, "h").unwrap();
        // Another thread reads the committed state at once, without the uncommitted note.
        let reader = idx.clone();
        let t = std::time::Instant::now();
        let seen = std::thread::spawn(move || (reader.get_summary("n1").unwrap().is_some(), reader.get_summary("n2").unwrap().is_some()))
            .join()
            .unwrap();
        assert_eq!(seen, (true, false));
        assert!(t.elapsed() < crate::core::test_time::limit(Duration::from_millis(500)));
        // The writing thread sees its own batch.
        assert!(idx.get_summary("n2").unwrap().is_some());
        batch.finish().unwrap();
        let reader = idx.clone();
        assert!(std::thread::spawn(move || reader.get_summary("n2").unwrap().is_some()).join().unwrap());
    }

    #[test]
    fn a_reader_query_over_its_budget_is_stopped() {
        // --- performance --- the progress handler on each pooled reader stops a
        // runaway query once the reader's deadline has passed (QUERY_BUDGET).
        let dir = tempfile::tempdir().unwrap();
        let idx = Index::open(&dir.path().join("i.sqlite")).unwrap();
        // Counts to 50 million: seconds of work, so it only fails fast if it is stopped.
        let slow = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 50000000) SELECT count(*) FROM c";
        let t = std::time::Instant::now();
        let err = idx.read_with(Some(Duration::from_millis(50))).query_row(slow, [], |r| r.get::<_, i64>(0)).unwrap_err();
        assert!(is_interrupt(&err), "{err}");
        assert!(t.elapsed() < crate::core::test_time::limit(Duration::from_secs(1)), "stopped after {:?}", t.elapsed());
        // Dropping the guard clears the deadline: every reader runs the next query normally.
        for _ in 0..READERS {
            assert_eq!(idx.read_with(None).query_row("SELECT 1", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        }
    }

    #[test]
    fn questions_fall_back_to_any_word_and_long_queries_are_capped() {
        let idx = idx_with(&files());
        let q = "Wie haben wir die webhook Anbindung für Globex gebaut?";
        let hits = idx.search(q, &NodeFilter::default(), SearchMode::Fulltext).unwrap();
        assert!(hits.iter().any(|h| h.id == "t1" || h.id == "arch"), "{hits:?}");
        let huge = "webhook ".repeat(20_000);
        assert!(fts_terms(&huge).len() <= MAX_TERMS);
        let t = std::time::Instant::now();
        assert!(idx.search(&huge, &NodeFilter::default(), SearchMode::Hybrid).is_ok());
        assert!(t.elapsed() < crate::core::test_time::limit(Duration::from_secs(5)));
        let many: String = (0..5000).map(|i| format!("w{i} ")).collect();
        assert_eq!(fts_terms(&many).len(), MAX_TERMS);
    }

    #[test]
    fn lists_have_no_row_cap_and_page() {
        let mut files = Vec::new();
        for i in 0..1200 {
            files.push((format!("n/{i}.md"), format!("---\nid: n{i}\ntitle: Note {i:04}\n---\n")));
        }
        let refs: Vec<(&str, &str)> = files.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let idx = idx_with(&refs);
        assert_eq!(idx.list_all(&NodeFilter::default()).unwrap().len(), 1200);
        let page = idx.list(&NodeFilter { limit: Some(500), offset: Some(1000), ..Default::default() }).unwrap();
        assert_eq!(page.len(), 200);
        assert_eq!(page[0].title, "Note 1000");
    }
}
