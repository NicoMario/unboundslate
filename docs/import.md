# Import: Trello, Jira, Miro, Mural, calendars and Notion

## Before

Since Phase 1 UnboundSlate could import an **Obsidian** vault (copied as it is) and a **OneNote** HTML export (pages with their notebook and section). Everything else people keep their work in could not be brought over:

- Trello boards
- Jira issues
- Miro and Mural whiteboards
- calendars
- Notion workspaces

The import also wrote straight into the vault: there was no way to see what would be created before it happened, and no Undo. docs/parity.md listed "Importers: Mural / Miro, Jira / Trello, ICS" as missing.

## Now

Six new importers read the export files these tools produce, offline, and turn them into the same plain files as everything else in the vault:

- Markdown notes with typed frontmatter
- `type: database` notes with one note per row
- `.canvas.json` boards

Agents read the imported work with the usual tools (`get_node_context`, `query_database`, `get_canvas_topology`, `get_work_plan`). No converter or API sits in between.

```mermaid
flowchart LR
    src["Export file<br/>.json · .csv · .ics · .zip / folder"]
    plan["plan_import<br/>parse → ImportPlan<br/>(every file with its content)"]
    prev["Preview (dry run)<br/>counts by kind · conflicts<br/>warnings · first file"]
    run["apply<br/>write new files, skip existing<br/>index · return created paths"]
    undo["Undo<br/>created files → .unboundslate/trash"]
    vault[("Vault<br/>notes · databases · rows<br/>events · canvases · assets")]
    agents["Agents (MCP)<br/>import_preview · query_database<br/>get_canvas_topology · get_work_plan"]
    src --> plan --> prev
    prev -- "Run" --> run --> vault
    run -. "⌘Z / Undo import" .-> undo
    vault --> agents
    src -. "import_preview (read-only)" .-> agents
```

### How to use it

- **App:** Agents → **Import from your tools**.
  1. Pick the tool.
  2. Choose the export, or type its path. The hint under the tabs says which export to make in that tool.
  3. **Preview** lists every file that will be written: counts by kind, files that already exist (they are left alone), what does not map one to one, and the first file exactly as it will be written.
  4. **Run import** writes the files. **Undo import** (or ⌘Z) moves them to `.unboundslate/trash`; nothing is deleted.
- **⌘K:** `import trello`, `import jira`, `import miro`, `import mural`, `import calendar`, `import notion` or `import …` opens the section with that tool chosen. `import obsidian` and `import onenote` work as before.
- **CLI:**

  ```bash
  unboundslate import --format trello --source ~/Downloads/board.json --dest boards --dry-run
  unboundslate import --source ~/Downloads/Export.zip            # format detected
  unboundslate import --format ics --source team.ics --from 2026-11-01 --to 2027-03-31 --json
  ```

  The options are `--vault`, `--scale` (Miro / Mural), `--from` / `--to` (the ICS expansion window), `--dry-run` and `--json`. Inside the app bundle the CLI is `UnboundSlate.app/Contents/MacOS/unboundslate import …`.
- **MCP:** `import_preview` (read-only) returns the same dry run, so an agent can check an export and explain what an import would create. Running an import stays a user action: in the app or the CLI.

Every import goes to `imported/<format>/` unless you pick another folder. Ids derive from the source ids (card, issue, UID, page path). An import run twice therefore finds the same paths and skips them.

### Trello (board JSON)

| Trello | UnboundSlate |
| --- | --- |
| Board | Database note `imported/trello/<board>.md` with the views **Board** (grouped by list), **Table** and **Archived** |
| List | Option of the `status` select (in list order); archived lists stay as options |
| Card | Task note in `imported/trello/<board>/`, `status` = its list |
| Description | Body (Trello descriptions are Markdown already) |
| Checklists | `## <checklist>` with `- [ ]` / `- [x]`, so the card shows checklist progress |
| Labels | `tags` (multi-select "Labels"); unnamed labels use their colour |
| Members | `assignee` (first member), `members` (all) |
| Due / start / due complete | `due_date`, `start_date` (local time), `done: true` |
| Attachments | Files next to the JSON (`attachments/…`) are copied to `assets/trello/<board>/<card>/`; others become links under `## Attachments` |
| Cover | Image attachment → `cover` (files property, shown on the card); colour → `cover_color` |
| Comments | `## Comments` with author and time, oldest first |
| Archived card | `archived: true` (hidden from Board and Table, shown in Archived) |
| Card link | `trello_url`, `trello_id` |

### Jira (CSV export or Jira Cloud search JSON)

| Jira | UnboundSlate |
| --- | --- |
| Project | Database note `imported/jira/<project>.md` with **Board** (status), **Issues** table and **Sprints** board |
| Issue | Task note `imported/jira/<project>/<key>-<summary>.md`, `jira_key` |
| Issue type | Epic → `type: epic`, Story → `story`, Task / Sub-task / Bug → `task`; original in `issue_type`; bugs get the tag `bug` |
| Status | `status`: todo, in_progress, review, done, backlog, blocked, cancelled (unknown names via the status category); original in `jira_status` |
| Priority | `priority_score`: Blocker 100, Highest 95, Critical 90, High 75, Major 70, Medium 50, Minor 30, Low 25, Lowest / Trivial 10; original in `priority` |
| Story points | `story_points` (Story Points / Story point estimate, `customfield_10016` in JSON) |
| Original estimate | `duration_minutes` |
| Assignee, reporter, created, due date | `assignee`, `reporter`, `created`, `due_date` |
| Labels | `tags` |
| Sprint(s) | `sprint` (latest) and a `sprint-<name>` tag per sprint |
| Parent / Epic Link (key or id) | `relations: - type: parent` (the Work outline and Gantt use it); unknown parents in `jira_parent` |
| "Blocks" links | `relations: - type: blocks` |
| Description | Jira wiki markup → Markdown (headings, bold, italic, strike, monospace, code and noformat blocks, quotes, lists, tables, links, images, mentions); Jira Cloud ADF → Markdown |
| Comments | `## Comments` with author and time |

### Miro (REST API items JSON)

Save `GET /v2/boards/{id}/items` and `GET /v2/boards/{id}/connectors` as one file, `{"board": {...}, "items": [...], "connectors": [...]}`. The raw `{"data": [...]}` page with a `connectors.json` beside it also works.

| Miro | Canvas |
| --- | --- |
| Frame | Frame (`group`) with its title; drawn behind |
| Sticky note | Sticky; colours → presets (yellow 3, orange 2, red / pink 1, greens 4, cyan / blues 5, violet 6; grey and black keep `source_color`) |
| Shape | Shape: rectangle → box, round_rectangle → rounded, circle, triangle, star, arrows → block arrow, callout, flow_chart_terminator → start/end, rhombus / decision → decision, parallelogram / input-output → input/output, document, predefined process → subprocess, hexagon / preparation, trapezoid / manual operation, can / magnetic disk → database, cloud; fill → preset tint, border width and dash |
| Text | Text |
| Card, app card | A task note in `imported/miro/<board>/` (title, description, due date) shown as a **live card** |
| Image, embed, document | Link card with the URL |
| Connector | Connector with captions as label, `straight` / `elbowed` → elbow / `curved` route, dash, width, arrowheads from the stroke caps, snap sides |
| Position | Centre origin (relative to the canvas or the parent frame's top left) → top-left coordinates, snapped to the 8 px grid; `--scale` multiplies |

### Mural (widgets JSON or sticky CSV)

| Mural | Canvas |
| --- | --- |
| Area | Frame with its title and colour |
| Sticky note | Sticky with title and text; colour → nearest preset by hue (`source_color` otherwise), author from `createdBy`, `hidden` kept |
| Shape | Shape (rectangle, circle, diamond → decision, …) with fill and dash |
| Text | Text |
| Arrow with `startRefId` and `endRefId` | Connector with label, route (orthogonal → elbow) and tips |
| Free arrow | Line with its points and arrowheads |
| Image, file | Link card |
| Comment | Sticky tagged `comment` |
| Icon | Icon |
| Position | `x` / `y` of children are relative to their area, so they are made absolute; ×1.5 by default (138 px stickies → about 208 px) |
| CSV of stickies | Stickies laid out in a grid, one frame per area column; colour, tags and author columns are read by name |

### Calendars (.ics)

| iCalendar | Event note |
| --- | --- |
| `VEVENT` | `type: event` note `imported/ics/<calendar>/<date>-<summary>.md` (calendar = `X-WR-CALNAME` or the file name) |
| `DTSTART`, `DTEND` / `DURATION` | `start_date`, `end`, `duration_minutes`; all-day events `all_day: true` |
| Timed occurrences | `blocks: [{start, end, title}]`, the list `core/schedule.rs` reads, so they show on Today and Calendar |
| `RRULE` | Kept as `rrule`; DAILY / WEEKLY / MONTHLY / YEARLY with INTERVAL, COUNT, UNTIL, BYDAY (also `1MO`, `-1FR`), BYMONTHDAY, BYMONTH expanded into blocks for a window (30 days back to 180 days ahead, or `--from` / `--to`); all-day series list `occurrences` |
| `EXDATE` | `exdates`, left out of the blocks |
| `RECURRENCE-ID` | A note of its own (`recurrence_of`, `recurrence_id`); the original occurrence is left out of the series |
| `ATTENDEE`, `ORGANIZER` | `attendees` ("Name <email> (accepted)"), `organizer`, `## Attendees`, tag `meeting` |
| `LOCATION`, `DESCRIPTION`, `URL`, `STATUS`, `CATEGORIES`, `UID` | `location`, body, `url`, `ics_status`, tags, `uid` |
| `VTODO`, `VJOURNAL`, alarms | Skipped (reported) |

### Notion (Markdown & CSV export)

| Notion | UnboundSlate |
| --- | --- |
| Page `Name <32-hex id>.md` | Note `imported/notion/<path>/<name>.md`, the id removed from file and folder names; sub-pages in the folder named like their page |
| Page properties (first `Key: value` paragraph) | Frontmatter (`tags` from Tags) |
| Link to a page or database | `[[imported/notion/…/page\|Text]]` wikilink (resolves in the index) |
| Database `Name <id>.csv` (prefers `_all.csv`) | Database note with a **Table** view and a **Board** grouped by Status (or the first select) |
| Columns | Properties inferred from the values: checkbox (Yes / No), relation (`Title (Page.md)`), number, date (also ranges; start kept), URL, email, person (Assign, Owner, …), select / multi-select (few repeated values, comma lists), text |
| Status, Tags, Due / Date, Assign | `status`, `tags`, `due_date`, `assignee`, so Work, Today and the database views use them |
| Row page | Row note with the typed values in frontmatter, its body kept, property lines removed |
| Row without a page | Row note with the values |
| Images and files | `assets/notion/<path>/…`, links rewritten |
| Zip | Read directly, including Notion's nested `Part-N.zip` archives (up to 2 GB; larger exports: unzip and choose the folder) |

### Code

| Where | What |
| --- | --- |
| `src-tauri/src/core/import/` | `plan.rs` (ImportPlan, preview, apply), `trello.rs`, `jira.rs`, `miro.rs`, `mural.rs`, `ics.rs`, `notion.rs`, `util.rs`; `mod.rs` has `plan_import`, `preview_import`, `run_import`, `undo_import` and `detect` |
| `src-tauri/tests/fixtures/import/` | Hand-written fixtures for every format, no real data |
| Tauri | `import_preview`, `import_run`, `import_undo` |
| MCP | `import_preview` (read-only, also with `--read-only`) |
| CLI | `unboundslate import` (`cli.rs`, dispatched in `main.rs`) |
| UI | `src/screens/Import.tsx` on Agents; ⌘K actions in `planner.ts` / `execute.ts` |
| Dependencies | `csv` (CSV with repeated Jira columns) and `zip` (deflate only); the ICS parser and RRULE expansion are written here |

## Watch out for

- **Exports, not APIs.** Nothing is fetched from the network, and no login is needed. Files the export only links to stay links: Trello attachments, Miro images and Mural images. Put Trello attachments next to the JSON to copy them.
- **Time zones.** UTC times (Trello, Jira Cloud, ICS `…Z`) are converted to this Mac's time zone. ICS times with a `TZID` are kept as wall-clock time: an event at 10:00 Europe/Berlin stays 10:00 even on a Mac set to another zone. The preview warns about it.
- **Recurring events** become blocks only inside the window. Run the import again with another `--from` / `--to` for other periods; existing notes are skipped, so in that case remove the earlier event notes first. Rules with BYSETPOS, BYWEEKNO, BYYEARDAY, BYHOUR and similar are kept but not expanded; only the first date becomes a block.
- **No sync.** An import is a one-time copy. A second run skips files that exist; it does not update them.
- **Not mapped:**
  - Trello: activity other than comments; stickers; Power-Ups; custom fields.
  - Jira: comment authors in the CSV are account ids; worklogs, attachments, components and fix versions.
  - Miro: mind-map nodes, tags (only ids in the items API), rotation (kept as `rotation`, drawn upright), comments, and free connectors without both ends.
  - Mural: tags (ids in the API), rotation as with Miro, voting results.
  - Notion: inline databases inside a page body become a link to the database note; formulas, rollups and synced blocks arrive as their exported values; date ranges keep their start.
  - The preview lists what it met under **Not one to one**.
- **Type inference in Notion** guesses from the values. A select column whose values all differ becomes text, and a column of numbers stored as text becomes a number. The column type can be changed afterwards in the database header.
- **Undo** moves only the files the import created. Edits made to those files afterwards go to the trash with them.
- **Big exports.** The plan holds every note in memory before writing. A zip is read into memory, up to 2 GB.

## Sources

- Trello board JSON export: https://support.atlassian.com/trello/docs/exporting-data-from-trello/
- Trello REST objects (cards, lists, checklists, actions): https://developer.atlassian.com/cloud/trello/rest/
- Jira CSV export: https://support.atlassian.com/jira-software-cloud/docs/export-your-issues/
- Jira Cloud search API and fields: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
- Jira wiki markup (text formatting notation): https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa?section=all
- Atlassian Document Format: https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
- Miro REST API v2 board items and connectors: https://developers.miro.com/reference/api-reference and https://developers.miro.com/docs/rest-api-reference-guide
- Mural public API, widgets (fields, types, coordinates relative to the parent area): https://developers.mural.co/public/reference/getmuralwidgets
- Mural export options (including CSV): https://support.mural.co/en/articles/2113740-export-a-mural
- iCalendar, RFC 5545 (content lines, folding, VEVENT, RRULE, EXDATE, RECURRENCE-ID): https://datatracker.ietf.org/doc/html/rfc5545
- Notion export as Markdown & CSV: https://www.notion.com/help/export-your-content
- JSON Canvas 1.0 (target format of the boards): https://jsoncanvas.org/spec/1.0/
- The Mural widget fields were checked against Mural's API reference. The Miro item fields come from the Miro API reference and are assumed, because its pages could not be loaded during this work. The Notion file layout (32-hex ids, `_all.csv`, `Part-N.zip`) was not checked against Notion's documentation, which does not describe it in detail. The fixtures were written by hand from these formats.
- No studies or YouTube videos were used.
