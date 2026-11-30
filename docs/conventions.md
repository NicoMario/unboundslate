# Vault conventions, checkbox tasks and navigation for real vaults

## Before

The core model only understood the app's own vocabulary: a client was `client:` in the frontmatter, a task was a note with `type: task`, new notes went to `clients/<slug>/…` with slug file names, and statuses had to be `todo`, `in_progress`, `done` and so on. The November audit opened a copy of a real-world German Obsidian vault and the app showed nothing: Today said "Nothing open", Work was empty and the client scope listed no client, although the vault keeps one folder per customer, `customer:` fields, a `type: customer` overview note per client and dozens of open `- [ ]` action items. Agents saw the same emptiness through `get_schema` and wrote new notes into a parallel `clients/` tree. Navigation had no quick switcher, the page tree was a flat list with dozens of identical "Übersicht" titles, and ⌘K turned any unknown input (a page title, "settings") into a task and understood no German.

## Now

### Conventions file

Each vault can carry `.unboundslate/conventions.json` (`core/conventions.rs`). It maps the vault's own vocabulary onto the unchanged core model:

| Field | Meaning | Example (typical German vault) |
| --- | --- | --- |
| `client_fields` | Frontmatter keys that name a client, first match wins (`client` is always last) | `customer`, `client` |
| `client_types` | `type:` of the note that *is* a client | `customer`, `client` |
| `client_name_fields` | Name keys on such a note (else folder, else title) | `customer_name` |
| `client_folders` | Patterns with one `{client}`: every note below belongs to that client | `Kunden/{client}/` |
| `ignore` | Template folders (`40 Vorlagen/`) and `_*` for names starting with `_` | |
| `placeholders` | Values meaning "not filled in" (`REPLACE-ME`, `{{…}}`) | |
| `statuses` | Vault status word → core status | `erledigt = done`, `archived = done` |
| `checkbox_tasks` | Open `- [ ]` lines in ordinary notes are tasks | `true` |
| `placement`, `file_names`, `meeting_file_name`, `write_client_field` | Where new notes go and how they are named | `Kunden/{client}/Aufgaben/`, title-style names, `{date} – {title}`, `customer` |

The mapping is applied in exactly one place: when a note is indexed (`Conventions::apply`, called from `Vault::index_file_inner`). It sets the derived client and status in the index only; the Markdown files are never rewritten. Everything downstream (`NodeSummary.client`, `ClientInfo`, the priority engine, `work_items`, the MCP tools) keeps its API.

```mermaid
flowchart LR
    file["Note on disk<br/>customer: X · status: erledigt"] --> parse["parse_note"]
    conv[(".unboundslate/<br/>conventions.json")] --> apply["Conventions::apply<br/>(index only)"]
    parse --> apply --> index[("SQLite index<br/>client = X · status = done")]
    index --> ui["Today · Work · client scope"]
    index --> mcp["MCP: get_schema, get_work_plan, …"]
    conv --> place["conventional_path<br/>new tasks, notes, meetings"]
```

Without a file the defaults are the app's previous behaviour, so existing vaults and the demo do not change.

### Detect → review → apply

```mermaid
sequenceDiagram
    participant App
    participant Core as Rust core
    App->>Core: get_conventions (exists = false)
    App->>Core: detect_conventions (background, read-only)
    Core-->>App: proposal + evidence + effect (clients 0 → 1, 91 checkbox tasks)
    App-->>App: top bar shows "N clients and M open checkboxes found · review"
    App->>Core: save_conventions (after Apply in Settings)
    Core->>Core: write conventions.json, invalidate Markdown hashes, re-index
    App-->>App: Today/Work show the clients and action items, ⌘Z restores the old rules
```

The detector scans frontmatter keys (`customer`, `kunde`, `mandant`, …), client types, folders named like `Kunden`/`Clients` and their children, task and meeting subfolders, inbox folders, title-style vs. slug file names, dated meeting names (`2026-11-22 – …`), German/English status words and open checkboxes. Template folders and placeholder values never count as evidence.

On a typical German consulting vault (for example the synthetic one in `scripts/agent-eval/fixture-vault/`) it proposes: `customer` as client field, one client folder pattern such as `Mandate/{client}/`, `type: customer`, an inbox folder, title file names, `{date} – {title}` for meetings, the status words in use, and the open checkboxes as tasks. On the real-world vault copy from the audit this took the client scope from 0 to 1 client, the notes with a client from 0 to 43, and put 91 open checkboxes from 11 notes into Today and Work.

Ways to run it:

- In the app: **Settings → Conventions** (top bar, or ⌘,). Every field is editable; **Apply** is the one primary action.
- Headless: `unboundslate conventions --vault <path> [--json] [--apply]` (also `unboundslate-mcp conventions …`).
- Agents read the result in `get_schema` → `vault.conventions` (fields, placement rules and example paths).

### Checkbox tasks

With `checkbox_tasks` on, every `- [ ]` / `- [x]` line in a note that is not itself a task, template or ignored path becomes a work item (`core/work.rs`):

- id `cb:<note id>:<body line>`, `task.node_type = "checkbox"`, `task.path` = the note, `project` = the note's project or title, `client` = the note's (derived) client;
- inline dates: `📅 2026-12-01`, `(due: 2026-12-01)`, `[due:: 2026-12-01]`, `@due(…)`, `fällig: 1.12.2026`; start `⏳`/`🛫`; priority `⏫ 🔼 🔽`; `#tags`;
- `WorkItem.checkbox` / `PrioritizedTask.checkbox` carry the note id, title, path, line and the raw text;
- they rank in the priority engine, appear on Today, Work (all views), in `list_clients` counts and in `get_work_plan` for agents. The smart calendar planner skips them for now.

Ticking one (`set_checkbox`, or `upsert_task` with a `cb:` id and a status) changes exactly one byte of the note (`[ ]` ↔ `[x]`). When lines moved since indexing, the checkbox with the same text is used; a duplicate text is refused rather than guessed. Other fields of a checkbox task (title, dates) are edited in the note.

### Navigation

- **Quick switcher** (⌘O and ⌘P, or `help` in ⌘K): fuzzy over titles and folder paths (`src/lib/fuzzy.ts`): word starts and initials score highest ("ps" → "Projekt-Steckbrief"), umlauts fold ("ubersicht"), every word may come from the title or the folder ("über mi" picks the right one of 51 "00 Übersicht"), recent pages first when empty. Each row shows the shortest folder suffix that tells identical titles apart.
- **Back/forward**: ⌘[ and ⌘] walk the pages opened in this session (`store.history`); recent pages persist per viewer.
- **Page tree** (`src/components/PageTree.tsx`): a real folder tree with disclosure, counts, full path on hover, open state remembered per vault, the current page's folders opened automatically, a filter field, keyboard navigation (↑↓←→, Home/End, ⏎, F2 rename, ⌘⌫ trash) and a context menu. New page and New folder work in the focused folder (file names follow the conventions). Rename (`rename_note`, `core/lifecycle.rs`) renames the file, a `title:` that repeated the old name, and links to it (path links always, `[[Name]]` links only when the old name was unique), line by line; Undo renames back. Delete moves the file into `.unboundslate/trash/` with Undo.

### ⌘K command line

`src/lib/planner.ts` and `core/capture.rs` share the rules and `src-tauri/tests/capture-cases.json` (29 cases, 16 German or intent cases).

- Unknown input never creates a task: it searches and navigates (page names first, then full text), with "Create a task instead" as an explicit text action.
- An exact page title always opens the page.
- A task is planned only with explicit intent (`+ …`, `task …`, `todo …`, `Aufgabe …`, `remind me …`, `Erinnere mich …`) or when the sentence carries a date or a known client (`Capture.intent`).
- German: `heute`, `morgen`, `übermorgen`, weekdays, `nächsten Freitag`, `nächste Woche`, `in 3 Tagen`, `bis/am`, `3. Dezember`, `um 10 Uhr`, `14 Uhr`, `2 Stunden`, `1,5 Std`, `90 Minuten`, `hohe Priorität`, `dringend`, `für/bei/an <Kunde>`, `erledigt …`, `… erledigt`, `starte …`. English gained `at 3pm`, and weekday words no longer match inside words ("monitoring" is not Monday).
- `settings`, `sync`, `conventions`, `agents`, `import`, `undo`, `back`, `help` and German screen names navigate.
- The plan reports real conflicts: past date, duplicate open task, unknown client, weekend, overlap with a time block on that day, two or more other tasks due that day; missing client/date/estimate are listed neutrally. The target path follows the conventions.

## Watch out for

- The conventions are applied at index time. After editing `conventions.json` by hand, run "rescan" or apply in Settings; Settings re-indexes all Markdown notes (on very large vaults this takes as long as a cold index).
- `.unboundslate/` is ignored as derived data; on save the app adds `!conventions.json` to its `.gitignore`. Sync of `.unboundslate/` is not covered.
- The index's stored frontmatter JSON contains the derived `client`; the file does not.
- Checkbox ids contain the body line. After edits elsewhere in the note the id can change; ticking by text covers the common case, duplicates are refused.
- New tasks are still written as task notes (in the conventions' task folder), not appended as `- [ ]` lines to an overview note. That would match how many checkbox-based vaults work and is an open point.
- Status mapping only changes the indexed `status` column; the vault's own statuses (draft, active, proposed) stay as they are and are not work states.
- Folder trees keep "virtual" new folders only until the first page is created in them; an empty folder is not written to disk.
- Time blocks for conflict checks come from the calendar notes of that day; Google events appear only when they were synced into the vault.

## Sources

- Obsidian Tasks plugin, task format (📅, ⏳, 🛫, ✅, priority emoji): https://publish.obsidian.md/tasks/Reference/Task+Formats/Tasks+Emoji+Format
- Dataview inline fields (`[due:: …]`): https://blacksmithgu.github.io/obsidian-dataview/annotation/add-metadata/
- Obsidian quick switcher and file explorer behaviour: https://help.obsidian.md/Plugins/Quick+switcher
- WCAG 2.1 contrast (1.4.3 text, 1.4.11 non-text): https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html, https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast.html
- WAI-ARIA tree view pattern (keyboard model of the page tree): https://www.w3.org/WAI/ARIA/apg/patterns/treeview/
- The local audit reports (UX, agent experience) on copies of real-world vaults; not committed because they quote real notes.
- No studies or YouTube videos were used.
