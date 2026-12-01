<div align="center">

<h1><img src="brand/repository-cover.png" width="100%" alt="UnboundSlate — Notes, boards and tasks. One local workspace for people and AI agents." /></h1>

**Local-first knowledge base, infinite canvas and project workspace that people and AI agents share.**

*People think in sketches, PDF highlights and whiteboards. AI agents need structured Markdown and graphs. UnboundSlate keeps both in plain files on your disk and serves them to your agents through a built-in MCP server.*

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](LICENSE)
[![Built with Rust & Tauri](https://img.shields.io/badge/Built%20with-Rust%20%26%20Tauri-orange.svg)](https://tauri.app/)
[![MCP server built in](https://img.shields.io/badge/AI-MCP%20server%20built--in-38BDF8.svg)](#ai-native-architecture-everything-is-a-node)
[![Local-first](https://img.shields.io/badge/Architecture-Local--first-10B981.svg)](#ai-native-architecture-everything-is-a-node)

[Why](#why-unboundslate) · [Status](#project-status) · [Screenshots](#screenshots) · [Features](#features) · [Architecture](#ai-native-architecture-everything-is-a-node) · [Getting started](#getting-started) · [Roadmap](#roadmap) · [How we build](#how-we-build) · [Contributing](#contributing) · [Licence](#licence)

</div>

---

## Why UnboundSlate?

If you run client workshops, manage several projects at once or build with AI agents, your work is probably spread across separate tools: notes in one app, PDF annotations and handwriting in another, whiteboards in a third, tasks in a tracker and time in a calendar. Your AI agents cannot see what you sketched on a whiteboard or highlighted inside a PDF.

UnboundSlate is a native desktop app (Rust and Tauri) that brings these together:

- Everything is stored as **plain Markdown and open JSON** in a folder you choose. You can open the same folder in Obsidian, edit it with any editor or put it under Git.
- A **built-in Model Context Protocol (MCP) server** lets agents such as Claude Code or Cursor read and write notes, tasks, boards and PDF highlights. Every agent write supports a dry run, is logged and can be undone.
- Boards and PDF annotations are **readable by language models**: a whiteboard compiles to clusters, labelled edges and a Mermaid flowchart; highlights become a Markdown block.

## Project status

UnboundSlate is an early, actively developed project (version 0.1). It runs on macOS today; Windows 10/11 support is implemented and set up in CI, but neither a CI run nor a PC has confirmed it yet ([docs/platforms.md](docs/platforms.md)); builds are not signed or notarised yet. It does **not** yet replace any of the tools it is compared with below. The requirement-by-requirement status, with honest ✅ / ◐ / ✗ markers, is in [docs/parity.md](docs/parity.md). Quality gates (data safety, performance at 25k/50k notes, Obsidian fidelity) and their measured results are in [docs/audit-2026-11.md](docs/audit-2026-11.md) and [docs/performance.md](docs/performance.md); an honest per-tool comparison (better / equal / worse) is in [docs/audit-2026-11-26.md](docs/audit-2026-11-26.md).

## Screenshots

The same fictional workspace in both themes, captured in the WebKit browser preview. Select an image to open it at full resolution.

| View | Dark | Light |
| --- | --- | --- |
| **Canvas · Idea wall** | [![Workshop wall with visitor quotes, sticky notes and a proposed experiment in dark mode](docs/screenshots/canvas-ideas-dark.png)](docs/screenshots/canvas-ideas-dark.png) | [![Workshop wall with visitor quotes, sticky notes and a proposed experiment in light mode](docs/screenshots/canvas-ideas-light.png)](docs/screenshots/canvas-ideas-light.png) |
| **Canvas · System architecture** | [![Canvas showing a reservation system, its retry policy and connected services in dark mode](docs/screenshots/canvas-dark.png)](docs/screenshots/canvas-dark.png) | [![Canvas showing a reservation system, its retry policy and connected services in light mode](docs/screenshots/canvas-light.png)](docs/screenshots/canvas-light.png) |
| **Work** | [![Kanban board with backlog, work in progress, review and blocked cards in dark mode](docs/screenshots/work-dark.png)](docs/screenshots/work-dark.png) | [![Kanban board with backlog, work in progress, review and blocked cards in light mode](docs/screenshots/work-light.png)](docs/screenshots/work-light.png) |
| **Knowledge** | [![Acme kickoff note with an agenda, an embedded requirement and backlinks in dark mode](docs/screenshots/knowledge-dark.png)](docs/screenshots/knowledge-dark.png) | [![Acme kickoff note with an agenda, an embedded requirement and backlinks in light mode](docs/screenshots/knowledge-light.png)](docs/screenshots/knowledge-light.png) |
| **Today** | [![Current focus block, priority reasons and the rest of the day in dark mode](docs/screenshots/today-dark.png)](docs/screenshots/today-dark.png) | [![Current focus block, priority reasons and the rest of the day in light mode](docs/screenshots/today-light.png)](docs/screenshots/today-light.png) |
| **Calendar** | [![Week of 23 November with meetings, time blocks and the task backlog in dark mode](docs/screenshots/calendar-dark.png)](docs/screenshots/calendar-dark.png) | [![Week of 23 November with meetings, time blocks and the task backlog in light mode](docs/screenshots/calendar-light.png)](docs/screenshots/calendar-light.png) |

To explore the demo, run `npm run dev` and open `http://localhost:1420/preview.html?screen=today`. Add `&theme=light` to switch themes. See the [preview guide](docs/ui-shell.md#how-to-work-on-the-ui).

## Features

Status markers: ✅ shipped · ◐ partly built · planned items are listed under [Roadmap](#roadmap).

### One calm interface
- ✅ **Today · Work · Knowledge · Canvas · Calendar** as one line of navigation, a client scope and a single command line (`⌘K`). Design system v3: hairline grid, Geist type, numbers set like telemetry, dark and light themes ([docs/ui-shell.md](docs/ui-shell.md)).
- ✅ **Today** picks one next step from your time blocks and the priority engine, with the reasons behind it.
- ✅ **Command:** type a sentence ("Draft offer for Acme fri 2h p1"), review the plan with its conflicts and consequences, press Run, undo with `⌘Z`.

### Knowledge base and PDF highlights
- ✅ **Typed Markdown nodes:** CommonMark with typed YAML frontmatter (`id`, `title`, `type`, `client`, `project`, `status`, `priority_score`, `due_date`, …). Unknown keys survive every round trip.
- ✅ **Links:** `[[WikiLinks]]`, `![[Note#^block-id]]` and `![[Note#Heading]]` transclusions, backlinks, typed relations (`blocks`, `blocked_by`, `parent`) and unlinked mentions.
- ✅ **Search:** SQLite FTS5 full-text search plus optional semantic search with a local multilingual model (EmbeddingGemma 300M, opt-in download, then offline) in `sqlite-vec`, fused into hybrid ranking ([docs/ai-readiness.md](docs/ai-readiness.md)).
- ✅ **PDF viewer with highlighter, pen and notes:** a non-destructive annotation layer next to the PDF; every mark updates an `## Extracted Highlights & Annotations` block that agents read. Handwriting and text in images are read on the Mac with Apple Vision.
- ✅ **Block editor on plain Markdown** (TipTap): `/` blocks, `[[` autocomplete, live transclusions, callouts, KaTeX math, syntax highlighting, tables. Unedited parts of a file stay byte for byte ([docs/knowledge.md](docs/knowledge.md)).
- ✅ **Knowledge graph**, **page properties and templates**, foldable toggles, columns, embedded database views and a Canvas tab on every page.
- ✅ **Importers:** Obsidian vaults (notes, JSON Canvas boards, attachments), OneNote, Notion, Trello, Jira, Miro, Mural and ICS calendars, with dry run and undo ([docs/import.md](docs/import.md)).

### Infinite canvas that language models can read
- ✅ **Open format:** `.canvas.json` is compatible with [JSON Canvas 1.0](https://jsoncanvas.org/) and adds sticky notes, architecture shapes, live note and task cards and votes.
- ✅ **Live topology and Mermaid:** every board compiles to clusters, labelled directed edges and a valid Mermaid flowchart; agents get the whole board as Markdown.
- ✅ Open **Object library** to place one of 21 shapes, six editable assemblies or three complete walls. Search for a shape in English or German. Draw a branch from a decision, insert a step into an existing connection, or move a group with its arrows attached. [Object library](docs/canvas-stage.md#object-library-and-workshop-walls) · [Drawing a process](docs/canvas.md#drawing-and-revising-a-process)
- ✅ Boards also support ink, tables, icons, images with OCR, mind-map shortcuts, smart guides, comments, reactions, a minimap and PNG, SVG, PDF and Markdown exports.
- ✅ **Facilitation:** frames as slides, timer, dot voting, private mode, and a library of workshop templates with facilitation scripts.
- ✅ In **Canvas → Freigabe-Workshop**, collect observations, review groups, vote and turn the outcome into a decision and an assigned task. Both link back to the original stickies. The guided script is in German and works offline. [Guided approval workshop](docs/canvas.md#guided-approval-workshop)
- ◐ Real-time multi-user boards are not built yet.

### Databases on Markdown
- ✅ A note with `type: database` defines typed properties (select, date, number, relation, formula, rollup, …) and table, board, gallery and list views; every row is an ordinary note ([docs/databases.md](docs/databases.md)).

### Multi-client projects and GitHub
- ✅ **Client context:** every node can belong to a client; one switch scopes every screen.
- ✅ **Priority engine** with a breakdown per task; **five views** of one task set: Outline, Board, Gantt (critical path), Table and a priority Matrix ([docs/work.md](docs/work.md)).
- ✅ In **Work → Board**, insert a card between two others, review individual lines from pasted meeting notes and move selected cards together with one Undo. [Daily Kanban](docs/work.md#daily-kanban)
- ✅ In **Work → Planning**, triage the inbox, compare cycle estimates with available calendar time and follow a blocker to its milestone. Agents can read the same figures and source references with `get_cycle_plan`. [Cycle planning](docs/work.md#cycle-planning)
- ✅ **Quick capture** (`⌥Space`) that understands dates, durations, clients, priorities and tags.
- ✅ **Two-way GitHub Issues sync**, pull-request status and automation rules ([docs/work-automation.md](docs/work-automation.md)).

### Calendar and sync
- ✅ **Two-way Google Calendar sync** with your own OAuth client ID (PKCE, tokens in the macOS Keychain), time-blocking by drag and drop and meeting notes whose checkboxes become tasks ([docs/calendar.md](docs/calendar.md)).
- ✅ **End-to-end encrypted sync** through a folder (iCloud, Dropbox, Syncthing), WebDAV, S3 or Git, with three-way merges; or GitHub sync of the vault as plain Markdown ([docs/sync.md](docs/sync.md)).

## AI-native architecture ("everything is a node")

```text
my-vault/
├── clients/
│   └── acme-corp/
│       ├── architecture-workshop.md          # Markdown + YAML frontmatter
│       ├── architecture-workshop.canvas.json # JSON Canvas + live Mermaid topology
│       └── tasks/
│           └── gh-142-webhook-pipeline.md    # Task node linked to a GitHub issue
├── assets/
│   ├── acme-rfp.pdf                          # Original PDF (never modified)
│   └── acme-rfp.pdf.annotations.json         # Non-destructive highlight and ink layer
└── .unboundslate/                            # Vault settings; the search index lives outside the vault
```

- **Built-in MCP server.** Connect Claude Code, Cursor, Windsurf, Claude Desktop or automation tools such as n8n. Read tools include `get_vault_overview`, `get_schema`, `search_nodes`, `get_node_context`, `get_canvas_topology`, `get_pdf_highlights` and `get_work_plan`. Write tools (`write_note`, `upsert_task`, `quick_capture`, `link_nodes`, `edit_canvas`, `annotate_pdf`) support `dry_run`, are logged and can be undone with `undo_agent_change` or `⌘Z`.
- **Three transports, one engine:** stdio, Streamable HTTP (`POST /mcp`) and HTTP+SSE (`GET /sse`), plus a REST API (`/api/...`) and a live change stream.
- **Rust core with SQLite/FTS5.** The files are always the source of truth; the index can be rebuilt at any time. A watcher re-indexes external edits within about 250 ms.

A workshop and its delivery plan share the same files:

```mermaid
flowchart LR
    board["Workshop observations"] --> review["Group and vote"]
    review --> decision["Decision note with source links"]
    review --> task["Task note with source links"]
    task --> kanban["Work board"]
    task --> plan["Cycle planning"]
    calendar["Local calendar and work hours"] --> plan
    plan --> report["MCP: get_cycle_plan"]
```

[Architecture and storage formats](docs/architecture.md).

## Download

Preview builds for macOS (Apple Silicon and Intel) and Windows (experimental), plus the command-line tool, are on the [Releases page](https://github.com/NicoMario/unboundslate/releases). They are **not signed** with an Apple Developer ID or a Windows certificate: macOS asks once (System Settings → Privacy & Security → *Open Anyway*), Windows SmartScreen once (*More info → Run anyway*). Try them with the sample data or a copy of a vault.

```bash
unboundslate-cli serve --vault ~/Notes   # the full app in your browser, local only
unboundslate-cli --help                  # mcp, import, conventions, check
```

How releases are built, what is checked and what is open: [docs/releases.md](docs/releases.md).

## Getting started

**macOS** 11+ (Apple Silicon or Intel): Xcode Command Line Tools (`xcode-select --install`), Rust 1.89+ (rustup), Node.js 20+.

```bash
git clone <this repository>
cd unboundslate
npm install
npm run tauri dev          # desktop app in development mode (first launch: onboarding)
npm run tauri build        # .app and .dmg in src-tauri/target/release/bundle/
```

**Windows** 10/11 (x64): Microsoft C++ Build Tools ("Desktop development with C++"), WebView2 Runtime (preinstalled on Windows 11), Rust 1.89+ (rustup, MSVC toolchain), Node.js 20+, and Git for Windows for Git sync.

```powershell
git clone <this repository>
cd unboundslate
npm install
npm run tauri dev
npm run tauri build        # NSIS installer and MSI in src-tauri\target\release\bundle\
```

Differences between the two (OCR is macOS-only for now; Ctrl instead of ⌘; quick capture is Ctrl+Alt+Space on Windows) and what is verified where: [docs/platforms.md](docs/platforms.md).

On first launch the app asks where your files should live: a **new empty vault** (Documents or a detected iCloud Drive, Google Drive, OneDrive or Dropbox folder), an **existing folder** such as an Obsidian vault (opened in place without changing a note), or **sample data** with a fictional demo agency. Details: [docs/onboarding.md](docs/onboarding.md).

### Connect an agent

```bash
# Claude Code, stdio (development build)
claude mcp add unboundslate -- "$PWD/src-tauri/target/debug/unboundslate-mcp" --vault "/path/to/vault"

# Installed app (macOS; on Windows the installed unboundslate.exe takes the same arguments)
claude mcp add unboundslate -- /Applications/UnboundSlate.app/Contents/MacOS/unboundslate mcp --vault "/path/to/vault"

# Headless HTTP server. Token: in the app under "Agents", or pass --token.
npm run mcp -- --vault ./my-vault --http --port 4317
curl -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:4317/api/search?q=webhook"
```

While the desktop app runs it also serves MCP on `http://127.0.0.1:4317/mcp`; the **Agents** screen shows the exact command, URL and token.

### Tests

```bash
npx tsc --noEmit -p .                               # type check
npm test                                            # UI logic (Vitest)
npm run build                                       # production web build
cd src-tauri && cargo test && cargo clippy --all-targets   # Rust core, MCP server, app
```

`npm run gates` runs all of them in one go. CI runs the same checks on Linux, macOS and Windows for every pull request; how issues, pull requests, CI and releases work is in [docs/contribution-pipeline.md](docs/contribution-pipeline.md).

## Roadmap

Done:
- Rust core, node engine and MCP server: file watcher, SQLite/FTS5 index, Markdown/YAML round trip, links and transclusions, canvas topology, REST API.
- Knowledge base, PDF viewer with annotations, knowledge graph, block editor, OCR and on-device embeddings.
- Multi-client work views, reviewed Kanban capture, calendar-based cycle planning and two-way GitHub Issues sync.
- Editable workshop walls, direct process drawing, guided facilitation and source-linked decisions and tasks.
- Agent write tools with dry runs, audit log and undo; schema; semantic search.
- Databases on Markdown, importers, Google Calendar sync, end-to-end encrypted multi-device sync.
- Hardening on copies of real-world vaults and on synthetic 25k/50k-note vaults: data safety, performance, Obsidian fidelity, a source-preserving editor, vault conventions and agent tooling ([docs/audit-2026-11.md](docs/audit-2026-11.md)).

Next:
- Daily use on larger real vaults and fixing what that shows.
- Real-time co-editing, team spaces and permissions.
- Signed and notarised builds, a GitHub App instead of personal tokens, an iPad companion.
- Builds for Windows and Linux (the core is portable; OCR and the Keychain are macOS-only today).

The full public roadmap (Now / Next / Later, linked to the parity rows) is in [ROADMAP.md](ROADMAP.md); [docs/parity.md](docs/parity.md) tracks every requirement with an honest status.

## How we build

- [VISION.md](VISION.md): the problem, the product, the principles, the non-goals and how decisions are made.
- [DESIGN.md](DESIGN.md): the design system for every screen, with a review checklist for UI changes.
- [AGENTS.md](AGENTS.md): the project map, build and test commands, gates and rules, for AI coding agents and people alike.
- [ROADMAP.md](ROADMAP.md): what comes now, next and later.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to send a change.
- [docs/README.md](docs/README.md): a map of all docs.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) for the build, the test gates and the conventions. Security issues: see [SECURITY.md](SECURITY.md); please do not open a public issue for them.

## Licence

UnboundSlate is free software under the **GNU Affero General Public License v3.0 or later** ([LICENSE](LICENSE)). Third-party work it uses or adapts (board templates based on the Lean Canvas, Business Model Canvas and Value Proposition Canvas under CC BY-SA 3.0, fonts, icons, libraries, and the optional EmbeddingGemma model that is downloaded at runtime and not bundled) is credited in [NOTICE](NOTICE).

### Trademarks

Mural, Miro, Notion, Obsidian, OneNote, Jira, Trello, Linear, GitHub, Google Calendar and the other product names in this repository are trademarks of their respective owners. They are mentioned only to describe compatibility and for comparison. UnboundSlate is an independent project and is not affiliated with, sponsored or endorsed by any of them.
