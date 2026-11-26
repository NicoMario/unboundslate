# Research: Plane (plane.so, makeplane/plane)

Researched 2026-11-26. This is for learning only. Plane's code is AGPL-3.0, so none of it may go into UnboundSlate. This file describes structure and patterns in our own words.

## Summary

Plane is the largest open-source Jira/Linear alternative: **63.2k GitHub stars, 6.5k forks**, repository created 2022-11-19, pushed daily (last push 2026-11-25). The repository's default branch is `preview`. The license is **AGPL-3.0-only** (checked against `LICENSE.txt`, `COPYRIGHT.txt` and the GitHub license API). The business is open core. The free **Community Edition** is the AGPL repository, versioned v1.x. The commercial editions (Pro, Business, Enterprise Grid, cloud or self-hosted) carry their own version line (v3.0.0 in July 2026, v4.1.x in November 2026) and hold most of the features that set Plane apart: work item types, custom properties, epics, initiatives, teamspaces, wiki, time tracking, workflows, dashboards and Plane AI.

Plane's product model is **workspace → project → work item**. Project-scoped containers sit on top of that: **states** (grouped into six fixed state groups), **cycles** (sprints, one per item), **modules** (feature groups, many per item) and **intake** (a triage queue). Every list of work items can be shown in five **layouts** (List, Board, Table/Spreadsheet, Calendar, Timeline/Gantt), with per-user filters, display filters and display properties. **Pages** are a collaborative Tiptap/Yjs editor. Since late 2025 Plane has been pushing hard on AI: Plane AI chat ("Pi Chat" in its llms.txt), Agents you can assign or @mention, Skills, Memory, a hosted MCP server and MCP connectors.

What matters for us:
- Plane is a **server product**. It needs Postgres, Valkey/Redis, RabbitMQ, an S3 store and about six containers. It tried a **client-side SQLite cache (wa-sqlite)** from September 2024 to November 2025, then **removed it**. Our local-first model is a real difference, not just a slogan.
- Its keyboard story (Power K, single-key property shortcuts) and its cycle/intake rituals are what we lack most.
- Its AI runs in the cloud on credits. Agents work on hosted data, and "auto mode" skips the confirmation step. Our dry run, audit and undo over MCP on plain Markdown files is the safer design and the one that sets us apart.

## Feature inventory (Epic → Feature → Detail)

| Epic | Feature | Detail | Tier |
| --- | --- | --- | --- |
| Work items | Work item (renamed from "issue") | Name, rich description (stored as JSON, HTML, stripped text and Yjs binary), state, priority (urgent/high/medium/low/none), start and target date, assignees, labels, estimate point, sequence id (`PROJ-123`), sort order, draft and archive flags, `external_source` and `external_id` for importers | Free |
| | Sub-work-items | `parent` foreign key; nested in List; parent progress | Free |
| | Relations | blocked_by/blocking, relates_to, duplicate, start_before/after, finish_before/after, implemented_by/implements (bidirectional pairs) | Free |
| | Estimates | Per-project estimate systems (points, categories, time) with editable point values | Free (basic) |
| | Work item types | Workspace-level types with `is_epic`, `level`, enabled per project | Pro |
| | Custom properties | Project-level typed properties; number formats percent and currency (Nov 2026); workspace-level properties and roll-ups | Pro / Enterprise |
| | Time tracking | Worklogs per item; approvals on time entries | Pro / Business |
| | Recurring work items | Repeat with custom intervals (Feb 2026) | Business |
| | Git development panel | Branches, commits, PR/MR on the item (Oct 2026) | Paid |
| States | State groups | Fixed groups: backlog, unstarted, started, completed, cancelled, triage. Any number of named, coloured states per group; one default | Free |
| | Workflows | Allowed transitions per state, restricted to members; pre-validation and post-action scripts; blocked moves explain why | Business (1 per project) |
| | Approvals | Approve/Reject flow with separate destinations; multiple workflows per work item type; workspace governance | Enterprise Grid |
| Cycles | Sprints | Start and end date; draft/upcoming/active/completed derived from the dates; no overlap (parallel cycles are Enterprise); **one cycle per item** | Free |
| | Transfer | When a cycle ends, move backlog/unstarted/started items to another cycle, once per cycle | Free |
| | Auto-schedule | Base title, length 1–30 weeks, cooldown days, 1–3 future cycles created ahead, unfinished work rolled forward | Business |
| | Progress | Burn-down; per assignee/state/label; Pro adds burn-up and estimate-based charts against an ideal line; stored `progress_snapshot` | Free / Pro |
| Modules | Feature groups | Name, description, start/target date, status (backlog → planned → in progress → paused → completed → cancelled), lead, members, links; **many modules per item** | Free |
| Views | Layouts | List, Board (kanban with sub-groups), Table (spreadsheet), Calendar, Timeline (Gantt) | Free |
| | Filters and display | Per-user `filters`, `display_filters` (group by, sub-group by, order by, sub-items) and `display_properties` (which fields show) are stored for each cycle, module and view; "rich filters" | Free |
| | Saved views | Project and workspace views, private or public, lockable | Free |
| | PQL | Plane Query Language; AI turns text into PQL and saves it as a view (v3.0) | Paid |
| | Cross-project views | Workspace and teamspace views, drag across state groups between projects (Nov 2026) | Paid |
| Pages / Wiki | Pages | Tiptap editor, real-time collaboration (Hocuspocus/Yjs), page versions and version diff, lock, archive, labels, nested pages, comments, subscribers | Free / Business |
| | Wiki | Workspace wiki, synced blocks (Nov 2026), live blocks and dashboard widgets in pages, embedded HTML artifacts, Office file editing (Sep 2026) | Pro+ |
| Intake | Triage queue | Formerly Inbox/Triage. Statuses pending, rejected, snoozed (snoozed until a time), accepted, duplicate (points at the original); accepting chooses a state | Free (in-app) |
| | Email and forms | Project email address (subject becomes the title, attachments kept); public forms; intake responsibility | Business |
| Planning | Epics | A work item type with `is_epic`; archivable (Feb 2026) | Pro |
| | Initiatives | Group epics and projects across the workspace; progress roll-up, limited to chosen types (Nov 2026) | Pro |
| | Teamspaces | Teams with their own pages and views across projects | Pro (basic) / Business |
| | Releases, milestones, customers | Release scope grouped by state group; customers linked to work items | Business |
| Insight | Analytics | Workload, velocity, burn-down | Free (basic) |
| | Dashboards | Widgets, shared and public dashboards, PDF export (Jul 2026) | Pro / Business (advanced) |
| AI | Plane AI chat | Ask about the workspace, build projects from a sentence, summaries, duplicate detection, triage, rewrite; charts in chat; text to PQL | Credits: 500/seat (Pro), 1,000/seat (Business) |
| | Agents | Built by describing a job; instructions, skills, triggers (assignment, @mention, change, schedule), memory, MCP tools, project scope; ask questions, summarize, can be stopped (Sep 2026) | Paid |
| | Skills, Memory | Saved prompts shared with the team (Jul 2026); memory per user, project and workspace, editable (Sep 2026) | Paid |
| | Auto mode | Runs trusted multi-step actions without confirming each step | Paid |
| | MCP | Hosted `mcp.plane.so/http/mcp` (OAuth, Cloud only), open-source `plane-mcp-server` (MIT, Python, stdio via `uvx`); MCP connectors bring outside tools into Plane AI (May 2026) | Pro+ for connectors |
| | Models | GPT-6.1 Sol, GPT-6 Luna, Claude Sonnet 5.5 (Sep 2026), GPT-5.6 Terra, Kimi K3 (Jul 2026); bring your own OpenAI/Anthropic key on self-hosted | |
| Platform | Power K | ⌘K navigator and actions; contextual shortcuts; Cmd+/ lists the shortcuts; single keys on a work item (S state, P priority, A assignee) | Free |
| | Importers | CSV (also per project, Sep 2026), Jira, Linear, Asana | Mixed |
| | Integrations | GitHub, GitLab, Bitbucket (Jul 2026), Slack, Sentry; webhooks v2 | Pro+ |
| | Space | Publish a project board publicly (`apps/space`) | Free |
| | Clients | Web; desktop app for macOS and Linux, commercial self-hosted only (v3.0); iOS and Android | |
| | Admin | "God Mode" instance admin (`apps/admin`), audit logs (Jul 2026), SSO (OIDC/SAML paid; Gitea and GitHub OAuth free) | Mixed |

### Pricing (plane.so/pricing, November 2026)

| Plan | Price | Gated highlights |
| --- | --- | --- |
| Free / Community | $0. Cloud is limited to 12 users; self-hosted Community has no user limit | Projects, work items, cycles, modules, layouts, pages, in-app intake, basic estimates. No AI, time tracking, types, custom properties, epics, initiatives, dashboards or SSO |
| Pro | $6/user/month yearly, $8 monthly | Types, custom properties, epics, initiatives, basic teamspaces and dashboards, wiki, templates, time tracking, integrations, 500 AI credits per seat |
| Business | $13/user/month yearly, $15 monthly | One workflow per project, intake email and forms, recurring items, triggers and actions, releases, customers, nested and shared pages, SAML/OIDC in the cloud, 1,000 AI credits per seat |
| Enterprise Grid | Custom | Approvals, multiple workflows, workspace properties and roll-ups, LDAP and SCIM, work item security, audit-log API, air-gapped deployments |

### Release cadence (Community, GitHub releases)

About one minor release every 1–3 months, with release candidates in between: v1.2.0 (2025-12-11: Next.js → React Router + Vite, Power K, triage state for intake), v1.3.0 (2026-04-06, "a cleaner, calmer Plane"), v1.4.0 (2026-07-31: lite list endpoints, a security batch of IDOR fixes), v1.5.0 (2026-11-16: the Propel design system, React 19, React Router 8, Tiptap/Hocuspocus v3, Caddy instead of nginx), v1.5.1 (2026-11-25).

The commercial changelog over the last 12 months: Power K 2.0 (Nov 2025); Plane AI updates and recurring intervals (Feb 2026); epic archive and initiative filters (Feb 2026); MCP connectors (May 2026); v3.0 with the desktop app, multiple workflows, auto mode and PQL (Jul 2026); shared dashboards and Bitbucket (Jul 2026); Skills, audit logs and page diff (Jul 2026); AI Memory and workspace labels (Sep 2026); Agents and Propel (Sep 2026); Git development panel (Oct 2026); page subscribers (Oct 2026); synced blocks (Nov 2026).

## What users love / hate

**Love**
- Self-hosting a modern Jira alternative, especially after Atlassian ended Server (HN 46060409, HN 36129594: "Jira's on-prem option is gone").
- A clean, Linear-like interface that is "easy to use" (G2 snippets via search, 4.4/5 from 15 reviews; testimonials: "I just selfhosted it and it was so easy").
- Breadth: cycles, modules, pages and intake in one tool; a Docker install with one command.

**Hate**
- **Open core and gating on self-hosted.** "Beware its open core" (HN 36129594). GitHub discussion #1266, "Potential Future Restrictions on the Self-Hosted Version". AlternativeTo thread "Open-Source Abuse: Paid Self-Hosted Limitations" (integrations are paid). The issue "Move OIDC back to self-hosted OSS" (#8047, 24 reactions). One user left for OpenProject because Community was "too limited" and paid cost about as much as Jira (HN thread via search).
- **Linear clone accusations.** "A total rip-off of Linear.app" (HN 36129594).
- **Speed doubts.** Python/Django for a product sold on speed; about 350 ms page loads at launch (HN 36129594).
- **Density.** "A bit too many features for me personally" (testimonials); ONES calls the interface dense, but ONES is a competitor.
- **Most-wanted requests** (open issues by reactions): Gitea integration (#1495, 103), Mermaid in Markdown (#8147, 42), **local AI support** (#5941, 27), API/MCP tools for pages (#8598, #7319), workspace-level cycles (#3337), Gantt/Kanban/Calendar for global views (#4131), moving items between projects (#2733, #4866).
- **AI privacy.** "Non-starter for HIPAA unless the feature can be completely disabled" (HN 36129594); the AI is now opt-in, with bring-your-own key on self-hosted.

Reddit could not be fetched (blocked for our crawler), so no Reddit threads are cited.

## Interaction / design notes

- **Fixed state groups under free-form states.** Users name states however they like, but each one belongs to one of six groups. Progress, cycle transfer ("move everything not completed or cancelled"), burn-down and cross-project drag all key off the group, not the name. This is the trick that keeps custom statuses and analytics compatible.
- **Display = filters + display_filters + display_properties, stored per user and per container.** Every cycle, module and view remembers each person's grouping, ordering and visible fields separately. "Sub-group by" turns a board into swimlanes.
- **Cycle versus module is time versus scope.** A cycle is a time box (one per item, with transfer when it ends); a module is a scope bucket (many per item, with its own status and lead). Most tools merge the two and confuse people.
- **Intake as a status machine with snooze and duplicate links.** Requests stay out of the backlog until someone accepts them. A snoozed item comes back at midnight in the project's timezone (v1.5).
- **Keyboard.** Power K (⌘K) mixes navigation, creation and contextual actions. On a work item, single keys open property pickers (S, P, A). Cmd+/ shows the shortcut sheet. Linear's calm comes from the same pattern, but Plane's pickers are slower because every change is a server round trip.
- **Propel (2026).** A cleanup of the design system ("cleaner menus, searchable pickers, compact display options"): even Plane found its interface too busy.
- **Agents as assignees.** An agent sits in the assignee picker and the @mention list. That treats an agent as a teammate and puts its actions in the same activity trail as people's.
- **Transparent AI queries.** The AI shows the PQL query behind each answer and can save it as a view. This is a good trust pattern.

## Architecture notes

Monorepo (pnpm + Turborepo), from `gh api repos/makeplane/plane/contents` and the repository's `AGENTS.md`:

```mermaid
flowchart LR
    subgraph clients["apps/* (TypeScript, React 19, React Router 8 + Vite)"]
        web["web :3000<br/>main app, MobX stores"]
        space["space :3002<br/>public boards"]
        admin["admin :3001<br/>God Mode"]
    end
    live["live :3100<br/>Express + Hocuspocus/Yjs<br/>(pages collaboration)"]
    api["api :8000<br/>Django 5.2 + DRF"]
    worker["worker / beat-worker<br/>Celery"]
    pg[("Postgres 15")]
    rd[("Valkey (Redis)")]
    mq[("RabbitMQ")]
    s3[("S3-compatible store<br/>(MinIO successor)")]
    proxy["proxy (Caddy)"]
    proxy --> web & space & admin & api & live
    web --> api
    web <-- "websocket" --> live
    live --> api & rd
    api --> pg & rd & mq & s3
    mq --> worker --> pg
```

- **Packages:** `editor` (Tiptap), `types`, `constants`, `services` (API clients), `shared-state` (MobX stores shared across apps), `blocks` (composite components), `i18n`, `hooks`, `utils`, `decorators`, `logger`, `codemods`, `tailwind-config`. UI primitives come from the separately published `@makeplane/propel`.
- **Web stack:** MobX and mobx-react with SWR for fetching; `@atlaskit/pragmatic-drag-and-drop`; `cmdk` for Power K; `@tanstack/react-table`; recharts. The app moved from Next.js to React Router + Vite in v1.2.
- **Store shape:** one MobX root store with sub-stores per domain (`cycle`, `cycle_filter`, `module`, `module_filter`, `issue/`, `inbox/`, `pages/`, `timeline/`, `estimates/`, `project-view`, `global-view`, `base-power-k`, `multiple_select`). Every container has a filter store next to it.
- **Data model** (`apps/api/plane/db/models`): every table inherits workspace/project scoping and **soft delete** (`deleted_at` appears in the unique constraints). Many-to-many links have explicit join tables (CycleIssue, ModuleIssue, IssueAssignee, IssueLabel). Floats are used for `sort_order` (default 65535) so items can be reordered without renumbering. `external_source`/`external_id` sit on most entities to make imports idempotent. `ChangeTrackerMixin` feeds the activity history. Descriptions are stored four times (JSON, HTML, stripped text, Yjs binary).
- **Local-first attempt:** in September 2024 Plane started caching issues on the client (#5327) and switched to **wa-sqlite** in October 2024 (#5859). It added a fallback for when database initialisation fails (#5973), cleared the cache on every schema change (#6843, local db v1.3 in June 2025), and then **removed the local database entirely** in November 2025 (#8109, "remove local database dependencies"). Today the only offline trace is a page "offline badge" in the collaborative editor. Lesson: a cache bolted onto a server-authoritative SQL model costs a lot to keep consistent and to migrate. Files as the source of truth avoid that.
- **MCP server** (`makeplane/plane-mcp-server`): MIT, Python, 373 stars. A thin wrapper over the REST API (the llms.txt names 28 resource tools); hosted or stdio. Missing page tools are an open request (#8598).
- **License implications for us.** AGPL-3.0-only covers the whole Community repository. We must **not copy, port or translate code, schemas or components** into proprietary UnboundSlate. Even running a modified copy as a network service triggers source disclosure. Ideas, product concepts and publicly documented behaviour (state groups, cycle transfer, the intake status machine) are not copyrightable and are fair to learn from. Only the MCP server is MIT, but we have no need to reuse it. Interoperating through Plane's public REST API (an importer, or a sync like our GitHub one) is fine and does not pull in the AGPL.

## Gap vs UnboundSlate

Checked against [work.md](../work.md), [work-automation.md](../work-automation.md) and the Epic 3 table in [parity.md](../parity.md). ✅ = we match or exceed, ◐ = partial, ✗ = missing.

| Plane capability | UnboundSlate | Notes |
| --- | --- | --- |
| List / Outline | ✅ | Outline with hierarchy, progress, keyboard navigation, story-point roll-up |
| Kanban with sub-groups and WIP | ✅ | Columns by status, priority, client, assignee, tag or any field; swimlanes; WIP limits (Plane has no WIP limits) |
| Spreadsheet with free columns | ◐ | Task table has fixed columns; databases have typed columns and formulas (E3.2 ◐) |
| Calendar layout for tasks | ◐ | Databases have a calendar view, and Today shows calendar events; the Work area has no month calendar of tasks |
| Timeline / Gantt | ✅ | We exceed Plane: CPM critical path, slack, milestones, summary bars |
| Display properties per view | ✗ | Cards and table show fixed fields; no "which properties show" toggle per view |
| Saved views | ◐ | Table only, stored in localStorage per machine, not in the vault and not shared |
| State groups under custom statuses | ◐ | Editable status columns, but no group semantics; "done" is a hard-coded value |
| Sub-items, blockers, parent | ✅ | parent, blocks/blocked_by; duplicate/relates/finish-before not modelled as typed relations |
| Work item types | ◐ | Fixed node types (initiative, epic, story, task, subtask, bug, milestone); no user-defined types with their own fields |
| Custom properties | ◐ | Any frontmatter key works on the board and in automations, but there is no typed schema per type and no property editor |
| Estimates | ✅ | Story points (0–1000) plus duration estimates; no category (T-shirt) systems |
| Cycles / sprints with transfer | ✗ | No time-box entity, no carry-over, no burn-down |
| Modules (scope buckets) | ◐ | Projects and initiatives per client cover part of this; no module status, lead or progress page |
| Intake / triage | ✗ | ⌥Space capture writes straight into the backlog; no pending/snooze/duplicate queue, no email or forms |
| Epics and initiatives | ✅ | Hierarchy Client → Initiative → Epic → Story → Subtask |
| Workflows (allowed transitions) | ✗ | Automations react to changes but cannot forbid a transition |
| Approvals | ✗ | Work has no approval step |
| Recurring work items | ✅ | Calendar and completion-based rules, undoable |
| Triggers and actions | ✅ | No-code rules, Recent runs with undo per run; no webhook action |
| Time tracking / worklogs | ◐ | Time blocks in Today; no per-item logged time or timesheet |
| Analytics and dashboards | ✗ | Priority matrix only; no velocity, burn-down or workload widgets |
| Pages / wiki | ✅ | The whole vault is Markdown notes and the task body is a note |
| Real-time collaboration | ✗ | Single user, local (E2.x ✗) |
| Command palette and keyboard | ◐ | ⌘K and Outline keys exist; no single-key property shortcuts (S/P/A) on a selected task, no Cmd+/ sheet documented for Work |
| Git integration | ✅ | GitHub two-way sync, PR status, comments, create issue; no GitLab or Bitbucket |
| Importers (Jira, Linear, Asana, CSV) | ✗ | GitHub only |
| Public boards (Space) | ✗ | |
| AI chat over the work data | ◐ | Agents read and write over MCP (`get_work_plan`, `quick_capture`); no built-in chat with saved queries |
| Agents as assignees / @mention | ✗ | Agents act through MCP but cannot be assigned work in the UI |
| MCP with dry run, audit and undo | ✅ | We exceed Plane: it has auto mode and an audit trail, but no dry run and no undo |
| Offline / local-first | ✅ | Plane removed its local cache; we are files-first |
| Cross-client priority | ✅ | Plane has no weighted priority score across projects |

## AI-native + local-first 10× ideas

1. **Intake inbox that triages itself, offline.** An `inbox/` folder of Markdown requests from ⌥Space, Mail.app rules, a share extension and meeting notes, with status pending/snoozed/duplicate in frontmatter. A local model proposes the client, priority, duplicate (by embedding similarity over the vault) and parent epic as a **dry-run diff**; ⏎ accepts and ⌘Z undoes. This beats Plane's Business-only email intake, and nothing leaves the Mac.
2. **State groups in the vault conventions.** Map every custom status to one of `backlog | unstarted | started | completed | cancelled` in `.unboundslate/` settings. Progress, recurrence, automations, GitHub close and burn-down then work with any status names, including statuses from imported Jira or Plane data.
3. **Cycles as plain files plus a "rollover agent".** `cycles/2026-W49.md` with dates, and tasks with `cycle: 2026-W49`. At the end, an agent drafts the carry-over (what moves, what gets cut, and why, using CPM slack and the priority score) as one reviewable, undoable change set. Plane's transfer moves everything blindly and only once.
4. **Single-key, picker-first keyboard layer.** On any selected task in any view: S status, P priority, A assignee, D due, E estimate, C cycle, L tag, ⇧↑↓ multi-select, then one key applies to all. Show it on Cmd+/. Local writes make each change instant, which removes the server lag that keeps Plane slower than Linear.
5. **Saved views as queryable Markdown.** Store views as `views/*.md` with a small query language in frontmatter (filters, group, sub-group, display properties), synced with the vault rather than localStorage. The AI writes the query from a sentence and shows it, like Plane's text-to-PQL, but the result is a file that agents can open and version.
6. **Agents as first-class assignees with bounded mandates.** `assignee: agent:researcher` puts the task in that agent's queue. Its mandate (folders, tools, budget) lives in frontmatter; every run produces a dry run first and an entry in the audit log with undo. It is Plane Agents without the credit meter, and it fails safe.
7. **Workflow guards as automations.** Add a `guard` trigger type ("cannot move to Review without story points or a linked PR"), checked by the same rule engine for the UI, MCP and file-watcher writes. A violation from another editor is flagged rather than reverted. Plane gates this behind Business and Enterprise.
8. **Local analytics notes.** A generated `reports/cycle-2026-W49.md` with burn-down, throughput and slack trend as Mermaid/SVG, recomputed from git history of the vault (who closed what, when). Cheap, offline and diffable, with no dashboard server.
9. **Importer for Plane, Jira and Linear through their APIs.** Map items to notes, use `external_source`/`external_id`-style keys for idempotent re-imports, and map their state groups to ours. It is our best acquisition path for open-core refugees (#8047, HN) and does not touch AGPL code.
10. **Synced blocks the Markdown way.** Plane's synced blocks (Nov 2026) become transclusions (`![[note#^block]]`) that the task card and the Gantt can show live. Agents edit the source once, and every embed updates.

## Sources

Repository and code (read via `gh api` and raw.githubusercontent.com, nothing cloned):
- https://github.com/makeplane/plane (metadata, topics, stars, forks)
- https://github.com/makeplane/plane/blob/preview/LICENSE.txt and https://github.com/makeplane/plane/blob/preview/COPYRIGHT.txt (AGPL-3.0-only)
- https://github.com/makeplane/plane/blob/preview/AGENTS.md (ports, stores, uv, Propel)
- https://github.com/makeplane/plane/tree/preview/apps/api/plane/db/models (issue, cycle, module, state, intake, issue_type, estimate, view, page)
- https://github.com/makeplane/plane/blob/preview/docker-compose.yml
- https://github.com/makeplane/plane/releases (v1.2.0 to v1.5.1)
- Local DB history: https://github.com/makeplane/plane/pull/5327, https://github.com/makeplane/plane/pull/5859, https://github.com/makeplane/plane/pull/5973, https://github.com/makeplane/plane/pull/6843, https://github.com/makeplane/plane/pull/8109
- Issues: https://github.com/makeplane/plane/issues/1495, https://github.com/makeplane/plane/issues/8147, https://github.com/makeplane/plane/issues/5941, https://github.com/makeplane/plane/issues/8047, https://github.com/makeplane/plane/issues/8598, https://github.com/makeplane/plane/issues/3337, https://github.com/makeplane/plane/issues/4131
- https://github.com/makeplane/plane/discussions/1266
- https://github.com/makeplane/plane-mcp-server

Product and docs:
- https://plane.so/pricing.md, https://plane.so/llms.txt, https://plane.so/ai, https://plane.so/blog/plane-and-its-editions
- https://docs.plane.so/core-concepts/cycles, https://docs.plane.so/core-concepts/issues/layouts, https://docs.plane.so/workflows-and-approvals/workflows, https://docs.plane.so/intake/intake-email, https://docs.plane.so/ai/mcp-server, https://docs.plane.so/core-concepts/power-k, https://docs.plane.so/support/keyboard-shortcuts
- https://plane.so/blog/introducing-power-k-keyboard-first-navigation-and-actions, https://plane.so/blog/introducing-mcp-connectors-and-cursor-agent
- Changelog: https://plane.so/changelog, https://plane.so/changelog/release-v3-0-0-desktop-app-smarter-workflows-powerful-plane-ai-upgrades, https://plane.so/changelog/2026-07-31-skills-plane-ai-richer-pages-audit-logs, https://plane.so/changelog/2026-07-15-shared-dashboards-bitbucket-integration-open-weight-ai, https://plane.so/changelog/2026-09-15-ai-memory-workspace-labels-ms-office-edits, https://plane.so/changelog/2026-09-30-plane-agents-propel-new-ai-models, https://plane.so/changelog/2026-02-01-product-tour-try-section-and-plane-ai-updates, https://plane.so/changelog/2026-02-28-archive-epics-initiative-filters-and-custom-oauth-scopes, https://plane.so/changelog/2025-10-31-power-k-shortcuts-empty-states-pages

Community and reviews:
- https://news.ycombinator.com/item?id=36129594, https://news.ycombinator.com/item?id=35640586, https://news.ycombinator.com/item?id=45567787, https://news.ycombinator.com/item?id=40373238, https://news.ycombinator.com/item?id=46060409
- https://www.g2.com/products/plane-so/reviews (search snippet only; the page returned 403), https://alternativeto.net/software/plane/about, https://plane.so/testimonials
- Reddit: not reachable for our crawler; no threads cited.

YouTube (titles and URLs from search results; not watched):
- "Plane: Free Open Source Project Management Tool": https://www.youtube.com/watch?v=CCJJl66t4Ak
- "Plane Project Management Tutorial and Review": https://www.youtube.com/watch?v=rZopTdr0UME
- "Ditch Jira for Plane: The Ultimate Self-Hosted Project Management Tool!": https://www.youtube.com/watch?v=sPb1BjMUdfk
- "Connect work across projects with initiatives in Plane" (Plane Academy): https://www.youtube.com/watch?v=ZfGdv-yrjhA
- "How to Create Dashboard in Project in Plane — Step by Step Plane Tutorial": https://www.youtube.com/watch?v=y2GI9xXqVjE
