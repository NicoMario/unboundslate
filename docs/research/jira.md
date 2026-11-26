# Teardown: Jira (Jira Cloud, including Plans / Advanced Roadmaps, state November 2026)

Research note for UnboundSlate's Work area. Written 26 Nov 2026. Facts marked *(observed)* come from using Jira Cloud; facts marked *(reported)* come from third-party reports and could not be checked first hand; everything else is from Atlassian documentation or release notes, linked under Sources. Two recent renames are used throughout: **issue → work item** (2025) and **project → space** (late 2025). Old names are given in brackets where the docs still use them.

## Summary

Jira is the most complete work tracker on the market. It is also the one users complain about most. Its strengths are the **model**, which has five layers:

1. Typed work items in a hierarchy: Epic → Story/Task/Bug → Subtask, plus custom levels above epics on Premium.
2. Workflows: statuses and transitions with conditions, validators and post-functions.
3. A query language (JQL) on which everything is built: boards, filters, dashboards, automation, plans.
4. Agile ceremonies: backlog, sprints, velocity, burndown, releases.
5. A planning layer: Plans, formerly Advanced Roadmaps, with cross-space timelines, teams, capacity, dependencies and scenarios.

Its weaknesses are **speed, complexity and configuration sprawl**. Schemes stack on schemes (workflow, screen, field configuration and permission schemes, each with a scheme of its own). The results are admin bottlenecks, slow pages (an HN user measured a backlog at 186 requests and 9.4 s) and an "it's how my company configured it" kind of hatred.

In 2026 Atlassian moved Jira to **seasonal releases**. Spring brought Rovo search, agents in Jira, the For You page and guest access. Summer brought the Delivery Agent, generated spaces, rebuilt core views, a unified List view, the rebuilt team-managed board, a Capacity view and formula fields. October brought the redesigned work item view, the modern board for company-managed spaces (22 % faster, no 5,000-item cap), field suggestions, space policies and the agents page. Pricing rose on 13 Oct 2026 (Standard $9.70, Premium $19.60 per user per month at the 100-user tier). From 3 Dec 2026 there is **usage billing** for automation steps and Rovo credits. Atlassian is repositioning Jira as the place where **humans and agents** share work items: agents can be assigned work, have autonomy controls and auto-approval rules, and get their own usage dashboards.

For UnboundSlate, Jira is the model reference, not the feel reference. We already match much of the model (hierarchy, blockers, critical path, points, rules, GitHub). The useful lessons are:

- **Board mechanics we lack:** rank and "send to top", swimlanes by query or assignee, collapsible lanes, WIP min and max, quick filters, card layout configuration, days in column, flagging, inline create per column.
- **JQL as a universal filter layer.**
- **Agents as assignees with autonomy controls.**

We should avoid the configuration-scheme maze entirely: frontmatter plus conventions already does that job.

## Feature inventory

### Epic 1: Work model: types, hierarchy, fields

| Feature | Detail |
| --- | --- |
| Work types (issue types) | Software templates use Epic, Story, Task, Bug and Subtask. Business templates (Jira Work Management, merged into Jira in 2024) use Task and Subtask. Admins add custom types (Spike, Incident, Change, Initiative). Each type has an icon (16 px square glyph) and its own screens, fields and workflow. |
| Hierarchy levels | Level 1 Epic, level 0 standard types, level −1 Subtask. Premium/Enterprise (Plans) add levels above Epic (Initiative, Theme, Objective) across spaces. Since 2024 the `parent` field unifies epic links and subtask parents. |
| Subtasks | Belong to one parent and appear on the parent's card (2026 boards can show subtask cards). Story points do not roll up by default. |
| Links | Blocks / is blocked by, relates to, duplicates, clones, plus custom link types. Linked work items appear on the work item and as Plans dependencies. |
| Fields | System fields (summary, description, assignee, reporter, priority, labels, components, fix version, affects version, due date, start date, original/remaining estimate, time spent, story points, sprint, parent, team, flagged, environment, attachments). Custom fields: text, number, date, select, multi-select, cascading select, user picker, checkbox, URL, labels; **formula fields** (Summer 2026, writable by Rovo from a plain-language description). Field suggestions on create (Oct 2026). |
| Space types | **Company-managed** (shared schemes, admin-controlled, powerful) vs **team-managed** (per-space config, simpler, fewer features). Oct 2026 **Space Policies** let admins impose global fields and statuses on team-managed spaces. |
| Templates | Scrum, Kanban, Bug tracking, Top-level planning, business templates (marketing, HR, legal). **Custom space templates** with workflows, views, Rovo agents and rules are on all paid plans since Oct 2026. **Generated spaces** (Summer 2026): Rovo builds a whole space from a description or attached files. |

### Epic 2: Scrum: backlog, sprints, ceremonies

| Feature | Detail |
| --- | --- |
| Backlog | A ranked list of work items. Sprint containers sit at the top and the backlog below; each section collapses. Drag to rank or move between sprints, and multi-select with Shift/Cmd. Inline create ("+ Create" at the bottom of each container) has a type picker and a summary field; ⏎ creates and keeps the input open *(observed)*. |
| Epic panel / filters | Filter the backlog by epic, version, assignee, type, label or quick filter; "Epics" and "Versions" can be shown as side panels or as backlog filters. |
| Sprints | Create, name, set goal, start (date range), complete (move open items to the next sprint or the backlog). Parallel sprints are an optional setting. Sprint goals show on the board. |
| Estimation | Story points, original time estimate or work item count, set per board. Velocity is computed per sprint. Since 2025 the **Capacity view** (Summer 2026) shows load per person next to the backlog. |
| Reports | Burndown, burnup, sprint report, velocity, cumulative flow, control chart (cycle time), epic report, version report, release burndown. Agents usage dashboards (Oct 2026). |
| Rank | A global LexoRank string field (`0|i0001z:`). Drag and drop inserts between neighbours without renumbering. "Send to top" / "Send to bottom" (context menu or `s` then `t` / `s` then `b`). |

### Epic 3: Boards (Kanban and Scrum)

| Feature | Detail |
| --- | --- |
| Board = saved filter + column mapping | A board shows the items matched by a JQL filter. Columns map to one or more statuses; a status not mapped to a column is invisible on the board, a classic source of confusion. |
| Columns | Header with name, count and WIP. Configure columns (company-managed: column ↔ status drag mapping; team-managed: column = status). A Kanban board can hide done items older than 14 days ("Clear done"). |
| WIP limits | **Min and max per column.** Above the max the column background turns red; below the min it turns yellow; the header shows "MAX 3" / "MIN 1". Team-managed boards have max only. Limits are advisory and do not block drops. |
| Swimlanes | By queries (one JQL per lane), stories (parent items with their subtasks), assignees, epics, spaces, or none. Lanes collapse individually or all at once (`-` toggles all). Each lane header shows count and summary. Summer 2026 brought swimlanes to team-managed boards too. |
| Quick filters | Header toggle chips defined by JQL ("Only my issues", "Recently updated", custom). Multiple chips AND together. There are also built-in filters for assignee avatars (a row of 32 px avatars; click to filter), epic, label, type and a text search box. |
| Card layout | Company-managed boards can add up to 3 extra fields per card in Kanban/Scrum (5 on the modern board, Oct 2026). Card colours come from priority, assignee, type or JQL and show as a 4 px left stripe. |
| Card front *(observed)* | White tile, about 4 px radius, subtle border and shadow, 12 px padding. Summary 14 px (wraps up to 3 lines on the modern board); bottom row: type icon, key (`PROJ-123`), priority icon, story points pill (grey lozenge), epic/parent lozenge (coloured), labels, due date chip, flag, avatar (24 px) at bottom right. **Days in column**: grey dots under the card, one per day spent in the column (can be turned off). **Flagged** cards get a yellow-tinted background and a flag icon. |
| Inline create on board | "+ Create" at the bottom of a column (or the first column) opens an inline card with a type picker; ⏎ creates and keeps the composer open; `@` assigns, and the parent can be chosen *(observed)*. |
| Inline edit on cards | The modern boards (Summer/Oct 2026) allow editing summary, assignee, points and dates directly on the card, without opening it. |
| Drag and drop | Cards drag between columns (transition) and within a column (rank). If several transitions lead to the target status, a picker appears. If the transition needs a screen (resolution, required field), a modal appears. A drop on an invalid column shows the column as disabled (greyed with "no transition" hatch) while dragging. Uses Atlassian's Pragmatic drag and drop on the modern board *(reported)*. |
| Board scale | Older company-managed boards stopped at 5,000 items ("too many issues"). The Oct 2026 modern board scrolls continuously with no cap and loads 22 % faster. |
| Detail view | The work item opens as a right-side panel on the board (resizable) or as a full page. `t` toggles detail view. |
| Multiple boards per space | Any number of boards per filter; cross-space boards are possible in company-managed spaces. |

### Epic 4: Workflows and transitions

- **Statuses** belong to three categories, To Do (grey), In Progress (blue) and Done (green); the category drives reports and the timeline colour. In Oct 2026 team-managed spaces got **global statuses** (one site catalog).
- **Transitions**: directed edges between statuses, or "all statuses can transition here". Each transition can have:
  - **conditions** (only the assignee, only a group, only when subtasks are done);
  - **validators** (a field is required, the date is in the future);
  - **post functions** (set resolution, assign to the lead, fire an event, copy a value);
  - **screens** (a modal asking for fields);
  - **properties**.
- **Workflow editor**: a diagram editor (company-managed) or a simplified editor with **rules** on transitions (team-managed). The 2024–25 new workflow editor has a canvas with drag-to-connect.
- **Resolution field**: separate from status. "Done" without a resolution counts as unresolved, a famous foot-gun.
- **Workflow schemes** map work type → workflow per space. **Rovo admin skills** (Summer 2026) change workflows and permissions from chat.

### Epic 5: JQL (Jira Query Language)

Syntax: `field operator value [AND|OR|NOT …] [ORDER BY field ASC|DESC]`, with parentheses, quoted values and custom fields by name or `cf[10010]`.

| Part | Members |
| --- | --- |
| Operators | `=`, `!=`, `>`, `>=`, `<`, `<=`, `~` (contains, text), `!~`, `IN`, `NOT IN`, `IS`, `IS NOT` (with `EMPTY`/`NULL`), `WAS`, `WAS IN`, `WAS NOT`, `WAS NOT IN`, `CHANGED` |
| History predicates | `AFTER`, `BEFORE`, `DURING (d1, d2)`, `ON`, `BY user`, `FROM`, `TO` (e.g. `status CHANGED FROM "In Progress" TO Done DURING (startOfWeek(), now())`) |
| Keywords | `AND`, `OR`, `NOT`, `EMPTY`, `NULL`, `ORDER BY` |
| Relative dates | `-1d`, `-2w`, `"-4h 30m"`, `startOfDay(-1)` |
| Functions, users | `currentUser()`, `membersOf("group")`, `currentLogin()`, `lastLogin()`, `approver()` |
| Functions, sprints | `openSprints()`, `closedSprints()`, `futureSprints()` |
| Functions, versions | `releasedVersions()`, `unreleasedVersions()`, `earliestUnreleasedVersion()`, `latestReleasedVersion()` |
| Functions, dates | `now()`, `startOfDay()`, `endOfDay()`, `startOfWeek()`, `endOfWeek()`, `startOfMonth()`, `endOfMonth()`, `startOfYear()`, `endOfYear()` (all with offsets like `(-1)` or `("+2w")`) |
| Functions, links and history | `issueHistory()` (recently viewed), `linkedIssues(key, "blocks")`, `updatedBy(user, from, to)`, `watchedIssues()`, `votedIssues()`, `issuesWithRemoteLinksByGlobalId()` |
| Functions, structure | `standardIssueTypes()`, `subtaskIssueTypes()`, `componentsLeadByUser()`, `projectsLeadByUser()`, `projectsWhereUserHasPermission()`, `projectsWhereUserHasRole()`, `cascadeOption()` |
| Not native (Marketplace: ScriptRunner, JQL Search Extensions) | `subtasksOf()`, `parentsOf()`, `hasLinks()`, `issueFieldMatch()` regex, `lastComment` |

The editor has autocomplete for fields, operators and values, a syntax check with a red underline, and a "basic" mode of dropdown chips. **Natural language to JQL** (Atlassian Intelligence 2023, Rovo since 2025): type "bugs assigned to me updated this week" and the generated JQL is shown for editing. The Summer 2026 unified List view takes JQL or natural language in the same box.

### Epic 6: Filters, List view and dashboards

- **Saved filters**: a JQL query plus name, owner, share permissions (user, group, space, public) and subscriptions (email on schedule). Filters feed boards, dashboards, plans, automation and Confluence macros.
- **List view (Summer 2026)**: merges the old List and All Work views. It offers JQL or natural language, parent/child hierarchy, inline editing, grouping, column picker and saved custom views.
- **Dashboards**: a grid of gadgets in 1–3 columns. Gadgets include filter results, pie chart, two-dimensional filter statistics, created vs resolved, average age, recently created, sprint burndown, sprint health, heat map, time since, road map, activity stream and assigned to me, plus Marketplace gadgets. Shareable and auto-refreshing. Often described as dated.
- **For You page (Spring 2026)**: a personal start page with recent items, assigned work, mentions and Rovo suggestions.

### Epic 7: Timeline, Plans (Advanced Roadmaps) and dependencies

| Feature | Plan | Detail |
| --- | --- | --- |
| Timeline (per space) | All plans | Epics as bars (start to due) with child items expandable under them, progress bar by status category, drag bars, Weeks/Months/Quarters zoom, sprints row, releases row, "today" line. Dependencies (blocks) shown as connectors on Standard+. Up to 5,000 items. |
| Plans | Premium/Enterprise | Cross-space plans with sources (spaces, boards, filters) and a configurable hierarchy (Initiative > Epic > Story > Subtask), list plus timeline in one screen, field columns (estimate, team, sprint, release, dates, custom fields), group by team, release, sprint, label or assignee, colour by status, team, label or priority. |
| Scenarios and sandbox | Premium | Edits in a plan stay local to the plan until **Review changes → Save to Jira**. Multiple scenarios compare what-if variants. This is a staging and commit model, conceptually close to our dry run. |
| Auto-scheduler | Premium | Schedules unscheduled items into sprints and releases by rank, dependencies, team capacity (points per sprint or hours per week) and estimates. It shows a preview of the changes before committing. |
| Teams and capacity | Premium | Atlassian Teams with members and weekly hours; capacity per sprint is visualised as a bar (green, amber, red). The **Capacity view** (Summer 2026) brings this to spaces. |
| Dependencies | Premium (full) | Link types used as dependencies (blocks). Shown as lines on the timeline (red when the order is violated, i.e. a blocker ends after the dependent starts). A **dependency report** shows a graph and lanes. There is **no critical path computation** (users ask for it; Marketplace BigGantt/BigPicture fills the gap). |
| Releases in plans | Premium | Cross-space releases with fixed or relative dates; items past the release date are flagged. |
| Jira Planner (EA, Sep 2026) | Early access | A planning layer "between what a team decides to build and how agents carry out the work" *(reported, launch notes)*. |

### Epic 8: Releases and versions

- **Versions** (fix version / affects version) per space: name, start date, release date, description, status (unreleased, released, archived).
- **Releases hub**: progress per version (to do, in progress, done), warnings (open PRs, failed builds, unreviewed code via dev integrations), and "Release" with moving unresolved items.
- **Release notes** generation (template or AI), **deployments** view from CI/CD integrations, and an environments column.
- JQL `fixVersion = earliestUnreleasedVersion()`; automation trigger "Version released".

### Epic 9: Automation (Jira Automation, formerly Automation for Jira)

| Part | Members |
| --- | --- |
| Triggers | Work item created, transitioned, updated (field value changed), commented, assigned, deleted, linked; scheduled (cron or fixed interval with JQL); manual (button on a work item); incoming webhook; sprint created/started/completed; version created/released; commit, branch, PR created/merged/declined, build, deployment (dev tools); form submitted; Rovo agent completed. |
| Conditions | Field value, JQL, user condition, related work items, advanced compare with smart values, **if/else** blocks. |
| Actions | Edit, transition, assign, comment, create (incl. subtasks), clone, link, log work; send email, Slack, Teams; send web request (with response used later); lookup work items (JQL, first 100); create variable; log action; **invoke Rovo agent**; delete. |
| Branches | For related items: subtasks, parent, epic children, linked items, JQL results, "for each" over smart value lists. |
| Smart values | `{{issue.summary}}`, `{{issue.fields.priority.name}}`, `{{now.plusDays(3)}}`, `{{lookupIssues.size}}`, `{{webResponse.body}}`, with functions for dates, text, lists and math. |
| Scope | Single space, multiple spaces or global (admin). Rule actor (Automation for Jira user or a named user). |
| Audit log | Per rule run: success, some errors, no actions performed, loop detected, throttled. |
| Templates | A library of hundreds ("When all subtasks are done → move parent to Done", "Sum story points from subtasks"). |
| Limits | 65 steps per flow (500 for advanced flows), loop detection at 10, lookup work items returns the first 100, 50,000 items queued globally, 60 min processing per 12 h, concurrent flows 5/10/20/30 by plan. |
| Billing (from 3 Dec 2026) | Steps per month: Free 150 per subscription, Standard 400 per user, Premium 750 per user, Enterprise 1,000 per user; overage $0.50 per 1,000 steps, otherwise flows stop at the limit. Earlier: "rule runs" (100 on Free, 1,700 on Standard, 1,000 per user on Premium). |

### Epic 10: Atlassian Intelligence → Rovo (AI)

| Capability | Since |
| --- | --- |
| Natural language to JQL; summarise comments; generate or improve description; AI work breakdown (suggest child items for an epic) | 2023–24 (Atlassian Intelligence) |
| Rovo (search, chat, agents) included in paid Cloud plans | Apr 2025 |
| Rovo agents in Jira, e.g. Work Item Planner, Readiness Checker, Backlog Groomer; custom agents in Rovo Studio | 2025 |
| Rovo Dev (coding agent: plan, code and PR from a work item; CLI) | 2025; inside Jira Summer 2026 |
| Rovo search in Jira (natural-language search returning items or a summarised answer) | Spring 2026 |
| Agents in Jira: assign work items to agents, agents as collaborators | Spring 2026 |
| Delivery Agent: health checks, standup digests, stakeholder updates | Summer 2026 |
| Generated spaces; Rovo admin skills (workflows, permissions); Loom → dev-ready work items; formula fields from plain language | Summer 2026 |
| Field suggestions on create (only when confident, never auto-filled) | Oct 2026 |
| Agents page in Space Settings: enable Atlassian, Studio and Marketplace agents, triggers, space prompts, **autonomy controls and auto-approval rules** | Oct 2026 |
| Agents usage dashboards: active users, sessions, cycle time; Rovo explains trends | Oct 2026 |
| BearQ testing agent | Sep 2026 |
| Remote MCP server for Jira and Confluence (Atlassian Rovo MCP) | 2025 beta; widely used in 2026 |
| Rovo credits | From 3 Dec 2026: 25 per user on Standard, 70 on Premium, 150 on Enterprise, none on Free; a basic chat answer costs 10 credits; overage $0.01 per credit, **on by default**. |

### Epic 11: Keyboard shortcuts

The official page now lists only a core set: `?` shortcuts dialog, `c` create, `j`/`k` down/up, `n`/`p` next/previous column, `o` open, `a` assign, `i` assign to me, `m` comment. Long-standing shortcuts that still work in Cloud *(observed)*:

| Key | Action |
| --- | --- |
| `/` | Quick search |
| `.` | Command / operations palette on the selected work item |
| `[` | Collapse or expand the sidebar |
| `g` then `d` | Go to dashboards |
| `g` then `a` | Go to boards (agile) |
| `g` then `i` | Go to search / list (issue navigator) |
| `g` then `g` | Administration search |
| `e` | Edit work item |
| `l` | Edit labels |
| `s` then `t` / `s` then `b` | Send to top / bottom of the backlog |
| `t` | Toggle detail view on a board |
| `-` | Collapse or expand all swimlanes |
| `z` | Presentation (full-screen) mode on a board |
| `1` / `2` / `3` | Switch to backlog / active sprint / reports |
| `⌘/Ctrl + ⏎` | Submit a form or comment |
| `Esc` | Close a dialog or detail view |

Some shortcuts need modifiers that differ by browser and OS (for example Ctrl + Alt on Safari/macOS). Shortcuts can be turned off under Help → Keyboard shortcuts.

### Epic 12: Changelog, last 12 months (Dec 2025 – Nov 2026)

| When | Change |
| --- | --- |
| Late 2025 | Projects renamed to **spaces** in the UI (following the 2025 issues → **work items** rename). |
| 2026 | Seasonal releases introduced; beta features management page in admin. |
| Spring 2026 (GA by early May) | Rovo search in Jira, agents in Jira, the **For You** page, guest access, better admin controls. |
| Summer 2026 (announced 5 Aug, GA end of Aug) | 15 capabilities including the Delivery Agent, generated spaces, rebuilt core views (work item, list, search, board, backlog), unified List view (JQL or NL, hierarchy, inline edit, saved views), rebuilt team-managed board (faster, swimlanes, subtasks on cards, inline edit, no caps), Capacity view, formula fields, Rovo admin skills, Loom → work items, Rovo Dev in Jira. |
| 4 Sep 2026 | Jira Planner early access. |
| 16 Sep 2026 | BearQ testing agent for Jira. |
| 13 Oct 2026 | Price change (Standard $9.05 → $9.70, Premium $18.30 → $19.60 at the 1–100 user tier). |
| 26 Oct 2026 | Redesigned work item view (classic view still selectable); Space Policies; global statuses in team-managed spaces; field suggestions; custom space templates on all paid plans; modern board for company-managed spaces (22 % faster, continuous scroll, no 5,000-item cap, subtask and epic cards, more grouping, column and card controls); Agents page in Space Settings; agents usage dashboards. |
| 3 Dec 2026 (announced) | Usage billing for automation steps and Rovo credits. |
| Q4 2026 roadmap | Rovo trends dashboard, Rovo Chat sensitive-data blocking, IRAP assessment for Rovo. |

### Epic 13: Pricing (from 13 Oct 2026, monthly, per user, 1–100 users)

| Plan | Price | Notes |
| --- | --- | --- |
| Free | $0, up to 10 users | 150 automation steps per month per subscription, no Rovo credits, 2 GB storage, community support |
| Standard | $9.70 ($8.20 for users 101–250, $6.85 above 250) | 400 steps per user, 25 Rovo credits per user, user roles, data residency, 250 GB |
| Premium | $19.60 | Plans (Advanced Roadmaps), 750 steps per user, 70 credits, sandbox, release tracks, 99.9 % SLA, unlimited storage |
| Enterprise | Contact sales (annual, 801+ users) | 1,000 steps per user, 150 credits, Atlassian Guard, multiple sites, 99.95 % SLA |

The headline price rose about 7 % in Oct 2026, after earlier yearly increases. Many 2026 guides still quote the outdated $7.91 / $14.54 figures.

## What users love

- **It models anything.** Issue types, workflows and fields fit regulated, multi-team and multi-space work; "if it can't be done in Jira, it can't be done".
- **JQL.** Power users love one query language that drives boards, dashboards, alerts and automation.
- **The ecosystem**: Marketplace apps (ScriptRunner, Tempo, BigPicture, Xray, Structure), dev integrations (GitHub, Bitbucket, GitLab: branches, PRs, builds and deployments on the work item).
- **Automation** with smart values and branches replaces scripts for most teams.
- **Plans** for program managers: cross-team timelines, capacity and scenarios with staged commits.
- **Audit trail**: complete history per work item, which compliance teams want.
- **Scrum reports** (velocity, burndown, control chart) out of the box.

## What users hate / limits

| Complaint | Evidence |
| --- | --- |
| **Slowness** | HN, 2020: a backlog at 186 requests and 9.4 s. HN 2023: "90 % of my Jira problems come down to it being slow". HN 2026: "horrendously slow for what it does", "one of the slowest apps I've used". Forum threads from 2020 to 2025 ("Why in 2020 is Atlassian-hosted Jira so slow", "Jira and Confluence Cloud is toooooo slow", "Lately Jira is super slow", Sep 2025). The 2026 rebuild of core views and boards (22 % faster) is Atlassian's answer. |
| **Complexity** | Several fields and modals for one action; transition screens; the resolution foot-gun; statuses not mapped to columns vanish; "byzantine process flows". |
| **Configuration hell** | Schemes for workflows, screens, field configurations, permissions, notifications and work types, per space. Admin screens "take minutes to open" with field bloat (Atlassian's own bloat article); Atlassian built optimisation tools and admins have removed "tens of millions" of unused fields and work types. Company-managed vs team-managed is a permanent fork in features. |
| **Built for managers, not makers** | "The complexity is by design, because Jira is marketed to managers." It is felt as surveillance and process theatre; tickets drift from reality because updating them is costly. |
| **Price and metering** | Yearly price rises, Premium needed for Plans, and from Dec 2026 metered automation steps and Rovo credits with **overage on by default**. |
| **Search** | Text search (`~`) is token-based and weak; "search is mediocre". |
| **Weak native hierarchy queries** | `subtasksOf`/`parentsOf` need paid apps; no critical path; story points do not roll up. |
| **UI churn** | Constant redesigns (new issue view, new navigation 2025, work item view Oct 2026) move buttons; admins must opt teams in or out. |
| **Notifications noise** | Emails for every field change; bulk updates spam watchers. |
| **Cloud lock-in** | Data Center end of life (announced 2025–26, with the end of new sales) pushes everyone to Cloud; there is no offline mode; the export is CSV/XML. |

G2 rates Jira about 4.3/5 (6k+ reviews) and Capterra about 4.4/5 (14k+). The recurring cons are "steep learning curve", "overwhelming for small teams", "slow/laggy", "expensive with add-ons" and "admin overhead".

## Interaction notes: what to take from Jira's board, and what not to

```mermaid
flowchart LR
    d["Drag card to column"] --> q{"Exactly one transition<br/>to a mapped status?"}
    q -- yes --> s{"Transition has a screen<br/>or validator?"}
    q -- several --> p["Status picker popover"] --> s
    q -- none --> x["Column greyed during drag<br/>(drop refused)"]
    s -- no --> ok["Optimistic move + rank between neighbours"]
    s -- yes --> m["Modal: required fields<br/>(resolution, comment)"] --> ok
```

Take:

1. **Show invalid drop targets while dragging.** Columns without a valid transition grey out as soon as the drag starts, so you never drop into an error.
2. **Rank is separate from column.** Order within a column persists (LexoRank) and is shared by board and backlog; "send to top/bottom" exists for the keyboard.
3. **Lanes are queries.** "Expedite" as a JQL lane on top (`priority = Highest`) is Kanban's class-of-service in one line. Lanes collapse and show counts.
4. **WIP has both min and max**, and the whole column tints. The signal is ambient, not a number you have to read.
5. **Days in column dots** make ageing visible without opening anything.
6. **Flag** as a one-key "impeded" signal (yellow card) separate from status.
7. **Quick filters as chips** in the header; assignee avatars as a filter row (one click to see one person's work).
8. **Detail panel on the right** keeps the board visible (we already do this with the Inspector).
9. **Staged edits in Plans** (review changes → save) map well to agent dry runs.

Avoid:

1. **Modal transition screens** in the middle of a drag. Use a non-blocking inline prompt on the dropped card instead.
2. **Board = filter + column mapping**, where items silently disappear when unmapped. Always show an "unmapped" column (we already do this for unknown statuses).
3. **Card text truncation and key-first layouts.** Jira cards lead with IDs, icons and lozenges, and the title loses. Trello leads with the title.
4. **Configuration as a separate admin world.** Every view setting should be adjustable in place, on the view.

## Gap vs UnboundSlate

Legend: ✅ have it, ◐ partly, ✗ missing. Our state is from `src/work/Board.tsx`, `docs/work.md`, `docs/work-automation.md` and parity Epic 3.

| # | Jira capability | Us | Notes |
| --- | --- | --- | --- |
| 1 | Hierarchy initiative → epic → story → subtask | ✅ | `relations: parent`; Outline with progress and point roll-up (Jira does not roll up natively). |
| 2 | Custom work types | ◐ | `type:` frontmatter is free, but there are no type icons or per-type fields. |
| 3 | Blocks / blocked-by links and dependency lines | ✅ | Gantt arrows; Amber along the critical path. |
| 4 | Critical path | ✅ | We have it; Jira does not (Marketplace only). |
| 5 | Backlog with ranked list and sprint containers | ✗ | No sprints, no rank. |
| 6 | Sprints, velocity, burndown | ✗ | Story points exist; no sprint object or reports. |
| 7 | Rank inside a column, send to top/bottom | ✗ | A drop only changes the column value. |
| 8 | Columns mapped to statuses, editable | ✅ | Edit columns, unknown statuses get a column. |
| 9 | WIP max, column tint | ◐ | Max only, Amber count, no column tint, no min; per machine. |
| 10 | Swimlanes by query, assignee, epic; collapsible with counts | ◐ | Client or parent only; no collapse, no count, no query lanes. |
| 11 | Quick filter chips and assignee avatar filter | ✗ | No filters on the Board. |
| 12 | Card layout configuration (extra fields, colour by rule) | ◐ | Fixed card anatomy; tags get stable colours. |
| 13 | Days in column, flagged | ✗ | |
| 14 | Inline create in a column | ✗ | ⌥Space / ⌘K only. |
| 15 | Inline edit on card (summary, assignee, points, dates) | ✗ | Inspector only. |
| 16 | Invalid drop targets shown while dragging | ✗ | All columns accept everything (fine for free statuses; matters once transitions exist). |
| 17 | Workflows with transitions, conditions, validators | ✗ | Free status changes; rules can react after the fact. Deliberately simpler. |
| 18 | JQL-like query language | ◐ | Table filters (text, state, overdue, critical, blocked, no dates) and saved views; no query language over frontmatter. |
| 19 | Natural language → query | ✗ | |
| 20 | Saved filters shared across views | ◐ | Saved table views per machine. |
| 21 | Dashboards with gadgets | ✗ | Matrix and My Day only. |
| 22 | Timeline / Gantt with drag, zoom, today | ✅ | Days/Weeks zoom; Jira also has Months/Quarters. |
| 23 | Plans: cross-project timeline, teams, capacity | ◐ | Cross-client scope exists; no capacity or levelling ("two tasks on the same day are not levelled"). |
| 24 | Scenarios / staged changes with review | ◐ | Agents have a dry run; there is no human-facing scenario mode in Gantt. |
| 25 | Auto-scheduler | ◐ | CPM schedule computes dates but does not write them as a plan. |
| 26 | Releases / versions | ◐ | Milestones in Gantt; no version object or release hub. |
| 27 | Automation triggers, conditions, actions | ◐ | 5 triggers, client/tag conditions, 6 actions; no scheduled trigger, no if/else, no web request, no smart values beyond `{{task}}`. |
| 28 | Automation audit log and loop protection | ✅ | Recent runs plus undo per run (Jira has no undo); loop depth 3. |
| 29 | Dev integration (branches, PRs, builds) | ◐ | GitHub issues, PR status and comments; no branches, builds or deployments. |
| 30 | Agents as assignees with autonomy controls and auto-approval | ◐ | MCP with dry run, audit and undo; no "assign to agent" on a task, no per-space autonomy setting. |
| 31 | Delivery agent (standup digest, health checks) | ✗ | |
| 32 | Field suggestions on create | ✗ | |
| 33 | Keyboard: j/k, n/p columns, o, a, i, m, c | ✗ | Board has no keyboard model (Outline has). |
| 34 | Speed at scale | ✅ (potential) | Local Rust index, no network. Not yet measured for boards with thousands of cards (no virtualisation). |
| 35 | Configuration in the data, not in admin schemes | ✅ | Frontmatter plus `automations.json`; board config is still in `localStorage`. |

## AI-native + local-first 10× ideas

1. **Agents as first-class assignees, locally.** `assignee: agent:researcher` on a task puts it in an "Agent" lane. The agent works through MCP with dry run, and every proposed change shows on the card as a pending diff badge ("3 changes waiting"). Autonomy per client or tag (`propose` / `apply with undo` / `apply`) lives in a vault file. That is Jira's October 2026 Agents page without the cloud, metering or credits.
2. **SlateQL: JQL over frontmatter, instant and offline.** `status != done AND client = Acme AND due < +3d AND blocked_by IS NOT EMPTY ORDER BY priority DESC`, evaluated in Rust on the index in under 10 ms. It powers board filters, lanes ("lanes by query"), saved views, automation conditions and MCP. Natural language compiles to SlateQL and shows the query for editing (Rovo's best pattern, with no credits).
3. **Scenario mode for the Gantt and board.** "Plan in a sandbox": drag bars, re-rank and reassign, then review the diff of N files and apply as one undo step. This is Jira's Plans "review changes" combined with our existing dry run. Agents can propose a scenario ("level Dana's week") that the user opens as a scenario.
4. **Delivery digest written to the vault.** A local agent writes `Daily/2026-11-26 standup.md` from the audit log, git history and work plan: what moved, what is stuck (days in column), what is late on the critical path, plus a draft client update. No cloud and no metered steps.
5. **Capacity-aware critical path.** Extend CPM with per-person working days and hours (we already have calendars) and show the levelled schedule. Jira has capacity without a critical path; Marketplace tools have a critical path without AI. We can explain *why* something is late in one sentence.
6. **Workflow rules without schemes.** Optional per-status guards in `.unboundslate/workflow.json` (e.g. "review → done needs a merged PR"). A drop that breaks a rule turns the column grey while dragging, and an agent offers to fix the precondition ("merge PR #12?"), with no modals.
7. **Rank as a fractional key in frontmatter** (`rank:`), shared by board, backlog and agents' "send to top", and git-merge-friendly. It is the basis of a real backlog plus lightweight sprints (`sprint: 2026-W48`) and a burnup computed from the audit log.
8. **Field suggestions from your own vault.** On capture, propose client, tags, parent and points from similar past tasks (local embeddings or simple TF-IDF), shown as ghost chips that ⇥ accepts. This is Jira's Oct 2026 feature, offline and explainable ("like 4 earlier tasks for Acme").

## Sources

Documentation

- JQL (advanced search): https://support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql/
- JQL functions: https://support.atlassian.com/jira-software-cloud/docs/jql-functions/
- JQL operators: https://support.atlassian.com/jira-software-cloud/docs/jql-operators/
- Keyboard shortcuts: https://support.atlassian.com/jira-software-cloud/docs/use-keyboard-shortcuts/
- Swimlanes: https://support.atlassian.com/jira-software-cloud/docs/configure-swimlanes/
- WIP limits (Kanban guide): https://www.atlassian.com/agile/kanban/wip-limits
- Work items overview: https://www.atlassian.com/software/jira/guides/issues/overview
- Advanced Roadmaps / Plans: https://support.atlassian.com/jira-software-cloud/docs/what-is-advanced-roadmaps/, https://www.atlassian.com/software/jira/guides/advanced-roadmaps/overview
- Automation triggers: https://support.atlassian.com/cloud-automation/docs/jira-automation-triggers/
- Automation service limits: https://support.atlassian.com/cloud-automation/docs/automation-service-limits/
- Rovo: https://www.atlassian.com/software/rovo
- Jira pricing: https://www.atlassian.com/software/jira/pricing
- Atlassian cloud pricing changes and FAQs: https://www.atlassian.com/licensing/future-pricing/cloud-pricing/faqs
- Atlassian cloud roadmap: https://www.atlassian.com/roadmap/cloud
- Optimisation tools for Jira (bloat, field limits): https://www.atlassian.com/blog/how-we-build/optimisation-tools-for-jira
- Pragmatic drag and drop: https://atlassian.design/components/pragmatic-drag-and-drop/about

Release notes and changelog

- Jira release notes (launch notes, Sep–Oct 2026): https://www.atlassian.com/software/jira/release → http://jira.launchnotes.io/
- Jira Summer 2026 release (5 Aug 2026): https://www.atlassian.com/blog/development/jira-summer-release
- Atlassian Community, "Introducing the Jira 2026 Summer Release": https://community.atlassian.com/forums/Jira-articles/Introducing-the-Jira-2026-Summer-Release/bc-p/3270218
- Atlassian Community, "Feature focus 2026 vol 8 July": https://community.atlassian.com/forums/discussion/3258818/feature-focus-2026-vol-8-july
- Atlassian Cloud changes Sep 14–21, 2026: https://confluence.atlassian.com/cloud/blog/2026/09/atlassian-cloud-changes-sep-14-to-sep-21-2026
- Breeze, "Atlassian pricing changes in 2026" (Oct 2026 prices, Dec 2026 usage billing): https://www.breeze.pm/articles/atlassian-pricing-changes-2026
- Atlassian Community, "Jira pricing: how much does Jira cost in 2026": https://community.atlassian.com/forums/discussion/3284604/jira-pricing-how-much-does-jira-cost-in-2026
- resolution.de, "Jira pricing plans in 2026": https://www.resolution.de/post/jira-pricing-plans/

Complaints

- HN, "I don't think people hate issue tracking system, they just hate Jira" (2026): https://news.ycombinator.com/item?id=49999769
- HN, "Why Jira Sucks" (backlog 186 requests / 9.4 s): https://news.ycombinator.com/item?id=25590846, https://news.ycombinator.com/item?id=25594451
- HN, "I fucking hate Jira": https://news.ycombinator.com/item?id=31813957
- HN, "14 years hating Jira": https://news.ycombinator.com/item?id=36380308
- HN, "Jira is a microcosm of what's broken in software development": https://news.ycombinator.com/item?id=24145665
- Atlassian Community, "Why your Jira is slow: understanding bloat": https://community.atlassian.com/forums/Jira-articles/quot-Why-Your-Jira-is-Slow-Understanding-Bloat-and-How-to-Fix-It/ba-p/3040249
- Atlassian Community, "Why in 2020 is Atlassian-hosted Jira so slow": https://community.atlassian.com/forums/Jira-Cloud-Admins-discussions/Why-in-2020-is-atlassian-hosted-JIRA-so-slow/td-p/1383475
- Atlassian Community, "Jira and Confluence Cloud is toooooo slow": https://community.atlassian.com/forums/discussion/744373/jira-and-confluence-cloud-is-toooooo-slow
- Atlassian Community, "7 reasons why use of Jira can be frustrating": https://community.atlassian.com/forums/Jira-articles/7-reasons-why-use-of-Jira-can-be-frustrating-part-2/ba-p/1013803
- InfoWorld, "How to stop hating Jira": https://www.infoworld.com/article/3397045/how-to-stop-hating-jira.html
- G2 reviews: https://www.g2.com/products/jira/reviews (blocks automated fetches; scores from earlier visits)
- Capterra reviews: https://www.capterra.com/p/19319/JIRA/reviews/ (blocks automated fetches; scores from earlier visits)

YouTube walkthroughs

- "Jira - Tutorial for Beginners in 12 MINUTES! [COMPLETE GUIDE 2025]": https://www.youtube.com/watch?v=fiWaMGCMyk8
- "How to Setup Jira for Kanban Teams [2025 Full Guide]": https://www.youtube.com/watch?v=QDEUPKTZ2as
- "How to Create Scrum Board in Jira [2025 Full Guide]": https://www.youtube.com/watch?v=d2qiXZ8jevo
- "How to Create a Jira Scrum Project 2025 (EASILY)": https://www.youtube.com/watch?v=QfzLm77N0TU
- "Jira Beginners Guide: Change from Kanban to Scrum": https://www.youtube.com/watch?v=4WUhKrBTRgA
- "Jira Kanban Tutorial": https://www.youtube.com/watch?v=KVq1ZFt-Als
- "Jira Kanban and Scrum Boards": https://www.youtube.com/watch?v=6wyfQouqqaI
- "How to Add Multiple Boards to Your Jira Project (2025)": https://www.youtube.com/watch?v=6L4w2RmHyeI
- "Create Your First Jira Project (Step-by-Step Tutorial)": https://www.youtube.com/watch?v=r6SsmfOZufE

No academic studies were used. Pixel values are *(observed)* estimates. Long-standing shortcuts not on the current help page are marked *(observed)*. The web search budget of this session ran out near the end, so the Spring 2026 detail relies on secondary summaries.
