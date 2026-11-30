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
| **Board** | Board v4 (see [Board v4](#board-v4) below): columns by status (editable), priority band, client, assignee, tag or any frontmatter key at a fixed width; card tiles with cover, tags, checklist, PR, due, points and assignee ([work-automation.md](work-automation.md)); drag and drop with manual order; quick capture per column; keyboard model; filter bar with saved views; swimlanes; cycles. |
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

When a vault's conventions turn on `checkbox_tasks`, every open `- [ ]` line in an ordinary note is a work item with id `cb:<note>:<line>`, `node_type: checkbox`, the note's client and the note as project; inline due dates (`📅 2026-12-01`, `(due: …)`, `[due:: …]`, `fällig: 1.12.2026`) and priority emoji are read. They appear in every view and in the priority engine; the inspector shows the note, the line and Tick/Untick, which changes one byte of the note. Clients also come from the vault's own fields and folders (`customer:`, `Kunden/{client}/`). See [conventions.md](conventions.md).

## Watch out for

- **Calendar days, not working days.** The scheduler ignores weekends, holidays and people's capacity; 8 h of estimate is one day. Two tasks on the same day for the same person are not levelled.
- **The critical path is relative to the whole plan in scope.** With one client in scope it is that client's plan; across all clients it is the longest chain overall.
- **Saved table views and the board's column configuration are stored per machine** (localStorage). The board's density, collapsed columns, colours, WIP limits, lanes, capture target and saved board views are stored in the vault ([Board v4](#board-v4)).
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

---

# Board v4

This section records the original v4 release. For the current card, capture and move interactions see [Daily Kanban](#daily-kanban).

The user found the board cramped and not intuitive enough. The target was Linear's speed and keyboard-first calm with Trello's card joy, inside design v3. The research behind it is in [research/linear.md](research/linear.md), [research/trello.md](research/trello.md) and [research/jira.md](research/jira.md); their gap lists named the code problems fixed here.

## Before

- Columns were grid cells of `minmax(176px, 1fr)`: on a laptop they shrank to 176 px, and cards were full-width rows separated by `border-t` hairlines. There was no figure and ground between the page, a column and a card, which is most of why it felt cramped.
- Drag and drop used native HTML5 drag: the OS ghost image, no slot, no reorder inside a column (there was no order field), unreliable auto-scroll in the WebView.
- Every drop and edit awaited the Rust write and then ran `refresh()`, which reloads every list of the app (info, clients, priorities, time blocks, all nodes, work items).
- New cards came only from ⌥Space or ⌘K; there was no composer in a column and no keyboard model on the board (the Outline had arrows).
- Filters existed in the Table only; WIP limits and lanes were per machine (localStorage); lanes were client or parent.

## Now

```mermaid
flowchart LR
    subgraph ui["Board v4 (src/work)"]
        board["Board.tsx<br/>columns · lanes · keyboard · pickers"]
        card["BoardCard.tsx<br/>tile · hover actions"]
        drag["useBoardDrag.ts<br/>pointer drag · slot · FLIP · edge scroll"]
        comp["BoardComposer.tsx<br/>+ Add card · paste"]
        filt["BoardFilterBar.tsx<br/>filter · saved views"]
        model["boardModel.ts · rank.ts · cycles.ts<br/>pure, unit-tested"]
        store["workStore.ts<br/>optimistic overlay"]
        prefs["boardPrefs.ts"]
    end
    subgraph rust["Rust core"]
        wb["core/work_board.rs<br/>work-board.json · views/*.json"]
        upsert["upsert_task · update_fields<br/>(format-preserving frontmatter)"]
        cb["set_checkbox · checklist_edit"]
        wi["work_items"]
    end
    board --> card & comp & filt
    card --> drag
    board --> model
    board -- "commit(changes)" --> store
    store -- "background write" --> upsert & cb
    store -- "reconcile: work_items only" --> wi
    prefs <--> wb
```

**Layout.** Columns are 300 px wide (280 px when compact) at every window width and scroll sideways. Three levels of figure and ground: the page (Void), a column (Carbon), a card (Graphite: white on paper in light mode) with a 1 px hairline and 2 px corners, 8–10 px apart. A card shows tags as colour squares, the title at 15 px (14 px compact) and one telemetry row: key (GitHub issue number, or the type of a non-task), the due date as coloured text (Alert red overdue, Amber due within a day, Verified done), checklist n/m, PR state, points and assignee initials. Hovering or focusing a card shows complete, open and more. A column header shows its name, count, WIP limit and points; `⋯` sets a colour mark and the WIP limit and collapses it (also `z`). Over its WIP limit the whole column takes an Amber tint. A collapsed column is a 44 px strip with its count and vertical name and still takes drops. Density (comfortable / compact) is a toggle (`⇧D`).

**Drag and drop.** Pointer events, not HTML5 drag:

```mermaid
sequenceDiagram
    participant U as Pointer
    participant D as useBoardDrag
    participant B as Board
    participant S as workStore
    participant R as Rust
    U->>D: down + 4 px
    D->>B: lift: the card leaves the list, a ghost follows tilted 2.5° with a contact shadow
    U->>D: move
    D->>B: cell + index from layout offsets: a slot of the card's height opens, neighbours slide (FLIP, 160 ms)
    D->>D: near an edge: auto-scroll, faster closer to it
    U->>D: up (Esc cancels: the card flies back)
    D->>B: onDrop(cell, index)
    B->>S: commit(change): overlay in the same frame (0–1 ms)
    B-->>U: the card animates from the release point into its slot
    S->>R: upsert_task / update_fields in the background
    R-->>S: ok: read work_items once · error: roll back + message
```

**Order.** A card's place in a column is `rank:` in its frontmatter, a fractional index ([`src/work/rank.ts`](../src/work/rank.ts)): a drop writes a key strictly between its new neighbours, so no other card is renumbered. Keys use `0-9A-Za-z`, always start with a letter (YAML never reads them as numbers) and grow by about one character per five inserts at the same spot. Cards never placed sort by priority: they have a *virtual* key from their score and id in the same key space, so a card can land between two unplaced cards and still only its own file changes. A reorder in a column changes exactly one frontmatter line in one file; a move to another column changes the column's value (for status the `status:` line) and the rank only when the card's current key does not already sort into the drop position. The `core::work_board` tests hold this to one changed line.

**Optimistic store.** [`workStore.ts`](../src/work/workStore.ts) keeps pending changes as an overlay over the work items. The board renders the overlay in the same frame, the Rust write runs behind it, and when no write is in flight it reads `work_items` once (not the whole app). A failed write undoes what was already written, drops the overlay and shows the error. Every board action records one Undo entry, also when it changed several cards.

**Quick capture.** Every column (and lane) ends in “+ Add card”; `c` or `n` opens it in the focused card's column, so a new card in the right column needs one key press before typing. ⏎ creates the card and keeps the composer open; Esc closes it. The line uses the ⌥Space grammar (`core/capture.rs`: dates, durations, `@client`, `#tag`, `!priority`) plus `@person` for a known assignee and `^date` (`^fri`, `^tomorrow`, `^12-24`, `^2026-12-01`) for the due date. The card inherits the column's and lane's values (status, priority band, client, assignee, tag or field, and the cycle while the cycle filter is on) and lands at the bottom. Pasting several lines offers one card per line (bullets and checkboxes are stripped). **New cards** in the toolbar switches the target to `- [ ]` lines in an inbox note (default `Inbox.md`, created when missing) with Dataview fields (`[due:: 2026-12-01]`, `[assignee:: dana]`), so they become checkbox tasks.

**Checkbox tasks.** `- [ ]` lines in notes are work items when the vault's conventions turn on `checkbox_tasks` ([conventions.md](conventions.md)). On the board they are cards with the key “Note”. Complete (Space, the tick, or a drop on Done) changes exactly one byte of that line; text, dates and other columns stay in the note, and the board says so instead of writing. Due dates are read from Obsidian Tasks (`📅 2026-12-01`, parsed for compatibility only and never rendered), Dataview (`[due:: …]`, `due:: …`), `(due: …)` and `fällig: 1.12.2026`.

**Filter bar.** `f` or `/` focuses it: text (every word must match the title, client, project, assignee or a tag), assignee, tag, client, due (overdue, within a day, this week, none) and “Only mine” (`q`; “me” is the display name of this Mac, or `me` in `.unboundslate/work-board.json`). Non-matching cards dim (default) or hide. `x` in the empty field clears all facets. **Save view** writes the filter, grouping and lanes to `.unboundslate/views/<name>.json`; **Views** applies one.

**Swimlanes** by client, assignee, epic (parent) or priority band, each collapsible with its count. Dropping into another lane changes that value (not for epics: the parent relation stays).

**Cycles.** A cycle is a note in `cycles/` named by its start date (`cycles/2026-11-23.md`) and lasts 14 days; a task belongs to it through `cycle: 2026-11-23`. The toolbar shows the current cycle with done/total and filters to it; `y` adds or removes the focused or selected cards. When open cards still sit in an ended cycle, **Roll over n** shows the change as a dry run (each file and its `cycle:` line before and after) and applies it as one Undo step.

**Settings in the vault.** Density, collapsed columns and lanes, column colours, WIP limits, lanes and the capture target are in `.unboundslate/work-board.json`, saved views in `.unboundslate/views/`. Both are kept out of `.unboundslate/.gitignore` (which ignores derived data), so they travel with the vault.

### Full-width board (lead review)

**Before:** at 1440 px the client tree (232 px) and the Inspector (360 px) left the board two and a half columns, with about 340 px of header above the first card. **Now:** Board and Gantt use the full width: no object tree (scope and the Client filter or lanes replace it), a compact header, and the task details open as a right column with **i** or **Details** (remembered on this Mac). At 1440 px four 300 px columns are visible. Code: `src/screens/Work.tsx`, marked `// --- lead/work-layout ---`.

### Every board action and its shortcut

Also listed in ⌘K on the Work screen: an empty line shows all of them; `>` plus words filters, ⏎ runs the first.

| Action | Keys |
| --- | --- |
| Focus next / previous card (into the next lane at the end of a cell) | `j` `↓` / `k` `↑` |
| Focus the column on the left / right | `←` / `→` |
| Open card details | `⏎`, double-click, card actions → Details |
| Edit the title in place (⏎ saves, Esc cancels) | `e`, `F2` |
| Complete or reopen | `Space`, tick icon |
| Select card / extend the selection / select all visible | `x`, ⇧-click / `⇧J` `⇧K` / `⌘A` |
| Set status, assignee, priority, label (toggle), due date on the selection | `s`, `a`, `p`, `l`, `d` (in-place picker; typed values allowed) |
| Move to the previous / next column | `,` / `.` |
| Insert after focus / append to column | `c` or `n` / “+ Add card” |
| Place selected cards together | `m`, arrows, Enter to drop or Esc to cancel |
| Add to or remove from the current cycle | `y` |
| Filter / only mine / clear the filter | `f` `/` / `q` / `x` in the empty filter field |
| Collapse or expand the focused card's column | `z` |
| Toggle compact density | `⇧D` |
| Clear the selection, close a picker or the composer, cancel a drag | `Esc` |
| Undo the last board change (one step per bulk action) | `⌘Z` |
| Drag a card (reorder or move; Esc cancels) | pointer |

### Measured (browser preview, headless WebKit, `?board=rich`)

| Criterion | Result |
| --- | --- |
| Key presses before typing a new card in the right column | 1 (`c` in the focused column) |
| Drop: optimistic state update (`performance.now()` around the store update) | 0–1 ms over 18 drops |
| Drop: pointer-up to the next animation frame | 11–30 ms over 18 drops (headless, no GPU; median 14 ms) |
| One frontmatter line per reorder drop, no other file touched | `core::work_board` tests |
| Checkbox toggle: one byte in one line, 0 bytes elsewhere | `core::work_board` and `core::work` tests |
| Column width at 1024 / 1440 / 1920 px | 300 px comfortable, 280 px compact at all three |

## Watch out for

- **One rank for all groupings.** It orders cards within any cell, so changing the column grouping keeps each card's relative order. Keys grow when cards are inserted again and again at the same spot (about one character per five inserts); nothing rebalances them.
- **Unplaced cards follow their priority.** A card you never moved sorts by its score, which changes as deadlines approach, so it can pass a card you placed by hand.
- **The optimistic overlay covers the board only.** The Inspector, Outline and Table show the vault after the next read (milliseconds later).
- **Checkbox tasks are tick-only on the board.** Renaming, dates, assignee and other columns are refused with a message; edit the line in the note. With checkbox capture on, new lines appear on the board only when the vault's conventions count checkboxes.
- **Swimlanes by epic do not change parents** on a drop between lanes.
- **Cycles** last 14 days. Work → Planning explains calendar capacity. Cooldown and burn-up remain open.
- **The column configuration** (status columns and grouping) is still per machine, as before; everything else in this section is per vault.
- **The drop timing** was measured in a headless browser without a GPU; the desktop WebView is usually faster.

## Sources

- Research teardowns: [research/linear.md](research/linear.md), [research/trello.md](research/trello.md), [research/jira.md](research/jira.md)
- Linear: filters https://linear.app/docs/filters, cycles https://linear.app/docs/use-cycles, sync engine https://linear.app/now/scaling-the-linear-sync-engine, keyboard map https://www.pie-menu.com/shortcuts/linear
- Trello keyboard shortcuts: https://support.atlassian.com/trello/docs/keyboard-shortcuts-in-trello/; drag preview and slot model: Atlassian Pragmatic drag and drop https://atlassian.design/components/pragmatic-drag-and-drop/about
- Jira keyboard shortcuts: https://support.atlassian.com/jira-software-cloud/docs/use-keyboard-shortcuts/
- Kanban WIP limits: https://www.atlassian.com/agile/kanban/wip-limits
- Fractional indexing: David Greenspan, “Implementing Fractional Indexing” (2020) https://observablehq.com/@dgreensp/implementing-fractional-indexing; the algorithm as in rocicorp/fractional-indexing (CC0) https://github.com/rocicorp/fractional-indexing
- FLIP animations: Paul Lewis, “FLIP Your Animations” https://aerotwist.com/blog/flip-your-animations/
- Obsidian Tasks emoji format: https://publish.obsidian.md/tasks/Reference/Task+Formats/Tasks+Emoji+Format; Dataview inline fields: https://blacksmithgu.github.io/obsidian-dataview/annotation/add-metadata/
- No YouTube videos were used.

# Daily Kanban

## Before

Five points of friction surfaced on the Rich Board. A ninth task created between two planned steps needed a separate reorder. The paste prompt showed four lines of a longer note and required corrections on the resulting cards. Dragging a selection moved the card under the pointer. A blocked card displayed “blocked” in place of its due date, so finding the dependency meant opening details. A checkbox offered the same field pickers as a task note until the write path rejected the change.

## Now

A card leads with its title, followed by the first blocking task and a count of any additional blockers. The due date stays visible. Labels wrap with an overflow count. A checklist occupies a short progress bar and a fraction. The card and its inspector use the same cover image, with a thumbnail in compact density. A title-only task uses one row. Column headers stay above their cards during vertical and horizontal scrolling.

- **Capture in order.** Use the plus in the gap above a card, or focus the previous card and press `c`. Type and press Enter repeatedly. The composer stays at the gap. **Add card** appends to the column.
- **Use meeting notes.** Paste multiple lines into the composer. When a list is present, its open items start selected. Headings, prose around the list and completed checkboxes remain available to include. Edit the title, column or assignee in the review, then choose **Create**. A single Undo covers the entire confirmation.
- **Replan together.** Click the first card and extend with Shift+↓, or toggle individual cards with Shift-click. Use `a` for assignee or `d` for due date. Drag any selected card. The preview shows the count, target column, one-based position and projected WIP. At the scroll edge the stack stays inside the window and the scrollbar gutter targets the adjacent column. For keyboard placement use `m`, ←/→ for column, ↑/↓ for position, Shift+↑/↓ for lane, then Enter. Esc cancels.
- **Find or edit.** Press `f`, type part of a title, issue number or source note, and press Enter to jump to a match. The card menu also exposes rename, status, date and owner. Existing due dates and initials are clickable. Double-click, Enter or the checklist opens details. Closing the panel returns to the card and board scroll offset.
- **Follow a checkbox.** Its card identifies the source and body line. Tick or reopen it on the board. Open its source note to change the wording and inline fields. Task files retain their node IDs. Checkbox writes carry the existing `cb:<note-id>:<line>` and expected line text so the backend can resolve a moved line or report an ambiguous one.

```mermaid
flowchart LR
    capture["Composer or reviewed rows"] --> queue["Optimistic board and ordered saves"]
    move["Pointer or keyboard placement"] --> queue
    queue --> batch["work_board_batch under the vault lock"]
    batch --> files["Task notes with rank or source checkboxes"]
    files --> receipt["One journal receipt per gesture"]
    receipt --> undo["Undo by receipt"]
    batch -->|write failure| rollback["Restore earlier files and discard rule events"]
    receipt --> read["Reread work items"]
    rollback --> read
```

### Acceptance measurements

The same Rich Board scenario took **28 actions before and 20 after**, with **zero task-detail openings in both runs**. The recorded path included eight meeting tasks, one corrected title, one corrected column and assignee, an omitted optional task, a ninth task between two named neighbours, a three-card reassignment and move, completion, one Undo and reopening the board. A click, shortcut, field edit, paste or drag counted once. The original path counted one selection of the eight contiguous source bullets before pasting. It used the existing bulk status picker. The current path pasted the whole note and used a single drag with horizontal autoscroll. These are scripted interaction counts.

| Headless WebKit, Rich Board | Before | After |
| --- | ---: | ---: |
| Pointer release to first animation frame with card in destination, median | 12 ms | 12 ms |
| Same interval, p95 | 14 ms | 18 ms |

These measurements used 20 alternating single-card drops at 1440 px after two warm-ups, with reduced motion enabled. The probe checked the destination DOM at animation frames. It measures browser response, excluding display scan-out and disk completion.

WebKit and Chromium completed the continuous workflow. The separate keyboard run changed a due date, moved three cards to an exact position, failed the second write, preserved the selection and retried. Three consecutive single-line submissions stayed ahead of the same neighbour. Undo of a two-row paste removed both cards. A real Rust failure after earlier writes restored the original file bytes, removed the extra task and discarded the batch’s rule events. A macOS desktop restart reopened nine newly written tasks in the expected order, including the inserted ninth card.

## Watch out for

- Inbox-checkbox capture follows the line order in the source note. Exact board ranks belong to task files. Moving between epic lanes requires editing the parent relationship.
- The preview groups list syntax deterministically. A person decides whether an unmarked sentence is actionable.
- Screenshots were reviewed with five and one hundred cards, in both themes, at 1024, 1440 and 1920 px. At 1024 px the review-column header remained visible after scrolling across and down. Closing the inspector restored the focused card and both scroll coordinates.
- First-time discovery of the gap control and the keyboard shortcuts is an assumption. The measurements cover exercised paths on synthetic data. Native Windows and first-time user sessions were outside this run.

## Sources

The design used the repository’s [Trello interaction research](research/trello.md), [design system](../DESIGN.md) and [work automation model](work-automation.md). Measurements came from the Rich Board, synthetic density fixtures and a disposable demo vault. No additional external sources were used.

## Cycle planning

### Before

Board already sorted tasks by fractional rank, saved filters in the vault and offered a reviewed rollover for open work in ended cycles. Outline read parent relations. Gantt showed dependency links and a calendar-day schedule. Calendar knew about working hours and task reservations. Checking whether a cycle was overcommitted required comparing these views by hand.

### Now

Open **Work → Planning**. Pick a 14-day cycle or create one by start date. The queue, Board, Outline and Calendar refer to the same task IDs. A client selection filters visible tasks. The capacity calculation covers the shared calendar and every client's commitments, with other clients' estimates shown as a total. Scoped reports omit calendar file paths and event metadata.

| Decision | Operation |
| --- | --- |
| Triage new work | Capture in Inbox or use the existing capture command. Select a task or check several. Set client, epic and minutes, then choose backlog, defer or commit. Review lists the affected files and their diffs. Apply records one undoable action. |
| Order and commit | Backlog uses Board's manual rank and priority fallback. Select a task to move it to the top or commit it to the selected cycle. Deferred work can re-enter the backlog the same way. |
| Make room | Click the capacity balance to see the arithmetic and source files. When one independent task can cover the gap, the calculation offers a reviewed move into the next non-overlapping cycle. Any task can also be moved manually. Its calendar reservation keeps its date. |
| Trace the impact | Click **Blocked** beside a commitment. Follow the direct prerequisite or a successor to its file and milestone. Review completion on the prerequisite. Other open prerequisites continue to appear after the change. |
| Work by keyboard | Tab to a row. Use ↑/↓ or K/J to move, X for multiple selection, Enter to select, and → to enter the detail panel. Native selects and buttons support the remaining decisions. The app's Undo shortcut and the toast revert a batch. |

```mermaid
flowchart LR
    Inbox -->|review client, epic, minutes| Backlog
    Inbox --> Deferred
    Deferred --> Backlog
    Backlog -->|rank and cycle in Markdown| Commitments
    Commitments --> Ledger
    Calendar[Calendar notes and working hours] --> Ledger
    Commitments --> Graph[Open prerequisite and milestone links]
    Ledger --> Read[Planning and get_cycle_plan]
    Graph --> Read
    Read --> Preview[Review affected files]
    Preview --> Apply[Apply under vault lock]
    Apply --> Journal[Audit and undo]
```

The ledger clips timed busy events and legacy blocks to configured working days and hours, then merges their intervals. Duplicate reservations for the same task earn one credit. A minute shared with an ordinary meeting or a different task earns none. Credit is capped at that task's estimate. Free and all-day entries follow Calendar's scheduling convention. The calculation is in local wall-clock minutes.

```text
free       = working minutes − union of busy minutes
to place   = estimated commitments − usable task reservation credits
balance    = free − to place
```

**Read over MCP.** Use `list_nodes` to locate the dated cycle note, then call `get_cycle_plan` with its vault-relative path and optional client. Each commitment includes its ID and file, known estimate, reservation credit, direct blocker status, milestone paths and unfunded minutes in rank order. The dependency map resolves each hop. `scope_option`, when present, gives a one-task alternative, its balance and arguments for a `write_note` dry run. After approval, a write-enabled agent can apply that edit and undo it with the returned action ID through `undo_agent_change`. The read-only server can answer the planning question independently.

```json
{"cycle":"cycles/2026-11-30.md","client":"Acme Corp"}
```

**Reproduce the acceptance case.** Open a disposable copy of the [planning vault](../src-tauri/tests/fixtures/cycle-planning/) and select the cycle beginning 30 November 2026. It contains two clients, two epics, two dated cycle notes, twelve tasks and a delivery milestone.

| Evidence | First cycle |
| --- | --- |
| Working hours | Ten weekdays × 8 h 30 min = 85 h |
| Meetings | 09:00–13:00 and 12:00–14:00 on Monday occupy 5 h |
| Reserved work | Tuesday's 09:00–11:00 block belongs to `activate`. Total busy time is 7 h. Free time is 78 h. |
| Commitments | Six estimates total 84 h. Subtract 2 h reserved for `activate` to get 82 h still to place. `exceptions` has an unknown estimate. |
| Forecast | 78 − 82 = **−4 h**. In rank order the four hours for `guide` fall beyond capacity. |
| Dependency evidence | `approval` blocks `activate` and `verify`. Both lead to the milestone `launch`. |
| One scope change | Move **Polish the field guide** into the 14 December cycle. The first cycle has 80 h estimated, 78 h outstanding and 78 h free. The known estimates fit exactly. The missing estimate and approval keep delivery open. The second cycle has 7 h estimated and no calendar entries. |

The native acceptance test reopens the vault, checks Board membership, backlog fields, linked calendar block and MCP results, then restores the original task bytes with Undo. It also covers stale reviews, overlapping reservations, scoped redaction, bulk triage and resolving the shared approval. Run `cargo test --manifest-path src-tauri/Cargo.toml --test cycle_planning`. For a browser preview, use the existing fixture generator on a disposable copy and open `preview.html?screen=work&view=planning&fixtures=/planning.json&now=2026-11-30T08:00` on port 1525 with the generated JSON served at that URL.

### Watch out for

- This is a whole-cycle budget for one shared work calendar. The rank forecast allocates free time to known estimates in order. A missing estimate keeps the answer open. Earned progress, elapsed time, holidays recorded as all-day events, individual staff calendars and Calendar's optional scheduling buffer are outside this calculation.
- The dependency graph represents open links already recorded in task files. A status-only blocker has no inferred cause. Milestone paths establish exposure. A slip date requires additional scheduling assumptions. A scoped-out prerequisite appears anonymously.
- With no calendar entries, working hours provide a provisional upper bound. A capture without a dated cycle enters Inbox. Existing unassigned tasks with backlog status still appear in Backlog. Milestones use zero duration. Container epics, initiatives and inline note checkboxes keep their existing Outline and Board behavior.
- Saved Board views retain their own filters and display settings. Planning shares ranks, relations and cycle membership. Its Inbox, Backlog, Cycle and Deferred queues have fixed meanings. Board rollover remains available for ended cycles.

### Sources

[Work automation](work-automation.md), [Calendar](calendar.md), [Jira research](research/jira.md), [synthetic acceptance](../src-tauri/tests/cycle_planning.rs). No additional external sources.
