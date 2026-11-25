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
- **`views`:** table, board, gallery or list, each with filter, sort, group and the visible columns.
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
  - a calendar or timeline view of a database
  - relations that are kept two-way automatically
  - drag to reorder rows or columns, column widths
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
- No studies or YouTube videos were used.
