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
pub mod canvas_mermaid;
// --- canvas (Mural) ---
pub mod canvas_mural;
// --- C1-facilitation ---
pub mod canvas_facilitation;
pub mod board_export;
// --- content --- templates, layout and AI board actions
pub mod board_ai;
pub mod capture;
pub mod database;
pub mod demo;
pub mod embedding;
pub mod error;
pub mod formula;
// --- fidelity ---
pub mod frontmatter;
#[cfg(test)]
mod fidelity_tests;
pub mod github;
pub mod import;
pub mod index;
pub mod knowledge;
pub mod markdown;
pub(crate) mod note_encoding;
pub mod node;
pub mod ocr;
pub mod priority;
pub mod schedule;
pub mod templates;
pub mod vault;
// --- performance ---
pub mod vecindex;
pub mod watcher;
pub mod work;
// --- data safety ---
pub mod safe_save;
#[cfg(test)]
mod safety_tests;
pub mod secret_scan;
pub mod writelock;
// --- windows --- platform differences (folders, file names, links, capabilities)
pub mod platform;
pub mod cloud_windows;
#[cfg(test)]
mod platform_tests;
// --- pages (Notion/OneNote) ---
pub mod pages;
// --- work (Trello/Jira) ---
pub mod automation;
pub mod checklist;
// --- onboarding ---
pub mod cloud;
pub mod starter;
pub mod compatibility;
pub mod proposals;
// --- conventions/ux ---
pub mod conventions;
pub mod lifecycle;
pub mod recurrence;
// --- sync ---
pub mod sync;
// --- github sync --- the vault as a plain Git repository (GitHub)
pub mod gitsync;
// --- calendar ---
pub mod gcal;
// --- agent tooling ---
pub mod excalidraw;
pub mod review;
// --- editor --- attachments dropped into notes, daily notes
pub mod editor_files;
// --- history --- version history, inline comments, extensions
pub mod comments;
pub mod extensions;
// --- ci --- wall-clock limits in tests (slack on shared CI runners)
#[cfg(test)]
pub(crate) mod test_time;
pub mod history;
// --- C2-work ---
pub mod work_board;
pub mod work_batch;
pub mod cycle_plan;
pub mod planning_edits;

pub use error::{CoreError, CoreResult};
pub use vault::Vault;

pub mod workshop;
