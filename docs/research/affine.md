# AFFiNE: teardown

Studied: `toeverything/AFFiNE` (default branch, last push 26 Nov 2026; stable `v0.27.4` of 18 Aug 2026, `v0.27.5-beta.3` of 16 Nov 2026, daily canary builds), the BlockSuite editor that now lives inside the monorepo under `blocksuite/`, the stand-alone `toeverything/blocksuite` repo, and `y-crdt/y-octo` (the Rust CRDT AFFiNE uses natively). Repository structure read through `gh api`; nothing was cloned or copied.

> **License warning.** AFFiNE is **not** plain open source end to end. The root `LICENSE` says: everything under `packages/backend` and `packages/common/native` is under the **AFFiNE Enterprise Edition (EE) license** (production use only with an AFFiNE subscription); everything else is **MIT** (`LICENSE-MIT`). The stand-alone `toeverything/blocksuite` repo is **MPL-2.0**; `y-octo` is **MIT**; the older `OctoBase` is AGPL-3.0 (archived in practice, last push March 2025). For our AGPLv3 project: MIT and MPL-2.0 code is compatible in principle (MPL is file-level copyleft), but the EE parts (server, copilot/MCP plugin, native helpers) must not be used at all. **We learn from the design only; no code is copied.**

## Summary

AFFiNE is "Notion + Miro" on one document model: every doc has a **Page mode** (linear blocks) and an **Edgeless mode** (infinite canvas) that render **the same block tree**. Text blocks from the page appear as "note" containers on the canvas, next to shapes, connectors, mind maps, frames (slides) and embedded docs. Databases are blocks inside docs (table, kanban, calendar since 0.27). Data lives in Yjs documents, stored locally in SQLite (`nbstore`) and optionally synced to AFFiNE Cloud or a self-hosted server. AI ("AFFiNE AI") runs server-side: chat with workspace context, writing actions, mind map / slides / image generation on the canvas, and since 0.25 an MCP endpoint for external agents. 0.27 (July 2026) added BYOK (experimental) and importers for OneNote, Obsidian, Bear and Notion.

Positioning: the most direct competitor to our "canvas per page" idea. The difference: AFFiNE's canvas *is* the document (one block tree, two layouts); ours is a separate `.canvas.json` linked to the Markdown page. AFFiNE data is not plain files; ours is.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Docs (Page mode) | Block editor | Paragraphs, headings, lists, to-dos, quotes, callouts, code (with line numbers), LaTeX, Mermaid and Typst preview (0.26/0.27), tables, images, attachments, bookmarks, embeds (YouTube, Figma, GitHub, Loom, iframe), linked/synced docs, TOC. |
| | Doc icons | Emoji or icon per doc (0.25, "long anticipated"). |
| | Journals | One journal doc per day, calendar picker; 0.27.4 fixed journal showing trashed docs. |
| | Properties | Doc properties (tags, created/updated, custom fields); Markdown frontmatter imported as properties (0.26). |
| Whiteboard (Edgeless) | Same doc, canvas layout | Toggle Page ↔ Edgeless (button top right; shortcut documented inconsistently as ⌘⇧E / ⌘⌥E). Page blocks are "note" containers on the board. |
| | Tools | Shapes, connectors (straight/curved/elbow), pen/highlighter, text, sticky-like notes, frames, groups, images, mind maps with layouts, templates, presentation mode (frames as slides), lock, align. |
| | Embeds | Docs and linked docs as cards on the board, web embeds, PDF attachments. |
| Databases | Database block | Table and kanban views, calendar view (0.27), filters, sorts, groups (collapsed state remembered, 0.25.5), cell types select/multi/date/number/checkbox/link/progress/person/rich text; rows can open as docs. |
| | Collections | Saved filters over docs (by tag, property, date) in the sidebar. |
| Organisation | Workspaces, folders, tags | Local or cloud workspaces, nested folders in sidebar, tags, favourites, trash, all-docs table. |
| Collaboration | Real-time co-editing | Yjs awareness, share links (public read/edit), members with roles, workspace sharing control (0.26), comments. |
| | Version history | 7 days free, 30 days Pro (cloud). |
| AI (AFFiNE AI) | Writing | Continue, summarise, translate, tone, fix grammar, explain code, "insert AI block" into the body (0.25). |
| | Canvas AI | Text → mind map, doc → slides/presentation, image generation and editing, "Make it real" (sketch → HTML). |
| | Chat | Side-panel chat with doc and workspace context (embeddings, `doc-search` tool), web search via Exa, attachments; context manager (0.26). |
| | Models | Server-picked; 0.25 added Claude Sonnet 4.5/Gemini 2.5 Pro; 0.27.4 GPT 5.6 / Gemini 3.7; BYOK experimental (0.27). |
| | Meeting recording | Native client records audio (macOS), transcripts and summaries ("recording stability" in 0.27). |
| Agents | MCP | Workspace MCP server with token (0.25): tools `read_document`, `doc_search`, `create_document` (Markdown body, no database/image support), plus update/section edits. Runs on the cloud server (EE code). |
| Integrations | Calendar | Google Calendar and CalDAV in the web client (0.26), events in journal. |
| Import / export | Importers | Notion, Markdown, HTML, Word `.docx` (0.25.5), OneNote, Obsidian, Bear (0.27). Export Markdown, HTML, PDF, PNG, snapshot zip. |
| Platforms | Clients | Web, Electron desktop (macOS/Win/Linux), iOS and Android (Capacitor-style native shell with `mobile-native`). |
| Self-hosting | Server | Docker (Node/NestJS + Postgres + Redis + S3-compatible), admin panel, config moved from env vars to config file (0.27). |

### Changelog, last 12 months (stable lines)

- **0.25.5 (16 Nov 2025):** `.docx` importer, grouped DB rows remember collapse, editor font size, Electron CPU fix on macOS.
- **0.26.0 (6 Feb 2026):** Typst preview, frontmatter import, Google Calendar + CalDAV, chunked/resumable large attachments, native local indexing (better CJK and fuzzy search), PDF performance.
- **0.26.3 (25 Feb 2026):** Edgeless drag/zoom performance, non-US keyboard layouts, admin dashboard.
- **0.27.0 (15 Jul 2026):** AI BYOK (experimental), database calendar view, Edgeless memory/touch performance, OneNote/Obsidian/Bear/Notion importers, blob GC on server; breaking: 0.27 clients need ≥0.27 servers.
- **0.27.2–0.27.4 (Jul–Aug 2026):** BYOK model editing, tray icon on macOS, GPT 5.6/Gemini 3.7, GC memory fix.
- **0.27.5 betas (Aug–Nov 2026):** stabilisation; canary builds daily.

### Pricing (affine.pro/pricing, read 26 Nov 2026)

| Plan | Price | Limits |
| --- | --- | --- |
| Free (local FOSS + cloud basic) | $0 | Unlimited local workspaces; 10 GB cloud, 10 MB files, 3 members, 7-day history |
| Pro | $6.75/month (yearly) | 100 GB, 100 MB files, 10 members, 30-day history |
| Team | $10/seat/month | 100 GB + 20 GB/seat, 500 MB files, admin roles |
| Believer | $499.99 once | Lifetime Pro, 1 TB |
| AI add-on | $8.90/month (yearly) | AFFiNE AI |
| Self-hosted | FOSS free; Team $10/seat/month | EE server licence required for paid features |

### Roadmap signals

No public dated roadmap; direction visible in canaries and releases: BYOK hardening, more importers, calendar, mobile parity, Edgeless performance, enterprise (self-host + hybrid, "Code License" for OEM embedding of BlockSuite).

## Distinctive idea worth stealing

**One block tree, two layouts.** A doc's blocks *are* the canvas's notes; moving a note on the board never forks the content, and edits on either side are the same edit. We already have "headings to frames, cards back into the document" (`core/board.rs`), but as a conversion. The steal: make the page body a first-class canvas element ("the page itself as a movable, resizable note container on its own canvas") so there is never a second copy to reconcile, while keeping the Markdown file as the storage of record and the canvas file holding only positions (`{ block_id → x,y,w,h }`). Block ids we already have (`^id`) make this feasible.

Second idea: **frames = slides, presentation from the canvas** with AI "doc → slides" producing frames. We have frames as slides; the AI generator is the missing half.

## Keyboard-first aspects

- Slash menu, `@` for docs/dates/members, Markdown shortcuts, `⌘K` quick search/command palette.
- Edgeless single-key tools (V select, T text, S shape, P pen, C connector, F frame, M mind map, N note), Tab/Enter to add mind-map children/siblings.
- Non-US layout fixes only in 0.26.3: keyboard mapping was a weak spot.
- No Vim mode, no full keyboard navigation of the canvas (moving selection between shapes with arrows is limited).

## AI features (summary)

Server-side "copilot" plugin (EE licence) with tools `doc-read`, `doc-search`, `doc-write`, `doc-compose`, `section-edit`, `doc-canvas-read`, `exa-search/crawl`, code artifacts, conversation summary, embeddings and retrieval, transcripts. AI writes into docs directly; there is version history but no agent audit log, dry run or per-agent undo. Local (offline) AI does not exist; BYOK is still routed through AFFiNE's server.

## Sync / collaboration architecture

```mermaid
flowchart LR
    ui["BlockSuite editor<br/>(Lit web components, gfx canvas)"] --> ydoc["Yjs Y.Doc per doc<br/>+ workspace root doc"]
    ydoc --> nb["nbstore<br/>(worker; IndexedDB on web,<br/>SQLite via Rust native on desktop/mobile)"]
    nb --> sync["sync engine<br/>doc / blob / awareness"]
    sync <-->|"socket.io, Yjs updates"| server["AFFiNE server (NestJS, EE)<br/>Postgres + S3 blobs + Redis"]
    native["y-octo (Rust, MIT)<br/>Yjs-compatible CRDT"] -.-> nb
    native -.-> server
```

- `packages/common/nbstore/src`: `storage`, `sync`, `realtime`, `connection`, `worker`, `impls` (IndexedDB, SQLite, cloud) — a pluggable "doc storage + blob storage + sync" abstraction; one doc = one Yjs update log, merged and compacted.
- `packages/frontend/native` (Rust, NAPI): `nbstore` on SQLite via `sqlx`, `media_capture` (meeting recording), `y-octo` for server-side and native merges.
- `blocksuite/affine/*`: `model`, `blocks`, `data-view` (database views), `gfx` (Edgeless rendering), `inlines`, `widgets`, `rich-text`, `ext-loader` (extension system).
- Server plugins: `calendar`, `copilot` (AI + MCP), `indexer`, `license`, `oauth`, `payment`, `worker`.
- Conflict handling is CRDT-automatic; no visible "both versions kept" UX. Breaking protocol changes between releases (0.26 → 0.27) force server/client upgrades in lockstep.

## What users love / hate

**Love**
- The doc ↔ whiteboard fusion; reviewers call the canvas "the best among note apps" (YouTube reviews below).
- Open source, local workspaces free and unlimited, self-hostable, fast release pace, responsive team (Product Hunt).
- Looks polished; Notion-like databases in the same tool as a whiteboard.

**Hate**
- Performance on large docs and older hardware ("Good idea, terrible performance", Product Hunt 2024; lag reports in aggregators).
- Sync reliability with self-hosted servers and lockstep version breaks; at least one 2026 report of silent sync failure / content vanishing on refresh (single source, unverified).
- Data is not plain files: local workspaces are SQLite/Yjs blobs; export is the only way out.
- AI is cloud-only and a separate subscription; MCP needs the cloud server.
- Licence confusion: "open source" marketing vs EE-licensed server.
- Mobile apps and third-party integrations lag; no public REST API for automation (YouTube comments).

## Gap vs UnboundSlate

| Capability | AFFiNE | UnboundSlate | Note |
| --- | --- | --- | --- |
| Doc ↔ canvas on same data | ✅ one block tree | ◐ | We convert headings ↔ frames; the canvas is a separate file. |
| Plain Markdown files as storage | ✗ | ✅ | Our core advantage. |
| Database views table/board/calendar | ✅ | ✅ | We also have gallery, list, timeline, formulas, rollups, two-way relations. |
| Inline database block inside any doc | ✅ | ◐ | We embed `![[Database#View]]`; no database without its own note. |
| Real-time co-editing, presence | ✅ | ✗ | Our sync is three-way merge, no live editing. |
| Comments in docs | ✅ | ✗ | We have canvas comments only. |
| Version history | ✅ (7/30 days) | ✗ | Undo + trash only. |
| Mind map, frames/slides, presentation | ✅ | ✅ | |
| AI doc → slides / mind map on canvas | ✅ | ✗ | |
| In-app AI chat with workspace context | ✅ | ✗ | We rely on external agents via MCP. |
| MCP for agents | ◐ (cloud only, 3–5 tools) | ✅ | Ours: local, many tools, dry run, audit log, undo, scoped tokens. |
| Local/offline AI | ✗ | ✅ | On-device embeddings, OCR. |
| Meeting recording + transcription | ✅ | ◐ | We record with timestamps, no transcription. |
| Calendar (Google + CalDAV) | ✅ | ◐ | Google only. |
| Importers (Notion, Obsidian, OneNote, Bear, docx) | ✅ | ◐ | No Bear, no docx. |
| Mobile apps | ✅ | ✗ | |
| Self-hosted server | ✅ | ◐ | We sync via WebDAV/S3/Git/folder, no server. |
| Typst / Mermaid / LaTeX | ✅ | ◐ | Mermaid in canvas topology, LaTeX; no Typst. |
| E2E encryption | ✗ | ✅ | |

## AI-native 10× ideas

1. **"Doc → board" as an agent tool with preview.** `edit_canvas` dry run already exists; add a planner that lays out a page as a board (frames per H2, stickies per bullet, connectors from links) and shows the dry-run diff on the canvas as ghost elements before applying.
2. **Slides from frames, written by an agent, undone in one step.** One audit-log entry per generated deck.
3. **Canvas-aware chat without a cloud.** Our topology export (`get_canvas_topology`) + local embeddings can answer "what is unresolved on this board?" fully offline; AFFiNE needs its server.
4. **Agent-safe databases.** AFFiNE's MCP explicitly cannot touch database blocks; ours can (`upsert_row`) — lean on that in positioning.
5. **Ghost layout of the page on its canvas:** the Markdown body as a live, resizable container element, avoiding duplication (see Distinctive idea).

## Sources

- Repository and licences: https://github.com/toeverything/AFFiNE · https://github.com/toeverything/AFFiNE/blob/canary/LICENSE · https://github.com/toeverything/AFFiNE/blob/canary/packages/backend/server/LICENSE · https://github.com/toeverything/blocksuite · https://github.com/y-crdt/y-octo · https://github.com/toeverything/OctoBase
- Releases: https://github.com/toeverything/AFFiNE/releases/tag/v0.27.0 · https://github.com/toeverything/AFFiNE/releases/tag/v0.27.4 · https://github.com/toeverything/AFFiNE/releases/tag/v0.26.0 · https://github.com/toeverything/AFFiNE/releases/tag/v0.26.3 · https://github.com/toeverything/AFFiNE/releases/tag/v0.25.0 · https://github.com/toeverything/AFFiNE/releases/tag/v0.25.5
- Code read: `packages/common/nbstore/src`, `packages/frontend/native`, `packages/backend/server/src/plugins/copilot/{tools,mcp}`, `blocksuite/affine`
- Pricing: https://affine.pro/pricing
- Docs and blog: https://docs.affine.pro · https://affine.pro/blog/why-you-should-try-affine-whiteboard-edgeless-mode · https://www.mintlify.com/toeverything/AFFiNE/features/whiteboard · https://affine.pro/blog/affine-vs-appflowy-vs-anytype
- Reviews: https://www.producthunt.com/products/affine-2/reviews · https://makerstack.co/reviews/affine-review/ · https://tooliverse.ai/tools/affine · https://alternativeto.net/software/affine/about/
- YouTube:
  - "AFFiNE: The Open-Source Alternative for Notion, Miro and Airtable" — https://www.youtube.com/watch?v=PK5B_xapfxg
  - "Notion + Miro = AFFiNE (Review)" — https://www.youtube.com/watch?v=Ek_h__TWCB8
  - "AFFiNE Pro Review: Notion & Miro's Baby" — https://www.youtube.com/watch?v=EQ1ppa2c4X8
  - "AFFiNE AI: Notion Meets Infinite Canvas!" — https://www.youtube.com/watch?v=om6jgd30MBs
  - "Affine: Free Open Source Notion Alternative" — https://www.youtube.com/watch?v=xMuZENfEYEc
