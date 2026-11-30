//! --- web --- `unboundslate-cli serve`: the desktop UI in a browser.
//!
//! The full app core starts as usual (same `setup`, same commands, same vault
//! lock, journal and undo), but its windows stay hidden and blank. A local HTTP
//! server on 127.0.0.1 serves the bundled frontend; the page's IPC bridge
//! (`src/lib/webBridge.ts`) posts every `invoke` to `/__web/ipc`, which hands it
//! to Tauri's own IPC router through [`tauri::webview::Webview::on_message`]
//! (so the capability checks of the main window apply), and receives app
//! events over Server-Sent Events from `/__web/events`.
//!
//! Security: bound to 127.0.0.1 only; the `Host` header must be this server
//! (DNS rebinding); a random session token, printed in the terminal as part of
//! the link, is exchanged once for an `HttpOnly; SameSite=Strict` cookie that
//! every request needs; IPC calls also need a custom header (forces a CORS
//! preflight, which is never answered) and a same-origin `Origin`. Files are
//! served only from inside the open vault. See docs/releases.md.

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use axum::body::Body;
use axum::extract::{Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::stream::{Stream, StreamExt};
use serde::Deserialize;
use serde_json::Value;
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::webview::InvokeRequest;
use tauri::{AppHandle, Listener, Manager, Url};
use tokio::sync::broadcast;
use tokio_stream::wrappers::BroadcastStream;

use super::SlateState;

pub const SERVE_USAGE: &str = "\
UnboundSlate in the browser

USAGE:
    unboundslate-cli serve [OPTIONS]

Starts the app without a window and opens it in your default browser.
Only this computer can connect (127.0.0.1). Stop it with Ctrl+C.

OPTIONS:
    --vault <PATH>   Open this vault (it becomes the last-used vault, as when chosen in the app).
                     Default: the vault last opened in the app; else the onboarding is shown
    --port <PORT>    Port (default 4318; the next free one is used if it is taken)
    --no-open        Print the link only, do not open a browser
    -h, --help       Show this help
";

/// The app events the page listens to; forwarded to the browser over SSE.
const EVENTS: &[&str] = &[
    "vault-event",
    "mcp-status",
    "sync-status",
    "gitsync-status",
    "github-sync",
    "calendar-sync",
    "handwriting",
    "attachment-indexed",
    "meeting-tasks",
    "semantic-status",
];

const COOKIE: &str = "us_web";
const IPC_HEADER: &str = "x-unboundslate-web";

#[derive(Debug, Clone, Default, PartialEq)]
pub struct WebOptions {
    pub vault: Option<PathBuf>,
    pub port: Option<u16>,
    pub no_open: bool,
}

static WEB: OnceLock<WebOptions> = OnceLock::new();

/// True when the app runs as `serve` (no windows, UI in the browser).
pub fn active() -> bool {
    WEB.get().is_some()
}

/// The vault given with `--vault`, if any.
pub fn vault_override() -> Option<PathBuf> {
    WEB.get().and_then(|o| o.vault.clone())
}

pub fn parse_args(args: impl IntoIterator<Item = String>) -> Result<WebOptions, String> {
    let mut o = WebOptions::default();
    let mut it = args.into_iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "serve" => {}
            "--vault" => o.vault = Some(it.next().ok_or("--vault needs a path")?.into()),
            "--port" => o.port = Some(it.next().ok_or("--port needs a value")?.parse().map_err(|_| "invalid --port")?),
            "--no-open" => o.no_open = true,
            "-h" | "--help" => return Err(SERVE_USAGE.to_string()),
            other => return Err(format!("unknown option `{other}`\n\n{SERVE_USAGE}")),
        }
    }
    Ok(o)
}

/// `unboundslate-cli serve …`: runs the app core with the UI in the browser.
pub fn run_serve(args: impl IntoIterator<Item = String>) -> i32 {
    let mut opts = match parse_args(args) {
        Ok(o) => o,
        Err(msg) => {
            eprintln!("{msg}");
            return if msg == SERVE_USAGE { 0 } else { 2 };
        }
    };
    if let Some(v) = &opts.vault {
        match crate::core::platform::canonicalize(v) {
            Ok(p) if p.is_dir() => opts.vault = Some(p),
            _ => {
                eprintln!("not a folder: {}", v.display());
                return 2;
            }
        }
    }
    let _ = WEB.set(opts);
    super::run();
    0
}

struct Server {
    app: AppHandle,
    token: String,
    port: u16,
    /// The URL the main window was created with: requests carry it so the
    /// ACL treats them as the app's own (local) page.
    page_url: Url,
    events: broadcast::Sender<String>,
}

/// Called from the app's `setup` in serve mode: hide and blank the windows,
/// skip the Dock icon, start the server and open the browser.
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let Some(opts) = WEB.get().cloned() else { return Ok(()) };
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    let main = app.get_webview_window("main").ok_or("main window missing")?;
    let page_url = main.url()?;
    // The windows exist (the IPC router needs the main webview) but never load
    // the UI: a second copy of the page would autosave and sync in parallel.
    let blank: Url = "about:blank".parse()?;
    for (_, w) in app.webview_windows() {
        let _ = w.hide();
        let _ = w.navigate(blank.clone());
    }

    let (events, _) = broadcast::channel::<String>(512);
    for name in EVENTS {
        let tx = events.clone();
        let name = (*name).to_string();
        app.listen_any(name.clone(), move |e| {
            let _ = tx.send(format!("{{\"event\":{},\"payload\":{}}}", Value::String(name.clone()), non_empty(e.payload())));
        });
    }

    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let start = opts.port.unwrap_or(4318);
    let listener = (0..20u16)
        .filter_map(|i| start.checked_add(i))
        .find_map(|p| std::net::TcpListener::bind(("127.0.0.1", p)).ok())
        .ok_or_else(|| format!("no free port from {start}"))?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let server = Arc::new(Server { app: app.handle().clone(), token, port, page_url, events });

    let link = format!("http://127.0.0.1:{port}/__web/login?t={}", server.token);
    eprintln!("UnboundSlate is running in your browser:\n\n    {link}\n\nOnly this computer can connect. Stop with Ctrl+C.");
    if !opts.no_open {
        if let Err(e) = crate::core::platform::open_url(&link) {
            eprintln!("could not open a browser ({e}); open the link above yourself");
        }
    }

    let router = router(server);
    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(l) => {
                if let Err(e) = axum::serve(l, router).await {
                    eprintln!("web server stopped: {e}");
                }
            }
            Err(e) => eprintln!("web server: {e}"),
        }
    });
    Ok(())
}

fn non_empty(payload: &str) -> &str {
    if payload.trim().is_empty() {
        "null"
    } else {
        payload
    }
}

fn router(server: Arc<Server>) -> Router {
    Router::new()
        .route("/__web/login", get(login))
        .route("/__web/ipc", post(ipc))
        .route("/__web/events", get(events))
        .route("/__web/asset", get(asset))
        .fallback(get(page))
        .layer(middleware::from_fn_with_state(server.clone(), guard))
        .with_state(server)
}

/// Host check on every request; session cookie on everything but the login.
async fn guard(State(s): State<Arc<Server>>, req: Request, next: Next) -> Response {
    let host = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    if !allowed_host(host, s.port) {
        return (StatusCode::FORBIDDEN, "unknown host").into_response();
    }
    if req.uri().path() != "/__web/login" && !has_session(req.headers(), &s.token) {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            "UnboundSlate: open the link printed in the terminal (it carries the session key).",
        )
            .into_response();
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    res
}

pub(crate) fn allowed_host(host: &str, port: u16) -> bool {
    host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}")
}

/// Same-length, constant-time comparison of the session key.
pub(crate) fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub(crate) fn has_session(headers: &HeaderMap, token: &str) -> bool {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|kv| kv.trim().split_once('='))
        .any(|(k, v)| k == COOKIE && same_secret(v, token))
}

#[derive(Deserialize)]
struct LoginQuery {
    t: Option<String>,
}

async fn login(State(s): State<Arc<Server>>, Query(q): Query<LoginQuery>) -> Response {
    if !q.t.as_deref().is_some_and(|t| same_secret(t, &s.token)) {
        return (StatusCode::UNAUTHORIZED, "UnboundSlate: this link is not valid (any more). Use the link printed in the terminal.").into_response();
    }
    let mut res = Redirect::to("/").into_response();
    if let Ok(v) = HeaderValue::from_str(&format!("{COOKIE}={}; HttpOnly; SameSite=Strict; Path=/", s.token)) {
        res.headers_mut().insert(header::SET_COOKIE, v);
    }
    res
}

#[derive(Deserialize)]
struct IpcCall {
    cmd: String,
    #[serde(default)]
    args: Value,
}

/// Commands the browser never sends to the hidden native windows.
pub(crate) fn refused_in_browser(cmd: &str) -> bool {
    cmd.starts_with("plugin:window|") || cmd.starts_with("plugin:webview|") || cmd.starts_with("plugin:event|")
}

async fn ipc(State(s): State<Arc<Server>>, headers: HeaderMap, Json(call): Json<IpcCall>) -> Response {
    if headers.get(IPC_HEADER).is_none() {
        return (StatusCode::FORBIDDEN, "missing header").into_response();
    }
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if !(origin == format!("http://127.0.0.1:{}", s.port) || origin == format!("http://localhost:{}", s.port)) {
            return (StatusCode::FORBIDDEN, "foreign origin").into_response();
        }
    }
    if refused_in_browser(&call.cmd) {
        return json_error(StatusCode::BAD_REQUEST, Value::String(format!("{} is not available in the browser", call.cmd)));
    }
    let Some(webview) = s.app.get_webview_window("main") else {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, Value::String("the app is shutting down".into()));
    };
    let request = InvokeRequest {
        cmd: call.cmd,
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: s.page_url.clone(),
        body: InvokeBody::Json(if call.args.is_null() { Value::Object(Default::default()) } else { call.args }),
        headers: Default::default(),
        invoke_key: s.app.invoke_key().to_string(),
    };
    let (tx, rx) = tokio::sync::oneshot::channel::<InvokeResponse>();
    // Synchronous commands run on the calling thread: keep them off the async workers.
    let webview = webview.as_ref().clone();
    tauri::async_runtime::spawn_blocking(move || {
        webview.on_message(
            request,
            Box::new(move |_w, _cmd, response, _cb, _err| {
                let _ = tx.send(response);
            }),
        );
    });
    match rx.await {
        Ok(InvokeResponse::Ok(InvokeResponseBody::Json(body))) => {
            ([(header::CONTENT_TYPE, "application/json")], body).into_response()
        }
        Ok(InvokeResponse::Ok(InvokeResponseBody::Raw(bytes))) => {
            ([(header::CONTENT_TYPE, "application/octet-stream")], bytes).into_response()
        }
        Ok(InvokeResponse::Err(e)) => json_error(StatusCode::UNPROCESSABLE_ENTITY, e.0),
        Err(_) => json_error(StatusCode::INTERNAL_SERVER_ERROR, Value::String("the command did not answer".into())),
    }
}

fn json_error(status: StatusCode, v: Value) -> Response {
    (status, [(header::CONTENT_TYPE, "application/json")], v.to_string()).into_response()
}

async fn events(State(s): State<Arc<Server>>) -> Sse<impl Stream<Item = Result<Event, std::convert::Infallible>>> {
    let stream = BroadcastStream::new(s.events.subscribe())
        .filter_map(|m| async move { m.ok().map(|data| Ok(Event::default().data(data))) });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

#[derive(Deserialize)]
struct AssetQuery {
    path: String,
}

/// A file from inside the open vault (images, PDFs, audio), with single-range support.
async fn asset(State(s): State<Arc<Server>>, headers: HeaderMap, Query(q): Query<AssetQuery>) -> Response {
    let root = s.app.state::<SlateState>().vault().root().to_path_buf();
    let Some(path) = inside_vault(&root, Path::new(&q.path)) else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    let bytes = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::NOT_FOUND, "not found").into_response(),
    };
    let mime = mime_for(&path);
    let total = bytes.len();
    if let Some((start, end)) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|r| parse_range(r, total)) {
        let body = bytes[start..=end].to_vec();
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
            .body(Body::from(body))
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    }
    ([(header::CONTENT_TYPE, mime), (header::ACCEPT_RANGES, "bytes")], bytes).into_response()
}

/// The canonical path if it is a file inside `root` (symlinks resolved).
pub(crate) fn inside_vault(root: &Path, requested: &Path) -> Option<PathBuf> {
    let root = crate::core::platform::canonicalize(root).ok()?;
    let p = crate::core::platform::canonicalize(requested).ok()?;
    (p.starts_with(&root) && p.is_file()).then_some(p)
}

/// `bytes=a-b`, `bytes=a-`, `bytes=-n` → inclusive range within `total`.
pub(crate) fn parse_range(h: &str, total: usize) -> Option<(usize, usize)> {
    let spec = h.strip_prefix("bytes=")?;
    if spec.contains(',') || total == 0 {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    let (start, end) = match (a.trim(), b.trim()) {
        ("", n) => {
            let n: usize = n.parse().ok()?;
            (total.saturating_sub(n), total - 1)
        }
        (a, "") => (a.parse().ok()?, total - 1),
        (a, b) => (a.parse().ok()?, b.parse::<usize>().ok()?.min(total - 1)),
    };
    (start <= end && end < total).then_some((start, end))
}

fn mime_for(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        Some("heic") => "image/heic",
        Some("pdf") => "application/pdf",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("wav") => "audio/wav",
        Some("ogg" | "oga") => "audio/ogg",
        Some("webm") => "video/webm",
        Some("mp4" | "m4v") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("json") => "application/json",
        Some("md" | "txt" | "csv") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The bundled frontend (in a development build Tauri reads `../dist`).
async fn page(State(s): State<Arc<Server>>, req: Request) -> Response {
    let path = req.uri().path().trim_start_matches('/').to_string();
    let resolver = s.app.asset_resolver();
    let asset = if path.is_empty() || path == "index.html" {
        resolver.get("index.html".into())
    } else {
        resolver.get(path.clone()).or_else(|| (!path.contains('.')).then(|| resolver.get("index.html".into())).flatten())
    };
    let Some(asset) = asset else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    let mut bytes = asset.bytes;
    let html = asset.mime_type.starts_with("text/html");
    if html {
        bytes = mark_page(&String::from_utf8_lossy(&bytes)).into_bytes();
    }
    let mut res = ([(header::CONTENT_TYPE, asset.mime_type)], bytes).into_response();
    if html {
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        res.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP));
    }
    res
}

/// The app's CSP for a page served from this origin (no Tauri schemes).
const CSP: &str = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'none'";

/// Tells the page it runs in the browser bridge (read by src/lib/webBridge.ts).
pub(crate) fn mark_page(html: &str) -> String {
    const META: &str = "<meta name=\"unboundslate-web\" content=\"1\">";
    match html.find("<head>") {
        Some(i) => format!("{}{META}{}", &html[..i + 6], &html[i + 6..]),
        None => format!("{META}{html}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_serve_options() {
        let o = parse_args(["serve", "--port", "5000", "--no-open"].map(String::from)).unwrap();
        assert_eq!(o, WebOptions { vault: None, port: Some(5000), no_open: true });
        assert_eq!(parse_args(["--help".to_string()]).unwrap_err(), SERVE_USAGE);
        assert!(parse_args(["--bogus".to_string()]).is_err());
    }

    #[test]
    fn only_this_server_as_host() {
        assert!(allowed_host("127.0.0.1:4318", 4318));
        assert!(allowed_host("localhost:4318", 4318));
        assert!(!allowed_host("evil.example:4318", 4318));
        assert!(!allowed_host("127.0.0.1:4317", 4318));
        assert!(!allowed_host("", 4318));
    }

    #[test]
    fn session_cookie_must_match() {
        let mut h = HeaderMap::new();
        assert!(!has_session(&h, "abc"));
        h.insert(header::COOKIE, HeaderValue::from_static("other=1; us_web=abc"));
        assert!(has_session(&h, "abc"));
        assert!(!has_session(&h, "abd"));
        assert!(!has_session(&h, "ab"));
    }

    #[test]
    fn window_commands_stay_out() {
        assert!(refused_in_browser("plugin:window|show"));
        assert!(refused_in_browser("plugin:webview|create_webview_window"));
        assert!(!refused_in_browser("get_app_info"));
        assert!(!refused_in_browser("plugin:dialog|open"));
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some((0, 9)));
        assert_eq!(parse_range("bytes=90-", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=50-500", 100), Some((50, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=0-1,5-6", 100), None);
    }

    #[test]
    fn files_only_from_the_vault() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        std::fs::create_dir_all(vault.join("assets")).unwrap();
        std::fs::write(vault.join("assets/a.png"), b"x").unwrap();
        std::fs::write(dir.path().join("secret.txt"), b"x").unwrap();
        assert!(inside_vault(&vault, &vault.join("assets/a.png")).is_some());
        assert!(inside_vault(&vault, &vault.join("assets/../../secret.txt")).is_none());
        assert!(inside_vault(&vault, &dir.path().join("secret.txt")).is_none());
        assert!(inside_vault(&vault, &vault.join("assets")).is_none());
    }

    #[test]
    fn marks_the_page() {
        assert_eq!(mark_page("<html><head><title>x</title>"), "<html><head><meta name=\"unboundslate-web\" content=\"1\"><title>x</title>");
    }
}
