# Linear: teardown

Status: 26 November 2026. Research for the UnboundSlate Work area (Outline, Board, Gantt, Table, Matrix, Automations; tasks are Markdown notes; agents over MCP with dry run, audit and undo). The target feeling for that area is "Linear's speed and keyboard-first calm", so this teardown is deliberately deep on *why* Linear feels the way it does, not only on what it has.

Primary sources are Linear's own docs (which Linear now serves as Markdown, e.g. `linear.app/docs/<page>.md`, indexed in `linear.app/llms.txt`), the changelog (November 2025 to November 2026 read in full), Linear's blog ("Now") and Tuomas Artman's talks and podcast. Third-party claims are marked as such.

## Summary

Linear is an issue tracker for software teams (founded 2019 by Karri Saarinen, Tuomas Artman and Jori Lallo; more than 50,000 companies according to its pricing page). Three things make it what it is:

1. **A local-first sync engine built before the product.** Every client holds the workspace's object graph in memory (MobX), persists it in IndexedDB, writes optimistically and syncs transactions over GraphQL with deltas pushed by WebSocket. Reads and writes never wait for the network, so every interaction is instant. Artman: his first lines of code for Linear were the sync engine (Local-First Conf talk).
2. **Opinionated rails, keyboard first.** A fixed conceptual model (Workspace → Teams → Issues; Cycles for the short term; Projects → Milestones; Initiatives above Projects; Views over all of it), single-key actions on the focused or selected issues (`S`, `A`, `P`, `L`, `I`, `C`, `X`), `G`-then-letter navigation, `O`-then-letter "open", and ⌘K for everything else. "The first thing was like, we need keyboard shortcuts and command menu" (Artman, localfirst.fm #15).
3. **A calm visual language** (dark-first, low-chroma greys generated in LCH from three theme variables, Inter / Inter Display, few borders, dimmed chrome) that has been copied so often that "the Linear look" is a genre.

In 2025–2026 Linear pivoted hard toward agents: **Linear for Agents** (May 2025; agents are app users that can be *delegated* issues while a human stays the assignee), the **Agent Interaction SDK** (July 2025), **Product/Triage Intelligence** (August 2025), **Linear Agent** (its own agent, March 2026, ⌘J), **Code Intelligence** (May 2026), **Diffs** (code review inside Linear, May 2026), **coding sessions** (Linear Agent writes code with Claude Code / Codex in cloud sandboxes, June 2026), **Loops** (recurring agent workflows on schedules or events, July 2026) and **BYOK** (November 2026). Linear now positions itself as the place where "humans and agents coordinate" and is drifting from issue tracker toward an end-to-end product development system (triage → spec → code → review → release).

For UnboundSlate the lesson is not the feature list (much of it is team/enterprise machinery we do not need) but: **(a)** a zero-latency write path with optimistic UI, **(b)** a uniform verb grammar of single keys over a selection, **(c)** a triage inbox in front of the backlog, **(d)** cycles with automatic rollover, and **(e)** delegation semantics for agents (human owns, agent acts, session is visible, everything is auditable). We already have (e) partly and more safely (dry run, undo) than Linear.

## Feature inventory

Legend: plan gates as on `linear.app/pricing` (Free / Basic $10 / Business $16 / Enterprise, per user per month, billed yearly).

### Epic A — Core work model

| Feature | Detail |
| --- | --- |
| Workspace | Container for one company; users can belong to several and switch top-left. |
| Teams | Primary unit. Each team owns its workflow statuses, triage, cycles, labels, templates, issue key prefix (`ENG-123`). Sub-teams inherit workflow, cycles and labels; 1 level on Business, up to 5 levels on Enterprise (April 2026). Team owners and team permissions (December 2025). Private teams (Business+). Team pages with team documents (June 2026). |
| Issues | Fundamental unit: title, Markdown-ish rich description (collaborative), status, assignee, delegate (agent), priority (No priority / Urgent / High / Medium / Low), estimate, labels (grouped, with descriptions since October 2025), due date, cycle, project, milestone, release, relations, customer requests, attachments (PRs, Slack threads, Sentry, Figma), subscribers, comments (threaded, inline on description text since June 2026). |
| Workflow statuses | Per team, ordered, in fixed categories: Triage, Backlog, Unstarted, Started, Completed, Canceled. Views and automations reason about categories, not names. |
| Time in status | January 2026: cumulative time per status on hover; order by time in status; filter `In Review > 7 days`; measure in Insights. |
| Sub-issues | Parent/child, nested. Created from the parent (`⌘⇧O`), by pasting a list (one sub-issue per line), from a comment, or by selecting a checklist/bulleted list in the description and pressing `⌘⇧O`. Inherit team, priority, project and (when active) cycle; labels not inherited; assignee inherited in defined cases. `⌘⇧Enter` saves and starts another with the same values. Optional parent auto-close (all children done → parent done) and sub-issue auto-close (parent done → children done). Convert parent issue to a project. Set parent with `⌘⇧P`. |
| Relations | Related (`M` `R`), blocking (`M` `X`), blocked by (`M` `B`), duplicate of. Duplicates merge attachments and customer requests into the canonical issue. |
| Templates | Issue templates with default properties; **form templates** (November 2025) with typed fields (text, dropdown, checkbox, priority, customer, label groups), descriptions and required flags; used by Asks, Slack and web forms. Project templates. |
| Archive / auto-archive / auto-close | Closed issues auto-archive after a period; stale backlog issues can auto-close (team settings). |
| Documents | Project, initiative and team documents; collaborative editor; version history, author attribution and agent-highlighted edits (July 2026); callout components. |

### Epic B — Planning

| Feature | Detail |
| --- | --- |
| Cycles | Team-level, repeating time boxes of 1–8 weeks; start weekday; created automatically up to 15 ahead; not tied to releases. |
| Cooldown | Optional gap after each cycle for tech debt and planning; issues cannot be assigned to a cooldown. Shortening a cycle without cooldown shows "Cycles paused". |
| Auto-rollover | Unfinished issues of the closing cycle move into the next one automatically. Issues completed shortly after close can still count for the previous cycle. |
| Auto-add | Optionally put every Started and/or Completed issue without a cycle into the current cycle. |
| Capacity dial | For future cycles: likelihood of finishing, from the velocity of the last three completed cycles (points or issue count). |
| Cycle graph | Scope (grey), target line (blue dotted, flattens on weekends), started (yellow, stacked), completed (blue line + bars). Completed cycles keep a historical snapshot. "Cycle success" = completed + 25 % of started. |
| Cycle calendar | Subscribe as ICS / Google Calendar. "Start cycle today" ends the current one and moves open issues. |
| Projects | Group issues across teams around an outcome: lead, members, start/target date (day, month, quarter or half-year precision), status (team-configurable since September 2025/2026), priority, labels, health, description document, resources, Slack channel (auto-created, May 2026), project dependencies (blocking relations between projects), project graph. Templates. "Create with Agent" composer drafts a project brief and plan (September 2026). |
| Milestones | Stages inside a project with optional date; progress per milestone; `⇧M` to set; visible on initiatives and timeline. |
| Project / initiative updates | Structured status posts: health **On track / At risk / Off track** + rich text. Reminders on a cadence; posted to Slack/Teams; Pulse feed aggregates them. "Write with Agent" drafts an update from changes since the last update and the Slack channel (June 2026). |
| Initiatives | Above projects: strategic goals with owner, status (Planned/Active/Completed; Proposed and Canceled added July 2026), priority, labels, health, updates; sub-initiatives (Enterprise); team-led and private initiatives (August 2026). |
| Timeline (roadmap) | Projects only (deliberately not issues), on a zoomable axis (day/week/month/quarter/year), grouped by initiative or attribute, with milestones, dependencies and a selectable team's cycles shown. Drag to change dates. |
| Releases | April 2026: release pipelines fed by CI/CD; issue status updates when code reaches production; release notes per release or range, generated by the agent; continuous or scheduled releases (15 pipelines on Business). |
| Estimates | Per team scale: exponential, Fibonacci, linear, T-shirt; optional default for unestimated issues. |

### Epic C — Views, filters, display

| Feature | Detail |
| --- | --- |
| Default views | My Issues (Assigned, Created, Subscribed, Activity; delegated-to-agent section), Inbox, team All / Active / Backlog, Triage, Cycles, Projects, Initiatives, Views. |
| Layouts | Issues: list and board (`⌘B` toggles). Projects: list, board, timeline. Initiatives: list, timeline. |
| Grouping | Status, assignee, project, priority, cycle, label, parent issue (board only), team, customer, release, SLA status; "No grouping". Group header shows count or summed estimate (click to toggle). Drag between groups adopts that group's value. Groups reorderable (May 2026). |
| Sub-grouping | Second level, rendered as rows on a board (swimlanes) or nested groups in a list; sticky headers. |
| Ordering | Manual (global for everyone), status (list order: closest to done first), priority, created, updated, due date, link count, time in status; reversible. |
| Display properties | Toggle what shows on rows/cards: ID, status, assignee, priority, SLA, project, due date, milestone, cycle, release, estimate, labels, links, customers, revenue, time in status, created/updated, PRs and commits, Sentry. "Nested sub-issues" in lists, "Show empty groups", "Show triage issues". |
| Personal vs default | Changing display options is personal and sticky; **Set as default** makes it the workspace default; **Reset to default** reverts. |
| Filters | `F` opens the filter menu; type to search properties and values; `⇧F` removes the last filter; `⌥⇧F` clears all. Operators: is / is not / any of / before / after / relative dates; calendar-day filters (Today, Yesterday) stay relative. **Advanced filters** (February 2026) with nested AND/OR. **AI filter**: describe the view in natural language. |
| Custom views | Saved filtered views of issues, projects or initiatives (initiative views on Enterprise); `⌥V` saves the current filtered list; personal, team, project or workspace scope; favorites in the sidebar; view subscriptions notify when new issues match; links carry temporary filters; ad-hoc list by URL (`/issues/ENG-1,ENG-2`). |
| Peek | Hold `Space` on a row to peek the issue without leaving the list. |
| Search | `/` full-text over issues, projects, documents; issue ID jump; semantic "similar issues". |
| Tabs and history | Desktop app tabs with per-tab history and pinned tabs that persist (June 2026). |

### Epic D — Intake and support

| Feature | Detail |
| --- | --- |
| Triage | Per-team inbox in front of the workflow. Issues from integrations, from people outside the team, or created inside Triage land here. `G` `T` opens it. Actions: **Accept `1`** (optional comment, moves to the team's default status), **Decline `2`** (Canceled + comment), **Duplicate `3`** (pick canonical issue, merges attachments and requests), **Snooze `H`** (until a time or new activity). Triage issues are excluded from normal views by default. Option: require priority before leaving triage. |
| Triage rules | Business+: ordered rules on filterable properties that set team, status, assignee, label, project, priority; moving to another team applies that team's rules; conflicts are surfaced. Can delegate to agents. |
| Triage responsibility | Rotating responder; notify or auto-assign; skips out-of-office members; PagerDuty / OpsGenie / Rootly / incident.io schedules. |
| Triage Intelligence | Launched as "Product Intelligence" technology preview 14 Aug 2025, renamed. Agentic models compare each incoming issue with workspace history: suggest assignee, team, labels, project; detect duplicates and related issues with an explanation on hover. Per property type: show, hide or **auto-apply** (September 2025). Free-text guidance at workspace/team/sub-team. Runs 1–4 minutes per issue (a deliberate quality/latency trade-off). `⌘K` → "Find suggestions" runs it on any issue. Quick, search-based suggestions in the composer on all plans. |
| SLAs | Business+: rules keyed on priority and other filters; defaults Urgent = 24 h, High = 1 week. Ordered, first match wins. States: Low risk (> 1 week), Medium (< 1 week), High (< 1 day), Breached, Achieved, Failed. Notifications 24 h before and at breach. Business-day option. An SLA replaces the due date. Group, filter and chart by SLA status. |
| Linear Asks | Business+: internal requests from Slack (`/ask`, emoji, message action; **@Linear Asks** agent picks the template and asks follow-up questions for required fields, May 2026), email (intake address or forwarded custom address) and web forms (Enterprise, April 2026) for people without Linear accounts; the conversation stays synced with the issue. |
| Customer requests | Customers (domain, logo, revenue, size, tier, status, owner, synced from Intercom/Zendesk/Front/Salesforce) and requests (quoted feedback linked to issues/projects, flagged "important"). From integrations, Slack, Asks, manually (`Ctrl R`) or API. Customer pages (`G` `Q`, `O` `Q`), customer filters and grouping, revenue display property, CSV export. Agent turns Intercom/Zendesk tickets and Gong call transcripts into issues with requests (December 2025). |

### Epic E — Insights and reporting

| Feature | Detail |
| --- | --- |
| Insights | Business+: panel on any issue view (`⌘⇧I`); dataset = the view's filter; choose **Measure** (count, points, cycle time, lead time, triage time, time in status…), **Slice** (x-axis) and **Segment** (colour). Bar charts, scatterplots with percentile markers, burn-up / cumulative flow; clicking a bar or table cell filters the view. Shareable, full screen. Slice by Delegate to measure agent work. |
| Dashboards | Enterprise: multiple insights on one page, advanced filters. |
| Progress graphs | Project, cycle, initiative graphs (refreshed November 2025). |
| Pulse | Feed of project and initiative updates: For me / Popular / Recent; on mobile; audio digest (earlier). |

### Epic F — Integrations

| Feature | Detail |
| --- | --- |
| GitHub / GitLab | Link PRs by branch name (copy with `⌘⇧.`), issue ID in PR title, or **magic words** (`Fixes ENG-123`; closing vs non-closing). Workflow automation: branch pushed / PR opened → In Progress, review requested → In Review, merged → Done, per target branch; copying the branch name can move the issue to started and assign you. Review state avatars, preview links (Vercel, Netlify, Cloudflare, Amplify), linkback comments, auto-link or create issues on merge (high-confidence matches automatic), cancel issue → close PR. Two-way GitHub Issues sync per repo ↔ team. GitHub Enterprise Cloud and Server. |
| Diffs | May 2026: review PRs inside Linear; **Guided Reviews** (diff split into sections with explanations, core change first, glue code separated); review inbox; stacked PRs (October 2026); reviews sync back to GitHub; mobile (November 2026). |
| Slack / Teams | Create issues from messages, synced threads (several per issue), project channels, unfurls, notifications; `@Linear` agent in Slack and Teams. |
| Others | Sentry, Figma (plus Figma MCP), Intercom, Zendesk, Front, Gong, Salesforce, Notion, Jira (two-way, Epic ↔ project sync January 2026), Asana/Shortcut/GitHub importers, Zapier, Airbyte, Google Sheets, Discord. |
| API | GraphQL API, webhooks, OAuth apps (manifests, June 2026); no REST API (docs admit GraphQL is poor for bulk); rate limits 2× on Business, 5× on Enterprise. |
| MCP server | Official remote MCP server (`mcp.linear.app`), enterprise-managed authorization via Okta for Claude (July/August 2026); Linear's docs pages begin with "For agents: connect to the Linear MCP server". |
| Deeplinks to coding tools | February 2026: open an issue with full context in Claude Code, Cursor, Codex, Amp, Devin, Factory, Lovable, etc. |

### Epic G — AI and agents

| Feature | Detail |
| --- | --- |
| Agents as users | Linear for Agents (20 May 2025): agents are app users (`actor=app` OAuth) that can be added to teams, @mentioned, and assigned; they are not billable seats; they cannot sign in or administer. |
| Delegation | Assigning an issue to an agent sets the agent as **delegate**, the human stays **assignee** and accountable. Filter and Insights by Delegate; "delegated" section in My Issues. |
| Agent sessions | One session per interaction (delegation, mention, trigger); states *pending / active / awaiting input / complete / error*; activities stream thoughts, tool calls and elicitations into the issue. Agent Interaction Guidelines (July 2025): agents are clearly labelled, native to the platform, give instant feedback about their state, a human remains accountable ("an agent cannot be held accountable"), flexible guardrails. |
| Agent guidance | Workspace- and team-level Markdown instructions with history passed to every agent (repo choice, commit conventions, review process). |
| Third-party agents | Cursor, GitHub Copilot (October 2025; Copilot for Linear GA July 2026), OpenAI Codex (December 2025), Factory, Devin, Warp, Sentry, Charlie, etc. Parallel delegation of many issues. |
| Linear Agent | March 2026: built-in agent "grounded in the workspace" (`⌘J`), in the app, Slack, Teams, comments. Finds related issues, groups requests, drafts specs and updates, makes changes. **Skills** = saved reusable instructions, shareable (June 2026), via slash commands. MCP connectors to external tools with admin allowlists (April 2026). |
| Code Intelligence | May 2026, Business+: controlled read access to repositories so the agent answers "how does this work / what would this affect". |
| Coding sessions | June 2026: Linear Agent writes code with Claude Code or Codex in a cloud sandbox and returns a diff; configurable environments, browser testing with before/after screenshots (August 2026); adaptive model routing, environment secrets, open-weight models (September 2026); live diffs as the agent works (October 2026); BYOK for model providers (November 2026). |
| Loops | July 2026: recurring agent workflows described in plain language, triggered by schedule or events (issue/project/initiative/cycle changes, Slack messages, GitHub PR activity, webhooks). Run history with follow-up questions, published versions with restore, templates, reasoning level (Auto/Low/Medium/High), MCP tool allowlists with per-tool auto-approval, spend limits per loop. Examples: investigate and dispatch bug reports, weekly summaries, keep specs and launch plans updated, user-facing messaging after issues close. |
| Agent-assisted editing | July 2026: agent edits in documents are highlighted separately; author attribution; restore to checkpoint. |
| Priority inbox | September 2026: Inbox "Priority" tab chosen by Linear (customisable by sources or filter). |
| AI credits | Agent features consume AI credits; usage explorer by team/feature/user/loop and spend limits (October 2026). |

### Epic H — Platform and clients

Web app, Electron desktop app (macOS/Windows/Linux) with tabs, iOS and Android apps (redesigned October 2025 with a frosted-glass material; Diffs, documents, coding sessions on mobile). Offline: browse and edit offline, changes sync on reconnect. SAML, SCIM, audit log, IP restrictions, HIPAA on Enterprise. Import from Jira, Asana, Shortcut, GitHub, CSV; export CSV/Markdown.

## Changelog, last 12 months (November 2025 – November 2026)

Read from `linear.app/changelog` pages 1–4. Each entry below is a headline release; the minor fixes under it are left out.

- **2025-11-13** Pulse on mobile; refreshed progress graphs (bar chart of completed issues).
- **2025-11-20** Form templates (typed, required fields; usable in Slack and Asks).
- **2025-12-04** OpenAI Codex agent (delegate issues, parallel work, inbox notifications).
- **2025-12-11** Linear agent for Intercom, Zendesk (one click) and Gong (fully automatic from call transcripts); deduplication through Triage Intelligence.
- **2025-12-17** Team owners and team permissions; v0 MCP connector.
- **2026-01-22** Customisable mobile navigation; redesigned timing charts in Insights.
- **2026-01-29** Time in status; two-way Jira Epic ↔ project sync.
- **2026-02-05** Linear MCP for product management (projects, initiatives, updates over MCP).
- **2026-02-13** Advanced AND/OR filters, AI filter; sharing single issues from private teams.
- **2026-02-26** Deeplinks that open an issue in AI coding tools (Claude Code, Cursor, Codex …), more launchers in March.
- **2026-03-12** UI refresh (calmer, warmer greys, dimmer sidebar, redrawn icons).
- **2026-03-24** **Linear Agent** (built-in, workspace-grounded; skills and automations; ⌘J).
- **2026-04-02** Web forms for Linear Asks (Enterprise).
- **2026-04-09** Multi-level sub-teams (5 levels); project and initiative comments.
- **2026-04-16** Linear for Microsoft Teams; custom coding-tool integrations; several Slack threads per issue.
- **2026-04-23** Linear Agent MCP support (Granola, Glean, Notion, PostHog …) with admin allowlists.
- **2026-04-30** **Releases** (CI/CD pipelines, status on deploy, generated release notes).
- **2026-05-14** **Code Intelligence** (agent reads repositories; public beta).
- **2026-05-21** Project Slack channels; Linear Asks agent in Slack; issue duplicates; reorderable groups; GitHub Enterprise Cloud.
- **2026-05-28** **Linear Diffs** (review in Linear, Guided Reviews beta, review inbox).
- **2026-06-04** Team documents; shared skills; comments on description text.
- **2026-06-11** **Coding sessions** (Linear Agent writes code with Claude Code and Codex in the cloud).
- **2026-06-18** Agent-assisted project and initiative updates; desktop per-tab history and pinned tabs; private sub-teams; release pipeline changelogs; OAuth app manifests.
- **2026-07-02** Initiative properties (Proposed/Canceled, priority, labels); enterprise-managed MCP authorisation in Claude; shared filtered views.
- **2026-07-20** **Loops** (recurring agent workflows; $20/seat promotional credits).
- **2026-07-23** Text attribution and agent-assisted editing in documents; refreshed issue sidebar with Diffs pinned.
- **2026-07-30** Coding sessions on mobile; Guided Reviews GA; GitHub teams in reviews; signed commits; GitHub Copilot for Linear GA.
- **2026-08-13** Team-led and private initiatives; Okta-managed MCP authorisation.
- **2026-08-20** Coding environments (auto toolchains, setup scripts), browser testing with screenshots, lower AI-credit pricing.
- **2026-09-03** Priority inbox; project composer "Create with Agent"; document editing on mobile; rich previews in diffs; third-party app approvals.
- **2026-09-14** Loops for product management (project/initiative/cycle triggers, edit documents, post to Slack); callout components.
- **2026-09-24** Coding-agent controls (adaptive routing, environment secrets, open-weight GLM models); team project labels and statuses; project lead teams; project and initiative IDs.
- **2026-10-08** Stacked pull requests in Diffs; live diffs while the agent works; AI-credit usage explorer and spend limits; Guided Reviews on Basic.
- **2026-10-22** Loops triggered from Slack and GitHub, loop templates, reasoning levels; Figma MCP; Cursor origin sync.
- **2026-11-05** Mobile Diffs.
- **2026-11-12** Bring your own key for the cloud coding agent.

**Reading of the trend.** Of about 35 headline releases, roughly 20 are about agents, code or AI credits. The core tracker (views, cycles, projects) got only incremental changes: time in status, advanced filters, initiative properties, reorderable groups. Linear is betting that the issue tracker becomes the control plane for coding agents. For a single-person, local-first suite, the durable lessons are the *core* interaction model and the delegation and audit semantics, not the cloud coding sandbox.

## Keyboard map (as documented)

Linear shows the authoritative list with `?`. The table merges Linear's docs and the third-party Pie Menu cheat sheet (macOS keys).

| Area | Keys |
| --- | --- |
| Global | `⌘K` command menu · `/` search · `?` shortcut help · `C` new issue · `⌘J` Linear Agent · `Esc` back / clear selection · `⌘↵` save/submit · `⌘I` details sidebar · `⌘B` list ↔ board · `⇧V` display options · `⌥V` save as view |
| Go to (`G` then …) | `I` inbox · `M` my issues · `T` triage · `A` active issues · `B` backlog · `E` all issues · `D` board · `C` cycles · `V` active cycle · `W` upcoming cycle · `P` projects · `X` archived · `Q` customers · `S` settings |
| Open (`O` then …) | `T` team · `P` project · `C` cycle · `U` user · `M` my profile · `F` favorite · `V` view · `Q` customer |
| Move and select | `J`/`K` or `↑`/`↓` move focus · `X` toggle selection · `⇧`+move or `⇧`-click extends · `⌘A` select all · `Space` (hold) peek · `↵` open · `⇧⌘↑` / `⇧⌘↓` parent / sub-issue |
| Act on focus or selection | `S` status · `A` assignee (agents included) · `I` assign to me · `P` priority · `L` / `⇧L` add / remove label · `⇧E` estimate · `⇧C` cycle · `⇧⌘C` active cycle · `⇧P` project · `⇧M` milestone · `⌘D` / `⇧⌘D` set / remove due date · `R` rename · `E` edit · `⌘M` comment · `⇧S` subscribe · `⇧⌘M` move to team · `⌘⇧P` set parent · `⌘⇧O` sub-issue · `M` then `R`/`X`/`B` relations · `⌘⌫` delete |
| Copy | `⌘.` issue ID · `⇧⌘,` issue URL · `⇧⌘.` git branch name |
| Filter | `F` filter · `⇧F` drop last · `⌥⇧F` clear all |
| Triage | `1` accept · `2` decline · `3` duplicate · `H` snooze |

The grammar is the point: **noun = whatever is focused or selected (one or many), verb = one letter, object = a fuzzy picker that opens in place.** The same picker appears from the key, from the right-click menu and from ⌘K, so the three input paths teach each other (⌘K shows the shortcut next to every action).

## What users love / hate

**Love** (Linear's own positioning confirmed by reviews and HN):

- Speed: "every complaint about slow project management elicits a suggestion from someone to try Linear" (HN, via search summary). Instant navigation, no spinners, offline works.
- Keyboard-first and the command menu; power users rarely touch the mouse; shortcuts are discoverable through ⌘K.
- Opinionated defaults: cycles, triage and projects work on day one without an admin; "best issue tracker for engineers who hate bloat" (review summary).
- Design quality and calm UI; small, polished details (status icons that fill as work progresses, peek, sticky group headers).
- GitHub automation: status follows the branch/PR without anyone touching the issue.
- Agent delegation that keeps a human owner; Slack-to-issue with `@Linear`.

**Hate / limits** (G2, review sites, community; competitor blogs treated with caution):

- **Shallow customisation.** No real custom fields beyond labels, estimates and a few typed properties; no field schemes, screens, approval gates or non-linear workflows. "Users often say Linear's rigid structure starts to feel like a straitjacket" (ONES summary of Reddit). "You can bend the system with custom labels and statuses, but the friction is constant" (DEV review).
- **Poor fit beyond engineering**: agencies, PMO, marketing, ops; no Gantt for issues (timeline is projects only), no resource levelling, weak dependency management, no time tracking.
- **Reporting gated**: Insights on Business, Dashboards Enterprise-only; "limited features in Linear restrict custom dashboard capabilities and automations" (G2 summary).
- **Automation is thin outside triage rules and Git automation** (no Jira-style rule builder; Loops now fill that gap but cost AI credits).
- **Price creep / plan gates**: SLAs, triage rules, Asks, Insights at $16; web forms, dashboards, sub-initiatives, audit log at Enterprise; AI credits on top.
- **Large workspaces**: Linear admitted in 2021 that the full-bootstrap design "is the reason Linear is fast is also the reason Linear is slow once workspaces grow"; partial/lazy loading followed.
- **Sync semantics**: HN critics call it "naive last-write-wins, no conflict detection, no OT, no CRDT" (except for descriptions).
- **AI fatigue**: the 2026 changelog is dominated by agents, coding sessions and credits; teams that want a tracker get an AI platform (inferred from the changelog mix; no quantified user data found).
- **Cloud only**: no self-hosting, no local data ownership, export is CSV/API.

## Interaction and design notes

### Why Linear *feels* fast (techniques, in order of impact)

1. **Zero-latency local reads.** Every list, board, filter and search runs against the in-memory object pool (hydrated from IndexedDB). Changing a filter or grouping is a recomputation, not a request. No loading state exists for anything already synced.
2. **Optimistic writes with background confirmation.** `issue.status = done; issue.save()` mutates the observable model at once (the UI re-renders in the same frame), queues a transaction, persists it to IndexedDB, batches it into a GraphQL mutation, and only rolls back if the server rejects it. Users never wait for a server ack. Undo (`⌘Z`) reverses the local transaction.
3. **Uniform single-key verbs on a selection.** `X` to collect, one letter to act, a fuzzy picker in place, `↵` to commit. Bulk edits cost the same as single edits. Combined with (2) a 30-issue re-prioritisation is a two-second operation.
4. **Chorded navigation and a command menu that mirrors every action.** `G`-then-letter and `O`-then-letter jump without menus; ⌘K finds anything (pages, issues, actions, settings) and displays the shortcut, so the mouse path trains the keyboard path.
5. **Peek and stable context.** `Space` previews without navigation; `Esc` always goes back; lists keep scroll and focus; sticky group headers; detail sidebars toggle (`⌘I`) instead of route changes. The user never loses their place, which reads as speed.
6. **Push updates without reflow drama.** Teammates' changes arrive as deltas over WebSocket and are applied to the same observable models, so lists update in place (an issue slides to its new group) rather than reloading.
7. **Perceived-performance discipline.** Minimal animation (short, functional transitions), no skeleton screens, dense but quiet rows, small fixed set of icons; Linear treats performance regressions as bugs and runs a performance-reporting flow (`docs/report-performance-issues`).

### The Linear look (2024 reset and 2026 refresh)

- **March 2024 "new Linear UI"** ("A design reset" part I and "How we redesigned the Linear UI" part II): theme generation moved from HSL to **LCH**, and from 98 variables per theme to **three inputs (base, accent, contrast)**; contrast drives automatic high-contrast themes; elevation (background, panel, dialog) derived from lightness steps; **Inter Display** for headings, Inter for body; reduced visual noise, consistent headers, new sidebar.
- **March 2026 refresh** ("Behind the latest design refresh"): principles *"Don't compete for attention you haven't earned"* and *"Structure should be felt not seen"*; palette shifted from cool blue-grey to warmer, less saturated grey ("go too warm, though, and the interface risks looking muddy"); sidebar a few notches dimmer so content leads; fewer, smaller redrawn icons; coloured team-icon backgrounds removed; softer, rounded borders and fewer separators; compact icon-only desktop tabs. Shipped incrementally behind flags; a two-person team used Claude Code to build an internal colour tool whose token recipes export to Figma. Goal: "If most people don't immediately notice what changed, that's probably a good sign."
- **Signature elements**: dark-first canvas; monochrome UI with colour reserved for status icons (circle that fills: backlog dashed → todo empty → in progress half → done check), priority bars, labels; one accent (indigo/violet) for focus and primary actions; hairline separators; 13–14 px dense text; issue IDs in muted mono-ish style; avatars tiny; generous negative space at page level but dense rows.
- **Mobile 2025**: frosted-glass material, bottom toolbar, Create Issue on every screen.

### Small details worth copying

- Group header count toggles between issue count and summed estimate on click.
- Status ordering in lists puts "closest to done" first; boards follow workflow order.
- Creating sub-issues by pasting a list; turning a checklist selection into sub-issues with one shortcut.
- `⌘⇧Enter` "save and create another with the same properties".
- Copy git branch name moves the issue to In Progress and assigns you.
- Snooze in triage returns on a date *or* on new activity, whichever comes first.
- Display options are personal until you press "Set as default".
- Calendar-day filters (Today) that stay relative in saved views.
- Ad-hoc view from a comma-separated list of IDs in the URL.
- Hover explanations on AI suggestions ("why is this suggested").

### UnboundSlate design tension

Our shell is deliberately not the Linear look (Geist / Geist Mono, 0–2 px corners, hairlines, Signal and Amber accents; `docs/ui-shell.md`). That is fine: Linear's calm comes from **restraint and consistency**, not from its specific palette. What to borrow is the rule set (colour only for state, structure felt not seen, chrome dimmer than content, one accent), not the look.

## Architecture notes (the Linear Sync Engine, "LSE")

Sources: Artman's React Helsinki talk (February 2020), "Scaling the Linear Sync Engine" (2023), Local-First Conf talk "Unexpected benefits of going local-first" (2024), localfirst.fm #15, and the community reverse-engineering by wzhudev (which Artman called "probably the best documentation that exists — internally or externally"). Details from the reverse engineering are not official.

```mermaid
flowchart LR
    subgraph client["Client (web / Electron)"]
        ui["React components<br/>(observer)"]
        pool["Object pool<br/>MobX observable models<br/>keyed by UUID"]
        tq["Transaction queue<br/>created → queued → executing<br/>→ completed-but-unsynced"]
        idb[("IndexedDB<br/>one table per model,<br/>_meta (lastSyncId), __transactions,<br/>partial indexes")]
    end
    subgraph server["Linear backend"]
        gql["GraphQL mutations"]
        db[("Postgres<br/>total order via global lastSyncId")]
        ws["Delta publisher<br/>WebSocket"]
        boot["/sync/bootstrap<br/>full · partial"]
    end
    ui -- "model.save()" --> pool
    pool -- "property changes → transaction" --> tq
    tq --> idb
    tq -- "batched mutation" --> gql --> db
    db --> ws -- "delta packets (I/U/A/D/V…, syncId)" --> pool
    pool --> idb
    boot -- "first load / new sync group" --> idb
    idb -- "hydrate on start / lazy" --> pool
    pool -- "reactivity" --> ui
```

**Models.** TypeScript classes with decorators (`@ClientModel`, `@Property`, `@Reference`, `@OneToMany`) register metadata in a ModelRegistry; a schema hash invalidates the local database on schema change. Property kinds include owned properties, references (hidden `assigneeId` + `assignee` getter), back-references, reference collections and ephemeral properties. Load strategies: instant, lazy, partial, explicitly requested, local-only.

**Reactivity.** Model fields are MobX boxes; setters record old/new values that later become the transaction's diff; `observer` components re-render exactly the rows whose observed fields changed.

**Bootstrap.** Full bootstrap streams all "instant" models for the user's sync groups into IndexedDB; local bootstrap hydrates from IndexedDB and catches up with deltas since `lastSyncId`; partial bootstrap loads a subset when joining a sync group (team, role) or for lazily loaded collections (e.g. an issue's comments, archived issues). Partial indexes (`issueId-<id>`) let the client know whether a collection is already covered locally before going to the network; a batch loader merges network hydrations.

**Writes.** `save()` produces Creation / Updating / Deletion / Archival / Unarchive transactions; microtask batching groups changes made in the same tick into one GraphQL mutation; transactions are persisted in `__transactions` and replayed after a restart (offline edits survive a reload); the server replies with a `lastSyncId` and the transaction completes only when the matching delta arrives; rejection rolls back the local change; pending local transactions are rebased over incoming deltas.

**Sync order and conflicts.** A single, monotonically increasing `lastSyncId` gives a total order over all changes on the server. Conflict handling is last-writer-wins per field; Linear only adopted CRDTs for rich-text issue descriptions (collaborative editing). Artman's argument: in an issue tracker true concurrent edits of the same field are rare, so LWW plus a total order is sufficient and much simpler.

**Access control.** Sync groups (user, teams, roles) decide which deltas and bootstrap data a client receives; joining a team triggers a partial bootstrap.

**Scaling lessons (Linear's own).** The original "download the whole workspace" bootstrap made large workspaces slow (2021 changelog: "the reason Linear is fast is also the reason Linear is slow once workspaces grow"); fixes were lazy and partial loading, splitting the big table, and keeping archived data out of the instant set. Outages showed a thundering-herd problem when all clients reconnected at once.

**Developer-velocity argument.** Artman's Local-First Conf thesis: the sync engine is as much a productivity tool as a UX feature. Product engineers write `issue.title = x; issue.save()` and never write loading states, caching, retries or optimistic-update code; that is how a small team ships so much.

**What this means for UnboundSlate.** We are *more* local-first than Linear (the Markdown files are the source of truth, the Rust index is local, sync is optional and end-to-end encrypted), but our UI write path is not optimistic: `Board.drop` awaits `api.updateFields` / `updateTask` and then calls `refresh()`, which re-fetches the full work model through Tauri. Linear's lesson is to put an **observable in-memory model in the webview** that mutates first and reconciles with the Rust side asynchronously, with rollback on error. The Rust core already gives us what Linear's server gives them: a total order (the indexer), validation, and an audit log.

## Gap vs UnboundSlate

Checked against `docs/work.md`, `docs/work-automation.md`, `docs/parity.md` (Epic 3), `docs/ai-readiness.md` and the Work source (`src/work/*.tsx`). ✅ = equivalent or better, ◐ = partial, ✗ = missing.

| Area | Linear | UnboundSlate | Status |
| --- | --- | --- | --- |
| Instant writes | Optimistic object graph, rollback | Write → await Tauri → `refresh()` full work model | ◐ |
| Offline / data ownership | Offline cache, cloud source of truth | Files are the truth, works fully offline, E2E-encrypted sync | ✅ (better) |
| Command menu | ⌘K for every action with shortcut hints | ⌘K command line with planner rules | ◐ (check coverage of Work actions and shortcut hints) |
| Single-key verbs on focused item | `S A P L I R ⌘D ⇧E …` | None in Board/Table; Outline has arrows, ⏎ | ✗ |
| Multi-select + bulk edit | `X`, `⇧`-extend, bulk via same verbs | No selection model in Work views | ✗ |
| `G`/`O` chord navigation | Yes | Not found | ✗ |
| Peek | `Space` hold | Inspector side panel on click | ◐ |
| Quick capture | `C` in app, Slack, Asks | ⌥Space global natural-language capture, MCP `quick_capture` | ✅ (better globally) |
| Issues / hierarchy | Issue → sub-issues, project, initiative | Client → Initiative → Epic → Story → Task → Subtask, checkbox tasks | ✅ |
| Create sub-tasks from a list / checklist | Paste list, `⌘⇧O` on selection | Checklist in body; no "convert checklist to subtasks" | ◐ |
| Parent/child auto-close | Optional | Not documented (automation rule could approximate) | ◐ |
| Workflow statuses with categories | Per team, categories drive logic | Editable status columns; no category model | ◐ |
| Time in status | Tracked, filter, order, insights | Not tracked | ✗ |
| Cycles (rollover, cooldown, capacity, graph) | Full | None | ✗ |
| Projects with health updates | Health + update posts + reminders | Projects exist as scope; no update/health ritual | ✗ |
| Milestones | Project milestones | Gantt milestones in the critical path | ✅ |
| Roadmap / timeline | Projects only, no CPM | Gantt with dependencies, critical path, drag | ✅ (better) |
| Dependencies | Blocking relations, project dependencies | Blockers with CPM, slack, late detection | ✅ (better) |
| Views: grouping, sub-grouping, ordering, display properties | Full, per view, personal vs default | Board columns by any field, swimlanes; table fixed columns; saved views per machine (localStorage) | ◐ |
| Advanced AND/OR filters, AI filter | Yes | Text/state/flags filters; MCP `list_nodes` filters | ◐ |
| View subscriptions | Yes | No | ✗ |
| Triage inbox (accept/decline/duplicate/snooze) | Yes, with rules | None for tasks; Agents "Review agent changes" inbox for agent writes | ✗ |
| AI triage suggestions / duplicates | Triage Intelligence, auto-apply | Not built (semantic search exists) | ✗ |
| SLAs | Priority-based rules, risk states | Due dates + priority score with deadline component | ◐ |
| Customer requests | Customers, requests, revenue | `client` on every node, client tiers in the score | ◐ |
| Intake from Slack/email/forms | Asks | None (local app); capture window, MCP | ◐ |
| Insights / burn-up / cycle time | Yes | Story points, roll-ups; no charts | ✗ |
| Inbox / notifications | Inbox, priority inbox | Agent log + review inbox; no task notifications (single user) | ◐ |
| GitHub PR → status | Branch/PR/merge automation, magic words, per branch | PR status via timeline polling, `pr_merged` rule → Done | ◐ (no branch-name linking, no "in review", polling not webhooks) |
| GitHub Issues two-way | Yes | Yes (PAT, 5-min polling) | ✅ |
| Copy git branch name | `⇧⌘.` | No | ✗ |
| Automations | Triage rules, Git automation, Loops (AI) | Sentence-style rules, recurrence, undo per run | ✅ deterministic / ✗ AI loops |
| Agents act on work | Delegation, sessions, guidance, Loops | MCP tools with dry run, audit, undo, scopes, budgets | ✅ (safer) / ◐ (no delegate field, no session view) |
| Agent guidance per scope | Workspace/team Markdown | Vault notes/conventions could serve; no explicit guidance file | ◐ |
| Recurrence | Not native for issues (templates/Loops) | Calendar and completion-based | ✅ (better) |
| Priority matrix | No | Cross-client Eisenhower matrix | ✅ (better) |
| My Day / time blocking | Focus grouping in My Issues | Today screen, calendar, time blocks | ✅ (better) |
| Code review / coding agent | Diffs, coding sessions | Out of scope (agents run outside, e.g. Claude Code) | ✗ (intentionally) |
| Design language | Calm, consistent, LCH themes | Own calm system (Geist, hairlines) | ◐ (consistency across Work views to verify) |

## AI-native + local-first 10× ideas

1. **Optimistic work store in the webview.** A small observable store (MobX, Zustand or signals) holding the work model; every verb mutates it first, renders in the same frame, sends the patch to Rust, and reconciles on the indexer event (rollback + toast on error). Undo stays one step. This is the single biggest step toward "Linear speed". Target: < 16 ms from key press to pixels for any edit, no `refresh()` round-trip.
2. **Verb grammar over a selection, shared by humans and agents.** `X` / `⇧↓` to select, then `S P A L D E M` (status, priority, assignee, label/tag, due, estimate, milestone) with an in-place fuzzy picker, all routed through one `apply_patch(ids[], patch)` that the MCP tools also use. Every bulk edit is one undo step and one agent-log entry, whether a person or an agent did it.
3. **Triage as a dry-run lane.** New tasks from capture, GitHub, meeting notes, e-mail drops or agents land in a per-client *Triage* status. A local model (or the user's own Claude via MCP) pre-fills client, parent, priority, estimate and duplicates **as a dry-run patch with reasons**; `1` accepts (applies the patch), `2` declines (to trash), `3` merges into a duplicate, `H` snoozes until a date or new activity. Linear needs 1–4 minutes in the cloud; local inference on our index of notes can be seconds and never leaves the Mac.
4. **Cycles as files, rollover as a reviewable change.** `cycles/2026-W48.md` with dates and goals; tasks get `cycle:`; at cycle end the app prepares the rollover (unfinished → next cycle, with the critical path re-run) as one diff to accept or undo, plus a generated retro note with burn-up from the vault history (git or `.unboundslate` snapshots). Capacity from the *calendar*: we know the user's meetings, so capacity is real hours, not team velocity.
5. **Delegation with local sessions.** Add `delegate: claude` next to `assignee`; delegating opens a session note (`.unboundslate/sessions/…md`) where the agent's plan, tool calls (dry runs) and questions stream; the human approves the batch. That is Linear's Agent Interaction model, but every action is a reversible file change with a diff.
6. **Loops that are just Markdown.** A loop is a note with a trigger in frontmatter (`on: cycle_completed`, `every: monday 09:00`, `on: pr_merged`) and plain-language instructions in the body; runs are logged with the files they changed and are undoable; default mode "suggest" (dry run), opt-in "auto with undo". This extends our deterministic rules with AI without giving up auditability, and closes our "no time-based triggers" gap.
7. **Project health updates written from evidence.** Weekly "Write update" per client/project drafts On track / At risk / Off track from the CPM schedule (slack, late items), PR state, time blocks spent and meeting notes; the user edits and the update is a dated note that can be sent to the client. Linear drafts from Slack; we can draft from the *actual plan and calendar*.
8. **Time in status from file history.** Derive status transitions from the index's change events (already emitted for automations) into a small local table; show "in review 9 days" on cards, filter `review > 7d`, and feed cycle time charts. Zero extra input from the user.
9. **AI filter and views stored in the vault.** "Acme bugs blocked by something due before Friday" → a structured filter (shown as editable chips) saved as `views/*.md` so views sync across machines and agents can read them (fixes "saved views are per machine").
10. **Branch-name and commit linking without a server.** `⇧⌘.` copies `acme/api-konzept-123`; the GitHub sync matches branches and PR titles to tasks and moves them to In progress / In review / Done; for local repos, a git hook or watcher on `.git/` gives instant status (faster than Linear's webhook path, and works offline).

## Sources

Linear docs and pricing (fetched as Markdown, November 2026):

- Docs index for agents: https://linear.app/llms.txt
- Concepts: https://linear.app/docs/conceptual-model
- Cycles: https://linear.app/docs/use-cycles
- Triage: https://linear.app/docs/triage
- Triage Intelligence: https://linear.app/docs/triage-intelligence
- Display options: https://linear.app/docs/display-options
- Custom views: https://linear.app/docs/custom-views
- Filters: https://linear.app/docs/filters
- Parent and sub-issues: https://linear.app/docs/parent-and-sub-issues
- Projects, milestones, updates, initiatives, timeline: https://linear.app/docs/projects, https://linear.app/docs/project-milestones, https://linear.app/docs/initiative-and-project-updates, https://linear.app/docs/initiatives, https://linear.app/docs/timeline
- Insights and dashboards: https://linear.app/docs/insights, https://linear.app/docs/dashboards
- SLAs: https://linear.app/docs/sla
- Linear Asks: https://linear.app/docs/linear-asks
- Customer requests: https://linear.app/docs/customer-requests
- GitHub: https://linear.app/docs/github
- Agent platform, delegation: https://linear.app/docs/agents-in-linear, https://linear.app/docs/assigning-issues
- Linear Agent, Loops, coding agent, Code Intelligence, AI credits, MCP: https://linear.app/docs/linear-agent, https://linear.app/docs/loops, https://linear.app/docs/linear-cloud-coding-agent, https://linear.app/docs/code-intelligence, https://linear.app/docs/ai-credits, https://linear.app/docs/mcp
- Pricing: https://linear.app/pricing
- Navigating Linear (shortcuts): https://linear.app/enablement/guide/navigating-linear

Changelog (read November 2025 – November 2026):

- https://linear.app/changelog, pages 2–4: https://linear.app/changelog/page/2, https://linear.app/changelog/page/3, https://linear.app/changelog/page/4
- Key entries: BYOK https://linear.app/changelog/2026-11-12-bring-your-own-key · Loops https://linear.app/changelog/2026-07-20-introducing-loops · Coding sessions https://linear.app/changelog/2026-06-11-coding-sessions · Linear Diffs https://linear.app/changelog/2026-05-27-linear-diffs · Code Intelligence https://linear.app/changelog/2026-05-14-code-intelligence · Releases https://linear.app/changelog/2026-04-30-releases · Linear Agent https://linear.app/changelog/2026-03-24-introducing-linear-agent · UI refresh https://linear.app/changelog/2026-03-12-ui-refresh · Advanced filters https://linear.app/changelog/2026-02-13-advanced-filters-and-share-issues-in-private-teams · Time in status https://linear.app/changelog/2026-01-29-time-in-status · Form templates https://linear.app/changelog/2025-11-20-form-templates · Linear for Agents https://linear.app/changelog/2025-05-20-linear-for-agents · Agent Interaction SDK https://linear.app/changelog/2025-07-30-agent-interaction-guidelines-and-sdk · Product Intelligence preview https://linear.app/changelog/2025-08-14-product-intelligence-technology-preview · SLAs https://linear.app/changelog/2023-03-16-slas · New UI 2024 https://linear.app/changelog/2024-03-20-new-linear-ui

Linear blog:

- Scaling the Linear Sync Engine (Tuomas Artman, 2023): https://linear.app/now/scaling-the-linear-sync-engine
- Our approach to building the Agent Interaction SDK (August 2025): https://linear.app/now/our-approach-to-building-the-agent-interaction-sdk
- A design reset (part I): https://linear.app/now/a-design-reset
- How we redesigned the Linear UI (part II): https://linear.app/now/how-we-redesigned-the-linear-ui
- Behind the latest design refresh (March 2026): https://linear.app/now/behind-the-latest-design-refresh
- How we built Triage Intelligence: https://linear.app/now/how-we-built-triage-intelligence
- 2021 performance in large workspaces: https://linear.app/changelog/2021-05-20-improving-performance-for-large-workspaces

Sync engine, talks and podcasts:

- localfirst.fm #15, Tuomas Artman: Linear, sync engines, rethought startup MVP (transcript): https://localfirst-fm.vercel.app/transcripts/transcript-15.txt
- Reverse engineering of Linear's sync engine (wzhudev): https://github.com/wzhudev/reverse-linear-sync-engine
- HN discussion of the reverse engineering (May 2025): https://news.ycombinator.com/item?id=44123131
- Summary of Artman's talks, LWW vs CRDT for descriptions: https://www.fujimon.com/blog/linear-sync-engine
- Pragmatic Engineer, Inside Linear's engineering culture: https://newsletter.pragmaticengineer.com/p/linear

YouTube (titles verified via YouTube oEmbed):

- "React Helsinki February 2020" (Fraktio; Artman's original sync engine talk at ~36:15): https://www.youtube.com/watch?v=WxK11RsLqp4&t=2175s
- "Unexpected benefits of going local-first – Tuomas Artman (Local-First Conf)": https://www.youtube.com/watch?v=VLgmjzERT08
- "Daily workflows and task management in Linear" (Linear): https://www.youtube.com/watch?v=7oN7aFzfIvQ
- "Project planning and tracking progress in Linear" (Linear): https://www.youtube.com/watch?v=JLpDL7x50hA
- "Managing unplanned work with Linear" (Linear): https://www.youtube.com/watch?v=PvHL2QZ3GFM
- "AI Workflows" playlist (Linear): https://www.youtube.com/playlist?list=PLP9v0Y4zla9tou7HFmU5pBLP1qUXLB3u4

Reviews and complaints (secondary; G2 returned 403 to direct fetch, content from search summaries):

- G2 Linear reviews: https://www.g2.com/products/linear/reviews
- ONES, Linear task management on Reddit, common pitfalls: https://ones.com/blog/linear-task-management-reddit-real-user-insights-common-pitfalls/
- DEV Community, Linear review: https://dev.to/pickuma/linear-review-project-management-built-for-software-teams-48en
- Work Management Hub, Linear review 2026: https://workmanagementhub.com/linear-review-2026/
- Figma blog, The Linear method: opinionated software: https://www.figma.com/blog/the-linear-method-opinionated-software/
- Pie Menu, Linear shortcuts cheat sheet (third party): https://www.pie-menu.com/shortcuts/linear

Not found / not used: no direct Reddit threads could be fetched (the session's web search budget ran out and Reddit blocks the crawler); no studies were used.
