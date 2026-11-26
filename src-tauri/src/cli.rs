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
    --scope <GLOB>     Only allow writes to matching vault paths, e.g. clients/acme/** (repeatable;
                       default: $UNBOUNDSLATE_SCOPE, globs separated by ;)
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
    // --- agent tooling ---
    pub scope: Vec<String>,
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
            "--scope" => o.scope.push(it.next().ok_or("--scope needs a folder or glob")?),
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
    // --- agent tooling --- agent settings (capture of external edits, canvas writes) and the write scope
    mcp::scopes::apply(&mcp::scopes::load());
    let mut scope = opts.scope.clone();
    if scope.is_empty() {
        if let Ok(env) = std::env::var("UNBOUNDSLATE_SCOPE") {
            scope = env.split(';').map(|g| g.trim().to_string()).filter(|g| !g.is_empty()).collect();
        }
    }
    let scope = (!scope.is_empty()).then(|| crate::core::review::Scope { name: "--scope".into(), write: scope });
    let server = McpServer::new(vault, opts.read_only).with_scope(scope);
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

// --- import ---
pub const IMPORT_USAGE: &str = "\
UnboundSlate import

USAGE:
    unboundslate import --source <PATH> [--format <FORMAT>] [--dest <FOLDER>] [OPTIONS]

FORMATS:
    trello    Board export (.json)
    jira      Issue export (.csv) or Jira Cloud search result (.json)
    miro      Board items from the REST API (.json)
    mural     Widgets from the API (.json) or the sticky-note export (.csv)
    ics       iCalendar file (.ics)
    notion    Export as Markdown & CSV (.zip or unzipped folder)
    obsidian  Vault folder (no dry run)
    onenote   Exported HTML pages (no dry run)
    Without --format the format is detected from the file.

OPTIONS:
    --dest <FOLDER>      Vault folder for the notes (default imported/<format>)
    --vault <PATH>       Vault folder (default: $UNBOUNDSLATE_VAULT, then the vault chosen in the app)
    --dry-run            Show what would be created and stop
    --scale <FACTOR>     Miro / Mural: scale positions and sizes
    --from <YYYY-MM-DD>  ICS: expand recurring events from this day (default 30 days ago)
    --to <YYYY-MM-DD>    ICS: ... up to this day (default 180 days ahead)
    --json               Print the preview or report as JSON
    -h, --help           Show this help
";

#[derive(Debug, Default)]
pub struct ImportArgs {
    pub source: Option<PathBuf>,
    pub format: Option<String>,
    pub dest: Option<String>,
    pub vault: Option<PathBuf>,
    pub dry_run: bool,
    pub json: bool,
    pub options: crate::core::import::ImportOptions,
}

pub fn parse_import_args(args: impl IntoIterator<Item = String>) -> Result<ImportArgs, String> {
    let mut o = ImportArgs::default();
    let mut it = args.into_iter();
    let date = |v: Option<String>, flag: &str| -> Result<chrono::NaiveDate, String> {
        let v = v.ok_or(format!("{flag} needs a date"))?;
        chrono::NaiveDate::parse_from_str(&v, "%Y-%m-%d").map_err(|_| format!("{flag}: `{v}` is not YYYY-MM-DD"))
    };
    while let Some(a) = it.next() {
        match a.as_str() {
            "import" => {}
            "--source" | "-s" => o.source = Some(it.next().ok_or("--source needs a path")?.into()),
            "--format" | "-f" => o.format = Some(it.next().ok_or("--format needs a value")?.to_ascii_lowercase()),
            "--dest" | "-d" => o.dest = Some(it.next().ok_or("--dest needs a folder")?),
            "--vault" => o.vault = Some(it.next().ok_or("--vault needs a path")?.into()),
            "--dry-run" | "-n" => o.dry_run = true,
            "--json" => o.json = true,
            "--scale" => o.options.scale = Some(it.next().ok_or("--scale needs a number")?.parse().map_err(|_| "invalid --scale")?),
            "--from" => o.options.window_start = Some(date(it.next(), "--from")?),
            "--to" => o.options.window_end = Some(date(it.next(), "--to")?),
            "-h" | "--help" => return Err(IMPORT_USAGE.to_string()),
            other if o.source.is_none() && !other.starts_with('-') => o.source = Some(other.into()),
            other => return Err(format!("unknown option `{other}`\n\n{IMPORT_USAGE}")),
        }
    }
    if o.source.is_none() {
        return Err(format!("--source is required\n\n{IMPORT_USAGE}"));
    }
    if let Some(f) = &o.format {
        if !crate::core::import::is_known_format(f) {
            return Err(format!("unknown format `{f}`\n\n{IMPORT_USAGE}"));
        }
    }
    Ok(o)
}

/// `unboundslate import …`: dry run or import into a vault, printed as text or JSON.
pub fn run_import(args: impl IntoIterator<Item = String>) -> i32 {
    use crate::core::import;
    let o = match parse_import_args(args) {
        Ok(o) => o,
        Err(msg) => {
            eprintln!("{msg}");
            return if msg == IMPORT_USAGE { 0 } else { 2 };
        }
    };
    let source = o.source.clone().unwrap_or_default();
    let Some(format) = o.format.clone().or_else(|| import::detect(&source).map(str::to_string)) else {
        eprintln!("cannot detect the format of {}; pass --format", source.display());
        return 2;
    };
    let cfg = AppConfig::load();
    let vault_path = o
        .vault
        .clone()
        .or_else(|| std::env::var_os("UNBOUNDSLATE_VAULT").map(PathBuf::from))
        .or_else(|| cfg.vault_path.clone())
        .unwrap_or_else(config::default_demo_vault);
    let vault = match Vault::open(&vault_path) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("cannot open vault {}: {e}", vault_path.display());
            return 1;
        }
    };
    if o.dry_run {
        return match import::preview_import(&vault, &format, &source, o.dest.as_deref(), &o.options) {
            Ok(p) => {
                if o.json {
                    println!("{}", serde_json::to_string_pretty(&p).unwrap_or_default());
                } else {
                    let counts: Vec<String> = p.counts.iter().map(|(k, n)| format!("{n} {k}")).collect();
                    println!("Dry run: {format} → {}/ in {}", p.dest, vault.root().display());
                    println!("Would create {} files ({}), {} conflicts", p.files.len(), counts.join(", "), p.conflicts);
                    for f in &p.files {
                        println!("  {} {:<8} {}", if f.conflict { "exists" } else { "new   " }, f.kind, f.path);
                    }
                    for w in &p.warnings {
                        println!("Note: {w}");
                    }
                }
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        };
    }
    match import::run_import(&vault, &format, &source, o.dest.as_deref(), &o.options) {
        Ok(r) => {
            if o.json {
                println!("{}", serde_json::to_string_pretty(&r).unwrap_or_default());
            } else {
                println!(
                    "Imported {} notes, {} canvases, {} attachments into {}; skipped {} existing files, {} errors",
                    r.notes,
                    r.canvases,
                    r.attachments,
                    vault.root().display(),
                    r.skipped.len(),
                    r.errors.len()
                );
                for (path, e) in &r.errors {
                    eprintln!("  {path}: {e}");
                }
                for w in &r.warnings {
                    println!("Note: {w}");
                }
            }
            if r.errors.is_empty() {
                0
            } else {
                1
            }
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

#[cfg(test)]
mod import_tests {
    use super::*;

    #[test]
    fn parses_import_options() {
        let o = parse_import_args(["import", "--format", "ICS", "--source", "/tmp/c.ics", "--dest", "cal", "--dry-run", "--from", "2026-11-01"].map(String::from)).unwrap();
        assert_eq!((o.format.as_deref(), o.dest.as_deref(), o.dry_run), (Some("ics"), Some("cal"), true));
        assert_eq!(o.options.window_start.unwrap().to_string(), "2026-11-01");
        assert!(parse_import_args(["--format".to_string(), "x".into(), "--source".into(), "a".into()]).is_err());
        assert!(parse_import_args(["--dry-run".to_string()]).is_err(), "source is required");
        assert_eq!(parse_import_args(["board.json".to_string()]).unwrap().source, Some(PathBuf::from("board.json")));
    }

    #[test]
    fn imports_into_a_vault() {
        let dir = tempfile::tempdir().unwrap();
        let src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/import/trello/board.json");
        let args = |extra: &[&str]| {
            let mut v = vec!["import".to_string(), "--source".into(), src.display().to_string(), "--vault".into(), dir.path().display().to_string()];
            v.extend(extra.iter().map(|s| s.to_string()));
            v
        };
        assert_eq!(run_import(args(&["--dry-run"])), 0);
        assert!(!dir.path().join("imported/trello/website-relaunch.md").exists());
        assert_eq!(run_import(args(&[])), 0);
        assert!(dir.path().join("imported/trello/website-relaunch.md").exists());
    }
}

// --- conventions/ux ---
pub const CONVENTIONS_USAGE: &str = "\
UnboundSlate vault conventions

USAGE:
    unboundslate conventions --vault <PATH> [--apply] [--json]

Scans the vault (frontmatter keys, types, statuses, folders, file names,
open checkboxes) and prints the proposed conventions with the evidence.
--apply writes .unboundslate/conventions.json and re-indexes the notes;
the notes themselves are never changed.
";

/// `unboundslate conventions --vault <path> [--apply] [--json]`
pub fn run_conventions(args: impl IntoIterator<Item = String>) -> i32 {
    let (mut vault, mut apply, mut json) = (None::<PathBuf>, false, false);
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "conventions" => {}
            "--vault" => vault = it.next().map(PathBuf::from),
            "--apply" => apply = true,
            "--json" => json = true,
            _ => {
                eprintln!("{CONVENTIONS_USAGE}");
                return if a == "-h" || a == "--help" { 0 } else { 2 };
            }
        }
    }
    let Some(path) = vault else {
        eprintln!("{CONVENTIONS_USAGE}");
        return 2;
    };
    let v = match Vault::open(&path) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("cannot open vault {}: {e}", path.display());
            return 1;
        }
    };
    if let Err(e) = v.full_scan() {
        eprintln!("scan failed: {e}");
        return 1;
    }
    let p = match v.detect_conventions() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    if json {
        println!("{}", serde_json::to_string_pretty(&p).unwrap_or_default());
    } else {
        for e in &p.evidence {
            println!("- {}", e.text);
        }
        println!(
            "clients: {} -> {} · notes with a client: {} -> {} · checkbox tasks: {}",
            p.effect.clients_before.len(),
            p.effect.clients_after.len(),
            p.effect.notes_with_client_before,
            p.effect.notes_with_client_after,
            p.effect.checkbox_tasks
        );
    }
    if apply {
        if let Err(e) = v.save_conventions(p.proposed) {
            eprintln!("{e}");
            return 1;
        }
        eprintln!("wrote {}", path.join(".unboundslate/conventions.json").display());
    }
    0
}
