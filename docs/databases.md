# Databases: Notion and Trello on plain Markdown (Phase 6)

## Before

Tasks had five fixed views (Phase 3), but there was no way to define your own collection of things with your own fields: a sales pipeline, a content calendar, a reading list or a hiring board. Notion does this with databases and Trello with boards of cards. Both keep the data in their own cloud format, so an agent only sees it through an export or an API, and a row cannot be a normal note at the same time.

## Now

```mermaid
flowchart LR
    db["deals.md<br/>type: database<br/>properties · views · source"]
    rows["deals/*.md<br/>one note per row<br/>values in frontmatter"]
    q["query_database<br/>filter · sort · group<br/>formulas · rollups · checklists"]
    ui["Knowledge → Database<br/>Table · Board · Gallery · List"]
    agent["Agents (MCP)<br/>query_database · upsert_row"]
    db --> q
    rows --> q
    q --> ui & agent
    ui -- "edit a cell, drag a card,<br/>add a row or property" --> rows & db
    agent -- upsert_row --> rows
```

A database is a note with `type: database`. Its frontmatter holds:

- **`properties`:** key, name, type and options.
- **`views`:** table, board, gallery, list, calendar or timeline, each with filter, sort, group, the visible columns and (calendar, timeline) the date properties.
- **`source`:** where its rows are. By default this is a folder named like the database next to it. It can also be every note of a type, client or tag.

Every row is an ordinary Markdown note whose frontmatter carries the values, so a deal can be linked, embedded, put on a canvas and edited like any page. Nothing is locked in a database format, and agents read the same files.

```yaml
type: database
title: Deals
source: { folder: clients/acme-corp/deals }
properties:
- { key: status, name: Stage, type: select, options: [Lead, Proposal, Negotiation, Won, Lost] }
- { key: value, name: Value, type: number, format: euro }
- { key: weighted, name: Weighted, type: formula, formula: "value * probability / 100" }
views:
- { name: Pipeline, kind: board, group_by: status }
- { name: Open, kind: table, filter: [{ key: status, op: ne, value: Won }] }
```

### Using it

- **New database** at the bottom of the page list in Knowledge creates one with Status, Tags and Date and a table and board view, in the current client's folder.
- **Database tab:** opening a database shows its views as tabs; **+ View** adds a table, board, gallery or list.
  - **Table:** click a cell to edit it. Text, number, select (with suggestions), multi-select (comma separated), date (picker), checkbox, person, URL, email, relation (to other notes, with suggestions) and files.
  - **Columns:** click a column header to rename it, change its type, edit options, write a formula, configure a rollup, set a number format (euro, dollar, percent), sort, hide it in the view or delete it. **+** adds a property.
  - **Board (Trello):** columns per value of a select property (**Group by**). Drag a card to another column to change the value, and **+ Add a card** in a column adds one with that value. Cards show tags as coloured squares, the title, filled values, a cover image (the first image the note embeds or a files property) and the progress of its `- [ ]` checklist.
  - **Gallery** shows the cards with covers; **List** shows titles with three values.
  - **Filter:** conditions is / is not / contains / > / < / is empty / is not empty, saved with the view.
- **New row** adds a note in the database's folder; clicking a title opens it.
- **Copy for an AI** copies the view as a Markdown table.

### Calendar and timeline views

**Before.** A database could be read as a table, board, gallery or list. Dates were cells; there was no way to see rows on a month or as bars over time, so a content calendar or a deal timeline still needed another tool.

**Now.** **+ View → Calendar** or **Timeline**.

- **Calendar:** a month grid (Monday first) with every row on the day of its date property (**Date** in the toolbar picks it; the first date property is the default). Drag a row to another day to change the date (a time of day like `T09:30` is kept), **+** on a day adds a row with that date, rows without a date are listed below the grid and can be dragged onto a day. ‹ › and **Today** move between months.
- **Timeline:** one lane per row with a bar from **Start** to **End** (two date properties; without an end, bars are one day long). Drag a bar to move both dates, drag its left or right edge to change one. A click in the lane of an undated row places it on that day. Today is a Signal line; the view opens with today in sight.
- Stored in the view: `{ name: Calendar, kind: calendar, date_by: due_date }` and `{ name: Timeline, kind: timeline, date_by: start_date, end_by: due_date }`.
- **For agents** `query_database` returns these views as one table in date order: `| Date | Title | … |` for the calendar and `| Start | End | Days | Title | … |` for the timeline, undated rows last as “No date”. Embed one in a page with `![[Deals#Calendar]]`.

### Two-way relations

**Before.** A relation was a list of titles in one note's frontmatter. The other side knew nothing about it, so "which deal is this task for?" had to be kept by hand in two places.

**Now.** In a relation's column menu choose the related database (**Rows of …**) and tick **Two-way**. The relation gets `database` and `inverse`:

```yaml
- { key: tasks, name: Tasks, type: relation, database: db-tasks, inverse: project_of }
```

```mermaid
sequenceDiagram
    participant U as Table cell, row page or upsert_row
    participant C as set_row_values
    participant A as Project “Launch”
    participant B as Task “Ship it”
    U->>C: tasks = [Write spec, Ship it]
    C->>A: write tasks
    C->>C: added = Ship it, removed = –
    C->>B: project_of += Launch (raw write, no echo)
    Note over A,B: Rollups over tasks see the new list at once
```

- Saving the schema creates the inverse property in the related database when it is missing (named after this database) and mirrors the values that already exist, as Notion does when a relation becomes two-way.
- Setting either side updates the other; removing a related row removes this row on the other side. Lists keep their style: if the other side writes `[[links]]`, the new entry is a `[[link]]` too. Self-relations in one database (`blocks` ↔ `blocked_by`) work the same way.
- Without `database`, `inverse` still works on any notes (the demo: **Deals → Delivery** ↔ the task's `deal`).
- Rollups follow relations as before, so a rollup over a two-way relation is right on both sides.
- Every write of a sync happens inside the same logged agent action, so `undo_agent_change` reverts both sides together.

### Rows are pages

A row note opens with **Properties · <database>** expanded: the database's properties with the table's typed editors, computed formulas and rollups, then the note's other frontmatter. `database_row(note)` (and `get_page_state` for agents) returns the database, schema and computed values of a page.

### Formulas and rollups

- **Formulas** support:
  - arithmetic and comparisons, `&&` `||` `!`, and `if(cond, a, b)`
  - number functions: `round`, `min`, `max`, `sum`, `abs`, `floor`, `ceil`
  - text functions: `len`, `concat`, `lower`, `upper`, `contains`, `empty`, and text in quotes
  - date functions: `today()`, `date()`, `days_until(d)`, `days_between(a, b)`, and date ± days
  - other properties by key or by name with `prop("Close date")`
  - `progress`, the share of checked checklist items
- **Rollups** follow a relation property to the related notes and combine one of their properties with count, sum, avg, min, max, percent_checked or list.
- **Errors** in a formula show the cell in Amber with the message, and agents get them in `errors`.

### For agents

| Tool | Does |
| --- | --- |
| `query_database` | Without arguments: the list of databases. With `database`: the schema (types, options, formulas), all rows with computed values and checklist progress, the board groups, and the view as a Markdown table. Optional `view`, extra `filter` and `limit`. |
| `upsert_row` | Add a row, or change values of a row (by key or name, coerced to the property type; computed properties are refused). Logged and undoable like every agent write. |
| `write_note` with `fields` | Change the schema, views or source of the database note. |

`get_schema` describes the database format and the formula language.

**Demo.** The demo vault has a **Deals** database for Acme Corp with four deals: a pipeline board, a table sorted by value and an "Open" view, a weighted-value formula and checklists.

## Watch out for

- **Not yet like Notion:**
  - drag to reorder rows or columns, column widths
  - week and day calendars, timeline dependencies and grouping into swimlanes (the Work screen's Gantt has dependencies)
  - relation suggestions limited to the related database's rows (all note titles are suggested)
  - renaming a row does not rename it in the other side's relation list; the title in the list goes stale until it is set again
  - page templates per database
  - sub-items, and database-level permissions
- **Not yet like Trello:**
  - card comments and activity, members with avatars, attachments other than the cover
  - automation rules ("Butler"); No-code triggers are planned in Phase 6 with recurrence
- **Rows are files.** Deleting a row is deleting (trashing) its note. Renaming a property's *key* would orphan the stored values, so the UI renames only the visible name.
- **Speed:** a database reads all Markdown frontmatter from the index each time; this is fast for thousands of rows, but has not been measured at 25,000.
- **Preview limits:** the browser preview cannot regroup a board after a drag, because its data is mocked. The Rust tests cover regrouping.

## Sources

- Notion databases, properties, views, formulas and rollups as the reference for the feature set: https://www.notion.com/help/intro-to-databases and https://www.notion.com/help/formulas
- Trello cards, lists, labels, checklists and covers: https://support.atlassian.com/trello/docs/
- Obsidian frontmatter properties (values in YAML so other tools keep working): https://help.obsidian.md/properties
- Notion calendar and timeline views, two-way relations (reference for the behaviour): https://www.notion.com/help/calendars, https://www.notion.com/help/timelines, https://www.notion.com/help/relations-and-rollups
- No studies or YouTube videos were used.
