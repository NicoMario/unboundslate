# Heptabase: teardown

Studied: heptabase.com, pricing (read 26 Nov 2026), the public wiki changelog (5 Jan – 20 Nov 2026), the "Fundamentals" video series, reviews and forum threads. Heptabase is **closed source** (Electron desktop, iOS/iPadOS/Android apps); no code to read.

> **License.** Proprietary. We learn from product design only.

## Summary

Heptabase is a **visual thinking tool for learning and research**: notes are **cards** that live once in a **Card Library** and can be placed on any number of **whiteboards** (nested whiteboards, sections, mind maps, connectors). A card on a board is the same object everywhere (edit once, updated on every board). Sources become cards too: **PDF highlights**, web cards, YouTube/audio/video transcripts, and highlights on note cards. A **Journal** (one card per day) is the capture stream; **Tag databases** (since Jan 2026) give typed properties with table/kanban views.

2026 turned Heptabase into an **AI research environment**: AI Tutor (Apr), AI agent that edits cards, journals, tag databases and "organizes the knowledge base" (May–Jul), Space Instructions and Skills (Jul–Aug), plugins for ChatGPT, Claude and a bot that makes explainer videos (Sep–Nov), and an aggressively expanding **MCP + CLI** (Apr–Nov) that can open and edit whiteboards from Claude Code, ChatGPT and Codex (3 Nov 2026) and cite paragraphs (20 Nov).

Heptabase is the closest product to "canvas as a thinking space over notes" — our canvas + notes + PDF annotation combination — but it is cloud-synced and proprietary.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Cards | Card Library | All cards in one library (search, filter by tag/property, sort); card used on multiple boards shows "exists in N whiteboards"; synced paste. |
| | Editor | Block editor with headings, lists, toggles, todos, code, math, images, embeds, block links (`[[` and block refs), backlinks; highlights and annotations on note cards (Mar 2026). |
| Whiteboards | Canvas | Cards, text elements, sections (groups), connectors with labels, shapes, mind map (horizontal + vertical layout, Mar 2026), nested sub-whiteboards with preview mode (Nov 2026), minimap (Sep 2026), smart guides (Oct 2026), tags/properties on note cards on the board (Oct 2026), export as image (Apr 2026). |
| | Navigation | Tabs and tab groups, right sidebar for side-by-side reading, map of whiteboards (Fundamentals 102). |
| Sources | PDF | PDF reader with highlights that become cards, drag highlight onto whiteboard, PDF parsing/OCR (Premium), mobile PDF highlighting (Apr–May 2026). |
| | Media | Web cards (Mar 2026), YouTube transcripts, audio/video transcription (own OpenAI key, Jan 2026), mobile voice notes up to 20 min (Nov 2026). |
| | Zotero | Integration (beta, Feb 2026). |
| Journal | Daily card | Journal per day; AI agent can edit journal cards (May 2026); Inbox and quick capture on mobile (Sep 2026), share-sheet web capture. |
| Structure | Tag databases | Tags with typed properties (Jan 2026), nested tags, table and kanban views (mobile Sep 2026), filtering (Sep 2026), full editor for text properties (Nov 2026). |
| Collaboration | Shared spaces | Collaborative spaces with permissions (Mar 2026), unlimited collaborator invites; not a team wiki. |
| AI | Chat | AI chat with cards, whiteboards, PDFs, tag databases and the active view as context; suggested questions; chats as tabs; usage records. |
| | AI agent | Edits card content, journals, tag databases; organizes the knowledge base; reads backlinks and block links; custom base URL, OpenRouter and open-source models; ChatGPT Codex inside Heptabase (Jul 2026). |
| | AI Tutor | Tutor mode for learning a source (Apr 2026), in the right sidebar; AI Skills such as "Break down book" (Aug 2026); Goal Discovery (Apr 2026). |
| | Space Instructions | Per-space system prompt for the agent, readable/settable from CLI. |
| Agents | MCP + CLI | CLI (Apr 2026) → whiteboards, tag/card properties, files, PDFs, media transcripts (May–Aug) → MCP reads/searches cards, journals, PDF pages; creates/edits notes and journals (Aug) → downloads originals (Oct) → **opens and edits whiteboards** (Nov 3) → reads Inbox, Space Instructions (Nov 6) → trash/restore whiteboards, delete tags (Nov 10) → paragraph citations (Nov 20). |
| | Plugins | ChatGPT plugin, Claude plugin, bot plugin that creates explainer videos from sources. |
| Platforms | | macOS, Windows, Linux (Electron), iOS/iPadOS, Android; web app. |

### Pricing (heptabase.com/pricing)

| Plan | Monthly | AI credits/month | Highlights |
| --- | --- | --- | --- |
| Pro | $8.99 | 100 (Gemini only for agent) | Unlimited notes, whiteboards, tag databases, collaborators; PDF highlights; YouTube transcripts; MCP, CLI, plugins |
| Premium | $17.99 | 1,800 | Unlimited PDF uploads and parsing (OCR), unlimited basic-model Q&A, AI agent (GPT, Claude, Gemini), AI Tutor |
| Premium+ | $53.99 | 8,100 | 33% discount on extra credits |

Yearly billing saves 25%. No free plan beyond a trial. On-demand AI usage since April 2026.

### Roadmap

No formal public roadmap; the wiki changelog ships near-weekly. Visible direction: agent autonomy over the whole knowledge base, MCP/CLI parity with the UI, mobile parity, learning workflows (Tutor, Skills, Goal Discovery).

## Distinctive idea worth stealing

**One card, many boards.** A note is placed on many whiteboards by reference, and every placement shows "this card exists in N boards" with links to the others. Boards become *views* of the knowledge base, not containers. We already put live notes on boards; the steal is the **reverse index**: in the note's inspector, "On boards: Q4 planning, Acme discovery (2)", and on the board, a badge per card showing other boards — trivial from our `.canvas.json` index, and very useful to agents (`get_node_context` → `boards: [...]`).

Second: **PDF highlight → card → board** as one gesture: drag a highlight from the PDF onto a canvas and it becomes a card linked back to the page and position. We have highlights and canvases; the drag between them is missing ("PDF pages and web previews on the board" is ◐ in parity).

## Keyboard-first aspects

Moderate: `⌘K`/`⌘O` search, `⌘N` new card, slash commands, `Tab` to create a connected mind-map card, arrows to move between cards in mind-map mode, `Space`-drag pan, tab shortcuts. Much of the whiteboard work is mouse/trackpad first; the CLI (2026) is effectively the keyboard-power path.

## AI features (summary)

Credit-metered (Gemini on Pro; GPT/Claude/Gemini on Premium; OpenRouter/open-source and custom base URLs). Agent can edit cards, journals, tag databases and organize content; Space Instructions and Skills shape behaviour; AI Tutor for learning; MCP and CLI let external agents (Claude Code, Codex, ChatGPT) read, search, create, edit, trash/restore — with **paragraph-level citations** since 20 Nov 2026. Not documented: dry run, per-agent audit log, scoped tokens; trash/restore is the safety net.

## Sync / collaboration architecture (closed source, from docs and reviews)

- Local database on each device, synced through Heptabase's cloud (AWS, US) — "local-first with cloud sync"; frequent "data schema migration" releases (Feb, Oct, Nov 2026) show a proprietary evolving schema.
- Sync reliability and faster reconnection reworked Oct 2026.
- Export: whole-space zip with cards as Markdown and whiteboard structure (JSON); historically only whole-database export, reviewers call it "virtually useless day to day" for visual relationships.
- No E2E encryption, no self-hosting.

## What users love / hate

**Love**
- The best visual sense-making flow for research and learning; PDF → highlight → card → board; nested whiteboards; journal + boards; calm design; rapid weekly shipping; agent/MCP features in 2026. r/Heptabase is unusually positive for a paid PKM app.

**Hate**
- Price (no free tier; students ask for a cheaper plan); AI credits on top.
- Export limited: visual relationships lost; Markdown export of a zip only.
- Not local files, cloud on AWS US, no E2E, no self-host.
- Performance with very large boards; Obsidian users miss plugins and local files.

## Gap vs UnboundSlate

| Capability | Heptabase | UnboundSlate | Note |
| --- | --- | --- | --- |
| Note placed on many boards by reference | ✅ | ✅ | Live notes on boards. |
| "On N boards" reverse index | ✅ | ✗ | Cheap to add. |
| Nested whiteboards + preview | ✅ | ◐ | Boards link to pages; no sub-board preview. |
| Mind map layouts | ✅ | ✅ | Tab/Enter mind map. |
| PDF highlights → cards on board (drag) | ✅ | ◐ | Highlights extracted to Markdown; not draggable to the board. |
| Web cards, YouTube transcript cards | ✅ | ✗ | |
| Audio/video transcription | ✅ | ◐ | Recording with timestamps; no transcription. |
| Journal | ✅ | ◐ | Today/My Day. |
| Tag databases (typed props, table/kanban) | ✅ | ✅ | Ours have more views, formulas, rollups. |
| Zotero | ◐ | ✗ | |
| AI chat with board/PDF context | ✅ | ✗ | Via external agents only. |
| AI Tutor / Skills / Space Instructions | ✅ | ◐ | `get_schema` gives agents conventions; no skills/instructions note. |
| MCP edits whiteboards | ✅ | ✅ | `edit_canvas` + topology, dry run, undo. |
| MCP citations to paragraphs | ✅ | ◐ | Block ids exist; search results don't return paragraph citations. |
| CLI | ✅ | ✅ | |
| Plain files, E2E sync | ✗ | ✅ | |
| Facilitation (timer, voting, private mode) | ✗ | ✅ | |
| Mobile | ✅ | ✗ | |
| Real-time collaboration | ◐ | ✗ | |

## AI-native 10× ideas

1. **"Explain this board" with citations:** agent reads `get_canvas_topology`, answers with references to card ids and PDF highlight anchors; clicking a citation flies the canvas camera to the element.
2. **Highlight-to-board agent:** "turn my highlights from this PDF into a board grouped by argument" — creates cards from `get_pdf_highlights`, clusters by embedding, frames per cluster, dry run as ghost layout.
3. **Space Instructions as a note:** a `.unboundslate/agent-instructions.md` (or `type: instructions` note per client) that `get_schema`/`get_vault_overview` return to every agent — Heptabase's Space Instructions, but versioned in the vault.
4. **Skills as templates:** "Break down book" style skills as `type: template` notes with agent steps; `create_from_template` already exists.
5. **Tutor mode on our PDFs:** quiz generation from highlights, answers stored as notes with spaced-repetition dates (fills our flashcard gap too).

## Sources

- Product and pricing: https://heptabase.com · https://heptabase.com/pricing
- Changelog: https://wiki.heptabase.com/changelog
- Reviews: https://aisotools.com/blog/heptabase-review-2026 · https://dev.to/pickuma/heptabase-review-visual-note-taking-for-thinking-through-problems-5daa · https://toolguide.io/en/tool/heptabase/ · https://www.g2.com/products/heptabase · https://producthunt.com/products/heptabase/reviews · https://toolfinder.com/alternatives/heptabase
- Forum: https://outlinersoftware.com/topics/viewt/10244 (export discussion)
- YouTube:
  - "Heptabase Fundamentals 101: Sense-making with whiteboards" — https://www.youtube.com/watch?v=HgvR2QkfwG0
  - "Heptabase Fundamentals 102: Organizing topics with nested whiteboards and tab groups" — https://www.youtube.com/watch?v=zlGRxZHlDgM
  - "Heptabase for Teaching - Lesson Plans" — https://www.youtube.com/watch?v=hxfbdgBQqtE
  - "Heptabase vs. Obsidian e os links entre Cards" (PT) — https://www.youtube.com/watch?v=HmXxaYjolW0
  - "Heptabase 功能圖解教學篇" (ZH) — https://www.youtube.com/watch?v=ynTxP4iFt-s
