//! SQLite index (FTS5 full-text + local vector store + link graph).
//!
//! The index is a derived cache: it can always be deleted and rebuilt from
//! the files in the vault. It lives in `<vault>/.unboundslate/index.sqlite`.

use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::annotations::AnnotationLayer;
use super::canvas::{Canvas, Topology};
use super::embedding::{self, Embedder, HashingEmbedder};
use super::error::{CoreError, CoreResult};
use super::markdown;
use super::node::Node;

// --- fidelity --- 3: NFC/case-insensitive match keys, display titles, index problems.
const SCHEMA_VERSION: i64 = 3;

const TABLES: &[&str] = &["nodes", "nodes_fts", "links", "blocks", "checkboxes", "canvases", "annotation_layers", "embeddings", "chunks", "index_problems", "recent_removals"];

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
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
    body TEXT NOT NULL DEFAULT '',
    content_hash TEXT NOT NULL,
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
CREATE INDEX IF NOT EXISTS nodes_client ON nodes(client);
CREATE INDEX IF NOT EXISTS nodes_type ON nodes(node_type);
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

pub struct Index {
    conn: Mutex<Connection>,
    embedder: RwLock<Arc<dyn Embedder>>,
}

/// How far the semantic index is (the neural model embeds in the background).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EmbeddingStatus {
    pub model: String,
    /// Passages embedded with the current model.
    pub embedded: u32,
    pub total: u32,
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

/// Convert free user text into a safe FTS5 query (prefix-matching AND of terms).
pub fn fts_query(input: &str) -> Option<String> {
    let terms: Vec<String> = input
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

pub fn content_hash(text: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(text.as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect()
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

impl Index {
    pub fn open(path: &Path) -> CoreResult<Self> {
        register_sqlite_vec();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        // --- data safety --- a second process (app + headless MCP) on the same
        // index waits for the other's write instead of failing with "database is locked".
        conn.busy_timeout(std::time::Duration::from_secs(60))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        register_sqlite_vec();
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> CoreResult<Self> {
        // --- fidelity --- `slate_key(text)`: the Obsidian match key (NFC, lowercase).
        conn.create_scalar_function(
            "slate_key",
            1,
            rusqlite::functions::FunctionFlags::SQLITE_UTF8 | rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
            |ctx| Ok(markdown::link_key(&ctx.get::<Option<String>>(0)?.unwrap_or_default())),
        )?;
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
            conn.execute(
                "INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?1)",
                [SCHEMA_VERSION.to_string()],
            )?;
        }
        Ok(Self { conn: Mutex::new(conn), embedder: RwLock::new(Arc::new(HashingEmbedder)) })
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    // --- agent tooling ---
    /// Run a read-only query against the index (agent tools in `mcp/agent_tools.rs`
    /// build their own listing, checkbox and OR-search SQL on top of this).
    pub fn read<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> CoreResult<T> {
        Ok(f(&self.conn())?)
    }
    // --- end agent tooling ---

    fn embedder(&self) -> Arc<dyn Embedder> {
        self.embedder.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn embedder_name(&self) -> &'static str {
        self.embedder().name()
    }

    /// Switch the embedding model. Passages of other models are re-embedded
    /// by [`Index::embed_pending`]; until then semantic search uses what is done.
    pub fn set_embedder(&self, e: Arc<dyn Embedder>) {
        *self.embedder.write().unwrap_or_else(|p| p.into_inner()) = e;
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
        for (i, c) in chunks.iter().enumerate() {
            let (model, blob) = match &vectors {
                Some(v) => (e.name(), Some(embedding::to_blob(&v[i]))),
                None => ("", None),
            };
            tx.execute(
                "INSERT INTO chunks (node_id, ord, text, model, vector) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, i as i64, c, model, blob],
            )?;
        }
        Ok(())
    }

    /// Embed up to `batch` passages that the current model has not processed.
    /// Runs the model without holding the database lock. Returns how many were done.
    pub fn embed_pending(&self, batch: usize) -> CoreResult<usize> {
        let e = self.embedder();
        let rows: Vec<(String, i64, String, String)> = {
            let conn = self.conn();
            let mut stmt = conn.prepare(
                "SELECT c.node_id, c.ord, c.text, n.title FROM chunks c JOIN nodes n ON n.id = c.node_id \
                 WHERE c.model != ?1 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![e.name(), batch as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
            rows.collect::<Result<_, _>>()?
        };
        if rows.is_empty() {
            return Ok(0);
        }
        let inputs: Vec<String> = rows.iter().map(|(_, _, text, title)| e.passage(title, text)).collect();
        let vectors = e.embed_batch(&inputs);
        let conn = self.conn();
        for ((id, ord, text, _), v) in rows.iter().zip(vectors) {
            // Skip rows that were re-indexed meanwhile (their text changed).
            conn.execute(
                "UPDATE chunks SET model = ?1, vector = ?2 WHERE node_id = ?3 AND ord = ?4 AND text = ?5",
                params![e.name(), embedding::to_blob(&v), id, ord, text],
            )?;
        }
        Ok(rows.len())
    }

    pub fn embedding_status(&self) -> CoreResult<EmbeddingStatus> {
        let e = self.embedder();
        let conn = self.conn();
        let (embedded, total): (u32, u32) = conn.query_row(
            "SELECT COALESCE(SUM(model = ?1), 0), COUNT(*) FROM chunks",
            [e.name()],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(EmbeddingStatus { model: e.name().to_string(), embedded, total })
    }

    /// Content hash currently stored for a path (to skip unchanged files).
    pub fn hash_for_path(&self, path: &str) -> CoreResult<Option<String>> {
        Ok(self
            .conn()
            .query_row("SELECT content_hash FROM nodes WHERE path = ?1", [path], |r| r.get(0))
            .optional()?)
    }

    pub fn all_paths(&self) -> CoreResult<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT path FROM nodes UNION SELECT asset_path FROM annotation_layers")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Pick the id to store for `path`. Duplicate ids in two files are kept
    /// apart (the second file gets a path-derived suffix) instead of failing.
    fn claim_id(conn: &Connection, wanted: &str, path: &str) -> CoreResult<String> {
        let owner: Option<String> = conn
            .query_row("SELECT path FROM nodes WHERE id = ?1", [wanted], |r| r.get(0))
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

    fn delete_node_rows(conn: &Connection, id: &str) -> CoreResult<()> {
        conn.execute("DELETE FROM nodes WHERE id = ?1", [id])?;
        conn.execute("DELETE FROM nodes_fts WHERE id = ?1", [id])?;
        conn.execute("DELETE FROM links WHERE source_id = ?1", [id])?;
        conn.execute("DELETE FROM blocks WHERE node_id = ?1", [id])?;
        conn.execute("DELETE FROM checkboxes WHERE node_id = ?1", [id])?;
        conn.execute("DELETE FROM canvases WHERE node_id = ?1", [id])?;
        conn.execute("DELETE FROM chunks WHERE node_id = ?1", [id])?;
        Ok(())
    }

    fn remove_path_rows(conn: &Connection, path: &str) -> CoreResult<()> {
        let old: Option<(String, String)> = conn
            .query_row("SELECT id, key_display FROM nodes WHERE path = ?1", [path], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        if let Some((id, key_display)) = old {
            Self::delete_node_rows(conn, &id)?;
            Self::refresh_dups(conn, &key_display)?; // --- fidelity ---
        }
        conn.execute("DELETE FROM index_problems WHERE path = ?1 AND kind != 'skipped'", [path])?;
        Ok(())
    }

    // --- fidelity --- match keys, display titles and duplicate counts

    /// Store the Obsidian match keys of a node and of its outgoing links.
    fn set_keys(conn: &Connection, id: &str, path: &str, title: &str, display: &str) -> CoreResult<()> {
        let dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        let key_display = markdown::link_key(display);
        conn.execute(
            "UPDATE nodes SET key_path = ?2, key_stem = ?3, key_dir = ?4, key_title = ?5, display_title = ?6, key_display = ?7 WHERE id = ?1",
            params![
                id,
                markdown::link_key(path),
                markdown::link_key(&file_stem(path)),
                markdown::link_key(dir),
                markdown::link_key(title),
                display,
                key_display
            ],
        )?;
        conn.execute(
            "UPDATE links SET key_target = slate_key(target), key_source_dir = ?2 WHERE source_id = ?1",
            params![id, markdown::link_key(dir)],
        )?;
        Self::refresh_dups(conn, &key_display)
    }

    fn refresh_dups(conn: &Connection, key_display: &str) -> CoreResult<()> {
        conn.execute(
            "UPDATE nodes SET display_dups = (SELECT COUNT(*) FROM nodes d WHERE d.key_display = ?1) WHERE key_display = ?1",
            [key_display],
        )?;
        Ok(())
    }

    /// Replace the problems of `kind` recorded for `path`.
    pub fn set_problems(&self, path: &str, kind: &str, messages: &[String]) -> CoreResult<()> {
        let conn = self.conn();
        conn.execute("DELETE FROM index_problems WHERE path = ?1 AND kind = ?2", [path, kind])?;
        for m in messages {
            conn.execute("INSERT INTO index_problems (path, kind, message) VALUES (?1, ?2, ?3)", [path, kind, m])?;
        }
        Ok(())
    }

    /// Forget every problem of `kind` (before a scan records them again).
    pub fn clear_problems(&self, kind: &str) -> CoreResult<()> {
        self.conn().execute("DELETE FROM index_problems WHERE kind = ?1", [kind])?;
        Ok(())
    }

    /// Everything that could not be read as-is: unreadable frontmatter,
    /// non-UTF-8 text, skipped symlinks and special files.
    pub fn problems(&self) -> CoreResult<Vec<IndexProblem>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT path, kind, message FROM index_problems ORDER BY path, kind, rowid")?;
        let rows = stmt.query_map([], |r| Ok(IndexProblem { path: r.get(0)?, kind: r.get(1)?, message: r.get(2)? }))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn problems_for(&self, path: &str) -> CoreResult<Vec<IndexProblem>> {
        Ok(self.problems()?.into_iter().filter(|p| p.path == path).collect())
    }

    /// Ids a moved note may keep: notes with the same content that are no
    /// longer at their path (`(id, path, still_indexed)`), newest removal first.
    pub fn moved_id_candidates(&self, hash: &str) -> CoreResult<Vec<(String, String, bool)>> {
        let conn = self.conn();
        conn.execute("DELETE FROM recent_removals WHERE removed_at < datetime('now', '-1 day')", [])?;
        let mut out: Vec<(String, String, bool)> = Vec::new();
        let mut stmt = conn.prepare("SELECT id, path FROM nodes WHERE content_hash = ?1 AND kind = 'markdown'")?;
        for row in stmt.query_map([hash], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (id, path) = row?;
            out.push((id, path, true));
        }
        let mut stmt = conn.prepare("SELECT id, path FROM recent_removals WHERE content_hash = ?1 ORDER BY removed_at DESC, rowid DESC")?;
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
        self.conn().execute("DELETE FROM recent_removals WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Index (or re-index) a Markdown node stored at vault-relative `path`.
    /// Returns the id under which it was stored.
    pub fn upsert_markdown(&self, path: &str, node: &Node, hash: &str) -> CoreResult<String> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?; // --- data safety --- (waits for another process instead of SQLITE_BUSY)
        Self::remove_path_rows(&tx, path)?;
        let fm = &node.frontmatter;
        let id = Self::claim_id(&tx, &fm.id, path)?;
        let mut tags = fm.normalized_tags();
        tags.extend(markdown::extract_inline_tags(&node.body));
        tags.sort();
        tags.dedup();
        let tags_json = serde_json::to_string(&tags)?;
        let fm_json = serde_json::to_string(fm)?;
        tx.execute(
            "INSERT INTO nodes (id, path, stem, kind, title, node_type, client, project, status, priority_score, \
             due_date, duration_minutes, gcal_event_id, github_issue_url, tags, frontmatter, body, content_hash, indexed_at) \
             VALUES (?1, ?2, ?3, 'markdown', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, datetime('now'))",
            params![
                id,
                path,
                file_stem(path),
                fm.title,
                fm.node_type.as_str(),
                fm.client,
                fm.project,
                fm.status,
                fm.priority_score,
                fm.due_date.map(|d| d.to_string()),
                fm.duration_minutes,
                fm.gcal_event_id,
                fm.github_issue_url,
                tags_json,
                fm_json,
                node.body,
                hash,
            ],
        )?;
        let plain = markdown::plain_text(&node.body);
        tx.execute(
            "INSERT INTO nodes_fts (id, title, body, tags, client) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, fm.title, plain, tags.join(" "), fm.client.clone().unwrap_or_default()],
        )?;
        // --- fidelity --- wikilinks, embeds and Markdown links; `./`/`../` targets are vault paths
        for link in markdown::extract_links(&node.body) {
            tx.execute(
                "INSERT INTO links (source_id, target, heading, block_id, alias, kind, line) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    id,
                    markdown::resolve_relative(path, &link.target),
                    link.heading,
                    link.block_id,
                    link.alias,
                    if link.embed { "embed" } else { "link" },
                    link.line as i64
                ],
            )?;
        }
        for rel in &fm.relations {
            tx.execute(
                "INSERT INTO links (source_id, target, kind) VALUES (?1, ?2, ?3)",
                params![id, rel.target_name(), format!("relation:{}", rel.kind)],
            )?;
        }
        for block in markdown::extract_blocks(&node.body) {
            tx.execute(
                "INSERT OR REPLACE INTO blocks (node_id, block_id, text, line) VALUES (?1, ?2, ?3, ?4)",
                params![id, block.id, block.text, block.line as i64],
            )?;
        }
        for cb in markdown::extract_checkboxes(&node.body) {
            tx.execute(
                "INSERT INTO checkboxes (node_id, line, text, done) VALUES (?1, ?2, ?3, ?4)",
                params![id, cb.line as i64, cb.text, cb.done],
            )?;
        }
        let stem = file_stem(path);
        Self::set_keys(&tx, &id, path, &fm.title, &markdown::display_title(&fm.title, &stem, &node.body))?; // --- fidelity ---
        self.insert_chunks(&tx, &id, &fm.title, &plain)?;
        Self::resolve_links(&tx)?;
        tx.commit()?;
        Ok(id)
    }

    /// Index a `.canvas.json` board together with its computed topology.
    pub fn upsert_canvas(&self, path: &str, canvas: &Canvas, topo: &Topology, hash: &str) -> CoreResult<String> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?; // --- data safety --- (waits for another process instead of SQLITE_BUSY)
        Self::remove_path_rows(&tx, path)?;
        let wanted = canvas.id.clone().unwrap_or_else(|| markdown::derive_id(path));
        let id = Self::claim_id(&tx, &wanted, path)?;
        let title = canvas.title.clone().unwrap_or_else(|| file_stem(path));
        let text: String = topo
            .nodes
            .iter()
            .map(|n| n.label.as_str())
            .chain(topo.clusters.iter().map(|c| c.label.as_str()))
            .chain(topo.edges.iter().filter_map(|e| e.label.as_deref()))
            .collect::<Vec<_>>()
            .join("\n");
        tx.execute(
            "INSERT INTO nodes (id, path, stem, kind, title, node_type, client, project, body, content_hash, indexed_at) \
             VALUES (?1, ?2, ?3, 'canvas', ?4, 'canvas', ?5, ?6, ?7, ?8, datetime('now'))",
            params![id, path, file_stem(path), title, canvas.client, canvas.project, text, hash],
        )?;
        tx.execute(
            "INSERT INTO nodes_fts (id, title, body, tags, client) VALUES (?1, ?2, ?3, '', ?4)",
            params![id, title, text, canvas.client.clone().unwrap_or_default()],
        )?;
        tx.execute(
            "INSERT INTO canvases (node_id, canvas, topology, mermaid) VALUES (?1, ?2, ?3, ?4)",
            params![id, serde_json::to_string(canvas)?, serde_json::to_string(topo)?, topo.mermaid],
        )?;
        for n in &canvas.nodes {
            if let Some(r) = &n.node_ref {
                tx.execute(
                    "INSERT INTO links (source_id, target, kind) VALUES (?1, ?2, 'canvas_card')",
                    params![id, r],
                )?;
            }
            if let Some(f) = &n.file {
                tx.execute(
                    "INSERT INTO links (source_id, target, kind) VALUES (?1, ?2, 'canvas_file')",
                    params![id, f],
                )?;
            }
        }
        Self::set_keys(&tx, &id, path, &title, &title)?; // --- fidelity ---
        self.insert_chunks(&tx, &id, &title, &text)?;
        Self::resolve_links(&tx)?;
        tx.commit()?;
        Ok(id)
    }

    /// Index a binary asset (PDF, image, audio) with its extracted text.
    pub fn upsert_asset(&self, path: &str, node_type: &str, text: &str, hash: &str) -> CoreResult<String> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?; // --- data safety --- (waits for another process instead of SQLITE_BUSY)
        Self::remove_path_rows(&tx, path)?;
        let id = Self::claim_id(&tx, &markdown::derive_id(&format!("asset:{path}")), path)?;
        let title = file_stem(path);
        tx.execute(
            "INSERT INTO nodes (id, path, stem, kind, title, node_type, body, content_hash, indexed_at) \
             VALUES (?1, ?2, ?3, 'asset', ?4, ?5, ?6, ?7, datetime('now'))",
            params![id, path, title, title, node_type, text, hash],
        )?;
        tx.execute(
            "INSERT INTO nodes_fts (id, title, body, tags, client) VALUES (?1, ?2, ?3, '', '')",
            params![id, title, text],
        )?;
        Self::set_keys(&tx, &id, path, &title, &title)?; // --- fidelity ---
        self.insert_chunks(&tx, &id, &title, text)?;
        Self::resolve_links(&tx)?;
        tx.commit()?;
        Ok(id)
    }

    pub fn upsert_annotation_layer(&self, layer: &AnnotationLayer) -> CoreResult<()> {
        self.conn().execute(
            "INSERT OR REPLACE INTO annotation_layers (asset_path, layer) VALUES (?1, ?2)",
            params![layer.asset, serde_json::to_string(layer)?],
        )?;
        Ok(())
    }

    pub fn remove_annotation_layer(&self, asset_path: &str) -> CoreResult<()> {
        self.conn().execute("DELETE FROM annotation_layers WHERE asset_path = ?1", [asset_path])?;
        Ok(())
    }

    pub fn annotation_layers(&self, asset_path: Option<&str>) -> CoreResult<Vec<AnnotationLayer>> {
        let conn = self.conn();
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
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?; // --- data safety --- (waits for another process instead of SQLITE_BUSY)
        // --- fidelity --- a move shows up as remove + create: keep the id for the new path
        tx.execute(
            "INSERT INTO recent_removals (content_hash, id, path, removed_at) \
             SELECT content_hash, id, path, datetime('now') FROM nodes WHERE path = ?1 AND kind = 'markdown'",
            [path],
        )?;
        tx.execute("DELETE FROM index_problems WHERE path = ?1", [path])?;
        Self::remove_path_rows(&tx, path)?;
        tx.execute("DELETE FROM annotation_layers WHERE asset_path = ?1", [path])?;
        Self::resolve_links(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Resolve link targets to node ids the way Obsidian does: by id, full
    /// path, path suffix (`[[folder/note]]`) or file name, then by title.
    /// Names match in Unicode NFC and case-insensitively (`key_*` columns);
    /// among several files with the name, one in the linking note's folder
    /// wins, then the shortest path (encoded as a sortable prefix, because
    /// SQLite cannot order a correlated subquery by an outer column).
    /// `[[#Heading]]` links to the note itself.
    fn resolve_links(conn: &Connection) -> CoreResult<()> {
        // --- fidelity --- NFC / case-insensitive keys, same-folder preference, self links
        conn.execute_batch(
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

    pub fn get_summary(&self, id: &str) -> CoreResult<Option<NodeSummary>> {
        let conn = self.conn();
        Ok(conn
            .query_row(&format!("SELECT {SUMMARY_COLS} FROM nodes WHERE id = ?1"), [id], summary_from_row)
            .optional()?)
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
        let key = markdown::link_key(r);
        let conn = self.conn();
        for cond in [
            "id = ?1 AND ?2 IS NOT NULL",
            "path = ?1 AND ?2 IS NOT NULL",
            "key_path = ?2 OR key_path = ?2 || '.canvas.json'",
            "instr(?2, '/') > 0 AND substr(key_path, -length(?2) - 1) = '/' || ?2",
            "key_stem = ?2",
            "key_title = ?2",
            "key_display = ?2",
        ] {
            let sql = format!("SELECT {SUMMARY_COLS} FROM nodes WHERE {cond} ORDER BY length(path), path LIMIT 26");
            let mut stmt = conn.prepare_cached(&sql)?;
            let mut rows: Vec<NodeSummary> = stmt.query_map(params![r, key], summary_from_row)?.collect::<Result<_, _>>()?;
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
        let source_dir = markdown::link_key(source_path.rsplit_once('/').map(|(d, _)| d).unwrap_or(""));
        let key = markdown::link_key(&markdown::resolve_relative(source_path, t));
        if key.is_empty() {
            return self.get_summary_by_path(source_path);
        }
        let conn = self.conn();
        for cond in [
            "id = ?1",
            "key_path = ?2 OR key_path = ?2 || '.canvas.json'",
            "instr(?2, '/') > 0 AND substr(key_path, -length(?2) - 1) = '/' || ?2",
            "key_stem = ?2",
            "key_title = ?2",
        ] {
            let sql = format!("SELECT {SUMMARY_COLS} FROM nodes WHERE {cond} ORDER BY (key_dir = ?3) DESC, length(path), path LIMIT 1");
            if let Some(s) = conn.query_row(&sql, params![t, key, source_dir], summary_from_row).optional()? {
                return Ok(Some(s));
            }
        }
        Ok(None)
    }

    pub fn get_summary_by_path(&self, path: &str) -> CoreResult<Option<NodeSummary>> {
        let conn = self.conn();
        Ok(conn
            .query_row(&format!("SELECT {SUMMARY_COLS} FROM nodes WHERE path = ?1"), [path], summary_from_row)
            .optional()?)
    }

    pub fn body(&self, id: &str) -> CoreResult<Option<String>> {
        Ok(self
            .conn()
            .query_row("SELECT body FROM nodes WHERE id = ?1", [id], |r| r.get(0))
            .optional()?)
    }

    pub fn frontmatter_json(&self, id: &str) -> CoreResult<Option<serde_json::Value>> {
        let raw: Option<String> = self
            .conn()
            .query_row("SELECT frontmatter FROM nodes WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        Ok(raw.map(|r| serde_json::from_str(&r)).transpose()?)
    }

    /// Every Markdown node with its frontmatter (databases read rows from this).
    pub fn markdown_with_frontmatter(&self) -> CoreResult<Vec<(NodeSummary, serde_json::Value)>> {
        let conn = self.conn();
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
        let conn = self.conn();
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

    pub fn list(&self, filter: &NodeFilter) -> CoreResult<Vec<NodeSummary>> {
        let (where_sql, args) = Self::filter_sql(filter, "n");
        let limit = filter.limit.unwrap_or(500).min(10_000);
        let sql = format!(
            "SELECT {} FROM nodes n WHERE {where_sql} ORDER BY n.kind DESC, lower(n.title) LIMIT {limit}",
            SUMMARY_COLS.split(", ").map(|c| format!("n.{c}")).collect::<Vec<_>>().join(", ")
        );
        let conn = self.conn();
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(args.iter()), summary_from_row)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn fulltext(&self, query: &str, filter: &NodeFilter, limit: usize) -> CoreResult<Vec<NodeSummary>> {
        let Some(q) = fts_query(query) else { return Ok(vec![]) };
        let (where_sql, mut args) = Self::filter_sql(filter, "n");
        args.push(q);
        let qi = args.len();
        let sql = format!(
            "SELECT {}, snippet(nodes_fts, 2, '«', '»', '…', 12), bm25(nodes_fts, 0.0, 8.0, 1.0, 4.0, 2.0) AS rank \
             FROM nodes_fts JOIN nodes n ON n.id = nodes_fts.id \
             WHERE nodes_fts MATCH ?{qi} AND {where_sql} ORDER BY rank LIMIT {limit}",
            SUMMARY_COLS.split(", ").map(|c| format!("n.{c}")).collect::<Vec<_>>().join(", ")
        );
        let conn = self.conn();
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(args.iter()), |row| {
            let mut s = summary_from_row(row)?;
            s.snippet = row.get(SUMMARY_N)?;
            let rank: f64 = row.get(SUMMARY_N + 1)?;
            s.score = Some(-rank);
            Ok(s)
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn semantic(&self, query: &str, filter: &NodeFilter, limit: usize) -> CoreResult<Vec<NodeSummary>> {
        let e = self.embedder();
        let qv = e.embed_query(query);
        if qv.iter().all(|x| *x == 0.0) {
            return Ok(vec![]);
        }
        let (where_sql, mut args) = Self::filter_sql(filter, "n");
        args.push(e.name().to_string());
        let mi = args.len();
        // sqlite-vec computes the distance; the bare `c.text` is the closest passage.
        let sql = format!(
            "SELECT {}, c.text, MIN(vec_distance_cosine(c.vector, ?{q})) AS d \
             FROM chunks c JOIN nodes n ON n.id = c.node_id \
             WHERE c.model = ?{mi} AND c.vector IS NOT NULL AND {where_sql} \
             GROUP BY n.id ORDER BY d LIMIT {limit}",
            SUMMARY_COLS.split(", ").map(|c| format!("n.{c}")).collect::<Vec<_>>().join(", "),
            q = mi + 1
        );
        let conn = self.conn();
        let mut stmt = conn.prepare(&sql)?;
        let mut values: Vec<rusqlite::types::Value> = args.into_iter().map(rusqlite::types::Value::Text).collect();
        values.push(rusqlite::types::Value::Blob(embedding::to_blob(&qv)));
        let rows = stmt.query_map(rusqlite::params_from_iter(values.iter()), |row| {
            let mut s = summary_from_row(row)?;
            let passage: String = row.get(SUMMARY_N)?;
            let d: f64 = row.get(SUMMARY_N + 1)?;
            s.snippet = Some(embedding::excerpt(&passage, 240));
            s.score = Some(((1.0 - d) * 1000.0).round() / 1000.0);
            Ok(s)
        })?;
        let min = e.min_score() as f64;
        Ok(rows.collect::<Result<Vec<_>, _>>()?.into_iter().filter(|s| s.score.unwrap_or(0.0) > min).collect())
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
        let conn = self.conn();
        let mut stmt = conn.prepare(sql)?;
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
        let conn = self.conn();
        let sql = format!(
            "SELECT {} FROM nodes_fts JOIN nodes n ON n.id = nodes_fts.id \
             WHERE nodes_fts MATCH ?1 AND n.id != ?2 \
             AND NOT EXISTS (SELECT 1 FROM links l WHERE l.source_id = n.id AND l.target_id = ?2) LIMIT 50",
            SUMMARY_COLS.split(", ").map(|c| format!("n.{c}")).collect::<Vec<_>>().join(", ")
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![format!("body : {phrase}"), id], summary_from_row)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn block(&self, node_id: &str, block_id: &str) -> CoreResult<Option<String>> {
        Ok(self
            .conn()
            .query_row(
                "SELECT text FROM blocks WHERE node_id = ?1 AND block_id = ?2",
                [node_id, block_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn canvas(&self, id: &str) -> CoreResult<Option<(Canvas, Topology)>> {
        let row: Option<(String, String)> = self
            .conn()
            .query_row("SELECT canvas, topology FROM canvases WHERE node_id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        match row {
            Some((c, t)) => Ok(Some((serde_json::from_str(&c)?, serde_json::from_str(&t)?))),
            None => Ok(None),
        }
    }

    /// Canvas ids that embed a live card for `node_id` (to refresh their topology).
    pub fn canvases_referencing(&self, node_id: &str) -> CoreResult<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT n.path FROM links l JOIN nodes n ON n.id = l.source_id \
             WHERE l.kind = 'canvas_card' AND l.target_id = ?1",
        )?;
        let rows = stmt.query_map([node_id], |r| r.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn title_of(&self, id: &str) -> Option<String> {
        self.conn()
            .query_row("SELECT title FROM nodes WHERE id = ?1", [id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn clients(&self) -> CoreResult<Vec<ClientInfo>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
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
        let conn = self.conn();
        let count = |sql: &str| -> CoreResult<u32> { Ok(conn.query_row(sql, [], |r| r.get(0))?) };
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
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT source_id, target_id, kind FROM links WHERE target_id IS NOT NULL AND target_id != source_id",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Raw query for blockers: open nodes that block `id` via `relation:blocks`
    /// (A blocks B) or via B's own `relation:blocked_by`.
    pub fn open_blockers(&self, id: &str) -> CoreResult<Vec<String>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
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
        Ok(self.conn().query_row(
            "SELECT COUNT(*) FROM links l JOIN nodes t ON t.id = l.target_id \
             WHERE l.kind = 'relation:blocks' AND l.source_id = ?1 \
             AND lower(COALESCE(t.status,'')) NOT IN ('done','closed','cancelled','canceled')",
            [id],
            |r| r.get(0),
        )?)
    }

    /// `(source title, target)` of links that point at nothing.
    pub fn unresolved(&self) -> CoreResult<Vec<(String, String)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT n.title, l.target FROM links l JOIN nodes n ON n.id = l.source_id WHERE l.target_id IS NULL ORDER BY n.title",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    // --- conventions/ux ---
    /// Forget the content hashes of Markdown notes so the next scan
    /// re-indexes them (the conventions changed, the files did not).
    pub fn invalidate_markdown(&self) -> CoreResult<()> {
        self.conn().execute("UPDATE nodes SET content_hash = '' WHERE kind = 'markdown'", [])?;
        Ok(())
    }

    // --- conventions/ux ---
    /// Every checkbox line: `(node id, body line, text, done)`.
    pub fn all_checkboxes(&self) -> CoreResult<Vec<(String, u32, String, bool)>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT node_id, line, text, done FROM checkboxes ORDER BY node_id, line")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn clear(&self) -> CoreResult<()> {
        self.conn().execute_batch(
            "DELETE FROM nodes; DELETE FROM nodes_fts; DELETE FROM links; DELETE FROM blocks; \
             DELETE FROM checkboxes; DELETE FROM canvases; DELETE FROM annotation_layers; DELETE FROM chunks;",
        )?;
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
}
