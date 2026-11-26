# Logseq: teardown

Studied: `logseq/logseq` (default branch, last push 26 Nov 2026; releases `2.0.1` of 13 Jul 2026 = first DB beta, `2.0.2` of 7 Oct 2026, nightlies), the in-repo `CODEBASE_OVERVIEW.md`, `docs/agent-guide/implemented/architecture/2026-08-24-logseq-runtime-and-engineering-guide.md`, `deps/db-sync`, `src/main/frontend/worker`, `src/electron/electron/mcp_server.cljs`, and the "Logseq is splitting into two versions" announcement. Read through `gh api`; nothing copied.

> **License.** Logseq is **AGPL-3.0** (`LICENSE.md`), the same licence as UnboundSlate, so code reuse would be licence-compatible. It is ClojureScript on DataScript, so there is little code we could reuse directly anyway; ideas and protocols are what transfer.

## Summary

Logseq is the reference **outliner**: everything is a block in a tree, every block has a UUID, any block can be referenced `((uuid))` or embedded, and the daily journal is the default entry point. Pages emerge from `[[links]]` and `#tags`. Queries (simple `{{query}}` DSL and full Datalog over DataScript) turn the graph into live lists and tables.

In 2026 Logseq split in two:

- **Logseq OG** (`github.com/logseq/og`): the Markdown/Org file version. Security fixes and Electron upgrades only, **no new features**.
- **Logseq (DB version, 2.0 beta)**: the graph lives in **SQLite** (filesystem SQLite on desktop via a `db-worker-node` daemon, SQLite on OPFS in the browser). Tags become **classes** with typed properties (Tana-like "supertags"), table/list/gallery views, a query builder, end-to-end encrypted sync (self-hostable), a CLI, an MCP server, and a one-way **Markdown mirror** (`markdown_mirror.cljs`, derived files only).

The split is the strategic lesson: Logseq gave up "plain Markdown as source of truth" to get reliability, typed data and sync. Our bet is the opposite (Markdown + frontmatter as truth, index derived). Their pain is our pitch, but their reasons (performance, block identity, sync correctness) are real and we must answer them.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Outliner | Blocks | Every bullet a block with UUID; Tab/Shift-Tab indent, Alt-Shift-↑/↓ move, collapse, zoom into block (focus mode), multi-select and bulk move. |
| | Block refs / embeds | `((uuid))` inline reference with live text, `{{embed ((uuid))}}` editable embed, page embeds, block aliases; reference counts on each block. |
| | Linked / unlinked refs | Backlinks grouped by page with context breadcrumbs, filters (include/exclude pages), unlinked references with one-click link. |
| Journals | Daily journal | Journal page per day as home; scheduled/deadline dates; repeat tasks (`.+1d`, fixed in 2.0.2 for monthly drift). |
| Tasks | Markers | TODO/DOING/DONE/LATER/NOW/WAITING, priorities `[#A]`, time tracking, SCHEDULED/DEADLINE, agenda via queries. DB version: Task class with status/priority properties. |
| Queries | Simple queries | `{{query (and [[project]] (task TODO))}}` with page, tag, property, between dates, full-text. |
| | Advanced queries | Datalog over DataScript with `:view` / `:result-transform` Clojure functions, results as list or table. Powerful, notoriously hard (frequent user frustration). |
| | DB version | Query builder UI, tag views (all objects of a class as table), filters, properties as columns; 2.0.2 isolates query errors so a broken query no longer crashes the graph. |
| Properties / types | File version | `key:: value` properties, untyped. |
| | DB version | Tags = classes with schema (property types: text, number, date, checkbox, URL, node/relation, choices with reusable options), property inheritance from parent tags; namespaces deprecated in favour of tags (controversial). |
| Whiteboards | tldraw-based | Infinite canvas with blocks and pages as shapes (live, editable), portals, connectors, shapes, pen. Shipped 2022–23 in the file version. In the DB version the code and sync payloads still exist (2026 changelog drops oversized tldraw payloads during sync), but they are not promoted; status officially unclear. |
| PDF | Annotator | Built-in PDF viewer, highlights become blocks on a `hls__` page, area highlights as images, block refs back to the PDF location; 2.0.2 import keeps PDF annotation identities. |
| Learning | Flashcards | `#card` blocks with spaced repetition (improved in 2.0.2). |
| Publishing | Static export | HTML publishing of a graph (fixed blank-page export in 2.0.2). |
| Extensibility | Plugins + themes | Marketplace (hundreds of plugins), plugin API, custom CSS (`custom.css`, `export.css`), `config.edn`. |
| Sync | Logseq Sync | File version: paid encrypted file sync (beta for years). DB version: E2E-encrypted graph sync, password-derived keys, self-hosted Node adapter. |
| Agents / API | Local HTTP API, CLI, MCP | Desktop HTTP server with token, MCP server in Electron (tools around search, page/block add/edit, properties, tags), CLI using the same `db-worker-node`; db-sync worker also exposes an MCP/ChatGPT entry. |
| Mobile | iOS / Android | Old Capacitor app; new DB mobile app in TestFlight (2.0.2). |

### Changelog, last 12 months

- **0.10.15 (1 Dec 2025):** last OG-era desktop/Android release.
- **Spring 2026:** forum "What's new with Logseq DB" posts (26 Apr, 16 May 2026): import fixes, sync, tldraw payload handling, mobile alpha.
- **2.0.1 (13 Jul 2026):** "Logseq 2.0 Beta (DB version) is here" — first public DB beta; back up your data; split into OG + DB announced with a live roadmap.
- **2.0.2 (7 Oct 2026):** gallery covers from URL properties, "Clear heading" command, resizable video embeds with clickable YouTube timestamps; fixes ordered by data-integrity impact (unsaved edits lost when following refs, undo of deleted blocks, block trees broken on copy/move, asset download queue, Windows installer, file→DB import fidelity, repeating tasks, query crashes, property pickers, search titles, HTML publishing, keyboard/dead-key input); faster startup and large-page rendering.
- **Nightly (22 Nov 2026):** ongoing.

### Pricing

- App: free, AGPL.
- Sync: DB sync invites and iOS TestFlight first went to Open Collective sponsors at **$15/month**; file-version Logseq Sync was a sponsor perk. Self-hosting the sync server is possible (`deps/db-sync`, Node adapter or Cloudflare Workers + Durable Objects + D1 + R2).
- No AI subscription; AI via plugins or external agents through MCP.

### Roadmap (from the split announcement and live roadmap)

Stable local-first sync, self-hosted sync, 50k-page graphs, headless CLI with sync, new mobile app, Markdown support "being researched" (e.g. one Markdown file per block), RTC collaboration still alpha.

## Distinctive idea worth stealing

**Block identity + reference counts everywhere.** Every block is addressable, references show a live count badge, and the linked-references panel groups mentions with breadcrumb context and include/exclude filters. We already have `^id` block ids and transclusion; what we lack is (a) a **reference-count badge per block**, (b) a **"references to this block"** panel, and (c) **linked-reference filters**. These are cheap on our index and make the vault feel like a graph at block granularity, not only page granularity.

Second: **tags as classes with typed properties** (DB version). Our `type:` + database `properties` is close; making `#deal` both a tag and a schema ("everything tagged #deal gets these fields and shows up in the Deals table") would unify tags, types and databases.

## Keyboard-first aspects

Logseq is among the most keyboard-driven tools: full outliner editing without a mouse, `Esc` to select a block and arrows to move between blocks, `t w` (wide mode), `t r` (right sidebar), `g j` (journals), `g a` (all pages), `⌘K` search, `⌘⇧K` block search, `⌘E` select parent, slash and `<` commands, custom keymaps in `config.edn`, Vim-like plugins. 2.0.2 fixed keyboard regressions (clicks after Escape, Shift+↑/↓ selection, dead keys) — evidence that keyboard reliability is a core expectation.

## AI features

No first-party AI assistant. AI enters via plugins (GPT plugins), the local HTTP API, the Electron MCP server, and the CLI. The DB sync server has a "semantic" route registry with OpenAPI and an MCP/ChatGPT entry (`deps/db-sync/worker/entry.mjs`), i.e. agents can talk to a synced graph remotely. No dry run, no agent audit log; undo/redo is the user's general history.

## Sync / architecture notes

```mermaid
flowchart LR
    renderer["Renderer (Rum/React)<br/>no own graph authority"] --> worker["db-worker / db-worker-node<br/>DataScript + SQLite<br/>(authoritative, one writer per graph)"]
    cli["CLI"] --> worker
    mcp["MCP server (Electron)"] --> worker
    worker <-->|"WebSocket: hello / pull since t / tx/batch t-before"| dsync["db-sync<br/>Cloudflare Durable Object per graph<br/>D1/DO SQLite + R2 assets"]
    worker --> mirror["Markdown mirror<br/>(derived files, one-way)"]
```

- **Single-writer rule:** on desktop a graph has at most one active writer daemon; desktop app and CLI share the `db-worker-node` and a lock protocol. The renderer must not create a second optimistic authority.
- **Sync protocol:** server-ordered transaction log with a monotonic `t`. Client sends `tx/batch` with `t-before`; a stale batch gets `tx/reject` with the current `t`, and the client must **pull and rebase** instead of retrying. Checksums (incremental and recomputed, `/checksum/diagnostics`) verify convergence. Not a CRDT — closer to tldraw's push/rebase.
- **Encryption:** E2EE with a user password; the persisted password is encrypted with material derived from the refresh token; graph keys verified against the encrypted private key.
- **Assets:** prepare/complete upload with SHA-256 checksum; presigned R2 PUT over 100 MiB.
- Code map: `deps/db` (schema, SQLite), `deps/outliner` (tree ops), `deps/graph-parser` (Markdown → DB import), `deps/db-sync`, `src/main/frontend/worker` (`sync`, `search`, `undo_redo`, `markdown_mirror`, `query_dsl`), `cli/`.

Lesson for us: our version-vector + three-way merge design keeps files as truth; Logseq's "single writer + ordered log + checksum" is simpler to reason about and gives them reliable undo of deleted blocks across sync. Their checksum diagnostics endpoint is worth copying conceptually for our sync health screen.

## What users love / hate

**Love**
- Outliner speed, block references, daily-journal workflow, local and free, AGPL, plugins, PDF highlights, flashcards.
- Strong community and video ecosystem.

**Hate**
- "The endless wait for Logseq DB" (forum thread): years of announcements, poor milestone communication.
- DB beta "can lose data"; backups recommended; the community announcement thread opens with "buggy mess".
- Migration pain: namespaces removed in favour of tags; tags don't fully replace namespaces; importer plugin reads only file graphs; database becomes canonical, Markdown can no longer be hand-edited.
- OG users stuck: thread "How to stop OG version from updating to DB version (2.0.1)".
- Advanced queries are too hard; performance on large graphs (file version); mobile weak; sync beta for years.
- No user documentation for the DB version (forum thread "User documentation please").

## Gap vs UnboundSlate

| Capability | Logseq | UnboundSlate | Note |
| --- | --- | --- | --- |
| Plain Markdown as truth | ◐ (OG only; DB has a one-way mirror) | ✅ | |
| Block ids + transclusion | ✅ | ✅ | |
| Block reference counts / refs-to-block panel | ✅ | ✗ | Cheap to add from our index. |
| Linked references with filters + breadcrumbs | ✅ | ◐ | We have backlinks + unlinked mentions, no include/exclude filters. |
| Foldable outliner, zoom into block | ✅ | ◐ | Fold yes; zoom-into-block focus mode no. |
| Daily journal as home | ✅ | ◐ | We have Today/My Day and meeting notes, not a journal-first flow. |
| Query language | ✅ Datalog + DSL | ◐ | Database filters + `query_database`; no inline query DSL in text. |
| Tags as typed classes | ✅ (DB) | ◐ | `type:` + database `properties`; tags untyped. |
| Whiteboards with live blocks | ✅ (OG) | ✅ | Ours: live notes and tasks on boards. |
| PDF highlights → notes | ✅ | ✅ | Ours writes `## Extracted Highlights & Annotations`. |
| Flashcards / spaced repetition | ✅ | ✗ | |
| HTML publishing | ✅ | ✗ | |
| Plugin ecosystem | ✅ | ✗ | |
| MCP + CLI | ✅ | ✅ | Ours has dry run, audit log, undo, scoped tokens. |
| E2E sync | ✅ | ✅ | |
| Self-hosted sync server | ✅ | ◐ | We use WebDAV/S3/Git/folder backends. |
| Real-time co-editing | ◐ (alpha) | ✗ | |
| Mobile | ◐ | ✗ | |
| Local semantic search | ✗ | ✅ | |

## AI-native 10× ideas

1. **Block-level agent context.** `get_node_context` for a block id returning the block, its parents, and every block that references it — what Logseq's linked-references panel shows humans, served to agents.
2. **Natural-language queries compiled to saved database views.** "Open deals over 10k without a meeting this month" → filter JSON (shown, editable) instead of Datalog; Logseq's biggest complaint is query complexity.
3. **Journal-first capture with agent triage.** ⌥Space captures into today's journal; an agent proposes (dry run) to move each block to the right client/page, preserving a block ref in the journal.
4. **Migration magnet for OG users.** A Logseq OG importer that keeps `((uuid))` → `^id` refs, `key:: value` → frontmatter, journals, `hls__` PDF highlights → our annotation layer. Many OG users want to stay on Markdown; we are the natural home.
5. **Checksummed sync health** surfaced to agents (`get_sync_status`) so an agent never writes into a vault that is mid-conflict.

## Sources

- Repository and licence: https://github.com/logseq/logseq · https://github.com/logseq/logseq/blob/master/LICENSE.md · https://github.com/logseq/og
- Code read: https://github.com/logseq/logseq/blob/master/CODEBASE_OVERVIEW.md · https://github.com/logseq/logseq/tree/master/deps/db-sync · https://github.com/logseq/logseq/blob/master/docs/agent-guide/implemented/architecture/2026-08-24-logseq-runtime-and-engineering-guide.md · `src/main/frontend/worker/markdown_mirror.cljs` · `src/electron/electron/mcp_server.cljs`
- Releases: https://github.com/logseq/logseq/releases/tag/2.0.1 · https://github.com/logseq/logseq/releases/tag/2.0.2 · https://github.com/logseq/logseq/releases/tag/0.10.15
- Split announcement: https://logseq.io/p/e3YDyX5AYr · roadmap: https://logseq.io/p/NX4mc_ggEV
- DB docs and changelog: https://raw.githubusercontent.com/logseq/docs/master/db-version.md · https://discuss.logseq.com/t/logseq-db-changelog/30013 · https://discuss.logseq.com/t/whats-new-with-logseq-db-april-26-2026/34977 · https://discuss.logseq.com/t/whats-new-with-logseq-db-may-16th-2026/35020
- Complaints: https://discuss.logseq.com/t/the-endless-wait-for-logseq-db/33283 · https://discuss.logseq.com/t/how-to-stop-og-version-from-updating-to-db-version-2-01/35100 · https://discuss.logseq.com/t/its-hard-to-migrate-to-dataabse-version-logically-for-file-system-users-about-the-new-tag-feature-and-removed-namespace/28558 · https://discuss.logseq.com/t/user-documentation-please/35062 · https://kompozy.io/news/logseq-2-0-db-version-beta
- YouTube:
  - "Unfiltered and Unedited Tour of the Logseq DB" — https://www.youtube.com/watch?v=WooTS_N2mDo
  - "Logseq DB - Task Management - Unfiltered and Unedited" — https://www.youtube.com/watch?v=ITCcMFNSSmw
  - "Logseq DB: Add Reusable Property Options (+ a Table View)" — https://www.youtube.com/watch?v=tUtWT7nknvE
  - "Logseq: What's the difference between a Page and a Tag? (database version)" — https://www.youtube.com/watch?v=NIqLvS1HZC4
  - "First Look: Logseq DB on iOS (Full Demo)" — https://www.youtube.com/watch?v=3H-Z7oCM78g
  - "How To Use Block References In Logseq [2026 Guide]" — https://www.youtube.com/watch?v=f8Sdx3YEq6g
  - "How to use queries and indentation in Logseq (with examples)" — https://www.youtube.com/watch?v=qQ8DzumRZkM
  - "Logseq Whiteboards Demo (+ Q&A)" — https://www.youtube.com/watch?v=hz2BacySDXE
