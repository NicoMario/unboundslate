# GitHub Projects (v2): teardown

Studied: GitHub Docs (Projects, Issues, webhooks, GraphQL), the GitHub changelog from late 2024 to November 2026, GitHub Community discussions, one Hacker News thread, GitHub's own YouTube videos, and third-party reviews. Research date: 26 Nov 2026. Our side of the comparison comes from [work.md](../work.md), [work-automation.md](../work-automation.md) and the Epic 3 table in [parity.md](../parity.md).

## Summary

GitHub Projects is a **spreadsheet of issue pointers**. A project is a container that sits beside repositories. It holds *items* (issues, pull requests or project-only draft issues) and *fields*, and every item carries one value per field. Views are saved queries over that grid, shown as **Table**, **Board** or **Roadmap**, with filter, sort, group, slice and field sums. Since 2025 the issue layer underneath has grown: **sub-issues** (GA April 2025, 100 per parent, 8 levels), **issue types** (organisation-wide, one per issue), **dependencies** (blocked by / blocking, GA August 2025, 50 per relationship type), **issue fields** (typed organisation-level metadata, GA July 2026), **multi-select** (GA August 2026) and a **"relates to"** link (preview August 2026). Projects also gained a **hierarchy view** (preview January 2026, GA March 2026), **field default values** (April 2026), a **REST API** next to GraphQL (September 2025), an item limit of **50,000** per project (GA April 2025), and adjustable row heights (June 2026).

Its strengths are being next to the code (PR merged → Done needs no setup), being free, and the speed of its table. Its weak spots are a thin automation layer (six built-in workflows, beyond that Actions or GraphQL), shallow reporting, a roadmap that cannot draw dependencies, organisation-only project webhooks, and a hierarchy that only now shows up in project views. On the AI side, issues can be assigned to the **Copilot coding agent** (GA September 2025). Copilot chat drafts issue trees, the GitHub MCP server exposes Projects as three tools, and **GitHub Agentic Workflows** ("ProjectOps") lets agents update fields through capped "safe outputs". GitHub's AI acts *on GitHub's servers*. It has no offline mode and no undo across a whole agent run.

For UnboundSlate the lesson is clear. We already beat Projects on planning: CPM critical path, real dependency arrows, automations with undo, and quick capture. We lose on **iterations**, **insights charts**, **typed table columns with grouping, slicing and sums**, **project status updates**, and above all on **interop**: we do not sync Projects v2 fields, sub-issues, issue types or dependencies.

## Feature inventory

| Epic | Feature | Detail |
| --- | --- | --- |
| Views | Layouts | **Table** (high density, spreadsheet-like), **Board** (kanban, columns from a single-select or iteration field), **Roadmap** (timeline from date or iteration fields). One project has many saved views (tabs). |
| | Filter / sort / group | A filter bar with the same qualifier syntax as issue search (`assignee:`, `label:`, `iteration:@current`, `is:blocked`, …). You can group by a custom field, but not by title, labels, reviewers or linked PRs. |
| | Slice by | A side panel listing one field's values. Clicking a value filters the view, on top of the current filter. Title, reviewers and linked PRs cannot be sliced. Multi-select can be grouped and sliced since Aug 2026. |
| | Field sum | Sums number fields (plus item count) in group headers (table, roadmap) and column headers (board). |
| | Roadmap markers | Vertical markers for iterations, item dates and milestones; zoom levels; dates come from any date or iteration field. |
| | Hierarchy view | "Show hierarchy" expands sub-issues under their parent in the table (up to 8 levels). Preview Jan 2026, GA Mar 2026, on by default for new views. When sub-issues land in a filtered view, the view's filters are applied to them. |
| | Row height | Single / Medium / Tall / Extra tall in table views (Jun 2026). |
| Fields | Custom field types | Text, Number, Date, Single select, **Iteration**, plus multi-select (GA Aug 2026). Built-in: Title, Assignees, Status, Labels, Linked PRs, Milestone, Repository, Reviewers, Parent issue, Sub-issue progress. **At most 50 fields** per project, built-in ones included. |
| | Defaults | Default values for text, number and single-select fields, applied when an item is added (Apr 2026). |
| | Issue fields (org level) | Typed metadata on the issue itself, not on the project item: defaults Priority, Effort, Start date, Target date. Admins choose which fields each issue type shows. Readable and settable through the MCP server. GA Jul 2026. |
| Iterations | Iteration field | Set a start and a length (days or weeks). Three iterations are created automatically and more can be added. **Breaks** can sit between iterations. Filter with `@current`, `@previous`, `@next` and comparisons (`iteration:>"Iteration 4"`). A group header offers "Move items to…" another iteration. |
| Hierarchy | Sub-issues | Up to 100 per parent and 8 levels deep. They can cross repositories and, since Sep 2025, organisations. They inherit the parent's project and milestone by default (Sep 2025). REST API and `gh issue create --parent`. Each sub-issue has one parent. |
| | Progress | The parent shows sub-issue progress. In projects you can filter and group by parent issue and show a "Sub-issue progress" field. |
| Classification | Issue types | Organisation-wide types (Bug, Feature, Task, …), at most 25 per organisation, one per issue, settable in issue templates. |
| Relationships | Dependencies | "Mark as blocked by / blocking" in the sidebar, at most 50 per type. Search with `is:blocked`, `is:blocking`, `blocked-by:`, `blocking:`. Shown in projects. API and `issue_dependencies` webhook. GA Aug 2025. |
| | Relates to | A non-blocking link between two issues (preview Aug 2026). |
| Automation | Built-in workflows | *Item added* → set field. *Item closed* → Status (on by default). *Pull request merged* → Done (on by default). *Auto-close issue* when Status changes. *Auto-archive* by filter. *Auto-add* from a repository by filter. A "Sync with issue status" setting keeps Status in line with issue state. |
| | Auto-add limits | Auto-add workflows per project: Free 1, Pro 5, Team 5, Enterprise Cloud and Server 20. |
| | Beyond built-ins | GitHub Actions plus the GraphQL or REST API. The default `GITHUB_TOKEN` cannot reach Projects, so a PAT or a GitHub App token is needed. |
| Insights | Charts | **Current** charts (bar or column by any field, for example items per assignee or per iteration) and **historical** charts (X axis = time; default burn-up; Open / Completed / Closed PRs / Not planned). Charts can be filtered, everyone who can see the project sees them, and archived or deleted items are not tracked. |
| Communication | Status updates | Project-level status (On track, At risk, …), start and target date, a Markdown message. Shown in the side panel, the header and project lists. Webhook `projects_v2_status_update`. |
| | Release info | An issue's Development section shows the first release that contained its linked PR, marked "Latest" or "Pre-release" (Apr 2026). |
| Templates | Project templates | Organisation templates, or a project marked as a template. A copy includes views, fields, draft issues, workflows (except auto-add) and insights. |
| Items | Draft issues | Project-only items with a title and body, which can later be converted into a repository issue. |
| Scale | Limits | 50,000 items per project, archive included (raised from 1,200; preview Feb 2025, GA Apr 2025). 50 fields. We found no published limit on the number of views. |
| AI | Copilot coding agent | Assign an issue to Copilot from the issue, from Projects, from Mobile, or by putting `@copilot` in an issue template's assignees (Mar 2026). Copilot opens a PR. GA Sep 2025 for paid Copilot plans. |
| | Copilot issue drafting | Chat drafts issues or a whole parent/sub-issue tree from a prompt or screenshot. You review, then create. It can also link new issues to existing ones and assign Copilot. |
| | GitHub MCP server | A Projects toolset (Oct 2025), merged into three tools (list, get, write items) in Jan 2026 to save about 23k context tokens. Issue fields joined in Jun/Jul 2026. The toolset is not on by default. |
| | Agentic Workflows "ProjectOps" | Agents read project state and write only through **safe outputs** (`update-project`, `create-project-status-update`, `create-project`, `add-comment`), with `max` caps and allowlists. The recommendation is to apply low-risk changes automatically and only *suggest* priorities and dates. |
| | Copilot app "Projects" | Not GitHub Projects. These are goal-driven agent workspaces in the Copilot app (preview Oct 2026) that coordinate several agents and return PRs. The name collides with GitHub Projects. |

### Changelog, last ~12 months (Dec 2025 – Nov 2026)

| Date | Change |
| --- | --- |
| 15 Jan 2026 | Hierarchy view in Projects (public preview) |
| 28 Jan 2026 | MCP server: Projects tools merged into three, OAuth scope filtering |
| 12 Mar 2026 | Issue fields: limited public preview |
| 19 Mar 2026 | Hierarchy view GA; `@copilot` as an assignee in issue templates; maintainers may open blank issues |
| 9 Apr 2026 | Default values for project fields; release info in the issue sidebar |
| 21 May 2026 | Issue fields: public preview for all organisations (REST support for setting values) |
| 18 Jun 2026 | Duplicate detection (preview); issue fields in the MCP server |
| 25 Jun 2026 | Saved views for repository issues (preview); Projects in the issues sidebar; adjustable row heights |
| 2 Jul 2026 | Issue fields GA (more than 40k organisations in preview); public-project visibility controls |
| 7 Aug 2026 | "Relates to" relationship (preview); multi-select fields GA (group, slice, copy/paste) |
| 28 Oct 2026 | Copilot app Universe release: agent "Projects", computer use (separate product) |

Earlier context: sub-issues, types and search GA (Apr 2025), dependencies GA (Aug 2025), REST API for Projects (Sep 2025), Copilot coding agent GA (Sep 2025).

## What users love / hate

**Love**
- It lives next to the code. *Item closed* and *PR merged → Done* work without setup, and an issue can be in several projects at once (GitHub docs, [dev.to review](https://dev.to/pickuma/github-projects-review-can-built-in-project-management-replace-jira-4pol)).
- It is free and good enough for developer-only teams. Reviewers say the fields "cover the 80 percent of cases that matter" (same review). G2 compares it with Linear on [G2](https://www.g2.com/compare/github-vs-linear).
- The table is fast, and filters use the same query language as issue search.
- The 2025 issue overhaul (sub-issues, types, boolean search) drew 368 points and 206 comments on [Hacker News](https://news.ycombinator.com/item?id=42725692), and much of the response welcomed it.

**Hate** (first-hand quotes from [Community #154148](https://github.com/orgs/community/discussions/154148) and HN unless noted)
- **"Too spartan to be useful"** (HN). Some fear the opposite: "GitHub is becoming Jira!" (HN).
- **Automation "feels half-baked"**. People ask for more triggers and webhooks, and anything custom means Actions plus GraphQL.
- **The filter lacks AND / OR / parentheses** in project views, although issue search has them.
- **Hierarchy gaps.** There is no multi-level grouping. Issues whose parent sits outside the project go unnoticed. Closing a parent does not close its children. Each issue has only one parent. People hit the **100 sub-issue cap**. They want nested rows in the table ([#161692](https://github.com/orgs/community/discussions/161692); now partly solved by the hierarchy view, [#184225](https://github.com/orgs/community/discussions/184225)).
- **No dependency lines on the roadmap.** Users want to "visualize sub-issues and dependency/blockers directly on the roadmap", and dependencies were "the last piece to the puzzle".
- **A project needs a repository and an organisation.** Users want projects without a repository for client work. Issue types exist only for organisations, and project webhooks are organisation-only.
- **Reporting is thin.** There is no velocity, no cycle time and no cross-project portfolio, so teams export data. G2 reviews of GitHub as a whole say issue and project management "can feel limited … especially when tracking complex workflows or dependencies" ([G2 GitHub reviews](https://www.g2.com/products/github/reviews)).
- **Hard for non-developers**, and there is no cheaper seat for project managers (HN).
- **Reddit:** we could not verify any Reddit thread first-hand, because our search tools did not return reddit.com pages. The only Reddit summary we found is a vendor blog ([ONES](https://ones.com/blog/lessons-from-reddit-real-teams-using-github-as-a-pm-tool/)) that cites no threads. It lists missing cross-project visibility, weak reporting, manual velocity tracking and parallel Trello boards for designers. Treat it as second-hand.

## Interaction / design notes

- **The table is the core screen.** Board and roadmap are just other layouts of the same view, so switching layout keeps the filter, grouping and fields. *For us:* Board, Table and Gantt should share one view state (filter, group, saved name). Today each keeps its own.
- **View tabs** across the top. A dirty view shows a "Save changes" affordance, and unsaved filter edits stay visible but are not committed. This is a calm pattern worth copying.
- **Slice panel = a facet list on the left.** One click gives a filtered sub-view without editing the query. It feels like Linear's sidebar filters and suits keyboard use: ↑↓ through the values.
- **Group header with sums and "Move items to…"** turns re-planning a sprint into a one-click bulk operation.
- **Inline editing everywhere.** Cells are editable with copy/paste of values (multi-select gained it in 2026), and a whole column can be filled by pasting.
- **The hierarchy toggle** lives in the View menu, not in a separate view type: hierarchy is a *display mode* of the table.
- **Roadmap** = bars from two date fields (or one iteration field) and markers for iterations and milestones. There are no dependency arrows and no critical path. That is GitHub's most visible planning gap and our strongest differentiator.
- **Status update** is a small side-panel composer (status, dates, Markdown). It is cheap to build and high in perceived value for client reporting.
- Linear-like calm comes from density, not decoration. GitHub's table has none of Linear's ⌘K-everything flow; the Command Palette exists, but project actions are mouse-first. We can win on keyboard flow.

## Architecture notes

```mermaid
flowchart LR
    owner["Owner (user or org)"] --> p["ProjectV2<br/>number, title, readme,<br/>closed, template"]
    p --> f["fields: ProjectV2Field | SingleSelectField(options) |<br/>IterationField(iterations, breaks)"]
    p --> v["views (ProjectV2View): layout, filter, group, sort"]
    p --> i["items (ProjectV2Item)"]
    i --> c["content: Issue | PullRequest | DraftIssue"]
    i --> fv["fieldValues: Text | Number | Date |<br/>SingleSelect(optionId) | Iteration(iterationId)"]
    c --> rel["Issue: subIssues, parent, issueType,<br/>blockedBy/blocking, issue fields"]
```

- **The item is a join row.** A ProjectV2Item points at content (an issue or PR, which live in a repository) and stores the *project-scoped* field values. The same issue in two projects is two items with independent Status values. Assignees, labels, milestone and repository belong to the *issue*, and `updateProjectV2ItemFieldValue` cannot set them (use `updateIssue` or `addAssigneesToAssignable`).
- **Main mutations:** `createProjectV2`, `updateProjectV2`, `addProjectV2ItemById` (idempotent: a duplicate returns the existing item id), `addProjectV2DraftIssue`, `updateProjectV2ItemFieldValue`, `deleteProjectV2Item`. You **cannot add and update in one call**: add first, then set the fields. Single-select and iteration values are set by **option or iteration id**, not by name. Fields must be looked up first, and option ids change if the options are rebuilt.
- **Auth:** the `read:project` scope (read) or `project` (write). GitHub Actions' `GITHUB_TOKEN` has no access to Projects. Whether *fine-grained* PATs cover user-owned projects needs checking before we build; our token today has Issues rights only.
- **REST (Sep 2025):** list and get projects, fields and items; add or remove issues and PRs; update field values. It is enough for a sync that does not need view metadata.
- **Webhooks:** `projects_v2`, `projects_v2_item` (created / edited / archived / converted / reordered / deleted / restored; the item event carries old and new values of custom fields) and `projects_v2_status_update` are **organisation-only**. `sub_issues` (parent/sub added or removed) and `issue_dependencies` (blocked_by / blocking added or removed) are available on repositories too. A local app cannot receive webhooks anyway (see work.md), so a sync must poll. GraphQL has no "items changed since" filter on items, so the realistic approach is to page through items sorted by `updatedAt` and stop at the last cursor or time we saw.
- **Agent writes are gated outside the API.** ProjectOps adds the policy layer (`max` writes, allowlists, suggest vs apply) in the workflow runner, not in GitHub. It is the closest thing to our dry run, audit and undo, but it has no undo.

## Gap vs UnboundSlate

✅ we have it (equal or better) · ◐ partial · ✗ missing. Sources: work.md, work-automation.md, parity.md.

| Area | GitHub Projects | UnboundSlate today | |
| --- | --- | --- | --- |
| Table view | Spreadsheet with custom typed columns, inline editing, paste | Fixed columns (task, state, start, due, slack, priority, points), sortable; typed columns exist only in Databases (parity E3.2) | ◐ |
| Board view | Columns from a single-select or iteration field, field sums | Columns by status (editable), priority, client, assignee, tag or any frontmatter field; swimlanes; WIP limits; point sums | ✅ |
| Roadmap / timeline | Bars from date or iteration fields, markers | Gantt with CPM schedule, critical path, dependency arrows, milestones, drag start and duration | ✅ (better) |
| Hierarchy | Sub-issues, 100 per parent, 8 levels, hierarchy view, progress | Outline Client → Initiative → Epic → Story → Subtask with progress, keyboard, point roll-up; no cap documented | ✅ |
| Group by arbitrary field in table | Yes, with sums | Table has filters but no grouping; Board groups by any field | ◐ |
| Slice panel | Yes | No | ✗ |
| Field sum | Any number field | Story points only (board header, outline roll-up) | ◐ |
| Custom field types | Text, number, date, single and multi select, iteration | Any frontmatter key (untyped in the task table); typed in Databases | ◐ |
| Field default values | Yes (Apr 2026) | Automation "task created → set field" achieves the same | ✅ |
| Iterations / sprints with breaks | Yes, `@current` filter, bulk move | No iteration concept | ✗ |
| Issue types | Organisation-wide, one per issue | Node types initiative / epic / story / task / subtask / bug / milestone | ✅ locally, ✗ synced |
| Dependencies | Blocked by / blocking, search, shown in projects | `blocked_by` / `blocks` relations drive CPM; not synced with GitHub dependencies | ✅ locally, ✗ synced |
| Built-in workflows | Closed → Status, PR merged → Done, auto-close, item added | Rules: status changed, created, due passed, PR merged, issue closed → set status / field / tag / move / template / checklist, with undo | ✅ (better) |
| Auto-add from repository by filter | Yes (1 to 20 per plan) | Every issue of a mapped repository is imported; no filter | ◐ |
| Auto-archive | By filter | Not documented ("Show N done" toggle only) | ✗ |
| Insights (current and historical charts) | Burn-up, bar or column by field | Matrix and Today; no charts over time | ✗ |
| Status updates | On track / At risk + Markdown | None | ✗ |
| Project templates | Views, fields, drafts, workflows | Page-from-template action only; no project or view template | ✗ |
| Saved views | Shared, per project | Table only, stored per machine in localStorage | ◐ |
| Draft issues → convert | Yes | Local tasks + "Create issue in owner/repo" | ✅ |
| GitHub Issues two-way | Native | Title, body (once), labels, milestone, state, comments, PR status; **assignee not pushed** | ◐ |
| Projects v2 field sync | Native | None (parity: no Projects v2 sync) | ✗ |
| Sub-issue / type / dependency sync | Native | None; hierarchy is local relations only | ✗ |
| Webhooks / real time | Org webhooks | Polling every 5 min, on status change, and on demand | ◐ (by design) |
| GitHub App auth | Yes | PAT in the Keychain only (parity E3.3) | ✗ |
| Assign to Copilot coding agent | Yes | Agents over MCP with dry run, audit and undo; no handoff to a cloud coding agent | ◐ |
| Agent access | MCP server (3 project tools), ProjectOps safe outputs | MCP `get_work_plan`, `quick_capture`, `upsert_task`, `upsert_automation`; dry run, log, undo | ✅ (better: undo) |
| Quick capture with natural language | Copilot chat drafts (online) | ⌥Space, rule-based, offline, English only | ✅ |
| Recurring items | No | Calendar and completion based | ✅ |
| Advanced filter (AND / OR) | In issue search, not in project views | Fixed filter set | ◐ |
| Multi-user, permissions, public projects | Yes | Single user, local | ✗ (out of scope) |
| Scale | 50k items per project | 25k-file vaults "not measured" (parity NFR) | ◐ |

## AI-native + local-first 10× ideas

1. **"Projects as a lens": two-way Projects v2 field sync.** Map project fields to frontmatter (`Status` → `status`, `Iteration` → `iteration`, single select → value, number → number), keep option and iteration ids in `.unboundslate/github.json`, poll items by `updatedAt`, and push through `updateProjectV2ItemFieldValue` (add, then update). Conflicts follow the same rules table as issues. That closes the biggest interop gap, and the vault stays the source of truth.
2. **Dependency-aware roadmap for any GitHub repository.** Pull GitHub `blockedBy` / `blocking` and sub-issues into `relations`, and the existing CPM engine immediately shows a critical path and slack for GitHub-only teams. This is what users are asking GitHub for. The wedge is: "open your repository in UnboundSlate and see what will be late".
3. **Iterations that know your calendar.** Add an iteration field with breaks (GitHub parity), but compute capacity from the Calendar (Epic 4) time blocks and holidays. An agent's "Plan sprint" then proposes which items fit, as a **dry-run diff** (moves, slack changes, what turns critical), applied as one undo step. GitHub's iterations are only date ranges.
4. **Free historical insights from local history.** Every task change already goes through the indexer and the agent log. Store a compact status event stream, and burn-up, cycle time, lead time and throughput come out of it with no server. Archived items keep counting, which GitHub insights does not do. Charts render offline in Table and Today.
5. **Agent status updates.** "Draft this week's update for Acme" builds On track / At risk from slack and late items in the CPM result plus the done list since the last update. It writes a Markdown note and can optionally post a `projects_v2` status update through GraphQL. It is reviewable, logged and undoable.
6. **Delegate to a coding agent from the Board.** A column or a ⌘K action "Hand to agent" creates or links the issue and assigns it to Copilot (or runs a local Claude Code agent against the repository). The existing PR status sync then moves the card when the PR merges. We are the local cockpit for cloud agents.
7. **Natural-language views stored in the vault.** ⌘K "blocked bugs for Acme due this sprint, grouped by assignee" compiles into a typed view definition (`.unboundslate/views/*.json`), not localStorage. It syncs with the vault, agents can read it, and it can share state across Board, Table and Gantt. That fixes the "saved views are per machine" caveat.
8. **Safe outputs, but with undo.** Copy ProjectOps' policy model: per-agent `max` writes, field allowlists, and suggest-only for dates and priority. Ours is stronger because every applied batch is already one undo step and an audit entry, so we can say "agents may auto-apply low-risk edits" honestly.
9. **Slice panel + group sums as one keyboard surface.** A left facet list (`S` to focus, ↑↓ to slice, ⏎ to pin as a view) with live sums for points or estimate per group. That is Linear-calm density on top of GitHub's best interaction idea.
10. **No caps.** Local relations have no 100-children or 8-level limit, can have several parents (the "relates" and "blocks" graph), and work for personal repositories (GitHub's issue types are organisation-only). Say so plainly in the GitHub import dialog.

## Sources

Docs (docs.github.com)
- About Projects: https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects
- Quickstart for Projects: https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/quickstart-for-projects
- Built-in automations: https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-built-in-automations
- Adding items automatically (auto-add limits per plan): https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/adding-items-automatically
- Automating with Actions: https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/automating-projects-using-actions
- Using the API to manage projects: https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects
- Iteration fields: https://docs.github.com/en/issues/planning-and-tracking-with-projects/understanding-fields/about-iteration-fields
- Insights: https://docs.github.com/en/issues/planning-and-tracking-with-projects/viewing-insights-from-your-project/about-insights-for-projects
- Roadmap layout (markers, slice, group, field sum): https://docs.github.com/en/enterprise-server@3.17/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-roadmap-layout
- Adding sub-issues: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues
- Issue fields: https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-and-managing-issue-fields
- Webhook events (projects_v2*, sub_issues, issue_dependencies): https://docs.github.com/en/webhooks/webhook-events-and-payloads
- Copilot, plan a project: https://docs.github.com/en/copilot/tutorials/plan-a-project
- Copilot, work on an issue: https://docs.github.com/en/copilot/using-github-copilot/coding-agent/using-copilot-to-work-on-an-issue
- Copilot app, working with projects: https://docs.github.com/en/copilot/how-tos/github-copilot-app/working-with-projects

Changelog (github.blog)
- Evolving Issues and Projects (GA): https://github.blog/changelog/2025-04-09-evolving-github-issues-and-projects/
- Public preview, Jan 2025: https://github.blog/changelog/2025-01-13-evolving-github-issues-public-preview/
- Sub-issue limits and REST, Dec 2024: https://github.blog/changelog/2024-12-12-github-issues-projects-close-issue-as-a-duplicate-rest-api-for-sub-issues-and-more/
- Increased item limits (preview): https://github.blog/changelog/2025-02-26-increased-items-in-github-projects-now-in-public-preview
- Dependencies GA: https://github.blog/changelog/2025-08-21-dependencies-on-issues/
- REST API for Projects: https://github.blog/changelog/2025-09-11-a-rest-api-for-github-projects-sub-issues-improvements-and-more/
- Copilot coding agent GA: https://github.blog/changelog/2025-09-25-copilot-coding-agent-is-now-generally-available/
- MCP server Projects: https://github.blog/changelog/2025-10-14-github-mcp-server-now-supports-github-projects-and-more/ and https://github.blog/changelog/2026-01-28-github-mcp-server-new-projects-tools-oauth-scope-filtering-and-new-features/
- Hierarchy view: https://github.blog/changelog/2026-01-15-hierarchy-view-now-available-in-github-projects/ and https://github.blog/changelog/2026-03-19-hierarchy-view-in-github-projects-is-now-generally-available/
- Issue fields: https://github.blog/changelog/2026-03-12-issue-fields-structured-issue-metadata-is-in-public-preview/, https://github.blog/changelog/2026-05-21-issue-fields-are-now-in-public-preview-for-all-organizations/, https://github.blog/changelog/2026-07-02-issue-fields-are-now-generally-available
- Field defaults and release info: https://github.blog/changelog/2026-04-09-release-info-in-issue-sidebar-and-project-defaults
- Duplicate detection and issue fields in MCP: https://github.blog/changelog/2026-06-18-duplicate-detection-and-issue-fields-mcp-support-for-github-issues
- Saved views and row heights: https://github.blog/changelog/2026-06-25-saved-views-for-repository-issues-and-adjustable-row-heights-in-projects
- Relates-to and multi-select: https://github.blog/changelog/2026-08-07-connecting-issues-and-multi-select-field-support/
- Project status updates (2024): https://github.blog/changelog/2024-01-18-github-issues-projects-project-status-updates-issues-side-panel
- Roadmaps GA (2023): https://github.blog/changelog/2023-03-23-roadmaps-in-projects-are-now-generally-available
- Copilot app Universe releases: https://github.blog/changelog/2026-10-28-github-copilot-app-universe-releases/
- Sub-issues engineering post: https://github.blog/engineering/architecture-optimization/introducing-sub-issues-enhancing-issue-management-on-github/
- GitHub Agentic Workflows, ProjectOps: https://github.github.io/gh-aw/patterns/project-ops/

Community and reviews
- Community: Evolving Issues and Projects (GA) feedback: https://github.com/orgs/community/discussions/154148
- Community: nested sub-issues in table view: https://github.com/orgs/community/discussions/161692
- Community: hierarchy view preview: https://github.com/orgs/community/discussions/184225
- Community: auto-add workflow limits: https://github.com/orgs/community/discussions/137767
- Hacker News: "GitHub introduces sub-issues, issue types and advanced search" (368 points, 206 comments): https://news.ycombinator.com/item?id=42725692
- G2: GitHub vs Linear: https://www.g2.com/compare/github-vs-linear; GitHub reviews: https://www.g2.com/products/github/reviews
- dev.to review: https://dev.to/pickuma/github-projects-review-can-built-in-project-management-replace-jira-4pol
- ONES (vendor, second-hand Reddit summary, no thread links): https://ones.com/blog/lessons-from-reddit-real-teams-using-github-as-a-pm-tool/
- Simon Willison on issue types: https://simonwillison.net/2025/Jan/16/evolving-github-issues/

YouTube (titles checked through YouTube oEmbed on 26 Nov 2026)
- GitHub: "How to use GitHub issues and projects | GitHub for Beginners": https://www.youtube.com/watch?v=c67GaAkf1BE
- GitHub: "Building your backlog with Projects": https://www.youtube.com/watch?v=qT0VMdx7vuI
- GitHub: "Using Projects for feature planning": https://www.youtube.com/watch?v=yFQ-p6wMS_Y
- GitHub: "Learn how to use Project Roadmaps - GitHub Checkout": https://www.youtube.com/watch?v=D80u__nYYWw
- GitHub: "Manage your Iterations with Issues": https://www.youtube.com/watch?v=tCJi4M6MdIc
- GitHub: "GitHub Issues update: From subtasks to advanced search": https://www.youtube.com/watch?v=hcVNOR_BNMQ
- GitHub: "Use the GitHub CLI to manage your issues & projects": https://www.youtube.com/watch?v=TJdiBpyrmXc
- Benjamin Day: "GitHub Projects in 2026, Part 5: Sprint Planning with Iterations and Sub-Issues": https://www.youtube.com/watch?v=VDJu-co5agE
- Benjamin Day: "Scrum with GitHub Projects: Sprint Planning & Creating Iterations (Demo)": https://www.youtube.com/watch?v=rtoruU-byHY
- goobar: "GitHub Project Management - Create GitHub Project Board & Automations 2024": https://www.youtube.com/watch?v=oPQgFxHcjAw
- Debbie O'Brien: "I Assigned GitHub Copilot an Issue — let me show you what it did": https://www.youtube.com/watch?v=2sch7u2-E8g

No studies were used. The videos were identified and their titles checked, but not watched; the feature facts come from the docs and changelog above.
