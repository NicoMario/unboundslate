//! Transport-independent MCP (Model Context Protocol) JSON-RPC 2.0 handler.

use std::sync::{Arc, RwLock};

use serde_json::{json, Value};

use super::tools::{self, ToolError};
use crate::core::index::NodeFilter;
use crate::core::Vault;

pub const SUPPORTED_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
pub const SERVER_NAME: &str = "unboundslate";

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;
const RESOURCE_NOT_FOUND: i64 = -32002;
/// Resources per `resources/list` page.
const RESOURCE_PAGE: usize = 100;

const INSTRUCTIONS: &str = "UnboundSlate exposes a local-first vault of Markdown notes and tasks (YAML frontmatter), whiteboards (JSON Canvas, Obsidian .canvas and Excalidraw, read as Markdown/Mermaid) and PDF highlight layers. Orient: get_schema (conventions, once), context_pack {client} (one-call briefing), list_nodes (folder/type/status/date, no query), recent_changes {since}, open_items (checkboxes with owner and due). Find: search_nodes with 2–4 keywords (folder/exclude filters). Read: get_node_context {ref: <path>} (compact; `section` for one part). Responses are compact and capped: every tool takes max_tokens (about bytes/4, default 6000; what was cut is listed under `truncated`) and detail: \"full\" for everything. Write with write_note, upsert_task, link_nodes, edit_canvas, annotate_pdf (dry_run: true previews). Every write is logged with its previous content for the person's review inbox; undo_agent_change / undo_agent_session revert. Refer to notes by path: names shared by several notes return the candidates.";

/// Shared, switchable reference to the open vault (the desktop app can
/// switch vaults while the server keeps running).
pub type SharedVault = Arc<RwLock<Arc<Vault>>>;

#[derive(Clone)]
pub struct McpServer {
    vault: SharedVault,
    read_only: bool,
    // --- agent tooling --- write scope of this server (`--scope`)
    scope: Option<crate::core::review::Scope>,
    /// `clientInfo.name` from `initialize`, used in the agent audit log.
    agent: Arc<RwLock<Option<String>>>,
}

fn error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message.into() } })
}

fn result(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

impl McpServer {
    pub fn new(vault: Arc<Vault>, read_only: bool) -> Self {
        Self { vault: Arc::new(RwLock::new(vault)), read_only, scope: None, agent: Default::default() }
    }

    pub fn with_shared(vault: SharedVault, read_only: bool) -> Self {
        Self { vault, read_only, scope: None, agent: Default::default() }
    }

    // --- agent tooling ---
    /// Limit every write of this server to `scope`.
    pub fn with_scope(mut self, scope: Option<crate::core::review::Scope>) -> Self {
        self.scope = scope.filter(|s| !s.write.is_empty());
        self
    }

    /// The vault that is open right now.
    pub fn vault(&self) -> Arc<Vault> {
        self.vault.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn read_only(&self) -> bool {
        self.read_only
    }

    /// Name of the connected agent (from `initialize`), if any.
    pub fn agent(&self) -> Option<String> {
        self.agent.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// Handle one raw JSON text (a message or a batch). Returns the response
    /// text, or `None` when only notifications were received.
    pub fn handle_text(&self, text: &str) -> Option<String> {
        self.handle_text_as(text, None)
    }

    /// [`handle_text`] for a request with a scoped token (HTTP).
    pub fn handle_text_as(&self, text: &str, auth: Option<&super::scopes::RequestAuth>) -> Option<String> {
        match serde_json::from_str::<Value>(text) {
            Ok(v) => self.handle_value_as(v, auth).map(|r| r.to_string()),
            Err(e) => Some(error(Value::Null, PARSE_ERROR, format!("parse error: {e}")).to_string()),
        }
    }

    pub fn handle_value(&self, message: Value) -> Option<Value> {
        self.handle_value_as(message, None)
    }

    pub fn handle_value_as(&self, message: Value, auth: Option<&super::scopes::RequestAuth>) -> Option<Value> {
        match message {
            Value::Array(batch) => {
                if batch.is_empty() {
                    return Some(error(Value::Null, INVALID_REQUEST, "empty batch"));
                }
                let responses: Vec<Value> = batch.into_iter().filter_map(|m| self.handle_message(m, auth)).collect();
                (!responses.is_empty()).then_some(Value::Array(responses))
            }
            other => self.handle_message(other, auth),
        }
    }

    /// Read-only for this request (server flag or a read-only token).
    fn read_only_for(&self, auth: Option<&super::scopes::RequestAuth>) -> bool {
        self.read_only || auth.is_some_and(|a| a.read_only)
    }

    fn handle_message(&self, message: Value, auth: Option<&super::scopes::RequestAuth>) -> Option<Value> {
        let Some(obj) = message.as_object() else {
            return Some(error(Value::Null, INVALID_REQUEST, "message must be an object"));
        };
        let id = obj.get("id").cloned();
        let Some(method) = obj.get("method").and_then(Value::as_str) else {
            // A response from the client (we send no requests) — ignore.
            return id.map(|id| error(id, INVALID_REQUEST, "missing method"));
        };
        let params = obj.get("params").cloned().unwrap_or(Value::Null);
        let Some(id) = id else {
            // Notification (initialized, cancelled, ...): no response.
            tracing::debug!("MCP notification {method}");
            return None;
        };
        Some(self.dispatch(id, method, &params, auth))
    }

    fn dispatch(&self, id: Value, method: &str, params: &Value, auth: Option<&super::scopes::RequestAuth>) -> Value {
        match method {
            "initialize" => {
                if let Some(name) = params.pointer("/clientInfo/name").and_then(Value::as_str) {
                    *self.agent.write().unwrap_or_else(|p| p.into_inner()) = Some(name.to_string());
                    crate::core::review::touch_session(self.vault().root(), Some(name)); // --- agent tooling ---
                }
                let requested = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
                let version = if SUPPORTED_VERSIONS.contains(&requested) { requested } else { SUPPORTED_VERSIONS[0] };
                result(
                    id,
                    json!({
                        "protocolVersion": version,
                        "capabilities": {
                            "tools": { "listChanged": false },
                            "prompts": { "listChanged": false }, // --- content ---
                            "resources": { "subscribe": false, "listChanged": true }
                        },
                        "serverInfo": { "name": SERVER_NAME, "title": "UnboundSlate", "version": env!("CARGO_PKG_VERSION") },
                        "instructions": INSTRUCTIONS
                    }),
                )
            }
            "ping" => result(id, json!({})),
            "tools/list" => {
                let mut defs = tools::definitions();
                if self.read_only_for(auth) {
                    if let Some(list) = defs.as_array_mut() {
                        list.retain(|t| {
                            let n = t["name"].as_str().unwrap_or("");
                            !tools::WRITE_TOOLS.contains(&n) && !tools::READ_ONLY_HIDDEN.contains(&n) // --- data safety ---
                        });
                    }
                }
                result(id, json!({ "tools": defs }))
            }
            "tools/call" => {
                let Some(name) = params.get("name").and_then(Value::as_str) else {
                    return error(id, INVALID_PARAMS, "tools/call requires `name`");
                };
                let arguments = params.get("arguments").cloned().unwrap_or(Value::Null);
                // --- agent tooling --- scoped tokens, compact text
                let agent = self.agent();
                let agent_name = match (auth.and_then(|a| a.name.as_deref()), agent.as_deref()) {
                    (Some(t), Some(a)) => Some(format!("{a} ({t})")),
                    (Some(t), None) => Some(t.to_string()),
                    (None, a) => a.map(str::to_string),
                };
                let scope = auth.and_then(|a| a.scope.as_ref()).or(self.scope.as_ref());
                let ctx = tools::CallContext { read_only: self.read_only_for(auth), agent: agent_name.as_deref(), scope };
                match tools::call_ctx(&self.vault(), name, &arguments, &ctx) {
                    Ok(value) => {
                        let text = serde_json::to_string(&value).unwrap_or_default();
                        result(
                            id,
                            json!({
                                "content": [{ "type": "text", "text": text }],
                                "structuredContent": value,
                                "isError": false
                            }),
                        )
                    }
                    Err(ToolError::UnknownTool(t)) => error(id, INVALID_PARAMS, format!("unknown tool `{t}`")),
                    Err(ToolError::InvalidArguments(m)) => result(
                        id,
                        json!({ "content": [{ "type": "text", "text": format!("Invalid arguments: {m}") }], "isError": true }),
                    ),
                    Err(ToolError::Failed(m)) => {
                        result(id, json!({ "content": [{ "type": "text", "text": m }], "isError": true }))
                    }
                }
            }
            "resources/list" => self.resources_list(id, params),
            "resources/templates/list" => result(
                id,
                json!({ "resourceTemplates": [
                    { "uriTemplate": "slate://node/{id}", "name": "node", "title": "Node (Markdown)", "mimeType": "text/markdown",
                      "description": "Raw Markdown (frontmatter + body) of a note or task" },
                    { "uriTemplate": "slate://canvas/{id}/mermaid", "name": "canvas-mermaid", "title": "Canvas as Mermaid", "mimeType": "text/vnd.mermaid" },
                    { "uriTemplate": "slate://canvas/{id}/topology", "name": "canvas-topology", "title": "Canvas topology", "mimeType": "application/json" },
                    { "uriTemplate": "slate://canvas/{id}/markdown", "name": "canvas-markdown", "title": "Canvas described in Markdown", "mimeType": "text/markdown" },
                    { "uriTemplate": "slate://canvas/{id}/summary", "name": "canvas-summary", "title": "Canvas summary (local, extractive)", "mimeType": "text/markdown" }
                ]}),
            ),
            "resources/read" => {
                let Some(uri) = params.get("uri").and_then(Value::as_str) else {
                    return error(id, INVALID_PARAMS, "resources/read requires `uri`");
                };
                match self.read_resource(uri) {
                    Ok(contents) => result(id, json!({ "contents": [contents] })),
                    Err(m) => error(id, RESOURCE_NOT_FOUND, m),
                }
            }
            // --- content --- the summarize_board prompt
            "prompts/list" => result(id, json!({ "prompts": super::board_tools::prompts() })),
            "prompts/get" => {
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                match super::board_tools::get_prompt(&self.vault(), name, params.get("arguments").unwrap_or(&Value::Null)) {
                    Ok(v) => result(id, v),
                    Err(m) => error(id, INVALID_PARAMS, m),
                }
            }
            "logging/setLevel" => result(id, json!({})),
            other => error(id, METHOD_NOT_FOUND, format!("method `{other}` not found")),
        }
    }

    fn resources_list(&self, id: Value, params: &Value) -> Value {
        // --- agent tooling --- paginated (cursor = offset), RESOURCE_PAGE per page
        let offset: usize = params.get("cursor").and_then(Value::as_str).and_then(|c| c.parse().ok()).unwrap_or(0);
        let nodes = self
            .vault()
            .index
            // --- performance --- only this page from the index (no 10,000 cap)
            .list(&NodeFilter { limit: Some(RESOURCE_PAGE + 1), offset: Some(offset), ..Default::default() })
            .unwrap_or_default();
        let more = nodes.len() > RESOURCE_PAGE;
        let mut resources = Vec::new();
        if offset == 0 {
            resources.push(json!({
                "uri": "slate://schema",
                "name": "schema",
                "title": "Vault conventions (frontmatter, body syntax, canvas, writing)",
                "mimeType": "application/json"
            }));
        }
        for n in nodes.into_iter().take(RESOURCE_PAGE) {
            match n.kind.as_str() {
                "markdown" => resources.push(json!({
                    "uri": format!("slate://node/{}", n.id),
                    "name": n.path,
                    "mimeType": "text/markdown"
                })),
                "canvas" => resources.push(json!({
                    "uri": format!("slate://canvas/{}/mermaid", n.id),
                    "name": n.path,
                    "title": format!("{} (Mermaid)", n.title),
                    "mimeType": "text/vnd.mermaid"
                })),
                _ => {}
            }
        }
        let mut body = json!({ "resources": resources });
        if more {
            body["nextCursor"] = json!((offset + RESOURCE_PAGE).to_string());
        }
        result(id, body)
    }

    fn read_resource(&self, uri: &str) -> Result<Value, String> {
        let rest = uri.strip_prefix("slate://").ok_or_else(|| format!("unsupported URI `{uri}`"))?;
        if rest == "schema" {
            let schema = self.vault().schema().map_err(|e| e.to_string())?;
            return Ok(json!({ "uri": uri, "mimeType": "application/json", "text": serde_json::to_string_pretty(&schema).unwrap_or_default() }));
        }
        if let Some(node_id) = rest.strip_prefix("node/") {
            let vault = self.vault();
            let summary = vault
                .index
                .get_summary(node_id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("resource `{uri}` not found"))?;
            let text = std::fs::read_to_string(vault.abs_path(&summary.path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            return Ok(json!({ "uri": uri, "mimeType": "text/markdown", "text": text }));
        }
        if let Some(canvas) = rest.strip_prefix("canvas/") {
            let (canvas_id, view) = canvas.rsplit_once('/').unwrap_or((canvas, "topology"));
            let (_, topo) = self.vault().canvas_topology(canvas_id).map_err(|e| e.to_string())?;
            return Ok(match view {
                "mermaid" => json!({ "uri": uri, "mimeType": "text/vnd.mermaid", "text": topo.mermaid }),
                "markdown" => json!({ "uri": uri, "mimeType": "text/markdown", "text": topo.markdown }),
                // --- content --- the local extractive summary
                "summary" => json!({ "uri": uri, "mimeType": "text/markdown", "text": self.vault().board_summary(canvas_id).map_err(|e| e.to_string())? }),
                _ => json!({ "uri": uri, "mimeType": "application/json", "text": serde_json::to_string_pretty(&topo).unwrap_or_default() }),
            });
        }
        Err(format!("resource `{uri}` not found"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server() -> (tempfile::TempDir, McpServer) {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        vault.full_scan().unwrap();
        (dir, McpServer::new(vault, false))
    }

    fn call(s: &McpServer, method: &str, params: Value) -> Value {
        s.handle_value(json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params})).unwrap()
    }

    fn tool(s: &McpServer, name: &str, args: Value) -> Value {
        let r = call(s, "tools/call", json!({"name": name, "arguments": args}));
        assert_eq!(r["result"]["isError"], false, "{name} failed: {r}");
        r["result"]["structuredContent"].clone()
    }

    #[test]
    fn initialize_negotiates_version() {
        let (_d, s) = server();
        let r = call(&s, "initialize", json!({"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}));
        assert_eq!(r["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(r["result"]["serverInfo"]["name"], "unboundslate");
        let r = call(&s, "initialize", json!({"protocolVersion": "1999-01-01"}));
        assert_eq!(r["result"]["protocolVersion"], SUPPORTED_VERSIONS[0]);
        assert!(s.handle_value(json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).is_none());
    }

    #[test]
    fn errors_follow_json_rpc() {
        let (_d, s) = server();
        let parse: Value = serde_json::from_str(&s.handle_text("{not json").unwrap()).unwrap();
        assert_eq!(parse["error"]["code"], PARSE_ERROR);
        assert_eq!(call(&s, "nope", json!({}))["error"]["code"], METHOD_NOT_FOUND);
        assert_eq!(call(&s, "tools/call", json!({"name": "nope"}))["error"]["code"], INVALID_PARAMS);
        let bad = call(&s, "tools/call", json!({"name": "search_nodes", "arguments": {}}));
        assert_eq!(bad["result"]["isError"], true);
        let batch = s.handle_value(json!([{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","method":"notifications/x"}])).unwrap();
        assert_eq!(batch.as_array().unwrap().len(), 1);
    }

    #[test]
    fn tools_list_contains_required_tools() {
        let (_d, s) = server();
        let r = call(&s, "tools/list", json!({}));
        let names: Vec<&str> = r["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        for required in ["search_nodes", "get_node_context", "get_canvas_topology", "get_pdf_highlights", "upsert_task", "list_client_priorities"] {
            assert!(names.contains(&required), "missing {required}");
        }
        let ro = McpServer::new(s.vault(), true);
        let r = call(&ro, "tools/list", json!({}));
        assert!(!r["result"]["tools"].as_array().unwrap().iter().any(|t| t["name"] == "upsert_task"));
        let denied = call(&ro, "tools/call", json!({"name": "upsert_task", "arguments": {"title": "x"}}));
        assert_eq!(denied["result"]["isError"], true);
    }

    #[test]
    fn tool_responses_on_demo_vault() {
        let (dir, s) = server();
        let hits = tool(&s, "search_nodes", json!({"query": "webhook pipeline", "limit": 5}));
        assert!(hits["count"].as_u64().unwrap() > 0);
        let first_id = hits["results"][0]["id"].as_str().unwrap().to_string();

        let ctx = tool(&s, "get_node_context", json!({"ref": first_id}));
        assert!(ctx["body"].is_string());
        assert!(ctx["backlinks"]["items"].is_array());

        let canvases = tool(&s, "get_canvas_topology", json!({}));
        let canvas_id = canvases["canvases"][0]["id"].as_str().unwrap().to_string();
        let topo = tool(&s, "get_canvas_topology", json!({"ref": canvas_id, "format": "mermaid"}));
        assert!(topo["mermaid"].as_str().unwrap().starts_with("flowchart LR"));

        let hl = tool(&s, "get_pdf_highlights", json!({"asset": "assets/acme-rfp.pdf"}));
        assert!(!hl["assets"][0]["highlights"].as_array().unwrap().is_empty());
        assert!(hl["assets"][0]["markdown"].as_str().unwrap().contains("### Page 1"));

        let prio = tool(&s, "list_client_priorities", json!({}));
        assert!(prio["clients"].as_array().unwrap().len() >= 2);

        let created = tool(&s, "upsert_task", json!({"title": "Agent-created task", "client": "Acme Corp", "priority_score": 70, "tags": ["agent"]}));
        assert_eq!(created["created"], true);
        let path = created["task"]["path"].as_str().unwrap();
        assert!(dir.path().join(path).exists());
        let id = created["task"]["id"].as_str().unwrap();
        let updated = tool(&s, "upsert_task", json!({"id": id, "status": "done"}));
        assert_eq!(updated["task"]["status"], "done");

        let dry = tool(&s, "quick_capture", json!({"text": "Review SOW for Acme fri 1h p1", "dry_run": true}));
        assert_eq!(dry["created"], false);
        assert_eq!(dry["capture"]["client"], "Acme Corp");
        assert_eq!(dry["capture"]["duration_minutes"], 60);
        let cap = tool(&s, "quick_capture", json!({"text": "Review SOW for Acme fri 1h p1"}));
        assert!(dir.path().join(cap["task"]["path"].as_str().unwrap()).exists());

        let plan = tool(&s, "get_work_plan", json!({"client": "Acme Corp"}));
        assert!(plan["items"].as_array().unwrap().iter().all(|i| i["done"] == false));
        assert!(!plan["critical_path"].as_array().unwrap().is_empty());

        let overview = tool(&s, "get_vault_overview", json!({}));
        assert!(overview["stats"]["tasks"].as_u64().unwrap() >= 7);
    }

    #[test]
    fn agents_write_and_undo_over_mcp() {
        let (dir, s) = server();
        call(&s, "initialize", json!({"protocolVersion": "2025-06-18", "clientInfo": {"name": "test-agent", "version": "1"}}));
        let note = tool(&s, "write_note", json!({"title": "Hosting decision", "client": "Acme Corp", "append": "Frankfurt region.", "section": "Decision"}));
        assert_eq!(note["created"], true);
        let action = note["logged"]["id"].as_str().unwrap().to_string();
        let board = tool(&s, "edit_canvas", json!({"title": "Agent sketch", "ops": [
            {"op": "add", "id": "a", "text": "Ingest"}, {"op": "add", "id": "b", "text": "Store"},
            {"op": "connect", "from": "a", "to": "b", "label": "events"}
        ]}));
        assert!(board["topology"]["markdown"].as_str().unwrap().contains("events"));
        let link = tool(&s, "link_nodes", json!({"source": "Hosting decision", "target": "Architecture Workshop", "relation": "related"}));
        assert!(link["logged"]["id"].is_string());
        let activity = tool(&s, "get_agent_activity", json!({}));
        let actions = activity["actions"].as_array().unwrap();
        assert_eq!(actions.len(), 3);
        assert_eq!(actions[2]["agent"], "test-agent");
        // The note was linked after it was created: undoing the creation now needs force.
        let refused = call(&s, "tools/call", json!({"name": "undo_agent_change", "arguments": {"id": action}}));
        assert_eq!(refused["result"]["isError"], true);
        tool(&s, "undo_agent_change", json!({"id": actions[0]["id"]}));
        tool(&s, "undo_agent_change", json!({"id": action}));
        assert!(!dir.path().join(note["path"].as_str().unwrap()).exists());
        let schema = tool(&s, "get_schema", json!({}));
        assert!(schema["writing"]["tools"].as_array().unwrap().iter().any(|t| t == "edit_canvas"));
        let ro = McpServer::new(s.vault(), true);
        let denied = call(&ro, "tools/call", json!({"name": "write_note", "arguments": {"title": "x"}}));
        assert_eq!(denied["result"]["isError"], true);
    }

    #[test]
    fn resources_can_be_listed_and_read() {
        let (_d, s) = server();
        let list = call(&s, "resources/list", json!({}));
        let resources = list["result"]["resources"].as_array().unwrap();
        let schema = call(&s, "resources/read", json!({"uri": "slate://schema"}));
        assert!(schema["result"]["contents"][0]["text"].as_str().unwrap().contains("frontmatter"));
        let node_uri = resources.iter().find(|r| r["mimeType"] == "text/markdown").unwrap()["uri"].as_str().unwrap();
        let read = call(&s, "resources/read", json!({"uri": node_uri}));
        assert!(read["result"]["contents"][0]["text"].as_str().unwrap().starts_with("---\n"));
        let mermaid_uri = resources.iter().find(|r| r["mimeType"] == "text/vnd.mermaid").unwrap()["uri"].as_str().unwrap();
        let m = call(&s, "resources/read", json!({"uri": mermaid_uri}));
        assert!(m["result"]["contents"][0]["text"].as_str().unwrap().starts_with("flowchart"));
        assert_eq!(call(&s, "resources/read", json!({"uri": "slate://node/missing"}))["error"]["code"], RESOURCE_NOT_FOUND);
    }
}
