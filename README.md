<div align="center">

<img src="public/logo.svg" width="96" alt="UnboundSlate logo" />

# UnboundSlate

**AI-First Knowledge, Infinite Canvas & Project OS.**
*Humans think in sketches, PDF highlights, and whiteboards. AI agents need structured Markdown and graphs. UnboundSlate unites both, 100% local-first.*

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
[![Built with Rust & Tauri](https://img.shields.io/badge/Built%20with-Rust%20%26%20Tauri-orange.svg)](https://tauri.app/)
[![MCP Native](https://img.shields.io/badge/AI-MCP%20Server%20Built--In-38BDF8.svg)](#-ai-native-architecture-everything-is-a-node)
[![Local-First](https://img.shields.io/badge/Architecture-Local--First-10B981.svg)](#-ai-native-architecture-everything-is-a-node)

[Why UnboundSlate](#-why-unboundslate) • [Core Features](#-core-features) • [AI & MCP](#-ai-native-architecture-everything-is-a-node) • [Getting Started](#-getting-started) • [Comparison](#-replacing-your-fragmented-stack) • [Roadmap](#%EF%B8%8F-roadmap)

</div>

---

## ⚡ Why UnboundSlate?

If you are building an **AI-first company**, running client workshops, or managing complex projects, your workflow is broken across five disconnected silos:
- Your networked knowledge lives in **Obsidian**
- Your PDF annotations & freehand notes live in **OneNote**
- Your client architecture diagrams & brainstorms are trapped as pixels in **Mural / Miro**
- Your sprints, client priorities & issues live in **Jira / Trello / GitHub**
- Your actual execution time lives in **Google Calendar**

Worse: **your AI agents cannot see what you sketched on a whiteboard or highlighted inside a client PDF.**

**UnboundSlate** replaces all five tools with a single native desktop app built in **Rust & Tauri**, storing everything as plain Markdown & open JSON on your disk, and exposing it to your AI agents through a built-in **Model Context Protocol (MCP) server**.

---

## ✨ Core Features

> Status markers: ✅ shipped · 🛠️ planned (see [Roadmap](#%EF%B8%8F-roadmap)). The full requirement-by-requirement status is in [docs/parity.md](docs/parity.md): UnboundSlate does **not** yet replace any of the tools below completely.

### 🖥️ One calm interface
- ✅ **Today · Work · Knowledge · Canvas · Calendar** as one line of navigation, a client scope and a single command line (`⌘K`). Design system v3: hairline grid, Geist type, numbers as telemetry ([docs/ui-shell.md](docs/ui-shell.md)).
- ✅ **Today** picks one next step from your time blocks and the priority engine, with the reasons behind it.
- ✅ **Command:** type a sentence ("Draft offer for Acme fri 2h p1"), review the plan with its conflicts and consequences, press Run, undo with `⌘Z`.

### 🧠 Agent-Native Knowledge Base & PDF Highlight Extraction *(Obsidian + OneNote)*
- ✅ **Typed Markdown nodes:** CommonMark with strictly typed YAML frontmatter (`id`, `title`, `type`, `client`, `project`, `status`, `priority_score`, `due_date`, `duration_minutes`, `gcal_event_id`, `github_issue_url`, `tags`, `relations`, `block_ids`). Unknown keys survive every round trip.
- ✅ **Bi-directional links:** `[[WikiLinks]]`, `![[Note#^block-id]]` and `![[Note#Heading]]` transclusions, backlinks, typed relations (`blocks`, `blocked_by`, `parent`) and unlinked mentions.
- ✅ **Search:** SQLite FTS5 full-text plus semantic search over passages with a local multilingual model (EmbeddingGemma 300M, opt-in download, then offline) in `sqlite-vec`, fused into hybrid ranking ([docs/ai-readiness.md](docs/ai-readiness.md)).
- ✅ **PDF highlight extraction:** non-destructive annotation layers next to the PDF; highlighted passages and margin notes become a structured `## Extracted Highlights & Annotations` Markdown block. PDF text is indexed. Handwriting on PDFs and text in images are read on the Mac with Apple Vision.
- ✅ **Importers:** Obsidian vaults (notes, JSON Canvas boards, attachments) and OneNote exports (HTML pages with notebook/section hierarchy).
- ✅ **Hybrid block editor:** WYSIWYG on plain Markdown (TipTap) with `/` blocks, `[[` autocomplete (incl. `[[Note#heading` and `^block` ids), live `![[transclusions]]`, callouts, KaTeX math and syntax highlighting. Files round-trip byte for byte ([docs/knowledge.md](docs/knowledge.md)).
- ✅ **PDF viewer with highlighter, pen and notes:** pdf.js with a non-destructive layer; every mark updates the `## Extracted Highlights & Annotations` block agents read.
- ✅ **Knowledge graph:** local and global, filters, path search between two notes.
- ✅ **Pages like Notion:** properties panel, templates with placeholders, foldable toggles, live database views and boards embedded in any page, and a Canvas tab on every page (Doc ↔ Canvas like AFFiNE).
- ✅ **Block drag handles** and **related notes by meaning** next to backlinks and unlinked mentions.
- ✅ **Notion & OneNote:** columns, foldable list items, database calendar and timeline views, two-way relations, notebooks → sections → pages, audio recording with timestamps ([docs/knowledge.md](docs/knowledge.md)).
- 🛠️ Graph time-lapse, version history, inline comments, OCR outside macOS.

### 🎨 Dual-Mode Infinite Canvas & LLM-Readable Whiteboards *(Mural Par-Excellence)*
- ✅ **Open canvas format:** `.canvas.json` is compatible with [JSON Canvas 1.0](https://jsoncanvas.org/) (Obsidian) and adds sticky notes, architecture shapes, live node cards and votes.
- ✅ **Live semantic topology & auto-Mermaid:** every board compiles to clusters (frames + color clusters), labelled directed edges and a valid **Mermaid.js** flowchart. Live cards show the current title of the note they point to.
- ✅ **Interactive infinite canvas:** stickies, text, frames, architecture shapes, ink, live task and note cards, connectors with magnetic anchors and labels, mindmap shortcuts (Tab / ⏎), undo, about 60 FPS with 3 000 elements ([docs/canvas.md](docs/canvas.md)).
- ✅ **Doc ↔ Canvas:** a note opens as a board with one frame per section; a sticky moves into the document as a live block.
- ✅ **Facilitation:** frames as slides (Present), timer, dot voting, private mode with reveal.
- ✅ **Mural-style toolkit:** 17 shapes with process roles, connectors that snap (curved, straight, elbow), click a side dot for the next process step, free arrows, stroke width and dash, tables, 194 icons, images (paste, drop, OCR), 14 templates, smart guides, copy and paste.
- ✅ **Boards in words:** agents get the board as Markdown (frames with positions, tables, numbered process flows with branches, every labelled connection), where Mural only exports PDF or HTML.
- ✅ **Mural extras:** threaded comments, reactions, rotation, groups, minimap, export as PNG / SVG / vector PDF / Markdown ([docs/canvas.md](docs/canvas.md)).
- 🛠️ Real-time multi-user boards and Follow-me mode, web previews.

### 🗃️ Databases on Markdown *(Notion + Trello)*
- ✅ A note with `type: database` defines typed properties (select, multi-select, date, number, checkbox, person, relation, formula, rollup, files) and views (table, board, gallery, list) with filters and sorting; every row is a normal note with its values in the frontmatter. Boards move cards between columns by drag, cards show covers, tags and checklist progress. Agents use `query_database` and `upsert_row` ([docs/databases.md](docs/databases.md)).

### 📋 Multi-Client Project Management & GitHub Sync *(Jira + Linear + Trello)*
- ✅ **Client context:** every node can belong to a `client`; the scope in the top bar switches every screen between all clients and one client.
- ✅ **Weighted priority engine:** manual `priority_score`, client tier, deadline proximity, unblocking leverage and a blocked penalty, with a breakdown per task.
- ✅ **Five views of one task set:** Outline (Client → Initiative → Epic → Story → Subtask with progress), Board (swimlanes, WIP limits), Gantt (critical path, dependency arrows, drag to reschedule), Table (filters, saved views) and a cross-client priority Matrix ([docs/work.md](docs/work.md)). Today is My Day.
- ✅ **Quick capture anywhere:** `⌥Space` opens a capture line that understands dates, times, durations, @clients, priorities and #tags (parsed in Rust; agents use the same parser via MCP).
- ✅ **Two-way GitHub Issues sync:** issues become task nodes per client; closing a task closes the issue. Token in the macOS Keychain.
- ✅ **Trello & Jira:** board columns by any field, cards with covers, labels, checklists and story points, Gantt milestones, recurring tasks, no-code automation rules, pull-request status, issue comments, issues from local tasks ([docs/work-automation.md](docs/work-automation.md)).
- 🛠️ GitHub App (personal token only), working-day calendars and resource levelling.

### 📅 True Two-Way Google Calendar Sync & Smart Time-Blocking
- ✅ OAuth 2.0 PKCE with your own client ID, tokens in the macOS Keychain, several accounts and calendars, `syncToken` delta sync, offline queue and conflict merging; week and day view with drag-and-drop time-blocking; smart schedule (plan → Run → Undo); meeting notes whose checkboxes become client tasks ([docs/calendar.md](docs/calendar.md)).

### 🔄 Encrypted Multi-Device Sync & Importers
- ✅ End-to-end encrypted sync (XChaCha20-Poly1305, key in the Keychain) through a folder (iCloud, Dropbox, Syncthing), WebDAV, S3 or Git, with three-way merges and kept conflicts ([docs/sync.md](docs/sync.md)).
- ✅ GitHub sync of the vault as plain Markdown: Settings → Sync → GitHub connects in 2–3 clicks (device flow, `gh` CLI or a token, all in the Keychain), creates or picks a private repository, then commits, merges and pushes by itself; same-line edits keep a `(conflict github <date>)` copy, nothing is force-pushed ([docs/sync.md](docs/sync.md#github-the-vault-as-a-git-repository)).
- ✅ Importers for Trello, Jira, Miro, Mural, ICS calendars and Notion, with dry run and Undo ([docs/import.md](docs/import.md)).
- 🛠️ Live co-editing, iPad app, signed and notarised builds.

---

## 🤖 AI-Native Architecture („Everything is a Node“)

```text
my-vault/
├── clients/
│   └── acme-corp/
│       ├── architecture-workshop.md          # Markdown + YAML frontmatter (client, status, gcal_event_id)
│       ├── architecture-workshop.canvas.json # JSON Canvas + live Mermaid topology
│       └── tasks/
│           └── gh-142-webhook-pipeline.md    # Task node linked to a GitHub issue
├── assets/
│   ├── acme-rfp.pdf                          # Original PDF (never modified)
│   └── acme-rfp.pdf.annotations.json         # Non-destructive highlight & ink layer
└── .unboundslate/index.sqlite                # Derived index (rebuildable, git-ignored)
```

- **Built-in MCP server.** Connect Claude Code, Cursor, Windsurf, Claude Desktop or n8n. Read: `get_vault_overview`, `get_schema`, `search_nodes`, `get_node_context`, `get_canvas_topology`, `get_pdf_highlights`, `get_work_plan`, `list_client_priorities`, `get_agent_activity`. Write (logged, undoable, `dry_run`): `write_note`, `upsert_task`, `quick_capture`, `link_nodes`, `edit_canvas`, `annotate_pdf`, `undo_agent_change`. Resources: `slate://schema`, `slate://node/{id}`, `slate://canvas/{id}/mermaid`.
- **Three transports, one engine:** stdio, Streamable HTTP (`POST /mcp`) and legacy HTTP+SSE (`GET /sse`), plus a REST API (`/api/...`) and a live change stream (`/api/events`).
- **Rust core + SQLite/FTS5.** The filesystem is always the single source of truth. A watcher re-indexes external edits within ~250 ms.

Details: [docs/architecture.md](docs/architecture.md).

---

## 🚀 Getting Started

Requirements: macOS 11+ (Apple Silicon or Intel), Rust 1.89+, Node.js 20+.

```bash
npm install
npm run tauri dev          # desktop app (first launch: the onboarding)
npm run tauri build        # release bundle: src-tauri/target/<target>/release/bundle/
```

### First launch

The app asks where your files should live, in one full-window onboarding:

- **New empty vault**: a name and a place. Documents and every iCloud Drive, Google Drive, OneDrive and Dropbox folder found on this Mac are offered with one click; **Choose folder…** opens any other. The vault starts with a single “Start here” note.
- **Open an existing folder**: for example an Obsidian vault. The app shows what is in it, opens it without changing a note and proposes its conventions (clients, statuses, checkbox tasks) for confirmation.
- **Try with sample data**: the fictional demo agency, kept in the app's own folder.

A vault in a cloud folder just syncs: the search index and the write lock stay on this Mac (`~/Library/Caches/dev.unboundslate.desktop/vaults/`), conflict copies and files that are not downloaded yet are listed under **Settings → Vault health**. Switch vaults, see recent ones or open the sample data under **Settings → Vault**. Details: [docs/onboarding.md](docs/onboarding.md).

### Connect an agent

```bash
# Claude Code, stdio (dev build)
claude mcp add unboundslate -- "$PWD/src-tauri/target/debug/unboundslate-mcp" --vault "/path/to/vault"

# Installed app
claude mcp add unboundslate -- /Applications/UnboundSlate.app/Contents/MacOS/unboundslate mcp --vault "/path/to/vault"

# Headless HTTP server (n8n, scripts). Token: in the app under "Agents", or pass --token.
npm run mcp -- --vault ./my-vault --http --port 4317
curl -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:4317/api/search?q=webhook"
```

The desktop app also serves MCP on `http://127.0.0.1:4317/mcp` while it runs. The **Agents** panel shows the exact command, URL and token.

### Tests

```bash
cd src-tauri && cargo test && cargo clippy --all-targets
npm test           # UI logic (Vitest): planner, Markdown round trip, PDF geometry, graph
npm run build
```

UI without the desktop shell: `npm run dev`, then open `http://localhost:1420/preview.html?screen=today` (or `?screen=onboarding` for the first launch) (Tauri bridge mocked with demo fixtures, see [docs/ui-shell.md](docs/ui-shell.md)).

---

## 🔄 Replacing Your Fragmented Stack

| Capability | Legacy Stack | UnboundSlate |
| :--- | :--- | :--- |
| **Networked Notes & Graph** | Obsidian | ✅ Editor, links, transclusion, graph, semantic search, templates, live queries, encrypted sync |
| **PDF Highlights, Handwriting & Audio** | OneNote | ◐ Highlighter, pen, OCR, audio, notebooks · 🛠️ image annotation, iPad pen |
| **Databases & Wiki** | Notion / Confluence | ◐ Databases with all views, formulas, rollups, relations, columns, templates · 🛠️ team spaces, permissions, comments, history |
| **Infinite Whiteboard & Workshops** | Mural / Miro | ◐ Full toolkit, comments, export, boards described for agents · 🛠️ real-time multi-user, Follow-me |
| **Multi-Client Kanban, Gantt & GitHub** | Jira / Trello | ✅ Five views, configurable board, milestones, recurrence, automations, PRs, importers |
| **2-Way Google Calendar & Time-Blocking** | Google Calendar | ✅ Two-way sync, time-blocking, smart schedule, meeting notes · polling instead of push |
| **AI Agent Readiness** | Fragmented APIs | ✅ Local MCP server: read and write everything, audit log with undo, schema, semantic search, OCR |

◐ = core built, gaps listed in [docs/parity.md](docs/parity.md).

---

## 🗺️ Roadmap

- [x] **Architecture & v2 Specification** ([docs/spec](docs/spec/lastenheft_unboundslate_v2_ai_first.md))
- [x] **Phase 1 – Rust Core, Node Engine & MCP Server:** file watcher, SQLite/FTS5 index, Markdown/YAML serializer, link & transclusion resolver, canvas topology, Obsidian/OneNote importers, local MCP server (stdio, HTTP, SSE) and REST API, demo workspace.
- [ ] **Phase 2 – Knowledge Base & PDF Highlight Extraction**
  - [x] Design system v3 and app shell: top navigation, client scope, command line with plan → Run → Undo, screens Today, Work, Knowledge, Canvas, Calendar (read-only) ([docs/ui-shell.md](docs/ui-shell.md))
  - [x] Today on real data: priority engine and time blocks (`time_blocks`)
  - [x] Hybrid block editor (TipTap) with slash commands, wikilink autocomplete, transclusion, callouts, LaTeX ([docs/knowledge.md](docs/knowledge.md))
  - [x] PDF viewer (pdf.js) with highlighter, pen and notes writing the annotation layer and the extracted-highlights block
  - [x] Knowledge graph (local/global, filters, path search)
  - [x] OCR for handwriting, real embeddings (`sqlite-vec` + local model), done in Phase 5
- [x] **Phase 3 – Multi-Client Tasks & GitHub Sync** ([docs/work.md](docs/work.md))
  - [x] Work model in Rust: hierarchy, dependencies, `start_date`, critical-path schedule (`work_items`, MCP `get_work_plan`)
  - [x] Outline, Board (swimlanes, WIP limits), Gantt (critical path, drag to reschedule), Table (filters, saved views), priority Matrix; Today as My Day
  - [x] NLP quick capture in Rust, `⌥Space` window, MCP `quick_capture`
  - [x] Two-way GitHub Issues sync (Keychain token, repo → client mapping, conflict rules)
  - [ ] Pull-request status, issue comments, creating issues from local tasks
- [x] **Phase 4 – Dual-Mode Canvas & Auto-Mermaid** ([docs/canvas.md](docs/canvas.md))
  - [x] Interactive canvas on `.canvas.json`: stickies, frames, shapes, ink, live cards, labelled connectors, mindmap shortcuts, undo, culling + level of detail
  - [x] Doc ↔ Canvas (`doc_board`, `card_to_doc`), live section and block cards
  - [x] Present, timer, voting, private mode
  - [ ] Real-time collaboration (CRDT), Follow-me mode
- [x] **Phase 5 – AI readiness** ([docs/ai-readiness.md](docs/ai-readiness.md))
  - [x] Agent write tools (`write_note`, `link_nodes`, `edit_canvas`, `annotate_pdf`) with dry runs, an audit log and undo (Agents screen, ⌘Z)
  - [x] `get_schema` / `slate://schema`
  - [x] Semantic search: passages, `sqlite-vec`, EmbeddingGemma 300M on device
  - [x] OCR of handwriting and images with Apple Vision; one-click linking of unlinked mentions
- [x] **Phase 6 – Closing the Epic 1–3 gaps:** Mural toolkit and boards in words, databases (Notion/Trello), Notion/AFFiNE pages, Mural extras, Trello/Jira work and automations, Notion/OneNote extras, importers ([docs/parity.md](docs/parity.md))
- [x] **Phase 7 – Two-Way Google Calendar & Smart Time-Blocking** ([docs/calendar.md](docs/calendar.md))
- [x] **Phase 8 – Multi-device sync:** end-to-end encrypted, folder / WebDAV / S3 / Git ([docs/sync.md](docs/sync.md))
- [x] **Hardening on real data:** audit of real-world vaults, then data safety, performance at 25k/50k notes, Obsidian fidelity, a source-preserving editor, vault conventions and agent tooling; all quality gates pass ([docs/audit-2026-11.md](docs/audit-2026-11.md), [docs/performance.md](docs/performance.md))
- [ ] **Next:** dogfooding on a real-world vault, then real-time co-editing (relay), team spaces and permissions, version history, iPad companion, signed builds, GitHub App

---

## 📄 License

Distributed under the **GNU AGPLv3 License** to keep UnboundSlate free, local-first, and open source forever. See [`LICENSE`](LICENSE).
