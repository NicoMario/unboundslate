# AppFlowy: teardown

Studied: `AppFlowy-IO/AppFlowy` (Flutter UI + Rust core; releases up to `0.15.1` of 15 Nov 2026; `CHANGELOG.md`, release notes 0.12–0.15), `frontend/rust-lib` crate layout (incl. `flowy-ai/src/{local_ai,mcp}`), `AppFlowy-IO/AppFlowy-Collab` (CRDT data layer on `yrs`) and `AppFlowy-IO/AppFlowy-Cloud` (server). Read via `gh api`; nothing copied.

> **License.** `AppFlowy`, `AppFlowy-Cloud` and `AppFlowy-Collab` are **AGPL-3.0** — compatible with UnboundSlate's AGPLv3, and the Rust crates are the same language as our core, so this is the one challenger whose code we *could* legally reuse (with attribution and AGPL obligations). Caveat: AppFlowy-Cloud ships a separate **commercial self-host licence** (`SELF_HOST_LICENSE_AGREEMENT.md`: per-server licence key, no copying/modification) for the paid self-hosted edition and points self-hosters to a separate commercial deployment repo; only the AGPL code in the public repos is reusable. Decision for now: **learn only**; any reuse would be a deliberate, documented decision.

## Summary

AppFlowy is the "open-source Notion" built for data ownership: **documents, databases (grid, board, calendar, gallery, list, chart, feed), and AI** in one workspace, with a Flutter UI on desktop and mobile and a Rust core (`flowy-*` crates) that holds all domain logic. Local-only use works offline; multi-device sync and collaboration go through **AppFlowy Cloud** (hosted or self-hosted: Rust/Actix + Postgres + Redis + GoTrue + S3/MinIO). Data is Yjs-compatible CRDT documents (`yrs`) persisted in RocksDB/SQLite locally.

2026 was a "Notion-for-teams" year: notifications, row pages, two-way relations, rollups, gallery/list/chart/feed views, inline comments in rows, space/page permissions and groups (0.14), dashboards with charts and drill-downs (0.15), AI meeting notes with speaker identification, on-prem Qwen models for self-hosting, and **Local AI** via Ollama.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Docs | Block editor (`appflowy_editor`) | Headings, lists, to-dos, toggles, callouts (icon removable), quotes, code with Mermaid split/preview (0.10.9), math, tables, images, video and audio blocks (0.10.7), file block with progress, Google Drive block (0.11.2), TOC (collapsible), columns, page width per doc (0.15), find & replace, multi-block drag (0.13). |
| | Mentions | Pages, dates, reminders, people; notification centre (0.11.4). |
| | Export | Markdown, HTML, PDF (single page 0.11.1; database PDF with paper sizes 0.15). |
| Databases | Views | Grid, Board, Calendar, Gallery, List, Chart (0.11.1), Feed (0.11.2), Dashboards with movable/resizable widgets combining views from several databases, shared and personal filters (0.15). |
| | Properties | Text, number (comma/percent formats), select/multi-select, date, checkbox, checklist, URL, relation (two-way, 0.10.7), rollup (0.10.9, progress bar/ring 0.14), created/last edited by (0.14), media, AI summary/translate columns ("auto-fill"). |
| | Power features | Group by in grid (0.11.1) and by relation (0.14), advanced AND/OR filters, bulk row actions, database search over titles, values and row content, database templates with relations, column calculations in board (0.15), sorting within board columns. |
| | Row pages | Every row is a page that can be favourited, mentioned, shared; deleted rows go to Trash (0.13); inline comments in row pages (0.12.2). |
| Workspace | Spaces, sidebar, tabs | Spaces (public/private/custom), nested pages, tab management with shortcuts (0.12.2), trash, favourites, recents. |
| Collaboration | Real-time | Co-editing through AppFlowy Cloud, guests (free on Pro), comments, version history (7 days free, 90 days Pro). |
| | Permissions | Space-level, page-level and group permissions, restricted spaces with page-level exceptions (0.14). |
| | Publishing | Publish pages/databases to the web (appflowy.com sites). |
| AI | Writer | Improve, summarise, continue, translate, explain; AI chat with pages as context; "AI Overview" in search (0.13). |
| | Meeting notes | Real-time transcription on macOS/Windows (0.10.7), speaker identification, summaries with action items assigned to mentioned people (0.11.1), meeting detection from Google Meet and Slack (0.11.2). |
| | Local AI | Ollama-backed chat and completion, local embeddings (`flowy-sqlite-vec`), offline mode; on-prem Qwen for self-hosted servers (0.13). |
| | MCP | **MCP client** (stdio servers) inside the AI chat (`flowy-ai/src/mcp/manager.rs`), not an MCP server for external agents. |
| Import | | Notion (zip incl. databases), Markdown, CSV, text. |
| Platforms | | macOS, Windows, Linux, iOS, Android, web (appflowy.com); native signed updates on macOS/Windows (0.15). |

### Changelog, last 12 months

- **0.10.7 (19 Dec 2025):** AI meeting notes block with real-time transcription, two-way relations, video/audio blocks.
- **0.10.9 (9 Jan 2026):** rollups, database search, AI transcript with speaker identification, Mermaid in code blocks.
- **0.11.1 (28 Jan 2026):** gallery, list, chart views; grouping in grid; bulk row actions; advanced filters; PDF export; database cover images.
- **0.11.2 (14 Feb 2026):** feed view; meeting detection from Google Meet and Slack; Google Drive block.
- **0.11.4 (9 Mar 2026):** notification centre, revamped slash menu.
- **0.12.2 (6 May 2026):** tab management, inline comments in database rows, coloured kanban columns.
- **0.13.0 (20 Jul 2026):** every row is a page; per-page collaborator permissions; on-prem Qwen; multi-block drag; sync performance; fixed a data-loss bug when converting a table to a page and back.
- **0.14.0 (28 Aug 2026):** space-level permissions, groups, custom/restricted spaces, rollup progress visuals, created/edited-by, group by relation.
- **0.15.0 (2 Nov 2026):** dashboards, number charts and drill-downs, page widths, image search results, native update installation, board column calculations, database PDF paper sizes.

### Pricing (appflowy.com/pricing, read 26 Nov 2026)

| Plan | Price | Limits |
| --- | --- | --- |
| Personal (cloud) | $0 | 1 owner, 100 MB storage, 7 MB uploads, 7-day history, AI as limited trial |
| Pro | $12/member/month yearly, $16 monthly | Unlimited storage, guests free, 90-day history, AI features (meeting notes, auto-fill, AI search) |
| Self-hosted | Free AGPL server; commercial self-host licence for paid features | Critics report seat limits and paywalled AI on self-hosted servers |
| Local (no account) | Free | Full local app, Local AI via Ollama |

### Roadmap

Public GitHub project board (`orgs/AppFlowy-IO/projects/5`): direction is team features (permissions, dashboards), AI meeting/agent workflows, mobile parity, performance.

## Distinctive idea worth stealing

**Dashboards over databases.** One page combining views from several databases as movable, resizable widgets (numbers, charts, tables), with filters that apply across widgets and personal filter overrides, and **drill-down** from a chart segment to the rows behind it, saveable as a view. Our databases and `get_work_plan` have the data; a dashboard canvas (we already have a canvas engine) with live database widgets would give clients and agents a "cockpit" without leaving the vault — and every widget is just a saved view in frontmatter, so agents can create dashboards.

Second: **AI meeting notes end to end** — transcription, speaker names, summary, action items assigned to mentioned people. We record with timestamps and extract tasks from meeting notes; transcription (local Whisper) is the missing link.

## Keyboard-first aspects

Slash menu (revamped 0.11.4), Markdown shortcuts, `⌘P` search, `⌘\` sidebar, tab shortcuts (0.12.2), customisable shortcuts in Settings. Database grids are navigable with arrows, but much of the database configuration is mouse-driven. Flutter text input has had IME and keyboard quirks (Android Gboard select-all fix in 0.11.4).

## AI features (summary)

Cloud AI (OpenAI/Anthropic-class models via AppFlowy Cloud), Local AI via Ollama with `flowy-sqlite-vec` for embeddings, AI columns that fill database cells, AI chat with page context and MCP client support for external tools, AI search overview, meeting notes. No audit log/dry run for AI edits; AI writes are normal CRDT edits covered by version history.

## Sync / architecture notes

```mermaid
flowchart LR
    flutter["Flutter UI<br/>(appflowy_flutter)"] -->|"dart-ffi, protobuf events<br/>(lib-dispatch)"| core["flowy-core (Rust)<br/>flowy-document · flowy-database2 ·<br/>flowy-folder · flowy-ai · flowy-search ·<br/>flowy-user · flowy-storage"]
    core --> collab["AppFlowy-Collab<br/>collab crate on yrs (Yjs CRDT)"]
    collab --> disk[("RocksDB / SQLite (flowy-sqlite)<br/>+ sqlite-vec embeddings")]
    collab <-->|"WebSocket, yrs updates"| cloud["AppFlowy-Cloud (Rust/Actix)<br/>appflowy-collaborate · appflowy-worker<br/>Postgres · Redis · GoTrue · S3/MinIO"]
    core --> ollama["Local AI (Ollama)"]
```

- `frontend/rust-lib`: `flowy-core` wires services; `dart-ffi` bridges Flutter ↔ Rust via an event dispatcher (`lib-dispatch`) with protobuf payloads; domain crates per area with `*-pub` interface crates (clean dependency inversion).
- `AppFlowy-Collab`: strongly typed domain objects (document, database, folder, user awareness) on `yrs` transactions; plugins persist (`RocksdbDiskPlugin`) and sync (Supabase plugin historically, now AppFlowy Cloud WebSocket).
- `AppFlowy-Cloud`: services `appflowy-collaborate` (realtime) and `appflowy-worker` (imports, indexing), SQLx migrations, admin frontend, nginx.
- Collaboration on self-hosted servers reportedly incomplete/limited for some users (forum), and the self-host stack is heavy (five services).

Lesson: AppFlowy proves a **Rust core + thin UI over an FFI command bus** scales across desktop and mobile — the same shape as our Tauri commands. Their `*-pub` crate split is worth copying if our `core/` grows. Their CRDT choice (yrs) is what we would adopt if we ever add live co-editing; yrs is MIT.

## What users love / hate

**Love**
- Open source (AGPL), local-first, works without an account, Local AI with Ollama, Notion import, real native mobile apps.
- Database feature velocity in 2026 (relations, rollups, charts, dashboards).

**Hate**
- Performance: GitHub issues with very slow startup and high CPU on tiny databases (critical review "AppFlowy: unfortunately not yet the open-source Notion we were hoping for", ~974 open issues).
- Mobile sync dropping edits on spotty connections (early 2025; mostly fixed in 0.10/0.11).
- Self-hosting complex; collaboration and AI paywalled or limited on self-hosted; commercial self-host licence feels at odds with the open-source promise (forum: "From open source promise to pricey, unstable ambition").
- Data not in plain files; export per page.
- Flutter UI feels less native on macOS.

## Gap vs UnboundSlate

| Capability | AppFlowy | UnboundSlate | Note |
| --- | --- | --- | --- |
| Database views grid/board/calendar/gallery/list | ✅ | ✅ | Timeline: we ✅, they ✗ (they have chart/feed). |
| Chart view, dashboards, drill-down | ✅ | ✗ | |
| Relations two-way, rollups, formulas | ✅ | ✅ | |
| Created/edited-by, group by relation | ✅ | ◐ | We have person fields; no automatic "edited by". |
| AI columns (fill cells by prompt) | ✅ | ✗ | Agents can `upsert_row`, but no in-view AI column. |
| Every row is a page | ✅ | ✅ | Rows are Markdown notes. |
| Comments in rows/docs | ✅ | ✗ | |
| Permissions per space/page, groups | ✅ | ✗ | |
| Real-time co-editing | ✅ | ✗ | |
| Version history | ✅ | ✗ | |
| Web publishing | ✅ | ✗ | |
| AI meeting transcription + speaker ID | ✅ | ◐ | Recording with timestamps; no transcription. |
| Local AI (LLM) | ✅ (Ollama) | ◐ | Local embeddings + OCR; no local LLM chat. |
| MCP | ◐ client only | ✅ server | Ours exposes the vault to agents with dry run/audit/undo. |
| Plain Markdown storage | ✗ | ✅ | |
| Canvas / whiteboard | ✗ | ✅ | |
| PDF annotation | ✗ | ✅ | |
| Graph, backlinks, unlinked mentions | ◐ | ✅ | |
| Mobile apps | ✅ | ✗ | |
| E2E encryption | ✗ | ✅ | |

## AI-native 10× ideas

1. **Agent-built dashboards:** "Build me a client cockpit for Acme" → agent creates a dashboard note whose widgets are saved database views (dry run shows the widgets on a ghost canvas), one undo removes it all.
2. **AI columns with provenance:** a formula-like column `ai: "classify sentiment of body"` whose values are written into frontmatter with `source: ai` and a log entry per cell; re-run only on changed rows; undo per batch.
3. **Local meeting pipeline:** record → local Whisper transcript with timestamps (already seekable) → speaker labels → summary → tasks via `upsert_task` (dry run first). Completely offline, which AppFlowy only gets with Ollama setup.
4. **Drill-down for agents:** `query_database` with `group_by` + `aggregate` returns buckets with row ids, so an agent can explain a chart and jump to the rows — the drill-down concept as an API.
5. **Bring MCP both ways:** like AppFlowy's MCP client, let our in-app command line call external MCP servers (calendar, CRM), with their writes also passing through dry run.

## Sources

- Repositories and licences: https://github.com/AppFlowy-IO/AppFlowy · https://github.com/AppFlowy-IO/AppFlowy/blob/main/LICENSE · https://github.com/AppFlowy-IO/AppFlowy-Cloud · https://github.com/AppFlowy-IO/AppFlowy-Cloud/blob/main/SELF_HOST_LICENSE_AGREEMENT.md · https://github.com/AppFlowy-IO/AppFlowy-Collab
- Changelog and releases: https://github.com/AppFlowy-IO/AppFlowy/blob/main/CHANGELOG.md · https://github.com/AppFlowy-IO/AppFlowy/releases/tag/0.15.0 · https://github.com/AppFlowy-IO/AppFlowy/releases/tag/0.14.0 · https://github.com/AppFlowy-IO/AppFlowy/releases/tag/0.13.0 · https://github.com/AppFlowy-IO/AppFlowy/releases/tag/0.12.2
- Code read: `frontend/rust-lib/` (crate list), `frontend/rust-lib/flowy-ai/src/mcp/manager.rs`, `frontend/rust-lib/flowy-ai/src/local_ai/`
- Roadmap: https://github.com/AppFlowy-IO/AppFlowy/blob/main/ROADMAP.md · https://github.com/orgs/AppFlowy-IO/projects/5/views/12
- Pricing: https://appflowy.com/pricing
- Docs: https://docs.appflowy.io · https://www.mintlify.com/AppFlowy-IO/AppFlowy
- Reviews and complaints: https://www.opentechhub.io/appflowy-unfortunately-not-yet-the-open-source-notion-we-were-hoping-for/ · https://forum.appflowy.com/t/from-open-source-promise-to-pricey-unstable-ambition-the-appflowy-transparency-gap/5018 · https://dev.to/selfhostingsh/affine-vs-appflowy-open-source-notion-clones-2mg4 · https://saascompared.com/blog/appflowy-vs-notion-2026
- YouTube:
  - "AppFlowy Review 2025 — The Real Notion Killer or Just Another Clone?" — https://www.youtube.com/watch?v=hDGOmZiNrPk
  - "AppFlowy Review The Good, The Bad, and Is It Safe to Switch" — https://www.youtube.com/watch?v=Qo7f24TveFs
  - "AppFlowy Tutorial: Free Notion Alternative With Local AI" — https://www.youtube.com/watch?v=5D5RufYWiJw
  - "Why Aren't People Using This? - Appflowy Review" — https://www.youtube.com/watch?v=qO8VJTD8uXA
  - "How to Use AppFlowy in 2025" — https://www.youtube.com/watch?v=HRQKV7dVHp4
