//! Headless entry point: `unboundslate mcp [options]` (also built as the
//! standalone `unboundslate-mcp` binary).

use std::path::PathBuf;

use crate::config::{self, AppConfig};
use crate::core::{demo, watcher::VaultWatcher, Vault};
use crate::mcp::{self, HttpConfig, McpServer};

pub const USAGE: &str = "\
UnboundSlate MCP server

USAGE:
    unboundslate-mcp [OPTIONS]
    unboundslate mcp [OPTIONS]

OPTIONS:
    --vault <PATH>     Vault folder (default: $UNBOUNDSLATE_VAULT, then the vault chosen in the app,
                       then the demo vault)
    --http             Serve Streamable HTTP (/mcp), legacy SSE (/sse) and REST (/api) instead of stdio
    --port <PORT>      HTTP port (default 4317)
    --token <TOKEN>    Bearer token for HTTP (default: $UNBOUNDSLATE_TOKEN, then the app's token)
    --no-auth          Disable the HTTP bearer token (local development only)
    --read-only        Hide and refuse every write tool (write_note, edit_canvas, ...)
    --no-watch         Do not watch the vault for external changes
    --demo             Write the demo workspace into the vault folder first
    -h, --help         Show this help
";

#[derive(Debug, Default)]
pub struct McpOptions {
    pub vault: Option<PathBuf>,
    pub http: bool,
    pub port: Option<u16>,
    pub token: Option<String>,
    pub no_auth: bool,
    pub read_only: bool,
    pub no_watch: bool,
    pub demo: bool,
}

pub fn parse_args(args: impl IntoIterator<Item = String>) -> Result<McpOptions, String> {
    let mut o = McpOptions::default();
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--vault" => o.vault = Some(it.next().ok_or("--vault needs a path")?.into()),
            "--http" => o.http = true,
            "--port" => o.port = Some(it.next().ok_or("--port needs a value")?.parse().map_err(|_| "invalid --port")?),
            "--token" => o.token = Some(it.next().ok_or("--token needs a value")?),
            "--no-auth" => o.no_auth = true,
            "--read-only" => o.read_only = true,
            "--no-watch" => o.no_watch = true,
            "--demo" => o.demo = true,
            "-h" | "--help" => return Err(USAGE.to_string()),
            "mcp" => {}
            other => return Err(format!("unknown option `{other}`\n\n{USAGE}")),
        }
    }
    Ok(o)
}

fn init_stderr_logging() {
    let _ = tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("UNBOUNDSLATE_LOG").unwrap_or_else(|_| "info".into()),
        )
        .try_init();
}

/// Run the headless MCP server. Blocks until stdin closes (stdio) or forever (HTTP).
pub fn run_mcp(args: impl IntoIterator<Item = String>) -> i32 {
    let opts = match parse_args(args) {
        Ok(o) => o,
        Err(msg) => {
            eprintln!("{msg}");
            return if msg == USAGE { 0 } else { 2 };
        }
    };
    init_stderr_logging();
    let cfg = AppConfig::load();
    let vault_path = opts
        .vault
        .clone()
        .or_else(|| std::env::var_os("UNBOUNDSLATE_VAULT").map(PathBuf::from))
        .or_else(|| cfg.vault_path.clone())
        .unwrap_or_else(config::default_demo_vault);
    if opts.demo || (!vault_path.exists() && vault_path == config::default_demo_vault()) {
        if let Err(e) = demo::write_demo_vault(&vault_path) {
            eprintln!("cannot write demo vault: {e}");
            return 1;
        }
    }
    let vault = match Vault::open(&vault_path) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("cannot open vault {}: {e}", vault_path.display());
            return 1;
        }
    };
    vault.set_recognizer(crate::core::ocr::system());
    match vault.full_scan() {
        Ok(r) => tracing::info!(
            "vault {} indexed: {} new/changed, {} unchanged, {} removed, {} errors",
            vault.root().display(),
            r.indexed,
            r.unchanged,
            r.removed,
            r.errors.len()
        ),
        Err(e) => tracing::error!("initial scan failed: {e}"),
    }
    crate::semantic::attach_if_installed(vault.clone());
    let _watcher = if opts.no_watch {
        None
    } else {
        VaultWatcher::start(vault.clone()).map_err(|e| tracing::warn!("watcher disabled: {e}")).ok()
    };
    let server = McpServer::new(vault, opts.read_only);
    let runtime = match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("cannot start runtime: {e}");
            return 1;
        }
    };
    runtime.block_on(async move {
        if opts.http {
            let token = if opts.no_auth {
                None
            } else {
                Some(opts.token.or_else(|| std::env::var("UNBOUNDSLATE_TOKEN").ok()).unwrap_or(cfg.api_token))
            };
            let port = opts.port.unwrap_or(cfg.mcp_port);
            match mcp::serve_http(server, HttpConfig { port, token: token.clone() }).await {
                Ok(addr) => {
                    eprintln!("UnboundSlate MCP listening on http://{addr}/mcp (SSE: /sse, REST: /api)");
                    if token.is_none() {
                        eprintln!("WARNING: authentication disabled (--no-auth)");
                    }
                    std::future::pending::<()>().await;
                    0
                }
                Err(e) => {
                    eprintln!("cannot bind 127.0.0.1:{port}: {e}");
                    1
                }
            }
        } else {
            match mcp::serve_stdio(server).await {
                Ok(()) => 0,
                Err(e) => {
                    eprintln!("stdio transport failed: {e}");
                    1
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_options() {
        let o = parse_args(["mcp", "--vault", "/tmp/v", "--http", "--port", "5000", "--read-only"].map(String::from)).unwrap();
        assert_eq!(o.vault, Some(PathBuf::from("/tmp/v")));
        assert!(o.http && o.read_only);
        assert_eq!(o.port, Some(5000));
        assert!(parse_args(["--bogus".to_string()]).is_err());
        assert_eq!(parse_args(["--help".to_string()]).unwrap_err(), USAGE);
    }
}
