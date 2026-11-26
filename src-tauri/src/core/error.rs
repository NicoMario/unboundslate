use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("YAML error: {0}")]
    Yaml(#[from] serde_yaml::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("invalid frontmatter: {0}")]
    InvalidFrontmatter(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("path escapes the vault: {0}")]
    PathEscape(String),
    // --- data safety ---
    /// The file changed on disk since it was read; nothing was written.
    #[error("conflict: {0}")]
    Conflict(String),
    /// The vault write lock could not be taken in time; nothing was written.
    #[error("vault busy: {0}")]
    Busy(String),
    /// An agent action failed after it had already changed files; the
    /// changes are logged and can be undone.
    #[error("partially applied: {0}")]
    Partial(String),
    // --- fidelity ---
    /// A reference matches several notes; nothing was picked.
    #[error("ambiguous reference `{reference}`: {} notes match ({}); use the path", candidates.len(), candidates.join(", "))]
    Ambiguous { reference: String, candidates: Vec<String> },
}

pub type CoreResult<T> = Result<T, CoreError>;

impl serde::Serialize for CoreError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}
