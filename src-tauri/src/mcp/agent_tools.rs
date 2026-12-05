//! --- agent tooling ---
//!
//! Read tools and response shaping for coding agents (Claude Code, Cursor):
//!
//! - `list_nodes`: list and filter without a query (folder, type, status,
//!   client, tag, frontmatter field, modified date), sorted and paged.
//! - `recent_changes`: what changed since a time and who changed it (agent
//!   tool, external edit during an agent session, sync, or a person/app).
//! - `open_items`: open `- [ ]` checkboxes across notes (with section, owner
//!   and due date parsed from the line) plus open task notes.
//! - `context_pack`: one token-budgeted Markdown briefing for a client,
//!   project or folder, with a source path for every line.
//! - `search_nodes` (replaces the plain handler): folder/exclude filters,
//!   stop-word removal and an OR fallback when every word must match and
//!   nothing does, near-duplicate collapsing, and `why` for each hit.
//! - `get_node_context` compact by default; `get_schema` concise by default.
//! - References: ambiguous names return candidates, unknown names the
//!   nearest matches; composed/decomposed Unicode (NFC/NFD) is ignored.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Duration, Local, NaiveDate, NaiveDateTime};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

use super::budget::{self, obj};
use super::tools::ToolError;
use crate::core::index::{content_hash, NodeFilter, NodeSummary, SearchMode};
use crate::core::markdown;
use crate::core::review::{glob_match, norm};
use crate::core::vault::{slugify, Vault};

/// Tools defined in this module.
pub const NAMES: &[&str] = &["list_nodes", "recent_changes", "open_items", "context_pack", "undo_agent_session"];
/// Write tools among them.
pub const WRITE: &[&str] = &["undo_agent_session"];

fn fail(m: impl Into<String>) -> ToolError {
    ToolError::Failed(m.into())
}

fn invalid(m: impl Into<String>) -> ToolError {
    ToolError::InvalidArguments(m.into())
}

fn s_arg<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

fn list_arg(a: &Value, k: &str) -> Vec<String> {
    match a.get(k) {
        Some(Value::String(s)) if !s.trim().is_empty() => s.split([',', '\n']).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect(),
        Some(Value::Array(v)) => v.iter().filter_map(Value::as_str).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect(),
        _ => vec![],
    }
}

fn u_arg(a: &Value, k: &str) -> Option<usize> {
    a.get(k).and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok()))).map(|v| v as usize)
}

fn b_arg(a: &Value, k: &str) -> Option<bool> {
    a.get(k).and_then(Value::as_bool)
}

// ---------------------------------------------------------------------------
// Definitions

pub fn definitions() -> Vec<Value> {
    let paths = json!({"type": ["string", "array"], "items": {"type": "string"}});
    vec![
        json!({
            "name": "list_nodes",
            "title": "List notes by folder, type, status, client or date",
            "description": "List notes, boards and PDFs without a search query, e.g. all drafts in the Inbox, all meetings of a client, or what is in a folder. Filters combine (AND): folder (prefix or glob, e.g. \"20 Mandate/Acme\" or \"**/05 Meetings*/**\"), exclude (globs), type, status, client (matches the client field, a `customer` field and a client folder name), tag, field ({\"customer\": \"Acme\"}; \"*\" = key present), modified_after/modified_before (YYYY-MM-DD or 7d, 24h). sort: path (default), title, modified (newest first), created. Pages with offset; `next_offset` is set when more exist. Example: {\"folder\": \"01 Inbox\", \"status\": \"draft\", \"sort\": \"modified\"}.",
            "inputSchema": {"type": "object", "properties": {
                "folder": paths, "exclude": paths,
                "type": {"type": "string"}, "status": {"type": "string"}, "client": {"type": "string"}, "tag": {"type": "string"},
                "field": {"type": "object", "description": "Frontmatter key → value (case-insensitive); \"*\" means the key is set"},
                "kind": {"type": "string", "enum": ["markdown", "canvas", "asset"]},
                "modified_after": {"type": "string"}, "modified_before": {"type": "string"},
                "sort": {"type": "string", "enum": ["path", "title", "modified", "created"], "default": "path"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 50},
                "offset": {"type": "integer", "minimum": 0, "default": 0}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "recent_changes",
            "title": "What changed recently, and who changed it",
            "description": "Files changed since a time, newest first, with who changed them: `agent:<name>` (a logged agent tool; `act-…` id for undo_agent_change), `external edit during <agent> session` (a file edited outside the tools while an agent was connected; reviewable and undoable), `sync:<device>`, or `person or other app`. Includes files removed by agents. since: YYYY-MM-DD, YYYY-MM-DDTHH:MM, today, yesterday, or 24h / 7d (default 7d). Optional folder, exclude, client. Example: {\"since\": \"3d\", \"folder\": \"20 Mandate/Acme\"}.",
            "inputSchema": {"type": "object", "properties": {
                "since": {"type": "string", "default": "7d"}, "folder": paths, "exclude": paths, "client": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 30}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "open_items",
            "title": "Open action items across notes",
            "description": "Open `- [ ]` checkboxes from all notes (templates excluded unless include_templates) and open task notes, sorted by due date. Each item has its text, the note path and file line, the heading it sits under, and `owner`/`due` when the line says so (\"**Mara:** … Fällig: 30.11.\", \"@anna\", \"📅 2026-12-01\", \"due 2026-12-01\", \"bis 3.12.\"). Filters: client, folder, exclude, owner, due_before (YYYY-MM-DD), query (text contains), include_done, include_tasks (default true). Example: {\"client\": \"Acme\", \"due_before\": \"2026-12-31\"}.",
            "inputSchema": {"type": "object", "properties": {
                "client": {"type": "string"}, "folder": paths, "exclude": paths, "owner": {"type": "string"}, "due_before": {"type": "string"},
                "query": {"type": "string"}, "include_done": {"type": "boolean", "default": false}, "include_templates": {"type": "boolean", "default": false},
                "include_tasks": {"type": "boolean", "default": true},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 50}, "offset": {"type": "integer", "minimum": 0, "default": 0}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "context_pack",
            "title": "One-call briefing for a client or project",
            "description": "A Markdown briefing for one client, project or folder that fits `max_tokens` (default 2500): key notes (overview/cockpit pages) with excerpts, open items with owner and due date, recent decisions, recent changes, upcoming and last meetings, whiteboards described, PDF highlights, and planned tasks with the critical path. Every line carries its source path in brackets, so you can read more with get_node_context. Give exactly one of client, project, folder. Example: {\"client\": \"Acme\", \"max_tokens\": 3000}.",
            "inputSchema": {"type": "object", "properties": {
                "client": {"type": "string"}, "project": {"type": "string"}, "folder": {"type": "string"},
                "exclude": paths,
                "max_tokens": {"type": "integer", "minimum": 300, "maximum": 20000, "default": 2500}
            }},
            "annotations": {"readOnlyHint": true, "openWorldHint": false}
        }),
        json!({
            "name": "undo_agent_session",
            "title": "Undo everything one agent changed",
            "description": "Undo all open (not yet undone) changes of one agent, newest first, optionally only those since a time (YYYY-MM-DDTHH:MM:SS as in get_agent_activity `at`). Stops at the first change that a person edited since, unless force. Example: {\"agent\": \"claude-code\", \"since\": \"2026-11-25T14:00:00\"}.",
            "inputSchema": {"type": "object", "properties": {
                "agent": {"type": "string", "description": "Agent name as shown in get_agent_activity"},
                "since": {"type": "string"}, "force": {"type": "boolean", "default": false},
                "dry_run": {"type": "boolean", "default": false, "description": "List what would be undone, write nothing"}
            }, "required": ["agent"]},
            "annotations": {"readOnlyHint": false, "destructiveHint": true, "idempotentHint": false, "openWorldHint": false}
        }),
    ]
}

/// Add folder/exclude/dedupe to search, sections/include to node context,
/// and max_tokens/detail to every tool; rewrite descriptions for LLMs.
pub fn extend_definitions(defs: &mut Value) {
    let Some(list) = defs.as_array_mut() else { return };
    list.extend(definitions());
    for t in list.iter_mut() {
        let name = t["name"].as_str().unwrap_or("").to_string();
        let mut desc: Option<Value> = None;
        let props = t.pointer_mut("/inputSchema/properties").and_then(Value::as_object_mut);
        let Some(props) = props else { continue };
        match name.as_str() {
            "search_nodes" => {
                props.insert("folder".into(), json!({"type": ["string", "array"], "items": {"type": "string"}, "description": "Only under these folders (prefix or glob)"}));
                props.insert("exclude".into(), json!({"type": ["string", "array"], "items": {"type": "string"}, "description": "Skip these folders/globs, e.g. [\"Recherche/**\", \"**/Archiv/**\"]"}));
                props.insert("dedupe".into(), json!({"type": "boolean", "default": true, "description": "Collapse near-identical copies (listed in also_in)"}));
                props.insert("limit".into(), json!({"type": "integer", "minimum": 1, "maximum": 50, "default": 10}));
                desc = Some(json!("Search notes, boards and PDFs by words and meaning. Prefer 2–4 keywords (\"UStVA Frist\"); full questions work too: stop words are dropped and, when no note has every word, the search falls back to any word (reported as `fulltext: \"or\"`). Semantic search finds other wordings and languages when the local model is installed (`semantic` says which embedder runs). Each hit has path, title, type, a snippet with «matched» words, `why` it matched, and `also_in` for near-identical copies. Filters: client, project, type, status, tag, folder, exclude. Read a hit with get_node_context {ref: <path>}. Example: {\"query\": \"Preis Startpaket\", \"exclude\": [\"Recherche/**\"]}."));
            }
            "get_node_context" => {
                props.insert("section".into(), json!({"type": ["string", "array"], "items": {"type": "string"}, "description": "Return only these sections (heading text) of the body"}));
                props.insert("include".into(), json!({"type": "array", "items": {"type": "string", "enum": ["body", "outline", "links", "backlinks", "mentions", "related", "transclusions", "topology", "all"]}, "description": "Parts to return (default body, links, backlinks, transclusions)"}));
                desc = Some(json!("Read one note, board or PDF: frontmatter, Markdown body, outgoing links (with resolved paths), backlinks (path, title, line), embedded ![[transclusions]], open blockers, and for boards the board described in Markdown. Compact by default; `include: [\"mentions\", \"related\"]` adds unlinked mentions and semantically related notes, `section` returns only some sections, `detail: \"full\"` returns everything. `ref` is a path (best), id, file name or title; when a name is ambiguous the error lists the candidates. Example: {\"ref\": \"20 Mandate/Acme/00 Kundenseite.md\", \"section\": \"Nächste Schritte\"}."));
            }
            "get_schema" => {
                desc = Some(json!("This vault's conventions, concise: frontmatter fields with the values in use, custom keys the vault uses (e.g. `customer`), top folders, node types, the vault's own agent rules notes, body syntax, and how dry runs and undo work. `detail: \"full\"` adds every folder, canvas, database, page and calendar convention. Read it once before writing."));
            }
            "create_from_template" => {
                props.entry("folder").or_insert(json!({"type": "string", "description": "Folder for the new page (default: the template's own rule). With a folder, an Obsidian template is copied with {{date}}, {{time}} and {{title}} filled and named after the title."}));
            }
            "get_agent_activity" => {
                props.insert("agent".into(), json!({"type": "string"}));
                props.insert("tool".into(), json!({"type": "string"}));
                props.insert("path".into(), json!({"type": "string", "description": "Folder or glob the changed files are in"}));
                props.insert("state".into(), json!({"type": "string", "enum": ["all", "unreviewed", "reviewed", "undone"], "default": "all"}));
            }
            _ => {}
        }
        // Explained once in the server instructions; kept short here (tools/list is read every session).
        props.entry("max_tokens").or_insert(json!({"type": "integer"}));
        props.entry("detail").or_insert(json!({"enum": ["compact", "full"]}));
        if let Some(d) = desc {
            t["description"] = d;
        }
    }
}

/// Whether a tool's own schema has `dry_run` (then it previews by itself).
pub fn has_native_dry_run(name: &str) -> bool {
    static NATIVE: Lazy<HashSet<String>> = Lazy::new(|| {
        super::tools::definitions()
            .as_array()
            .map(|l| l.iter().filter(|t| t.pointer("/inputSchema/properties/dry_run").is_some()).filter_map(|t| t["name"].as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    });
    NATIVE.contains(name)
}

// ---------------------------------------------------------------------------
// Obsidian templates (files in a templates folder that the index cannot use)

fn walk_files(vault: &Vault, under: Option<&str>) -> Vec<String> {
    let base = under.and_then(|u| vault.abs_path(u.trim_matches('/')).ok()).unwrap_or_else(|| vault.root().to_path_buf());
    walkdir::WalkDir::new(&base)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| vault.rel_path(e.path()).ok())
        .collect()
}

fn fill_obsidian(text: &str, title: &str, now: NaiveDateTime) -> String {
    static PLACEHOLDER: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{\{\s*(date|time|title)\s*(?::([^}]*))?\}\}").unwrap());
    PLACEHOLDER
        .replace_all(text, |c: &regex::Captures| {
            let fmt = c.get(2).map(|m| m.as_str().trim().to_string());
            let moment = |f: &str| f.replace("YYYY", "%Y").replace("MM", "%m").replace("DD", "%d").replace("HH", "%H").replace("mm", "%M").replace("dddd", "%A").replace("ddd", "%a");
            match &c[1] {
                "title" => title.to_string(),
                "time" => now.format(&moment(fmt.as_deref().unwrap_or("HH:mm"))).to_string(),
                _ => now.format(&moment(fmt.as_deref().unwrap_or("YYYY-MM-DD"))).to_string(),
            }
        })
        .to_string()
}

/// `create_from_template` for an Obsidian template the index cannot read
/// (e.g. `{{date}}` in its frontmatter): fill {{date}}, {{time}}, {{title}}
/// in the raw file and write it as `<folder>/<title>.md`.
pub fn template_fallback(vault: &Vault, a: &Value, agent: Option<&str>) -> Option<Result<Value, ToolError>> {
    let want = norm(s_arg(a, "template")?.trim_end_matches(".md"));
    let template = walk_files(vault, None).into_iter().find(|p| {
        let n = norm(p);
        n.ends_with(".md") && (n.split('/').any(|seg| seg.contains("vorlage") || seg.contains("template"))) && {
            let stem = n.rsplit('/').next().unwrap_or("").trim_end_matches(".md").to_string();
            stem == want || n.trim_end_matches(".md") == want
        }
    })?;
    let raw = std::fs::read_to_string(vault.abs_path(&template).ok()?).ok()?;
    let now = Local::now().naive_local();
    let title = s_arg(a, "title").map(str::to_string).unwrap_or_else(|| format!("{} {}", template.rsplit('/').next().unwrap_or("Note").trim_end_matches(".md"), now.format("%Y-%m-%d")));
    if title.contains(['/', '\\', ':']) {
        return Some(Err(invalid("`title` must not contain / \\ or :")));
    }
    let folder = s_arg(a, "folder").map(|f| f.trim_matches('/').to_string()).or_else(|| vault.abs_path("01 Inbox").ok().filter(|p| p.is_dir()).map(|_| "01 Inbox".to_string())).unwrap_or_default();
    let rel = if folder.is_empty() { format!("{title}.md") } else { format!("{folder}/{title}.md") };
    if vault.abs_path(&rel).map(|p| p.exists()).unwrap_or(true) {
        return Some(Err(fail(format!("`{rel}` already exists; pass another title or folder"))));
    }
    let text = fill_obsidian(&raw, &title, now);
    let unreadable = markdown::parse_node(&raw, &title).err().map(|e| e.to_string());
    let write = || {
        let abs = vault.write_file(&rel, &text)?;
        let _ = vault.index_file(&abs);
        Ok((rel.clone(), format!("Created “{title}” from template {template}")))
    };
    Some(match vault.agent_write("create_from_template", agent, write) {
        Ok((path, action)) => Ok(json!({
            "page": {"path": path, "title": title},
            "template": template,
            "filled": "{{date}}, {{time}}, {{title}} (Obsidian template syntax)",
            "note": unreadable.map(|e| format!("The template is not in the index ({e}); it was filled as plain text.")),
            "logged": action.map(|a| json!({"id": a.id, "summary": a.summary, "undo": "undo_agent_change"})),
        })),
        Err(e) => Err(ToolError::from(e)),
    })
}

/// Markdown and board files on disk that the index does not hold, with the
/// reason (e.g. a frontmatter the YAML parser rejects).
fn not_indexed(vault: &Vault, folders: &[String], exclude: &[String], want_type: Option<&str>) -> Vec<Value> {
    let known: HashSet<String> = identity_rows(vault).into_iter().map(|r| norm(&r.1)).collect();
    let bases: Vec<Option<String>> = if folders.is_empty() || folders.iter().any(|f| f.contains('*')) { vec![None] } else { folders.iter().cloned().map(Some).collect() };
    let mut out = Vec::new();
    for base in bases {
        for p in walk_files(vault, base.as_deref()) {
            let kind = crate::core::vault::classify(std::path::Path::new(&p));
            if !matches!(kind, crate::core::vault::FileKind::Markdown | crate::core::vault::FileKind::Canvas) || known.contains(&norm(&p)) {
                continue;
            }
            if !in_folders(&p, folders) || excluded(&p, exclude) {
                continue;
            }
            let Ok(abs) = vault.abs_path(&p) else { continue };
            let (reason, ty) = match std::fs::read_to_string(&abs) {
                Err(_) => ("not UTF-8 text".to_string(), None),
                Ok(text) => {
                    static TYPE_LINE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^type:\s*([\w-]+)").unwrap());
                    let ty = TYPE_LINE.captures(markdown::split_frontmatter(&text).0.unwrap_or("")).map(|c| c[1].to_string());
                    let stem = p.rsplit('/').next().unwrap_or("").trim_end_matches(".md").to_string();
                    let reason = if kind == crate::core::vault::FileKind::Markdown {
                        markdown::parse_node(&text, &stem).err().map(|e| e.to_string()).unwrap_or_else(|| "not indexed yet".into())
                    } else {
                        crate::core::excalidraw::parse_board(&p, &text).err().map(|e| e.to_string()).unwrap_or_else(|| "not indexed yet".into())
                    };
                    (reason, ty)
                }
            };
            if want_type.is_some_and(|w| ty.as_deref().is_none_or(|t| !t.eq_ignore_ascii_case(w))) {
                continue;
            }
            out.push(obj(vec![("path", Some(json!(p))), ("type", ty.map(|t| json!(t))), ("reason", Some(json!(reason)))]));
            if out.len() >= 20 {
                return out;
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Lean node entries

pub fn lean(n: &NodeSummary) -> Value {
    obj(vec![
        ("path", Some(json!(n.path))),
        ("title", Some(json!(n.title))),
        ("type", Some(json!(n.node_type))),
        ("id", Some(json!(n.id))),
        ("client", n.client.as_ref().map(|c| json!(c))),
        ("status", n.status.as_ref().map(|c| json!(c))),
        ("due", n.due_date.as_ref().map(|c| json!(c))),
        ("priority_score", n.priority_score.map(|c| json!(c))),
        ("tags", (!n.tags.is_empty()).then(|| json!(n.tags.iter().take(8).collect::<Vec<_>>()))),
        ("snippet", n.snippet.as_ref().map(|c| json!(c))),
        ("score", n.score.map(|c| json!(c))),
    ])
}

// ---------------------------------------------------------------------------
// Rows straight from the index

#[derive(Debug, Clone)]
struct Row {
    s: NodeSummary,
    fm: Value,
}

static COLS: Lazy<String> = Lazy::new(|| crate::core::index::SUMMARY_COLS.split(',').map(|c| format!("n.{}", c.trim())).collect::<Vec<_>>().join(", "));
const N: usize = crate::core::index::SUMMARY_N;

fn summary(r: &rusqlite::Row<'_>) -> rusqlite::Result<NodeSummary> {
    crate::core::index::summary_from_row(r)
}

fn all_rows(vault: &Vault, kind: Option<&str>) -> Result<Vec<Row>, ToolError> {
    vault
        .index
        .read(|c| {
            let sql = format!("SELECT {}, n.frontmatter FROM nodes n WHERE (?1 IS NULL OR n.kind = ?1) ORDER BY n.path", *COLS);
            let mut st = c.prepare(&sql)?;
            let rows = st.query_map([kind], |r| {
                let fm: String = r.get(N)?;
                Ok(Row { s: summary(r)?, fm: serde_json::from_str(&fm).unwrap_or(Value::Null) })
            })?;
            rows.collect()
        })
        .map_err(|e| fail(e.to_string()))
}

fn bodies(vault: &Vault, ids: &[String]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for chunk in ids.chunks(400) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let sql = format!("SELECT node_id, body FROM bodies WHERE node_id IN ({placeholders})"); // --- performance --- bodies have their own table
        let got: Vec<(String, String)> = vault
            .index
            .read(|c| {
                let mut st = c.prepare(&sql)?;
                let rows = st.query_map(rusqlite::params_from_iter(chunk.iter()), |r| Ok((r.get(0)?, r.get(1)?)))?;
                rows.collect()
            })
            .unwrap_or_default();
        out.extend(got);
    }
    out
}

/// Values of the client-like frontmatter keys of a note.
fn client_values(fm: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for k in ["client", "customer", "customer_name", "kunde", "Kunde", "Customer", "Client"] {
        match fm.get(k) {
            Some(Value::String(s)) => out.push(s.trim_matches(['[', ']']).to_string()),
            Some(Value::Array(a)) => out.extend(a.iter().filter_map(Value::as_str).map(|s| s.trim_matches(['[', ']']).to_string())),
            _ => {}
        }
    }
    out
}

fn same_name(a: &str, b: &str) -> bool {
    let (x, y) = (slugify(&norm(a)), slugify(&norm(b)));
    !x.is_empty() && x == y
}

/// A note belongs to a client by its client field, a `customer` field, or a
/// folder named after the client.
fn belongs_to_client(row: &Row, client: &str) -> bool {
    row.s.client.as_deref().is_some_and(|c| same_name(c, client))
        || client_values(&row.fm).iter().any(|c| same_name(c, client))
        || row.s.path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or("").split('/').any(|seg| same_name(seg, client))
}

fn in_folders(path: &str, folders: &[String]) -> bool {
    folders.is_empty() || folders.iter().any(|f| glob_match(f, path))
}

fn excluded(path: &str, exclude: &[String]) -> bool {
    exclude.iter().any(|g| glob_match(g, path))
}

fn is_template(row: &Row) -> bool {
    row.s.node_type == "template" || norm(&row.s.path).split('/').any(|seg| seg.contains("vorlage") || seg.contains("template"))
}

// ---------------------------------------------------------------------------
// Dates

fn mtime(vault: &Vault, path: &str) -> Option<NaiveDateTime> {
    let meta = std::fs::metadata(vault.abs_path(path).ok()?).ok()?;
    let t: chrono::DateTime<Local> = meta.modified().ok()?.into();
    Some(t.naive_local())
}

fn ctime(vault: &Vault, path: &str) -> Option<NaiveDateTime> {
    let meta = std::fs::metadata(vault.abs_path(path).ok()?).ok()?;
    let t: chrono::DateTime<Local> = meta.created().ok()?.into();
    Some(t.naive_local())
}

fn fmt_time(t: NaiveDateTime) -> String {
    t.format("%Y-%m-%d %H:%M").to_string()
}

/// `2026-11-20`, `2026-11-20T10:00`, `today`, `yesterday`, `24h`, `7d`, `2w`, `30m`.
pub fn parse_since(s: &str, now: NaiveDateTime) -> Option<NaiveDateTime> {
    let t = s.trim().to_lowercase();
    match t.as_str() {
        "today" | "heute" => return now.date().and_hms_opt(0, 0, 0),
        "yesterday" | "gestern" => return (now.date() - Duration::days(1)).and_hms_opt(0, 0, 0),
        _ => {}
    }
    if let Some(n) = t.strip_suffix('d').and_then(|n| n.trim().parse::<i64>().ok()) {
        return Some(now - Duration::days(n));
    }
    if let Some(n) = t.strip_suffix('h').and_then(|n| n.trim().parse::<i64>().ok()) {
        return Some(now - Duration::hours(n));
    }
    if let Some(n) = t.strip_suffix('w').and_then(|n| n.trim().parse::<i64>().ok()) {
        return Some(now - Duration::weeks(n));
    }
    if let Some(n) = t.strip_suffix('m').and_then(|n| n.trim().parse::<i64>().ok()) {
        return Some(now - Duration::minutes(n));
    }
    for f in ["%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M"] {
        if let Ok(d) = NaiveDateTime::parse_from_str(s.trim(), f) {
            return Some(d);
        }
    }
    NaiveDate::parse_from_str(&t, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0))
}

static ISO_DATE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d{4})-(\d{2})-(\d{2})").unwrap());
static DE_DATE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})?").unwrap());
static DUE_HINT: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)(?:📅|⏳|🗓️?|\bfällig(?:\s+(?:am|bis))?|\bfaellig|\bdue(?:\s+(?:on|by))?|\bdeadline|\bbis(?:\s+zum)?|\btermin)\s*:?\s*([0-9][0-9.\-]{3,9})").unwrap());
static OWNER_BOLD: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\*\*([^*]{1,40}?):?\*\*:?\s").unwrap());
static OWNER_PLAIN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^([A-ZÄÖÜ][\wäöüß\-]+(?: (?:und |& )?[A-ZÄÖÜ][\wäöüß\-]+){0,3}):\s").unwrap());
static OWNER_AT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?:^|\s)@([\wäöüß\-]{2,30})").unwrap());

fn parse_date_token(tok: &str, today: NaiveDate) -> Option<NaiveDate> {
    if let Some(c) = ISO_DATE.captures(tok) {
        return NaiveDate::from_ymd_opt(c[1].parse().ok()?, c[2].parse().ok()?, c[3].parse().ok()?);
    }
    if let Some(c) = DE_DATE.captures(tok) {
        let d: u32 = c[1].parse().ok()?;
        let m: u32 = c[2].parse().ok()?;
        let y: i32 = match c.get(3) {
            Some(y) if y.as_str().len() == 2 => 2000 + y.as_str().parse::<i32>().ok()?,
            Some(y) => y.as_str().parse().ok()?,
            None => chrono::Datelike::year(&today),
        };
        return NaiveDate::from_ymd_opt(y, m, d);
    }
    None
}

/// Due date and owner written into a checkbox line.
pub fn parse_item(text: &str, today: NaiveDate) -> (Option<NaiveDate>, Option<String>) {
    let due = DUE_HINT.captures(text).and_then(|c| parse_date_token(&c[1], today)).or_else(|| {
        ISO_DATE.find(text).and_then(|m| parse_date_token(m.as_str(), today))
    });
    let owner = OWNER_BOLD
        .captures(text)
        .or_else(|| OWNER_PLAIN.captures(text))
        .map(|c| c[1].trim().to_string())
        .or_else(|| OWNER_AT.captures(text).map(|c| c[1].to_string()));
    (due, owner)
}

/// Heading above each body line (0-based line → heading text).
fn heading_at(body: &str, line: usize) -> Option<String> {
    body.lines().take(line + 1).filter_map(|l| {
        let t = l.trim_start();
        let h = t.chars().take_while(|c| *c == '#').count();
        (h > 0 && t.chars().nth(h) == Some(' ')).then(|| t[h..].trim().to_string())
    }).last()
}

/// Lines before the body (frontmatter) in the file on disk.
fn body_offset(vault: &Vault, path: &str) -> usize {
    let Ok(text) = std::fs::read_to_string(vault.abs_path(path).unwrap_or_default()) else { return 0 };
    let (_, body) = markdown::split_frontmatter(&text);
    text[..text.len() - body.len()].matches('\n').count()
}

// ---------------------------------------------------------------------------
// References

fn identity_rows(vault: &Vault) -> Vec<(String, String, String, String, String)> {
    vault
        .index
        .read(|c| {
            let mut st = c.prepare("SELECT id, path, stem, title, kind FROM nodes")?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
            rows.collect()
        })
        .unwrap_or_default()
}

fn similarity(a: &str, b: &str) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    if a == b {
        return 1.0;
    }
    if b.contains(a) || a.contains(b) {
        return 0.8 + 0.1 * (a.len().min(b.len()) as f64 / a.len().max(b.len()) as f64);
    }
    let grams = |s: &str| -> HashSet<String> {
        let c: Vec<char> = format!("  {s} ").chars().collect();
        c.windows(3).map(|w| w.iter().collect()).collect()
    };
    let (x, y) = (grams(a), grams(b));
    x.intersection(&y).count() as f64 / x.union(&y).count().max(1) as f64
}

/// The nodes whose title, file name or path is closest to `reference`.
pub fn nearest(vault: &Vault, reference: &str, n: usize) -> Vec<Value> {
    let r = norm(reference.trim_end_matches(".md"));
    let mut scored: Vec<(f64, String, String)> = identity_rows(vault)
        .into_iter()
        .map(|(_, path, stem, title, _)| {
            let p = norm(path.trim_end_matches(".md"));
            let score = similarity(&r, &norm(&title)).max(similarity(&r, &norm(&stem))).max(similarity(&r, &p) * 0.9);
            (score, path, title)
        })
        .filter(|(s, _, _)| *s > 0.25)
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.len().cmp(&b.1.len())));
    scored.into_iter().take(n).map(|(_, p, t)| json!({"path": p, "title": t})).collect()
}

/// Resolve a reference the way an agent means it. Exact ids and paths win;
/// a name shared by several notes is an error that lists them; Unicode
/// composition and case are ignored. `kind` narrows to boards etc.
pub fn resolve_ref(vault: &Vault, reference: &str, kind: Option<&str>) -> Result<NodeSummary, ToolError> {
    let raw = reference.trim().trim_start_matches("[[").trim_end_matches("]]");
    let r = raw.split(['#', '|']).next().unwrap_or(raw).trim();
    if r.is_empty() {
        return Err(invalid("`ref` is empty"));
    }
    // The index resolves ids, paths, names and NFC/NFD itself and reports ambiguity.
    match vault.index.resolve(r) {
        Ok(Some(n)) if kind.is_none_or(|k| k == n.kind) => return Ok(n),
        Err(crate::core::CoreError::Ambiguous { candidates, .. }) if kind.is_none() && !candidates.is_empty() => {
            let n = candidates.len();
            return Err(fail(format!(
                "ambiguous reference `{r}`: {n} files have this name. Pass the path instead, e.g. `{}`. Candidates: {}{}",
                candidates[0],
                candidates.iter().take(8).map(|c| format!("`{c}`")).collect::<Vec<_>>().join(", "),
                if n > 8 { format!(" and {} more (list_nodes with folder narrows them)", n - 8) } else { String::new() }
            )));
        }
        _ => {}
    }
    let rows = identity_rows(vault);
    let kind_ok = |k: &str| kind.is_none_or(|want| want == k);
    let key = norm(r);
    let key_md = norm(&format!("{r}.md"));
    let exact: Vec<&(String, String, String, String, String)> = rows.iter().filter(|x| kind_ok(&x.4) && (x.0 == r || norm(&x.1) == key || norm(&x.1) == key_md)).collect();
    let pick = |id: &str| vault.index.get_summary(id).ok().flatten().ok_or_else(|| fail(format!("not found: {r}")));
    if let Some(x) = exact.first() {
        return pick(&x.0);
    }
    let mut found: Vec<&(String, String, String, String, String)> = Vec::new();
    if r.contains('/') {
        found = rows
            .iter()
            .filter(|x| kind_ok(&x.4) && { let p = norm(&x.1); p.ends_with(&format!("/{key}")) || p.ends_with(&format!("/{key_md}")) })
            .collect();
    }
    if found.is_empty() {
        let bare = norm(r.trim_end_matches(".md"));
        found = rows.iter().filter(|x| kind_ok(&x.4) && (norm(&x.2) == bare || norm(&x.3) == bare)).collect();
    }
    match found.len() {
        1 => pick(&found[0].0),
        0 => {
            let near = nearest(vault, r, 5);
            let hint = if near.is_empty() {
                "Use search_nodes or list_nodes to find it.".to_string()
            } else {
                format!(
                    "Closest matches: {}. Pass one of these paths as the reference.",
                    near.iter().map(|n| format!("`{}`", n["path"].as_str().unwrap_or(""))).collect::<Vec<_>>().join(", ")
                )
            };
            Err(fail(format!("not found: `{r}`{}. {hint}", kind.map(|k| format!(" (a {k})")).unwrap_or_default())))
        }
        n => {
            let mut c: Vec<&(String, String, String, String, String)> = found;
            c.sort_by_key(|x| (x.1.matches('/').count(), x.1.len()));
            Err(fail(format!(
                "ambiguous reference `{r}`: {n} files have this name. Pass the path instead, e.g. `{}`. Candidates: {}{}",
                c[0].1,
                c.iter().take(8).map(|x| format!("`{}`", x.1)).collect::<Vec<_>>().join(", "),
                if n > 8 { format!(" and {} more (list_nodes with folder narrows them)", n - 8) } else { String::new() }
            )))
        }
    }
}

/// Before an original tool runs: resolve the reference arguments it takes so
/// that NFC/NFD and folder-qualified names work, and stop on ambiguity.
pub fn fix_refs(vault: &Vault, name: &str, args: &mut Value) -> Result<(), ToolError> {
    let keys: &[(&str, Option<&str>)] = match name {
        "write_note" | "propose_note" => &[("ref", Some("markdown")), ("id", Some("markdown"))],
        "link_nodes" => &[("source", None), ("target", None)],
        "move_note" | "get_page_state" => &[("ref", None)],
        "upsert_task" => &[("id", Some("markdown"))],
        "get_canvas_topology" => &[("ref", Some("canvas"))],
        "edit_canvas" => &[("canvas", Some("canvas"))],
        _ => return Ok(()),
    };
    for (key, kind) in keys {
        let Some(r) = s_arg(args, key).map(str::to_string) else { continue };
        match resolve_ref(vault, &r, *kind) {
            Ok(n) => {
                let suffix = r.find(['#', '|']).map(|i| r[i..].to_string()).unwrap_or_default();
                args[*key] = json!(format!("{}{suffix}", n.path));
            }
            Err(ToolError::Failed(m)) if m.starts_with("ambiguous") => return Err(ToolError::Failed(m)),
            // Unknown names are left to the tool (a board's note name, a new link target).
            Err(_) => {}
        }
    }
    Ok(())
}

/// Turn a terse "not found" from an original tool into one that helps.
pub fn explain_error(vault: &Vault, args: &Value, message: String) -> String {
    if !message.starts_with("not found") || message.contains("Closest matches") {
        return message;
    }
    let wanted = ["ref", "id", "source", "target", "canvas", "asset", "template", "database", "row"]
        .iter()
        .filter_map(|k| s_arg(args, k))
        .find(|v| message.contains(*v))
        .map(str::to_string)
        .unwrap_or_else(|| message.trim_start_matches("not found:").trim().trim_matches('`').to_string());
    let near = nearest(vault, &wanted, 5);
    if near.is_empty() {
        format!("{message}. Use search_nodes or list_nodes to find the right path.")
    } else {
        format!(
            "{message}. Closest matches: {}. Pass one of these paths.",
            near.iter().map(|n| format!("`{}`", n["path"].as_str().unwrap_or(""))).collect::<Vec<_>>().join(", ")
        )
    }
}

// ---------------------------------------------------------------------------
// Search

static STOP: Lazy<HashSet<&'static str>> = Lazy::new(|| {
    "a an and are as at be by can do does for find from get have how i in is it me my of on or our show tell that the this to was we what when where which who why will with you your all any about everything anything there their them should would could please give list need want know \
     der die das den dem des ein eine einen einem einer und oder ist sind war wie was wer wo wann warum welche welcher welches für mit von zu zum zur im in am an auf aus bei nach über unter vor ich du er sie es wir ihr mein meine unser unsere haben hat habe gibt gib zeig zeige mir uns alle alles etwas noch schon auch nur nicht kein keine bitte muss müssen soll sollen kann können werden wird mal dann denn ob man sich"
        .split_whitespace()
        .collect()
});

fn terms(query: &str) -> Vec<String> {
    query
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|t| t.trim_matches('-').to_lowercase())
        .filter(|t| !t.is_empty())
        .collect()
}

fn content_terms(query: &str) -> Vec<String> {
    let all = terms(query);
    let kept: Vec<String> = all.iter().filter(|t| !STOP.contains(t.as_str()) && t.chars().count() > 1).cloned().collect();
    if kept.is_empty() {
        all
    } else {
        kept
    }
}

/// A light stem for the OR fallback: long words lose their last letters so
/// "experiments" also finds "Experiment" and "Preise" finds "Preis".
fn stem(w: &str) -> String {
    let n = w.chars().count();
    let keep = if n >= 8 { n - 2 } else if n >= 6 { n - 1 } else { n };
    w.chars().take(keep).collect()
}

fn or_fulltext(vault: &Vault, words: &[String], limit: usize) -> Vec<NodeSummary> {
    let expr = words.iter().take(12).map(|w| format!("\"{}\"*", stem(w).replace('"', ""))).collect::<Vec<_>>().join(" OR ");
    if expr.is_empty() {
        return vec![];
    }
    // --- performance --- ranked on the FTS table alone, snippets only for the top rows
    let terms: Vec<String> = words.iter().take(12).map(|w| stem(w)).collect();
    let Ok(mut hits) = vault.index.search_fts_expression(&expr, &terms, limit * 3) else { return vec![] };
    vault
        .index
        .read(|c| {
            // Notes with the rarer words first ("UStVA" beats "fällig"), BM25 breaks ties.
            let total: f64 = c.query_row("SELECT COUNT(*) FROM nodes", [], |r| r.get::<_, i64>(0))? as f64;
            // --- performance --- FTS rowids (no content lookups); the index stores
            // each note's full-text row under the note's own rowid.
            let mut rowid_of: HashMap<i64, String> = HashMap::new();
            for h in &hits {
                if let Ok(r) = c.query_row("SELECT rowid FROM nodes WHERE id = ?1", [&h.id], |r| r.get::<_, i64>(0)) {
                    rowid_of.insert(r, h.id.clone());
                }
            }
            let mut weight: HashMap<String, f64> = HashMap::new();
            for w in words.iter().take(12) {
                let q = format!("\"{}\"*", stem(w).replace('"', ""));
                let mut st = c.prepare_cached("SELECT rowid FROM nodes_fts WHERE nodes_fts MATCH ?1 LIMIT 5000")?;
                let ids: Vec<i64> = st.query_map([&q], |r| r.get(0))?.collect::<Result<_, _>>()?;
                let idf = (1.0 + total / ids.len().max(1) as f64).ln();
                for id in ids {
                    if let Some(node) = rowid_of.get(&id) {
                        *weight.entry(node.clone()).or_default() += idf;
                    }
                }
            }
            hits.sort_by(|a, b| {
                let (wa, wb) = (weight.get(&a.id).copied().unwrap_or(0.0), weight.get(&b.id).copied().unwrap_or(0.0));
                wb.partial_cmp(&wa).unwrap_or(std::cmp::Ordering::Equal).then(b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
            });
            hits.truncate(limit);
            Ok(hits)
        })
        .unwrap_or_default()
}

fn matches_filters(n: &NodeSummary, a: &Value) -> bool {
    let eq = |k: &str, v: Option<&str>| s_arg(a, k).is_none_or(|want| v.is_some_and(|v| v.eq_ignore_ascii_case(want)));
    eq("type", Some(&n.node_type))
        && eq("status", n.status.as_deref())
        && eq("project", n.project.as_deref())
        && s_arg(a, "tag").is_none_or(|t| n.tags.iter().any(|x| x.eq_ignore_ascii_case(t.trim_start_matches('#'))))
}

fn search(vault: &Vault, a: &Value) -> Result<Value, ToolError> {
    let query = s_arg(a, "query").ok_or_else(|| invalid("missing field `query` (2–4 keywords work best)"))?.to_string();
    if query.chars().count() > 1000 {
        return Err(invalid("`query` is longer than 1000 characters; use 2–4 keywords"));
    }
    let mode: SearchMode = match s_arg(a, "mode") {
        None => SearchMode::Hybrid,
        Some(m) => serde_json::from_value(json!(m)).map_err(|_| invalid(format!("unknown mode `{m}`: hybrid, fulltext or semantic")))?,
    };
    let limit = u_arg(a, "limit").unwrap_or(10).clamp(1, 50);
    let folders = list_arg(a, "folder");
    let exclude = list_arg(a, "exclude");
    let client = s_arg(a, "client").map(str::to_string);
    let dedupe = b_arg(a, "dedupe").unwrap_or(true);
    let fetch = (limit * 5 + 30).min(200);
    let filter = NodeFilter { limit: Some(fetch), ..Default::default() };
    let words = content_terms(&query);
    let mut fulltext_mode = "none";
    let mut ft: Vec<NodeSummary> = vec![];
    if mode != SearchMode::Semantic {
        // --- performance --- all words only; the OR fallback and its explanation follow here
        ft = vault.index.search_fulltext_all_words(&words.join(" "), &filter)?;
        fulltext_mode = "and";
        if ft.is_empty() && words.len() > 1 {
            ft = or_fulltext(vault, &words, fetch);
            fulltext_mode = if ft.is_empty() { "none" } else { "or" };
        } else if ft.is_empty() {
            fulltext_mode = "none";
        }
    }
    let sem = if mode == SearchMode::Fulltext { vec![] } else { vault.index.search(&query, &filter, SearchMode::Semantic)? };
    let sem_ids: HashMap<String, f64> = sem.iter().map(|h| (h.id.clone(), h.score.unwrap_or(0.0))).collect();
    let ft_ids: HashSet<String> = ft.iter().map(|h| h.id.clone()).collect();
    let fused: Vec<NodeSummary> = match mode {
        SearchMode::Fulltext => ft,
        SearchMode::Semantic => sem,
        SearchMode::Hybrid => {
            let k = 60.0;
            // Without the model the semantic leg is word overlap, which full text already ranks better:
            // it then only adds notes after the full-text hits.
            let sem_weight = if vault.index.embedder_name().contains("hash") && !ft.is_empty() { 0.0 } else { 1.0 };
            let mut scored: Vec<(f64, NodeSummary)> = Vec::new();
            for (rank, hit) in ft.into_iter().enumerate() {
                scored.push((1.2 / (k + rank as f64 + 1.0), hit));
            }
            for (rank, hit) in sem.into_iter().enumerate() {
                let add = sem_weight / (k + rank as f64 + 1.0);
                match scored.iter_mut().find(|(_, h)| h.id == hit.id) {
                    Some(e) => {
                        e.0 += add;
                        if e.1.snippet.as_deref().is_none_or(|s| !s.contains('«')) {
                            e.1.snippet = hit.snippet.clone();
                        }
                    }
                    None => scored.push((add, hit)),
                }
            }
            scored.sort_by(|x, y| y.0.partial_cmp(&x.0).unwrap_or(std::cmp::Ordering::Equal));
            scored
                .into_iter()
                .map(|(s, mut h)| {
                    h.score = Some((s * 1000.0).round() / 1000.0);
                    h
                })
                .collect()
        }
    };
    // Client (alias-aware), folder and exclude filters need the frontmatter.
    let fm: HashMap<String, Value> = if client.is_some() {
        let ids: Vec<String> = fused.iter().map(|h| h.id.clone()).collect();
        frontmatters(vault, &ids)
    } else {
        HashMap::new()
    };
    let filtered: Vec<NodeSummary> = fused
        .into_iter()
        .filter(|h| matches_filters(h, a) && in_folders(&h.path, &folders) && !excluded(&h.path, &exclude))
        .filter(|h| client.as_deref().is_none_or(|c| belongs_to_client(&Row { s: h.clone(), fm: fm.get(&h.id).cloned().unwrap_or(Value::Null) }, c)))
        .collect();
    let total = filtered.len();
    // Near-identical copies (research snapshots, v1/v2/v3) collapse into one hit.
    let mut out: Vec<(NodeSummary, Vec<String>)> = Vec::new();
    if dedupe {
        let ids: Vec<String> = filtered.iter().take(limit * 4).map(|h| h.id.clone()).collect();
        let texts = bodies(vault, &ids);
        let mut seen: HashMap<String, usize> = HashMap::new();
        for h in filtered.into_iter() {
            let body = texts.get(&h.id).map(String::as_str).unwrap_or("");
            let flat: String = body.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase().chars().take(4000).collect();
            let key = if flat.len() > 80 { content_hash(&flat) } else { format!("{}|{}", norm(&h.title), h.snippet.clone().unwrap_or_default()) };
            match seen.get(&key) {
                Some(&i) => {
                    if out[i].1.len() < 5 {
                        out[i].1.push(h.path.clone());
                    }
                }
                None => {
                    seen.insert(key, out.len());
                    out.push((h, vec![]));
                }
            }
            if out.len() >= limit && seen.len() >= limit {
                // Keep scanning a little for copies of what we have.
                if out.iter().map(|o| o.1.len()).sum::<usize>() > limit * 3 {
                    break;
                }
            }
        }
    } else {
        out = filtered.into_iter().map(|h| (h, vec![])).collect();
    }
    out.truncate(limit);
    let results: Vec<Value> = out
        .into_iter()
        .map(|(h, also)| {
            let mut v = lean(&h);
            v["why"] = json!(why(&h, &words, ft_ids.contains(&h.id), sem_ids.get(&h.id).copied()));
            if !also.is_empty() {
                v["also_in"] = json!(also);
            }
            v
        })
        .collect();
    let embedder = vault.index.embedder_name();
    let mut resp = json!({
        "query": query,
        "count": results.len(),
        "results": results,
        "fulltext": fulltext_mode,
        "semantic": if embedder.contains("hash") { format!("{embedder} (word overlap only; install the model under Agents for meaning search)") } else { embedder.to_string() },
    });
    if total > limit {
        resp["more"] = json!(format!("{} more hits; raise limit or narrow with folder/type/client", total - limit));
    }
    if resp["count"] == 0 {
        resp["hint"] = json!("No hits. Try 2–4 distinctive keywords, mode: \"semantic\" for other wordings, or list_nodes with folder/type filters.");
    }
    Ok(resp)
}

fn frontmatters(vault: &Vault, ids: &[String]) -> HashMap<String, Value> {
    let mut out = HashMap::new();
    for chunk in ids.chunks(400) {
        let sql = format!("SELECT id, frontmatter FROM nodes WHERE id IN ({})", vec!["?"; chunk.len()].join(","));
        let got: Vec<(String, String)> = vault
            .index
            .read(|c| {
                let mut st = c.prepare(&sql)?;
                let rows = st.query_map(rusqlite::params_from_iter(chunk.iter()), |r| Ok((r.get(0)?, r.get(1)?)))?;
                rows.collect()
            })
            .unwrap_or_default();
        out.extend(got.into_iter().map(|(i, f)| (i, serde_json::from_str(&f).unwrap_or(Value::Null))));
    }
    out
}

fn why(h: &NodeSummary, words: &[String], by_words: bool, by_meaning: Option<f64>) -> String {
    let mut parts = Vec::new();
    if by_words {
        let title = norm(&h.title);
        let snippet = h.snippet.as_deref().unwrap_or("").to_lowercase();
        let marked: Vec<String> = snippet.split('«').skip(1).filter_map(|s| s.split('»').next()).map(str::to_string).collect();
        let in_title: Vec<&String> = words.iter().filter(|w| title.contains(w.as_str())).collect();
        let in_text: Vec<&String> = words.iter().filter(|w| marked.iter().any(|m| m.starts_with(w.as_str()))).collect();
        if !in_title.is_empty() {
            parts.push(format!("title has {}", in_title.iter().map(|w| w.as_str()).collect::<Vec<_>>().join(", ")));
        }
        if !in_text.is_empty() {
            parts.push(format!("text has {}", in_text.iter().map(|w| w.as_str()).collect::<Vec<_>>().join(", ")));
        }
        if parts.is_empty() {
            parts.push("words match (tags or client)".into());
        }
    }
    if let Some(s) = by_meaning {
        parts.push(format!("similar meaning ({s:.2})"));
    }
    parts.join("; ")
}

// ---------------------------------------------------------------------------
// list_nodes

fn field_matches(fm: &Value, key: &str, want: &Value) -> bool {
    let got = fm.get(key).or_else(|| fm.as_object().and_then(|o| o.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v)));
    let Some(got) = got else { return false };
    let text = |v: &Value| match v {
        Value::String(s) => norm(s.trim_matches(['[', ']'])),
        other => norm(&other.to_string()),
    };
    match want {
        Value::String(w) if w == "*" => !got.is_null(),
        _ => {
            let w = text(want);
            match got {
                Value::Array(a) => a.iter().any(|x| text(x) == w),
                v => text(v) == w,
            }
        }
    }
}

fn list_nodes(vault: &Vault, a: &Value) -> Result<Value, ToolError> {
    let now = Local::now().naive_local();
    let folders = list_arg(a, "folder");
    let exclude = list_arg(a, "exclude");
    let after = s_arg(a, "modified_after").map(|s| parse_since(s, now).ok_or_else(|| invalid(format!("cannot read modified_after `{s}`; use YYYY-MM-DD or 7d")))).transpose()?;
    let before = s_arg(a, "modified_before").map(|s| parse_since(s, now).ok_or_else(|| invalid(format!("cannot read modified_before `{s}`")))).transpose()?;
    let sort = s_arg(a, "sort").unwrap_or("path");
    let limit = u_arg(a, "limit").unwrap_or(50).clamp(1, 500);
    let offset = u_arg(a, "offset").unwrap_or(0);
    let fields: Vec<(String, Value)> = a.get("field").and_then(Value::as_object).map(|o| o.iter().map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
    let client = s_arg(a, "client");
    let mut rows: Vec<Row> = all_rows(vault, s_arg(a, "kind"))?
        .into_iter()
        .filter(|r| in_folders(&r.s.path, &folders) && !excluded(&r.s.path, &exclude) && matches_filters(&r.s, a))
        .filter(|r| client.is_none_or(|c| belongs_to_client(r, c)))
        .filter(|r| fields.iter().all(|(k, v)| field_matches(&r.fm, k, v)))
        .collect();
    let need_time = after.is_some() || before.is_some() || matches!(sort, "modified" | "created");
    let mut times: HashMap<String, (Option<NaiveDateTime>, Option<NaiveDateTime>)> = HashMap::new();
    if need_time {
        for r in &rows {
            times.insert(r.s.id.clone(), (mtime(vault, &r.s.path), ctime(vault, &r.s.path)));
        }
        rows.retain(|r| {
            let m = times.get(&r.s.id).and_then(|t| t.0);
            after.is_none_or(|a| m.is_some_and(|m| m >= a)) && before.is_none_or(|b| m.is_some_and(|m| m < b))
        });
    }
    match sort {
        "title" => rows.sort_by_key(|r| norm(&r.s.title)),
        "modified" => rows.sort_by(|x, y| times.get(&y.s.id).and_then(|t| t.0).cmp(&times.get(&x.s.id).and_then(|t| t.0))),
        "created" => rows.sort_by(|x, y| times.get(&y.s.id).and_then(|t| t.1).cmp(&times.get(&x.s.id).and_then(|t| t.1))),
        "path" => rows.sort_by_key(|r| norm(&r.s.path)),
        other => return Err(invalid(format!("unknown sort `{other}`: path, title, modified or created"))),
    }
    let total = rows.len();
    let page: Vec<Value> = rows
        .iter()
        .skip(offset)
        .take(limit)
        .map(|r| {
            let mut v = lean(&r.s);
            if let Some(o) = v.as_object_mut() {
                o.remove("id");
            }
            let extra = client_values(&r.fm);
            if r.s.client.is_none() && !extra.is_empty() {
                v["client"] = json!(extra[0]);
            }
            if let Some((Some(m), _)) = times.get(&r.s.id) {
                v["modified"] = json!(fmt_time(*m));
            }
            v
        })
        .collect();
    let mut resp = json!({"total": total, "count": page.len(), "nodes": page});
    if offset + limit < total {
        resp["next_offset"] = json!(offset + limit);
    }
    // Files the index could not read would be invisible otherwise.
    if offset == 0 && client.is_none() && fields.is_empty() && s_arg(a, "status").is_none() && s_arg(a, "tag").is_none() {
        let missing = not_indexed(vault, &folders, &exclude, s_arg(a, "type"));
        if !missing.is_empty() {
            resp["not_indexed"] = json!(missing);
        }
    }
    if total == 0 {
        resp["hint"] = json!("Nothing matches. Check the folder spelling with list_nodes {} sorted by path, or drop a filter.");
    }
    Ok(resp)
}

// ---------------------------------------------------------------------------
// recent_changes

struct Change {
    path: String,
    title: Option<String>,
    at: NaiveDateTime,
    change: &'static str,
    by: String,
}

fn changes_since(vault: &Vault, since: NaiveDateTime, folders: &[String], exclude: &[String], client: Option<&str>) -> Result<Vec<Change>, ToolError> {
    let rows: Vec<Row> = all_rows(vault, None)?
        .into_iter()
        .filter(|r| in_folders(&r.s.path, folders) && !excluded(&r.s.path, exclude))
        .filter(|r| client.is_none_or(|c| belongs_to_client(r, c)))
        .collect();
    let log = vault.agent_actions(1000);
    // Latest logged action per path.
    let mut by_path: HashMap<String, (NaiveDateTime, String, String)> = HashMap::new();
    let mut removed: Vec<Change> = Vec::new();
    for a in log.iter().filter(|a| a.undone_at.is_none()) {
        let Ok(at) = NaiveDateTime::parse_from_str(&a.at, "%Y-%m-%dT%H:%M:%S") else { continue };
        if at < since {
            continue;
        }
        let who = if a.external { a.agent.clone().unwrap_or_else(|| "external edit".into()).replacen("External edit during", "external edit during", 1) } else { format!("agent:{}", a.agent.as_deref().unwrap_or("agent")) };
        for f in &a.files {
            if f.change == "removed" {
                if in_folders(&f.path, folders) && !excluded(&f.path, exclude) {
                    removed.push(Change { path: f.path.clone(), title: None, at, change: "removed", by: format!("{who} ({})", a.id) });
                }
                continue;
            }
            by_path.entry(f.path.clone()).or_insert((at, who.clone(), a.id.clone()));
        }
    }
    let mut synced: HashMap<String, (NaiveDateTime, String)> = HashMap::new();
    for op in vault.sync_oplog(1000) {
        let origin = op.get("origin").and_then(Value::as_str).unwrap_or("local");
        if origin == "local" {
            continue;
        }
        let (Some(path), Some(at)) = (op.get("path").and_then(Value::as_str), op.get("at").and_then(Value::as_str)) else { continue };
        let at = chrono::DateTime::parse_from_rfc3339(at).map(|t| t.with_timezone(&Local).naive_local()).or_else(|_| NaiveDateTime::parse_from_str(at, "%Y-%m-%dT%H:%M:%S"));
        if let Ok(at) = at {
            synced.insert(path.to_string(), (at, origin.to_string()));
        }
    }
    let mut out = removed;
    for r in rows {
        let Some(m) = mtime(vault, &r.s.path) else { continue };
        if m < since {
            continue;
        }
        let created = ctime(vault, &r.s.path).is_some_and(|c| c >= since);
        let by = match (by_path.get(&r.s.path), synced.get(&r.s.path)) {
            (Some((at, who, id)), _) if (m - *at).num_seconds().abs() <= 5 => format!("{who} ({id})"),
            (Some((_, who, id)), _) => format!("{who} ({id}), then edited by a person or another app"),
            (None, Some((at, dev))) if (m - *at).num_seconds().abs() <= 120 => format!("sync:{dev}"),
            _ => "person or other app".to_string(),
        };
        out.push(Change { path: r.s.path, title: Some(r.s.title), at: m, change: if created { "created" } else { "modified" }, by });
    }
    out.sort_by_key(|c| std::cmp::Reverse(c.at));
    Ok(out)
}

fn recent_changes(vault: &Vault, a: &Value) -> Result<Value, ToolError> {
    let now = Local::now().naive_local();
    let since_s = s_arg(a, "since").unwrap_or("7d");
    let since = parse_since(since_s, now).ok_or_else(|| invalid(format!("cannot read since `{since_s}`; use YYYY-MM-DD, today, 24h or 7d")))?;
    let limit = u_arg(a, "limit").unwrap_or(30).clamp(1, 200);
    let list = changes_since(vault, since, &list_arg(a, "folder"), &list_arg(a, "exclude"), s_arg(a, "client"))?;
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for c in &list {
        let key = c.by.split(" (").next().unwrap_or(&c.by).to_string();
        *counts.entry(key).or_default() += 1;
    }
    let total = list.len();
    let changes: Vec<Value> = list
        .into_iter()
        .take(limit)
        .map(|c| obj(vec![("path", Some(json!(c.path))), ("title", c.title.map(|t| json!(t))), ("at", Some(json!(fmt_time(c.at)))), ("change", Some(json!(c.change))), ("by", Some(json!(c.by)))]))
        .collect();
    let mut resp = json!({"since": fmt_time(since), "total": total, "by": counts, "changes": changes});
    if total > limit {
        resp["more"] = json!(format!("{} older changes; raise limit or narrow with folder", total - limit));
    }
    Ok(resp)
}

// ---------------------------------------------------------------------------
// open_items

#[derive(Debug, Clone)]
struct Item {
    text: String,
    path: String,
    line: Option<usize>,
    section: Option<String>,
    due: Option<NaiveDate>,
    owner: Option<String>,
    client: Option<String>,
    done: bool,
    kind: &'static str,
    status: Option<String>,
}

fn collect_items(vault: &Vault, a: &Value) -> Result<Vec<Item>, ToolError> {
    let today = Local::now().date_naive();
    let folders = list_arg(a, "folder");
    let exclude = list_arg(a, "exclude");
    let client = s_arg(a, "client");
    let include_done = b_arg(a, "include_done").unwrap_or(false);
    let include_templates = b_arg(a, "include_templates").unwrap_or(false);
    let rows: HashMap<String, Row> = all_rows(vault, Some("markdown"))?
        .into_iter()
        .filter(|r| in_folders(&r.s.path, &folders) && !excluded(&r.s.path, &exclude))
        .filter(|r| include_templates || !is_template(r))
        .filter(|r| client.is_none_or(|c| belongs_to_client(r, c)))
        .map(|r| (r.s.id.clone(), r))
        .collect();
    let boxes: Vec<(String, usize, String, bool)> = vault
        .index
        .read(|c| {
            let mut st = c.prepare("SELECT node_id, line, text, done FROM checkboxes ORDER BY node_id, line")?;
            let r = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as usize, r.get(2)?, r.get::<_, i64>(3)? != 0)))?;
            r.collect()
        })
        .map_err(|e| fail(e.to_string()))?;
    let boxes: Vec<_> = boxes.into_iter().filter(|b| rows.contains_key(&b.0) && (include_done || !b.3)).collect();
    let ids: Vec<String> = boxes.iter().map(|b| b.0.clone()).collect::<HashSet<_>>().into_iter().collect();
    let texts = bodies(vault, &ids);
    let mut offsets: HashMap<String, usize> = HashMap::new();
    let mut items = Vec::new();
    for (id, line, text, done) in boxes {
        let row = &rows[&id];
        let body = texts.get(&id).map(String::as_str).unwrap_or("");
        let off = *offsets.entry(id.clone()).or_insert_with(|| body_offset(vault, &row.s.path));
        let (due, owner) = parse_item(&text, today);
        let client = row.s.client.clone().or_else(|| client_values(&row.fm).into_iter().next());
        // Checkbox lines are 1-based body lines.
        items.push(Item { text, path: row.s.path.clone(), line: Some(off + line), section: heading_at(body, line.saturating_sub(1)), due, owner, client, done, kind: "checkbox", status: None });
    }
    if b_arg(a, "include_tasks").unwrap_or(true) {
        for r in rows.values() {
            let task_type = matches!(r.s.node_type.as_str(), "task" | "story" | "epic" | "subtask" | "bug");
            let done = crate::core::work::is_done(r.s.status.as_deref());
            if task_type && (include_done || !done) {
                let due = r.s.due_date.as_deref().and_then(|d| NaiveDate::parse_from_str(&d[..d.len().min(10)], "%Y-%m-%d").ok());
                let owner = r.fm.get("assignee").or(r.fm.get("owner")).and_then(Value::as_str).map(str::to_string);
                items.push(Item { text: r.s.title.clone(), path: r.s.path.clone(), line: None, section: None, due, owner, client: r.s.client.clone(), done, kind: "task", status: r.s.status.clone() });
            }
        }
    }
    if let Some(o) = s_arg(a, "owner") {
        let o = norm(o);
        items.retain(|i| i.owner.as_deref().is_some_and(|x| norm(x).contains(&o)));
    }
    if let Some(d) = s_arg(a, "due_before") {
        let d = NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| invalid(format!("due_before `{d}` must be YYYY-MM-DD")))?;
        items.retain(|i| i.due.is_some_and(|x| x <= d));
    }
    if let Some(q) = s_arg(a, "query") {
        let q = norm(q);
        items.retain(|i| norm(&i.text).contains(&q) || i.section.as_deref().is_some_and(|s| norm(s).contains(&q)));
    }
    items.sort_by(|x, y| (x.due.is_none(), x.due, &x.path, x.line).cmp(&(y.due.is_none(), y.due, &y.path, y.line)));
    Ok(items)
}

fn item_json(i: &Item) -> Value {
    obj(vec![
        ("text", Some(json!(i.text))),
        ("path", Some(json!(i.path))),
        ("line", i.line.map(|l| json!(l))),
        ("section", i.section.as_ref().map(|s| json!(s))),
        ("owner", i.owner.as_ref().map(|s| json!(s))),
        ("due", i.due.map(|d| json!(d.to_string()))),
        ("client", i.client.as_ref().map(|s| json!(s))),
        ("kind", (i.kind != "checkbox").then(|| json!(i.kind))),
        ("status", i.status.as_ref().map(|s| json!(s))),
        ("done", i.done.then_some(json!(true))),
    ])
}

fn open_items(vault: &Vault, a: &Value) -> Result<Value, ToolError> {
    let items = collect_items(vault, a)?;
    let limit = u_arg(a, "limit").unwrap_or(50).clamp(1, 500);
    let offset = u_arg(a, "offset").unwrap_or(0);
    let total = items.len();
    let today = Local::now().date_naive();
    let overdue = items.iter().filter(|i| i.due.is_some_and(|d| d < today) && !i.done).count();
    let page: Vec<Value> = items.iter().skip(offset).take(limit).map(item_json).collect();
    let notes = items.iter().map(|i| i.path.as_str()).collect::<HashSet<_>>().len();
    let mut resp = json!({"total": total, "overdue": overdue, "notes": notes, "count": page.len(), "items": page});
    if offset + limit < total {
        resp["next_offset"] = json!(offset + limit);
    }
    Ok(resp)
}

// ---------------------------------------------------------------------------
// context_pack

const KEY_NAMES: &[&str] = &["cockpit", "übersicht", "uebersicht", "overview", "readme", "steckbrief", "profil", "profile", "index", "dashboard", "navigator", "start", "home", "summary", "zusammenfassung"];

fn display(path: &str, title: &str) -> String {
    // Generic names ("00 Übersicht") get their folder in front.
    let generic = KEY_NAMES.iter().any(|k| norm(title).contains(k)) || title.chars().take(3).all(|c| c.is_ascii_digit() || c == ' ');
    match (generic, path.rsplit('/').nth(1)) {
        (true, Some(folder)) => format!("{folder} › {title}"),
        _ => title.to_string(),
    }
}

/// The useful start of a note body: no frontmatter, no H1, no Dataview or
/// comment blocks, at most `max` bytes.
fn excerpt(body: &str, max: usize) -> String {
    let mut out = String::new();
    let mut skip_fence = false;
    let mut in_comment = false;
    for line in body.lines() {
        let t = line.trim();
        if t.starts_with("```") {
            if skip_fence {
                skip_fence = false;
                continue;
            }
            if t.contains("dataview") || t.contains("query") || t.contains("compressed-json") || t.contains("json") {
                skip_fence = true;
                continue;
            }
        }
        if skip_fence {
            continue;
        }
        if t.starts_with("%%") {
            in_comment = !in_comment || t.len() > 2 && t.ends_with("%%") && t.len() > 4;
            continue;
        }
        if in_comment {
            continue;
        }
        if t.starts_with("# ") && out.is_empty() {
            continue;
        }
        if t.is_empty() && (out.is_empty() || out.ends_with("\n\n")) {
            continue;
        }
        if out.len() + line.len() + 1 > max {
            if out.is_empty() {
                let mut end = max.min(line.len());
                while !line.is_char_boundary(end) {
                    end -= 1;
                }
                out.push_str(&line[..end]);
            }
            out.push_str(" …");
            break;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim_end().to_string()
}

fn note_date(row: &Row) -> Option<NaiveDate> {
    for k in ["date", "datum", "start", "meeting_date", "created"] {
        if let Some(d) = row.fm.get(k).and_then(Value::as_str).and_then(|d| NaiveDate::parse_from_str(&d[..d.len().min(10)], "%Y-%m-%d").ok()) {
            if k != "created" {
                return Some(d);
            }
        }
    }
    let name = row.s.path.rsplit('/').next().unwrap_or("");
    ISO_DATE.find(name).and_then(|m| NaiveDate::parse_from_str(m.as_str(), "%Y-%m-%d").ok()).or_else(|| row.s.due_date.as_deref().and_then(|d| NaiveDate::parse_from_str(&d[..d.len().min(10)], "%Y-%m-%d").ok()))
}

static DECISION_LINE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)^\s*(?:[-*]\s*)?(?:\*\*)?(?:entscheidung|entschieden|beschluss|beschlossen|decision|decided)(?:\*\*)?\s*(?:\*\*)?[:：]\s*(.+)$").unwrap());

struct Pack {
    out: String,
    budget: usize,
}

impl Pack {
    fn section(&mut self, title: &str, lines: Vec<String>, cap: usize) {
        if lines.is_empty() {
            return;
        }
        let mut s = format!("\n## {title}\n");
        let mut n = 0;
        for l in &lines {
            if s.len() + l.len() + 1 > cap || self.out.len() + s.len() + l.len() + 1 > self.budget {
                break;
            }
            s.push_str(l);
            s.push('\n');
            n += 1;
        }
        if n < lines.len() {
            s.push_str(&format!("- … {} more\n", lines.len() - n));
        }
        if n > 0 {
            self.out.push_str(&s);
        }
    }
}

fn context_pack(vault: &Vault, a: &Value, max_tokens: Option<usize>) -> Result<Value, ToolError> {
    let budget_tokens = max_tokens.unwrap_or(2500).clamp(300, 20_000);
    let budget = budget_tokens * 4;
    let exclude = list_arg(a, "exclude");
    let (label, rows): (String, Vec<Row>) = {
        let all: Vec<Row> = all_rows(vault, None)?.into_iter().filter(|r| !excluded(&r.s.path, &exclude) && !is_template(r)).collect();
        if let Some(c) = s_arg(a, "client") {
            (format!("Client: {c}"), all.into_iter().filter(|r| belongs_to_client(r, c)).collect())
        } else if let Some(p) = s_arg(a, "project") {
            let rows: Vec<Row> = all
                .into_iter()
                .filter(|r| {
                    r.s.project.as_deref().is_some_and(|x| same_name(x, p))
                        || r.fm.get("project").and_then(Value::as_str).is_some_and(|x| same_name(x.trim_matches(['[', ']']), p))
                        || r.s.path.split('/').any(|seg| same_name(seg, p))
                        || same_name(&r.s.title, p)
                })
                .collect();
            (format!("Project: {p}"), rows)
        } else if let Some(f) = s_arg(a, "folder") {
            (format!("Folder: {f}"), all.into_iter().filter(|r| glob_match(f, &r.s.path)).collect())
        } else {
            return Err(invalid("give one of `client`, `project` or `folder`"));
        }
    };
    if rows.is_empty() {
        let what = s_arg(a, "client").or(s_arg(a, "project")).or(s_arg(a, "folder")).unwrap_or("");
        let near = nearest(vault, what, 5);
        return Err(fail(format!(
            "not found: nothing belongs to `{what}`. {}",
            if near.is_empty() { "Check the name with list_nodes.".to_string() } else { format!("Closest names: {}", near.iter().map(|n| format!("`{}`", n["path"].as_str().unwrap_or(""))).collect::<Vec<_>>().join(", ")) }
        )));
    }
    // The common folder of the scope (e.g. "20 Mandate/Acme").
    let root = {
        let mut counts: HashMap<String, usize> = HashMap::new();
        for r in &rows {
            let segs: Vec<&str> = r.s.path.split('/').collect();
            for i in 1..segs.len() {
                *counts.entry(segs[..i].join("/")).or_default() += 1;
            }
        }
        counts.into_iter().filter(|(_, n)| *n * 2 >= rows.len()).max_by_key(|(k, n)| (*n, k.len())).map(|(k, _)| k)
    };
    let now = Local::now().naive_local();
    let today = now.date();
    let ids: Vec<String> = rows.iter().map(|r| r.s.id.clone()).collect();
    let texts = bodies(vault, &ids);
    let in_scope: HashSet<&str> = rows.iter().map(|r| r.s.id.as_str()).collect();
    // Backlinks from inside the scope rank key notes.
    let links: Vec<(String, String)> = vault
        .index
        .read(|c| {
            let mut st = c.prepare("SELECT source_id, target_id FROM links WHERE target_id IS NOT NULL")?;
            let r = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            r.collect()
        })
        .unwrap_or_default();
    let mut inbound: HashMap<&str, usize> = HashMap::new();
    for (s, t) in &links {
        if in_scope.contains(s.as_str()) && in_scope.contains(t.as_str()) && s != t {
            *inbound.entry(t.as_str()).or_default() += 1;
        }
    }
    let depth0 = root.as_deref().map(|r| r.matches('/').count() + 1).unwrap_or(0);
    let mut key: Vec<(f64, &Row)> = rows
        .iter()
        .filter(|r| r.s.kind == "markdown")
        .map(|r| {
            let t = norm(&r.s.title);
            let mut score = 0.0;
            if KEY_NAMES.iter().any(|k| t.contains(k)) {
                score += 5.0;
            }
            if matches!(r.s.node_type.as_str(), "client" | "customer" | "project" | "index" | "product") || r.fm.get("type").and_then(Value::as_str).is_some_and(|x| matches!(x, "customer" | "client" | "project" | "index")) {
                score += 3.0;
            }
            let depth = r.s.path.matches('/').count().saturating_sub(depth0) as f64;
            score -= depth * 0.8;
            score += (*inbound.get(r.s.id.as_str()).unwrap_or(&0) as f64).min(10.0) * 0.4;
            (score, r)
        })
        .collect();
    key.sort_by(|x, y| y.0.partial_cmp(&x.0).unwrap_or(std::cmp::Ordering::Equal).then(x.1.s.path.cmp(&y.1.s.path)));

    let mut pack = Pack { out: String::new(), budget };
    let open_args = {
        let mut o = json!({"exclude": exclude});
        if let Some(c) = s_arg(a, "client") {
            o["client"] = json!(c);
        } else if let Some(r) = &root {
            o["folder"] = json!(r);
        }
        o
    };
    let items = collect_items(vault, &open_args).unwrap_or_default();
    let overdue = items.iter().filter(|i| i.due.is_some_and(|d| d < today)).count();
    pack.out.push_str(&format!(
        "# Context pack · {label}\n_{} notes{}{} · {} open items{} · as of {}_\n",
        rows.len(),
        root.as_deref().map(|r| format!(" in `{r}`")).unwrap_or_default(),
        {
            let boards = rows.iter().filter(|r| r.s.kind == "canvas").count();
            if boards > 0 { format!(", {boards} boards") } else { String::new() }
        },
        items.len(),
        if overdue > 0 { format!(" ({overdue} overdue)") } else { String::new() },
        fmt_time(now)
    ));

    // Reserve shares; key notes take what is left at the end.
    let share = |p: f64| ((budget as f64) * p) as usize;
    let mut later = Pack { out: String::new(), budget: budget.saturating_sub(pack.out.len()) };
    let item_lines: Vec<String> = items
        .iter()
        .map(|i| {
            let mut l = format!("- [ ] {}", i.text.trim());
            if let Some(o) = &i.owner {
                if !i.text.contains(o.as_str()) {
                    l.push_str(&format!(" — {o}"));
                }
            }
            if let Some(d) = i.due {
                l.push_str(&format!(" (due {d}{})", if d < today { ", overdue" } else { "" }));
            }
            l.push_str(&format!(" [{}{}]", i.path, i.line.map(|n| format!(":{n}")).unwrap_or_default()));
            l
        })
        .collect();
    later.section("Open items", item_lines, share(0.22));

    // Decisions: decision notes and "Entscheidung: …" lines, newest first.
    let mut decisions: Vec<(Option<NaiveDate>, String)> = Vec::new();
    for r in rows.iter().filter(|r| r.s.kind == "markdown") {
        let p = norm(&r.s.path);
        let body = texts.get(&r.s.id).map(String::as_str).unwrap_or("");
        let date = note_date(r);
        if r.s.node_type == "decision" || r.fm.get("type").and_then(Value::as_str) == Some("decision") || (p.contains("entscheid") || p.contains("decision") || p.contains("/adr")) && !KEY_NAMES.iter().any(|k| norm(&r.s.title).contains(k)) {
            let first = excerpt(body, 160).lines().find(|l| !l.trim().is_empty() && !l.starts_with('#')).unwrap_or("").to_string();
            decisions.push((date, format!("- {}{}: {} [{}]", date.map(|d| format!("{d} ")).unwrap_or_default(), r.s.title, first.trim_start_matches(['-', ' ']), r.s.path)));
        }
        for (i, line) in body.lines().enumerate() {
            if let Some(c) = DECISION_LINE.captures(line) {
                decisions.push((date, format!("- {}{} [{}:{}]", date.map(|d| format!("{d} ")).unwrap_or_default(), c[1].trim(), r.s.path, body_offset(vault, &r.s.path) + i + 1)));
            }
        }
    }
    decisions.sort_by_key(|d| std::cmp::Reverse(d.0));
    decisions.dedup_by(|a, b| a.1 == b.1);
    later.section("Recent decisions", decisions.into_iter().map(|d| d.1).collect(), share(0.12));

    // Meetings: next ones and the last one.
    let mut meetings: Vec<(NaiveDate, &Row)> = rows
        .iter()
        .filter(|r| {
            let p = norm(&r.s.path);
            r.s.kind == "markdown" && (matches!(r.s.node_type.as_str(), "meeting" | "event") || r.fm.get("type").and_then(Value::as_str).is_some_and(|t| t == "meeting") || p.contains("meeting") || p.contains("besprechung") || p.contains("termin"))
        })
        .filter_map(|r| note_date(r).map(|d| (d, r)))
        .collect();
    meetings.sort_by_key(|m| m.0);
    let mut meeting_lines: Vec<String> = meetings.iter().filter(|m| m.0 >= today).take(5).map(|(d, r)| format!("- {d} upcoming: {} [{}]", r.s.title, r.s.path)).collect();
    if let Some((d, r)) = meetings.iter().rev().find(|m| m.0 < today) {
        let body = texts.get(&r.s.id).map(String::as_str).unwrap_or("");
        meeting_lines.push(format!("- {d} last: {} — {} [{}]", r.s.title, excerpt(body, 220).replace('\n', " "), r.s.path));
    }
    later.section("Meetings", meeting_lines, share(0.1));

    // Recent changes (14 days).
    let since = now - Duration::days(14);
    let scope_paths: HashSet<&str> = rows.iter().map(|r| r.s.path.as_str()).collect();
    let changes = changes_since(vault, since, &[], &exclude, None).unwrap_or_default();
    let change_lines: Vec<String> = changes
        .into_iter()
        .filter(|c| scope_paths.contains(c.path.as_str()))
        .take(10)
        .map(|c| format!("- {} {} {} by {} [{}]", fmt_time(c.at), c.change, c.title.unwrap_or_default(), c.by, c.path))
        .collect();
    later.section("Changed in the last 14 days", change_lines, share(0.1));

    // Planned tasks with the critical path (UnboundSlate task notes).
    if let Some(c) = s_arg(a, "client") {
        if let Ok(work) = vault.work_items(Some(c), None) {
            let open: Vec<_> = work.iter().filter(|w| !w.done).collect();
            let mut lines = Vec::new();
            let critical: Vec<&str> = open.iter().filter(|w| w.schedule.as_ref().is_some_and(|s| s.critical)).map(|w| w.task.title.as_str()).collect();
            let late: Vec<&str> = open.iter().filter(|w| w.schedule.as_ref().is_some_and(|s| s.late)).map(|w| w.task.title.as_str()).collect();
            if !critical.is_empty() {
                lines.push(format!("- Critical path: {}", critical.join(" → ")));
            }
            if !late.is_empty() {
                lines.push(format!("- Late: {}", late.join(", ")));
            }
            for w in open.iter().take(6) {
                lines.push(format!("- {} ({}{}) [{}]", w.task.title, w.task.status.as_deref().unwrap_or("open"), w.task.due_date.as_deref().map(|d| format!(", due {d}")).unwrap_or_default(), w.task.path));
            }
            later.section("Planned tasks", lines, share(0.08));
        }
    }

    // Boards in scope, described.
    let mut board_lines = Vec::new();
    for r in rows.iter().filter(|r| r.s.kind == "canvas").take(4) {
        if let Ok(Some((_, topo))) = vault.index.canvas(&r.s.id) {
            let md = topo.markdown.lines().filter(|l| !l.trim().is_empty() && !l.starts_with("# ")).take(8).collect::<Vec<_>>().join(" ");
            board_lines.push(format!("- {} ({} items, {} connections): {} [{}]", r.s.title, topo.nodes.len(), topo.edges.len(), md.chars().take(400).collect::<String>(), r.s.path));
        }
    }
    later.section("Boards", board_lines, share(0.08));

    // PDF highlights of assets in scope (or under the scope folder).
    let mut hl_lines = Vec::new();
    if let Ok(layers) = vault.index.annotation_layers(None) {
        for layer in layers.into_iter().filter(|l| scope_paths.contains(l.asset.as_str()) || root.as_deref().is_some_and(|r| glob_match(r, &l.asset))) {
            for h in crate::core::annotations::extract(&layer).into_iter().take(4) {
                let Some(text) = h.text.as_deref().filter(|t| !t.trim().is_empty()) else { continue };
                let note = h.note.as_deref().map(|n| format!(" — {n}")).unwrap_or_default();
                hl_lines.push(format!("- p.{} “{}”{note} [{}]", h.page, text.chars().take(200).collect::<String>(), layer.asset));
            }
        }
    }
    later.section("PDF highlights", hl_lines, share(0.07));

    // Key notes get the rest of the budget.
    let rest = budget.saturating_sub(pack.out.len() + later.out.len() + 40);
    let picks: Vec<&Row> = key.iter().take(5).map(|k| k.1).collect();
    let per = if picks.is_empty() { 0 } else { (rest / picks.len()).clamp(200, 2400) };
    let mut key_lines = Vec::new();
    let mut used = 0;
    for r in picks {
        if used + 120 > rest {
            break;
        }
        let body = texts.get(&r.s.id).map(String::as_str).unwrap_or("");
        let text = excerpt(body, per.min(rest - used).saturating_sub(80));
        let entry = format!("### {} [{}]\n{}", display(&r.s.path, &r.s.title), r.s.path, text);
        used += entry.len() + 1;
        key_lines.push(entry);
    }
    let mut key_pack = Pack { out: String::new(), budget: rest + 40 };
    key_pack.section("Key notes", key_lines, rest + 40);
    pack.out.push_str(&key_pack.out);
    pack.out.push_str(&later.out);
    let mut md = pack.out;
    if md.len() > budget {
        let mut end = budget;
        while !md.is_char_boundary(end) {
            end -= 1;
        }
        md.truncate(end);
        md.push_str("\n… (budget reached)");
    }
    Ok(json!({
        "scope": obj(vec![("label", Some(json!(label))), ("folder", root.map(|r| json!(r))), ("notes", Some(json!(rows.len())))]),
        "tokens_est": md.len().div_ceil(4),
        "markdown": md,
    }))
}

// ---------------------------------------------------------------------------
// Compact node context and schema

fn outline(body: &str) -> Vec<String> {
    let mut fence = false;
    body.lines()
        .filter_map(|l| {
            let t = l.trim_start();
            if t.starts_with("```") {
                fence = !fence;
            }
            if fence {
                return None;
            }
            let h = t.chars().take_while(|c| *c == '#').count();
            (h > 0 && h <= 4 && t.chars().nth(h) == Some(' ')).then(|| format!("{} {}", "#".repeat(h), t[h..].trim()))
        })
        .collect()
}

pub fn node_context(vault: &Vault, a: &Value, budget: budget::Budget) -> Result<Value, ToolError> {
    let reference = s_arg(a, "ref").or(s_arg(a, "id")).or(s_arg(a, "path")).ok_or_else(|| invalid("missing field `ref` (a path, id, file name or title)"))?;
    let node = resolve_ref(vault, reference, None)?;
    if budget.full {
        let ctx = vault.node_context(&node.path)?;
        // --- history --- inline comments are part of the note context
        let mut v = serde_json::to_value(ctx).map_err(|e| fail(e.to_string()))?;
        if let Some(c) = vault.comments_for_agents(&node.path) {
            v["comments"] = c;
        }
        return Ok(v);
    }
    let include: HashSet<String> = {
        let l = list_arg(a, "include");
        if l.is_empty() {
            ["body", "links", "backlinks", "transclusions", "topology"].iter().map(|s| s.to_string()).collect()
        } else if l.iter().any(|x| x == "all") {
            ["body", "outline", "links", "backlinks", "mentions", "related", "transclusions", "topology"].iter().map(|s| s.to_string()).collect()
        } else {
            l.into_iter().collect()
        }
    };
    let body = vault.index.body(&node.id)?.unwrap_or_default();
    let mut fm = vault.index.frontmatter_json(&node.id)?.unwrap_or(Value::Null);
    if let Some(o) = fm.as_object_mut() {
        o.retain(|_, v| !(v.is_null() || v.as_array().is_some_and(|x| x.is_empty())));
    }
    let mut out = json!({"node": lean(&node), "frontmatter": fm});
    // --- history --- open comment threads on the note (quote, anchor state, conversation)
    if node.kind == "markdown" {
        if let Some(c) = vault.comments_for_agents(&node.path) {
            out["comments"] = c;
        }
    }
    // --- data safety --- the secret warning survives the compact view
    if let Some(w) = super::super::core::secret_scan::warning(&body) {
        out["secrets_warning"] = json!(w);
    }
    let sections = list_arg(a, "section");
    if !sections.is_empty() {
        let mut parts = Vec::new();
        for s in &sections {
            match markdown::section_under_heading(&body, s) {
                Some(text) => parts.push(format!("## {s}\n\n{text}")),
                None => return Err(fail(format!("not found: section `{s}` in {}. Sections: {}", node.path, outline(&body).join(" | ")))),
            }
        }
        out["body"] = json!(parts.join("\n\n"));
    } else if include.contains("body") && node.kind != "canvas" {
        out["body"] = json!(body);
        if body.len() > budget.bytes() / 2 || include.contains("outline") {
            out["outline"] = json!(outline(&body));
        }
    } else if include.contains("outline") {
        out["outline"] = json!(outline(&body));
    }
    if include.contains("links") {
        let mut seen = HashSet::new();
        let outgoing = vault.index.outgoing(&node.id)?;
        let unresolved = outgoing.iter().filter(|l| l.target_id.is_none()).count();
        let paths: HashMap<String, String> = {
            // --- performance --- look up only the linked notes (was: every node of the vault)
            let ids: HashSet<String> = outgoing.iter().filter_map(|l| l.target_id.clone()).collect();
            ids.into_iter().filter_map(|id| vault.index.get_summary(&id).ok().flatten().map(|n| (id, n.path))).collect()
        };
        let list: Vec<Value> = outgoing
            .iter()
            .filter(|l| seen.insert((l.target.clone(), l.kind.clone())))
            .take(40)
            .map(|l| {
                obj(vec![
                    ("target", Some(json!(l.target))),
                    ("path", l.target_id.as_ref().and_then(|i| paths.get(i)).map(|p| json!(p))),
                    ("kind", (l.kind != "link").then(|| json!(l.kind))),
                    ("unresolved", l.target_id.is_none().then_some(json!(true))),
                ])
            })
            .collect();
        out["links"] = json!({"count": outgoing.len(), "unresolved": unresolved, "items": list});
    }
    if include.contains("backlinks") {
        let back = vault.index.backlinks(&node.id)?;
        let mut seen = HashSet::new();
        let list: Vec<Value> = back
            .iter()
            .filter(|l| seen.insert(l.source_path.clone()))
            .take(20)
            .map(|l| obj(vec![("path", Some(json!(l.source_path))), ("title", Some(json!(l.source_title))), ("line", l.line.map(|x| json!(x)))]))
            .collect();
        out["backlinks"] = json!({"count": back.len(), "notes": seen.len(), "items": list});
    }
    if include.contains("transclusions") && body.contains("![[") {
        let t: Vec<Value> = vault
            .transclusions(&body, &node.path)
            .into_iter()
            .map(|t| obj(vec![("target", Some(json!(t.target))), ("content", t.content.map(|c| json!(excerpt(&c, 600))))]))
            .collect();
        out["transclusions"] = json!(t);
    }
    let blockers = vault.index.open_blockers(&node.id)?;
    if !blockers.is_empty() {
        out["open_blockers"] = json!(blockers);
    }
    if include.contains("mentions") {
        let m = vault.index.unlinked_mentions(&node.id)?;
        out["unlinked_mentions"] = json!({"count": m.len(), "items": m.iter().take(10).map(|n| json!({"path": n.path, "title": n.title})).collect::<Vec<_>>()});
    }
    if include.contains("related") {
        let r = vault.related(&node, &body, 5);
        out["related"] = json!(r.iter().map(|n| json!({"path": n.path, "title": n.title})).collect::<Vec<_>>());
    }
    if node.kind == "canvas" && include.contains("topology") {
        if let Some((_, topo)) = vault.index.canvas(&node.id)? {
            out["board"] = json!({"markdown": topo.markdown, "items": topo.nodes.len(), "connections": topo.edges.len(), "more": "get_canvas_topology for the graph and Mermaid"});
        }
    }
    let mut more = vec![];
    if !include.contains("mentions") {
        more.push("include: [\"mentions\", \"related\"]");
    }
    more.push("section: \"<heading>\"");
    more.push("detail: \"full\"");
    out["more"] = json!(more.join(" · "));
    Ok(out)
}

const TYPED_KEYS: &[&str] = &["id", "title", "type", "client", "project", "status", "priority_score", "due_date", "start_date", "duration_minutes", "gcal_event_id", "github_issue_url", "tags", "relations", "block_ids", "demo"];

pub fn schema(vault: &Vault, full: bool) -> Result<Value, ToolError> {
    let mut v = vault.schema()?;
    if full {
        return Ok(v);
    }
    let custom: Vec<Value> = vault
        .index
        .read(|c| {
            let mut st = c.prepare(
                "SELECT j.key, COUNT(*), (SELECT json_group_array(x) FROM (SELECT DISTINCT CAST(j2.value AS TEXT) AS x FROM nodes n2, json_each(n2.frontmatter) j2 WHERE j2.key = j.key AND j2.type IN ('text','integer','real') LIMIT 4)) \
                 FROM nodes n, json_each(n.frontmatter) j WHERE n.kind = 'markdown' GROUP BY j.key ORDER BY COUNT(*) DESC LIMIT 60",
            )?;
            let r = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, Option<String>>(2)?)))?;
            r.collect::<Result<Vec<_>, _>>()
        })
        .unwrap_or_default()
        .into_iter()
        .filter(|(k, _, _)| !TYPED_KEYS.contains(&k.as_str()))
        .take(20)
        .map(|(k, n, ex)| {
            let examples: Vec<String> = ex
                .and_then(|e| serde_json::from_str::<Vec<String>>(&e).ok())
                .unwrap_or_default()
                .into_iter()
                .take(3)
                .map(|x| x.chars().take(40).collect())
                .collect();
            json!(format!("{k} ({n}×){}", if examples.is_empty() { String::new() } else { format!(": {}", examples.join(", ")) }))
        })
        .collect();
    let trim_counts = |val: &Value, n: usize| -> Value {
        match val {
            Value::Object(o) => {
                let mut pairs: Vec<(&String, &Value)> = o.iter().collect();
                pairs.sort_by_key(|p| std::cmp::Reverse(p.1.as_u64()));
                Value::Object(pairs.into_iter().take(n).map(|(k, v)| (k.clone(), v.clone())).collect())
            }
            Value::Array(a) => Value::Array(a.iter().take(n).cloned().collect()),
            other => other.clone(),
        }
    };
    let mut top: BTreeMap<String, u64> = BTreeMap::new();
    if let Some(folders) = v.pointer("/vault/folders").and_then(Value::as_object) {
        for (f, n) in folders {
            *top.entry(f.split('/').next().unwrap_or("").to_string()).or_default() += n.as_u64().unwrap_or(0);
        }
    }
    let mut top: Vec<(String, u64)> = top.into_iter().collect();
    top.sort_by_key(|t| std::cmp::Reverse(t.1));
    let rules: Vec<Value> = identity_rows(vault)
        .into_iter()
        .filter(|r| {
            let t = norm(&r.3);
            t == "agents" || t == "claude" || t.contains("agent-grenzen") || t.contains("agent rules") || t.contains("ki-regeln") || t.contains("ai-agent") || t.contains("metadaten-leitfaden") || t.contains("conventions")
        })
        .take(6)
        .map(|r| json!(r.1))
        .collect();
    // Each field in one line: type, required, allowed values, values in use, note.
    let fm = v.get_mut("frontmatter").and_then(Value::as_object_mut);
    if let Some(fm) = fm {
        for (_, spec) in fm.iter_mut() {
            let Some(o) = spec.as_object() else { continue };
            let mut line = o.get("type").and_then(Value::as_str).unwrap_or("string").to_string();
            if o.get("required").and_then(Value::as_bool) == Some(true) {
                line.push_str(", required");
            }
            if let Some(f) = o.get("format").and_then(Value::as_str) {
                line.push_str(&format!(", {f}"));
            }
            if let Some(vals) = o.get("values").and_then(Value::as_array) {
                line.push_str(&format!("; values: {}", vals.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("|")));
            }
            match o.get("in_use").map(|u| trim_counts(u, 12)) {
                Some(Value::Object(m)) if !m.is_empty() => line.push_str(&format!("; in use: {}", m.iter().map(|(k, n)| format!("{k} ({n})")).collect::<Vec<_>>().join(", "))),
                Some(Value::Array(a)) if !a.is_empty() => line.push_str(&format!(
                    "; in use: {}",
                    a.iter().map(|x| x.get("tag").and_then(Value::as_str).map(str::to_string).or_else(|| x.as_str().map(str::to_string)).unwrap_or_default()).collect::<Vec<_>>().join(", ")
                )),
                _ => {}
            }
            if let Some(n) = o.get("note").and_then(Value::as_str) {
                line.push_str(&format!(" — {}", n.chars().take(90).collect::<String>()));
            }
            *spec = json!(line);
        }
    }
    let types = v.pointer("/vault/node_types_in_use").map(|t| trim_counts(t, 25)).unwrap_or(Value::Null);
    let conventions = v.pointer("/vault/conventions").cloned().unwrap_or(Value::Null);
    let client_hint = custom.iter().find(|c| c.as_str().is_some_and(|c| c.starts_with("customer ("))).map(|_| "this vault names clients in `customer:` and client folders; client filters of list_nodes, open_items, search_nodes and context_pack match them".to_string());
    Ok(json!({
        "frontmatter": v.get("frontmatter"),
        "custom_fields": custom,
        "client_field_note": client_hint,
        "body": v.get("body"),
        "vault": {"node_types_in_use": types, "top_folders": top.into_iter().take(25).map(|(f, n)| json!({"folder": f, "files": n})).collect::<Vec<_>>(), "conventions": conventions},
        "agent_rules_notes": rules,
        "files": v.get("files"),
        "platform": v.get("platform"), // --- windows ---
        "writing": v.get("writing"),
        "reading": {
            "list": "list_nodes (folder/type/status/client/date, no query)",
            "find": "search_nodes (2–4 keywords; folder/exclude)",
            "read": "get_node_context (compact; section, include)",
            "brief": "context_pack {client} for one-call client context",
            "todo": "open_items (checkboxes with owner and due)",
            "recent": "recent_changes {since}"
        },
        "more": "detail: \"full\" adds every folder and the canvas, database, page and calendar conventions"
    }))
}

// ---------------------------------------------------------------------------
// Dispatch

pub fn call(vault: &Vault, name: &str, a: &Value, agent: Option<&str>, budget: budget::Budget) -> Option<Result<Value, ToolError>> {
    let _ = agent;
    Some(match name {
        "list_nodes" => list_nodes(vault, a),
        "recent_changes" => recent_changes(vault, a),
        "open_items" => open_items(vault, a),
        "context_pack" => context_pack(vault, a, budget.max_tokens),
        "search_nodes" => search(vault, a),
        "get_node_context" => node_context(vault, a, budget),
        "get_schema" => schema(vault, budget.full),
        "get_agent_activity" => {
            let f = crate::core::review::ReviewFilter {
                agent: s_arg(a, "agent").map(str::to_string),
                tool: s_arg(a, "tool").map(str::to_string),
                path: s_arg(a, "path").map(str::to_string),
                state: s_arg(a, "state").map(str::to_string),
                limit: Some(u_arg(a, "limit").unwrap_or(20).clamp(1, 200)),
            };
            Ok(json!({"actions": vault.review_actions(&f)}))
        }
        "undo_agent_session" => {
            let who = match s_arg(a, "agent") {
                Some(w) => w,
                None => return Some(Err(invalid("missing field `agent`"))),
            };
            if b_arg(a, "dry_run").unwrap_or(false) {
                return Some(
                    vault
                        .undo_session_preview(who, s_arg(a, "since"), b_arg(a, "force").unwrap_or(false))
                        .map(|v| json!({"dry_run": true, "would_undo": v.len(), "actions": v}))
                        .map_err(ToolError::from),
                );
            }
            vault
                .undo_agent_session(who, s_arg(a, "since"), b_arg(a, "force").unwrap_or(false))
                .map(|v| json!({"undone": v.len(), "actions": v.iter().map(|x| json!({"id": x.id, "summary": x.summary})).collect::<Vec<_>>()}))
                .map_err(ToolError::from)
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn items_parse_owner_and_due() {
        let today = NaiveDate::from_ymd_opt(2026, 11, 25).unwrap();
        let (d, o) = parse_item("**Mara:** Vorschau erstellen. Fällig: 30.11.", today);
        assert_eq!((d, o.as_deref()), (NaiveDate::from_ymd_opt(2026, 11, 30), Some("Mara")));
        let (d, o) = parse_item("Angebot schicken @anna 📅 2026-12-03", today);
        assert_eq!((d, o.as_deref()), (NaiveDate::from_ymd_opt(2026, 12, 3), Some("anna")));
        let (d, o) = parse_item("Team Nord und Jonas: Muster fertigstellen bis 3.12.2026", today);
        assert_eq!((d, o.as_deref()), (NaiveDate::from_ymd_opt(2026, 12, 3), Some("Team Nord und Jonas")));
        assert_eq!(parse_item("plain item", today), (None, None));
    }

    #[test]
    fn since_accepts_dates_and_spans() {
        let now = NaiveDate::from_ymd_opt(2026, 11, 25).unwrap().and_hms_opt(12, 0, 0).unwrap();
        assert_eq!(parse_since("7d", now).unwrap(), now - Duration::days(7));
        assert_eq!(parse_since("2026-11-20", now).unwrap().to_string(), "2026-11-20 00:00:00");
        assert_eq!(parse_since("2026-11-20T10:30", now).unwrap().to_string(), "2026-11-20 10:30:00");
        assert_eq!(parse_since("today", now).unwrap().to_string(), "2026-11-25 00:00:00");
        assert!(parse_since("soon", now).is_none());
    }

    #[test]
    fn stop_words_leave_the_content_words() {
        assert_eq!(content_terms("find everything about pricing"), vec!["pricing"]);
        assert_eq!(content_terms("Wann ist die UStVA fällig?"), vec!["ustva", "fällig"]);
        assert_eq!(content_terms("the"), vec!["the"]);
    }

    #[test]
    fn excerpts_skip_noise() {
        let body = "# Title\n\n```dataview\nTABLE x\n```\n\nFirst paragraph.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
        let e = excerpt(body, 500);
        assert!(e.starts_with("First paragraph."), "{e}");
        assert!(e.contains("| 1 | 2 |"));
        assert!(excerpt(body, 20).ends_with('…'));
    }

    // -----------------------------------------------------------------------
    // End to end over MCP on a small synthetic consulting vault.

    use crate::mcp::protocol::McpServer;

    fn write(root: &std::path::Path, rel: &str, text: &str) {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    /// Obsidian-style vault: `customer:` instead of `client:`, client folders,
    /// a decomposed (NFD) file name, research copies and checkbox tasks.
    fn vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        let nfd = "U\u{308}bersicht";
        write(r, "01 Inbox/Idee Preismodell.md", "---\nstatus: draft\ntype: note\n---\n# Idee Preismodell\n\nStaffelpreise für Einstiegspakete.\n");
        write(r, "01 Inbox/Notiz alt.md", "---\nstatus: active\n---\nAlt.\n");
        write(r, "10 Firma/Fristenkalender.md", "# Fristen\n\nDie UStVA ist monatlich bis zum 10. fällig.\n");
        write(r, "10 Firma/Methoden/Preismodelle.md", "# Preismodelle\n\nStartpakete senken die Hürde. Preis nach Nutzen.\n");
        for v in ["v1", "v2"] {
            write(r, &format!("Recherche/Ergebnisse-{v}/Preismodelle.md"), "# Preismodelle\n\nStartpakete senken die Hürde. Preis nach Nutzen.\n");
        }
        write(r, "20 Mandate/Nordlicht/00 Kundenseite.md", "---\ntype: customer\ncustomer: Nordlicht\n---\n# Nordlicht Wohnbau\n\nKunde seit 2025. Ansprechpartnerin: Frau Berg.\n\n## Nächste Schritte\n\n- Ablage migrieren\n");
        write(r, &format!("20 Mandate/Nordlicht/02 Projekte/00 {nfd}.md"), "# Projekte\n\n| Projekt | Stand | Nächster Schritt |\n|---|---|---|\n| Belegerkennung | läuft | Testlauf Ordnerumstellung |\n");
        write(r, "20 Mandate/Nordlicht/05 Meetings/2026-11-22 – Ablage.md", "---\ncustomer: Nordlicht\ntype: meeting\n---\n# Ablage\n\nEntscheidung: Wir nutzen eine Ordnerstruktur nach Objekten.\n\n## Aufgaben\n\n- [ ] **Mara:** Testlauf Ordnerumstellung erstellen. Fällig: 30.11.2026\n- [x] Protokoll verschickt\n");
        write(r, "20 Mandate/Nordlicht/05 Meetings/2030-01-15 – Review.md", "---\ncustomer: Nordlicht\ntype: meeting\n---\n# Review\n\nAgenda folgt.\n");
        write(r, &format!("20 Mandate/Nordlicht/06 Maßnahmen/00 {nfd}.md"), "# Aufgaben\n\n## Ablage\n\n- [ ] Team Nord und Jonas: Muster fertigstellen bis 3.12.2026\n- [ ] @anna Zugänge prüfen\n");
        write(r, "20 Mandate/Bergmann/00 Kundenseite.md", "---\ntype: customer\ncustomer: Bergmann\n---\n# Bergmann Logistik\n\n- [ ] Angebot nachfassen\n");
        write(r, "40 Vorlagen/Meeting.md", "---\ntype: template\n---\n- [ ] Aufgabe aus der Vorlage\n");
        write(r, "40 Vorlagen/Protokoll.md", "---\ndate: {{date}}\ntype: meeting\n---\n# {{title}}\n\nAm {{date:DD.MM.YYYY}} um {{time}}.\n");
        write(r, "30 Produkte/Nordstern/00 Produktseite.md", "---\ntype: product\ncreated: {{date}}\n---\n# Nordstern\n");
        write(r, "30 Produkte/Café/00 Produktseite.md", "---\ntype: product\n---\n# Café\n");
        write(r, "90 Ablage/Sicherungsplan.canvas", r#"{"nodes":[{"id":"a","type":"text","text":"Backup täglich","x":0,"y":0,"width":200,"height":60},{"id":"b","type":"text","text":"Restore testen","x":300,"y":0,"width":200,"height":60}],"edges":[{"id":"e","fromNode":"a","toNode":"b","label":"prüft"}]}"#);
        let scene = crate::core::excalidraw::compress_to_base64(r#"{"type":"excalidraw","elements":[{"id":"r1","type":"rectangle","x":0,"y":0,"width":100,"height":50},{"id":"t1","type":"text","x":5,"y":5,"width":90,"height":20,"text":"Posteingang","containerId":"r1"},{"id":"r2","type":"rectangle","x":300,"y":0,"width":100,"height":50},{"id":"t2","type":"text","x":305,"y":5,"width":90,"height":20,"text":"Ablage","containerId":"r2"},{"id":"a1","type":"arrow","x":100,"y":25,"width":200,"height":0,"startBinding":{"elementId":"r1"},"endBinding":{"elementId":"r2"},"endArrowhead":"arrow"}]}"#);
        write(r, "20 Mandate/Nordlicht/Workshop.excalidraw.md", &format!("---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n%%\n## Drawing\n```compressed-json\n{scene}\n```\n%%\n"));
        let v = Vault::open_ephemeral(r).unwrap();
        v.full_scan().unwrap();
        (dir, v)
    }

    fn rpc(s: &McpServer, name: &str, args: Value) -> (bool, Value, String) {
        let r = s.handle_value(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})).unwrap();
        let text = r["result"]["content"][0]["text"].as_str().unwrap_or("").to_string();
        (r["result"]["isError"] == true, r["result"]["structuredContent"].clone(), text)
    }

    fn ok(s: &McpServer, name: &str, args: Value) -> Value {
        let (err, v, text) = rpc(s, name, args);
        assert!(!err, "{name}: {text}");
        v
    }

    #[test]
    fn listing_recency_and_open_items_without_a_query() {
        let (_d, v) = vault();
        let s = McpServer::new(v, false);
        let drafts = ok(&s, "list_nodes", json!({"folder": "01 Inbox", "status": "draft"}));
        assert_eq!(drafts["total"], 1, "{drafts}");
        assert_eq!(drafts["nodes"][0]["path"], "01 Inbox/Idee Preismodell.md");
        let meetings = ok(&s, "list_nodes", json!({"client": "Nordlicht", "type": "meeting", "sort": "modified"}));
        assert_eq!(meetings["total"], 2, "{meetings}");
        assert!(meetings["nodes"][0]["modified"].is_string());
        let field = ok(&s, "list_nodes", json!({"field": {"customer": "bergmann"}}));
        assert_eq!(field["total"], 1);
        let paged = ok(&s, "list_nodes", json!({"limit": 2}));
        assert_eq!(paged["next_offset"], 2);
        let recent = ok(&s, "recent_changes", json!({"since": "1d", "folder": "20 Mandate"}));
        assert!(recent["total"].as_u64().unwrap() >= 5, "{recent}");
        assert!(recent["changes"][0]["by"].as_str().unwrap().contains("person or other app"));
        let items = ok(&s, "open_items", json!({"client": "Nordlicht"}));
        assert_eq!(items["total"], 3, "{items}");
        let first = &items["items"][0];
        assert_eq!(first["owner"], "Mara");
        assert_eq!(first["due"], "2026-11-30");
        assert_eq!(first["section"], "Aufgaben");
        assert_eq!(first["line"], 11, "file line, frontmatter included");
        let all = ok(&s, "open_items", json!({}));
        assert!(!all.to_string().contains("Vorlage"), "templates are excluded");
        let anna = ok(&s, "open_items", json!({"owner": "anna"}));
        assert_eq!(anna["total"], 1);
    }

    #[test]
    fn context_pack_briefs_a_client_with_sources() {
        let (_d, v) = vault();
        let s = McpServer::new(v, false);
        let p = ok(&s, "context_pack", json!({"client": "Nordlicht", "max_tokens": 1500}));
        let md = p["markdown"].as_str().unwrap();
        assert!(md.contains("# Context pack · Client: Nordlicht"), "{md}");
        assert!(md.contains("[20 Mandate/Nordlicht/00 Kundenseite.md]"), "{md}");
        assert!(md.contains("Testlauf Ordnerumstellung erstellen"), "{md}");
        assert!(md.contains("Ordnerstruktur nach Objekten"), "decisions: {md}");
        assert!(md.contains("2030-01-15 upcoming"), "meetings: {md}");
        assert!(md.contains("Workshop"), "boards: {md}");
        assert!(!md.contains("Bergmann"), "{md}");
        assert!(md.len() <= 1500 * 4 + 40);
        assert_eq!(p["scope"]["folder"], "20 Mandate/Nordlicht");
        let (err, _, text) = rpc(&s, "context_pack", json!({"client": "Nordlich Wohnbau GmbH"}));
        assert!(err && text.contains("not found"), "{text}");
    }

    #[test]
    fn search_falls_back_dedupes_filters_and_explains() {
        let (_d, v) = vault();
        let s = McpServer::new(v, false);
        let r = ok(&s, "search_nodes", json!({"query": "Wann ist die UStVA fällig?", "mode": "fulltext"}));
        assert_eq!(r["results"][0]["path"], "10 Firma/Fristenkalender.md", "{r}");
        let r = ok(&s, "search_nodes", json!({"query": "Startpakete Rabattstaffel", "mode": "fulltext"}));
        assert_eq!(r["fulltext"], "or", "{r}");
        let hit = &r["results"][0];
        assert_eq!(r["count"], 1, "copies collapse: {r}");
        assert_eq!(hit["also_in"].as_array().unwrap().len(), 2);
        assert!(hit["why"].as_str().unwrap().contains("startpakete"), "{hit}");
        let r = ok(&s, "search_nodes", json!({"query": "Preismodelle", "exclude": ["Recherche/**"], "dedupe": false}));
        assert!(r["results"].as_array().unwrap().iter().all(|h| !h["path"].as_str().unwrap().starts_with("Recherche")), "{r}");
        let r = ok(&s, "search_nodes", json!({"query": "Ablage", "client": "Nordlicht", "mode": "fulltext"}));
        assert!(r["count"].as_u64().unwrap() >= 2, "client alias via customer and folder: {r}");
    }

    #[test]
    fn references_resolve_across_unicode_and_report_candidates() {
        let (_d, v) = vault();
        let s = McpServer::new(v, false);
        // Typed composed, stored decomposed.
        let c = ok(&s, "get_node_context", json!({"ref": "20 Mandate/Nordlicht/02 Projekte/00 Übersicht.md"}));
        assert!(c["body"].as_str().unwrap().contains("Belegerkennung"));
        let (err, _, text) = rpc(&s, "get_node_context", json!({"ref": "00 Übersicht"}));
        assert!(err && text.starts_with("ambiguous") && text.contains("06 Maßnahmen"), "{text}");
        let (err, _, text) = rpc(&s, "get_node_context", json!({"ref": "Fristkalender"}));
        assert!(err && text.contains("Closest matches") && text.contains("Fristenkalender.md"), "{text}");
        // Original tools get the same help: link_nodes with an ambiguous target.
        let (err, _, text) = rpc(&s, "link_nodes", json!({"source": "Idee Preismodell", "target": "00 Kundenseite", "dry_run": true}));
        assert!(err && text.contains("Candidates"), "{text}");
        // Sections on demand.
        let sec = ok(&s, "get_node_context", json!({"ref": "20 Mandate/Nordlicht/00 Kundenseite.md", "section": "Nächste Schritte"}));
        assert_eq!(sec["body"], "## Nächste Schritte\n\n- Ablage migrieren");
        let (err, _, text) = rpc(&s, "get_node_context", json!({"ref": "20 Mandate/Nordlicht/00 Kundenseite.md", "section": "Gibt es nicht"}));
        assert!(err && text.contains("Nächste Schritte"), "{text}");
    }

    #[test]
    fn responses_are_compact_and_respect_max_tokens() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let long = format!("# Long\n\n{}\n", "Ein langer Absatz über Ablage und Archiv. ".repeat(800));
        write(dir.path(), "notes/long.md", &long);
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let s = McpServer::new(v, false);
        let (_, _, compact) = rpc(&s, "get_node_context", json!({"ref": "Architecture Workshop"}));
        let (_, _, full) = rpc(&s, "get_node_context", json!({"ref": "Architecture Workshop", "detail": "full"}));
        assert!(compact.len() * 2 < full.len(), "compact {} vs full {}", compact.len(), full.len());
        assert!(!compact.contains("null"), "{compact}");
        let (_, v, text) = rpc(&s, "get_node_context", json!({"ref": "notes/long.md", "max_tokens": 1000}));
        assert!(text.len() <= 4400, "{}", text.len());
        assert!(v["truncated"]["what"].to_string().contains("body"), "{v}");
        assert!(v["outline"].is_array());
        let (_, _, schema) = rpc(&s, "get_schema", json!({}));
        let (_, _, schema_full) = rpc(&s, "get_schema", json!({"detail": "full"}));
        assert!(schema.len() * 3 < schema_full.len() * 2, "{} vs {}", schema.len(), schema_full.len());
        // Every tool advertises the budget arguments.
        let list = s.handle_value(json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})).unwrap();
        for t in list["result"]["tools"].as_array().unwrap() {
            assert!(t["inputSchema"]["properties"]["max_tokens"].is_object(), "{}", t["name"]);
        }
        // resources/list pages.
        let page = s.handle_value(json!({"jsonrpc": "2.0", "id": 1, "method": "resources/list", "params": {}})).unwrap();
        let n1 = page["result"]["resources"].as_array().unwrap().len();
        assert!(n1 <= 101);
        if let Some(c) = page["result"]["nextCursor"].as_str() {
            let next = s.handle_value(json!({"jsonrpc": "2.0", "id": 1, "method": "resources/list", "params": {"cursor": c}})).unwrap();
            assert!(!next["result"]["resources"].as_array().unwrap().is_empty());
        }
    }

    #[test]
    fn boards_from_obsidian_and_excalidraw_are_read_only() {
        let (_d, v) = vault();
        let s = McpServer::new(v, false);
        let list = ok(&s, "get_canvas_topology", json!({}));
        let paths: Vec<&str> = list["canvases"].as_array().unwrap().iter().map(|c| c["path"].as_str().unwrap()).collect();
        assert!(paths.contains(&"90 Ablage/Sicherungsplan.canvas") && paths.contains(&"20 Mandate/Nordlicht/Workshop.excalidraw.md"), "{paths:?}");
        let ex = ok(&s, "get_canvas_topology", json!({"ref": "20 Mandate/Nordlicht/Workshop.excalidraw.md", "format": "markdown"}));
        let md = ex["markdown"].as_str().unwrap();
        assert!(md.contains("Posteingang") && md.contains("Ablage"), "{md}");
        let ctx = ok(&s, "get_node_context", json!({"ref": "90 Ablage/Sicherungsplan.canvas"}));
        assert!(ctx["board"]["markdown"].as_str().unwrap().contains("prüft"), "{ctx}");
        for board in ["90 Ablage/Sicherungsplan.canvas", "20 Mandate/Nordlicht/Workshop.excalidraw.md"] {
            let (err, _, text) = rpc(&s, "edit_canvas", json!({"canvas": board, "ops": [{"op": "add", "text": "x"}], "dry_run": true}));
            assert!(err && text.contains("read-only"), "{board}: {text}");
        }
    }

    #[test]
    fn scoped_agents_cannot_write_outside_their_folder() {
        let (dir, v) = vault();
        let scope = crate::core::review::Scope { name: "Nordlicht agent".into(), write: vec!["20 Mandate/Nordlicht/**".into()] };
        let s = McpServer::new(v.clone(), false).with_scope(Some(scope));
        let inside = ok(&s, "write_note", json!({"title": "Notiz", "folder": "20 Mandate/Nordlicht/05 Meetings"}));
        assert!(inside["path"].as_str().unwrap().starts_with("20 Mandate/Nordlicht/"));
        let before = std::fs::read_to_string(dir.path().join("20 Mandate/Bergmann/00 Kundenseite.md")).unwrap();
        let (err, _, text) = rpc(&s, "write_note", json!({"ref": "20 Mandate/Bergmann/00 Kundenseite.md", "append": "agent line"}));
        assert!(err && text.contains("outside this agent's write scope"), "{text}");
        assert_eq!(std::fs::read_to_string(dir.path().join("20 Mandate/Bergmann/00 Kundenseite.md")).unwrap(), before, "rolled back");
        let (err, _, text) = rpc(&s, "write_note", json!({"title": "Woanders", "folder": "01 Inbox", "dry_run": true}));
        assert!(err && text.contains("scope"), "dry runs are checked too: {text}");
        let (err, _, _) = rpc(&s, "write_note", json!({"title": "Neu", "folder": "01 Inbox"}));
        assert!(err);
        assert!(!dir.path().join("01 Inbox/neu.md").exists());
        // Only the allowed write was logged.
        assert_eq!(v.agent_actions(10).len(), 1);
    }

    #[test]
    fn external_edits_during_a_session_are_logged_and_undoable() {
        let (dir, v) = vault();
        let root = v.root().to_path_buf();
        crate::core::review::touch_session(&root, Some("claude-code"));
        let rel = "20 Mandate/Nordlicht/00 Kundenseite.md";
        let abs = v.root().join(rel);
        let before = std::fs::read_to_string(&abs).unwrap();
        // Claude Code edits the file directly; the watcher re-indexes it.
        let pre = v.external_pre_change(&abs).expect("session active");
        std::fs::write(&abs, before.replace("Frau Berg", "Herr Stein")).unwrap();
        let changed = v.index_file(&abs).unwrap().is_some();
        v.external_post_change(pre, changed);
        // A second edit folds into the same entry.
        let pre = v.external_pre_change(&abs).unwrap();
        std::fs::write(&abs, before.replace("Frau Berg", "Herr Stein").replace("2025", "2024")).unwrap();
        let changed = v.index_file(&abs).unwrap().is_some();
        v.external_post_change(pre, changed);
        let log = v.review_actions(&crate::core::review::ReviewFilter { state: Some("unreviewed".into()), ..Default::default() });
        assert_eq!(log.len(), 1, "{log:?}");
        let a = &log[0];
        assert!(a.external && !a.approximate && a.undoable, "{a:?}");
        assert!(a.agent.as_deref().unwrap().contains("claude-code"));
        let diff = v.agent_action_diff(&a.id).unwrap();
        assert!(diff[0].diff.contains("- Kunde seit 2025. Ansprechpartnerin: Frau Berg.") && diff[0].diff.contains("+ Kunde seit 2024. Ansprechpartnerin: Herr Stein."), "{}", diff[0].diff);
        assert_eq!(diff[0].before.as_deref(), Some(before.as_str()));
        // Writes through the app or the tools are not "external".
        let s = McpServer::new(v.clone(), false);
        ok(&s, "write_note", json!({"ref": rel, "append": "Tool-Zeile"}));
        let pre = v.external_pre_change(&abs).unwrap();
        let changed = v.index_file(&abs).unwrap().is_some();
        v.external_post_change(pre, changed);
        assert_eq!(v.review_actions(&crate::core::review::ReviewFilter { tool: Some("external_edit".into()), ..Default::default() }).len(), 1);
        // Undo the tool write, then the external edit: the file is back as it was.
        let tool_id = v.agent_actions(1)[0].id.clone();
        v.undo_agent_action(&tool_id, false).unwrap();
        v.undo_agent_action(&a.id, false).unwrap();
        assert_eq!(std::fs::read_to_string(&abs).unwrap(), before);
        // Review state.
        let marked = v.mark_reviewed(std::slice::from_ref(&tool_id), true).unwrap();
        assert!(marked[0].reviewed_at.is_some());
        crate::core::review::end_session(&root);
        assert!(v.external_pre_change(&abs).is_none(), "no session, no capture");
        drop(dir);
    }

    #[test]
    fn undo_refusal_names_the_newer_change_and_sessions_undo_at_once() {
        let (_d, v) = vault();
        let s = McpServer::new(v.clone(), false);
        s.handle_value(json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": "eval-agent"}}}));
        let first = ok(&s, "write_note", json!({"ref": "01 Inbox/Notiz alt.md", "append": "eins"}));
        ok(&s, "write_note", json!({"ref": "01 Inbox/Notiz alt.md", "append": "zwei"}));
        let (err, _, text) = rpc(&s, "undo_agent_change", json!({"id": first["logged"]["id"]}));
        assert!(err && text.contains("newer logged changes") && text.contains("write_note"), "{text}");
        let undone = ok(&s, "undo_agent_session", json!({"agent": "eval-agent"}));
        assert_eq!(undone["undone"], 2);
        let activity = ok(&s, "get_agent_activity", json!({"state": "undone"}));
        assert_eq!(activity["actions"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn previews_templates_and_unreadable_files() {
        let (dir, v) = vault();
        let s = McpServer::new(v.clone(), false);
        // upsert_task has no dry_run of its own: the preview runs, records and puts back.
        let p = ok(&s, "upsert_task", json!({"title": "Vorschau", "folder": "20 Mandate/Nordlicht/06 Maßnahmen/neu", "dry_run": true}));
        assert_eq!(p["dry_run"], true, "{p}");
        assert!(p["would_change"][0]["change"] == "created" || p.get("path").and_then(Value::as_str).is_some(), "{p}");
        assert!(!dir.path().join("20 Mandate/Nordlicht/06 Maßnahmen/neu").exists(), "file and new folder are gone");
        assert!(v.agent_actions(5).is_empty(), "nothing logged");
        // Obsidian template with {{date}} in its frontmatter (not indexable).
        let t = ok(&s, "create_from_template", json!({"template": "Protokoll", "title": "Abstimmung", "folder": "20 Mandate/Nordlicht/05 Meetings"}));
        let path = t["page"]["path"].as_str().unwrap();
        assert_eq!(path, "20 Mandate/Nordlicht/05 Meetings/Abstimmung.md");
        let text = std::fs::read_to_string(dir.path().join(path)).unwrap();
        assert!(!text.contains("{{") && text.contains("# Abstimmung"), "{text}");
        assert!(t["logged"]["id"].is_string());
        // Listing reports files the index could not read, filtered by type.
        let l = ok(&s, "list_nodes", json!({"type": "product"}));
        assert_eq!(l["total"], 2, "{{date}} in frontmatter is read leniently: {l}");
        std::fs::write(dir.path().join("30 Produkte/kaputt.md"), [0xff_u8, 0xfe, 0x00, 0x41]).unwrap();
        let l = ok(&s, "list_nodes", json!({"folder": "30 Produkte"}));
        let seen = l.to_string();
        assert!(seen.contains("30 Produkte/kaputt.md"), "an unreadable file is listed or reported: {l}");
    }
}
