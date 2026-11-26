# Teardown: Notion (state November 2026)

Research for UnboundSlate, written 2026-11-26. It covers Notion (docs, wikis, databases), Notion AI and Agents (3.0 → the "Agents, rebuilt" release of 2026-10-19), Notion Calendar, Notion Mail, Sites, Forms, the Developer Platform and offline mode. The release dates come from notion.com/releases, read page by page on 2026-11-26.

Legend for the gap table: ✅ UnboundSlate has it (built and tested per [parity.md](../parity.md)) · ◐ partly · ✗ missing.

## Summary

Notion is a **block editor on top of a relational database**. Every paragraph, heading and image is a block with an id, and every page is a block that can hold blocks. A database is a collection of pages with typed properties, and views are saved queries over it. This one data model gives Notion its "LEGO" appeal: wiki, task tracker, CRM, habit tracker, website and form are all pages and databases. Since 2025 Notion has rebuilt itself around **AI agents**. Notion 3.0 (September 2025) turned Notion AI into an agent that works across many pages. Custom Agents (3.3, February 2026) run on triggers and schedules. The Developer Platform (3.5, May 2026) added Workers, a CLI, webhooks and database sync. External Agents (3.6, July 2026) brought Claude and Cursor inside Notion. Skills (3.7, September 2026) can be exported to Claude Code, Codex and Cursor. MCP with 150+ tools arrived in 3.8 (October 2026), and on 2026-10-19 agents gained their own computer and browser, 24-hour tasks, the model router **Auto** and one credit system for all AI.

Its weaknesses are structural: it is **cloud-first**. Offline mode only arrived in August 2025 (2.53), it is per page and per device, and only the first 50 rows of a database download. Large databases and dashboards with many linked views are slow (Notion's own help page on database performance; a 250,000-row cap per database). Export to Markdown + CSV loses formulas, relations and views, and full-workspace exports fail on big accounts (HN). AI is a moving pricing target: an add-on until 2025, bundled into Business in May 2025, credits for Custom Agents from 4 May 2026, and one credit system from October 2026.

**What this means for UnboundSlate:** Notion's ideas (blocks with ids, databases where rows are pages, views, formulas, buttons and automations, agents with skills) carry over well to open files. Its cloud dependency, slowness at scale, lossy export and metered AI are exactly what a local-first app with an MCP server can beat. The gaps to close are inline database creation, the long tail of block types, synced blocks, a full formula language, automations on databases, forms, and a shareable/published view.

## Feature inventory

### Epic A: Editor and blocks

| Feature | Detail |
| --- | --- |
| Basic blocks | Text, Heading 1–3 plus **H4** (3.4, March 2026), bulleted list, numbered list, to-do, toggle list, toggle headings (H1–H4), quote, divider, callout (icon and color), code (about 70 languages, captions, wrap, Mermaid preview), equation (KaTeX block and inline), page (sub-page), link to page, table of contents, breadcrumb, button, synced block, columns (2–5, resizable), simple table (header row/column, **merged cells** since 2026-05-26), tabs block (`/tabs`, 3.4, March 2026). |
| Media blocks | Image, video, audio, file, PDF (viewer), bookmark (web preview), web embed (iframe) and **HTML block** (3.6, July 2026). |
| Embeds | About 50 first-party embed types and link previews (Google Drive, Figma, GitHub, Jira, Loom, Miro, Typeform, Twitter/X, Maps, CodePen, Whimsical, Abstract, Framer, Pitch, Replit, GitHub Gist, Slack…). Link mentions turn a pasted URL into a live chip, a preview or an embed (the "Paste as…" menu). |
| Database blocks | Inline database, full-page database, linked view of a database (`/linked`), and every view type as a block. |
| Mentions | `@` for a person, page, date ("@today", "@next friday" with reminders), and a reminder (`@remind tomorrow 9am`). |
| Synced blocks | Copy a block and "Paste and sync": every copy edits the same original across pages, with a "Synced from X / Editing in N other pages" outline. Unsync turns a copy into plain blocks. Synced *databases* were "reintroduced" in 3.8 (October 2026). |
| Block operations | Drag handle (⋮⋮), `/turn into`, color/background, duplicate (⌘D), move to (⌘⇧P), copy link to block (block anchors `#blockid`), comment, "Ask AI", and block-level history. |
| Columns | Drag a block beside another to create columns; the width is set by dragging the divider. |
| Page features | Icon (emoji, custom image, Notion icons), cover (galleries, Unsplash, museum collections from 2026-04-09), full width, small text, three fonts (Default, Serif, Mono), lock page, page history (7 days on Free, 30 on Plus, 90 on Business, unlimited on Enterprise), page analytics, "Present" (fullscreen slide mode with dividers as slide breaks, 2026-03-02), page archive (2026-03-27: hidden from search, sidebar and views). |
| Comments | Inline comments on text, page-level discussions, @mentions, resolve, suggested edits (track changes, Business+), and a consolidated comment view with a grouped inbox (2025-11-14). Mute replies (2026-04-08). |
| Templates in the editor | Template button (legacy, replaced by buttons) and database templates (see Epic B). |

### Epic B: Databases

| Feature | Detail |
| --- | --- |
| Property types | Title, text, number (formats including currency, percent, a bar or ring as progress), select, multi-select, status (to-do/in-progress/complete groups), date (range, time, reminders, time zone), person, files & media, checkbox, URL, email, phone, formula, relation, rollup, created time, created by, last edited time, last edited by, button, ID (unique auto-increment with prefix), place (for the map view), and AI autofill properties (summary, key info, translation, custom prompt). |
| Relations | One-way or two-way, within the same database (self-relation), limits on related pages per relation, and showing as a page list or chips. |
| Rollups | Show original, count all/values/unique/empty/not empty/percent, sum, average, median, min, max, range, earliest/latest date, date range, checked/unchecked/percent. Number formats (currency, percent, decimals) for rollups since 2026-04-27. |
| Sub-items | A database setting that adds "Parent item / Sub-items" self-relations, shows nested rows in table and list views with a toggle, and filters to the "Show as sub-items / flattened list" options. |
| Dependencies | "Blocked by / Blocking" self-relations. The timeline draws arrows between them and can shift dependent items automatically when a date moves ("Automatically shift dates" vs "Ignore"). |
| Database templates | Several page templates per database (with properties preset and blocks), a default template per view, recurring templates (daily, weekly, monthly, yearly, custom: creates a page on schedule), and templates with `@today`, "@me" (the creator) and relative dates. |
| Layouts for database pages | (2024) Page layout builder: a header with chosen properties pinned, a property panel on the right side, property groups, tabs inside the page (for related views), and "hide when empty". Applies to every page in the database. |
| Database locks | Lock the schema/views, and "can create pages" permission (2026-03-05) that lets someone add rows without seeing others. Column permissions (3.8). |
| Data sources (2025) | One database can hold several **data sources** (API 2025-09-03): a "Projects" database with "Tasks" and "Bugs" sources under one container. Linked views can mix sources. |
| Database sync (3.5, May 2026) | Sync external data into a database (Developer Platform: Workers pull from APIs on a schedule). Earlier "Synced databases" mirrored GitHub, Jira, Asana and GitLab issues as read-only rows. |
| Import | CSV, Excel, Google Sheets, Trello, Asana, Confluence, Jira, Monday, Evernote, Quip, Dropbox Paper, Word, HTML, Markdown. |
| Limits | 250,000 rows recommended maximum per database; performance guidance for heavy formulas and rollups. |

### Epic C: Views

| View | Detail |
| --- | --- |
| Table | Column widths, wrap, freeze first column, calculations footer (count, sum, average, percent…), grouping, sub-groups, row height. |
| Board | Group by select/status/person/relation/checkbox…, sub-grouping (swimlanes), card preview (cover, page content or file), card size, colored columns, hidden groups, count per group. |
| Timeline | Gantt: start/end, table pane on the left, zoom (hours → years), dependency arrows, "Show timeline by" date, grouping. |
| Calendar | Month and week view (2024), show the calendar by a date property, drag between days, "Open in Notion Calendar". |
| Gallery | Card preview (cover, content, file), card size, fit image. |
| List | Minimal rows with properties on the right. |
| Chart (2024) | Vertical bar, horizontal bar, line, donut. Group by, value aggregation, color, cumulative, data labels, legend, axes. It shows up in dashboards. |
| Feed (2024) | A social-style stream of full pages (author, date, content preview, comments) for updates or a blog. |
| Map (2025) | Rows with a "Place" property on a map with pins. |
| Form (October 2024) | A form view whose answers become rows. Question types follow property types, with conditional logic, anonymous answers, sharing by link, a custom thank-you message, and Slack notifications. The AI agent builds forms from a request (2025-12-03). |
| Dashboard (2026-03-10, 3.4) | A view that combines several views, KPI tiles and key properties of one or more databases on a grid. |
| View features | Filters (AND/OR groups, nested up to three levels, relative dates, "Me"), sorts, group, property visibility per view, "Load limit" (10/25/50/100), view tabs as text, icon or both, visible only to you (2026-04-10), a personal vs shared view, view-level lock, "Copy link to view", linked view with its own filters. |

### Epic D: Formulas 2.0

Introduced in September 2023, with a new language, a multi-line editor, inline errors and an autocomplete with docs. The output can be text, number, date, boolean, **page, person or list** (rich data types), not only primitives.

| Group | Functions and syntax |
| --- | --- |
| Syntax | `prop("Name")` or the property chip, dot notation (`prop("Tasks").map(current.prop("Done"))`), `let(x, value, expr)`, `lets(a, 1, b, 2, expr)`, `current` and `index` inside list functions, comments `/* */`, multi-line with Shift+Enter, `if(c, a, b)`, `ifs(c1, a, c2, b, else)`, ternary `c ? a : b`, operators `+ - * / % ^`, `== != > < >= <=`, `and or not` (also `&& || !`). |
| Text | `concat`, `join`, `length`, `substring`, `slice`, `contains`, `test` (regex), `match`, `replace`, `replaceAll`, `lower`, `upper`, `repeat`, `padStart`, `padEnd`, `trim`, `split`, `link(label, url)`, `style(text, "b", "i", "u", "c", "red", "blue_background"…)`, `unstyle`, `format`, `toNumber`. |
| Number | `add`, `subtract`, `multiply`, `divide`, `pow`, `mod`, `abs`, `round`, `ceil`, `floor`, `sqrt`, `cbrt`, `exp`, `ln`, `log10`, `log2`, `sign`, `pi`, `e`, `min`, `max`, `sum`, `mean`, `median`, `toNumber`, and `format` for number-to-text formatting. |
| Date | `now()`, `today()`, `minute`, `hour`, `day` (weekday), `date`, `week`, `month`, `year`, `dateAdd`, `dateSubtract`, `dateBetween`, `dateRange`, `dateStart`, `dateEnd`, `timestamp`, `fromTimestamp`, `formatDate(date, "YYYY-MM-DD")`, `parseDate` (ISO 8601). |
| Lists | `at`, `first`, `last`, `slice`, `concat`, `sort`, `reverse`, `join`, `includes`, `find`, `findIndex`, `filter`, `some`, `every`, `map`, `flat`, `unique`, `length`, `count`, `sum`/`min`/`max`/`mean`/`median` over lists. |
| People / pages | `name`, `email`, `id()`, relations as lists of pages (`prop("Project").first().prop("Owner")`), `prop("Created by")`. |
| Rollups in formulas | A rollup can be written as a formula (`prop("Tasks").filter(current.prop("Status") == "Done").length()`), so formulas replace many rollups and can go through two relations. |
| Formula automations | Formulas are used in database automations and buttons ("set property to formula"), with `formatDate` and `substring` for titles, and `map` for assignment (YouTube examples below). |

### Epic E: Buttons and automations

| Feature | Detail |
| --- | --- |
| Buttons (2023) | A block or a database property. Actions: insert blocks, add a page to a database (with properties), edit pages in a database (filtered), open a page, show a confirmation, send a Slack message, send mail (Gmail via Notion Mail), send a webhook, define variables, and run a Custom Agent (2026). |
| Database automations | Triggers: page added, property edited (any or a specific one, with conditions), recurring schedule (every day/week/month at a time), and webhook received (3.5). Actions: edit property (with formulas), add a page to another database, edit pages in another database, send a notification, send a Slack message, send mail, send a webhook, define variables, and call a Custom Agent. Paid plans; Free can only create Slack notification automations. |
| Automation details | Variables (`Trigger page`, `Now`, `Me`), formulas as values, multi-step actions, and a per-database automation list with on/off and an activity log. Third-party: Zapier, Make, n8n through the API and webhooks. |
| Workers (3.5, May 2026) | A hosted runtime for custom code (TypeScript) that agents and automations call as tools, with a CLI, a Developer Portal (2026-08-19, in the sidebar), sharing across a team (2026-07-09), and Notion credits from 2026-08-11. |

### Epic F: Notion AI and Agents

| Feature | Detail | Date |
| --- | --- | --- |
| Notion Agent (3.0) | The personal agent: multi-step work across pages and databases, creating and editing pages, building databases with properties and views, up to 20 minutes of autonomous work in 3.0. Has a memory/"instructions" page and a personalized name and face. | 2025-09-18 |
| Q&A / Ask | Chat over the workspace with citations. Web search. Research mode (deep research report with sources, 2025). Attach files and PDFs. CSVs up to 1,000 rows (2025-11-10). | 2023–2025 |
| Enterprise search & connectors | AI connectors: Slack, Google Drive, Gmail, GitHub, Jira, Linear, Microsoft Teams, SharePoint, OneDrive, Outlook (3.6), Box and Salesforce (2026-03), Asana (2026-02), and more. Results respect the source's permissions. | 2024–2026 |
| AI Meeting Notes | `/meet` or the Meetings tab (3.1): records system audio and microphone (no bot), live transcript, summary, action items, custom instructions (2026-03-18), consent controls (2026-03-12), speaker labels (3.6), mobile (3.2), and it triggers Custom Agents when done (2026-07-31). | 2025-05 onward |
| AI autofill | Database AI properties (summary, keywords, translation, custom prompt) that update when the page changes. AI Autofill in databases was reworked in 3.4 part 2 (2026-04-14). | 2023, 2026 |
| Inline AI | Space on an empty line or ⌘J: write, continue, summarize, translate, change tone, fix grammar, explain, "make a table". AI image generation and editing (2026-03-09). Agents can **suggest edits** that you approve one by one (2026-08-28). | 2023–2026 |
| Custom Agents (3.3) | Team agents with instructions, access to chosen pages and databases, triggers (schedule, database change, Slack message, email, meeting end), tools (MCP, Workers), sub-agents (3.7), audit logs (3.6), admin controls (credit limits, creator permissions, 2026-05-05), a directory (2026-05-06), sharing through the Share menu (2026-08-07), and private Slack channels (2026-05-01). Free to try until 2026-05-03, Notion credits from 2026-05-04. | 2026-02-24 |
| Plan Mode | The agent asks clarifying questions and writes a plan before large changes. | 2026-05-07 |
| Skills (3.4 → 3.7) | Reusable instructions ("custom skills", 2026-03-20), a shared skills library run with `/`, exportable to Claude Code, Codex and Cursor (3.7), and a Skills API (3.8). | 2026 |
| Model choice | Pick from GPT-5.x, Claude (Opus 4.6/4.7, Opus 5.5), Gemini 3 Pro, MiniMax M2.5 and others. A scorecard for speed, intelligence and cost, effort settings (2026-08-14), admin allow-lists (2026-09-09), and **Auto**, a router about 90% cheaper on average (2026-10-19). | 2025–2026 |
| External Agents (3.6) | Claude and Cursor agents run inside Notion as workspace members. | 2026-07-01 |
| Notion MCP | A hosted MCP server (2025) for external agents (Claude, ChatGPT, Cursor), overhauled in October 2026 as a "shared brain": memory sync, with skills via MCP "coming soon". Notion Agents can use 150+ tools through MCP (3.8). | 2025–2026 |
| Agents, rebuilt | Agents get their own computer and browser, work up to 24 hours, a "Review for me" mode with safety checks, smarter context, BYO AI (connect ChatGPT Plus/Pro/Go), BYOK in private alpha for Enterprise, one credit system, and an AI Command Center (coming soon: usage by person and agent, limits, alerts, model allow-lists). | 2026-10-19 |
| Mobile agents | A Notion Agents iOS app (2026-07-08), voice input on desktop (2026-04-06), and shared AI chats as a link (2026-04-07). | 2026 |

### Epic G: Calendar, Mail, Sites, Forms and other apps

| Product | Detail |
| --- | --- |
| Notion Calendar (formerly Cron, 2024) | Google Calendar (and iCloud from 2025) accounts, time zones, keyboard-first UI (⌘K, `T` today, `C` create), scheduling links and availability sharing, a menu bar app, joining meetings, database dates shown on the calendar, and linking pages to events. Agents get calendar tools (2026-07-16: view schedules, join calls, send invites, find times). "Mail & Calendar" settings tab (2026-04-17). |
| Notion Mail (2025) | A Gmail client with AI auto-labels ("views" defined by a prompt), AI drafts, snippets, scheduling, keyboard shortcuts, and on iOS from August 2025. |
| Notion Sites (2024) | Publish any page as a website: a custom domain (paid add-on), SEO settings, favicon, Google Analytics, navigation header, theme, "duplicate as template" allowed or not, a link expiry, and search engine indexing. |
| Forms | See Views: Form. Public by link, answers as rows, automations on new answers. |
| Templates gallery / Marketplace | Thousands of templates (free and paid), creator profiles, and Marketplace in more languages (2025-07-22). "Duplicate" copies a template into the workspace. |
| Notion Faces | Avatar maker (2025). |
| People Directory (3.2) | A pre-built database of everyone in the workspace, imported from HR systems. |
| Library (2026-02-18) | Teamspaces, recents, favorites and shared pages as a full-page view. |
| Integrations | Jira (improved in 3.2), GitHub, Slack, Microsoft Teams notifications (3.8), Microsoft file support (3.6), and the public REST API with a Markdown Content API (3.4). |

### Epic H: Workspace, sharing, offline, admin

| Feature | Detail |
| --- | --- |
| Sidebar | Teamspaces, Private, Shared, Favorites, Recents, a redesigned opt-in sidebar (3.4), breadcrumb hover showing sibling pages (2026-04-24), high-contrast mode (2026-07-30). |
| Permissions | Full access, can edit, can edit content, can comment, can view, "can create pages" (2026), page-level inheritance with restriction, guests, public links with expiry, and column permissions (3.8). |
| Version history | Page history with restore, upgraded in 3.8. Workspace audit logs (Enterprise). |
| Offline (2.53, 2025-08-19) | Per page "Available offline" on desktop and mobile. Search lists offline pages first. Settings → Offline lists downloaded pages. Business/Enterprise also download recent and favorite pages automatically. **Only the first 50 database rows** download, sub-pages must be marked one by one, embeds, forms and buttons don't work, sharing can't change, text merges automatically and non-text changes can need manual review. Device-specific. |
| Export | Page or workspace as Markdown & CSV, HTML or PDF (PDF of a whole workspace on Business+). Databases as CSV (one per view, `_all.csv`). Formulas and rollups arrive as values; relations as page titles. |
| Admin | SAML SSO, SCIM, workspace analytics, data residency (EU/US), audit logs, HIPAA (Enterprise), AI data controls (no training on customer data). |

### Epic I: Pricing (November 2026)

| Plan | Price | Notable limits |
| --- | --- | --- |
| Free | $0 | Unlimited blocks for one member, limited for 2+ members. 7-day page history. 10 guests. Limited AI trial. |
| Plus | $10 per seat/month annually ($12 monthly) | Unlimited blocks, 30-day history, 100 guests, simple automations. AI is a trial only. Cannot buy credits (per third-party reports). |
| Business | $20 per seat/month annually ($24 monthly) | Notion Agent, AI Meeting Notes, Enterprise Search, SAML SSO, private teamspaces, 90-day history, offline auto-download. Custom Agents on Notion credits ($10 per 1,000 credits per third-party breakdowns). |
| Enterprise | Custom | SCIM, audit log, advanced security, BYOK alpha, AI Command Center. |
| AI history | Notion AI was an $8–10/member add-on (2023–2025), bundled into Business/Enterprise in May 2025 (the Business price rose from $15 to $20), Custom Agents on credits from 2026-05-04, Workers on credits from 2026-08-11, and one credit system for all AI from 2026-10-19. |

Prices from notion.com/pricing as summarized by search results and third-party breakdowns (eesel, Breeze, gend.co), November 2026. Check the official page before quoting them.

### Keyboard shortcuts (macOS)

| Action | Shortcut |
| --- | --- |
| New page | ⌘N |
| Search / quick find | ⌘P or ⌘K |
| Toggle sidebar | ⌘\ |
| Back / forward | ⌘[ / ⌘] |
| Go to the parent page | ⌘⇧U |
| Dark mode | ⌘⇧L |
| Ask AI | ⌘J, or Space on an empty line |
| Copy link to current page | ⌘L |
| Select the current block | Esc |
| Move block up/down | ⌘⇧↑ / ⌘⇧↓ |
| Duplicate | ⌘D |
| Turn into / edit block | ⌘/ |
| Turn into text, H1, H2, H3, to-do, bullet, numbered, toggle, code, page | ⌘⌥0 … ⌘⌥9 |
| Indent / outdent | Tab / ⇧Tab |
| Open or toggle | ⌘⏎ (toggle open/closed, check a to-do) |
| Expand / collapse all toggles | ⌘⌥T |
| Comment | ⌘⇧M |
| Inline code / strikethrough / inline equation | ⌘E / ⌘⇧S (or ⌘⇧X) / ⌘⇧E |
| Last used text color | ⌘⇧H |
| Link | ⌘K (with a selection) |
| Move to | ⌘⇧P |
| Delete block | Esc then ⌫ |
| Zoom | ⌘+ / ⌘- / ⌘0 |
| New Notion window | ⌘⇧N |

### Markdown and inline shortcuts

| You type | You get |
| --- | --- |
| `*`, `-` or `+` then space | Bulleted list |
| `1.`, `a.` or `i.` then space | Numbered list |
| `[]` then space | To-do |
| `>` then space | Toggle list |
| `"` then space | Quote |
| `#`, `##`, `###`, `####` then space | Heading 1–4 |
| `>#` … | Toggle heading |
| `---` | Divider |
| ```` ``` ```` | Code block |
| `$$` | Block equation; `$…$` inline equation |
| `**bold**`, `*italic*`, `~strike~`, `` `code` `` | Inline formatting |
| `@` | Mention a person, page, date or reminder |
| `[[` or `+` | Link to a page or create a sub-page |
| `:` + name | Emoji |
| `->`, `<-`, `<->`, `--`, `(c)` | Arrows, em dash, © |
| `/` | Slash menu |

### Slash menu (grouped)

- **Basic blocks:** Text, Page, To-do list, Heading 1–4, Table, Bulleted list, Numbered list, Toggle list, Quote, Divider, Link to page, Callout, Tabs.
- **Database:** Table view, Board view, Gallery view, List view, Calendar view, Timeline view, Chart view, Feed view, Map view, Form, Dashboard, Database – inline, Database – full page, Linked view of data source.
- **Media:** Image, Video, Audio, Code, File, Web bookmark, PDF, HTML.
- **Embeds:** Embed, Google Drive, Figma, GitHub, Jira, Loom, Miro, Typeform, Maps, and about 40 more.
- **Advanced:** Table of contents, Block equation, Button, Breadcrumb, Synced block, Toggle heading 1–4, 2–5 columns, Mermaid code, Template button (legacy).
- **Inline:** Mention a person, Mention a page, Date or reminder, Emoji, Inline equation.
- **AI:** Ask AI, AI meeting notes (`/meet`), AI block, Translate, Summarize, Action items, and the workspace's **skills** (3.7: skills run with `/`).
- **Actions:** Turn into, Color, Duplicate, Delete, Move to, Comment.

## What users love

1. **Flexibility ("LEGO").** One tool for docs, wiki, CRM, projects and personal life. Templates make the start easy (TechRadar 2026, the G2 review summaries).
2. **Databases where rows are pages.** Structured properties above, free content below. Relations and rollups make "real apps" without code.
3. **The editor feel.** Slash menu, drag handles, Markdown shortcuts, a clean typographic look, and toggles that make long pages scannable.
4. **Views over one source of truth.** The same tasks as a board for the team, a calendar for the lead and a timeline for the project.
5. **Formulas 2.0.** Lists, `map`/`filter`, `let` and styled output. Thomas Frank's reference and the YouTube formula videos show a large power-user culture.
6. **AI inside the context.** Q&A over the workspace with citations, AI meeting notes without a bot, and agents that build databases from a prompt.
7. **Sharing and publishing.** One click to publish a page as a website or a form, with guests and public links.
8. **Templates and the creator economy.** Marketplace, a huge YouTube ecosystem, and certifications (Notion Academy).

## What users hate / limits

1. **Performance on large databases and dashboards.** Notion's own help page "Optimize database load times & performance" tells you to cut inline databases, rollups and visible properties. Users report slowdowns around 10,000 rows (Fabric blog, vendor-biased). The G2 discussion says page loads and search take longer in large workspaces. Notion admits that slowness was its top user feedback (blog "faster page load navigation"; 28% faster first render in 3.4 part 2).
2. **Offline is half done.** Six years without it, then per-page and per-device downloads, 50 rows per database, no embeds/forms/buttons, and manual review of non-text conflicts.
3. **Lock-in and export.** Markdown + CSV export loses relations, formulas, views, synced blocks and layouts, and maps poorly back into databases (HN). Big workspace exports fail ("export failed" on a roughly 40 GB account, HN "Notion is withholding my company data").
4. **AI pricing churn.** Add-on → bundled into Business → credits → a unified credit system in 18 months. Plus users lost access to the full AI. Credit costs for agents are hard to predict, which is why an "AI Command Center" with spending limits had to be added.
5. **Search.** Long the weakest part: weak ranking, slow on big workspaces, title vs content confusion. Better since AI search, which costs credits or needs Business.
6. **Mobile.** Slow start, offline gaps, and the editing of databases on a phone (improved with the 2026 mobile home).
7. **Complexity and "productivity porn".** Building systems instead of doing work, plus many concepts (data sources, linked views, layouts, templates, buttons, automations, agents, skills, workers).
8. **No real free-form or pen.** No canvas, no handwriting, no PDF annotation beyond comments, no whiteboard.
9. **Permissions are confusing.** Inheritance, "restricted" pages and guest access cause surprises, and agents add more questions about who can see what.
10. **Cloud-only data.** Everything lives on Notion's servers; there is no self-hosting and no end-to-end encryption, and BYOK is still an Enterprise alpha.
11. **Formula limits.** No cross-database query without a relation, no rollup of rollups beyond formula workarounds, no aggregation over the whole database inside a row, and a 250,000-row ceiling.
12. **Automation limits.** Triggers are per database, there is no "if/else" branching without formulas, Free gets Slack notifications only, and runs and errors are hard to debug.

## Design and interaction notes (what makes editing feel good)

- **One consistent block grammar.** Everything is a block with the same handle, the same `/` menu, the same "turn into" and the same color menu. Once learned, it works everywhere, including in database pages.
- **The slash menu filters as you type** (`/h2`, `/tog`, `/db`), remembers recent items, and shows a preview of the block on hover. Typing `/` mid-line also works.
- **Markdown shortcuts convert instantly and undo in one step.** ⌘Z after `# ` gives back the literal `#`, so the shortcut never traps you.
- **Hover affordances only.** The handle, "+ add block" and "Add icon / cover / comment" appear only on hover, so the page reads like a document while staying editable.
- **Drag and drop has clear targets.** A blue line shows where the block will land, dragging to the side makes columns, and dragging into a toggle nests.
- **Selection model.** Esc selects the block, the arrows move between blocks, and ⇧↑/↓ extends. Then ⌘D, ⌘/, colors or delete work on all of them.
- **Typography and calm.** A narrow column (full width optional), generous line height, subtle grays, and an emoji icon with a cover on every page give character without design work.
- **Databases feel like spreadsheets but open like pages.** Click a title to open the side peek / center peek / full page (a setting per view), and then edit the properties in a typed editor.
- **Properties that adapt.** Status groups, colored chips, person avatars, dates with natural language ("next friday"), and relations with search.
- **AI where the caret is.** Space on an empty line opens AI; the suggestion shows as a diff with Accept/Discard/Try again, and "suggest edits" mode for line-by-line review (2026).
- **What breaks the feel:** loading spinners on big pages, a lag between typing and showing on slow connections, the "Offline" banner, and databases that render rows in batches ("Load more").

## Gap vs UnboundSlate

Status from [parity.md](../parity.md), [knowledge.md](../knowledge.md), [databases.md](../databases.md), [import.md](../import.md) and [canvas.md](../canvas.md) as of 2026-11-26.

| Notion feature | UnboundSlate | Notes |
| --- | --- | --- |
| Slash menu, Markdown shortcuts, block handles | ✅ | `/` block menu, drag handle ⋮⋮, outline keys |
| Headings, lists, to-do, quote, divider, code, math, table | ✅ | Byte-exact Markdown round trip |
| Callouts and toggles | ✅ | Obsidian callouts, foldable as toggles |
| Toggle headings | ✗ | Headings do not fold |
| Columns | ✅ | Pandoc fenced divs, resizable |
| Tabs block | ✗ | Page has Page / Markdown / Canvas tabs, but no tabs block inside a page |
| Synced blocks (edit in place across pages) | ◐ | `![[Note#^id]]` live transclusion; editing inside the embed not documented |
| Block links / anchors | ✅ | `^block-id`, `[[Note#^id]]` |
| Embeds (Figma, YouTube, Loom, web bookmarks) | ✗ | Notes, PDFs, images, databases and boards embed; web embeds are missing (E2.4 web previews ✗) |
| Mentions of people and dates with reminders | ◐ | Wiki links and dates in properties, no `@date` reminders in text |
| Comments and suggested edits | ◐ | Canvas comments with threads; no inline comments in pages (E1.4 ✗) |
| Page history with restore | ✗ | Undo and trash only (E1.4) |
| Page icon, cover, fonts, full width, lock | ✗ | |
| Present mode | ◐ | Canvas frames as slides, not pages |
| Databases with typed properties | ✅ | Select, multi-select, date, checkbox, number, relation, files, formula, rollup |
| Status, person, URL/email/phone, created/edited by, unique ID, place | ◐ | Not all types listed in databases.md |
| Two-way relations | ✅ | ⇄ marked; renames go stale on the other side |
| Rollups | ✅ | count, sum, avg, min, max, percent_checked, list (no median, range, date range) |
| Formulas 2.0 (lists, map/filter, let, regex, styling, page outputs) | ◐ | Arithmetic, if, number, text and date functions, prop(), progress. No lists, `map`, `filter`, `let`, regex or rich output types |
| Table, board, gallery, list, calendar, timeline views | ✅ | Calendar is month only; no week/day |
| Chart, feed, map, form, dashboard views | ✗ | |
| Sub-items | ✗ | Listed under "Not yet like Notion" |
| Dependencies on the timeline | ◐ | The Work Gantt has dependencies and a critical path; the database timeline does not |
| Drag to reorder rows/columns, column widths | ✗ | |
| Database templates, recurring templates | ◐ | Vault templates and recurrence exist; no template per database |
| Database page layouts | ◐ | Row pages show properties in schema order; no layout builder, tabs or pinned header |
| Inline database created in a page | ◐ | `![[Deals]]` embeds a live, editable view of an existing database; a database is created from the page list |
| Buttons | ✗ | |
| Database automations | ◐ | No-code trigger rules exist for Work (E3.4, rules file, UI, MCP, undo); not documented for database properties |
| Forms | ✗ | |
| Notion Agent / Q&A over the workspace | ◐ | Any external agent via MCP reads and writes everything, with dry run, audit and undo; no built-in chat |
| AI autofill properties | ✗ | |
| AI meeting notes (transcript, summary, actions) | ◐ | Meeting notes from calendar events, checkboxes become tasks, audio recording; no transcription |
| Custom Agents with triggers and schedules | ◐ | Scoped agent tokens and trigger rules; no hosted scheduled agent runtime |
| Skills / Plan mode / suggest edits | ◐ | Dry run is a stronger "plan" primitive; no skills library or suggest-edits review UI |
| Connectors (Slack, Drive, Jira…) | ◐ | GitHub two-way, Google Calendar, importers; no Slack/Drive search |
| Notion Calendar | ✅ | Google Calendar sync, time-blocking, smart schedule (E4) |
| Notion Mail | ✗ | |
| Sites / publish | ✗ | |
| Templates gallery | ◐ | 14 canvas templates, vault templates; no gallery |
| Teamspaces, permissions, guests | ✗ | E1.4 |
| Real-time collaboration | ✗ | E2.x |
| Offline | ✅ | Local-first: everything offline, always, with no row limit |
| Export / no lock-in | ✅ | Plain Markdown, YAML and JSON in the user's folder |
| Import from Notion | ✅ | Markdown & CSV export, nested zips, type inference (not checked against a real export yet) |
| Search speed at scale | ◐ | FTS5 plus local semantic search; 50k not measured |
| Mobile apps | ✗ | |

## AI-native + local-first 10× ideas

1. **Databases agents can trust, at disk speed.** Rows are Markdown files indexed in SQLite, so a 100,000-row database should filter in milliseconds, offline, with no "load more". Publish a benchmark against Notion's 250k ceiling and the 50-row offline limit. Agents query with `query_database` and get computed formulas plus errors in one call, without pagination, rate limits or credits.
2. **Formulas as a typed, testable language.** Implement Formulas 2.0 parity (lists, `map`, `filter`, `let`, regex, page outputs), add `explain` and `test` for agents, and let an agent write a formula from a sentence with a **dry run showing the computed column for every row** before it is saved. Notion's AI can write formulas but cannot show the effect on all rows before applying.
3. **Automations and agents as files with dry run.** A database automation, a button or a scheduled agent is a versioned YAML file (trigger, conditions, actions, or a prompt with tools). Every run is logged in the audit log and can be undone. Users can read it, diff it in Git and share it. This is Notion's Custom Agents without credits, with a real "what would happen" preview.
4. **Bring any model, no credit meter.** Local models (EmbeddingGemma for search, a small local LLM for autofill, summaries and tags) run free on the device, and BYO API key or the user's own Claude Code/Codex connect via MCP. Notion only reached "bring your own ChatGPT plan" in October 2026, and BYOK is an Enterprise alpha.
5. **AI autofill that runs offline and in bulk.** "Fill Industry for these 4,000 companies" runs locally in the background, writes a diff per row, and is reviewed in a table (accept per row or all) and undone as one batch.
6. **Meeting notes end to end on the device.** Record → local transcription with speaker labels → summary and action items → tasks with due dates in Work → follow-up time blocks in the calendar, every step a dry run the user confirms. Notion needs Business plus credits and its cloud for this.
7. **Skills that are Markdown.** A skill is a note (`type: skill`) with instructions, examples and allowed tools. The same file works in UnboundSlate's slash menu, in Claude Code and in Codex through MCP, without an export step (Notion 3.7 needs a download).
8. **Synced blocks that survive export.** Keep `![[Note#^id]]` transclusion but allow editing in place. The source file stays the single truth, and every other tool still sees a readable link. Notion's synced blocks export as copies.
9. **Publish from local to a static site.** One click renders a page, a database view or a form to static HTML (or a Cloudflare Pages / self-hosted target), with forms posting back to a local inbox through a tiny relay. Sites without a Notion bill or vendor domain.
10. **Workspace-scale reorganize with a visible plan.** "Split this 400-row database into Projects and Tasks with a relation", "merge these three wikis": the agent produces a migration plan (moves, schema changes, rewritten links) as one undoable batch, run first as a dry run. Notion's agents can work for 24 hours, but nothing shows the full diff before it lands.

## Sources

Official Notion:
- Releases (all pages read 2026-11-26): https://www.notion.com/releases, https://www.notion.com/releases/page/2, https://www.notion.com/releases/page/3, https://www.notion.com/releases/page/4, https://www.notion.com/releases/page/5, https://www.notion.com/releases/page/6
- Agents, rebuilt to do more for less (2026-10-19): https://www.notion.com/releases/2026-10-19
- Notion 3.2 (2026-01-20): https://www.notion.com/en-gb/releases/2026-01-20
- Pricing: https://www.notion.com/pricing and https://www.notion.com/pricing/ai
- Working offline in Notion: https://www.notion.com/help/guides/working-offline-in-notion-everything-you-need-to-know
- Optimize database load times & performance: https://www.notion.com/help/optimize-database-load-times-and-performance
- Formulas 2.0, what changed: https://www.notion.com/help/guides/new-formulas-whats-changed
- Write formulas that extend the capabilities of your databases: https://www.notion.com/help/guides/write-formulas-that-extend-capabilities-of-databases
- Export your content: https://www.notion.com/help/export-your-content
- Faster page load and navigation (engineering blog): https://www.notion.com/blog/faster-page-load-navigation

Reference and press:
- Thomas Frank, Notion Formula Reference: https://thomasjfrank.com/formulas/
- TechRadar, 5 ways to use Notion in 2026: https://www.techradar.com/computing/websites-apps/notion-is-now-way-more-than-a-note-taking-app-here-are-5-ways-im-using-it-to-run-my-life-in-2026
- eesel, Notion pricing 2026: https://www.eesel.ai/blog/notion-pricing
- Breeze, Notion AI pricing in 2026 (credits and the Workers change): https://www.breeze.pm/articles/notion-ai-pricing
- gend.co, Notion pricing 2026: https://www.gend.co/blog/notion-pricing
- Orb, how Notion prices: https://www.withorb.com/pricing-atlas/notion
- Fabric, why Notion is slow (vendor-biased): https://developers.fabric.so/blog/why-notion-is-slow
- Nuclino, why is Notion so slow: https://www.nuclino.com/articles/notion-slow
- Product Hunt, Notion launches: https://www.producthunt.com/products/notion/launches

Reviews and community:
- G2, Notion pricing and reviews: https://www.g2.com/products/notion-labs-notion/pricing
- G2 discussion, when Notion page loads and search slow down: https://www.g2.com/discussions/when-do-notion-page-loads-and-search-start-taking-longer-and-what-keeps-them-quick
- Hacker News, Notion employee on lock-in and export: https://news.ycombinator.com/item?id=27148465
- Hacker News, data lock-in and security: https://news.ycombinator.com/item?id=27145970
- Hacker News, "Notion is withholding my company data": https://news.ycombinator.com/item?id=27612894
- Hacker News, "Notion is not an example of delightful software" (2025): https://news.ycombinator.com/item?id=43379992
- Hacker News, "Do you like Notion? Isn't it overrated?": https://news.ycombinator.com/item?id=36846623
- Reddit r/Notion (performance, offline and pricing threads): https://www.reddit.com/r/Notion/ (could not be fetched by the research agent; cited as a community source, not quoted)

YouTube power-user walkthroughs:
- "Learn Notion Formulas in 10 Minutes! The Definitive Intro": https://www.youtube.com/watch?v=h2b0agSyrng
- "How to Use Formulas in Notion Databases": https://www.youtube.com/watch?v=O18RWqIzCl4
- "Notion Formula Automations: Renaming Database Entries with Substring and formatDate": https://www.youtube.com/watch?v=PBiA0QESFNY
- "Notion Formula Automations: Auto-Assigning Teams Using The Map Formula Function": https://www.youtube.com/watch?v=Qyn50lRepB4
- "Notion Database Automations: Completing ANY Layer of Sub Items in One Click": https://www.youtube.com/watch?v=Sji7edQGsjQ
- "Auto-generated Page Titles with Notion Formula Automations": https://www.youtube.com/watch?v=gqdQy122bPg
- "How to build Instructions and Skills that supercharge your Notion Agent (full walkthrough)": https://www.youtube.com/watch?v=tcgNauq4joo
- "How to build a Custom Agent": https://www.youtube.com/watch?v=ojAvnSdsc1I
- "Notion's Custom Agents in Action!": https://www.youtube.com/watch?v=YuMowARnxyU
- "Easy project management and reporting with Notion AI and Custom Agents (full tutorial)": https://www.youtube.com/watch?v=fcfbAAczSJg
- "How to use Claude agents in Notion: generate code, tasks, files, and more": https://www.youtube.com/watch?v=CF71b7sq0lI
- "How to Build Agent Tools on Notion's Developer Platform": https://www.youtube.com/watch?v=66dY0WCDPTU
- "Notion's Offline Mode Is Finally Here! (here's what you need to know)": https://www.youtube.com/watch?v=80iFLscds6M
- "Notion Offline Mode Is Here! An App for Everyone Again?": https://www.youtube.com/watch?v=5UuCnjM3-fc

Method: the web research ran on 2026-11-26. The release pages and help pages were read directly. Pricing comes from search summaries of the official page and third-party breakdowns. The block, property, formula-function and shortcut lists also draw on the author's prior knowledge of Notion's help center; function names were not re-checked one by one against the live formula editor. Reddit could not be fetched and is not quoted.
