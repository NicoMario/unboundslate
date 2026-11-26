# Craft: teardown

Studied: craft.do product pages, pricing (read 26 Nov 2026), the "What's new" blog (15 release posts Dec 2025 – Oct 2026), the support centre (offline, External Locations, On-Device Folders), the MCP v2 announcement, and `lukilabs/craft-agents-oss` (Apache-2.0, the team's internal agent tool built on the Claude Agent SDK). Craft Docs itself is **closed source**; nothing to read or copy.

> **License.** Craft Docs: proprietary. Craft Agents OSS: **Apache-2.0** (compatible with AGPLv3 inbound, but it is an agent workbench, not a notes engine). We learn from product design only.

## Summary

Craft is the **most beautiful native document app on Apple platforms** (Swift/AppKit/UIKit, plus web, Windows and an Android beta wrapper). Its unit is the **block**, and any block can become a **page** (a "card" that opens in place), so documents nest naturally. Around the editor: Daily Notes with a calendar, Tasks (Inbox/Today/Upcoming/Logbook), Collections (lightweight databases inside documents, with Kanban since 3.4 and Gallery since 3.3.9), Whiteboards (1.0 in Nov 2025, new engine), beautiful sharing/publishing (custom domains, password, expiry), and the Craft Assistant (AI) with workspace-wide chat, BYOK (OpenAI/Anthropic, local and Apple Foundation Models on device) and **MCP + API for the whole space**.

Craft's bet: polish, typography and speed over power-user complexity. Its AI bet since late 2025: "your content should flow inside and outside Craft" — full-space MCP so Claude/ChatGPT can read and write the workspace, MCP v2 with 85.9% fewer tokens in the tool interface.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Editor | Blocks → pages | Every block can turn into a sub-page/card; styles (page, card, block), toggles, focus/decorations, backdrops, cover images (Unsplash), "washi tape" decorations, colours (custom, 3.6), inline tags (3.6), Mermaid and upgraded math (3.4), tables with quick actions (3.5.2), code, images, files, OCR on images (3.3.5). |
| | Links | Block links, page links, backlinks, link previews. |
| Organisation | Spaces and folders | Personal and shared spaces (Plus: 10 personal spaces since 3.7), folders with icons/colours, sidebar customisation (3.4.2), All Docs/Tasks/Calendar/Folder views with Waterfall layout (3.3.7), tabs on Windows (3.3.7). |
| Daily notes | Calendar + journal | Daily Note per day, templates (3.5.4), export by date range (3.6), Today widget with overdue tasks. |
| Tasks | Task system | Tasks in any doc, Inbox/Today/Upcoming/Logbook, dates and reminders (redesigned 3.4.2), flexible date search (3.5.2), major Tasks update (3.5.0). |
| Collections | Databases-lite | Collections inside documents with properties, table/list/Kanban (3.4)/Gallery (3.3.9) views; quality-of-life rework 3.4.3. No formulas or rollups. |
| Whiteboards | Canvas | Whiteboard 1.0 (27 Nov 2025): new engine, offline, stability; documents and blocks on the board; MCP exposes whiteboard element commands. |
| Capture | Quick Entry | Mac Quick Entry window (3.5.4, smarter in 3.6), share extensions, Email to Craft, Web Clipper, widgets, Shortcuts actions (3.7). |
| Sharing | Publishing | Share links as polished web pages; Plus adds password, email-restricted access, expiry, disable comments; comments on shared docs; real-time collaboration in shared spaces. |
| AI | Craft Assistant | Space-wide chat with local chat history and threads (3.3.0), can edit documents, create and organise content and work in the background (3.3.10), personalisation, on-device Apple Foundation Models (free, offline), BYOK (ChatGPT OAuth or OpenAI key, Anthropic key, local models) (3.4.4). AI sessions metered per plan. |
| Agents | API + MCP | Full-space MCP and API (3.3.3, Dec 2025): search, read, create, update, delete documents, daily notes, tasks, collections (schema, items, views), whiteboard elements. MCP v2 (3.4.4): unified search, styling, doc-link recognition, 85.9% fewer tool-interface tokens. |
| Storage | Local options | Offline mode on all plans (web offline 3.3.9); **External Locations** store docs as files in iCloud Drive/Working Copy/local folders (single device, no collaboration); On-Device Folders keep assets offline. |
| Import / export | | Import Evernote, Notion, Google Docs (3.3.10), Markdown; export PDF, Markdown, Word, PNG, TextBundle (Plus). |
| Platforms | | macOS, iOS, iPadOS, visionOS (native), Web, Windows, Android beta (web app as APK). |

### Changelog, last 12 months

3.3.0 (27 Nov 2025) whiteboards 1.0, space-wide assistant, API/MCP, Android beta · 3.3.3 (8 Dec) full-space MCP & API · 3.3.5 (15 Dec) OCR, web offline beta · 3.3.7 (28 Jan 2026) Windows tabs, Waterfall view, Craft Agents (open-sourced internal tool) · 3.3.9 (17 Feb) Gallery view, offline mode · 3.3.10 (9 Mar) assistant edits/organises in background, Evernote/Notion/Google Docs import · 3.4 (13 Apr) Kanban for Collections, Mermaid, math · 3.4.2 (4 May) reminders, sidebar · 3.4.3 (19 May) Collections, web/Windows rework · 3.4.4 (5 Jun) BYOK, Apple Foundation Models, MCP v2 · 3.5.0 (7 Jul) Tasks overhaul, performance, Windows · 3.5.2 (21 Jul) tags, table actions · 3.5.4 (10 Aug) Mac Quick Entry, Daily Notes templates · 3.6.0 (1 Sep) inline tags, custom colours, daily-note export · 3.6.5 (15 Sep) OS 27 · 3.7.0 (11 Oct) Shortcuts, widgets, localisation, Plus to 10 spaces.

### Pricing (craft.do/pricing, 26 Nov 2026; prices vary by country)

| Plan | Price | Limits |
| --- | --- | --- |
| Free | €0 | 1,500 blocks, 1 GB, 25 MB uploads, 7-day history, ~20 lifetime AI sessions |
| Plus | €8/month monthly, €4.80/month yearly | Unlimited, 10 personal spaces, 30-day history, ~250–500 AI sessions/yr, TextBundle export, publishing controls |
| Family | €9/month | Up to 6 members, 5 shared spaces |
| Team | €5/member/month (min. 3) | 25 shared spaces, ~1,500–3,000 AI sessions/yr |
| Enterprise | Custom | SSO, unlimited history |
| Education | Free with school email | |

### Roadmap

No public roadmap; Summer Survey (2026) and frequent sales. Direction: Windows/Web parity, Android native, more assistant autonomy, Collections and Tasks depth.

## Distinctive idea worth stealing

**Blocks that open as pages in place ("cards").** A paragraph can be promoted to a sub-page that appears as a card in its parent and opens as a full page, so hierarchy is created while writing instead of in a sidebar. For us: a "promote block to note" command that moves a block (and its children) into a new Markdown note and leaves an embed `![[New note]]` in place — the round trip stays plain Markdown, and it is a perfect single agent tool (`extract_to_note` with dry run).

Second: **cheap, offline AI via OS models** (Apple Foundation Models, no credits, offline) for small tasks (titles, summaries, tags), with cloud/BYOK only for heavy work. We can do the same on macOS 26+ from Rust/Swift bridge.

## Keyboard-first aspects

Strong but not power-user: `⌘K` search/command, slash menu, Markdown shortcuts, `⌘↵` to open a card, `⌘[`/`⌘]` navigation, Quick Entry hotkey on Mac (3.5.4), Shortcuts app actions (3.7), iPad hardware keyboard support. No Vim mode, no full keyboard control of collections/whiteboards, no custom keymaps.

## AI features (summary)

Assistant: chat over the whole space, edits and creates content, background tasks, personal instructions, model choice (Craft AI credits, Apple on-device, BYOK OpenAI/Anthropic, local models). Agents: full-space API and MCP with token-lean v2. Not documented: per-agent permissions/scopes, preview/dry run of AI edits, audit log; undo relies on version history (30 days Plus).

## Sync / collaboration architecture (closed source, from docs)

- Cloud-first account sync with sub-second realtime collaboration in shared spaces; all documents of a space cached on device for offline; assets downloaded on open unless On-Device Folders.
- External Locations: documents as files in a file provider (iCloud Drive, Working Copy …), single-device, no collaboration — Craft's answer to "local files" is an escape hatch, not the main path.
- No E2E encryption documented.

## What users love / hate

**Love**
- Design, typography, native feel and speed on Mac/iPad; best-looking shared pages; Daily Notes + Tasks in one place; reasonable price; the assistant and MCP.

**Hate**
- No native Android (most consistent complaint), Windows/Web lagging behind Apple apps.
- Markdown export loses Craft structure (grouping, card nesting, links) — "confusing decisions about export".
- Collections too weak for Notion users (no formulas/relations); whiteboard sync problems reported in comments.
- Account required even when iCloud would do; slow update cadence and support complaints in some reviews; free tier block limit.

## Gap vs UnboundSlate

| Capability | Craft | UnboundSlate | Note |
| --- | --- | --- | --- |
| Native macOS feel and typography | ✅ | ◐ | Tauri/WebKit; design v3 ongoing. |
| Block → sub-page in place | ✅ | ✗ | Transclusion exists; no promote-to-note command. |
| Daily notes with templates | ✅ | ◐ | Today/My Day + templates; no daily-note flow. |
| Tasks Inbox/Today/Upcoming | ✅ | ✅ | Plus Kanban, Gantt, recurrence, smart schedule. |
| Collections (DB) | ◐ | ✅ | Ours have formulas, rollups, relations, timeline. |
| Whiteboard | ✅ | ✅ | Ours far richer (Mural parity). |
| Beautiful web publishing | ✅ | ✗ | |
| Real-time shared spaces | ✅ | ✗ | |
| Comments | ✅ | ✗ | |
| Version history | ✅ | ✗ | |
| In-app AI assistant | ✅ | ✗ | |
| On-device LLM (Apple Foundation Models) | ✅ | ✗ | We have on-device embeddings + OCR only. |
| MCP / API | ✅ | ✅ | Ours: local, dry run, audit, undo, scopes. |
| Quick Entry / global capture | ✅ | ✅ | ⌥Space natural language. |
| Web clipper, Email to app | ✅ | ✗ | |
| OCR on images | ✅ | ✅ | |
| Plain Markdown storage | ◐ (External Locations, lossy) | ✅ | |
| Mobile/iPad | ✅ | ✗ | |
| PDF annotation | ✗ | ✅ | |
| Graph/backlinks/unlinked mentions | ◐ | ✅ | |

## AI-native 10× ideas

1. **Tiered model routing:** small edits (titles, tags, summaries, `status` suggestions) on the on-device model; agent work through MCP clients; the audit log records which model made each change.
2. **"Promote to note" + "split this note" agent tools** with dry run: agents refactor long notes into a hierarchy, leaving embeds; one undo.
3. **Token-lean MCP:** Craft cut its tool interface by 85.9%. Measure our MCP tool schema size and offer a compact profile (fewer, composable tools; references instead of bodies) — cheaper and faster agents.
4. **Publishing as an agent action:** `publish_note` producing a static HTML page from Markdown (local export first, hosting optional), with a preview diff — closes a Craft strength without a cloud.
5. **Daily note as the agent's inbox:** agents append "what I did" summaries to today's note (journaled), so the human sees agent work where they already look.

## Sources

- Product and pricing: https://www.craft.do · https://www.craft.do/pricing · https://www.craft.do/compare
- What's new: https://www.craft.do/blog/category/whats-new · https://www-staff.craft.do/blog/craft-update-3-3-0 · https://www-staff.craft.do/blog/craft-update-3-3-3 · https://www.craft.do/blog/craft-update-3-3-7 · https://www.craft.do/blog/craft-update-3-3-10 · https://www.craft.do/blog/craft-update-3-4 · https://www.craft.do/blog/craft-update-3-4-4 · https://www.craft.do/blog/craft-update-3-5-4 · https://www.craft.do/blog/craft-update-3-6-0 · https://www.craft.do/blog/craft-update-3-7-0 · https://www.craft.do/blog/your-content-is-yours
- Support: https://support.craft.do/en/introduction/offline · https://support.craft.do/en/account-and-subscription/storage-and-recovery/external-locations.md · https://support.craft.do/en/account-and-subscription/storage-and-recovery/on-device-folders
- Craft Agents OSS: https://github.com/lukilabs/craft-agents-oss · https://agents.craft.do
- MCP listing: https://docs.composio.dev/toolkits/craft_mcp
- Reviews: https://www.techrepublic.com/article/craft-review/ · https://blog.saner.ai/craft-review/ · https://justuseapp.com/en/app/1487937127/craft-docs-and-notes-editor/reviews · https://club.macstories.net/posts/app-debuts-261 · https://9to5mac.com/2025/12/10/craft-docs-the-digital-home-where-your-notes-finally-work-for-you-sponsored/
- YouTube:
  - "How to Use Craft App: The Ultimate Beginner's Guide (2026)" — https://www.youtube.com/watch?v=k3kNZzcmqb8
  - "Craft App Review: I Wanted to Love This… But Here's the Truth" — https://www.youtube.com/watch?v=ti1cO5_N4fo
  - "Craft App Review: The Best Notion Alternative?" — https://www.youtube.com/watch?v=RKPGYL0Lv6U
  - "Craft: The Best Docs and Notes App for Mac?" — https://www.youtube.com/watch?v=V3mvhA2SuaY
  - "Craft Docs - An extended introduction and examples of how to use it" — https://www.youtube.com/watch?v=m6UNGmX1fo8
