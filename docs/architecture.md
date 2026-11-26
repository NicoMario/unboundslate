# UnboundSlate architecture (Phase 1)

## Before

The repository held only two German concept documents (`docs/spec/`): the v2 requirements specification and the branding/README concept. There was no code. The goal of Phase 1 is the foundation every later phase builds on: one node engine in Rust that the desktop UI and AI agents share.

## Now

### Components

```mermaid
flowchart LR
    subgraph disk["Vault folder (single source of truth)"]
        md[".md nodes<br/>YAML frontmatter"]
        cv[".canvas.json boards"]
        as["assets/*.pdf, images"]
        an["*.annotations.json<br/>highlight & ink layers"]
    end
    subgraph core["Rust core (src-tauri/src/core)"]
        parse["markdown.rs / node.rs<br/>parse + serialize"]
        canvas["canvas.rs<br/>topology + Mermaid"]
        assets["assets.rs<br/>PDF text (lopdf)"]
        idx[("index.rs<br/>SQLite: FTS5, links,<br/>blocks, passage chunks (sqlite-vec)")]
        vault["vault.rs<br/>scan, write, context"]
        watch["watcher.rs<br/>notify, 250 ms debounce"]
        prio["priority.rs"]
        imp["import/<br/>obsidian, onenote"]
    end
    subgraph mcp["MCP server (src-tauri/src/mcp)"]
        proto["protocol.rs<br/>JSON-RPC 2.0"]
        tools["tools.rs"]
        stdio["stdio"]
        http["HTTP: /mcp, /sse, /api"]
    end
    ui["React UI<br/>(Tauri commands + events)"]
    agents["Claude Code, Cursor,<br/>n8n, scripts"]

    disk --> watch --> vault
    vault --> parse & canvas & assets --> idx
    imp --> vault
    vault --> disk
    prio --> idx
    tools --> vault & prio
    proto --> tools
    stdio & http --> proto
    agents --> stdio & http
    ui --> vault
    vault -- vault-event --> ui
```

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
    T->>T: reject unknown arguments; dry_run → diff only
    T->>V: agent_write: take the vault write lock<br/>(+ .unboundslate/write.lock across processes)
    V->>V: validate frontmatter (dates, score 0–100, GitHub URL)
    V->>V: render_node: new file in full, existing file as a minimal diff
    V->>V: path checks: inside the vault after resolving symlinks,<br/>no symlink target, no hidden folder
    V->>FS: unchanged since read? unique temp file, fsync, rename<br/>(skipped when nothing changed)
    V->>I: re-index node, links, blocks, embedding
    V->>V: append to the agent log, release the lock
    V-->>UI: vault-event {indexed}
    FS-->>V: watcher event (hash unchanged → skipped)
    T-->>A: {created: true, task: {...}, logged: {id}}
```

**Data safety (November 2026).** Every write goes through `Vault::write_file` (or, for binary assets, the same `writelock::atomic_write` helper) and runs under the vault write lock (`core/writelock.rs`). Read-modify-writes (agent tools, undo, editor saves, upserts, automations, moves) hold the lock for their whole duration; the lock is re-entrant, also taken across processes through an advisory lock file, and paired with a hash check against programs that do not take it. Editor saves carry the version they started from and merge or keep a conflict copy instead of overwriting (`core/safe_save.rs`). Details and measurements: [ai-readiness.md](ai-readiness.md#data-safety-for-parallel-agents-editors-and-other-programs-november-2026).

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

| File | Format | Notes |
| --- | --- | --- |
| `*.md` | CommonMark + YAML frontmatter | Typed keys in `core/node.rs`; unknown keys kept in `extra`. Read leniently (`core/frontmatter.rs`): nothing a file contains makes it disappear, problems are listed in `index_problems`. Files without `id:` get `path_id(path)`, kept across moves; the id is stored in the index only, never written into the file. |
| `*.canvas.json` | JSON Canvas 1.0 + extensions | Extra node types: `sticky`, `shape` (`database`, `decision`, `actor`, `service`), `node_card` (`node_ref` → node id), `ink`. |
| `<asset>.annotations.json` | JSON | `highlight`, `ink`, `margin_note`, `text_callout`; highlights store the passage text, ink stores SVG path + OCR text. |
| `.unboundslate/index.sqlite` | SQLite (WAL) | Derived cache, git-ignored, rebuilt by a full scan. |

Phase 2 added `core/knowledge.rs` (note outline, live embed resolution, knowledge graph, validated annotation saves); see [knowledge.md](knowledge.md). Phase 3 added `core/work.rs` (work items, critical path), `core/capture.rs` (quick capture) and `core/github.rs` (Issues sync) and the optional `start_date` frontmatter key; see [work.md](work.md). Phase 4 added `core/board.rs` (validated board saves, Doc ↔ Canvas) and the typed `subpath` of file nodes; see [canvas.md](canvas.md).

Link resolution, in order: node id → vault path (with or without `.md` / `.canvas.json`) → path suffix (`folder/note`) → file name → title, all in Unicode NFC and case-insensitive (`key_*` columns, filled through the SQL function `slate_key`). For `[[links]]` in bodies a note in the linking note's folder wins, then the shortest path, like Obsidian. For `resolve()` calls from agents and the UI, a kind of match that finds several notes is an `Ambiguous` error listing the candidates; nothing is picked silently. See [knowledge.md](knowledge.md#opening-an-existing-obsidian-vault-in-place-fidelity-november-2026).

Writes to existing files go through `markdown::render_node` (since November 2026): only the frontmatter lines of changed keys and the changed part of the body are written, the BOM, line endings, comments, quoting and key order stay, and an unchanged node writes nothing.

Search: FTS5 (`unicode61`, diacritics removed, BM25 with title weighted 8×; a question whose words never occur together falls back to any of its words) and semantic search over passages (`chunks` table; an in-memory signature of every passage picks candidates, the stored vectors re-rank them, see [performance.md](performance.md)). The embedder is EmbeddingGemma 300M on device once installed, else a 384-dimension feature-hashing embedding. Hybrid mode fuses both rankings with reciprocal rank fusion. Since Phase 5 agents also write through logged, undoable tools; see [ai-readiness.md](ai-readiness.md).

Priority score (0–100): `0.35·priority_score + 0.25·tier + 0.30·deadline + 0.10·leverage − 15 if blocked`. The tier comes from the `tier` key (A/B/C) on the client's `type: client` node.

### How to use it

- **Desktop:** `npm run tauri dev`. On first launch the onboarding asks where the files live (new empty vault, existing folder or the sample data); the demo vault is only written to `~/Library/Application Support/dev.unboundslate.desktop/Demo Vault` when “Try with sample data” is chosen ([onboarding.md](onboarding.md), November 2026). Open another folder under Settings → Vault, or or import Obsidian / OneNote through the command line (`⌘K` → `open vault`, `import obsidian`, `import onenote`). The UI itself is described in [ui-shell.md](ui-shell.md).
- **Agents:** see the README or the **Agents** panel. The token lives in `config.json` next to the demo vault (file mode 0600), never inside a vault.
- **REST:** `GET /api/search?q=`, `GET /api/nodes?type=task&client=`, `GET /api/nodes/<ref>`, `GET /api/canvases/<ref>/mermaid`, `GET /api/highlights?asset=`, `GET /api/priorities`, `POST /api/tasks`, `POST /api/tools/<name>`, `GET /api/events` (SSE).

## Watch out for

- **Semantic search needs the model.** Without the opt-in model download the hashing embedding is used, which matches words, not meaning (Phase 5, [ai-readiness.md](ai-readiness.md)).
- **OneNote:** `.one` files are proprietary, so the importer reads exported HTML pages (Graph API page content or export tools) and Markdown exports. A direct Graph API import needs OAuth and is not built yet.
- **OCR is not built yet.** Ink annotations carry an `ocr_text` field that the Phase 2 OCR pipeline will fill; the demo data sets it by hand.
- **Security:** the HTTP server binds to 127.0.0.1 only, requires a bearer token, rejects non-local `Origin` headers (DNS rebinding) and offers `--read-only`. Anyone with the token can write tasks into the vault. Writes never leave the vault (symlinks are resolved) and never touch hidden folders; `import_preview` over MCP only reads inside the vault (November 2026).
- **Index and lock of synced vaults live outside the vault.** For a vault in iCloud Drive, Google Drive, OneDrive, Dropbox, any File Provider folder or on a network volume, `index.sqlite` (+ WAL/SHM) and `write.lock` live in `~/Library/Caches/dev.unboundslate.desktop/vaults/<name>-<hash>/` (`$UNBOUNDSLATE_CACHE_DIR` overrides it); app and MCP server derive the same folder from the canonical vault path (`core/cloud.rs`, [onboarding.md](onboarding.md)).
- **One write lock per vault.** Two processes on the same vault (app + `unboundslate-mcp`) are serialized through `.unboundslate/write.lock` (advisory `flock`; in the cache folder for synced vaults). The lock file is harmless to delete when no UnboundSlate process runs. Since then the minimum Rust version is 1.89 (`File::lock`).
- **Duplicate ids** in two files are indexed as `<id>~<hash>` with a warning instead of failing. Only explicit `id:` keys can collide; derived ids come from the path. Writes never write an id back into an existing file.
- **Schema version 3** (November 2026) adds match keys, display titles, `index_problems` and `recent_removals`; an older index is dropped and rebuilt by the next scan.
- **Schema version 4** (November 2026, performance) moves bodies into their own table, stores mtime/size per file, int8 passage vectors and their signatures, and uses 16 KB pages; an older index file is deleted and rebuilt. One writer connection plus four read-only connections; scans write in batches and resolve links once at the end. Details and measurements: [performance.md](performance.md).
- **Not covered by the spec in Phase 1:** CRDT multi-device sync, E2E encryption and the team wiki (E1.4) are out of scope for Phases 1–5 as described in the build directive.

## Sources

- Model Context Protocol specification 2025-06-18 (lifecycle, tools, resources, Streamable HTTP and legacy SSE transports): https://modelcontextprotocol.io/specification/2025-06-18
- JSON Canvas 1.0 specification: https://jsoncanvas.org/spec/1.0/
- Tauri v2 documentation (Vite setup, capabilities, asset protocol): https://v2.tauri.app/
- SQLite FTS5 documentation (BM25, snippet, query syntax): https://www.sqlite.org/fts5.html
- Mermaid flowchart syntax: https://mermaid.js.org/syntax/flowchart.html
- Obsidian help, internal links and accepted file formats (link resolution rules): https://help.obsidian.md/links, https://help.obsidian.md/file-formats
- Unicode Standard Annex #15, normalization forms: https://unicode.org/reports/tr15/
- Microsoft Graph OneNote page content (HTML, `data-tag="to-do"`): https://learn.microsoft.com/graph/onenote-get-content
- Reciprocal rank fusion: Cormack, Clarke, Büttcher (2009), *Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods*, SIGIR.
- Write lock and atomic writes (November 2026): Rust `std::fs::File` (`lock`, `try_lock`, `sync_all`): https://doc.rust-lang.org/std/fs/struct.File.html, and the macOS manual pages `flock(2)`, `fsync(2)`, `rename(2)`.
- No YouTube videos or other studies were used.
