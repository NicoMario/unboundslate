# Anytype: teardown

Studied: `anyproto/anytype-ts` (desktop client, Electron + React/TypeScript; releases up to `v0.57.7` of 3 Nov 2026 and `v0.57.9-alpha` of 20 Nov 2026), `anyproto/anytype-heart` (Go middleware, shared by all clients), `anyproto/any-sync` (sync protocol), and the 2026 side projects `anyproto/any` (local-first database for people and LLMs, created 29 Apr 2026), `anytype-mcp`, `anytype-agent-runtime`, `any-agents`, `anytype-cli`. Read via `gh api`; nothing copied.

> **License warning.** The clients and middleware (`anytype-ts`, `anytype-heart`, `anytype-swift`, `anytype-kotlin`, `anytype-api`) are under the **Any Source Available License 1.0**: use, modification and redistribution only for **non-commercial use or commercial use in "Allowed Networks"**. That is **not** open source and **not** AGPL-compatible: **no code from these repositories may enter UnboundSlate.** The protocol and infrastructure (`any-sync`, `any-sync-node`, `any-sync-filenode`, `any-sync-coordinator`, `any-store`, `any`, `anytype-mcp`, `anytype-cli`, `any-agents`, `anytype-agent-runtime`) are **MIT** and could be used in an AGPL project; we still only learn from them.

## Summary

Anytype is an **object graph**: everything (page, task, person, book, file, bookmark, chat) is an **object** of a **type**, with **relations** (now called **properties**) as typed fields. **Sets** are live queries ("all objects of type Book with status Reading"); **collections** are hand-curated lists; both can be shown as grid, list, gallery, kanban, calendar or graph. Data is encrypted on the device, stored locally, and synced **peer-to-peer on the LAN** or via Anytype's backup nodes (or your own) using **any-sync**, a CRDT/DAG protocol with signed changes. Identity is a key pair from a 12-word recovery phrase; there is no email account.

2025–2026 pivoted strongly towards **spaces as groups with chat** ("one space = one group = one chat"), then cross-space search, tabs, advanced filters and an AI/agent layer built outside the app (local API, MCP server, agent runtime, `any` database with hybrid search and a sandboxed runtime).

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Objects | Types | Built-in (Page, Note, Task, Bookmark, Person, Project, Human, Book, File, Image, Collection, Set, Chat) and custom types with icon, layout (basic, profile, task, note, set), default template, property set. |
| | Properties (relations) | Text, number, select/multi-select (tags), date, checkbox, URL, email, phone, file, object (relation to other objects, with type restriction), created/modified by/date, backlinks/links. |
| | Templates | Per type; 2026 roadmap adds applying templates to existing objects. |
| Editor | Blocks | Text, headings, toggles, toggled headings (0.54), lists, checkboxes, callouts, code, LaTeX, tables, inline/linked objects, embeds (Mermaid, Excalidraw-style drawings, Kroki, Miro, YouTube…), bookmarks, files; table of contents. |
| Views | Sets | Query by type and/or property filters; views grid, list, gallery, kanban, calendar, graph; sort, group, filters with AND/OR (0.54), dynamic values "Current user" / "This object" (0.54). |
| | Collections | Manual lists that can mix types; same views; used as folders. "Collections 2.0" exploration: define objects by relationships instead of one type. |
| Navigation | Graph | Global and local graph by links and relations. |
| | Widgets sidebar | Configurable widgets (tree, list, compact list, link) per set/collection/object. |
| | Tabs | Tabs, pinning, pull out into windows, cross-space tabs (0.54, Feb 2026). |
| | Search | Global quick search, cross-space search, chat message search (0.57, Sep 2026). |
| Collaboration | Shared spaces | Invite links, editor/viewer roles, real-time multiplayer editing via CRDT. |
| | Chat | Space chat, channels, 1-1 channels, mentions, attachments, object references; roadmap: object threads (discussions on documents). |
| | Publishing | Publish objects to the web (`anytype-publish-server`). |
| Sync | any-sync | Local-first, LAN P2P, backup nodes, self-hosted network via `any-sync-dockercompose`, E2E encryption, keys from mnemonic. |
| Import / export | | Import Notion, Markdown, HTML, CSV, Anytype JSON/protobuf; export Markdown, PDF, protobuf/JSON, "AnyBlock v2" export format preview (0.57). Markdown export loses relations (long-running complaint). |
| Agents / API | Local API + MCP | Local HTTP API on `127.0.0.1:31009` with API keys (App Settings), official `@anyproto/anytype-mcp` (OpenAPI → MCP tools: search, spaces, members, objects, lists, properties, tags, types, templates), Raycast extension, CLI. |
| Platforms | | macOS, Windows, Linux (Electron), iOS (Swift), Android (Kotlin). |

### Changelog, last 12 months (desktop)

- **0.54 "Focus & Flow" (Feb 2026):** tabs, AND/OR advanced filters, dynamic filter values, toggled headings, chat search, channel ownership transfer. Move to ~2-month release cycles.
- **Mid-April 2026 target:** block-based reminders, object threads, apply templates to existing objects, personal favourites in shared spaces, cascading deletion.
- **0.55 (Apr 2026), 0.56 (Jul 2026):** stabilisation, sync, search; `anyproto/any` repo created 29 Apr 2026.
- **0.57.0 (22 Sep 2026):** in-space cross-chat message search and global cross-space search (107 commits), channel matches in search, cold-sync status instead of "three dots", preferYamux (TCP) network setting, AnyBlock v2 export preview, auth flow refactor.
- **0.57.4 (3 Oct) – 0.57.7 (3 Nov 2026):** download handling (open through gateway, checksum-verified reuse), quick-search panel fixes, Electron 41.

### Pricing

Anytype removed the 2024 Builder ($99/year) and Co-Creator ($299/3 years) memberships on 4 Nov 2026 (per Toolradar, citing anytype.io/pricing, checked 25 Nov 2026): **Free $0** (1 GB network sync storage, limited shared spaces/members), **Plus $4/month**, **Pro $8/month**, **Ultra $16/month**. Local use is unlimited and free; self-hosting the sync network is free. Paid tiers buy storage, shared spaces/editors and a unique Anytype name (Any Naming System, `any-ns`).

### Roadmap signals

- **AI:** "No AI, local AI, cloud AI, or hybrid — the user chooses" (Feb 2026 blog). Prototype of a **local agent with your own API key that uses Anytype objects as memory and writes executable programs from conversation**; no release date.
- **Infrastructure:** `anyproto/any` — "reactive, local-first database for people and LLMs": Mongo-style queries (`any-store`), any-sync replication, full-text + semantic + hybrid search (HNSW and IVF-SQ indexes, local embeddings via llama.cpp), version history, chat and co-editing built in; companion runtime **anyrt** runs sandboxed CPython on Wasmtime with deterministic traces, fuel limits, cron schedules and event subscriptions.
- **any-agents** (experimental): shared memory/tasks/plans/sessions for Claude Code and Codex in an Any space; humans see the same objects in the apps.

## Distinctive idea worth stealing

**Sets: a type is a query you can open.** Opening the type "Book" shows every Book as a table/board, and any filtered view of it is just a saved query — no "database" container to create first. We already let a database's `source` be "every note of a type, client or tag". The steal: **make every `type:` value automatically browsable as an implicit database** (a "Type page" with default views and the union of observed frontmatter keys as columns), so users never have to create `deals.md` before seeing their deals as a table.

Second: **effect traces for agent programs** (anytype-agent-runtime / anyrt): every side effect of an agent script is captured as a trace. That is our audit log, generalised to user-written automations.

## Keyboard-first aspects

Slash menu, `@` mentions, `[[` linking, `⌘K`/`⌘S` global search, `⌘N` new object, `⌘⇧N` new object of a chosen type, `⌘O` navigation, `⌘\` sidebar, block selection with Esc + arrows, Markdown shortcuts, recordable global search shortcut (a bug in 0.57 broke shortcuts containing Space). Navigation between tabs got shortcuts in 0.54. Reviewers still describe the type/relation setup as mouse-heavy.

## AI features

None inside the app as of Nov 2026. AI is reached through:
- the **local API + MCP server** (Claude Desktop, Cursor, Windsurf, Raycast, LM Studio, Kiro),
- `anytype-heart/core/ai` (middleware AI hooks; exact UI exposure not shipped),
- the **any** database and **any-agents** for agent memory,
- third-party community tools.
No dry run or audit/undo for agent writes in the MCP server; it is a straight OpenAPI-to-tools bridge.

## Sync / architecture notes

```mermaid
flowchart LR
    ui["anytype-ts (Electron/React)<br/>anytype-swift / anytype-kotlin"] -->|"gRPC / protobuf"| heart["anytype-heart (Go)<br/>objects, blocks, dataview,<br/>indexer (tantivy), any-store"]
    heart --> space["commonspace<br/>ACL tree + object trees<br/>(signed change DAGs, CRDT)"]
    space <-->|"LAN P2P (mDNS/zeroconf)"| peer["other devices"]
    space <-->|"yamux / QUIC"| nodes["any-sync-node (tree storage)<br/>filenode (blobs, IPFS-style CIDs)<br/>coordinator · consensusnode"]
    heart --> api["Local API :31009"] --> mcp["anytype-mcp"]
```

- **any-sync** (`accountservice`, `acl`, `commonspace`, `commonfile`, `consensus`, `coordinator`, `nameservice`, `net`, `paymentservice`): each **space** is a set of **object trees**; each tree is a DAG of **encrypted, signed changes**; devices apply changes independently and converge (CRDT-like, "gas-less"). An **ACL tree** per space holds membership and keys; the **consensus node** orders ACL changes to prevent split-brain on permissions. Files are content-addressed and stored by file nodes.
- Providers can't read data, block users or alter accounts; switching providers keeps access (self-hosted network via a network config file).
- Cure53 audited any-sync (2025).
- `anytype-heart` uses **tantivy** (Rust full-text) via `tantivy-go`, and `any-store` (SQLite-backed document store with Mongo-style queries).
- Data at rest is not human-readable files; Markdown export is lossy for relations.

Lesson: our per-file version vectors + E2E folder backends give similar guarantees without servers, but we lack Anytype's **ACL tree** concept (who may write) — needed the day we add shared vaults/team spaces.

## What users love / hate

**Love**
- Privacy (E2E, no email account, keys you own), offline, P2P on LAN, self-hostable sync, native mobile apps.
- The object/type/relation model feels like "Notion that is mine"; sets and collections; graph; good free tier.

**Hate**
- **Export lock-in:** Markdown export drops relations; JSON/protobuf useless outside Anytype ("a pile of unsorted unusable files"), long forum thread on export limitations.
- Sync stalls without internet on some setups; mobile sync failures; memory use reported climbing to 12–24 GB (third-party).
- Steep conceptual learning curve (types vs sets vs collections — many explainer videos exist precisely because of this).
- Source-available licence, not open source.
- Slow image loading, missing features (reminders, threads) arriving slowly; chat focus perceived as distraction from core notes.

## Gap vs UnboundSlate

| Capability | Anytype | UnboundSlate | Note |
| --- | --- | --- | --- |
| Typed objects with custom types | ✅ | ✅ | `type:` + strictly typed frontmatter, `get_schema`. |
| Implicit "type = query" view (sets) | ✅ | ◐ | Database `source: type` exists, but a database note must be created first. |
| Manual collections mixing types | ✅ | ◐ | Folders/notebooks; no curated cross-folder list object. |
| Views grid/list/gallery/kanban/calendar | ✅ | ✅ | We also have timeline, formulas, rollups. |
| Graph view | ✅ | ✅ | Ours has filters and path search. |
| Dynamic filters (current user / this object) | ✅ | ✗ | |
| Plain files as storage | ✗ | ✅ | |
| E2E encryption | ✅ | ✅ | |
| LAN peer-to-peer sync | ✅ | ◐ | Via Syncthing folder, not built in. |
| Self-hosted sync network | ✅ | ◐ | WebDAV/S3/Git instead. |
| Real-time multiplayer + chat | ✅ | ✗ | |
| Roles/ACL per space | ✅ | ✗ | |
| Web publishing | ✅ | ✗ | |
| Mobile apps | ✅ | ✗ | |
| Canvas/whiteboard | ✗ (embeds only) | ✅ | Our clear advantage. |
| Local API + MCP | ✅ | ✅ | Ours with dry run, audit, undo, scoped tokens. |
| Local semantic search | ✗ (in `any`, not the app) | ✅ | |
| Tasks/Gantt/calendar sync | ◐ | ✅ | |

## AI-native 10× ideas

1. **Type pages generated by an agent:** "look at my vault and propose types" → agent clusters notes, proposes `type:` values and property schemas, shows a dry-run diff of frontmatter changes, applied as one undoable batch.
2. **Effect-traced automations:** user-written (or agent-written) scripts run in a sandbox whose every write goes through `Vault::journaled`, with a trace view — Anytype's anyrt idea on our audit log.
3. **Agent memory as plain notes:** any-agents keeps agent sessions/plans/tasks as objects; we can offer the same as Markdown in a `/agents` folder that humans read in the app, synced like everything else, no extra database.
4. **ACL-aware agents:** when shared vaults arrive, scoped agent tokens (`--scope glob`) become per-space roles; agents inherit the human's role.
5. **Lossless export as a feature,** not an afterthought: our files *are* the export — make this the headline against Anytype's top complaint.

## Sources

- Repositories and licences: https://github.com/anyproto/anytype-ts · https://github.com/anyproto/anytype-ts/blob/main/LICENSE.md · https://github.com/anyproto/anytype-heart · https://github.com/anyproto/any-sync · https://github.com/anyproto/any · https://github.com/anyproto/anytype-mcp · https://github.com/anyproto/anytype-agent-runtime · https://github.com/anyproto/any-agents · https://github.com/anyproto/any-sync-dockercompose
- Releases: https://github.com/anyproto/anytype-ts/releases/tag/v0.57.0 · https://github.com/anyproto/anytype-ts/releases
- Docs: https://doc.anytype.io/anytype-docs/memberships · https://tech.anytype.io · https://docs.any.org/
- Blog/roadmap: https://blog.anytype.io/february-community-update-2026/ · https://community.anytype.io/t/roadmap-update-2026-feb/30112 · https://blog.anytype.io/our-memberships-philosophy/
- Pricing: https://anytype.io/pricing · https://toolradar.com/tools/anytype/pricing.md
- Complaints: https://community.anytype.io/t/concerns-about-the-current-allegedly-severe-limitations-of-the-export-function/25258 · https://github.com/orgs/anyproto/discussions/88 · https://community.anytype.io/t/top-2-missing-features-that-could-make-you-leave-anytype/29087 · https://checkthat.ai/brands/anytype/alternatives · https://www.producthunt.com/products/anytype/reviews
- YouTube:
  - "Anytype Sets vs. Collections, Explained" — https://www.youtube.com/watch?v=qcgqf8AnI5g
  - "Anytype tutorial - Grouping and connecting objects in Anytype - Sets and collections" — https://www.youtube.com/watch?v=iA9TSGRIzvI
  - "Learn how relations work in Anytype" — https://www.youtube.com/watch?v=8FdApck0bm0
  - "Anytype - Types and Properties (Beginner tutorial)" — https://www.youtube.com/watch?v=vKDqaAF2qeE
  - "Anytype tutorial - Drop-down Choices + Kanban Layout (Feb 2024)" — https://www.youtube.com/watch?v=yl1Nfqc5rtI
