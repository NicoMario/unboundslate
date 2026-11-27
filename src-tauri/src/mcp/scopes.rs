//! --- agent tooling ---
//!
//! Scoped agent tokens and agent settings, stored outside the vault in
//! `<config dir>/agents.json` so no agent tool can change them:
//!
//! ```json
//! {"tokens": [{"name": "Acme agent", "token": "us_…", "write": ["Kunden/Acme/**"], "read_only": false}],
//!  "obsidian_canvas_writes": false, "external_capture": "session"}
//! ```
//!
//! A request with a scoped token may only write paths that match its
//! globs (enforced in `core::agent::agent_write`); `read_only` tokens see no
//! write tools. The headless server takes `--scope <glob>` (repeatable) for
//! the same effect over stdio.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::core::review::{self, CaptureMode, Scope};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ScopedToken {
    pub name: String,
    pub token: String,
    /// Globs the agent may write. Empty with `read_only: false` means nothing.
    #[serde(default)]
    pub write: Vec<String>,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub created: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AgentsConfig {
    #[serde(default)]
    pub tokens: Vec<ScopedToken>,
    /// Agents (and the board editor) may write Obsidian `.canvas` files.
    #[serde(default)]
    pub obsidian_canvas_writes: bool,
    /// When file edits outside the tools are logged for review.
    #[serde(default)]
    pub external_capture: CaptureMode,
}

/// What a request is allowed to do.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RequestAuth {
    pub name: Option<String>,
    pub scope: Option<Scope>,
    pub read_only: bool,
}

pub fn path() -> PathBuf {
    crate::config::config_dir().join("agents.json")
}

pub fn load() -> AgentsConfig {
    std::fs::read_to_string(path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save(cfg: &AgentsConfig) -> std::io::Result<()> {
    let p = path();
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(cfg)? + "\n")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    crate::core::platform::replace_file(tmp, p)?; // --- windows ---
    apply(cfg);
    Ok(())
}

/// Push the settings into the core (capture mode, canvas writes).
pub fn apply(cfg: &AgentsConfig) {
    review::set_capture_mode(cfg.external_capture);
    review::set_obsidian_canvas_writes(cfg.obsidian_canvas_writes);
}

/// The scoped token matching `token`, if any.
pub fn lookup(token: &str) -> Option<RequestAuth> {
    let cfg = load();
    cfg.tokens.into_iter().find(|t| !t.token.is_empty() && crate::mcp::http::constant_time_eq(t.token.as_bytes(), token.as_bytes())).map(|t| RequestAuth {
        name: Some(t.name.clone()),
        read_only: t.read_only,
        scope: (!t.read_only).then_some(Scope { name: t.name, write: t.write }),
    })
}

/// Create a scoped token and store it.
pub fn create(name: &str, write: Vec<String>, read_only: bool) -> std::io::Result<ScopedToken> {
    let mut cfg = load();
    let write: Vec<String> = write.into_iter().map(|g| g.trim().trim_matches('/').to_string()).filter(|g| !g.is_empty()).collect();
    if !read_only && write.is_empty() {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "a scoped token needs at least one folder or glob it may write, or read_only"));
    }
    let t = ScopedToken {
        name: if name.trim().is_empty() { "Scoped agent".into() } else { name.trim().to_string() },
        token: crate::config::generate_token(),
        write,
        read_only,
        created: chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
    };
    cfg.tokens.push(t.clone());
    save(&cfg)?;
    Ok(t)
}

pub fn delete(token: &str) -> std::io::Result<bool> {
    let mut cfg = load();
    let before = cfg.tokens.len();
    cfg.tokens.retain(|t| t.token != token);
    let removed = cfg.tokens.len() != before;
    save(&cfg)?;
    Ok(removed)
}
