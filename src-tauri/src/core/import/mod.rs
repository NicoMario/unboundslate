//! Importers that bring existing knowledge bases into a vault without
//! modifying the source.

pub mod obsidian;
pub mod onenote;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ImportReport {
    pub notes: usize,
    pub canvases: usize,
    pub attachments: usize,
    /// Files that already existed in the target and were left untouched.
    pub skipped: Vec<String>,
    pub errors: Vec<(String, String)>,
}
