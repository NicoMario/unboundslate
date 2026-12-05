# Parity: specification vs. build

This is the binding backlog. Every requirement of the original requirements specification (now [VISION.md](../VISION.md) + this file; the requirement IDs below are kept from it) is listed with its honest status. A tool counts as *replaceable* only when all of its rows are ✅.

Legend: ✅ built and tested · ◐ partly built (what is missing is named) · ✗ missing

## Before

Until Phase 4 the README marked whole areas as shipped ("Obsidian ✅ Built-in", "handwritten (OCR) notes") although large parts of each epic were missing: OCR existed only as an empty data field, the "semantic" search used a hashing embedding without any understanding of meaning, agents could write only tasks, and there was no sync, team wiki, database view, recurrence, automation or importer beyond Obsidian and OneNote. A review against the specification on 2026-11-25 showed the gap; this file replaces the optimistic view.

## Now

**Quality, not only features (2026-11-26).** A ✅ now also means the feature survived copies of two real-world vaults and the 25k/50k benchmarks: see the gates and results in [audit-2026-11.md](audit-2026-11.md). Rows the audit found broken on real data (editor round trip, tables, links with umlauts, Today/Work on a real vault, parallel agent writes) were fixed in the hardening sprint and re-tested there.

```mermaid
flowchart LR
    s1["1 · Honest backlog ✅<br/>(this file, README)"] --> s2["2 · AI readiness ✅<br/>agent writes + undo, real embeddings,<br/>schema, OCR"]
    s2 --> s3["3 · Close Epic 1–3 gaps<br/>database view, outliner, queries,<br/>templates, recurrence, triggers, PRs, importers"]
    s3 --> s4["4 · Epic 4<br/>Google Calendar"]
    s4 --> s5["5 · Multi-device sync<br/>CRDT, E2E, backends"]
```

### Foundations (spec section 1)

| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| 1.1 | Markdown + strictly typed YAML frontmatter | ✅ | `core/node.rs`, unknown keys kept |
| 1.1 | `.canvas.json` with topology and Mermaid | ✅ | `core/canvas.rs` |
| 1.1 | `/assets` with non-destructive overlays | ✅ | `*.annotations.json` next to the asset |
| 1.2 | One object, many views, all update together | ✅ | Board, outline, Gantt, table, canvas cards, GitHub and calendar events update from the file ([calendar.md](calendar.md)) |
| 1.3 | MCP server stdio + SSE, REST, CLI | ✅ | `src/mcp`, `cli.rs` |
| 1.3 | Agent tools for reading | ✅ | `search_nodes`, `get_node_context`, `get_canvas_topology`, `get_pdf_highlights`, `list_client_priorities`, `get_work_plan`, `get_vault_overview` |
| 1.3 | Agents can change everything they can read | ✅ | `write_note`, `link_nodes`, `edit_canvas`, `annotate_pdf`, `get_schema`, audit log with undo ([ai-readiness.md](ai-readiness.md)) |
| 1.4 | CRDT multi-device sync | ◐ | Version vectors and three-way merges per line, key, canvas element and annotation, deliberately without a CRDT library; both versions are kept on conflict; no live co-editing ([sync.md](sync.md)) |
| 1.4 | Sync backends: E2E cloud, WebDAV, S3, Git, self-hosted | ◐ | End-to-end encrypted folder (iCloud, Dropbox, Syncthing, USB), WebDAV, S3 and Git; no hosted sync server |

### Epic 1: Knowledge (Obsidian, OneNote, Confluence)

| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| E1.1 | WYSIWYG live preview, full Markdown compatibility | ✅ | TipTap, byte-exact round trip |
| E1.1 | Block ids and `![[Note#^id]]` live transclusion | ✅ | |
| E1.1 | Callouts, LaTeX, syntax highlighting | ✅ | lowlight "common" set (~35 languages, not 150+) |
| E1.1 | Foldable outliner lists | ✅ | List items fold (state in `.unboundslate/folds.json`, the Markdown stays clean) plus foldable toggles |
| E1.1 | Highlights `==text==` with Obsidian's six colours (`==🔴text==`) | ✅ | C3a: mark with colour, byte-exact round trip, ⌘⇧H, `/highlight red` ([knowledge.md](knowledge.md#editor-c3a-files-hover-preview-outline-daily-notes-tabs)) |
| E1.1 | All Obsidian callout types and aliases, foldable `[!type]-` | ✅ | C3a: 13 types with aliases, type list instead of cycling |
| E1.1 | Toggle headings (fold a heading's section) | ✅ | C3a: chevron or ⌘. on any top-level heading; view state in `folds.json`, the file never changes |
| E1.1 | Slash menu with every block type, fuzzy search | ✅ | C3a: headings 1–6, toggle headings, callout types, highlights, files, Mermaid fence; fuzzy ranking |
| E1.1 | Mermaid code blocks rendered as diagrams | ✅ | Offline editor rendering, editable source and parser errors. Flowchart and sequence checked in WebKit and Chromium. [Vault continuity](vault-continuity.md) |
| E1.2 | Existing vaults on a Drive folder mirror | ◐ | In-place editing, preflight, YAML links, desktop page links, portable Kanban layout, saved work reviews and journalled proposals. Verified real Drive upload, independent download, fresh-index restore and native macOS URL delivery on synthetic data. Individual plugins, the default URL handler and simultaneous offline edits still depend on the installation. [Vault continuity](vault-continuity.md) |
| E1.2 | Ordinary vault attachments as link targets | ✅ | Filename lookup, relative links and embeds, bounded read-only text preview and system file manager access. [Vault continuity](vault-continuity.md) |
| E1.2 | BOM-marked UTF-16 Markdown | ◐ | Search, page/source editing, original byte order, local history and conflict copies. Agent and task-property writes require UTF-8. [Vault continuity](vault-continuity.md) |
| E2 | Continue editing an Excalidraw scene | ◐ | Preview and native editable copy with ink, lines, shapes and connectors. Image binaries, rotation and styling lack full parity. [Vault continuity](vault-continuity.md) |
| E1.1 | Live database queries with a visual filter UI (Dataview) | ✅ | Databases over folders, types, clients or tags with a filter UI, embedded live in any page with `![[Database#View]]` ([databases.md](databases.md)) |
| E1.2 | Wiki links with autocomplete | ✅ | |
| E1.2 | Unlinked mentions | ✅ | Listed, **Link** turns the mention into `[[...]]` (Markdown notes); plus "Related by meaning" for notes that never mention each other |
| E1.2 | Graph: physics, colour, filters by client/tag/status, path search | ✅ | |
| E1.2 | Graph time-lapse | ✗ | |
| E1.2 | Page preview on hover (wiki links, embeds) | ✅ | C3a: hairline popover after 300 ms, at once with ⌘ |
| E1.2 | Outline pane and outgoing links | ✅ | C3a: Outline panel in the page's right column; section in view marked, click to jump; below 1280 px opened from the page header |
| E1.2 | Daily notes (folder, format, template) | ✅ | C3a: ⌘⇧D or "today's note", previous / next day, Settings → Vault; reads Obsidian's `daily-notes.json` |
| E1.2 | Tabs and split view | ◐ | C3a: tabs (⌘T, ⌘W, ⌘⇧[ ]) and one split to the right (⌘\), remembered per vault; no pop-out windows, no saved workspaces, no split for PDFs |
| E1.2 | Full-text search < 50 ms at 50 000 files | ✅ | 29.9 ms p95 on the synthetic 50k vault. [Measurements](performance.md#existing-vault-continuity) |
| E1.2 | Semantic search with a local vector index (`sqlite-vec`) | ✅ | EmbeddingGemma 300M on device, passages in sqlite-vec; 6/8 meaning-only queries in the top 3 on the demo vault |
| E1.3 | Highlighter, pen, note on PDFs, separate layer | ✅ | |
| E1.3 | Annotation of images and screenshots | ◐ | Text in images is recognized and indexed; the viewer still annotates PDFs only |
| E1.3 | Drag & drop of PDFs and images into a note | ✅ | C3a: drop (Finder or browser) or paste any file; copied to `assets/`, embedded as `![[file]]` at the drop line; images resize (`![[x.png\|400]]`), PDFs show a first-page preview; OCR indexing in the background |
| E1.3 | Text callouts on the page | ◐ | Notes are anchored to a point; free text boxes are missing |
| E1.3 | Highlights to `## Extracted Highlights & Annotations` | ✅ | |
| E1.3 | OCR of handwriting into that section | ◐ | Apple Vision on macOS, strokes grouped into notes; no OCR on Windows/Linux (shown as a capability flag in `get_schema` and Settings, [platforms.md](platforms.md)), scanned PDFs without text layer not read |
| E1.3 | Notebook → section group → section → page → subpage | ✅ | Notebooks view: folders as notebooks and sections, drag pages between sections |
| E1.3 | Free text containers anywhere on a page | ◐ | Through the page's Canvas tab, not in the text view |
| E1.3 | Apple Pencil / pen < 10 ms, iPad | ✗ | Pointer events with mouse/trackpad only; no iPad app |
| E1.3 | Time-synced audio recordings | ✅ | `/record`, timestamps that seek the recording; no transcription |
| E1.4 | Team spaces, roles and permissions | ✗ | |
| E1.4 | Inline comments | ◐ | Threads on selected text (⌘⌥M), replies, resolve/reopen, comments column, highlights; anchors survive edits around and inside the quote, orphaned threads are kept; agents read them in `get_node_context` and write via MCP with dry run/undo ([knowledge.md](knowledge.md#inline-comments-november-2026)). Missing: @mentions, notifications, suggested edits, comments on tables/boards in pages |
| E1.4 | Version history with visual diff | ✅ | Local snapshots without sync (coalesced per 5 min, on close, before/after agent writes; 7 days all, 90 days daily), Git commits in the timeline, word-level inline/side-by-side diff, item-level board diff, Restore with Undo, MCP `list_versions`/`get_version`/`restore_version` ([knowledge.md](knowledge.md#version-history-november-2026)) |
| E1.4 | Extensions (plugins) | ◐ | Sandboxed command extensions with enforced capabilities, hash-pinned code outside the vault, writes as dry run → audit log → undo; two examples ([extensions.md](extensions.md)). Views, blocks, database views, formula functions, importers and MCP tools are designed, not built |
| E1.4 | Page status draft / in review / verified | ◐ | `status: verified` is shown; no workflow |
| E1.4 | Templates with `{{date}}`, `{{client}}`, `{{assignee}}` | ✅ | `type: template` notes, nine placeholders, UI and MCP `create_from_template` |

### Epic 2: Canvas (Mural)

| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| E2.1 | One-click toggle Doc ↔ Canvas on the same data | ✅ | Canvas tab in every page |
| E2.1 | Headings to frames, cards back into the document | ✅ | `core/board.rs` |
| E2.2 | Stickies in colours and sizes | ✅ | |
| E2.2 | Author shown on stickies | ✅ | Filled from the display name |
| E2.2 | Emoji reactions, tagging | ✅ | Monochrome reactions (+1, ✓, ?, !) and sticky tags, read by agents |
| E2.2 | Automatic clustering by colour, tag or frame | ✅ | Cluster by topic on the device (local model or TF-IDF + k-means) with preview, labelled frames, one undo; MCP `cluster_board` ([canvas.md](canvas.md#templates-layout-and-ai-actions-v4)). Colour and frame clusters in the topology |
| E2.2 | Magnetic anchors, labelled arrows, architecture shapes, Tab / Enter mindmap | ✅ | 21 shapes with process and system roles, curved / straight / elbow connectors, click-to-add-next-step, free arrows, stroke width and dash ([canvas.md](canvas.md)) |
| E2.2 | Direct process drawing and revision | ✅ | Named successors and decisions, drop-to-insert, reattach either end, group move, cancellation and single-intent undo. Desktop save and restart preserve the six-edge loop in MCP JSON and Mermaid. Routing considers the two endpoints. [Canvas acceptance](canvas.md#drawing-and-revising-a-process) |
| E2.2 | Templates, tables, icons, images, smart guides, clipboard (Mural features) | ✅ | 25 templates in 7 categories with facilitation scripts, own templates in the vault, tables, 194 icons, images via paste / drop / picker with OCR |
| E2.2 | Frames as slides, outline | ✅ | Outline with custom order, facilitator notes and hidden steps; animated camera ([canvas.md](canvas.md#facilitation-v4)) |
| E2.2 | Follow-me mode | ✗ | Needs real-time collaboration; the `summon` / `follow` messages exist (`facilitation/session.ts`) for that layer |
| E2.2 | Timer | ✅ | Presets and custom minutes, pause, +1/+5, amber last 30 s, synthesised end chime, optional focus sound |
| E2.2 | Anonymous voting with evaluation | ◐ | Voting sessions with per-voter limits, anonymity, scope, results, Select top N and Markdown for agents; voters take turns on one Mac (no voting from other devices yet) |
| E2.2 | Private mode, revealed at once | ✅ | Reveal with or without authors |
| E2.3 | Semantic topology, Mermaid, MCP export | ✅ | Plus a Markdown description with positions, tables, process flows and branches |
| E2.4 | Live notes and tasks on the board | ✅ | |
| E2.4 | GitHub issues, PDF pages, web previews on the board | ◐ | Issues as task cards; PDF pages and web previews are missing |
| E2.x | Real-time multi-user editing | ✗ | |
| E2.x | Comments, reactions, rotation, minimap, PDF/image export | ✅ | Comments with threads, reactions, rotation, groups, minimap, PNG / SVG / vector PDF / Markdown export ([canvas.md](canvas.md)) |

### Epic 3: Work (Jira, Linear, Trello, GitHub)

| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| E3.1 | `client` on every node, global client switcher | ✅ | |
| E3.1 | Weighted priority score, cross-client matrix | ✅ | |
| E3.2 | Kanban: configurable columns, swimlanes, WIP limits, drag & drop | ✅ | Columns by status (editable), priority, client, assignee, tag or any field; Trello cards with cover, labels, checklist, points, PR ([work-automation.md](work-automation.md)) |
| E3.2 | Outliner: hierarchy, progress, estimates, keyboard | ✅ | Story points with roll-up |
| E3.2 | Board v4: fixed 300 px columns, card tiles, density, collapsible columns, colour marks, WIP tint | ✅ | [work.md § Board v4](work.md#board-v4); settings per vault in `.unboundslate/work-board.json` |
| E3.2 | Board drag and drop with physics, manual order (`rank:`), one line per drop | ✅ | Pointer events, slot + FLIP, edge auto-scroll, Esc cancels; Rust test holds a drop to one frontmatter line |
| E3.2 | Optimistic board writes (UI first, write behind, rollback) | ✅ | Board only; Outline, Table and Inspector still refresh after a write |
| E3.2 | Capture at a position and review meeting lines | ✅ | Editable titles, destinations and owners, line selection, one Undo for the paste. Repeated inserts use vault ranks. [Daily Kanban](work.md#daily-kanban) |
| E3.2 | Move selected cards to an exact slot | ✅ | Pointer and keyboard share ranks and WIP preview. Three-card move, side scroll, failed save and retry exercised. [Daily Kanban](work.md#daily-kanban) |
| E3.2 | Keyboard-first board: focus, multi-select, bulk pickers, ⌘K actions with shortcuts | ✅ | One Undo step per bulk action |
| E3.2 | Board filter bar and saved views in the vault | ✅ | `.unboundslate/views/*.json`; no AND/OR builder |
| E3.2 | Swimlanes by client, assignee, epic, priority (collapsible) | ✅ | Dropping into another epic lane does not change the parent |
| E3.2 | Checkbox tasks from notes on the board | ◐ | Tick/untick (one byte) and "+ Add card" into an inbox note; moving them to non-done columns is refused |
| E3.2 | Inbox → ranked backlog → cycle scope and blocker review | ✅ | Reviewed multi-file edits with one undo, ranked capacity forecast, milestone chains and read-only `get_cycle_plan`. Synthetic acceptance includes reopening the vault. [Work planning](work.md#cycle-planning) |
| E3.2 | Cycles | ◐ | Two-week cycle files, reviewed rollover, working-hours capacity and task reservation credits. Burn-up and cooldown remain open. |
| E3.2 | Gantt: drag duration, dependency arrows, critical path | ✅ | |
| E3.2 | Gantt milestones | ✅ | Diamonds, part of the critical path |
| E3.2 | Table: free column types, formulas, rollups, saved views | ◐ | Databases have typed columns, formulas, rollups, calendar and timeline views and two-way relations; the task table itself still has fixed columns |
| E3.2 | My Day with tasks, due items and today's calendar | ✅ | Calendar events appear in Today |
| E3.3 | GitHub issues two-way (title, body, labels, assignee, milestone) | ✅ | |
| E3.3 | Linked pull-request status | ✅ |  |
| E3.3 | Create issues from local tasks, comments | ✅ | Comments pulled into the note; Create issue from the Inspector |
| E3.3 | GitHub App | ✗ | Personal access token only |
| E3.4 | ⌥Space with natural language | ✅ | |
| E3.4 | Recurrence (calendar and completion based) | ✅ | Calendar and completion based, undoable |
| E3.4 | No-code trigger rules | ✅ | Rules file, UI, MCP, undo |

### Epic 4: Calendar

| ID | Requirement | Status | Notes |
| --- | --- | --- | --- |
| E4.1 | OAuth 2.0 PKCE, Keychain, push notifications, `syncToken` | ◐ | PKCE with loopback, Keychain, syncToken delta sync; no push notifications (a local app has no public URL), polling every 5 min and on focus instead ([calendar.md](calendar.md)) |
| E4.1 | Several accounts and calendars | ✅ |  |
| E4.1 | Field parity, offline queue, conflicts | ✅ | Recurrence rules of a series cannot be edited from the vault |
| E4.2 | Drag & drop time-blocking | ✅ |  |
| E4.2 | Smart schedule | ✅ | Plan → Run → Undo |
| E4.3 | Meeting notes from events, checkboxes become tasks | ✅ | Task extraction runs in the desktop app, not the headless server |

### Non-functional requirements

| Area | Status | Notes |
| --- | --- | --- |
| Cold start < 800 ms, note switch < 30 ms, RAM < 250 MB | ◐ | Not measured |
| 60 FPS with 3 000+ canvas elements | ◐ | Material-wall measurements in the native 2× window: 10k first paint 83 ms, 200-item drag 60 fps, pan p95 18–19 ms, zoom p95 20 ms. The strict 16.7 ms interval remains open ([canvas-stage.md](canvas-stage.md#visual-acceptance-and-renderer-budgets)). |
| Canvas motion: eased zoom, drag inertia, native pinch, zoom 2 %–800 % | ✅ | `flyTo` ease-out 200 ms for buttons, keys, fit, selection, frames; hand / Space fling with friction; ctrl-wheel and WebKit gesture events (engine/camera.ts, input.ts) |
| Canvas accessibility of canvas-drawn items (screen reader list, Tab between items) | ✗ | Items drawn on the scene canvas are invisible to VoiceOver; planned as an off-screen list of visible items |
| 25 000+ file vaults | ◐ | Not measured |
| Apple Silicon build, Keychain, global shortcut | ✅ | |
| Windows 10/11 x64: core compiles, clippy clean | ✅ | `cargo clippy --target x86_64-pc-windows-msvc --all-targets -- -D warnings` clean (checked from a Mac); CI on `windows-latest` ([platforms.md](platforms.md)) |
| Windows: app runs, tests pass on Windows | ◐ | All Rust and frontend tests pass on `windows-latest` in CI (first green run 1 Dec 2026, after fixing Git sync merges without a git identity and CRLF rewrites under Git for Windows); the app has not been started on a PC yet |
| Windows: secrets in Credential Manager | ◐ | `keyring` `windows-native` (before: in-memory mock on Windows); not exercised on a device |
| Windows: OCR | ✗ | No recognizer; `get_schema → platform.ocr.available = false` and Settings say so. `Windows.Media.Ocr` planned |
| Windows: folders, cloud folders, online-only files | ◐ | `%APPDATA%` / `%LOCALAPPDATA%`; OneDrive, Google Drive letter, Dropbox `info.json`, iCloud for Windows, UNC; unit-tested with injected paths and environment |
| Portable file names (Windows rules on every OS), `/` in vault paths, CRLF byte-exact | ✅ | New names only; existing files stay editable; vault tests on every OS |
| Atomic save on Windows (target held open by another program) | ◐ | Rename replaces; errors 5/32/33 retried ~1.3 s; logic unit-tested, not against a real lock |
| Windows: Explorer reveal, links, Git without console windows | ◐ | `explorer /select`, `rundll32`, `CREATE_NO_WINDOW` |
| Windows: Ctrl labels and handlers, F11 stage, Ctrl+Alt+Space capture, native title bar | ◐ | Labels unit-tested and checked in screenshots (`?platform=windows`); not seen in WebView2 yet |
| Windows installer (NSIS + MSI, WebView2 bootstrapper) | ◐ | Built by `release.yml` on `windows-latest` (setup.exe and msi in the draft release), unsigned; not installed on a PC yet |
| Windows on ARM (arm64) | ✗ | Not built, not in CI |
| Trackpad gestures | ✅ | Pinch and two-finger pan on the canvas |
| iOS / iPadOS companion | ✗ | |
| Offline first | ✅ | Changes made offline are queued and synced on reconnect (sync and calendar) |
| E2E encryption for sync | ✅ | XChaCha20-Poly1305, Argon2id or recovery key, key in the Keychain, encrypted paths |
| No telemetry | ✅ | |
| Importers: Obsidian | ✅ | |
| Importers: OneNote incl. handwriting and PDFs | ◐ | HTML export with hierarchy and attachments; no handwriting, no Graph API |
| Importers: Notion | ✅ | Pages, databases with inferred columns, links, assets |
| Importers: Mural / Miro, Jira / Trello, ICS | ✅ | From export files, offline, with dry run and Undo ([import.md](import.md)); Miro and Notion field names not yet checked against real exports |
| Signed and notarised app | ✗ | Releases are ad-hoc signed (macOS) and unsigned (Windows) on purpose ([releases.md](releases.md)) |
| Downloadable release (macOS dmg, Windows installers, CLI zips) | ◐ | `release.yml` builds all three targets on GitHub into a draft pre-release (Intel without the semantic model); none of the downloads has been installed on another machine yet ([releases.md](releases.md)) |
| Command-line tool `unboundslate-cli` (serve, mcp, import, conventions, check) | ✅ | Console program on every OS, shipped in the app and as a zip ([releases.md](releases.md#the-command-line-tool)) |
| The app in a browser (`unboundslate-cli serve`) | ◐ | Real vault through the app's own IPC router, local only, session cookie; all main screens checked in WebKit and Chrome. No presenter window or workshop wall, no global capture ([releases.md](releases.md#browser-mode-unboundslate-cli-serve)) |
| Open-source readiness (AGPL licence, NOTICE with third-party credits, CONTRIBUTING, SECURITY, synthetic data only) | ◐ | The [screenshot gallery](../README.md#screenshots) uses fictional data. CC BY-SA canvases are credited in the template picker. A generated full licence report for binary releases (`cargo about`, `license-checker`) is still missing |
| Contribution pipeline for outside contributors (issue forms and triage, PR policy with DCO, one required CI check, supply-chain and secret scanning, rulesets as code) | ◐ | Built, linted and unit-tested; Linux frontend stage verified in Docker ([contribution-pipeline.md](contribution-pipeline.md)). Running since 30 Nov 2026 (its first Windows run found a real Git sync bug); rulesets and settings live since 1 Dec 2026. Missing: the merge queue needs an organization, release builds lack provenance and signing |

### Tools outside the specification

The user also named Notion and AFFiNE. Databases with typed properties, relations, rollups, formulas and table / board / gallery / list views are built ([databases.md](databases.md)). Replacing Notion still needs inline database blocks in pages, calendar and timeline views, page templates and sharing (rows E1.1 queries, E1.4, E3.2 table). AFFiNE's Doc ↔ Canvas toggle is built (Canvas tab); replacing it still needs real-time collaboration (row E2.x).

### Gaps found in the November 2026 research

The teardowns in [research/](research/) compared each area with the tool people actually use, not only with the specification. Rows here are open until a workstream closes them; the synthesis and roadmap are in [research/strategy.md](research/strategy.md).

**Whiteboard (Mural, Miro, FigJam, Freeform)**

| Gap | Status | Notes |
| --- | --- | --- |
| Calm full-screen stage, paper stickies, quiet tool dock | ◐ | Stage v4 ([canvas-stage.md](canvas-stage.md)); material-library shapes and paper implemented; connector routing and facilitation tracked separately |
| Workshop object library and example walls | ✅ | Three paper formats, 21 shapes, six editable assemblies, three complete walls, bilingual search, device-local recents and matched text layout in export ([canvas-stage.md](canvas-stage.md#object-library-and-workshop-walls)) |
| 10,000+ items at 60 fps, animated zoom, inertia, pinch | ◐ | Native 25k pan/zoom p95 18–19 ms and 59.9 fps dragging 200 items. The 10k p95 target and native Windows measurements remain open ([canvas-stage.md](canvas-stage.md#visual-acceptance-and-renderer-budgets)). |
| Presentation outline with custom order, notes, hidden steps | ✅ | C1-facilitation: `outline` extension, drag to reorder, notes, hide until revealed, eased camera (≤ 540 ms), `03 / 08` progress; agents read `## Outline` |
| Timer pause, +1/+5 min, end chime, focus sound | ✅ | C1-facilitation: WebAudio chime and focus sound (off by default), no audio files |
| Voting sessions (topic, votes per person, anonymous, scope, results, export) | ◐ | C1-facilitation: all settings, live counter, results panel, Select top N, Markdown to board/clipboard, `## Voting sessions` for agents. Missing: CSV, voting from participants' own devices |
| Laser pointer, celebration, floating reactions | ✅ | C1-facilitation: hold Q (L while presenting), paper confetti in sticky colours, reactions 1–4; reduced motion respected |
| Summon / Follow / presenter view on a second screen | ◐ | C1-facilitation: presenter view window (notes, outline, timer, remote control), tested in the preview with two windows, not yet run in the desktop build; Summon / Follow defined as messages, need the multi-user layer |
| Private mode reveal with or without authors | ✅ | C1-facilitation; without authors removes the names from the file |
| Templates with facilitation guidance (duration, group size, steps), save own templates | ✅ | 25 templates, picker with categories, thumbnails from data, purpose/duration/group/steps; script stored on the board (`workshops`); save board or selection to `templates/boards/`. No how-to videos |
| Guided offline approval workshop | ✅ | Editable four-step script, separate public wall, local and MCP proposal review, two source-linked outcomes and repeatable closeout. Two native macOS windows on one display, Work status verified on the board. [Canvas acceptance](canvas.md#guided-approval-workshop) |
| Tidy up / grid / mind-map auto-layout | ✅ | Tidy (⌥G), arrange in frames (⌥F), mind-map tree (⌥M), stack (⌥S), spread (⌥D); one undo step each |
| In-app clustering, summary, board to spec/backlog | ✅ | Arrange ▾ → Cluster by topic (preview, apply, ⌘Z), Summary / Spec / Backlog / Checklist / Markdown notes (dry run, write, one Undo removes notes and sticky links); same over MCP. Summary is extractive (no LLM in the app); `summarize_board` prompt for an external agent |
| Ghost layer: agent proposals shown in place to accept/reject | ◐ | The guided approval workshop supports partial review of agent suggestions via `propose_workshop` ([canvas.md](canvas.md#guided-approval-workshop)). Clustering previews as outlines in place; agent `edit_canvas` changes appear live (≤ 1 s, merged with local edits) with a fading outline, but are applied, not proposed |
| Mermaid paste becomes editable shapes | ◐ | The desktop canvas imports supported Mermaid flowcharts (paste or file) as editable nodes, groups and connectors in one undo step and exports a standalone `.mmd` file; codec covered by Rust tests. Missing: a recorded export → re-import → undo click-through in the native app |
| GIFs, link previews, PDF/PowerPoint import, embeds | ✗ | |
| Visitor links, cursors, real-time co-editing | ✗ | Foundation planned (CRDT-ready model) |

**Work (Linear, Trello, Jira, GitHub Projects)**

| Gap | Status | Notes |
| --- | --- | --- |
| Card tiles with clear hierarchy, fixed comfortable column width | ✅ | Board v4: 300 px columns (280 compact), full-width board, details on `i` ([work.md](work.md)) |
| Drag & drop with physics, reorder within a column (stored rank) | ✅ | Pointer drag with lift, slot and FLIP; `rank:` in frontmatter, one line per drop; ranks never rebalanced yet |
| Optimistic updates (no full refresh after a drop) | ◐ | Board only (0–1 ms); Inspector, Outline and Table update after the next read |
| "+ Add card" per column, multi-line paste | ✅ | Also `c`/`n`; capture syntax; inherits column and lane |
| Keyboard grammar (j/k, x multi-select, s/a/p/l/d pickers, G-then-X) | ◐ | All but G-then-X navigation |
| Filter bar on the board, saved views as vault files | ✅ | `f` or `/`; views in `.unboundslate/views/`; column setup still per machine |
| Checkbox lines from notes as first-class tasks | ◐ | Shown and ticked on the board (one line changed); other edits of checkbox tasks refused |
| Triage inbox and AI triage suggestions | ◐ | Work → Planning supports manual triage with reviewed bulk edits. AI triage suggestions remain open. [Cycle planning](work.md#cycle-planning) |
| Cycles / sprints with rollover and capacity | ◐ | Cycle files, current-cycle filter, reviewed rollover and calendar-based capacity. Cooldown and burn-up remain open. |
| Query language over frontmatter (JQL-like) | ✗ | |
| Time-in-status history, insights, project health updates | ✗ | |

**Knowledge (Obsidian, OneNote, Notion and the challengers)**

| Gap | Status | Notes |
| --- | --- | --- |
| Obsidian Bases (`.base`) and Dataview/Tasks blocks run or convert | ✗ | Shown as raw text |
| Tabs, split view, saved layouts | ◐ | Tabs and split right, remembered per vault; no saved layouts, no split for PDFs |
| Daily / periodic notes | ◐ | Daily notes with folder, format and template; no weekly/monthly |
| Hover preview, outline and outgoing-links panel | ✅ | [knowledge.md](knowledge.md) |
| Search operators and embeddable saved searches | ✗ | |
| Version history with diff | ✅ | Local snapshots plus git commits, word diff, restore, MCP tools |
| Inline comments | ◐ | Anchored threads, resolve, MCP; no @mentions or suggested edits |
| Extension architecture with enforced permissions | ◐ | [extensions.md](extensions.md): sandboxed command extensions only |
| Pen: pressure, lasso, ink to shape/text, replay, iPad | ✗ | |
| Transcription of recordings, meeting notes | ✗ | |
| Formulas with lists, `map`/`filter`, `let`; chart/form/dashboard views | ◐ | |
| Toggle headings, tabs block, web embeds, page icon and cover | ◐ | Toggle headings built; the rest missing |
| In-app AI chat and approval screen for agent dry runs | ✗ | Agents work through MCP only |
| Publish to the web, share links, permissions | ✗ | |
| Mobile capture (share sheet) | ✗ | |
| Welcome guide on first launch and What's new after an update, English and German | ◐ | Local profile (name, language), where files live, coming from Obsidian, sync, workspaces; reopen from the top bar ([onboarding.md](onboarding.md#welcome-guide)). Checked in the browser preview at 1024/1440/1920 in both themes; the native first-launch path is not automated, and the rest of the UI is English only |

## Watch out for

- This file is updated with every phase. A row turns ✅ only when it is built, tested and documented.
- "Not measured" rows stay ◐ until a reproducible measurement is in the docs.
- Most UI checks so far ran in the browser preview with mocked IPC. Rows that depend on the desktop shell (shortcut window, Keychain, file watcher) were tested in the real app only briefly.

## Sources

- The original requirements specification (German; removed from the tree on 27 November 2026, its content lives on in [VISION.md](../VISION.md), [ROADMAP.md](../ROADMAP.md) and the requirement IDs of this file)
- The code in this repository as of commit `32d98d3`.
- No external studies, videos or web pages were used for the specification review. The section "Gaps found in the November 2026 research" is based on the teardowns in [research/](research/), which link every source.
- The Windows rows (27 Nov 2026) rely on the Microsoft, Tauri and crate documentation listed in [platforms.md](platforms.md#sources).
