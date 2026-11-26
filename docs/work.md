# Work: views, critical path, quick capture and GitHub sync (Phase 3)

## Before

After Phase 2 the Work screen had three views of the *open* tasks from the priority engine: a table, a board with drag and drop, and a timeline whose bars were guessed backwards from the due date (due date minus estimate). There was no hierarchy, no start date, no notion of a critical path, and done tasks were invisible. Quick capture existed only inside the ⌘K command line, as TypeScript rules in `src/lib/planner.ts`, so agents and other windows could not use it. GitHub issue URLs were stored on tasks but nothing synced. The specification (Epic 3) asks for five views of one task set (Kanban with swimlanes and WIP limits, outliner Client → Initiative → Epic → Story → Subtask, Gantt with dependencies and critical path, table with filters and saved views, My Day), a cross-client priority matrix, quick capture with natural language on `Option + Space`, and two-way GitHub Issues sync.

## Now

```mermaid
flowchart LR
    subgraph rust["Rust core"]
        work["core/work.rs<br/>work_items: hierarchy, blockers,<br/>priority, CPM schedule"]
        cap["core/capture.rs<br/>sentence → task"]
        gh["core/github.rs<br/>pull / push / conflicts"]
    end
    subgraph ui["UI"]
        views["Work: Outline · Board · Gantt · Table · Matrix"]
        insp["Inspector<br/>start · due · estimate"]
        qc["⌥Space window<br/>capture.html"]
        cmd["⌘K command line<br/>planner.ts (same rules)"]
        agents["Agents → GitHub"]
    end
    mcp["MCP: quick_capture, get_work_plan"]
    api[("GitHub REST API")]
    kc[("macOS Keychain")]
    work --> views & insp
    insp -- "upsert_task (Undo)" --> work
    qc --> cap
    mcp --> cap & work
    cmd -. "shared cases<br/>tests/capture-cases.json" .- cap
    agents --> gh
    gh <--> api
    kc --> gh
```

### The work model

`work_items(client?)` returns every `initiative`, `epic`, `story`, `task`, `subtask` and `bug` in scope, open and done, with:

- **parent** from `relations: - type: parent` (also `child` / `subtask` from the other side);
- **blocked_by / blocks** as ids, from `blocks` and `blocked_by` relations, open items only;
- **priority** from the existing engine (now also for subtasks and initiatives);
- **schedule** from the critical path method:

```mermaid
flowchart LR
    f["Forward pass<br/>start = max(start_date or today,<br/>end of every open blocker)"] --> b["Backward pass<br/>latest finish = min(due date,<br/>latest start of what it blocks, plan end)"]
    b --> r["slack = latest start − earliest start<br/>critical: slack ≤ 0<br/>late: finishes after its due date"]
```

Durations come from `duration_minutes` (8 h = one calendar day, at least one day). A new optional frontmatter field `start_date` pins the start. Dependency cycles are detected and scheduled without their blockers (`cycle: true`).

### Views (Work screen)

| View | What it does |
| --- | --- |
| **Outline** | The hierarchy per client with progress (done / total leaves). ↑↓ move, ← collapse or jump to the parent, → expand, ⏎ open the document, double-click opens. Collapsed state is remembered. |
| **Board** | Columns by status (editable), priority band, client, assignee, tag or any frontmatter key, with drag and drop; swimlanes by client or parent; WIP limits: click a status column's count to set its limit; over the limit the count turns Amber. Trello-style cards with cover, tags, checklist progress, PR state, due date, story points and assignee ([work-automation.md](work-automation.md)). |
| **Gantt** | Bars are planned work from the schedule; the tick on each row is the due date. Critical bars have an Amber outline, late bars are Amber, blocker lines are arrows (Amber along the critical path). Parents without their own estimate show a summary bar over their children. Drag a bar to move its start, drag its right edge to change the estimate. Days / Weeks zoom, weekends shaded, today in Signal. |
| **Table** | Sortable columns (task, state, start, due, slack, priority), filters (text, state, overdue, critical, blocked, no dates) and saved views. |
| **Matrix** | Cross-client priority matrix: urgency (deadline component of the score) against importance (60 % manual priority + 40 % client tier), quadrants Do now / Plan / Fit in / Later. Overlapping labels are hidden until hover. |

The Outline and Table also show story points, and the Gantt draws milestones as diamonds. A sixth tab, **Automations**, holds the no-code rules; recurring tasks, checklists in the Inspector and the GitHub additions are described in [work-automation.md](work-automation.md).

"Show N done" brings done items into the views. The inspector edits start date, due date and estimate in place; every change is one Undo step (⌘Z or the toast). **My Day** is the Today screen: the running time block or the top-ranked task, today's sequence and what needs attention.

### Quick capture

Press **⌥Space** anywhere in macOS (or ⌘K → `quick capture`). A small window opens over everything:

```text
› API-Konzept finalisieren tomorrow 10:00 @Acme #architecture !high 90m
  API-Konzept finalisieren
  Acme Corp · due 26 Nov 10:00 · 1.5 h · priority 90 · #architecture
  clients/acme-corp/tasks/api-konzept-finalisieren.md          ⏎ capture · esc close
```

⏎ writes the task, ⌘Z right after removes it again (to `.unboundslate/trash/`), Esc or clicking elsewhere closes the window. It understands dates (`today`, `tomorrow`, weekdays, `next fri`, `next week`, `in 3 days`, `3 Dec`, `2.1.`, `2026-12-24`) with an optional time (`10:00`, `at 16:30`), durations (`90m`, `1.5h`, `for 2 hours`), clients (a known name, `for Acme`, `@Acme`, or an unknown `@newco`), priorities (`p1`/`!high`/`!!` = 90, `p2`/`!` = 70, `p3`/`!low` = 40) and `#tags`. Without a client it uses the client scope of the main window. Warnings: past due date, an open task with the same title, unknown client.

The rules live in Rust (`core/capture.rs`) and, for instant feedback while typing in ⌘K, in `src/lib/planner.ts`. Both run the same 13 cases from `src-tauri/tests/capture-cases.json` (`cargo test` and `npm test`), so they cannot drift apart silently.

### GitHub Issues sync

**Agents → GitHub Issues.** Paste a fine-grained personal access token with *Issues: read and write* for the repositories; it is checked against `GET /user` and stored in the macOS Keychain (service `dev.unboundslate.github`), never in the vault or a config file. Map each repository (`owner/name`) to a client and project. The mapping and the last sync time per repository are kept in `<vault>/.unboundslate/github.json`.

```mermaid
sequenceDiagram
    participant A as App (every 5 min, Sync now, or after a status change)
    participant G as GitHub REST
    participant V as Vault
    A->>G: GET /repos/{repo}/issues?state=all&since=<last sync>
    G-->>A: issues (pull requests skipped)
    A->>V: new issue → task file (client, project, labels → tags, assignee, milestone, body once)
    A->>V: changed issue → title, labels, assignee, milestone, open/closed → status
    A->>V: read tasks linked to the repo
    A->>G: PATCH /issues/{n} {state: closed, state_reason: completed} / {title}
    A->>V: remember github_state, github_title, github_labels, github_updated_at
```

| Situation | Result |
| --- | --- |
| Issue changed on GitHub, task unchanged | Task follows the issue. |
| Task marked done or renamed, issue unchanged | Issue is closed (completed) / reopened / renamed. |
| Both changed | GitHub's title is kept; for the state, closed wins. Reported as a conflict. |
| Issue labels | Replace the labels synced last time; tags you added yourself stay. |
| Issue body | Copied once into the new task; afterwards the Markdown body belongs to the vault. |
| Issue closed before the first sync | Imported as done on the first sync, ignored on later syncs. |

A status change on a linked task in the app (board drag, Mark done, ⌘K `done …`) triggers a sync at once; otherwise it runs every 5 minutes while the app is open, and on ⌘K → `sync github`.

### New interfaces

| Command / tool | Where | Purpose |
| --- | --- | --- |
| `work_items(client?)` | Tauri | Work model for the views |
| `parse_capture(text, scope?)`, `capture_task(text, scope?)`, `open_capture()` | Tauri | Quick capture |
| `github_status`, `github_set_token`, `github_save_repos`, `github_sync` | Tauri | GitHub settings and sync |
| `quick_capture {text, client?, dry_run?}` | MCP + `POST /api/tools/quick_capture` | Agents capture tasks from a sentence (write tool, disabled with `--read-only`) |
| `get_work_plan {client?, include_done?}` | MCP + REST | Hierarchy, dependencies, schedule, critical path and late items |
| `start_date` | Frontmatter, `upsert_task` | Planned start (`YYYY-MM-DD`, empty string clears) |

### Checkbox tasks and vault conventions

When a vault's conventions turn on `checkbox_tasks`, every open `- [ ]` line in an ordinary note is a work item with id `cb:<note>:<line>`, `node_type: checkbox`, the note's client and the note as project; inline due dates (`📅 2026-12-01`, `(due: …)`, `[due:: …]`, `fällig: 1.12.2026`) and priority emoji are read. They appear in every view and in the priority engine; the inspector shows the note, the line and Tick/Untick, which changes one byte of the note. Clients also come from the vault's own fields and folders (`customer:`, `20 Kunden/{client}/`). See [conventions.md](conventions.md).

## Watch out for

- **Calendar days, not working days.** The scheduler ignores weekends, holidays and people's capacity; 8 h of estimate is one day. Two tasks on the same day for the same person are not levelled.
- **The critical path is relative to the whole plan in scope.** With one client in scope it is that client's plan; across all clients it is the longest chain overall.
- **WIP limits and saved table views are stored per machine** (localStorage), not in the vault.
- **GitHub sync needs network access and runs only while the app is open.** There are no webhooks (the app is local and not reachable from GitHub). Rate limits: 5 000 requests per hour per token; each sync costs one request per 100 changed issues plus one per pushed change. Assignee changes from the vault are not pushed yet. Linked pull-request status, issue comments and creating issues from local tasks are described in [work-automation.md](work-automation.md). A task linked by hand (only `github_issue_url`) is not pushed until it has been pulled once.
- **The ⌥Space shortcut** can be taken by another app (Spotlight alternatives, input-source switching). Registration failures are logged and ⌘K → `quick capture` still works. The window hides when it loses focus.
- **Quick capture is English-only** and rule-based; it does not call a language model.

## Sources

- Critical path method: Kelley & Walker (1959), *Critical-Path Planning and Scheduling*, Proceedings of the Eastern Joint Computer Conference; forward and backward pass as summarised in https://en.wikipedia.org/wiki/Critical_path_method
- Kahn (1962), *Topological sorting of large networks*, Communications of the ACM 5(11) (dependency order and cycle detection)
- Kanban WIP limits: https://www.atlassian.com/agile/kanban/wip-limits
- Eisenhower urgent/important matrix (basis of the priority matrix): https://en.wikipedia.org/wiki/Time_management#The_Eisenhower_Method
- GitHub REST API: list repository issues (`since`, `state=all`, pull requests in the list), update an issue (`state_reason`), API versions: https://docs.github.com/en/rest/issues/issues, https://docs.github.com/en/rest/about-the-rest-api/api-versions
- GitHub fine-grained personal access tokens: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
- Tauri v2 global shortcut plugin and multi-window configuration: https://v2.tauri.app/plugin/global-shortcut/, https://v2.tauri.app/reference/config/#windowconfig
- `keyring` crate (macOS Keychain backend): https://docs.rs/keyring
- No YouTube videos were used.
