//! The UnboundSlate core engine: node model, Markdown/YAML (de)serialization,
//! SQLite/FTS5 index, link resolver, canvas topology, annotation layers,
//! priority engine, file watcher and importers. Pure Rust, no Tauri types,
//! so the same engine powers the desktop app and the headless MCP server.

pub mod agent;
pub mod annotations;
pub mod assets;
pub mod board;
pub mod canvas;
pub mod canvas_md;
pub mod capture;
pub mod database;
pub mod demo;
pub mod embedding;
pub mod error;
pub mod formula;
pub mod github;
pub mod import;
pub mod index;
pub mod knowledge;
pub mod markdown;
pub mod node;
pub mod ocr;
pub mod priority;
pub mod schedule;
pub mod templates;
pub mod vault;
pub mod watcher;
pub mod work;
// --- work (Trello/Jira) ---
pub mod automation;
pub mod checklist;
pub mod recurrence;

pub use error::{CoreError, CoreResult};
pub use vault::Vault;
