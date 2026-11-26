# Capacities: teardown

Studied: capacities.io (product, pricing, "What's new" releases 60–74, "What's next", "What's not next"), developer docs for API 2.0 and MCP connectors, reviews and forum/Reddit-mirror threads. Capacities is **closed source** (web app with desktop and mobile shells); no code to read.

> **License.** Proprietary. We learn from product design only.

## Summary

Capacities is a **"studio for your mind" built on objects**: instead of files and folders, every note is an object of a type — Page, Person, Book, Meeting, Project, Weblink, Image, PDF, Daily Note, Tag, or a custom type — each with its own properties, templates and views. Objects link with `[[ ]]`, and **backlinks are grouped by type** ("3 meetings, 2 projects mention this person"). Collections, queries, tags and the daily note do the organising. Whiteboards exist as an object type (boards with shapes, objects, media).

Over 2026 Capacities pushed hard on **AI as a budgeted, approval-based assistant** and on **openness for agents**: AI Chat Connectors via MCP (Apr), Connectors 2.0 that create pages/tasks/objects and update properties (Jun), **API 2.0** with REST + OAuth 2.1 PKCE + TypeScript SDK (Jul), media upload via API/MCP and an assistant whose creates/updates/deletes must be approved before they reach the space (Aug), and BYOK replaced by MCP connectors plus paid AI budgets (Pro+/Believer+). It also added version history, PDF annotations, calendars (Apple, CalDAV), recurring tasks with streaks, audio recording + transcription (early access), reminders and desktop quick capture (Nov).

It is deliberately **single-user**: no team plans, no real-time collaboration, no E2E encryption, no plugins, no formulas — all listed on its "What's not next" page.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Object model | Types | Built-in and custom object types with icon, colour, properties, templates, default views; import object types from another space (release 74). Media types (Image, PDF, Weblink, Video, Audio) with Category/Topic properties (release 60). |
| | Properties | Text, number, date, select, checkbox, URL, object relation (to typed objects), tags; bulk property editing, tag merging, tag aliases (61, 71). No formulas, no inheritance. |
| | Backlinks by type | Linked and unlinked mentions grouped by object type; Related Content suggestions (63). |
| Editor | Blocks | Text, headings, toggles, lists, tasks, callouts, code, math, tables, embeds, object embeds/cards, cross-block selection (74), find-in-page (67), faster long pages (72). |
| Views | Collections & queries | Collections (curated), queries (dynamic by type/tag/property), views table/list/gallery/kanban/calendar, customisable card views per view/query (72), manual sorting everywhere (74). |
| Daily notes | Calendar | Daily note as home, daily note review (71), Apple Calendar and CalDAV events (70). |
| Tasks | Task objects | Deadlines, progress rings (63), recurring tasks with skip/excuse and streak stats (64), reminders on Pro (74). |
| Whiteboards | Canvas object | Boards with shapes (hexagon added in 74), objects, live media (play video, scroll PDF on the board, 74), right-click pan option. |
| Sources | Weblinks | Browser/Reader/Summary tabs, AI analysis (summary, keywords, category, topic), highlights and notes (67, 68). |
| | PDFs | Reader with annotations (Pro), snapshots, analysis (70). |
| | Images | AI media analysis with OCR, titles, descriptions, colour palettes, categories (61). |
| | Audio | Recording and transcription (early access, 71). |
| Capture | Quick capture | Desktop quick capture window for note/task/search via global shortcut (74); mobile widgets (68); share sheet. |
| AI | Assistant | Chat with your notes (Explore AI home, 68), plan-then-propose workflow, approval of every create/update/delete, undo before the next message, context-usage indicator with background compression (68); web search (65); AI image generation (70); model providers with "Auto" routing (64). |
| | Budgets | Light monthly AI budget on Pro/Believer; Pro+/Believer+ add-on ≈ price paid becomes AI budget minus fees; top-ups (69). |
| Agents | MCP connectors | ChatGPT, Claude, Le Chat, Cursor, Raycast, ClickUp; create pages/tasks/objects, update properties, append content (66), insert media, list by tag/collection/type (68). |
| | API 2.0 | REST, OAuth 2.1 with PKCE, TypeScript SDK (67), media upload (68). |
| Data | Offline + search | Offline-first local cache, on-device Search 2.0/3.0 (Jan/Apr 2026), version history (70), Trash 2.0 (60), Markdown export, bulk import (Notion, Obsidian, Markdown; 62–65). |
| Platforms | | Web, macOS, Windows, Linux desktop, iOS, Android (Mobile App 2.0, 68); tablet experience on the roadmap. |

### Changelog, last 12 months (selected)

Search 2.0 on device (Jan 2026) · R60 side panel, media Category/Topic, space templates, Trash 2.0 (Mar) · R61 AI media analysis + OCR, tag aliases · R62 MCP AI Chat Connectors (Pro), bulk import beta · R63 Related Content, deadlines, Search 3.0, UI refresh (Apr) · R64 recurring tasks, multiple AI providers (May) · R65 bulk import for everyone, image analysis, AI web search · R66 Connectors 2.0 (Jun) · R67 API 2.0, weblink analysis, presentation mode (Jul) · R68 Mobile App 2.0, Explore AI, approval-based assistant, media via API/MCP (Aug) · R69 Pro+/Believer+ AI budgets, BYOK replaced by MCP connectors · R70 PDF annotations, version history, Apple/CalDAV calendars, image generation (Sep) · R71 audio recording + transcription (EA), redesigned desktop layout, bulk property edit, daily note review · R72 faster long pages, card views (Oct) · R73 fixes · R74 desktop quick capture, reminders on Pro, manual sorting, `@` filters in command palette, Gemini 4, whiteboard media (17 Nov 2026).

### Pricing (capacities.io/pricing, 26 Nov 2026)

| Plan | Price | Notes |
| --- | --- | --- |
| Basic | Free | 5 GB then 100 MB/month, no AI, no API/connectors, view-only sharing |
| Pro | $9.99/month yearly ($119.88/yr), $11.99 monthly | Unlimited (fair use), light AI budget, API, AI Chat Connectors |
| Believer | from $12.49/month yearly ($149.88/yr), $14.99 monthly | Pro + early access to major features (prices cut in Apr 2026 after a Feb rise) |
| Pro+ / Believer+ add-on | $8.33/month yearly | Large AI budget, top-ups |

### Roadmap ("What's next" / "What's not next")

Next: stronger reasoning over notes and media, deeper chat-based editing/organising, reliable media/weblink workflows, performance (space opening, large notes, search, sync, media), tablet experience. **Not next:** handwriting on tablets, formulas/automation, flashcards, RTL, collaboration/team plans; **not planned:** full E2EE, lifetime plan, plugins.

## Distinctive idea worth stealing

**Backlinks grouped by object type.** Opening a person shows "Meetings (5) · Projects (2) · Pages (7)" instead of one flat list — the object model pays off exactly where the user looks. We have `type:` on every note and backlinks; grouping backlinks by `type` (and by client) in the Inspector, and returning them grouped from `get_node_context`, is a small change with high perceived intelligence.

Second: **approval-based assistant** — plan → proposed creates/updates/deletes → user approves → applied → undo until the next message. It is the consumer-grade UI for what our MCP layer already does technically (dry run + audit log + undo). We should ship the **approval UI** for agent dry runs inside the app.

## Keyboard-first aspects

Command palette with `@` type/tag filters (`money @books`, release 74), global quick capture shortcut (74), `[[` linking, slash menu, Markdown shortcuts, tab navigation, cross-block selection (74). Object type creation and property configuration remain mouse-first; no Vim mode, no custom keymaps.

## AI features (summary)

Assistant with explore home, plan + approval + undo, context compression, web search, image analysis/OCR, weblink and PDF analysis, image generation, transcription; models by provider with Auto routing; usage budgets instead of BYOK; MCP connectors and API 2.0 for external agents (creates, updates, appends, media).

## Sync / collaboration architecture (closed source, from docs)

- Cloud service with offline-first local cache; on-device search index since Search 2.0.
- No E2E encryption (explicitly not planned); no self-hosting; no real-time collaboration; view-only sharing.
- Export to Markdown (with reported stray formatting characters on re-import) — data is not plain files.

## What users love / hate

**Love**
- The object model ("my books, people, meetings are real things"), grouped backlinks, daily notes, calm design, fast shipping, responsive founders, good mobile app 2.0, AI that asks before changing.

**Hate**
- Sync/offline reliability on iOS historically ("losing notes quite often or would freeze").
- No API for a long time (fixed 2026), still no plugins, no formulas, no collaboration, no E2E.
- Export/re-import adds stray characters; cloud-only data.
- AI moved from BYOK to paid budgets (Release 69) — some users unhappy.
- Obsidian users: "a good alternative for the average person", but power users miss local files and extensibility.

## Gap vs UnboundSlate

| Capability | Capacities | UnboundSlate | Note |
| --- | --- | --- | --- |
| Custom object types with properties | ✅ | ✅ | `type:` + typed frontmatter + `get_schema`. |
| Backlinks grouped by type | ✅ | ✗ | Flat backlinks today. |
| Related content suggestions | ✅ | ✅ | "Related by meaning". |
| Queries/collections with views | ✅ | ✅ | Ours have formulas/rollups/timeline. |
| Manual sorting in any view | ✅ | ◐ | Board order yes; table views sort by property. |
| Daily note as home + review | ✅ | ◐ | Today/My Day. |
| Recurring tasks, reminders | ✅ | ◐ | Recurrence ✅; no push reminders (local app). |
| Whiteboards | ◐ | ✅ | Ours much richer. |
| Weblink reader + AI analysis | ✅ | ✗ | |
| PDF annotation | ✅ | ✅ | |
| Image OCR + analysis | ✅ | ✅ | Apple Vision OCR; no AI description/palette. |
| Audio transcription | ◐ (EA) | ◐ | Timestamps, no transcription. |
| Apple/CalDAV calendars | ✅ | ◐ | Google only. |
| Version history | ✅ | ✗ | |
| In-app assistant with approval + undo | ✅ | ◐ | MCP dry run + undo exist; no in-app approval UI or chat. |
| MCP + REST API with OAuth | ✅ | ✅ | Ours local, with scopes and audit. |
| Desktop quick capture | ✅ | ✅ | ⌥Space. |
| Plain files, E2E, self-host sync | ✗ | ✅ | |
| Collaboration | ✗ | ✗ | Both single-user. |
| Mobile | ✅ | ✗ | |

## AI-native 10× ideas

1. **Approval inbox for agents:** every agent dry run lands as a reviewable card (diff per file, per frontmatter key, per canvas element) in an "Agent proposals" view; approve, edit or reject; undo stays available. Works for external MCP agents, not only an in-app chat.
2. **Type-aware context packs:** `get_node_context(person)` returns grouped backlinks (meetings, deals, tasks) plus last interactions — the "object page" for agents.
3. **Media enrichment, locally:** on-device OCR + embeddings already exist; add local captioning/categorising of images and weblinks (stored as frontmatter with `source: ai`), no budget needed.
4. **Budget transparency without budgets:** since we use the user's own agents, show per-agent write counts and token-heavy tool calls in the audit log (Capacities shows context usage; we can show change usage).
5. **Daily review agent:** a nightly (or on-open) agent pass that proposes links, types and tasks for the day's notes as one batch in the approval inbox.

## Sources

- Product, pricing, roadmap: https://capacities.io · https://capacities.io/pricing · https://capacities.io/whats-next · https://capacities.io/whats-not-next · https://www.capacities.io/blog/why-we-are-introducing-pro-plus
- Releases: https://capacities.io/whats-new/release-74 · https://capacities.io/whats-new/release-69 · https://www.capacities.io/whats-new/release-68 · https://capacities.io/whats-new/release-62 · https://releasebot.io/updates/capacities
- Developer docs: https://developers.capacities.io
- Pricing history: https://costbench.com/changelog/capacities-price-decrease-2026-04/ · https://costbench.com/changelog/capacities-plans-renamed-2026-02/
- Reviews and complaints: https://blog.saner.ai/best-capacities-alternatives · https://capacities.io/blog/moving-apps-is-like-moving-house · https://cal1.lr.ggtyler.dev/r/logseq/comments/1l3nrs5/my_8_month_journey_on_tool_started_and_ended_with · https://www.producthunt.com/products/capacities · https://medium.com/@pkmbeth/why-capacities-598f32330a01
- YouTube:
  - "Capacities App Review" — https://www.youtube.com/watch?v=hWTURq46cls
  - "Create your own object type in Capacities" — https://www.youtube.com/watch?v=ink--8N3C4c
  - "Best App for Notes Taking Right Now? Capacities Review" — https://www.youtube.com/watch?v=RMpE2yK65bw
  - "Would the Free Version of the Capacities App Help You? An Unsponsored Review" — https://www.youtube.com/watch?v=fxiJJrhaY5s
  - "Why Are People Leaving Obsidian for This Note App?" — https://www.youtube.com/watch?v=wLCENxoCh6g
