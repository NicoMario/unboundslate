//! Local HTTP server (127.0.0.1 only):
//!
//! * `POST /mcp` — MCP Streamable HTTP transport (JSON responses).
//! * `GET /sse` + `POST /messages?sessionId=…` — legacy MCP HTTP+SSE transport
//!   (n8n's MCP Client node and older clients).
//! * `/api/…` — REST API for scripts and automations.
//! * `GET /api/events` — Server-Sent Events stream of vault changes.
//!
//! Every endpoint except `/api/health` requires `Authorization: Bearer <token>`
//! when a token is configured. Requests with a non-local `Origin` are refused
//! (DNS-rebinding protection).

use std::collections::HashMap;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::extract::{Extension, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::stream::{self, Stream, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio_stream::wrappers::{BroadcastStream, UnboundedReceiverStream};

use super::protocol::McpServer;
use super::tools::{self, ToolError};
use crate::core::index::{NodeFilter, SearchMode};

#[derive(Clone)]
struct AppState {
    server: McpServer,
    token: Option<String>,
    sessions: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<Value>>>>,
}

#[derive(Debug, Clone)]
pub struct HttpConfig {
    pub port: u16,
    /// Required bearer token. `None` disables auth (only for local development).
    pub token: Option<String>,
}

fn is_local_origin(origin: &str) -> bool {
    let host = origin
        .split("://")
        .nth(1)
        .unwrap_or(origin)
        .split(['/', ':'])
        .next()
        .unwrap_or("");
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "tauri.localhost") || origin.starts_with("tauri://")
}

// --- agent tooling --- the scope of a request (scoped agent tokens)
#[derive(Clone, Default)]
struct Auth(Option<super::scopes::RequestAuth>);

async fn guard(State(state): State<AppState>, headers: HeaderMap, mut request: Request, next: Next) -> Response {
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if !is_local_origin(origin) {
            return (StatusCode::FORBIDDEN, "non-local origin").into_response();
        }
    }
    let bearer = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).map(str::trim);
    let main = match (&state.token, bearer) {
        (Some(expected), Some(t)) => constant_time_eq(t.as_bytes(), expected.as_bytes()),
        (None, _) => true,
        _ => false,
    };
    // A scoped token (agents.json) is valid too and limits what the request may write.
    let scoped = if main && state.token.is_some() { None } else { bearer.and_then(super::scopes::lookup) };
    if request.uri().path() != "/api/health" && !main && scoped.is_none() {
        return (StatusCode::UNAUTHORIZED, [(header::WWW_AUTHENTICATE, "Bearer")], "missing or invalid bearer token").into_response();
    }
    request.extensions_mut().insert(Auth(scoped));
    next.run(request).await
}

pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn router(server: McpServer, token: Option<String>) -> Router {
    let state = AppState { server, token, sessions: Arc::new(Mutex::new(HashMap::new())) };
    Router::new()
        .route("/mcp", post(mcp_post).get(|| async { StatusCode::METHOD_NOT_ALLOWED }))
        .route("/sse", get(sse_connect))
        .route("/messages", post(sse_message))
        .route("/api/health", get(health))
        .route("/api/overview", get(api_overview))
        .route("/api/nodes", get(api_list))
        .route("/api/nodes/{*reference}", get(api_node))
        .route("/api/search", get(api_search))
        .route("/api/canvases", get(api_canvases))
        .route("/api/canvases/{*reference}", get(api_canvas))
        .route("/api/highlights", get(api_highlights))
        .route("/api/priorities", get(api_priorities))
        .route("/api/tasks", post(api_upsert_task))
        .route("/api/tools/{name}", post(api_tool))
        .route("/api/events", get(api_events))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state)
}

/// Bind to 127.0.0.1 and serve until the task is dropped.
pub async fn serve_http(server: McpServer, config: HttpConfig) -> std::io::Result<SocketAddr> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", config.port)).await?;
    let addr = listener.local_addr()?;
    let app = router(server, config.token);
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            tracing::error!("HTTP server stopped: {e}");
        }
    });
    Ok(addr)
}

async fn run_blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("blocking task panicked")
}

async fn mcp_post(State(state): State<AppState>, Extension(auth): Extension<Auth>, body: String) -> Response {
    let server = state.server.clone();
    let is_initialize = body.contains("\"initialize\"");
    match run_blocking(move || server.handle_text_as(&body, auth.0.as_ref())).await {
        Some(text) => {
            let mut resp = (StatusCode::OK, [(header::CONTENT_TYPE, "application/json")], text).into_response();
            if is_initialize {
                if let Ok(v) = HeaderValue::from_str(&uuid::Uuid::new_v4().to_string()) {
                    resp.headers_mut().insert("mcp-session-id", v);
                }
            }
            resp
        }
        None => StatusCode::ACCEPTED.into_response(),
    }
}

async fn sse_connect(State(state): State<AppState>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let session = uuid::Uuid::new_v4().simple().to_string();
    let (tx, rx) = mpsc::unbounded_channel::<Value>();
    state.sessions.lock().unwrap_or_else(|p| p.into_inner()).insert(session.clone(), tx.clone());

    // Tell the client that the resource list changed whenever the vault changes.
    let mut changes = state.server.vault().subscribe();
    let notify_tx = tx.clone();
    tokio::spawn(async move {
        while changes.recv().await.is_ok() {
            if notify_tx
                .send(json!({"jsonrpc": "2.0", "method": "notifications/resources/list_changed"}))
                .is_err()
            {
                break;
            }
        }
    });

    let endpoint = stream::once(async move { Ok(Event::default().event("endpoint").data(format!("/messages?sessionId={session}"))) });
    let messages = UnboundedReceiverStream::new(rx).map(|v| Ok(Event::default().event("message").data(v.to_string())));
    Sse::new(endpoint.chain(messages)).keep_alive(KeepAlive::default())
}

#[derive(Deserialize)]
struct SessionQuery {
    #[serde(rename = "sessionId")]
    session_id: String,
}

async fn sse_message(State(state): State<AppState>, Extension(auth): Extension<Auth>, Query(q): Query<SessionQuery>, body: String) -> Response {
    let tx = state.sessions.lock().unwrap_or_else(|p| p.into_inner()).get(&q.session_id).cloned();
    let Some(tx) = tx else {
        return (StatusCode::NOT_FOUND, "unknown session").into_response();
    };
    let server = state.server.clone();
    if let Some(text) = run_blocking(move || server.handle_text_as(&body, auth.0.as_ref())).await {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if tx.send(v).is_err() {
                state.sessions.lock().unwrap_or_else(|p| p.into_inner()).remove(&q.session_id);
                return (StatusCode::GONE, "session closed").into_response();
            }
        }
    }
    StatusCode::ACCEPTED.into_response()
}

fn tool_response(result: Result<Value, ToolError>) -> Response {
    match result {
        Ok(v) => Json(v).into_response(),
        Err(ToolError::UnknownTool(t)) => (StatusCode::NOT_FOUND, Json(json!({"error": format!("unknown tool `{t}`")}))).into_response(),
        Err(ToolError::InvalidArguments(m)) => (StatusCode::BAD_REQUEST, Json(json!({"error": m}))).into_response(),
        Err(ToolError::Failed(m)) => {
            let status = if m.starts_with("not found") { StatusCode::NOT_FOUND } else { StatusCode::UNPROCESSABLE_ENTITY };
            (status, Json(json!({"error": m}))).into_response()
        }
    }
}

async fn call_tool(state: &AppState, name: &'static str, args: Value) -> Response {
    let server = state.server.clone();
    tool_response(run_blocking(move || tools::call(&server.vault(), name, &args, server.read_only(), Some("REST API"))).await)
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "name": "unboundslate",
        "version": env!("CARGO_PKG_VERSION"),
        "read_only": state.server.read_only(),
        "auth": state.token.is_some(),
        // --- performance --- the server answers while the initial scan runs
        "indexing": state.server.vault().index.scan_state(),
    }))
}

async fn api_overview(State(state): State<AppState>) -> Response {
    call_tool(&state, "get_vault_overview", json!({})).await
}

#[derive(Deserialize, Default)]
struct ListQuery {
    client: Option<String>,
    project: Option<String>,
    #[serde(rename = "type")]
    node_type: Option<String>,
    status: Option<String>,
    tag: Option<String>,
    kind: Option<String>,
    limit: Option<usize>,
    q: Option<String>,
    mode: Option<SearchMode>,
    offset: Option<usize>,
}

impl ListQuery {
    fn filter(&self) -> NodeFilter {
        NodeFilter {
            client: self.client.clone(),
            project: self.project.clone(),
            node_type: self.node_type.clone(),
            status: self.status.clone(),
            tag: self.tag.clone(),
            kind: self.kind.clone(),
            limit: self.limit,
            // --- performance --- paging
            offset: self.offset,
        }
    }
}

async fn api_list(State(state): State<AppState>, Query(q): Query<ListQuery>) -> Response {
    let server = state.server.clone();
    match run_blocking(move || server.vault().index.list(&q.filter())).await {
        Ok(nodes) => Json(json!({"count": nodes.len(), "nodes": nodes})).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"error": e.to_string()}))).into_response(),
    }
}

async fn api_search(State(state): State<AppState>, Query(q): Query<ListQuery>) -> Response {
    let mut args = json!({
        "query": q.q.clone().unwrap_or_default(),
        "client": q.client, "project": q.project, "type": q.node_type, "status": q.status, "tag": q.tag,
        "limit": q.limit.unwrap_or(10),
    });
    if let Some(mode) = q.mode {
        args["mode"] = serde_json::to_value(mode).unwrap_or(Value::Null);
    }
    call_tool(&state, "search_nodes", args).await
}

async fn api_node(State(state): State<AppState>, Path(reference): Path<String>) -> Response {
    call_tool(&state, "get_node_context", json!({"ref": reference})).await
}

async fn api_canvases(State(state): State<AppState>) -> Response {
    call_tool(&state, "get_canvas_topology", json!({})).await
}

#[derive(Deserialize)]
struct FormatQuery {
    format: Option<String>,
}

async fn api_canvas(State(state): State<AppState>, Path(reference): Path<String>, Query(q): Query<FormatQuery>) -> Response {
    // `/api/canvases/<ref>/mermaid` returns plain Mermaid text.
    if let Some(r) = reference.strip_suffix("/mermaid") {
        let server = state.server.clone();
        let r = r.to_string();
        return match run_blocking(move || server.vault().canvas_topology(&r)).await {
            Ok((_, topo)) => ([(header::CONTENT_TYPE, "text/vnd.mermaid; charset=utf-8")], topo.mermaid).into_response(),
            Err(e) => (StatusCode::NOT_FOUND, Json(json!({"error": e.to_string()}))).into_response(),
        };
    }
    let reference = reference.trim_end_matches("/topology").to_string();
    call_tool(&state, "get_canvas_topology", json!({"ref": reference, "format": q.format.unwrap_or_else(|| "both".into())})).await
}

#[derive(Deserialize)]
struct HighlightQuery {
    asset: Option<String>,
    color: Option<String>,
}

async fn api_highlights(State(state): State<AppState>, Query(q): Query<HighlightQuery>) -> Response {
    call_tool(&state, "get_pdf_highlights", json!({"asset": q.asset, "color": q.color})).await
}

#[derive(Deserialize)]
struct PriorityQuery {
    client: Option<String>,
    limit: Option<usize>,
}

async fn api_priorities(State(state): State<AppState>, Query(q): Query<PriorityQuery>) -> Response {
    call_tool(&state, "list_client_priorities", json!({"client": q.client, "limit_per_client": q.limit.unwrap_or(10)})).await
}

async fn api_upsert_task(State(state): State<AppState>, Extension(auth): Extension<Auth>, Json(body): Json<Value>) -> Response {
    call_tool_as(&state, "upsert_task".into(), body, auth).await
}

async fn api_tool(State(state): State<AppState>, Extension(auth): Extension<Auth>, Path(name): Path<String>, body: Option<Json<Value>>) -> Response {
    let args = body.map(|Json(v)| v).unwrap_or(Value::Null);
    call_tool_as(&state, name, args, auth).await
}

async fn call_tool_as(state: &AppState, name: String, args: Value, auth: Auth) -> Response {
    let server = state.server.clone();
    tool_response(
        run_blocking(move || {
            let a = auth.0.as_ref();
            let agent = a.and_then(|a| a.name.clone()).map(|n| format!("REST API ({n})")).unwrap_or_else(|| "REST API".into());
            let ctx = tools::CallContext { read_only: server.read_only() || a.is_some_and(|a| a.read_only), agent: Some(&agent), scope: a.and_then(|a| a.scope.as_ref()) };
            tools::call_ctx(&server.vault(), &name, &args, &ctx)
        })
        .await,
    )
}

async fn api_events(State(state): State<AppState>) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = state.server.vault().subscribe();
    let stream = BroadcastStream::new(rx).filter_map(|ev| async move {
        ev.ok().map(|e| Ok(Event::default().event("vault").data(serde_json::to_string(&e).unwrap_or_default())))
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::Vault;

    async fn start(token: Option<&str>) -> (tempfile::TempDir, SocketAddr) {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        vault.full_scan().unwrap();
        let addr = serve_http(McpServer::new(vault, false), HttpConfig { port: 0, token: token.map(Into::into) })
            .await
            .unwrap();
        (dir, addr)
    }

    /// Minimal HTTP/1.1 client so tests need no extra dependency.
    async fn request(addr: SocketAddr, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
        let mut req = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Length: {}\r\n", body.len());
        for (k, v) in headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str("\r\n");
        req.push_str(body);
        s.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        s.read_to_end(&mut buf).await.unwrap();
        let text = String::from_utf8_lossy(&buf).to_string();
        let status = text.split_whitespace().nth(1).unwrap().parse().unwrap();
        let body = text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
        (status, body)
    }

    #[tokio::test]
    async fn auth_and_origin_are_enforced() {
        let (_d, addr) = start(Some("secret")).await;
        assert_eq!(request(addr, "GET", "/api/health", &[], "").await.0, 200);
        assert_eq!(request(addr, "GET", "/api/overview", &[], "").await.0, 401);
        assert_eq!(request(addr, "GET", "/api/overview", &[("Authorization", "Bearer wrong")], "").await.0, 401);
        let (code, body) = request(addr, "GET", "/api/overview", &[("Authorization", "Bearer secret")], "").await;
        assert_eq!(code, 200, "{body}");
        let evil = [("Authorization", "Bearer secret"), ("Origin", "https://evil.example")];
        assert_eq!(request(addr, "GET", "/api/overview", &evil, "").await.0, 403);
    }

    #[tokio::test]
    async fn streamable_http_mcp_round_trip() {
        let (_d, addr) = start(None).await;
        let ct = [("Content-Type", "application/json")];
        let (code, body) = request(addr, "POST", "/mcp", &ct, r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#).await;
        assert_eq!(code, 200);
        assert!(body.contains("\"protocolVersion\":\"2025-06-18\""));
        let (code, _) = request(addr, "POST", "/mcp", &ct, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).await;
        assert_eq!(code, 202);
        let (_, body) = request(addr, "POST", "/mcp", &ct, r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_nodes","arguments":{"query":"SSO"}}}"#).await;
        assert!(body.contains("\"isError\":false"), "{body}");
    }

    #[tokio::test]
    async fn rest_endpoints() {
        let (_d, addr) = start(None).await;
        let (code, body) = request(addr, "GET", "/api/search?q=webhook&limit=3", &[], "").await;
        assert_eq!(code, 200, "{body}");
        assert!(body.contains("\"results\""));
        let (code, body) = request(addr, "GET", "/api/nodes?type=task&client=Acme%20Corp", &[], "").await;
        assert_eq!(code, 200);
        assert!(body.contains("\"count\""));
        let (code, _) = request(addr, "GET", "/api/nodes/does-not-exist", &[], "").await;
        assert_eq!(code, 404);
        let (code, body) = request(addr, "POST", "/api/tasks", &[("Content-Type", "application/json")], r#"{"title":"From REST","client":"Globex Retail"}"#).await;
        assert_eq!(code, 200, "{body}");
        let (code, _) = request(addr, "POST", "/api/tasks", &[("Content-Type", "application/json")], r#"{"due_date":"bogus","title":"x"}"#).await;
        assert_eq!(code, 400);
    }

    #[test]
    fn local_origins() {
        assert!(is_local_origin("http://localhost:1420"));
        assert!(is_local_origin("tauri://localhost"));
        assert!(is_local_origin("http://127.0.0.1:4317"));
        assert!(!is_local_origin("https://localhost.evil.com"));
        assert!(!is_local_origin("https://example.com"));
    }
}
