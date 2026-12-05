//! MCP tool definitions and handlers. The REST API calls the same handlers,
//! so agents get identical answers over stdio, HTTP and SSE.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::core::agent::{AnnotateInput, CanvasEditInput, LinkInput, NoteInput};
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

pub const WRITE_TOOLS: &[&str] = &[
    "upsert_task", "quick_capture", "write_note", "link_nodes", "edit_canvas", "annotate_pdf", "undo_agent_change", "upsert_row", "create_from_template",
    // --- pages (Notion/OneNote) ---
    "move_note",
    // --- work (Trello/Jira) ---
    "upsert_automation",
    // --- sync ---
    "resolve_conflict",
    // --- calendar ---
    "schedule_task",
    // --- agent tooling ---
    "undo_agent_session",
    // --- history ---
    "restore_version", "add_comment", "resolve_comment",
    // --- content ---
    // --- guided workshop --- opt-in proposal inbox
    // --- vault continuity --- stage note and task changes for review
    "propose_note",
    "propose_workshop",
    "cluster_board",
    "board_to_notes",
];

// --- data safety ---
/// Tools that are not writes but are off in read-only mode too
/// (`import_preview` reads files the agent names).
pub const READ_ONLY_HIDDEN: &[&str] = &["import_preview"];

// --- data safety ---
/// Accepted spellings that are not in the schemas.
const ALIASES: &[(&str, &[&str])] = &[
    ("get_node_context", &["id", "path"]),
    ("get_canvas_topology", &["id", "path"]),
    ("get_page_state", &["id", "path"]),
    ("move_note", &["id", "path"]),
    ("write_note", &["id"]),
    ("upsert_task", &["node_type", "gcal_event_id"]),
];

static ALLOWED: once_cell::sync::Lazy<std::collections::HashMap<String, Vec<String>>> = once_cell::sync::Lazy::new(|| {
    let mut map = std::collections::HashMap::new();
    for d in definitions().as_array().cloned().unwrap_or_default() {
        let name = d["name"].as_str().unwrap_or_default().to_string();
        let Some(props) = d["inputSchema"]["properties"].as_object() else { continue };
        let mut keys: Vec<String> = props.keys().cloned().collect();
        if let Some((_, extra)) = ALIASES.iter().find(|(n, _)| *n == name) {
            keys.extend(extra.iter().map(|s| s.to_string()));
        }
        map.insert(name, keys);
    }
    map
});

// --- data safety ---
/// Reject arguments a tool does not know (a misspelt `dry_run` used to be
/// ignored, and the write happened).
pub fn check_arguments(name: &str, arguments: &Value) -> Result<(), ToolError> {
    let Some(obj) = arguments.as_object() else { return Ok(()) };
    let Some(allowed) = ALLOWED.get(name) else { return Ok(()) };
    let unknown: Vec<&str> = obj.keys().map(String::as_str).filter(|k| !allowed.iter().any(|a| a == k)).collect();
    if unknown.is_empty() {
        return Ok(());
    }
    let mut known = allowed.clone();
    known.sort();
    Err(ToolError::InvalidArguments(format!(
        "unknown argument{} {} for `{name}`; nothing was done. Allowed: {}",
        if unknown.len() == 1 { "" } else { "s" },
        unknown.iter().map(|k| format!("`{k}`")).collect::<Vec<_>>().join(", "),
        known.join(", ")
    )))
}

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

    let mut defs = json!([
        {
            "name": "search_nodes",
            "title": "Search the vault",
            "description": "Search notes, tasks, canvases and PDFs in the local UnboundSlate vault. Hybrid mode fuses SQLite FTS5 full-text with semantic search over passages (a local multilingual model when installed, else word hashing; see get_vault_overview.embedding_model). Semantic hits carry the best-matching passage as snippet. Returns ids, paths, frontmatter fields and snippets. Use get_node_context with an id to read a node.",
            "inputSchema": {"type": "object", "properties": search_props, "required": ["query"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "get_node_context",
            "title": "Read a node with its context",
            "description": "Full context of one node: typed frontmatter, Markdown body, resolved ![[transclusions]], outgoing links, backlinks, unlinked mentions, open blockers, and for canvases the semantic topology. With include_related also notes related by meaning (semantic, not yet linked). Accepts an id, a vault path, a file name or a title.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Node id, vault-relative path, file stem or title"},
                "include_related": {"type": "boolean", "default": false, "description": "Also return `related`: up to 6 notes about the same thing that are not linked yet (a semantic search, slower)"}
            }, "required": ["ref"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "get_canvas_topology",
            "title": "Read a whiteboard as a graph",
            "description": "Read a .canvas.json whiteboard. `markdown` (best for reasoning) describes it in reading order: frames with their position and items, tables as Markdown tables, icons, images, process charts as numbered flows with their branches (shape roles: start/end, decision, data store, ...), every connection with label and style, and votes. `json` is the semantic graph (clusters, nodes with role, bounds and table cells, edges incl. drawn arrows); `mermaid` a valid flowchart. Omit `ref` to list all canvases.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Canvas id, path or title. Omit to list canvases."},
                "format": {"type": "string", "enum": ["markdown", "json", "mermaid", "both"], "default": "both"}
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
                "folder": {"type": "string", "description": "Vault folder for new tasks"},
                // --- work (Trello/Jira) ---
                "story_points": {"type": "number", "minimum": -1, "maximum": 1000, "description": "Story points; -1 clears them"},
                "repeat": {"type": "string", "description": "Recurrence: every 2 weeks, every monday, every mon, thu, monthly on 1, yearly, after completion 3 days (empty string clears). When the task is set to done the next occurrence is created."},
                "dry_run": {"type": "boolean", "default": false, "description": "Return what would change without writing"}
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
        // --- work planning --- same cycle ledger and dependency evidence as the desktop
        {
            "name": "get_cycle_plan",
            "title": "Explain cycle commitments",
            "description": "Open commitments, direct dependency graph and affected milestones by stable task IDs and paths. Includes working hours, union of busy time, credited task reservations, missing estimates and the cycle balance in minutes. With client, calendar files and other clients’ task details are private. To propose moving a task, preview write_note with its ref, fields.cycle and dry_run, then apply after review and use undo_agent_change.",
            "inputSchema": {"type":"object","properties":{"cycle":{"type":"string","description":"Vault-relative cycle note path, e.g. cycles/2026-11-30.md"},"client":{"type":"string"}},"required":["cycle"]},
            "annotations":{"readOnlyHint":true,"openWorldHint":false}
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
            "name": "get_schema",
            "title": "Vault conventions",
            "description": "Machine-readable description of this vault: frontmatter fields with types and allowed values, the clients, statuses and tags in use, body syntax (links, transclusion, block ids, callouts), canvas node types and colours, folder conventions, and how writing, dry runs and undo work. Read it before writing.",
            "inputSchema": {"type": "object", "properties": {}},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "write_note",
            "title": "Create or edit a note",
            "description": "Create a note (meeting, decision, spec, ...) or edit an existing one: frontmatter fields, the whole body, appending at the end or into a section (created when missing), or replacing one section. Only what you pass changes. Logged and undoable; dry_run returns the diff without writing. Use upsert_task for tasks.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Existing note (id, path, file name or title). Omit to create."},
                "title": {"type": "string", "description": "Required to create; renames otherwise"},
                "type": {"type": "string", "description": "note (default), meeting, client, project, ... (see get_schema)"},
                "folder": {"type": "string", "description": "Folder for a new note. Default: clients/<client>/ (meetings: clients/<client>/meetings/) or notes/"},
                "client": {"type": "string", "description": "Empty string clears"},
                "project": {"type": "string"},
                "status": {"type": "string"},
                "tags": {"type": "array", "items": {"type": "string"}},
                "fields": {"type": "object", "description": "Further frontmatter keys. Typed keys (due_date, priority_score, relations, ...) are validated; null removes a key; id cannot change."},
                "body": {"type": "string", "description": "Replaces the whole Markdown body"},
                "append": {"type": "string", "description": "Markdown appended at the end, or at the end of `section`"},
                "section": {"type": "string", "description": "Heading text to append into (## heading is created when missing)"},
                "replace_section": {"type": "string", "description": "Replaces the content under `section`"},
                "dry_run": {"type": "boolean", "default": false}
            }},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "link_nodes",
            "title": "Link two nodes",
            "description": "Connect two notes or tasks: a typed frontmatter relation (blocks, blocked_by, parent, related; `remove` deletes one), a [[link]] under the source's \"Related\" section (`link`), or turn the first plain mention of the target's title in the source into a link (`mention`, see unlinked_mentions in get_node_context). Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "source": {"type": "string", "description": "Node that gets the relation or link"},
                "target": {"type": "string"},
                "relation": {"type": "string", "enum": ["blocks", "blocked_by", "parent", "related", "link", "mention"], "default": "related"},
                "remove": {"type": "boolean", "default": false},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["source", "target"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "edit_canvas",
            "title": "Edit a whiteboard",
            "description": "Change a .canvas.json whiteboard with a list of operations, applied in order: add (sticky, text, frame, shape, card for a live task/note, file for a note section, link), connect (directed, optional label), update (text, colour, move into a frame, position, size), remove, and the Mural ops comment (on an item, a connector or the board; reply_to for replies), resolve_comment, react (+1, check, question, important), group / ungroup (without a frame) and rotate (degrees). Without coordinates new nodes are placed in the named frame or next to the board. Nodes are addressed by id, by your own `id` from an earlier op, or by their exact text / frame name. Omit `canvas` and give `title` to create a board. Returns the new topology and Mermaid. Logged and undoable; dry_run previews.",
            "inputSchema": {"type": "object", "properties": {
                "canvas": {"type": "string", "description": "Board id, path or title"},
                "title": {"type": "string", "description": "Create a new board with this title"},
                "client": {"type": "string", "description": "Client of a new board"},
                "ops": {"type": "array", "items": {"type": "object", "properties": {
                    "op": {"type": "string", "enum": ["add", "connect", "update", "remove", "comment", "resolve_comment", "react", "group", "ungroup", "rotate"]},
                    "id": {"type": "string", "description": "add/connect: your id for later ops"},
                    "type": {"type": "string", "enum": ["sticky", "text", "frame", "shape", "card", "file", "link"], "description": "add: default sticky"},
                    "text": {"type": "string"},
                    "label": {"type": "string", "description": "frame name, link label or (connect) edge label"},
                    "color": {"type": "string", "description": "red, orange, amber, green, blue, purple, 1-6 or #hex"},
                    "shape": {"type": "string", "enum": ["rect", "database", "decision", "actor", "service", "circle"]},
                    "node": {"type": "string", "description": "add card: the task or note"},
                    "file": {"type": "string", "description": "add file: the note"},
                    "subpath": {"type": "string", "description": "add file: #Heading or #^block-id"},
                    "url": {"type": "string"},
                    "frame": {"type": "string", "description": "add/update: frame to put the node in"},
                    "from": {"type": "string"}, "to": {"type": "string"},
                    "target": {"type": "string", "description": "update/remove: the node or connector"},
                    "x": {"type": "number"}, "y": {"type": "number"}, "width": {"type": "number"}, "height": {"type": "number"},
                    // --- canvas (Mural) ---
                    "reply_to": {"type": "string", "description": "comment: id of the thread to reply to"},
                    "comment": {"type": "string", "description": "resolve_comment: the thread id"},
                    "resolved": {"type": "boolean", "description": "resolve_comment: false opens it again"},
                    "author": {"type": "string", "description": "comment / react: who (default Agent)"},
                    "reaction": {"type": "string", "enum": ["+1", "check", "question", "important"]},
                    "remove": {"type": "boolean", "description": "react: take the reaction back"},
                    "targets": {"type": "array", "items": {"type": "string"}, "description": "group: the nodes"},
                    "degrees": {"type": "number", "description": "rotate: clockwise"}
                }, "required": ["op"]}},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["ops"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": true, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "annotate_pdf",
            "title": "Highlight a PDF passage",
            "description": "Highlight a passage of a PDF in the vault, optionally with a comment, on the non-destructive annotation layer (the PDF is not changed). The passage must appear in the PDF text; the page is found automatically. Notes that embed the PDF get their Extracted Highlights section updated. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "asset": {"type": "string", "description": "PDF path, title or id"},
                "quote": {"type": "string", "description": "Exact passage (whitespace and case are ignored)"},
                "page": {"type": "integer", "minimum": 1},
                "note": {"type": "string"},
                "color": {"type": "string", "default": "#F5A524"},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["asset", "quote"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "query_database",
            "title": "Read a database",
            "description": "Read a database (Notion-style: a `type: database` note whose rows are notes). Without `database` lists all databases. Returns the schema (properties with type, options, formulas), the rows with every value (formulas and rollups computed, checklist progress), board groups for board views, and the view as a Markdown table. `view` picks a saved view; `filter` adds conditions [{key, op: eq|ne|contains|gt|gte|lt|lte|empty|not_empty, value}].",
            "inputSchema": {"type": "object", "properties": {
                "database": {"type": "string", "description": "Database note (id, title or path)"},
                "view": {"type": "string"},
                "filter": {"type": "array", "items": {"type": "object", "properties": {"key": {"type": "string"}, "op": {"type": "string"}, "value": {}}, "required": ["key", "op"]}},
                "limit": {"type": "integer", "minimum": 1, "maximum": 1000, "default": 200}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "upsert_row",
            "title": "Add or update a database row",
            "description": "Add a row to a database (a new note in its folder) or update values of an existing row (`row`: id, title or path). Values are keyed by property key or name and coerced to the property type (numbers, dates YYYY-MM-DD, lists for multi_select and relation); formulas and rollups are computed and cannot be set. Change the schema or views with write_note `fields` (properties, views, source) on the database note. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "database": {"type": "string"},
                "row": {"type": "string", "description": "Existing row to update; omit to add one"},
                "title": {"type": "string", "description": "Title of a new row (or a new title)"},
                "values": {"type": "object"},
                "dry_run": {"type": "boolean", "default": false, "description": "Return what would change without writing"}
            }, "required": ["database"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "create_from_template",
            "title": "New page from a template",
            "description": "Create a page from a template (a note with type: template; omit `template` to list them). Placeholders {{title}}, {{date}}, {{time}}, {{weekday}}, {{tomorrow}}, {{week}}, {{client}}, {{client_slug}}, {{assignee}} are filled in; the template decides the type and folder of the page. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "template": {"type": "string"},
                "title": {"type": "string"},
                "client": {"type": "string"},
                "assignee": {"type": "string"},
                "dry_run": {"type": "boolean", "default": false, "description": "Return what would change without writing"}
            }},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "get_agent_activity",
            "title": "What agents changed",
            "description": "The log of changes agents made in this vault (newest first): tool, agent, summary, files created/modified/removed, and whether each change can still be undone (false when it was undone or a file was edited since).",
            "inputSchema": {"type": "object", "properties": {
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 20}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "undo_agent_change",
            "title": "Undo an agent change",
            "description": "Revert one logged agent change: files are put back as they were, created files move to the vault trash. Refused when a file was edited since, unless force is true: then only this action's own lines are reverted and later edits are kept; when they overlap, the file goes back to before the action and later actions on it become superseded (no longer undoable).",
            "inputSchema": {"type": "object", "properties": {
                "id": {"type": "string", "description": "Action id from get_agent_activity or a write tool's `logged` field"},
                "force": {"type": "boolean", "default": false},
                "dry_run": {"type": "boolean", "default": false, "description": "Return what would change without writing"}
            }, "required": ["id"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": true, "idempotentHint": false, "openWorldHint": false}
        },
        {
            "name": "get_vault_overview",
            "title": "Vault overview",
            "description": "Counts of notes, tasks, canvases and links, the list of clients with open task counts, the vault location, and index_problems: files that could not be read as they are (unreadable frontmatter, non-UTF-8 text, skipped symlinks). Such files are still indexed where possible and are never rewritten to fix them. git_sync: whether the vault folder is a Git repository synced with GitHub by the app (remote, last sync, ahead/behind, uncommitted files, open conflict copies); read-only, agents never need to commit. A good first call.",
            "inputSchema": {"type": "object", "properties": {}},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        // --- pages (Notion/OneNote) ---
        {
            "name": "get_page_state",
            "title": "Page state",
            "description": "For one page: the database it is a row of (schema, the row's values with formulas and rollups computed; null when none) and the list items folded in the editor (fold keys: an item's first line, `#n` for the n-th repeat). Folding is view state kept in .unboundslate/folds.json; the Markdown always has every item.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Page id, title or path"}
            }, "required": ["ref"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "move_note",
            "title": "Move a page to another section",
            "description": "Move a page into another folder (a notebook section: top-level folders are notebooks, their subfolders sections). The id and file name stay; links by path ([[folder/page]], [text](../page.md)) and canvas file cards are rewritten, links by title need no change. The old file goes to the vault trash. Logged and undoable.",
            "inputSchema": {"type": "object", "properties": {
                "ref": {"type": "string", "description": "Page id, title or path"},
                "folder": {"type": "string", "description": "Vault-relative folder, e.g. clients/acme-corp/meetings"},
                "dry_run": {"type": "boolean", "default": false}
            }, "required": ["ref", "folder"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}
        },
        // --- work (Trello/Jira) ---
        {
            "name": "list_automations",
            "title": "List automation rules",
            "description": "The no-code automation rules of this vault (.unboundslate/automations.json): trigger (status_changed {to?}, task_created, due_passed, pr_merged, issue_closed), conditions (client, tag, type) and actions, plus the most recent rule runs with their agent-log ids (undo them with undo_agent_change).",
            "inputSchema": {"type": "object", "properties": {
                "runs": {"type": "integer", "minimum": 0, "maximum": 100, "default": 10, "description": "How many recent runs to include"}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "upsert_automation",
            "title": "Create, change or delete an automation rule",
            "description": "Create a rule (omit id), replace one (same id) or delete it (remove: true). Rules run when a work item changes: e.g. {name: \"Merged means done\", trigger: {kind: \"pr_merged\"}, actions: [{kind: \"set_status\", value: \"done\"}]}. Actions: set_status {value}, set_field {field, value}, add_tag {value}, move_to_folder {folder}, create_from_template {template, title? with {{task}}}, append_checklist {text}. Every rule run is logged as agent \"Automation: <name>\" and undoable. This change is logged and undoable too.",
            "inputSchema": {"type": "object", "properties": {
                "id": {"type": "string"},
                "name": {"type": "string"},
                "enabled": {"type": "boolean", "default": true},
                "trigger": {"type": "object", "properties": {
                    "kind": {"type": "string", "enum": ["status_changed", "task_created", "due_passed", "pr_merged", "issue_closed"]},
                    "to": {"type": "string", "description": "status_changed only: the new status"}
                }, "required": ["kind"]},
                "conditions": {"type": "object", "properties": {
                    "client": {"type": "string"}, "tag": {"type": "string"}, "type": {"type": "string"}
                }},
                "actions": {"type": "array", "items": {"type": "object", "properties": {
                    "kind": {"type": "string", "enum": ["set_status", "set_field", "add_tag", "move_to_folder", "create_from_template", "append_checklist"]},
                    "value": {}, "field": {"type": "string"}, "folder": {"type": "string"}, "template": {"type": "string"}, "title": {"type": "string"}, "text": {"type": "string"}
                }, "required": ["kind"]}},
                "remove": {"type": "boolean", "default": false, "description": "Delete the rule with this id"},
                "dry_run": {"type": "boolean", "default": false, "description": "Return what would change without writing"}
            }},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        // --- sync ---
        {
            "name": "sync_status",
            "title": "Multi-device sync status",
            "description": "Whether end-to-end encrypted sync is set up for this vault, the backend (folder, WebDAV, S3, Git), this device and the others, the last sync and its result, local changes waiting to be synced (the offline queue) and the number of open conflicts.",
            "inputSchema": {"type": "object", "properties": {}},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "list_conflicts",
            "title": "List sync conflicts",
            "description": "Open sync conflicts: files changed on two devices in the same place (content), binary files changed on both (the other version is a `(conflict ...)` copy), or deleted on one device and changed on the other. `mine` is this device's version. Nothing is lost: both versions are kept until resolved. With include_versions the full text of both versions and of the file now is returned.",
            "inputSchema": {"type": "object", "properties": {
                "include_versions": {"type": "boolean", "default": false}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        },
        {
            "name": "resolve_conflict",
            "title": "Resolve a sync conflict",
            "description": "Resolve one sync conflict: `mine` keeps this device's version, `theirs` the other device's, `both` keeps the file and writes the other version next to it as `<name> (conflict <device> <date>)`. Later edits of the file are kept (the chosen version is merged onto them); removed files go to the vault trash. Logged and undoable like every agent write; other devices see the resolution on their next sync.",
            "inputSchema": {"type": "object", "properties": {
                "id": {"type": "string", "description": "Conflict id from list_conflicts"},
                "choice": {"type": "string", "enum": ["mine", "theirs", "both"]},
                "dry_run": {"type": "boolean", "default": false, "description": "Return what would change without writing"}
            }, "required": ["id", "choice"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": false, "idempotentHint": false, "openWorldHint": false}
        },
        // --- import ---
        {
            "name": "import_preview",
            "title": "Preview an import",
            "description": "Dry run of importing an export file from another tool into the vault: Trello board JSON, Jira CSV or Jira Cloud search JSON, Miro REST items JSON, Mural widgets JSON or sticky CSV, an .ics calendar, or a Notion Markdown & CSV export (.zip or folder). Returns the files that would be created (notes, database notes and rows, task notes, event notes with time blocks, .canvas.json boards, assets) with conflicts, warnings about what cannot be mapped, and a sample of the first file. Writes nothing: running an import is a user action in the app or the `unboundslate import` CLI. Not available in read-only mode.",
            "inputSchema": {"type": "object", "properties": {
                "format": {"type": "string", "enum": ["trello", "jira", "miro", "mural", "ics", "notion"], "description": "Omit to detect from the file"},
                "source": {"type": "string", "description": "Path of the export file or folder inside the vault (vault-relative or absolute). Files outside the vault are only read by the desktop app's import dialog."},
                "dest": {"type": "string", "description": "Vault folder for the notes (default imported/<format>)"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 1000, "default": 50, "description": "Maximum number of files listed"}
            }, "required": ["source"]},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }
    ]);
    // --- calendar ---
    if let Some(list) = defs.as_array_mut() {
        // --- vault continuity --- use the same validated inputs as write_note
        let mut proposal = list.iter().find(|t| t["name"] == "write_note").expect("write_note definition").clone();
        proposal["name"] = json!("propose_note");
        proposal["title"] = json!("Propose a note or task change");
        proposal["description"] = json!("Stage a change beside its target for human review in Knowledge, Work or Agents. Accepts write_note inputs, including type task. A dry run previews without creating the proposal.");
        list.push(proposal);
        list.extend(crate::core::gcal::tools::definitions());
        list.extend(super::board_tools::definitions()); // --- content ---
    }
    // --- history --- version history and inline comments
    if let Some(list) = defs.as_array_mut() {
        list.extend(super::note_tools::definitions());
    }
    // --- agent tooling --- new read tools, budgets and LLM-oriented descriptions
    super::agent_tools::extend_definitions(&mut defs);
    defs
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
    // --- performance ---
    #[serde(default, alias = "related")]
    include_related: Option<bool>,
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
#[derive(Deserialize)]
struct TemplateArgs {
    template: Option<String>,
    title: Option<String>,
    client: Option<String>,
    assignee: Option<String>,
}
// --- data safety --- `dry_run` is read in `call`; serde ignores it here.

#[derive(Deserialize)]
struct DbArgs {
    database: Option<String>,
    view: Option<String>,
    #[serde(default)]
    filter: Vec<crate::core::database::Filter>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct RowArgs {
    database: String,
    row: Option<String>,
    title: Option<String>,
    values: Option<serde_json::Map<String, Value>>,
}

#[derive(Deserialize)]
struct ActivityArgs {
    limit: Option<usize>,
}

#[derive(Deserialize)]
struct UndoArgs {
    id: String,
    #[serde(default)]
    force: bool,
}

fn to_value<T: serde::Serialize>(v: &T) -> Result<Value, ToolError> {
    serde_json::to_value(v).map_err(|e| ToolError::Failed(e.to_string()))
}

/// Merge a write result with the audit-log entry it produced.
fn logged(mut value: Value, action: Option<crate::core::agent::ActionView>) -> Result<Value, ToolError> {
    if let Some(obj) = value.as_object_mut() {
        obj.insert("logged".into(), action.map_or(Value::Null, |a| json!({ "id": a.id, "summary": a.summary, "undo": "undo_agent_change" })));
    }
    Ok(value)
}

// --- agent tooling ---
/// Who is calling: read-only servers, the agent's name for the log and an
/// optional write scope (scoped MCP tokens, `--scope`).
#[derive(Debug, Clone, Copy, Default)]
pub struct CallContext<'a> {
    pub read_only: bool,
    pub agent: Option<&'a str>,
    pub scope: Option<&'a crate::core::review::Scope>,
}

/// Execute a tool and return its structured result. `agent` names the
/// caller (MCP clientInfo) in the audit log.
pub fn call(vault: &Vault, name: &str, arguments: &Value, read_only: bool, agent: Option<&str>) -> Result<Value, ToolError> {
    call_ctx(vault, name, arguments, &CallContext { read_only, agent, scope: None })
}

/// [`call`] with a scope, plus the agent layer: response budgets
/// (`max_tokens`, `detail`), reference resolution with candidates, helpful
/// errors, the new read tools and scope checks on dry runs.
pub fn call_ctx(vault: &Vault, name: &str, arguments: &Value, ctx: &CallContext<'_>) -> Result<Value, ToolError> {
    use crate::core::review;
    let mut args = if arguments.is_null() { json!({}) } else { arguments.clone() };
    let budget = super::budget::take(&mut args);
    let is_write = WRITE_TOOLS.contains(&name);
    if ctx.read_only && is_write {
        return Err(ToolError::Failed(format!("`{name}` is disabled: the server runs in read-only mode")));
    }
    if ctx.agent.is_some() {
        review::touch_session(vault.root(), ctx.agent);
    }
    if let (Some(scope), "undo_agent_change") = (ctx.scope, name) {
        let id = args.get("id").and_then(Value::as_str).unwrap_or("");
        if let Some(a) = vault.agent_actions(1000).into_iter().find(|a| a.id == id) {
            if let Some(f) = a.files.iter().find(|f| !scope.allows(&f.path)) {
                return Err(ToolError::from(review::scope_error(&f.path, scope)));
            }
        }
    }
    // Boards read as Markdown unless the agent asks for the graph (compact mode).
    if name == "get_canvas_topology" && !budget.full && args.get("format").is_none() && args.get("ref").is_some() {
        args["format"] = json!("markdown");
    }
    // Write tools whose schema has no dry_run still preview: run, record, put back.
    let preview = is_write && args.get("dry_run").and_then(Value::as_bool) == Some(true) && !super::agent_tools::has_native_dry_run(name);
    let run = |args: &mut Value| {
        if let Some(r) = super::agent_tools::call(vault, name, args, ctx.agent, budget) {
            return r;
        }
        super::agent_tools::fix_refs(vault, name, args)?;
        // A template filled into a chosen folder (the original tool has no `folder`).
        if name == "create_from_template" && args.get("folder").and_then(Value::as_str).is_some_and(|f| !f.trim().is_empty()) {
            if let Some(r) = super::agent_tools::template_fallback(vault, args, ctx.agent) {
                return r;
            }
            if let Some(o) = args.as_object_mut() {
                o.remove("folder");
            }
        }
        match call_inner(vault, name, args, ctx.read_only, ctx.agent) {
            Err(ToolError::Failed(m)) | Err(ToolError::InvalidArguments(m)) if name == "create_from_template" && (m.contains("not found") || m.contains("is not a template")) => {
                super::agent_tools::template_fallback(vault, args, ctx.agent).unwrap_or(Err(ToolError::Failed(m)))
            }
            other => other,
        }
    };
    let result = review::with_scope(ctx.scope, || {
        if preview {
            let (r, diffs) = review::preview(|| run(&mut args));
            r.map(|mut v| {
                if let Some(o) = v.as_object_mut() {
                    o.insert("dry_run".into(), json!(true));
                    o.insert("would_change".into(), json!(diffs.iter().map(|d| json!({"path": d.path, "change": d.change, "diff": d.diff})).collect::<Vec<_>>()));
                    o.insert("note".into(), json!("Preview: the change was applied, recorded and put back; nothing is written or logged."));
                    o.remove("logged");
                }
                v
            })
        } else {
            run(&mut args)
        }
    });
    match result {
        Ok(mut v) => {
            // A board edit answers with the board in Markdown; the graph and Mermaid with detail: "full".
            if name == "edit_canvas" && !budget.full {
                if let Some(topo) = v.get_mut("topology") {
                    let md = topo.get("markdown").cloned().unwrap_or(Value::Null);
                    let counts = json!({"items": topo.get("nodes").and_then(Value::as_array).map(|a| a.len()), "connections": topo.get("edges").and_then(Value::as_array).map(|a| a.len())});
                    *topo = json!({"markdown": md, "counts": counts});
                }
            }
            if let (Some(scope), true) = (ctx.scope, is_write) {
                if let Some(path) = v.get("path").and_then(Value::as_str).filter(|p| !scope.allows(p)) {
                    return Err(ToolError::from(review::scope_error(path, scope)));
                }
            }
            Ok(super::budget::finish(v, budget))
        }
        Err(ToolError::Failed(m)) => Err(ToolError::Failed(super::agent_tools::explain_error(vault, &args, m))),
        Err(e) => Err(e),
    }
}

fn call_inner(vault: &Vault, name: &str, arguments: &Value, read_only: bool, agent: Option<&str>) -> Result<Value, ToolError> {
    if read_only && (WRITE_TOOLS.contains(&name) || READ_ONLY_HIDDEN.contains(&name)) {
        return Err(ToolError::Failed(format!("`{name}` is disabled: the server runs in read-only mode")));
    }
    check_arguments(name, arguments)?; // --- data safety ---
    let dry = arguments.get("dry_run").and_then(Value::as_bool).unwrap_or(false);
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
                offset: None,
            };
            let hits = vault.index.search(&a.query, &filter, a.mode.unwrap_or_default())?;
            Ok(json!({ "query": a.query, "count": hits.len(), "results": hits }))
        }
        "get_node_context" => {
            let a: RefArgs = args(arguments)?;
            // --- performance --- the semantic `related` list only on request
            let mut v = serde_json::to_value(vault.node_context_with(&a.r#ref, a.include_related.unwrap_or(false))?).map_err(|e| ToolError::Failed(e.to_string()))?;
            // --- history --- inline comments are part of the note context
            if let Some(c) = vault.comments_for_agents(&a.r#ref) {
                v["comments"] = c;
            }
            Ok(v)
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
                "markdown" => Ok(json!({ "canvas": node, "markdown": topo.markdown })),
                "json" => {
                    let mut t = serde_json::to_value(&topo).map_err(|e| ToolError::Failed(e.to_string()))?;
                    if let Some(o) = t.as_object_mut() {
                        o.remove("mermaid");
                        o.remove("markdown");
                    }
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
            if dry {
                // --- data safety ---
                let (path, before, node) = vault.plan_task(a.input)?;
                let after = crate::core::markdown::serialize_node(&node)?;
                return Ok(json!({ "dry_run": true, "created": before.is_none(), "path": path, "diff": crate::core::agent::line_diff(before.as_deref().unwrap_or(""), &after) }));
            }
            let (task, action) = vault.agent_write("upsert_task", agent, || {
                let t = vault.upsert_task(a.input)?;
                let s = format!("{} task “{}”", if created { "Created" } else { "Updated" }, t.title);
                Ok((t, s))
            })?;
            logged(json!({ "created": created, "task": task }), action)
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
            let ((cap, task), action) = vault.agent_write("quick_capture", agent, || {
                let r = vault.capture_task(&a.text, a.client.as_deref(), now)?;
                let s = format!("Captured task “{}”", r.1.title);
                Ok((r, s))
            })?;
            logged(json!({ "created": true, "capture": cap, "task": task }), action)
        }
        // --- work planning --- shared Rust report
        "get_cycle_plan" => Ok(vault.cycle_plan(&args(arguments)?)?),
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
            // --- performance --- initial scan progress (the server answers while it runs)
            "indexing": vault.index.scan_state(),
            "stats": vault.index.stats()?,
            "clients": vault.clients()?, // --- conventions/ux --- checkbox tasks counted
            "embedding_model": vault.index.embedder_name(),
            "semantic_index": vault.index.embedding_status()?,
            // --- fidelity --- what could not be read as-is (capped; the count is in stats)
            "index_problems": vault.index.problems()?.into_iter().take(200).collect::<Vec<_>>(),
            // --- github sync --- read-only: is the vault a Git repository synced with GitHub?
            "git_sync": vault.git_sync_overview(),
        })),
        "get_schema" => Ok(vault.schema()?),
        "create_from_template" => {
            let a: TemplateArgs = args(arguments)?;
            let Some(t) = a.template.filter(|t| !t.trim().is_empty()) else {
                return Ok(json!({ "templates": vault.list_templates()? }));
            };
            let now = chrono::Local::now().naive_local();
            if dry {
                // --- data safety ---
                return Ok(vault.template_preview(&t, a.title.as_deref().unwrap_or(""), a.client.as_deref(), a.assignee.as_deref(), now)?);
            }
            let (page, action) = vault.agent_write("create_from_template", agent, || {
                let n = vault.create_from_template(&t, a.title.as_deref().unwrap_or(""), a.client.as_deref(), a.assignee.as_deref(), now)?;
                let s = format!("Created “{}” from template {t}", n.title);
                Ok((n, s))
            })?;
            logged(json!({ "page": page }), action)
        }
        "query_database" => {
            let a: DbArgs = args(arguments)?;
            let Some(db) = a.database.filter(|d| !d.trim().is_empty()) else {
                return Ok(json!({ "databases": vault.list_databases()? }));
            };
            let r = vault.query_database(&db, a.view.as_deref(), &a.filter, Some(a.limit.unwrap_or(200).clamp(1, 1000)))?;
            to_value(&r)
        }
        "upsert_row" => {
            let a: RowArgs = args(arguments)?;
            let values = a.values.unwrap_or_default();
            if dry {
                // --- data safety --- (inverse relations of other rows are not previewed)
                let input = match a.row.as_deref().filter(|r| !r.trim().is_empty()) {
                    Some(r) => {
                        let mut vals = values.clone();
                        if let Some(t) = &a.title {
                            vals.insert("title".into(), json!(t));
                        }
                        vault.row_values_input(&a.database, r, &vals)?
                    }
                    None => vault.add_row_input(&a.database, a.title.as_deref().unwrap_or("Untitled"), &values)?,
                };
                let (r, _) = vault.write_note(&crate::core::agent::NoteInput { dry_run: true, ..input })?;
                return to_value(&r);
            }
            let (row, action) = vault.agent_write("upsert_row", agent, || match a.row.as_deref().filter(|r| !r.trim().is_empty()) {
                Some(r) => {
                    let mut vals = values.clone();
                    if let Some(t) = &a.title {
                        vals.insert("title".into(), json!(t));
                    }
                    let n = vault.set_row_values(&a.database, r, &vals)?;
                    let s = format!("Updated row “{}” in {}", n.title, a.database);
                    Ok((n, s))
                }
                None => {
                    let n = vault.add_row(&a.database, a.title.as_deref().unwrap_or("Untitled"), &values)?;
                    let s = format!("Added row “{}” to {}", n.title, a.database);
                    Ok((n, s))
                }
            })?;
            logged(json!({ "row": row }), action)
        }
        // --- vault continuity --- proposals and their later acceptance are journaled separately
        "propose_note" => {
            let input: NoteInput = args(arguments)?;
            let (r, action) = vault.agent_write(name, agent, || vault.propose_note(&input))?;
            logged(r, action)
        }
        "write_note" => {
            let a: NoteInput = args(arguments)?;
            let (r, action) = vault.agent_write("write_note", agent, || vault.write_note(&a))?;
            logged(to_value(&r)?, action)
        }
        "link_nodes" => {
            let a: LinkInput = args(arguments)?;
            let (r, action) = vault.agent_write("link_nodes", agent, || vault.link_nodes(&a))?;
            logged(to_value(&r)?, action)
        }
        "edit_canvas" => {
            let a: CanvasEditInput = args(arguments)?;
            if a.ops.is_empty() && a.canvas.is_some() {
                return Err(ToolError::InvalidArguments("`ops` is empty".into()));
            }
            let (r, action) = vault.agent_write("edit_canvas", agent, || vault.edit_canvas(&a))?;
            logged(to_value(&r)?, action)
        }
        "annotate_pdf" => {
            let a: AnnotateInput = args(arguments)?;
            let (r, action) = vault.agent_write("annotate_pdf", agent, || vault.annotate_pdf(&a, agent))?;
            logged(to_value(&r)?, action)
        }
        "get_agent_activity" => {
            let a: ActivityArgs = args(arguments)?;
            Ok(json!({ "actions": vault.agent_actions(a.limit.unwrap_or(20).clamp(1, 200)) }))
        }
        "undo_agent_change" => {
            let a: UndoArgs = args(arguments)?;
            if dry {
                return Ok(json!({ "dry_run": true, "id": a.id, "files": vault.undo_preview(&a.id, a.force)? })); // --- data safety ---
            }
            Ok(json!({ "undone": vault.undo_agent_action(&a.id, a.force)? }))
        }
        // --- pages (Notion/OneNote) ---
        "get_page_state" => {
            let a: RefArgs = args(arguments)?;
            Ok(json!({ "database_row": vault.database_row(&a.r#ref)?, "folded": vault.folds(&a.r#ref)? }))
        }
        "move_note" => {
            #[derive(Deserialize)]
            struct MoveArgs {
                #[serde(alias = "id", alias = "path")]
                r#ref: String,
                folder: String,
                #[serde(default)]
                dry_run: bool,
            }
            if read_only {
                return Err(ToolError::Failed("`move_note` is disabled: the server runs in read-only mode".into()));
            }
            let a: MoveArgs = args(arguments)?;
            if a.folder.trim_start().starts_with('/') || a.folder.contains('\\') {
                return Err(ToolError::InvalidArguments(format!("`folder` must be a vault-relative folder, got `{}`", a.folder)));
            }
            if a.dry_run {
                return Ok(vault.move_note_preview(&a.r#ref, &a.folder)?); // --- data safety ---
            }
            let (r, action) = vault.agent_write("move_note", agent, || {
                let r = vault.move_note(&a.r#ref, &a.folder)?;
                let s = format!("Moved “{}” to {}", r.node.title, r.node.path);
                Ok((r, s))
            })?;
            logged(to_value(&r)?, action)
        }
        // --- work (Trello/Jira) ---
        "list_automations" => {
            let runs = arguments.get("runs").and_then(|v| v.as_u64()).unwrap_or(10).min(100) as usize;
            Ok(json!({ "rules": vault.automations()?.rules, "recent_runs": vault.automation_runs(runs) }))
        }
        "upsert_automation" => {
            let remove = arguments.get("remove").and_then(|v| v.as_bool()).unwrap_or(false);
            if remove {
                let id = arguments.get("id").and_then(|v| v.as_str()).ok_or_else(|| ToolError::InvalidArguments("`remove` needs `id`".into()))?.to_string();
                if dry {
                    return Ok(vault.automation_preview(None, Some(&id))?); // --- data safety ---
                }
                let (rule, action) = vault.agent_write("upsert_automation", agent, || {
                    let r = vault.delete_automation(&id)?;
                    let s = format!("Deleted automation “{}”", r.name);
                    Ok((r, s))
                })?;
                return logged(json!({ "removed": true, "rule": rule }), action);
            }
            let mut v = arguments.clone();
            if let Some(o) = v.as_object_mut() {
                o.remove("remove");
                o.remove("dry_run");
            }
            let rule: crate::core::automation::Rule = args(&v)?;
            if dry {
                return Ok(vault.automation_preview(Some(rule), None)?); // --- data safety ---
            }
            let created = rule.id.trim().is_empty();
            let (rule, action) = vault.agent_write("upsert_automation", agent, || {
                let r = vault.upsert_automation(rule)?;
                let s = format!("{} automation “{}”", if created { "Created" } else { "Updated" }, r.name);
                Ok((r, s))
            })?;
            logged(json!({ "created": created, "rule": rule }), action)
        }
        // --- sync ---
        "sync_status" => to_value(&vault.sync_status()),
        "list_conflicts" => {
            let with = arguments.get("include_versions").and_then(Value::as_bool).unwrap_or(false);
            let list: Vec<Value> = vault
                .sync_conflicts()
                .into_iter()
                .map(|c| {
                    let mut v = serde_json::to_value(&c).unwrap_or(Value::Null);
                    if with {
                        v["versions"] = vault.sync_conflict_versions(&c.id).ok().and_then(|x| serde_json::to_value(x).ok()).unwrap_or(Value::Null);
                    }
                    v
                })
                .collect();
            Ok(json!({ "count": list.len(), "conflicts": list }))
        }
        "resolve_conflict" => {
            #[derive(Deserialize)]
            struct ResolveArgs {
                id: String,
                choice: crate::core::sync::Choice,
                #[serde(default)]
                dry_run: bool,
            }
            let a: ResolveArgs = args(arguments)?;
            if a.dry_run {
                // --- data safety ---
                let c = vault.sync_conflicts().into_iter().find(|c| c.id == a.id).ok_or_else(|| ToolError::Failed(format!("not found: conflict `{}`", a.id)))?;
                let what = match a.choice {
                    crate::core::sync::Choice::Both => format!("keep {} and write the other version next to it as a conflict copy", c.path),
                    _ => format!("put the chosen version of {} in place (later edits are merged onto it)", c.path),
                };
                return Ok(json!({ "dry_run": true, "conflict": c, "would": what }));
            }
            let (c, action) = vault.agent_write("resolve_conflict", agent, || vault.resolve_sync_conflict(&a.id, a.choice))?;
            logged(json!({ "resolved": c }), action)
        }
        // --- import ---
        "import_preview" => {
            let a: ImportPreviewArgs = args(arguments)?;
            // --- data safety --- agents may only preview exports that are in the vault.
            let source = contained_source(vault, &a.source)?;
            let format = match a.format.as_deref() {
                Some(f) => f.to_string(),
                None => crate::core::import::detect(&source).ok_or_else(|| ToolError::InvalidArguments("cannot detect the format; pass `format`".into()))?.to_string(),
            };
            let mut p = crate::core::import::preview_import(vault, &format, &source, a.dest.as_deref(), &Default::default())?;
            let total = p.files.len();
            p.files.truncate(a.limit.unwrap_or(50).clamp(1, 1000));
            let mut v = to_value(&p)?;
            v["total_files"] = json!(total);
            Ok(v)
        }
        // --- content --- board actions
        n if super::board_tools::NAMES.contains(&n) => {
            let (value, action) = super::board_tools::call(vault, n, arguments, agent).ok_or_else(|| ToolError::UnknownTool(n.to_string()))??;
            if super::board_tools::WRITE.contains(&n) {
                logged(value, action)
            } else {
                Ok(value)
            }
        }
        // --- calendar ---
        n if crate::core::gcal::tools::NAMES.contains(&n) => {
            let (value, action) = crate::core::gcal::tools::call(vault, n, arguments, agent)?.ok_or_else(|| ToolError::UnknownTool(n.to_string()))?;
            if crate::core::gcal::tools::WRITE.contains(&n) {
                logged(value, action)
            } else {
                Ok(value)
            }
        }
        // --- history ---
        n if super::note_tools::NAMES.contains(&n) => {
            let (value, action) = super::note_tools::call(vault, n, arguments, agent)?;
            if super::note_tools::WRITE.contains(&n) && arguments.get("dry_run").and_then(Value::as_bool) != Some(true) {
                logged(value, action)
            } else {
                Ok(value)
            }
        }
        other => Err(ToolError::UnknownTool(other.to_string())),
    }
}

// --- data safety ---
/// The import source as an absolute path, refused unless it resolves
/// (symlinks included) inside the vault.
fn contained_source(vault: &Vault, source: &str) -> Result<std::path::PathBuf, ToolError> {
    let p = std::path::Path::new(source);
    let abs = if p.is_absolute() { p.to_path_buf() } else { vault.root().join(p) };
    let real = crate::core::platform::canonicalize(&abs).map_err( // --- windows ---
        |e| ToolError::Failed(format!("`{source}`: {e}")))?;
    if !real.starts_with(vault.root()) {
        return Err(ToolError::Failed(format!(
            "`{source}` is outside the vault. Agents can only preview exports inside the vault; copy the export into the vault or use the app's import dialog."
        )));
    }
    Ok(real)
}

// --- import ---
#[derive(Deserialize)]
struct ImportPreviewArgs {
    source: String,
    format: Option<String>,
    dest: Option<String>,
    limit: Option<usize>,
}
