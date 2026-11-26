# Research: Height (height.app), "autonomous project management" (2019 to 2025)

Researched 2026-11-26. Height is offline, so its own site, blog and help centre could not be fetched (connection reset; the Wayback Machine is blocked for our fetcher). Everything below comes from secondary sources, press releases, Product Hunt, Hacker News and reviews. Facts marked **(unverified)** come from a single source of low reliability or from search snippets only.

## Summary

Height was a fast, keyboard-first task tool for cross-functional product teams from New York, founded by Michael Villar (an early product designer and full-stack engineer at Stripe). Its signature ideas were **a chat thread on every task**, **flexible lists and typed attributes instead of one fixed methodology**, and **four views (spreadsheet, kanban, calendar, Gantt) on any list**. It raised a $14M Series A led by Redpoint in September 2021, when it left private beta. From 2023 it added AI ("Copilot": standups, chat, subtask suggestions), and in 2024 it rebuilt the product as **Height 2.0, "the first autonomous project collaboration tool"**: a reasoning engine that triages bugs, prunes the backlog, keeps specs current and writes status updates by itself.

About five months after Height 2.0 went generally available, Height announced its shutdown on **Sunday 23 March 2025** (by email and on X; several sites say 22 March) and stopped operating on **24 September 2025**, six months later. No buyer took it over. No reason was given in public. Our reading of the evidence: a 20-person team with Series A money from 2021, squeezed by Linear on speed and by Jira/Asana/ClickUp on breadth, used its runway on a full rebuild that changed the product under its users.

For UnboundSlate, Height is the clearest case of what "AI-native work" looked like before MCP agents, and of how it failed. The four autonomous chores are good ideas. What hurt was hidden autonomy in a closed cloud, a rebuild that cost users features, and a shutdown that left people with only an export.

## Feature inventory (Epic → Feature → Detail)

| Epic | Feature | Detail (source) |
| --- | --- | --- |
| Tasks | Task as the core unit | Each task has a chat, files and subtasks. Tasks are created from the spreadsheet like bullet points: `Enter` creates or edits a task, `Tab` makes a subtask (Villar on Ness Labs). One task can live in several lists (freshvanroot). |
| Tasks | Typed attributes | Custom fields: date, user, single and multi select, and more. They can be filtered, searched and shown in every view (freshvanroot). Formulas on spreadsheet views are claimed by makerstack **(unverified)**. |
| Organisation | Lists | Normal, private and **smart lists** (saved filters across all lists). One reviewer used a smart list as a dashboard across all their clients (freshvanroot). |
| Views | Spreadsheet, Kanban, Calendar, Gantt | Switchable on any list, editable in place (freshvanroot, TechRepublic 2023). |
| Collaboration | Chat per task | @mentions, Markdown and files. Attribute changes are logged in the chat as history. A message can become a task. "chat per task ensures all conversation about work happens in context" (Villar). |
| Collaboration | Inbox | One feed for mentions, assignments and updates (freshvanroot). |
| Collaboration | Real-time | Real-time tasks and chat ("Collaborate faster with Real-Time tasks, chat, and adaptive workflows", HN 2019). Multiplayer cursors arrived in 2.0 (2.0 release notes, from a search snippet). |
| Collaboration | Guests, forms | Free guests (freelancers). Forms turn submissions into tasks in a chosen list (freshvanroot). |
| Speed | Command palette, shortcuts | ⌘K command bar, ⌘P search, about 100 shortcuts (freshvanroot). Tunguz (2021) singled out the "fast command-K menu and a responsive UI". |
| Automation | No-code rules | "Automations for Tasks" (Show HN, Dec 2022). Still beta in 2024 (freshvanroot). Monthly runs capped per member: 100 to 2,500 depending on plan (TechRepublic). |
| Dev | Code to task | A VS Code extension turns `// todo` comments into tasks, 38 languages, processed locally (HN 2022, TechRepublic). GitHub, GitLab, Slack, Figma (embed Height in Figma), Zapier, Notion and an API. |
| Time | Time tracking | Built-in timer, Harvest and Toggl, CSV export (Show HN June 2023, TechRepublic). |
| Fun | Rewind, standup game | "Spotify Wrapped for work" (Dec 2022) and a web game for running standups (Feb 2023). |
| AI 2023 | Height Copilot | Copilot Standups (20 June 2023) and Copilot Chat, "AI right inside the tasks you're working on" (30 June 2023) on Product Hunt. Also suggested assignees and lists, messages to subtasks, deduplication (TechRepublic). |
| AI 2024 | Height 2.0 "autonomous" | Early access 17 Sep 2024, GA 8 Oct 2024, Product Hunt 10 Oct 2024 (#4 of the day). Four autonomous features on every plan (press release): **live product documentation** (specs update themselves and decisions are recorded), **backlog upkeep** (pruning and upkeep), **bug triage** (prioritise, assign, escalate), **project updates** (scheduled progress reports and standups). "Potential subtasks" and standups returned in 2.2 (21 Nov 2024, blog index). |
| AI 2024 | Background agents | Triage agent (labels, priority, routing), duplicate detection, summaries, rules that say when agents may act, "80–90 % auto-labeling accuracy after 2–3 weeks" (makerstack **(unverified, reads machine-written)**). |
| Platforms | Web, desktop, mobile | Web, a desktop app, iOS/Android ("Height.app for mobile"; the Android app was weaker than iOS according to freshvanroot). Sources disagree on the desktop app. |

**Pricing (2023/24, per member per month; TechRepublic, G2/aggregators):** Free (unlimited members, tasks and guests, 50 MB storage), Team $8.50 monthly or $6.99 yearly (100 MB storage, 30-day trial), Business $14.99 monthly or $11.99 yearly (priority support, 1 GB), Enterprise on request (5 GB, 2,500 automation runs). freshvanroot quotes "from $7/month". A 2025 Product Hunt review calls pricing "about twice competitors". Rework links the Business tier to users leaving.

## What users love / hate

**Loved**
- Speed and polish. "Fast, stable, well designed, no downtime" (freshvanroot). Tunguz praised its speed and command-K.
- Task entry. "The best project management tool, hands down … the only thing that comes close is Linear, but it leans heavily towards scrum / agile and task entry is slow" (Nick Noble, Product Hunt).
- Onboarding. "The best onboarding flow I have seen in any software application" (handfuloflight, HN, Oct 2024).
- Flexibility without clutter: smart views, shortcuts and the command palette (JP Boily, Product Hunt). Teams outside engineering (design, marketing, agencies) fit in because there is no forced Scrum.
- Chat in context: decisions stay on the task.

**Hated**
- **The shutdown itself.** "One of the worst emails I've ever received on Sunday" (vlugovsky, HN). "We received an email on a Sunday that Height was discontinuing operations" (freshvanroot).
- **AI that does not fit.** On the 2.0 landing page, the first image showed AI suggestions about Level 5 autonomous vehicles, emoji and WYSIWYG: "How is that relevant to the project at all?" (KMnO4, HN).
- **2.0 dropped features.** Documents could no longer be grouped into projects, and auto standups seemed gone until 2.2 (freshvanroot). Some users were "not entirely surprised" by the shutdown "given recent product decisions" (vlugovsky, HN).
- Missing basics: no recurring tasks, progress counted tasks rather than effort, weak Google Workspace integration, automations stuck in beta (freshvanroot).
- Few integrations (about 12), little storage, a small knowledge base and community, support rated 2.7/5 (TechRepublic). Several Product Hunt reviews complain of slow support. One says guests could not see shared tasks and export was limited (Dusty Hansen).
- Not deep enough for engineering (git, sprint velocity) next to Linear or Jira (Rework).

## Interaction and design notes

- **Writing feel:** the spreadsheet acted like an outline editor (`Enter` / `Tab`). This is the main reason people found task entry faster than in Linear.
- **"Building like it's 1984":** blog essays on scrollbars in web apps (2022) and "a comprehensive guide to creating intuitive context menus" (2022). Height treated native-feeling desktop details, such as scrollbars, context menus with submenu hover tolerance and key handling, as part of the product. People still reposted the scrollbar essay on HN in October and November 2025, after the shutdown. We could not open these posts (site offline).
- **Chat as the timeline:** attribute changes show up in the thread, so the history of a task reads like a conversation.
- **One task, many lists:** membership in a list is a property of the task, not a folder. This is close to our tags and frontmatter fields.
- **2.0 put AI in the conversation:** marketing showed "@alex: what's the project status?" (the height.app/v2 page title), meaning you ask the workspace a question in chat and the engine answers.

## Architecture notes

Height published no engineering write-up on its sync or data model that we could find (several searches, HN Algolia over all height.app stories). What is known:

- A cloud SaaS with real-time collaboration since 2019 and multiplayer cursors in 2.0. The client is a web app, with desktop and mobile shells.
- Tunguz (Redpoint, 2021) put cross-team project management down to "the underlying data model": tasks belong to several lists, and attributes are defined per workspace.
- 2.0 was a **year-long rebuild** with a "migration guide for Height 1.0 workspaces" (2.0 release notes, search snippet). Users had to move into a new product.
- The code-to-task extension processed source locally. This was the only local-first element.
- Data left Height through CSV export and the API. Shortcut's migration page says "export your Height data → map it using Shortcut's CSV import". PostHog had a Height data source. Height's own export instructions could not be read **(unverified)**.

## Why it shut down (timeline)

```mermaid
timeline
    2018-2019 : Founded by Michael Villar (ex-Stripe), NYC : first public page, "real-time tasks, chat"
    Sep 2021 : Leaves private beta : $14M Series A led by Redpoint (Matrix, Lightspeed, IA Ventures, angels incl. Elad Gil, Naval Ravikant, Nat Friedman)
    2022 : Automations, code-to-task, Figma embed, Rewind
    Jun-Aug 2023 : Height Copilot (standups, chat in tasks)
    Sep 17 2024 : Height 2.0 early access after a year-long rebuild
    Oct 8 2024 : 2.0 GA, "first autonomous project collaboration tool"; 20-person team (Jan 2025 interview)
    Nov 21 2024 : 2.2, standups and potential subtasks
    Mar 23 2025 : Sunday email + X post, shutdown announced (X post id decodes to 23 Mar 2025 14:44 UTC)
    Sep 24 2025 : Service ceases; no acquisition
```

**Stated reasons:** none in public. AlternativeTo paraphrases Villar as calling the decision "particularly challenging" and thanking customers, with "contact us for transition needs". We found no founder interview or post-mortem afterwards.

**Analyses (secondary, partly speculative):**
- Rework: the AI-autonomous pivot raised doubts about the product's stability and direction, pricing changed with the Business tier, the integration ecosystem was small, and engineering depth was thin.
- Linear guides call Linear "the most common destination for Height refugees", the place users went for the same keyboard-first speed. Shortcut offered six months free. ClickUp, Asana and Plane courted Height users.
- Our inference: the 2021 Series A had to last until 2025. A team of about 20 rebuilt the product for a year in the middle of the AI wave, against Linear, which leads on engineering speed, and against bundles that are far broader. We found no evidence of the exact financials **(inference, not sourced)**.

**Export path:** six months' notice, CSV/API export, importers from Shortcut and others. Claims that Linear has a native Height importer could not be confirmed on linear.app's import docs **(unverified)**.

## Gap vs UnboundSlate (honest against work.md, work-automation.md, parity Epic 3)

| Height capability | UnboundSlate today | Status |
| --- | --- | --- |
| Spreadsheet view with typed custom attributes | Task Table has fixed columns + saved views; databases have typed columns, formulas, rollups (parity E3.2) | ◐ |
| Kanban | Board by status/priority/client/assignee/tag/any field, swimlanes, WIP limits | ✅ (beyond Height) |
| Gantt | CPM critical path, dependency arrows, milestones, drag | ✅ (beyond Height) |
| Calendar view of tasks | My Day + calendar events in Today; calendar views exist for databases, not as a Work tab | ◐ |
| Outline-style fast entry (`Enter`/`Tab`) | Outline navigates with arrow keys; creating tasks inline by `Enter`/`Tab` is not documented | ◐ |
| Smart lists (saved cross-list filters) | Saved table views, cross-client scope; stored per machine in localStorage | ◐ |
| Task in many lists | Tags, any frontmatter field, a card in several tag columns | ✅ |
| Chat per task with change history | Body + pulled GitHub comments; agent log for agent changes; no per-task thread | ✗ |
| Inbox (mentions, assignments) | Not documented | ✗ |
| Real-time multi-user, guests | Single user, local (parity E2.x real-time ✗) | ✗ |
| Forms → tasks | Not documented | ✗ |
| Command palette, shortcuts | ⌘K command line, ⌥Space global quick capture with natural language | ✅ |
| No-code automations | Rules with triggers/conditions/actions, Recent runs with Undo, no run caps | ✅ |
| Recurring tasks (Height lacked) | Calendar and completion-based recurrence | ✅ |
| Code to task | Checkbox tasks from notes (`- [ ]`); GitHub issues two-way; no code-comment scanning | ◐ |
| Time tracking | Running time block in My Day; no timer/CSV report documented | ◐ |
| AI bug triage (priority, assign, escalate) | Agents can read/write via MCP with dry run/audit/undo, but no built-in triage routine | ✗ |
| Backlog pruning | None built in | ✗ |
| Live specs / decision capture | Notes + "page from template" automation; no automatic spec update | ✗ |
| Auto standups / status reports | `get_work_plan` gives agents the data; no generated report | ✗ |
| Duplicate detection | Quick capture warns about an open task with the same title (exact title only) | ◐ |
| Ask the workspace ("what's the status?") | MCP for external agents; no in-app AI chat documented in these docs | ◐ |
| AI changes visible and reversible | Agent log, dry run, per-run Undo | ✅ (Height: not documented) |
| Data survives the vendor | Plain Markdown + frontmatter in the user's vault | ✅ (Height's biggest failure) |
| Mobile apps | None | ✗ |

## AI-native + local-first 10× ideas (what to keep, what not to do)

**What NOT to do (lessons)**
1. **No "big bang" rebuild that drops features.** Height 2.0 needed a workspace migration and lost project grouping for documents and standups for a while. We should ship autonomy as rules and agents added on top of the existing files, never as a new data model.
2. **No autonomy you cannot see.** Reviews describe agents "running continuously in the background". Ours act only with a visible diff, a log line and Undo, like Automations today.
3. **No generic AI suggestions.** The off-topic "Level 5 autonomous vehicles" suggestion hurt trust in public. Suggestions must quote the vault context they came from, or not appear.
4. **Do not try to beat Linear on breadth for teams.** Height lost to it. Our niche is one person or a small team working for many clients, local, with agents.
5. **Never make the vendor a single point of failure.** Six months' notice and a CSV export was the best Height could offer. Files plus an open MCP make "shutdown" impossible to impose on users.

**10× ideas, taken from Height's autonomous chores and reshaped**
1. **Triage as a dry-run inbox.** New tasks (⌥Space, GitHub sync, checkbox tasks) land in a "Needs triage" lane. A built-in triage routine (a local rule first, an LLM over MCP when allowed) proposes client, priority, parent epic, assignee and story points, with one-line reasons. ⏎ accepts, Esc rejects, everything is one Undo step. This is Height's best idea, made transparent.
2. **Backlog gardener.** A weekly automation flags tasks untouched for N days, near-duplicates (embedding similarity, not exact title), done-but-open GitHub issues and orphaned subtasks, then offers archive, merge or re-parent as a single reviewable batch. Archived files go to `.unboundslate/trash/`, never deleted.
3. **Living spec notes.** When a task linked to a spec note closes or its PR merges, an agent appends a dated "Decision / Change" entry to the spec's `## Log` section and opens a diff for approval. This is Height's "live documentation" written into Markdown the user owns.
4. **Generated standups and client reports from `get_work_plan` + agent log.** "Yesterday / today / blocked / critical path moved" per client, written as a note (`reports/2026-11-26-acme.md`). It works offline with a local model or a template when no model is available.
5. **Chat per task as a Markdown section.** A `## Discussion` section (GitHub comments already land there) plus agent messages and an automatic history of field changes from the index. This brings back Height's "conversation in context" without a server.
6. **Ask the plan.** "@workspace what's blocking the Acme pilot?" answers from the CPM schedule (critical path, slack, late items) and links each claim to a task. It answers from facts, not guesses.
7. **Outline-as-editor entry.** `Enter` creates a sibling and `Tab` a subtask, inline in Outline and Table, with quick-capture syntax (`tomorrow @Acme !high 90m`) parsed while typing. This matches Height's best feel at Linear's calm.
8. **Smart lists in the vault.** Saved views as `.unboundslate/views/*.json` (or frontmatter queries), so they sync with git and agents can create them. This fixes our localStorage limitation and matches Height's smart lists.
9. **Autonomy dial per routine.** Off / Suggest / Auto-with-undo for each routine (triage, gardener, spec log, reports), shown in Automations with Recent runs, with no per-member run caps.
10. **Code to task, locally.** Scan the repositories mapped under GitHub settings for `TODO(client):` comments and create linked tasks that close when the comment disappears. Height's local VS Code extension had the right idea.

## Sources

Shutdown
- AlternativeTo news, 24 Mar 2025: https://alternativeto.net/news/2025/3/height-project-management-tool-to-shut-down-by-september-2025/
- Height on X (could not be fetched, HTTP 402; the date comes from the post ID): https://x.com/height_app/status/1903820182557999555
- HN "Height.app project management tool shuts down", 23 Mar 2025: https://news.ycombinator.com/item?id=43454034
- Rework, best Height alternatives (dates, analysis): https://resources.rework.com/tools/project-management/best-height-alternatives
- Shortcut migration offer: https://shortcut.com/import/height
- freshvanroot review with the shutdown note: https://freshvanroot.com/blog/height-app-review/

Product and company
- Height 2.0 press release (Silicon UK mirror of the Business Wire release, 8 Oct 2024): https://www.silicon.co.uk/press-release/height-app-unveils-first-ever-autonomous-project-collaboration-tool-for-product-builders
- CIO Influence on the same release: https://cioinfluence.com/machine-learning/height-app-unveils-first-ever-autonomous-project-collaboration-tool-for-product-builders/
- Business Wire (403 for our fetcher): https://www.businesswire.com/news/home/20241008197812/en
- Height blog posts (offline; titles and dates from search results): https://height.app/blog/announcing-early-access-to-height-2-0, https://height.app/blog/introducing-height-2-0, https://height.app/blog/releasenotes_v2
- Product Hunt, Height 2.0 launch: https://www.producthunt.com/products/height/launches/height-2-0-2
- Product Hunt reviews: https://producthunt.com/products/height/reviews
- Product Hunt Copilot launches: https://producthunt.com/posts/height-copilot
- CO/AI on Height 2.0: https://getcoai.com/news/height-launches-autonomous-project-management-tool
- TechRound interview with Michael Villar, 7 Jan 2025: https://techround.co.uk/interviews/meet-michael-villar-ceo-at-ai-project-tool-for-builders-height/
- Ness Labs interview with Michael Villar: https://nesslabs.com/?p=13147
- Tomasz Tunguz (Redpoint), launch post, 29 Sep 2021: https://www.tomtunguz.com/height-announcement/index.md
- $14M Series A: https://pulse2.com/project-management-workspace-company-height-raises-14-million and https://www.vcaonline.com/news/2021092908/height-lands-14-million-in-series-a-funding-releases-public-access/
- TechRepublic review (Dec 2023, pricing): https://www.techrepublic.com/article/height-app-review/
- MakerStack review (low reliability): https://makerstack.co/reviews/height-review/
- HN 2.0 discussion: https://news.ycombinator.com/item?id=41994531 ; Show HN automations: https://news.ycombinator.com/item?id=33870282 ; code-to-task: https://news.ycombinator.com/item?id=32813086 ; scrollbars essay (archived): https://news.ycombinator.com/item?id=45694466 ; context menus: https://news.ycombinator.com/item?id=30167354
- G2 (403, not read): https://www.g2.com/products/height/reviews

YouTube (titles and URLs found by search; not watched, so the content is unverified)
- "Overview of Height": https://www.youtube.com/watch?v=7DdOf9nmGJ8
- "Height v1.0: Task & Project Management App Review": https://www.youtube.com/watch?v=9BdN6S2c0gs
- "Is Height Good For Project Management? - Be App Savvy": https://www.youtube.com/watch?v=y-8oZGwTcN8
- "Meet Height: The Autonomous Project Manager for Effortless Workflows!" (Short): https://www.youtube.com/shorts/D7V3Ibu79Vc
- "How to use Height Code to Task (VSCode extension)…": https://www.youtube.com/watch?v=hIN2G7Fhtgo

Not found: Reddit threads about the shutdown (searches returned none), an official post-mortem, Height engineering posts on sync or architecture, Height's own export instructions.
