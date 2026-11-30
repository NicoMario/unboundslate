# UnboundSlate architecture

How the system fits together today: the Rust core, the MCP server, the Tauri app, the React screens, and where every piece of data lives. Each area has its own doc with the details; this file is the map. For a code-level project map and the rules for changing it, see [AGENTS.md](../AGENTS.md).

## Before

**Phase 1 (first version of this file).** The repository held only two German concept documents: the v2 requirements specification and the branding/README concept (since superseded by [VISION.md](../VISION.md), [DESIGN.md](../DESIGN.md), [ROADMAP.md](../ROADMAP.md) and [parity.md](parity.md)). Phase 1 built the foundation every later phase builds on: one node engine in Rust that the desktop UI and AI agents share — Markdown/YAML parsing, `.canvas.json` topology and Mermaid, PDF text, a SQLite/FTS5 index, a file watcher, the priority engine, Obsidian and OneNote importers and an MCP server with stdio and HTTP transports.

**Until 27 November 2026** this file still described only that Phase 1 core. Work, boards, the editor, history, comments, extensions, sync, the calendar and semantic search had been added in later phases and were documented only in their area docs, so there was no current overview.

## Now

### Overview

```mermaid
flowchart TB
    subgraph disk["Vault folder (source of truth)"]
        md[".md notes, tasks, databases, events<br/>YAML frontmatter"]
        cv[".canvas.json boards<br/>JSON Canvas 1.0 + extensions"]
        as["assets/ PDFs, images, audio<br/>+ *.annotations.json"]
        meta[".unboundslate/ vault settings<br/>conventions, views, comments, rules"]
    end
    state[("State dir<br/>index.sqlite · write.lock · history/<br/>in .unboundslate/ or, for synced folders,<br/>a local cache folder")]
    config[("App config dir<br/>config.json · token · extensions/ · model")]

    subgraph core["Rust core (src-tauri/src/core)"]
        vault["vault.rs + writelock.rs + safe_save.rs<br/>scan · read · locked atomic writes"]
        parse["node · markdown · frontmatter<br/>byte-preserving round trip"]
        idx["index.rs + vecindex.rs + embedding.rs<br/>FTS5 · links · passages · vectors"]
        watch["watcher.rs (250 ms)"]
        domain["canvas · board · workshop · work_batch · cycle_plan<br/>knowledge · priority · database · capture · conventions"]
        agent["agent.rs + review.rs<br/>dry run · journal · undo"]
        hist["history.rs · comments.rs"]
        ext["extensions.rs (sandbox host)"]
        syncs["sync/ (E2E) · gitsync/ · github.rs · gcal/"]
        imp["import/ obsidian · onenote · notion · trello · jira · miro · mural · ics"]
    end

    subgraph mcp["MCP server (src-tauri/src/mcp)"]
        proto["protocol.rs JSON-RPC 2.0"] --> tools["tools.rs + agent_tools · board_tools · note_tools<br/>scopes · budgets"]
        stdio["stdio"] & http["HTTP /mcp · /sse · /api"] --> proto
    end

    subgraph appshell["Tauri app (src-tauri/src/app*.rs)"]
        cmds["Tauri commands (~160)<br/>app.rs + app_calendar · app_editor · app_history ·<br/>app_gitsync · app_onboarding · app_work · app_conventions · app_board_ai"]
    end

    subgraph ui["React UI (src/)"]
        screens["Today · Work · Knowledge · Canvas · Calendar · Agents · Settings"]
        boardui["board/ engine v4"] & workui["work/ optimistic store"] & editorui["editor/ TipTap + fidelity"] & hui["history/ · comments/ · extensions/"]
    end

    disk <--> vault
    watch --> vault
    vault --> parse --> idx
    vault --- state
    idx --- state
    domain & agent & hist & ext & syncs & imp --> vault
    tools --> domain & agent & hist & syncs
    cmds --> domain & agent & hist & ext & syncs & imp
    screens --> cmds
    vault -- "vault-event" --> screens
    agents["Claude Code · Codex · Cursor · n8n · scripts"] --> stdio & http
    config --- cmds & mcp
```

The vault is the only source of truth. Everything in the state dir is derived (rebuildable) or local-only history; everything in the config dir belongs to one machine and never syncs or reaches agents.

### Rust core (`src-tauri/src/core`)

| Area | Modules | What it does | Doc |
| --- | --- | --- | --- |
| Node model and files | `node.rs`, `markdown.rs`, `frontmatter.rs` | Typed frontmatter (`id`, `title`, `type`, `client`, `status`, `priority_score`, `due_date`, …), unknown keys kept; minimal-diff writes (`render_node`) | [knowledge.md](knowledge.md) |
| Vault and data safety | `vault.rs`, `writelock.rs`, `safe_save.rs`, `secret_scan.rs`, `cloud.rs`, `lifecycle.rs`, `pages.rs` | Scan, read, write under one re-entrant lock (also across processes), atomic writes, editor saves that merge or keep a conflict copy, page rename/move, cloud-folder detection | [ai-readiness.md](ai-readiness.md#data-safety-for-parallel-agents-editors-and-other-programs-november-2026), [onboarding.md](onboarding.md) |
| Index and search | `index.rs`, `vecindex.rs`, `embedding.rs`, `watcher.rs`, `assets.rs`, `ocr.rs` | SQLite (WAL, one writer, four readers): FTS5, links, blocks, passages with int8 vectors and in-memory signatures; watcher re-indexes external edits; PDF text and OCR | [performance.md](performance.md) |
| Knowledge | `knowledge.rs`, `templates.rs`, `editor_files.rs`, `annotations.rs`, `conventions.rs`, `checklist.rs` | Outline, embeds, graph, templates, attachments and daily notes, PDF annotation layers, vault conventions, checkbox tasks | [knowledge.md](knowledge.md), [conventions.md](conventions.md) |
| Boards | `canvas.rs`, `canvas_md.rs`, `canvas_mural.rs`, `canvas_facilitation.rs`, `board.rs`, `board_ai.rs`, `workshop.rs`, `board_export.rs`, `excalidraw.rs` | JSON Canvas with extensions, topology and Mermaid, Markdown description for models, facilitation data, Doc ↔ Canvas, on-device clustering, workshop proposals and source-linked outcomes, PDF export | [canvas.md](canvas.md) |
| Work | `work.rs`, `work_board.rs`, `work_batch.rs`, `cycle_plan.rs`, `planning_edits.rs`, `priority.rs`, `capture.rs`, `automation.rs`, `recurrence.rs`, `schedule.rs` | Work items with critical path, reviewed board edits, cycle capacity and blocker paths, board settings and saved views, priority engine, quick capture, rules, recurrence, time blocks | [work.md](work.md), [work-automation.md](work-automation.md) |
| Databases | `database.rs`, `formula.rs` | `type: database` notes with typed properties and views; formulas and rollups | [databases.md](databases.md) |
| Agents | `agent.rs`, `review.rs` | Every agent write as dry run → journaled write → audit log → undo; review inbox | [ai-readiness.md](ai-readiness.md) |
| History and comments | `history.rs`, `comments.rs` | Content-addressed snapshots and Git commits per file; inline comment threads stored beside the note | [knowledge.md](knowledge.md#version-history-november-2026) |
| Extensions | `extensions.rs` | Hash-pinned extensions from the config dir, capability checks, writes through the agent pipeline | [extensions.md](extensions.md) |
| Sync | `sync/` (folder, WebDAV, S3, Git backends; `crypto.rs`, `merge.rs`), `gitsync/`, `github.rs`, `gcal/` | E2E-encrypted multi-device sync with three-way merges; the vault as a plain Git repository; GitHub Issues two-way; Google Calendar two-way | [sync.md](sync.md), [work.md](work.md), [calendar.md](calendar.md) |
| Import | `import/` | Obsidian, OneNote, Notion, Trello, Jira, Miro, Mural, ICS: plan (dry run) → apply → undo | [import.md](import.md) |
| Onboarding | `starter.rs`, `demo.rs`, `cloud.rs` | Empty vault, sample data (fictional), where state lives for synced folders | [onboarding.md](onboarding.md) |

### MCP server (`src-tauri/src/mcp`)

- **One engine, three transports:** stdio (`unboundslate-mcp` or `unboundslate mcp`), Streamable HTTP (`POST /mcp`) and HTTP+SSE (`GET /sse`) on `127.0.0.1`, plus a REST API (`/api/...`) that calls the same handlers and a live change stream (`GET /api/events`). The desktop app serves the same on port 4317 while it runs.
- **More than 40 tools**: read tools (`get_vault_overview`, `get_schema`, `list_nodes`, `search_nodes`, `get_node_context`, `context_pack`, `open_items`, `recent_changes`, `get_canvas_topology`, `get_pdf_highlights`, `get_work_plan`, `get_cycle_plan`, `query_database`, `list_events`, …) and write tools (`write_note`, `upsert_task`, `quick_capture`, `link_nodes`, `move_note`, `edit_canvas`, `annotate_pdf`, `upsert_row`, `cluster_board`, `board_to_notes`, `propose_workshop`, `add_comment`, `restore_version`, `schedule_task`, …) plus `get_agent_activity`, `undo_agent_change` and `undo_agent_session`. `tools/list` is authoritative.
- **Agent layer:** unknown arguments rejected, references resolved with ambiguity reported, response budgets (`max_tokens`, `detail`), scoped tokens and read-only mode (`mcp/scopes.rs`, `mcp/budget.rs`).
- **Security:** bearer token, non-local `Origin` rejected, writes never leave the vault. See [SECURITY.md](../SECURITY.md) and [ai-readiness.md](ai-readiness.md).

### Tauri app (`src-tauri/src/app.rs`, `app_*.rs`)

`app.rs` owns the open vault, the watcher, the embedded MCP server and most commands; each later area added its commands in its own `app_<area>.rs` (calendar, editor, history, git sync, onboarding, work board, conventions, board AI, bench) so `app.rs` changes stay minimal. Commands are async and run off the main thread; the UI calls them only through `src/lib/api.ts` and listens to `vault-event` and `scan_progress`. Machine-local settings (`config.rs`: vault path, port, token, recent vaults, display name) live in the config dir; secrets (OAuth refresh tokens, sync keys) live in the system keychain.

### Frontend (`src`)

```mermaid
flowchart LR
    top["TopBar: Today · Work · Knowledge · Canvas · Calendar"] --> store[("lib/store.ts (zustand)")]
    cmd["CommandLine + ⌘K overlay<br/>planner.ts → execute.ts"] --> store
    store --> screens["screens/*"]
    screens --> api["lib/api.ts<br/>invoke(...)"]
    api --> tauri["Tauri commands"]
    api -. "browser preview" .-> mock["dev/preview.ts<br/>mocked IPC + fixtures.json"]
    tauri -- "vault-event" --> store
```

- **Screens:** Today (one next step from time blocks and the priority engine), Work (Outline, Board, Planning, Gantt, Table, Matrix and Automations), Knowledge (page tree, editor, graph, PDF viewer), Canvas (board editor and "What agents read"), Calendar (time blocking, plan → run → undo), Agents (endpoints, token, activity, review), Settings, Onboarding. Shell and design: [ui-shell.md](ui-shell.md), [DESIGN.md](../DESIGN.md).
- **Command line:** a sentence becomes a plan (rule-based, English and German, the same rules as `core/capture.rs`), Run executes, Undo reverts.
- **Theme:** `lib/theme.ts` sets `data-theme` on `<html>` before the first render; all colours are tokens.

### Board rendering engine v4 (`src/board/engine`)

Hybrid renderer: the camera lives outside React (`camera.ts`), a hash-grid spatial index answers every "what is where" (`spatial.ts`), one Canvas 2D scene draws all items with level of detail and per-item bitmaps (`scene.ts`, `renderer.ts`, `paint.ts`), and only live items (the one being edited, Markdown, live cards, handles) are DOM (`ActiveLayer.tsx`). A drag moves items in a stash and commits once on release; undo keeps documents with structural sharing. Measured: 10,000 items at 60 fps, 25,000 items p95 17–18 ms ([canvas.md § Rendering engine v4](canvas.md#rendering-engine-v4), [performance.md § Board rendering](performance.md#board-rendering)). The stage (paper stickies, dock, full screen) is in [canvas-stage.md](canvas-stage.md); facilitation in `board/facilitation/`, AI actions in `board/ai/`.

### Work store (`src/work/workStore.ts`)

Optimistic: a board edit changes the UI in the same frame as an overlay over the vault's work items, the Rust write runs in the background, and when it lands only the work items are read again. A failed write rolls back and says why; a bulk edit is one Undo step. A drop writes one frontmatter line (`rank:` for manual order). Measured 0–1 ms per drop ([work.md § Board v4](work.md#board-v4)).

### Editor (`src/editor`)

TipTap on Markdown with a source map: untouched top-level blocks are written byte for byte, an edited block keeps its own spelling (diff mapped into the original text, re-parse check), and a failed check falls back to the plain serializer (`fidelity.ts`, `schema.ts`). Tabs and one split, outline panel, hover preview, daily notes, attachments, tables, callouts, KaTeX, transclusions ([knowledge.md](knowledge.md)).

### History and comments

`core/history.rs` stores content-addressed, deflated snapshots per note and board (coalesced per 5 minutes; before and after every agent write; retention 7 days all, 90 days daily) plus the Git commits of the file when the vault is a Git repository; `src/history/` shows word-level and board diffs and restores as a new save. `core/comments.rs` keeps inline comment threads in `.unboundslate/comments/` with anchors that survive edits; the note file never changes ([knowledge.md](knowledge.md#inline-comments-november-2026)).

### Extensions sandbox

Extensions live in the app config dir, never in the vault, pinned by the SHA-256 of manifest and code. Each runs in a sandboxed iframe (`sandbox=allow-scripts`, opaque origin, CSP `default-src 'none'`, no IPC, no network) and talks to the host by `postMessage` RPC; capabilities are checked in the broker and again in the core, and writes go through dry run → audit log → undo under the author `extension:<id>`. Only the `commands` extension point exists today ([extensions.md](extensions.md)).

### Sync engines

| Engine | What syncs | How | Doc |
| --- | --- | --- | --- |
| Multi-device sync (`core/sync`) | The whole vault between devices | Version vectors, three-way merges per line, key, board item and annotation; both versions kept on conflict; XChaCha20-Poly1305 with Argon2id; backends: folder (iCloud, Dropbox, Syncthing, USB), WebDAV, S3, Git | [sync.md](sync.md) |
| GitHub sync (`core/gitsync`) | The vault as plain Markdown in a Git repository | Commit, pull, push with conflict handling | [sync.md § GitHub](sync.md#github-the-vault-as-a-git-repository) |
| GitHub Issues (`core/github.rs`) | Task notes ↔ issues, PR status | Two-way with a personal access token | [work.md](work.md), [work-automation.md](work-automation.md) |
| Google Calendar (`core/gcal`) | Event notes ↔ events | OAuth 2.0 PKCE, `syncToken` delta sync, offline queue, polling | [calendar.md](calendar.md) |

There is no live co-editing and no hosted sync server.

### Index and semantic search

FTS5 (`unicode61`, diacritics removed, BM25 with the title weighted 8×; a question whose words never occur together falls back to any of its words) and semantic search over passages: an in-memory ternary signature of every passage picks candidates, the stored int8 vectors re-rank them. The embedder is EmbeddingGemma 300M on device after an opt-in download, else a 384-dimension feature-hashing embedding. Hybrid mode fuses both rankings with reciprocal rank fusion ([ai-readiness.md](ai-readiness.md#semantic-search-with-a-local-model), [performance.md](performance.md)).

Link resolution, in order: node id → vault path (with or without `.md` / `.canvas.json`) → path suffix → file name → title, all in Unicode NFC and case-insensitive. For `[[links]]` in bodies a note in the linking note's folder wins, then the shortest path, like Obsidian. For `resolve()` calls from agents and the UI, a match that finds several notes is an `Ambiguous` error listing the candidates; nothing is picked silently.

Priority score (0–100): `0.35·priority_score + 0.25·tier + 0.30·deadline + 0.10·leverage − 15 if blocked`; the tier comes from the `tier` key (A/B/C) on the client's `type: client` node.

### Write path (an agent creates a task)

```mermaid
sequenceDiagram
    participant A as Agent (MCP)
    participant T as tools.rs
    participant V as Vault
    participant FS as Filesystem
    participant I as SQLite index
    participant UI as React UI
    A->>T: tools/call upsert_task {title, client, due_date}
    T->>T: reject unknown arguments, dry_run → diff only
    T->>V: agent_write: take the vault write lock<br/>(+ write.lock across processes)
    V->>V: validate frontmatter (dates, score 0–100, GitHub URL)
    V->>V: render_node: new file in full, existing file as a minimal diff
    V->>V: path checks: inside the vault after resolving symlinks,<br/>no symlink target, no hidden folder
    V->>FS: unchanged since read? unique temp file, fsync, rename<br/>(skipped when nothing changed)
    V->>I: re-index node, links, blocks, embedding
    V->>V: snapshot before/after (history), append to the agent log, release the lock
    V-->>UI: vault-event {indexed}
    FS-->>V: watcher event (hash unchanged → skipped)
    T-->>A: {created: true, task: {...}, logged: {id}}
```

Every write goes through `Vault::write_file` (or, for binary assets, `writelock::atomic_write`) under the vault write lock. Editor saves carry the version they started from and merge or keep a conflict copy instead of overwriting (`core/safe_save.rs`):

```mermaid
flowchart LR
    E["Editor / board / PDF viewer<br/>save(text, base)"] --> L{"write lock"}
    AG["Agent tool"] --> L
    S["Sync write step"] --> L
    L --> C{"disk == base?"}
    C -- yes --> W["write"]
    C -- "no, merge clean" --> M["write the merge,<br/>return it to the editor"]
    C -- "no, same place changed" --> K["disk untouched,<br/>editor version → name (conflict editor date).md"]
```

### Data model

**Vault files** (synced, readable by any tool):

| File | Format | Notes |
| --- | --- | --- |
| `*.md` | CommonMark + YAML frontmatter | Notes, tasks (`type: task`), databases (`type: database`) and rows, templates, event notes (`calendar/yyyy/mm/`), clients (`type: client`). Read leniently; problems go to `index_problems`. Files without `id:` get a path-derived id that is never written into the file. |
| `*.canvas.json` | JSON Canvas 1.0 + extensions | Extra node types `sticky`, `shape`, `node_card`, `ink`, tables, icons; fields such as `votes`, `author`, `tags`, `hidden`; facilitation data (outline, voting sessions, workshop scripts) |
| `assets/*` + `<asset>.annotations.json` | Original files + JSON | Highlights (with the passage text), ink (SVG path + OCR text), margin notes, text callouts; the PDF is never modified |
| `.unboundslate/` (vault settings) | JSON | `conventions.json`, `folds.json`, `daily-notes.json`, `work-board.json`, `views/*.json`, `automations.json`, `calendar.json`, `comments/`, `trash/`, `agent-log.jsonl`, `sync/` (per-device sync state); a `.gitignore` keeps derived parts out of Git |

**State dir** (derived or local-only, never synced): `index.sqlite` (+ WAL/SHM), `write.lock`, `history/`. For a local vault this is `.unboundslate/` inside the vault; for a vault in iCloud Drive, Google Drive, OneDrive, Dropbox, any File Provider folder or on a network volume it is a cache folder outside the vault (`~/Library/Caches/dev.unboundslate.desktop/vaults/<name>-<hash>/` on macOS, `$UNBOUNDSLATE_CACHE_DIR` overrides), derived from the canonical vault path so the app and the MCP server meet in the same index and lock (`core/cloud.rs`, [onboarding.md](onboarding.md)). Paths on Windows: [platform support](platforms.md).

**Config dir** (one machine): `config.json` (vault path, MCP port, token with file mode 0600, recent vaults, display name), scoped agent tokens, installed extensions and their approvals, the optional semantic model. `~/Library/Application Support/dev.unboundslate.desktop/` on macOS; `UNBOUNDSLATE_CONFIG_DIR` overrides.

```mermaid
flowchart LR
    subgraph vaultf["Vault (synced, yours)"]
        files[".md · .canvas.json · assets/"]
        settings[".unboundslate/ settings, comments,<br/>agent log, trash, sync state"]
    end
    subgraph statef["State dir (derived, local)"]
        index["index.sqlite"]
        lock["write.lock"]
        history["history/"]
    end
    subgraph configf["Config dir (this machine)"]
        cfg["config.json · tokens"]
        extf["extensions/"]
        model["semantic model"]
    end
    keychain[("System keychain<br/>OAuth tokens, sync keys")]
    files --> index
    settings -.-> index
```

### How to use it

- **Desktop:** `npm run tauri dev`. On first launch the onboarding asks where the files live (new empty vault, existing folder or sample data) ([onboarding.md](onboarding.md)). The UI is described in [ui-shell.md](ui-shell.md).
- **Agents:** see the README or the **Agents** screen for the exact command, URL and token.
- **REST:** `GET /api/search?q=`, `GET /api/nodes?type=task&client=`, `GET /api/nodes/<ref>`, `GET /api/canvases/<ref>/mermaid`, `GET /api/highlights?asset=`, `GET /api/priorities`, `POST /api/tasks`, `POST /api/tools/<name>`, `GET /api/events` (SSE).

## Watch out for

- **Semantic search needs the model.** Without the opt-in download the hashing embedding matches words, not meaning; the model needs ~1.2 GB while it embeds ([performance.md](performance.md)).
- **OCR is platform-specific.** Handwriting and image text are read with Apple Vision on macOS; other platforms have no OCR yet ([parity.md](parity.md), [platform support](platforms.md)).
- **OneNote:** `.one` files are proprietary, so the importer reads exported HTML and Markdown; a Graph API import is not built.
- **Security:** the HTTP server binds to 127.0.0.1, requires a bearer token, rejects non-local `Origin` headers and offers `--read-only`. Anyone with the token can write into the vault (through the logged, undoable tools).
- **One write lock per vault.** The app and `unboundslate-mcp` on the same vault are serialized through `write.lock` (advisory lock; in the cache folder for synced vaults). The lock file is harmless to delete when no UnboundSlate process runs. Minimum Rust version 1.89 (`File::lock`).
- **Index format 4.** An index of another version is deleted and rebuilt on the next start (cold scan: 37 s at 25k notes).
- **Duplicate ids** in two files are indexed as `<id>~<hash>` with a warning. Writes never write an id back into an existing file.
- **No live co-editing.** Sync merges whole versions; the collaboration-ready board model is planned, not built ([canvas.md](canvas.md#collaboration-ready-data-model)).
- **History keeps note content unmasked locally** for up to 90 days in the state dir.
- **Command count** ("~160") and tool count ("more than 40") are approximate; `src/lib/api.ts` and `tools/list` are authoritative.

## Sources

- The code in this repository (`src-tauri/src/core`, `src-tauri/src/mcp`, `src-tauri/src/app*.rs`, `src/`) as of 27 November 2026, and the area docs linked above.
- Model Context Protocol specification 2025-06-18: https://modelcontextprotocol.io/specification/2025-06-18
- JSON Canvas 1.0 specification: https://jsoncanvas.org/spec/1.0/
- Tauri v2 documentation: https://v2.tauri.app/
- SQLite FTS5: https://www.sqlite.org/fts5.html; WAL: https://www.sqlite.org/wal.html
- Mermaid flowchart syntax: https://mermaid.js.org/syntax/flowchart.html
- Obsidian help, internal links and file formats: https://help.obsidian.md/links, https://help.obsidian.md/file-formats
- Unicode Standard Annex #15, normalization forms: https://unicode.org/reports/tr15/
- Microsoft Graph OneNote page content: https://learn.microsoft.com/graph/onenote-get-content
- Cormack, Clarke, Büttcher (2009), *Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods*, SIGIR.
- Rust `std::fs::File` (`lock`, `try_lock`, `sync_all`): https://doc.rust-lang.org/std/fs/struct.File.html; manual pages `flock(2)`, `fsync(2)`, `rename(2)`.
- No YouTube videos or other studies were used.
