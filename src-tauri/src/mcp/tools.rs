//! MCP tool definitions and handlers. The REST API calls the same handlers,
//! so agents get identical answers over stdio, HTTP and SSE.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::core::index::{NodeFilter, SearchMode};
use crate::core::priority;
use crate::core::vault::{TaskInput, Vault};
use crate::core::CoreError;

#[derive(Debug)]
pub enum ToolError {
    /// The tool does not exist (JSON-RPC error).
    UnknownTool(String),
    /// Arguments do not match the schema (JSON-RPC invalid params).
    InvalidArguments(String),
    /// The tool ran and failed (returned as `isError: true` content).
    Failed(String),
}

impl From<CoreError> for ToolError {
    fn from(e: CoreError) -> Self {
        match e {
            CoreError::Invalid(m) | CoreError::InvalidFrontmatter(m) => ToolError::InvalidArguments(m),
            other => ToolError::Failed(other.to_string()),
        }
    }
}

fn args<T: for<'de> Deserialize<'de>>(value: &Value) -> Result<T, ToolError> {
    let v = if value.is_null() { json!({}) } else { value.clone() };
    serde_json::from_value(v).map_err(|e| ToolError::InvalidArguments(e.to_string()))
}

pub const WRITE_TOOLS: &[&str] = &["upsert_task", "quick_capture"];

/// Tool catalogue (`tools/list`).
pub fn definitions() -> Value {
    let filters = json!({
        "client": {"type": "string", "description": "Only nodes of this client (case-insensitive)."},
        "project": {"type": "string"},
        "type": {"type": "string", "description": "Node type: note, task, epic, story, meeting, client, canvas, pdf, ..."},
        "status": {"type": "string", "description": "e.g. todo, in_progress, review, done"},
        "tag": {"type": "string", "description": "Tag with or without leading #"}
    });
    let mut search_props = json!({
        "query": {"type": "string", "description": "Free text. Full-text uses prefix matching; semantic finds related wording."},
        "mode": {"type": "string", "enum": ["hybrid", "fulltext", "semantic"], "default": "hybrid"},
        "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 10}
    });
    search_props.as_object_mut().unwrap().extend(filters.as_object().unwrap().clone());

    json!([
        {
            "name": "search_nodes",
            "title": "Search the vault",
            "description": "Search notes, tasks, canvases and PDFs in the local UnboundSlate vault (SQLite FTS5 + local embeddings). Returns ids, paths, frontmatter fields and snippets. Use get_node_context with an id to read a node.",
            "inputSchema": {"type": "object", "properties": search_props, "required": ["query"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "get_node_context",
            "title": "Read a node with its context",
            "description": "Full context of one node: typed frontmatter, Markdown body, resolved ![[transclusions]], outgoing links, backlinks, unlinked mentions, open blockers, and for canvases the semantic topology. Accepts an id, a vault path, a file name or a title.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Node id, vault-relative path, file stem or title"}
            }, "required": ["ref"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "get_canvas_topology",
            "title": "Read a whiteboard as a graph",
            "description": "Semantic topology of a .canvas.json whiteboard: frames/clusters with their members, labelled nodes (live cards resolved to note titles), directed edges with labels, and a valid Mermaid flowchart. Omit `ref` to list all canvases.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Canvas id, path or title. Omit to list canvases."},
                "format": {"type": "string", "enum": ["json", "mermaid", "both"], "default": "both"}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "get_pdf_highlights",
            "title": "Read PDF / image highlights",
            "description": "Highlighted passages, margin notes and recognized handwriting from the non-destructive annotation layers of PDFs and images, grouped by page, plus the ready-to-use Markdown block. `asset` may be a vault path (assets/rfp.pdf) or a note that embeds the PDF; omit it for all annotated assets.",
            "inputSchema": {"type": "object", "properties": {
                "asset": {"type": "string"},
                "color": {"type": "string", "description": "Only highlights of this color (e.g. #F59E0B or amber)"}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "upsert_task",
            "title": "Create or update a task",
            "description": "Create a task node (Markdown file with typed frontmatter) or update an existing one by `id`. Only the given fields change. The file is written to the vault and re-indexed; Kanban, canvas cards and calendar views update immediately.",
            "inputSchema": {"type": "object", "properties": {
                "id": {"type": "string", "description": "Existing task id/path/title to update. Omit to create."},
                "title": {"type": "string"},
                "type": {"type": "string", "enum": ["initiative", "epic", "story", "task", "subtask", "bug"], "default": "task"},
                "client": {"type": "string"},
                "project": {"type": "string"},
                "status": {"type": "string", "description": "e.g. backlog, todo, in_progress, review, done"},
                "priority_score": {"type": "number", "minimum": 0, "maximum": 100},
                "due_date": {"type": "string", "description": "YYYY-MM-DD or YYYY-MM-DDTHH:MM (empty string clears)"},
                "start_date": {"type": "string", "description": "Planned start, YYYY-MM-DD (empty string clears)"},
                "duration_minutes": {"type": "integer", "minimum": 0},
                "github_issue_url": {"type": "string"},
                "tags": {"type": "array", "items": {"type": "string"}},
                "relations": {"type": "array", "items": {"type": "object", "properties": {
                    "type": {"type": "string", "description": "blocks, blocked_by, parent (hierarchy for the outline and Gantt roll-ups), related"},
                    "target": {"type": "string"}
                }, "required": ["type", "target"]}},
                "body": {"type": "string", "description": "Replaces the Markdown body"},
                "append": {"type": "string", "description": "Appended to the Markdown body"},
                "folder": {"type": "string", "description": "Vault folder for new tasks"}
            }},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "list_client_priorities",
            "title": "Cross-client priorities",
            "description": "Open tasks grouped by client and ranked by the weighted priority engine (manual priority_score, client tier, deadline proximity, unblocking leverage, blocked penalty), with the score breakdown per task.",
            "inputSchema": {"type": "object", "properties": {
                "client": {"type": "string", "description": "Focus on one client"},
                "limit_per_client": {"type": "integer", "minimum": 1, "maximum": 100, "default": 10}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "quick_capture",
            "title": "Capture a task from a sentence",
            "description": "Turn one natural-language sentence into a task, like the app's ⌥Space window: dates (today, tomorrow 10:00, fri, next week, in 3 days, 3 Dec, 2.1., 2026-12-24), durations (90m, 1.5h), client (known name, `for X`, `@X`), priority (p1/!high, p2/!, p3/!low) and #tags. With dry_run it only returns the parsed result and warnings.",
            "inputSchema": {"type": "object", "properties": {
                "text": {"type": "string", "description": "e.g. \"Draft offer for Acme fri 2h p1 #sales\""},
                "client": {"type": "string", "description": "Client to use when the sentence names none"},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["text"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "get_work_plan",
            "title": "Work plan with critical path",
            "description": "All tasks, stories and epics with hierarchy (parent), dependencies (blocked_by / blocks as ids), priority score, and a critical-path schedule per open task (start, end, slack in days, critical, late). Use it to answer what is late, what blocks a deadline, or what to do next.",
            "inputSchema": {"type": "object", "properties": {
                "client": {"type": "string", "description": "Focus on one client"},
                "include_done": {"type": "boolean", "default": false}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "get_vault_overview",
            "title": "Vault overview",
            "description": "Counts of notes, tasks, canvases and links, the list of clients with open task counts, and the vault location. A good first call.",
            "inputSchema": {"type": "object", "properties": {}},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }
    ])
}

#[derive(Deserialize)]
struct CaptureArgs {
    text: String,
    client: Option<String>,
    dry_run: Option<bool>,
}

#[derive(Deserialize)]
struct WorkPlanArgs {
    client: Option<String>,
    include_done: Option<bool>,
}

#[derive(Deserialize)]
struct SearchArgs {
    query: String,
    #[serde(default)]
    mode: Option<SearchMode>,
    #[serde(default)]
    limit: Option<usize>,
    client: Option<String>,
    project: Option<String>,
    #[serde(rename = "type")]
    node_type: Option<String>,
    status: Option<String>,
    tag: Option<String>,
}

#[derive(Deserialize)]
struct RefArgs {
    #[serde(alias = "id", alias = "path")]
    r#ref: String,
}

#[derive(Deserialize)]
struct CanvasArgs {
    #[serde(default, alias = "id", alias = "path")]
    r#ref: Option<String>,
    #[serde(default)]
    format: Option<String>,
}

#[derive(Deserialize)]
struct HighlightArgs {
    #[serde(default)]
    asset: Option<String>,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Deserialize)]
struct PriorityArgs {
    #[serde(default)]
    client: Option<String>,
    #[serde(default)]
    limit_per_client: Option<usize>,
}

#[derive(Deserialize)]
struct UpsertArgs {
    #[serde(flatten)]
    input: TaskInput,
    #[serde(rename = "type", default)]
    kind: Option<String>,
}

/// Execute a tool and return its structured result.
pub fn call(vault: &Vault, name: &str, arguments: &Value, read_only: bool) -> Result<Value, ToolError> {
    if read_only && WRITE_TOOLS.contains(&name) {
        return Err(ToolError::Failed(format!("`{name}` is disabled: the server runs in read-only mode")));
    }
    match name {
        "search_nodes" => {
            let a: SearchArgs = args(arguments)?;
            let filter = NodeFilter {
                client: a.client,
                project: a.project,
                node_type: a.node_type,
                status: a.status,
                tag: a.tag,
                kind: None,
                limit: Some(a.limit.unwrap_or(10).clamp(1, 100)),
            };
            let hits = vault.index.search(&a.query, &filter, a.mode.unwrap_or_default())?;
            Ok(json!({ "query": a.query, "count": hits.len(), "results": hits }))
        }
        "get_node_context" => {
            let a: RefArgs = args(arguments)?;
            Ok(serde_json::to_value(vault.node_context(&a.r#ref)?).map_err(|e| ToolError::Failed(e.to_string()))?)
        }
        "get_canvas_topology" => {
            let a: CanvasArgs = args(arguments)?;
            let Some(reference) = a.r#ref.filter(|r| !r.trim().is_empty()) else {
                let canvases = vault.list_canvases()?;
                return Ok(json!({ "canvases": canvases }));
            };
            let (node, topo) = vault.canvas_topology(&reference)?;
            match a.format.as_deref().unwrap_or("both") {
                "mermaid" => Ok(json!({ "canvas": node, "mermaid": topo.mermaid })),
                "json" => {
                    let mut t = serde_json::to_value(&topo).map_err(|e| ToolError::Failed(e.to_string()))?;
                    t.as_object_mut().map(|o| o.remove("mermaid"));
                    Ok(json!({ "canvas": node, "topology": t }))
                }
                "both" => Ok(json!({ "canvas": node, "topology": topo })),
                other => Err(ToolError::InvalidArguments(format!("unknown format `{other}`"))),
            }
        }
        "get_pdf_highlights" => {
            let a: HighlightArgs = args(arguments)?;
            let mut reports = vault.pdf_highlights(a.asset.as_deref())?;
            if let Some(color) = a.color.as_deref().map(str::to_ascii_lowercase) {
                for r in &mut reports {
                    r.highlights.retain(|h| {
                        let c = h.color.as_deref().unwrap_or("#f59e0b").to_ascii_lowercase();
                        c == color || (color == "amber" && (c == "#f59e0b" || c == "yellow"))
                    });
                    r.markdown = crate::core::annotations::to_markdown(&r.highlights);
                }
            }
            Ok(json!({ "assets": reports }))
        }
        "upsert_task" => {
            let mut a: UpsertArgs = args(arguments)?;
            if a.input.node_type.is_none() {
                a.input.node_type = a.kind;
            }
            let created = a.input.id.is_none();
            let task = vault.upsert_task(a.input)?;
            Ok(json!({ "created": created, "task": task }))
        }
        "list_client_priorities" => {
            let a: PriorityArgs = args(arguments)?;
            let groups = priority::client_priorities(vault, a.client.as_deref(), a.limit_per_client.unwrap_or(10), None)?;
            Ok(json!({ "clients": groups }))
        }
        "quick_capture" => {
            let a: CaptureArgs = args(arguments)?;
            let now = chrono::Local::now().naive_local();
            if a.dry_run.unwrap_or(false) {
                let cap = vault.parse_capture(&a.text, a.client.as_deref(), now)?;
                return Ok(json!({ "created": false, "capture": cap }));
            }
            let (cap, task) = vault.capture_task(&a.text, a.client.as_deref(), now)?;
            Ok(json!({ "created": true, "capture": cap, "task": task }))
        }
        "get_work_plan" => {
            let a: WorkPlanArgs = args(arguments)?;
            let mut items = vault.work_items(a.client.as_deref(), None)?;
            if !a.include_done.unwrap_or(false) {
                items.retain(|i| !i.done);
            }
            let critical: Vec<&str> = items
                .iter()
                .filter(|i| i.schedule.as_ref().is_some_and(|s| s.critical))
                .map(|i| i.task.title.as_str())
                .collect();
            let late: Vec<&str> = items
                .iter()
                .filter(|i| i.schedule.as_ref().is_some_and(|s| s.late))
                .map(|i| i.task.title.as_str())
                .collect();
            Ok(json!({ "count": items.len(), "critical_path": critical, "late": late, "items": items }))
        }
        "get_vault_overview" => Ok(json!({
            "vault": vault.root().display().to_string(),
            "stats": vault.index.stats()?,
            "clients": vault.index.clients()?,
            "embedding_model": vault.index.embedder_name(),
        })),
        other => Err(ToolError::UnknownTool(other.to_string())),
    }
}
