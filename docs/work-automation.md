# Work: Trello and Jira parity (board, story points, milestones, recurrence, automations, GitHub)

This document covers parity rows E3.2, E3.3 and E3.4: a task board with configurable columns and Trello-style cards, story points, Gantt milestones, recurring tasks, no-code automation rules, and the GitHub additions (pull-request status, issue comments, creating issues from local tasks). The base Work views (Outline, Board, Gantt, Table, Matrix), the critical path, quick capture and the GitHub issue sync are described in [work.md](work.md). The [daily board](work.md#daily-kanban) supports reviewed batches. [Work → Planning](work.md#cycle-planning) shows calendar capacity and traces the impact of blocked tasks.

## Before

After Phase 3 the Work board had fixed status columns (backlog, to do, in progress, review, blocked, done) and cards showed only the title, the due date and the priority score. Labels, checklists, covers and story points existed only for database boards ([databases.md](databases.md)), not for tasks. The Gantt knew tasks and summary bars but no milestones. A task could not repeat: a weekly review had to be copied by hand. Nothing happened automatically when a task changed; "PR merged → Done" needed an outside tool such as n8n. The GitHub sync covered issues only: it did not know which pull requests referenced an issue, did not bring issue comments into the vault, and could not create an issue for a task that started locally. All of this was deliberate scope: Phase 3 built the planning model first.

## Now

```mermaid
flowchart LR
    subgraph writers["Anything that writes a task"]
        ui["Work views and Inspector"]
        mcp["Agents (MCP upsert_task, write_note, …)"]
        ext["Another editor, git pull"]
        sync["GitHub sync"]
    end
    idx["Indexer (Vault::index_file)<br/>compares old and new status"]
    q[("Event queue<br/>status_changed · task_created<br/>due_passed · pr_merged · issue_closed")]
    run["Vault::run_automations<br/>(file watcher after every batch,<br/>and every 5 minutes)"]
    rec["Recurrence<br/>(built in)"]
    rules["Rules<br/>.unboundslate/automations.json"]
    log[("Agent log<br/>agent: Automation: rule name<br/>undoable")]
    writers --> idx --> q
    sync -- "PR merged, issue closed" --> q
    q --> run
    rules --> run
    run --> rec
    run -- "matching rules" --> act["Actions: set status, set field, add tag,<br/>move to folder, page from template,<br/>checklist item"]
    rec --> log
    act --> log
    act -- "their writes are events again<br/>(at most 3 levels deep)" --> idx
```

### Board (Trello and Jira)

**Work → Board.** The line above the board chooses the columns:

| Columns | One column per | Dragging a card into a column |
| --- | --- | --- |
| **Status** (default) | status, in the order you set | sets `status` |
| **Priority** | band of the manual priority: Urgent ≥ 80, High ≥ 60, Normal ≥ 40, Low | sets `priority_score` to 90 / 70 / 50 / 20 |
| **Client** | client (no client = Internal) | sets `client` |
| **Assignee** | `assignee` (Unassigned) | sets or clears `assignee` |
| **Tag** | tag; a card with two tags sits in both columns | replaces the tag of the column it came from |
| **Field** | value of any frontmatter key you type (suggestions come from the vault) | sets that key; numbers stay numbers |

With **Status** columns, **Edit columns** lets you rename a column (the label only; the status value stays), move it left or right, hide it, and add a new status (typing "Ready for QA" adds the status `ready_for_qa`). Statuses found on tasks but missing from the list still get a column, so nothing disappears. Swimlanes (none, client, parent) and WIP limits (click a status column's count) work as before; the column header also shows the story points in it. When there are more columns than fit, the board scrolls sideways.

The configuration is a view setting stored per machine in `localStorage` (`us-board`), like the WIP limits and saved table views. Every value a drag changes is plain frontmatter and one Undo step.

**Cards** show, from top to bottom: the cover (the first image embedded in the task body, `![[shot.png]]` or `![alt](assets/shot.png)`; remote images are ignored), tags as small coloured squares with text (the colour is stable per tag), the title (a milestone gets an Amber diamond), checklist progress from the `- [ ]` lines of the body, the latest linked pull request and its state, and a line with the due date (Amber when overdue or blocked, ↻ for a recurring task), the story points and the assignee's initials. Clicking a card opens it in the Inspector.

### Inspector

New fields under the plan:

- **Points**: story points, a number (empty clears them).
- **Repeat**: a recurrence rule. While you type, the line below says how it was understood and when the next occurrence would be due ("Every Friday · next 4 Dec when done"); a rule it does not understand is shown in Amber and not saved.
- **Checklist**: the `- [ ]` items of the body. Click the square to check or uncheck, hover to remove, type into "Add an item" and press ⏎. Every edit changes only that line of the Markdown body and is one Undo step (⌘Z or the toast).
- **Pull requests**: the pull requests that reference the linked issue, with open / merged / closed.
- **Create issue in owner/repo**: for a task without `github_issue_url` whose client (and project, when several repositories belong to the client) maps to a repository under Agents → GitHub. It creates the issue with the title, the body (without the title heading and the comments section), the tags as labels and the assignee, and links the task.

### Story points

`story_points` is a number in the frontmatter (`upsert_task` validates it: 0 to 1000; a negative value clears it). It is shown on cards, in the board column headers, in the Table (sortable column "Pts") and in the Outline. The Outline rolls points up: an item with its own points shows them (a story keeps its estimate even when it has subtasks); an item without points shows the sum of its children (an epic). The tooltip says how many of those points are done.

### Gantt milestones

A work item with `type: milestone`, or with `milestone: true`, is a milestone. (`milestone: Pilot`, a string, is a GitHub milestone title written by the sync and does not count.) In the schedule a milestone takes zero days and sits at the end of its day:

```mermaid
flowchart LR
    a["Deploy EU cluster<br/>ends 29 Nov"] --> m{{"Pilot go-live<br/>milestone at the end of 29 Nov"}}
    s["SSO integration<br/>ends 27 Nov"] --> m
    m --> n["Next task<br/>starts 30 Nov"]
```

It takes part in the critical path like any task: it is critical when it has no slack and late when it falls after its due date. The Gantt draws it as a diamond (Amber outline when critical, Amber fill when late) with dependency arrows into and out of it; the Outline and Board mark it with a small Amber diamond. The demo has "Pilot go-live" (blocked by Deploy EU cluster and SSO integration).

### Recurring tasks

`repeat:` in the frontmatter makes a task recurring. When it is set to done (anywhere: board, Inspector, ⌘K, an agent, the GitHub sync, another editor) a new note is created next to it:

| Rule | Example | Next due date |
| --- | --- | --- |
| Every *n* days / weeks / months / years | `every day`, `daily`, `every 2 weeks`, `every other week`, `monthly`, `yearly` | previous due date + *n* units, skipping occurrences already past on the day it was done |
| Weekdays | `every monday`, `every mon, thu`, `every weekday` | the next listed weekday after the due date (and after today) |
| Day of the month | `monthly on 1`, `every month on the 15th`, `every 3 months on 31` | that day of the month (clamped: the 31st in February is the 28th or 29th) |
| After completion | `after completion 3 days`, `2 weeks after completion` | the day it was done + *n* units |

The new occurrence keeps the title, client, project, tags, estimate, story points, relations and body; its status is `todo`, its checklist is unchecked, its start date moves with the due date, and the GitHub link, the PR list and the `## GitHub comments` section are dropped (one issue belongs to one occurrence). The file is named after the title and the new due date (`weekly-review-2026-12-04.md`). The two notes point at each other with `recurrence_of` and `recurrence_next`, and the completed one gets `completed_at`; a task with `recurrence_next` never spawns again, so done → todo → done does not create duplicates. The creation is logged as agent "Automation: Recurrence" and can be undone.

### Automation rules

**Work → Automations.** Each rule reads as one sentence: "When *a linked PR is merged* for *Acme Corp*, then *set status Done*". The composer builds it from three parts:

- **When** (trigger): status changes (to a given status or to any), a task is created, the due date passes, a linked pull request is merged, the linked GitHub issue is closed on GitHub.
- **for** (conditions, all optional): client, tag; agents can also set the node type.
- **then** (actions, any number, in order): set status, add tag, add checklist item, set field (`assignee = dana`, `story_points = 3`, `reviewed = true`; an empty value removes the key), move to folder, create a page from a template (`Decision record | Decide on {{task}}`; `{{task}}` is the task's title, the page gets the task's client and assignee).

Rules are switched on and off with **On / Off** and deleted on hover. Below the rules, **Recent runs** lists what ran, with the trigger and an **Undo** per run. The same runs are in the agent log (Agents screen), by "Automation: *rule name*".

The rules are plain JSON in `<vault>/.unboundslate/automations.json`:

```json
{
  "rules": [
    {
      "id": "r-demo-shipped",
      "name": "Done Acme work is shipped",
      "enabled": true,
      "trigger": { "kind": "status_changed", "to": "done" },
      "conditions": { "client": "Acme Corp" },
      "actions": [
        { "kind": "add_tag", "value": "shipped" },
        { "kind": "append_checklist", "text": "Mention in the weekly client update" }
      ]
    }
  ]
}
```

How a change becomes a rule run:

```mermaid
sequenceDiagram
    participant W as Writer (UI, agent, editor, sync)
    participant I as Indexer
    participant Q as Event queue
    participant F as File watcher
    participant R as run_automations
    participant L as Agent log
    W->>I: task file written and indexed
    I->>Q: status todo → done (old status from the index)
    W-->>F: file system event (250 ms debounce)
    F->>R: after the batch is indexed
    R->>R: recurrence (if repeat:) and every enabled rule whose trigger and conditions match
    R->>I: actions write the task (events at depth + 1, attributed to the rule)
    R->>L: one entry per rule run, with the files before the change
```

**Loops** are cut three ways: a rule never reacts to a change it made itself; a chain of rules triggering rules stops after three levels; one pass runs at most 100 rules. Undo does not trigger rules, and a file moved by "move to folder" is not a "created" task. **Due dates** are checked on every pass and every five minutes; each task fires `due_passed` once per due date (moving the due date and letting it pass again fires again). Which tasks were already reported, and the last 100 runs including failures, are kept in `<vault>/.unboundslate/automation-state.json`.

The demo vault comes with three rules: "Merged PR closes the task", "Done Acme work is shipped" and "Flag late work" (off).

### GitHub additions

```mermaid
sequenceDiagram
    participant A as App sync
    participant G as GitHub REST
    participant V as Vault
    A->>G: issues changed since the last sync (as before)
    loop each linked task whose issue changed, or that has an open PR
        A->>G: GET /repos/{repo}/issues/{n}/timeline (cross-referenced pull requests)
        A->>G: GET /repos/{repo}/issues/{n}/comments (only when the issue changed)
        A->>V: github_prs [{number, title, state, url}], ## GitHub comments section
        A-->>A: newly merged PR → pr_merged event (not on a repository's first sync)
    end
    Note over A,V: issue closed on GitHub → issue_closed event
```

- **Pull-request status.** Pull requests that reference the issue (GitHub timeline, `cross-referenced` events whose source is a pull request) are stored on the task as `github_prs` with `open`, `merged` or `closed`. A task keeps being polled while one of its pull requests is open, so a merge is noticed even when the issue itself did not change.
- **Comments.** The issue's comments are written into the task note under `## GitHub comments` (author, date, link, the comment as a quote). The sync owns that section and rewrites it when the issue changes; the rest of the body stays yours.
- **Create issue** (Inspector, see above) uses `POST /repos/{repo}/issues` and writes `github_issue_url` plus the synced state, so the next sync sees the issue as unchanged.

### Interfaces for agents

| Tool / command | Where | Purpose |
| --- | --- | --- |
| `upsert_task {…, story_points, repeat}` | MCP + REST | Story points and recurrence on tasks (validated) |
| `list_automations {runs?}` | MCP + REST | Rules and recent runs |
| `upsert_automation {id?, name, enabled, trigger, conditions, actions, remove?}` | MCP + REST (write tool) | Create, replace or delete a rule; logged and undoable |
| `get_work_plan` | MCP + REST | Items now carry `story_points`, `checklist`, `cover`, `repeat`, `milestone`, `github_prs`, `fields` |
| `get_schema` | MCP + REST | Describes `story_points`, `assignee`, `repeat`, `recurrence_of/next`, `milestone`, `github_prs` and the automation file format |
| `checklist_items`, `checklist_edit`, `parse_repeat`, `list_automations`, `save_automation`, `delete_automation`, `automation_runs`, `github_create_issue` | Tauri | The UI above |

The Rust code is in `src-tauri/src/core/automation.rs` (rules, events, runs), `core/recurrence.rs` (rules and next occurrence), `core/checklist.rs` (checklist edits), `core/work.rs` (card fields, milestones in the scheduler) and `core/github.rs` (pull requests, comments, issue creation; the `GithubApi` trait has default methods, and the test fake implements them). The UI is in `src/work/Board.tsx` with the pure helpers in `src/work/columns.ts`, `src/work/InspectorWork.tsx`, `src/work/Automations.tsx` with `src/work/rules.ts`, and `src/work/Gantt.tsx`.

## Watch out for

- **Rules run while the app (or the MCP server with its file watcher) is running.** Changes made while nothing runs are seen at the next start only if the file changes again; `unboundslate mcp --no-watch` does not run rules. Rules do not run during the initial index of a vault, so opening a vault does not fire `task_created` for every task.
- **Rules act on every writer.** A rule reacts to agents, the GitHub sync and other editors too. That is the point, but a broad rule (any status change, no conditions) can touch many files; every run is in the agent log and can be undone, and runs that failed are listed with their error.
- **Turning on a `due_passed` rule fires it for every task that is already overdue.**
- **No time-based triggers other than due dates** (no "every Monday at 9"), no conditions on dates or numbers, and no actions outside the vault (no e-mail, no webhooks). Agents or n8n can watch the agent log over MCP for that.
- **Recurrence is based on calendar days** and the local clock; there are no holidays or working days. A recurring task without a due date gets one (counted from the day it was done).
- **GitHub costs requests.** Each issue that changed since the last sync costs two more requests (pull requests and comments); each task with an open pull request costs one per sync. `pr_merged` does not fire on a repository's first sync, so connecting an old repository does not close tasks in bulk. A comment edited on GitHub without other changes to the issue appears at the next change of the issue. Only pull requests that GitHub lists as cross-references of the issue are found (a PR that says "fixes #12" or mentions it).
- **The board configuration is per machine** (`localStorage`), not in the vault, like the WIP limits. Renaming a status column changes the label only; to rename a status itself, move the cards.
- **Covers are local images only.** A remote image URL in the body is not used as a cover.

## Sources

- Trello: card labels, checklists, covers and Butler automation ("when a card is moved into list Done, …") as the model for cards and sentence-style rules: https://support.atlassian.com/trello/docs/adding-labels-to-cards/, https://support.atlassian.com/trello/docs/adding-checklists-to-cards/, https://support.atlassian.com/trello/docs/what-is-butler/
- Jira: story points and estimation, automation rules (trigger, conditions, actions), loop protection limits: https://support.atlassian.com/jira-software-cloud/docs/what-is-estimation/, https://support.atlassian.com/cloud-automation/docs/jira-automation-triggers/, https://support.atlassian.com/cloud-automation/docs/automation-service-limits/
- Recurring tasks, "every" versus "every!" (from the due date versus from completion), as in Todoist: https://todoist.com/help/articles/introduction-to-recurring-due-dates-YUYVJJAV
- Milestones as zero-duration activities in the critical path method: https://en.wikipedia.org/wiki/Milestone_(project_management), https://en.wikipedia.org/wiki/Critical_path_method
- GitHub REST API: timeline events (`cross-referenced`), issue comments, create an issue: https://docs.github.com/en/rest/issues/timeline, https://docs.github.com/en/rest/issues/comments, https://docs.github.com/en/rest/issues/issues#create-an-issue
- chrono `checked_add_months` (month arithmetic clamped to the month's last day): https://docs.rs/chrono/latest/chrono/naive/struct.NaiveDate.html#method.checked_add_months
- No YouTube videos or studies were used.
