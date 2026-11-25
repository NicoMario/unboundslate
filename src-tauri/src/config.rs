//! Machine-local settings shared by the desktop app and the headless MCP
//! server: the selected vault, the MCP port and the API token. Stored as
//! JSON in the OS config directory, never inside the vault (vaults get
//! synced; tokens must not).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub const APP_ID: &str = "dev.unboundslate.desktop";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppConfig {
    #[serde(default)]
    pub vault_path: Option<PathBuf>,
    #[serde(default = "default_port")]
    pub mcp_port: u16,
    #[serde(default)]
    pub api_token: String,
    #[serde(default = "default_true")]
    pub mcp_enabled: bool,
    #[serde(default)]
    pub recent_vaults: Vec<PathBuf>,
    /// Name on stickies, comments and reactions (default: the OS user's full name).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
}

fn default_port() -> u16 {
    crate::mcp::DEFAULT_PORT
}

fn default_true() -> bool {
    true
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            vault_path: None,
            mcp_port: default_port(),
            api_token: String::new(),
            mcp_enabled: true,
            recent_vaults: vec![],
            display_name: None,
        }
    }
}

/// `~/Library/Application Support/<id>` on macOS, `$XDG_CONFIG_HOME/<id>` elsewhere.
pub fn config_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("UNBOUNDSLATE_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support").join(APP_ID)
    } else if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME") {
        PathBuf::from(xdg).join(APP_ID)
    } else {
        home.join(".config").join(APP_ID)
    }
}

pub fn config_path() -> PathBuf {
    config_dir().join("config.json")
}

/// Default location of the demo workspace.
pub fn default_demo_vault() -> PathBuf {
    config_dir().join("Demo Vault")
}

pub fn generate_token() -> String {
    format!("us_{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

impl AppConfig {
    pub fn load() -> Self {
        let mut cfg: AppConfig = std::fs::read_to_string(config_path())
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        if cfg.api_token.is_empty() {
            cfg.api_token = generate_token();
            let _ = cfg.save();
        }
        cfg
    }

    pub fn save(&self) -> std::io::Result<()> {
        std::fs::create_dir_all(config_dir())?;
        let path = config_path();
        std::fs::write(&path, serde_json::to_string_pretty(self).unwrap_or_default())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(())
    }

    pub fn remember_vault(&mut self, path: PathBuf) {
        self.recent_vaults.retain(|p| p != &path);
        self.recent_vaults.insert(0, path.clone());
        self.recent_vaults.truncate(10);
        self.vault_path = Some(path);
    }
}

/// The OS user's full name (macOS `id -F`), else the login name.
pub fn os_user_name() -> String {
    #[cfg(unix)]
    if let Ok(out) = std::process::Command::new("id").arg("-F").output() {
        let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() && !name.is_empty() {
            return name;
        }
    }
    std::env::var("USER").or_else(|_| std::env::var("USERNAME")).ok().filter(|u| !u.is_empty()).unwrap_or_else(|| "Me".into())
}

impl AppConfig {
    /// The configured display name or the OS user name.
    pub fn display_name(&self) -> String {
        self.display_name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(os_user_name)
    }
}
