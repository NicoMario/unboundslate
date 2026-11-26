# Teardown: Obsidian (core plugins, Bases, plugin API, top community plugins)

Status: 26 November 2026, Obsidian 1.15.1 (desktop and mobile, released 12 November 2026). Obsidian is closed source, but its plugin API type definitions (`obsidian.d.ts`, `canvas.d.ts`, `publish.d.ts`), the developer docs, the help site, the changelog and the roadmap are public. This teardown draws on those, on the plugin directory (community.obsidian.md, launched May 2026), on forum and Hacker News threads, and on review sites. Anything said about Obsidian's internals that is not documented is marked **inference**. Statements about UnboundSlate come from `docs/knowledge.md`, `docs/databases.md`, `docs/parity.md` and a grep of the code in this repository.

## Summary

Obsidian is a free (personal and, since 2025, also commercial use) desktop and mobile Markdown editor over a plain folder, the "vault". It is Electron on desktop and Capacitor on mobile, with a CodeMirror 6 editor, and it makes money from two optional cloud services: Sync ($4–$10 per user per month) and Publish ($8–$10 per site per month), plus voluntary Catalyst ($25 one-off, early access) and commercial licenses ($50 per user per year, optional).

Three things explain its position:

1. **Files over app.** Everything is `.md` with YAML frontmatter, plus two open JSON formats Obsidian defined itself: JSON Canvas (`.canvas`) and Bases (`.base`, YAML). Users trust it because they can leave. This is the same bet UnboundSlate makes.
2. **A small core plus a huge plugin ecosystem.** About 29 core plugins (toggleable features shipped with the app) and, as of November 2026, roughly 10,000 community plugins and 1,000 themes with over 120 million downloads. Most power-user workflows are plugin stacks: Dataview + Templater + Tasks + Periodic Notes + QuickAdd, with Excalidraw for drawing.
3. **A steady move from "plugin territory" into core.** In the last 18 months Obsidian absorbed much of Dataview (Bases, 1.9, May 2025, then group by, summaries, list view, map view, kanban view in 1.14, October 2026), Settings Search (1.13), Web Clipper (separate browser extension), the Obsidian CLI (1.12, February 2026), Headless Sync, Quick Capture widgets on iOS/Android and official agent skills (November 2026). MCP, multiplayer editing, PDF annotation and a Bases calendar view are on the public roadmap.

Its weaknesses are just as consistent in user feedback:

- **No real-time collaboration.** Shared vaults through Sync are file-level, not Google-Docs-style. "Multiplayer" is only "Planned".
- **Sync conflicts.** Markdown is merged with diff-match-patch (which can duplicate text), everything else is last-modified-wins. Notes created on two devices within minutes can overwrite each other. Daily notes and Templater at startup are the documented trigger.
- **Plugin fragility and safety.** Plugins run unsandboxed with full Node/Electron access. Obsidian says it "cannot reliably restrict plugins to specific permissions". Key plugins are maintained by one volunteer (Kanban is "looking for new maintainers", Projects was discontinued in May 2025, Dataview's updates slowed after its author moved to Datacore).
- **Learning curve.** A blank vault, many plugins to choose, and three languages to learn (Dataview DQL, Templater JS, Bases formulas).
- **Mobile.** Slow start on large vaults, desktop-only plugins, and memory reloads on iOS. A native iOS interface is "In progress".
- **Live Preview quirks.** Lag in large tables, syntax showing at the cursor, and table editing bugs.

For UnboundSlate the lessons are:

- **Format fidelity is table stakes.** We must read and write `.base`, `.canvas`, Dataview fields and Tasks emoji without loss, because those vaults are our import base.
- **The interesting space is what Obsidian structurally cannot do.** Agents with dry run, audit log and undo; a Rust core with a typed index; sandboxed extensions.
- **Obsidian is now moving straight at "AI-native":** CLI, skills, MCP on the roadmap. Our lead on agent tooling is real but time-limited.

## Feature inventory

Legend: (C) core plugin, (A) always-on app feature, (S) paid service, (X) official extension outside the app.

### Epic 1: Editor and Markdown

| Feature | Detail |
| --- | --- |
| Editing modes (A) | **Live Preview** (CM6 decorations render Markdown inline and reveal syntax at the cursor), **Source mode** (raw Markdown with highlighting), **Reading view** (Markdown → HTML via post processors). Toggle with `⌘E`. 1.15.1: syntax is no longer revealed at the cursor when a note first opens. |
| Markdown dialect (A) | CommonMark + GFM (tables, task lists, strikethrough), plus `==highlight==` (1.14: six colors via a leading color emoji), `[[wikilinks]]`, `![[embeds]]`, `[[Note#Heading]]`, `[[Note#^block-id]]`, `%%comments%%`, footnotes `[^1]` and inline `^[…]`, callouts `> [!type]+/-` (foldable), LaTeX via MathJax (MathJax 4.1.3 since 1.14), Mermaid (1.15: new "Pele" renderer, Mermaid 12.1 syntax, theme colors, zoom and pan), code blocks with Prism highlighting. |
| Smart lists (A) | Tab/⇧Tab indent; 1.15 moves children with the parent, prevents over-indenting, Enter on a parent adds a nested item. Indent/Unindent commands since 1.10.3. |
| Tables (A) | Live Preview table editor (add/move rows and columns, alignment). Known for lag beyond ~100 rows and occasional text loss bugs (forum). |
| Images (A) | 1.12: corner-drag resize; 1.13: keyboard selection, fullscreen lightbox with pan and zoom, `+`/`−`/`0` resize, `![[img.png|300]]` width syntax. |
| Paste handling (A) | URL paste over selected text creates a Markdown link (1.11); HTML copy (1.12); paste without formatting `⌘⇧V`. |
| Multiple cursors, Vim mode (A) | Alt-click for multiple cursors; a full Vim mode (CM6 vim) with `:image`, `g?`, `:put` and more in 1.15. |
| Spellcheck, RTL (A) | OS spellcheck; full RTL workspace mirroring in 1.14. |
| Slash commands (C) | `/` in the editor opens a filtered command palette of editor commands (not a block menu like Notion's). Off by default. |
| Footnotes view (C) | Side panel listing footnotes of the current note. |
| Word count (C) | Status bar word and character count, selection-aware. |
| Note composer (C) | Merge a note into another, or extract a selection or heading into a new note, with links updated. |
| Unique note creator (C) | Creates a note with a timestamp name (Zettelkasten IDs), optionally from a template. |
| File recovery (C) | Periodic local snapshots per file (default every 5 minutes, kept 7 days); diff and restore. CLI `history`, `diff`, `restore` since 1.12. |
| Open single files (A) | 1.14: open `.md` files outside the vault; macOS Quick Look for `.md`; Obsidian in "Open with". |

### Epic 2: Linking, navigation and search

| Feature | Detail |
| --- | --- |
| Wikilinks and link updating (A) | Links resolve by shortest unique path; renaming or moving a file rewrites links vault-wide (setting). Markdown-link mode available. |
| Backlinks (C) | Linked and **unlinked mentions** panel, per note or at the bottom of the note; link a mention in one click. Search inside it ignores accents since 1.15.1. |
| Outgoing links (C) | Links and unlinked candidates from the active note. |
| Outline (C) | Heading tree of the active note; drag headings to reorder sections; search. |
| Page preview (C) | Hover a link (`⌘`-hover by default in editing) to see a popover of the note, heading or block. Popovers can be pinned and edited. |
| Graph view (C) | Global and local graph (depth slider), force layout (canvas/WebGL, **inference**: PixiJS), filters by search query, groups colored by query, orphans toggle, arrows, tags and attachments as nodes, a "time-lapse" animation. Known to slow down above tens of thousands of nodes. |
| Quick switcher (C) | `⌘O`: fuzzy file search (always fuzzy since 1.14.2), create a note if none matches, open in new tab with `⌘↵`. Accent-insensitive since 1.15. |
| Command palette (C) | `⌘P`: every command, pinned commands, shows hotkeys. |
| Search (C) | `⌘⇧F`: operators `path:`, `file:`, `tag:`, `line:()`, `block:()`, `section:()`, `task:`, `task-todo:`, `[property:value]`, regex `/…/`, boolean logic. 1.15.1 adds "Relevance" sort and accent-insensitive matching; embed results with a ```` ```query ```` block. |
| Bookmarks (C) | Bookmark files, headings, blocks, searches, graphs and folders in nested groups; searchable since 1.13. |
| Tags view (C) | Tag tree with counts, nested tags `#a/b`. |
| Properties view (C) | All property keys in the vault with counts and types; rename a key everywhere. |
| Random note (C) | Opens a random note. |
| Web viewer (C) | Opens external links in an in-app browser tab (desktop 1.8; mobile as a sheet in 1.15.1), reader mode, "Save to vault" via Web Clipper logic. |
| Navigation history (A) | Back/forward `⌘⌥←/→`, per-tab history. |

### Epic 3: Structure, properties and databases (Bases)

| Feature | Detail |
| --- | --- |
| Properties (A) | Typed frontmatter: text, list, number, checkbox, date, date & time, plus the special `tags`, `aliases`, `cssclasses`. Type is per key, vault-wide (`.obsidian/types.json`). Markdown links inside text and list properties since 1.11 (updated on rename). A date-picker overhaul is "In progress". |
| Bases (C) | A `.base` file (YAML) or a ```` ```base ```` code block: global `filters`, named `formulas`, `properties` (display names), custom `summaries`, and a list of `views`. Rows are **files** (notes and other files) with their properties; file properties `file.name`, `file.folder`, `file.ctime`, `file.size`, `file.ext`, `file.tags`, `file.links`, `file.backlinks`… |
| Bases views | **Table** (editable cells, column resize, keyboard nav, copy/paste, undo, summaries per column), **List** (bullets or numbers), **Cards** (gallery with cover image), **Kanban** (1.14: columns by **Group by**, drag between groups, cards move between folder columns when grouped by folder, new notes go to that folder), **Map** (official Maps plugin, pins from coordinates). Plugins can register more views (`registerBasesView`). Calendar view is "Planned". |
| Bases filters | Nested `and`/`or`/`not`, operators `== != > < >= <=`, functions such as `file.hasTag()`, `file.hasLink()`, `file.inFolder()`. Global AND view filters. 1.15 drag to reorder filters and move them between "All views" and "This view". |
| Bases formulas | An expression language with methods on typed values: `price.toFixed(2)`, `if()`, date arithmetic, list functions (`.map`, `.filter`, `.contains` since 1.10.3), `escapeHTML()`, `link()`, `icon()`, `image()`. Formulas may reference other formulas (no cycles). Summaries use `values` (`values.mean().round(3)`); built-ins Average, Min, Max, Sum, Median, Unique, Empty, Filled… |
| Bases grouping | `groupBy` property with direction, `groupOrder` to reorder or hide groups (1.14), collapsible groups, group by formula lists and tags (1.10.1). |
| Bases context | `this` is the base file, the embedding note (embedded in a note or a Canvas) or the active file (in the sidebar); `file.hasLink(this.file)` rebuilds a backlinks pane as a table. |
| Bases search, import | Search inside a base (1.12); drag-and-drop imports; Airtable importer converts bases to Markdown + `.base` (July 2026). |
| What Bases does **not** do | No relations or rollups between bases, no row = block/task (only files), no inline-task rows (community "Bases Task Rows" fills it), no permissions, results limited by a view `limit` ("Showing X of Y" since 1.15), no calendar or timeline view yet. |
| Templates (C) | Insert a template file from a folder; variables `{{title}}`, `{{date}}`, `{{time}}` with Moment formats. Deliberately minimal (Templater covers logic). |
| Daily notes (C) | Open or create today's note (`format`, folder, template). Format presets in 1.11. Navigation between days. Widgets and Siri actions on mobile. |
| File explorer (C) | Tree, sort orders, drag and drop (auto-scroll 1.14.2), folder import by drag (1.13), full-path search (1.14). |
| Workspaces (C) | Save and restore named layouts (tabs, splits, sidebars). |

### Epic 4: Canvas and visual work

| Feature | Detail |
| --- | --- |
| Canvas (C) | Infinite board in the open JSON Canvas 1.0 format. Cards: text (Markdown), note (whole note, a heading or a block, editable in place), media (images, audio, video, PDF), web page (live iframe), **base** (a Bases view, pinned or default), folder (drops all files). Groups with labels and background images. Connections with labels, colors, direction (none, one-way, both), "Follow connection". Align/arrange/distribute, snap to grid and objects, read-only mode, PNG export (desktop) with privacy mode, Canvas backlinks (1.12). Shortcuts: `⇧1` zoom to fit, `⇧2` zoom to selection, Space-drag pan, Alt-drag duplicate. |
| Canvas limits | No shapes, no freehand ink, no templates, no frames-as-slides, no comments, no collaboration; text cards are invisible to backlinks until converted to a file. Users install Excalidraw or Advanced Canvas for that. |
| Slides (C) | Presents a note as slides split at `---`; full-screen, arrow keys. Very basic (Advanced Slides / Marp plugins fill the gap). |
| Audio recorder (C) | Records audio into an attachment and embeds it. No timestamps synced to text, no transcription in core (iOS voice capture transcribes since 1.15). |

### Epic 5: Capture, sync, publish and automation

| Feature | Detail |
| --- | --- |
| Sync (S) | E2E encryption (AES-256, two external audits per Obsidian: Cure53 and Trail of Bits), version history (1 or 12 months), selective sync (file types, folders, settings, plugins), shared vaults with collaborators (file-level, near-real-time propagation, no co-editing), conflict mode "Automatically merge" (diff-match-patch for Markdown) or "Create conflict file" (1.9.7+, per device). Standard: 1 vault, 1 GB, 5 MB files, 1 month history, $4/month annual or $5 monthly. Plus: 10 vaults, 10 GB (up to 100 GB), 200 MB files, 12 months, $8/$10. 1.15.1: Sync no longer copies settings, themes and hotkeys from shared vaults by default. Background sync on mobile is "In progress". |
| Headless Sync (S) | `obsidian-headless` (February 2026) syncs a vault on a server without the app, for example for agents or backups. |
| Publish (S) | Hosted website from selected notes: custom domain, permalinks, themes and custom CSS, graph, full-text search, password protection, SEO settings, analytics, collaborators, multiple sites. $8/$10 per site per month. Bases and Canvas support for Publish are "Planned". |
| Web Clipper (X) | Browser extension: templates with variables, conditionals, loops, fallbacks (2026), highlighting on pages, "interpreter" that runs an LLM prompt over the page to fill template fields. |
| Importer (X) | Official plugin: Evernote, Notion, Apple Notes, OneNote, Google Keep, Bear, Roam, HTML, CSV, Airtable (2026). |
| Mobile (A) | iOS/Android with the same plugins (unless `isDesktopOnly`). 2025–2026: widgets, Lock Screen and Control Center actions, Siri and Shortcuts, Share Sheet with "Locations" (vault, folder, template), Quick Capture that opens without loading the vault, voice capture with transcription, mobile PDF export. |
| URI scheme (A) | `obsidian://open|new|search|daily|…` with `paneType` (1.11) and heading append/prepend (1.15); confirmation with an allow list (1.13). |
| Obsidian CLI (A) | 1.12 (February 2026): `obsidian` TUI and single commands: read/create/append/move/rename/delete, daily notes, properties, tasks (list, toggle), backlinks, orphans, search with context, bases, bookmarks, templates, workspaces, plugin install/enable/reload, Sync and Publish control, `eval` of JavaScript in the app (top-level `await` in 1.15.1), devtools/CDP, screenshots. **Requires the running desktop app.** |
| Agent skills (X) | `kepano/obsidian-skills` (official, by the CEO): Agent Skills for Claude Code, Codex and OpenCode that teach agents Obsidian Markdown, the CLI, Bases and JSON Canvas. Roadmap: "Skills" shipped November 2026, "MCP" in progress ("for tools that don't support the Obsidian CLI or Headless client"). |
| Keychain (A) | 1.11: a secrets store for plugin API keys. |
| Obsidian for Work (A) | "In progress": workplace settings controlling plugins and features; the plugin directory adds team allow lists and private plugin distribution "in the coming months". |

### Epic 6: Appearance and settings

| Feature | Detail |
| --- | --- |
| Themes and CSS snippets (A) | Community themes, `.obsidian/snippets/*.css`, hundreds of CSS variables (new tooltip, notice, hotkey and tab variables in 1.14). Style Settings plugin exposes theme options. |
| Tabs, splits, pop-out windows, stacked tabs (A) | Any number of tab groups, splits, linked panes, pop-out windows, pinned tabs, stacked ("sliding panes") tabs; mobile tabs draggable between groups (1.15). |
| Settings (A) | 1.13: separate window, search, keyboard and Vim navigation; restricted-mode exit without re-enabling all plugins. |
| Hotkeys (A) | Every command can be bound; multiple bindings; no plugin default hotkeys per guidelines. |

### Default keyboard shortcuts (macOS)

From the help site plus long-standing defaults (the help page lists editing shortcuts; app-level ones are shown in the command palette).

| Keys | Action |
| --- | --- |
| `⌘P` | Command palette |
| `⌘O` | Quick switcher (`⌘↵` open in new tab) |
| `⌘N` | New note |
| `⌘E` | Toggle Reading / editing |
| `⌘⇧F` | Search in all files |
| `⌘F` / `⌘⇧H`… | Find / replace in the current file (`⌘H` on Windows) |
| `⌘G` | Open graph view |
| `⌘⌥←` / `⌘⌥→` | Navigate back / forward |
| `⌘W` / `⌘⇧T` | Close tab / reopen closed tab |
| `⌘-click` / `⌘⌥-click` | Open link in new tab / new split |
| `⌘K` | Insert Markdown link |
| `⌘L` | Toggle checkbox / cycle list-checkbox |
| `⌘]` / `⌘[` | Indent / unindent |
| `⌘B`, `⌘I` | Bold, italic |
| `⌘⇧K` | Delete line (no selection) |
| `⌥↑` / `⌥↓` | Move line up / down (unassigned by default in some versions; commonly bound) |
| `⌘,` | Settings |
| `⇧1`, `⇧2` | Canvas: zoom to fit, zoom to selection |

### Release highlights, December 2025 – November 2026

| Version | Date | Highlights |
| --- | --- | --- |
| 1.10.3 | Nov 2025 | Bases: group by, table summaries, list view, Maps plugin, keyboard nav, copy/paste, undo; initial Bases API |
| 1.11 | Dec 2025 | Markdown links in properties, daily-note format presets, Keychain, `SettingGroup` API; mobile widgets, Siri, Shortcuts; background plugin update checks every 3 days |
| 1.12 | Feb 2026 | **Obsidian CLI**, image resize, automatic attachment deletion, Bases search and drag-and-drop import, Canvas backlinks; iOS Share extension; **Headless Sync** |
| 1.13 | May–Jul 2026 | Settings window with search; URI confirmation with allow list; folder import by drag; image lightbox; Share Sheet Locations; Bases column resize |
| 1.14 | Sep–Oct 2026 | **Bases kanban**, collapsible and reorderable groups, six highlight colors, full RTL, MathJax 4, open external `.md`, Quick Look, iOS 26 Quick Capture |
| 1.15 | Oct–Nov 2026 | Mermaid "Pele" renderer, Bases filter reordering and "Showing X of Y", smart-list improvements, accent-insensitive and relevance-sorted search, faster startup and large Canvas, mobile Web viewer, iOS voice capture |
| Ecosystem | May 2026 | Community directory with **automated review of every release**, safety scorecards, payment labels; no new closed-source plugins |
| Ecosystem | Nov 2026 | Official agent skills; MCP in progress |

## Plugin architecture

### How it works

```mermaid
flowchart TB
    subgraph app["Obsidian app (Electron renderer, one JS realm)"]
        core["App: Vault · Workspace · MetadataCache · FileManager · Keymap · Scope"]
        cm["CodeMirror 6 editor (Live Preview = decorations)"]
        rv["Reading view (Markdown → HTML)"]
        subgraph plugins["Plugins (each a Plugin subclass, same realm, full Node + Electron access)"]
            p1["addCommand · addRibbonIcon · addStatusBarItem"]
            p2["registerView(ItemView) · registerBasesView"]
            p3["registerEditorExtension (CM6 ViewPlugin / StateField)"]
            p4["registerMarkdownPostProcessor · registerMarkdownCodeBlockProcessor"]
            p5["addSettingTab · loadData/saveData (data.json)"]
            p6["registerEvent · registerDomEvent · registerInterval (auto-cleanup)"]
        end
    end
    vault[("Vault folder<br/>.obsidian/plugins/&lt;id&gt;/main.js · manifest.json · styles.css · data.json")]
    dir["community.obsidian.md<br/>automated review per release · scorecards"]
    gh["GitHub release assets"]
    plugins --> core
    p3 --> cm
    p4 --> rv
    core <--> vault
    gh --> dir --> app
```

**Packaging.** A plugin is a folder in `.obsidian/plugins/<id>/` with `manifest.json` (`id`, `name`, `version`, `minAppVersion`, `description`, `author`, `isDesktopOnly`, optional `fundingUrl`), a single bundled `main.js` (CommonJS; `require('obsidian')` gives the API, `require('fs')`/`require('electron')` work on desktop) and optional `styles.css`. Settings persist as `data.json` next to it. Because the plugin folder lives inside the vault, plugins sync with the vault. That is convenient, but it is also why Sync now warns about syncing plugins (1.13).

**Lifecycle.** `class MyPlugin extends Plugin { onload() {…} onunload() {…} }`. Everything registered through `this.register*` / `this.add*` is torn down automatically on unload. That is the core design idea: the `Component` base class owns child resources, so disabling a plugin is clean without a restart.

**Extension points** (from `obsidian.d.ts` and the developer docs):

| Extension point | API | Used by |
| --- | --- | --- |
| Commands | `addCommand({id, name, callback / checkCallback / editorCallback / editorCheckCallback, hotkeys})`; check callbacks decide availability (e.g. only in Markdown views) | everything |
| Custom views/panes | `registerView(type, leaf => new MyView(leaf))` with `ItemView` / `FileView` / `TextFileView`; `registerExtensions(['kanban'], type)` binds a file extension to a view | Kanban, Excalidraw, Full Calendar, Projects |
| Bases views | `registerBasesView(type, {name, icon, factory(controller, el), options})` with `BasesView`, `BasesEntryGroup`, `BasesViewConfig` (since 1.10) | TaskNotes, Bases kanban/board plugins |
| Editor | `registerEditorExtension([ViewPlugin, StateField, keymap…])`: raw CodeMirror 6 extensions; `workspace.updateOptions()` to reconfigure; `EditorSuggest` for inline autocomplete (`[[`, `@`, `:`) | Outliner, Advanced Tables, Linter, Iconize, Tasks |
| Rendering | `registerMarkdownPostProcessor(el, ctx)`, `registerMarkdownCodeBlockProcessor('dataview', …)` for fenced-block mini languages; `MarkdownRenderChild` for live updates | Dataview, Tasks, Charts |
| Data | `app.vault` (create, read, `process()` for atomic edits, events `create/modify/delete/rename`), `app.metadataCache` (parsed headings, links, embeds, tags, blocks, frontmatter, `resolvedLinks`), `app.fileManager.processFrontMatter()`, `renameFile()` with link updates | Dataview, Linter, Templater |
| UI | `Modal`, `SuggestModal`, `FuzzySuggestModal`, `Menu` + `workspace.on('file-menu' / 'editor-menu')`, `Notice`, `Setting` builders, `PluginSettingTab`, `SettingGroup` (1.11) | everything |
| Network | `requestUrl()` (bypasses CORS) | Remotely Save, Copilot |
| Secrets | Keychain (1.11) for API keys | AI plugins |
| Protocol | `registerObsidianProtocolHandler` | Advanced URI |

**Guidelines that tell you where the sharp edges are.** Use `Vault.process()` for background edits (atomic) and the Editor API for the active note (`Vault.modify` loses cursor and folds); use `processFrontMatter()` instead of parsing YAML; avoid `innerHTML` (XSS); don't store references to views; don't detach leaves in `onunload`; don't ship default hotkeys; use CSS variables so themes can override. Each of these rules exists because plugins did the opposite and broke vaults.

**Review and distribution (since 12 May 2026).**

- Authors submit on community.obsidian.md, linked to GitHub. The directory reads `manifest.json` from the default branch and installs GitHub release assets.
- **Every release** is scanned automatically for policy violations, code quality, known vulnerabilities and malware, with results in minutes. Before May 2026 only the first submission was reviewed and updates shipped unreviewed.
- Manual review only for popular, featured and flagged plugins. Every listing shows a scorecard: **Health** (maintenance) and **Review** (last scan).
- Announced "in the coming months": capability **disclosures** (network, file system, clipboard), verified authors, artifact attestation, team allow lists, and private plugins for teams.
- Policies: plugins carry a payment label (Free / Optional payments / Paid); new closed-source plugins are not accepted; plugins that stay broken get archived.
- Context: in April 2026 attackers used malicious Obsidian plugins to deliver the PHANTOMPULSE RAT. Obsidian's CEO described it as social engineering that requires users to click through several warnings.

**Security model.**

- **Restricted mode** is on by default in a new vault, so no plugin code runs until the user opts in. Themes are disabled during untrusted-vault prompts (1.14.3).
- Once a plugin is enabled, it has the app's full access: it can read every file on disk, use the network and run programs. Obsidian's own words: "Due to technical limitations, Obsidian cannot reliably restrict plugins to specific permissions or access levels."
- Planned capability disclosures are **declarations, not enforcement**. A plugin that declares "no network" can still `require('https')`. (**Inference** from the single-realm architecture: no sandbox is described anywhere.)

### What we should learn for our own extension architecture

1. **The lifecycle idea is the gem.** `Component`-owned registrations make enable/disable/hot reload clean. Our extension host should give every extension a handle where all registrations (commands, views, MCP tools, index hooks) are owned and dropped together.
2. **Narrow, typed extension points beat "here is the app object".** Obsidian's most stable plugins use the narrow points: `addCommand`, `registerBasesView`, code-block processors. The fragile ones reach into private internals (undocumented `app.plugins`, monkey-patching of workspace internals, raw CM6 state). Sync, Publish and mobile updates break them. We should offer stable, versioned contracts:
   - `command`,
   - `view` (a React component over a typed query result),
   - `block` (a fenced-block renderer),
   - `database view`,
   - `formula function`,
   - `importer`,
   - `MCP tool`,
   - `automation trigger/action`.
3. **Enforce, don't declare.** We can do what Electron-era Obsidian cannot: run extensions in a sandbox (a WASM runtime such as `wasmtime`/Extism in the Rust core, or a separate WebView/iframe with a message-passing bridge) and grant capabilities explicitly in the manifest (`vault.read:/clients/**`, `vault.write`, `net:api.example.com`, `clipboard`). Obsidian's own roadmap shows the demand for this (disclosures, verified authors, team allow lists).
4. **Route every extension write through the agent pipeline.** If extension writes go through the same path as MCP writes (validation, dry run, minimal-diff render, audit log, undo), a buggy extension can never silently corrupt a vault. That is the most common plugin horror story in the forum (Linter, Templater and sync plugins rewriting files). Extensions are just another "agent" with an identity in the log.
5. **Extensions should be readable by agents.** Every extension's commands and views should automatically be MCP tools/resources (with schemas), so agents can use what users install. Obsidian bolts this on afterwards via CLI `eval` and community MCP servers on top of the Local REST API plugin.
6. **Keep data in the vault, code out of it.** Obsidian's plugins-in-vault design spreads code through sync and makes a cloned vault execute code. Store extension *data* in the vault (portable) and extension *code* in the app's own folder, pinned by hash.
7. **Review every release.** Obsidian's 2026 lesson: an unreviewed update channel is the supply-chain hole. Every update should be scanned and attested, and the user should see a capability diff when an update asks for more.
8. **Absorb the top plugins into core deliberately.** Obsidian's history (Bases ← Dataview, Properties ← Metadata Menu, Settings Search, Web viewer, CLI) shows that the top 20 plugins are the roadmap. Ship the essentials in core, and leave the long tail to extensions.

## Top community plugins

Download figures: Excalidraw passed 5 million (first plugin to do so) and is about 8.8 million by one listing; Dataview about 5 million; Kanban about 2.8 million; Datacore about 336k. Weekly downloads in late September 2026: Copilot 146k, TaskNotes 132k, Excalidraw 130k, Templater 78k (Obsidian Stats). Treat these figures as approximate.

| Plugin | What it does | Why people use it | Status, caveats |
| --- | --- | --- | --- |
| **Dataview** | Query language over the metadata cache: `TABLE / LIST / TASK / CALENDAR FROM #tag WHERE … SORT …` in ```` ```dataview ```` blocks; inline fields `key:: value`; inline queries `` `= this.file.ctime` ``; DataviewJS for arbitrary JS. | Dashboards, reading lists, "all open tasks", MOCs that update themselves. The #1 reason Obsidian felt like a database before Bases. | Read-only (no editing results), JS execution risk, slow on big vaults; updates slowed; Bases replaces the table use case; **Datacore** (same author, React/Preact views, faster, editable) is the successor and still pre-1.0. |
| **Templater** | Templates with JavaScript: `<% tp.date.now("YYYY-MM-DD") %>`, `tp.file.title`, prompts, `tp.system.suggester`, user scripts, folder templates that trigger on file creation, startup templates. | Real template logic: meeting notes from a picker, auto-renaming, moving new files to folders. | Runs arbitrary JS; startup templates cause Sync duplicates (documented by Obsidian); syntax leaks into files when the plugin is off. |
| **Excalidraw** | The Excalidraw whiteboard inside Obsidian; drawings stored as `.excalidraw.md` (Markdown with an LZ-String compressed scene) with linkable elements, embedding notes and images, scripts (ExcaliBrain, automation), PDF and image annotation, pen mode. | The missing drawing/sketch layer; visual note-taking; frames as slides. | Big, single maintainer (Zsolt Viczián), heavy on mobile, compressed JSON is hard to merge and invisible to search unless decompressed. |
| **Kanban** | Markdown-backed boards: a note with `## Column` headings and `- [ ] card` items, with dates, tags and archiving. | Trello inside the vault, stored as readable Markdown. | "Looking for new maintainers"; Bases kanban (1.14) covers note-per-card boards; many forks. |
| **Tasks** | Tracks `- [ ]` across the vault with emoji metadata (`📅 due`, `⏳ scheduled`, `🛫 start`, `🔁 every week`, `⏫` priority, `✅ done`), queries in ```` ```tasks ```` blocks, recurrence, custom statuses, a task edit modal. | GTD in plain Markdown; recurring tasks; one query for "today". | Emoji syntax is ugly to some; Dataview format as an alternative; performance on large vaults. |
| **TaskNotes** | One note per task with frontmatter; Task List, Kanban, Calendar, Agenda views are `.base` files (v4); time tracking, pomodoro; web/iPhone beta. | The rising alternative to Tasks, built on Bases; weekly downloads in the top 2. | Requires Bases (1.10.1+); no "tasks of this note" view yet. |
| **Calendar** | Month widget in the sidebar to open and create daily notes, with dots for word count. | Quick daily-note navigation. | Old, rarely updated; Periodic Notes and Journals overlap. |
| **Periodic Notes** | Daily, weekly, monthly, quarterly, yearly notes with own formats and templates. | Weekly reviews, monthly planning. | Maintenance sporadic; partly overlaps the core Daily notes plugin. |
| **QuickAdd** | Macros and "choices": capture to a note (with a format), create from template into a folder, multi-step macros with user scripts, AI assistant choices. | Fast capture with a hotkey; chaining Templater + moves; "inbox" workflows. | Powerful but complex configuration UI. |
| **Omnisearch** | Full-text search with BM25 ranking, fuzzy matching, PDF and image OCR text (via Text Extractor), weighting by title and headings. | Core search lacked ranking (fixed only in 1.15.1 with "Relevance") and PDF content. | Index memory on large vaults; OCR is an extra plugin. |
| **Advanced Tables** | Auto-formatting of Markdown tables, Tab/Enter navigation, sort and move columns, spreadsheet-like formulas. | Writing tables in Markdown without pain. | Partly superseded by the core table editor in Live Preview. |
| **Style Settings** | Exposes theme and snippet variables (colors, fonts, widths) as settings from CSS comments. | Customizing themes without CSS. | Depends on themes declaring their settings. |
| **Iconize** | Icons and emoji for files and folders in the explorer, tabs, titles, and inline icon shortcodes. | Visual navigation in big trees. | Icons stored in plugin data, not in the files (lost outside Obsidian). |
| **Copilot** | Chat with the vault (RAG), many providers including Ollama/LM Studio, slash prompts, "Vault QA", an agent mode that can edit notes (desktop), paid "Plus" tier. | The most downloaded AI plugin in 2026: vault Q&A without leaving the app. | Cloud keys by default; edits through the agent are hard to review; quality depends on chunking. |
| **Smart Connections** | Local embeddings of notes and blocks; a "Connections" side panel of semantically related notes; Smart Chat as a sibling plugin. | "Related notes" that work offline; discovery of forgotten notes. | License changed from GPLv3 to a source-available "Smart Plugins License" in 2026 (community criticism); Pro tier. |
| **Linter** | Formats notes on save: YAML (sorted keys, timestamps, title), headings, spacing, lists, footnotes; dozens of rules. | Consistent frontmatter for Dataview/Bases. | Rewrites many files at once and is a top source of "it changed all my notes" stories; conflicts with Sync. |
| **Git** (obsidian-git) | Auto commit, pull and push on an interval; source control view; history and diff per file; line authoring (blame). | Free sync and real version history; works with GitHub. | Merge conflicts in Markdown; mobile support is limited (isomorphic-git, slow). |
| **Projects** | Table, board, calendar and gallery views over folders, tags or Dataview queries, editable. | It was the "Notion database" for Obsidian before Bases. | **Discontinued** May 2025 and removed from the directory (installable via BRAT); Bases is the replacement. |
| **Full Calendar** | Week/month calendar with events as notes (frontmatter) or from ICS/CalDAV, drag to reschedule. | Time-blocking inside the vault. | Maintenance gaps; forks exist. |
| **Outliner** | Workflowy/Logseq keys for lists: move items with children (`⌘⇧↑/↓`), fold, zoom into an item, vertical lines, better select-all. | Outliners who refuse Logseq. | Some behavior partly absorbed by 1.15 smart lists. |
| **Remotely Save** | Sync via S3, Dropbox, OneDrive, WebDAV, Google Drive (some backends paid "Pro"), optional encryption. | Free or cheap sync on iOS, where iCloud is the only built-in option. | Conflict handling is simplistic; users report lost edits when two devices edit offline. |
| **Make.md** | Replaces the explorer with "Spaces", adds a Notion-like flow editor with block menus, tables ("Contexts"), banners, stickers, frames. | Makes Obsidian feel like Notion. | Invasive, stores its own metadata (`.space` folders), heavy; polarizing. |

## What users love

- **Ownership and longevity.** "Files over app": plain Markdown that outlives the company, works with Git, VS Code, scripts and now coding agents. This is the most repeated praise across reviews and HN threads.
- **Speed and offline.** It opens instantly for small to medium vaults, needs no account, and works fully offline.
- **Linking and backlinks.** Wikilinks with automatic link updates on rename, unlinked mentions, hover previews and block references make a "second brain" feel connected.
- **Extensibility.** "There's a plugin for that." Users can make Obsidian into a task manager, CRM, journal, Zettelkasten, D&D campaign wiki or an LLM workbench.
- **Bases.** Widely welcomed as "Obsidian's biggest upgrade" (YouTube guide titles): database views without writing code, editable cells, fully stored in files.
- **Privacy-respecting business model.** No VC, no telemetry, E2E-encrypted Sync, a free commercial license (since 2025). Users trust the team.
- **Keyboard-first.** Command palette, quick switcher, hotkeys for everything, Vim mode.
- **Agents.** In 2026 "Claude Code over my Obsidian vault" became a mainstream workflow (videos, skills packs, the official CLI), because a folder of Markdown is the easiest possible agent workspace.

## What users hate / limits

| Complaint | Evidence | What it means for us |
| --- | --- | --- |
| **No real-time collaboration** | Multiplayer is only "Planned"; HN: "just enough missing things around collaboration/permissions/sharing that makes Obsidian a non-starter for work" | Teams leave for Notion/Confluence. A local-first app with proper multi-writer merge plus later live co-editing is a wedge. |
| **Sync conflicts and data loss** | Help: notes created on two devices within minutes may be overwritten; Templater/daily notes at startup trigger it; diff-match-patch "may create duplicate text"; forum threads on iPhone overwrites (2024–2026) | Our version-vector three-way merge with lossless conflicts (`docs/sync.md`) is a real differentiator. We should say so with numbers. |
| **Plugin fragility** | Kanban seeking maintainers, Projects discontinued, Dataview slowing; plugins break on app updates; undocumented internals | Core the essentials; offer stable contracts; extension writes go through our undoable pipeline. |
| **Plugin security** | Unsandboxed by design; April 2026 malware via plugins; scorecards "can contain errors" | Sandboxed, capability-enforced extensions are a selling point for companies. |
| **Learning curve / setup tax** | Blank vault, choosing between 10,000 plugins, three query languages (DQL, Templater JS, Bases formulas); "productivity porn" jokes | Opinionated defaults; an agent that builds the base, template or query from a sentence. |
| **Mobile** | Slow start (5–10 s) on large vaults; 40,000-note vault on iPhone 14 Pro "extremely slow"; iOS memory reloads; desktop-only plugins | We have no mobile at all (✗). Out of scope now, but capture on iPhone matters for buyers. |
| **Performance with large vaults** | UI freezes on rename/move in large vaults; Graph slows; Dataview on big vaults; 1.15.1 still lists startup and indexing speedups | Our SQLite index is an advantage, but our 25,000/50,000-file targets are still unmeasured (◐ in parity). |
| **Live Preview quirks** | Lag with 100+ row tables ("5+ second load times"), table editor deleting text, syntax revealed at the cursor, 12–24 ms per keypress in link-heavy notes | Our byte-exact TipTap round trip and the 9–10 ms keystroke (5,000-line note) are worth marketing; we must stay ahead on tables. |
| **Electron footprint** | Memory and battery compared with native apps (common in reviews) | Tauri with WebKit is lighter; measure and publish RAM. |
| **No PDF annotation** | "PDF annotation" only "Planned"; users rely on PDF++ or Annotator plugins | We have it (✅) with highlights flowing into Markdown. |
| **Bases gaps** | No relations, rollups, calendar or timeline; no tasks as rows | We have relations, two-way relations, rollups, calendar, timeline (✅). |
| **Canvas is thin** | No shapes, ink, templates, comments, presentation | Our canvas is far ahead (Mural parity). |
| **No AI in core** | Only plugins (Copilot, Smart Connections) plus the CLI/skills route; Web Clipper's interpreter is the only official LLM feature | Our local semantic search, OCR and MCP with dry run/undo are in core. |
| **Pricing for teams** | Sync per user, Publish per site; "Obsidian for Work" not shipped | Not a cost problem for individuals; companies want admin controls. |

## Gap vs UnboundSlate

Legend: ✅ we have it (built, tested, documented), ◐ partly, ✗ missing. "Fidelity" = we can read and write the Obsidian format without loss.

### Editor and Markdown

| Obsidian | Us | Notes |
| --- | --- | --- |
| Live Preview WYSIWYG with full Markdown | ✅ | TipTap with byte-exact round trip; 0 of 593 real notes changed on open → save |
| Source mode | ✅ | Markdown tab |
| Reading view (separate, faster for huge notes) | ◐ | Newsreader reading font exists; no separate render-only mode for very large notes |
| Wikilinks, embeds, heading/block refs, callouts, math | ✅ | |
| Footnotes rendered and editable | ◐ | Kept as raw blocks (safe, edited as source) |
| `%%comments%%` | ◐ | Preserved raw (**inference**: rawInline), not hidden in preview |
| Mermaid rendering | ◐ | We export boards to Mermaid; rendering Mermaid fences in notes was not found in the docs |
| Highlight colors (1.14 emoji syntax) | ✗ | Must at least round-trip `==🔴text==` |
| Syntax highlighting 150+ languages | ◐ | lowlight "common" (~35) |
| Vim mode, multiple cursors | ✗ | |
| Image resize `|300` and lightbox | ◐ | Syntax preserved (link forms table); no resize handles found |
| Slash menu | ✅ | Block menu richer than Obsidian's |
| Smart lists, fold, move with children | ✅ | Fold state outside the file, `⌥↑/↓` |
| Note composer (merge/split notes) | ✗ | |
| Word count | ✗ | |
| Unique note creator | ✗ | |
| File recovery snapshots with diff | ◐ | Undo and trash; sync keeps 12 versions; no visual diff UI (E1.4 ✗) |
| Large tables fast | ✅ | Real table nodes, one-cell edit changes one line |

### Linking, navigation, search

| Obsidian | Us | Notes |
| --- | --- | --- |
| Backlinks + unlinked mentions | ✅ | Plus "Related by meaning" |
| Outgoing links, outline panel | ◐ | `note_outline` exists for autocomplete; no dedicated outline pane documented |
| Page preview on hover | ✗ | |
| Graph (global, local depth, filters, groups) | ✅ | Path search is beyond Obsidian; time-lapse ✗ |
| Quick switcher, command palette | ✅ | ⌘O/⌘P and ⌘K command line |
| Search operators (`path:`, `tag:`, `[prop:]`, regex, `task:`) and embedded query blocks | ◐ | FTS5 + semantic; no documented operator grammar or ```` ```query ```` embeds |
| Bookmarks | ✗ | |
| Tags pane with nested tags | ✗ | Tags used in filters; no pane |
| Tabs, splits, pop-out windows, workspaces | ✗ | Single-page navigation with history only. **Biggest everyday gap for Obsidian users.** |
| Web viewer | ✗ | |
| Random note | ✗ | Trivial |

### Structure, databases, templates

| Obsidian | Us | Notes |
| --- | --- | --- |
| Typed properties UI | ✅ | Richer types (select, relation, person…) |
| Vault-wide property type registry and rename key | ◐ | Conventions + `get_schema`; renaming a key everywhere not found |
| **Bases `.base` files (read/write fidelity)** | ✗ | We have our own `type: database` notes; an Obsidian user's `.base` files are invisible to us. **High-impact import gap.** |
| Bases embedded via ```` ```base ```` blocks | ✗ | Same |
| Table / cards / list / kanban / map views | ◐ | Table, gallery, list, board, calendar, timeline ✅; map ✗ |
| Formulas, summaries | ◐ | Our formula language is smaller (no method syntax, no list functions); column summaries not found in the docs |
| Relations, rollups, two-way | ✅ | Obsidian has none |
| Dataview queries executed (```` ```dataview ````, inline fields) | ◐ | Inline `[due:: …]` fields parsed for tasks; DQL blocks shown raw, not executed |
| Tasks plugin emoji syntax | ◐ | Due/priority emoji parsed into work items; ```` ```tasks ```` queries not executed, `🔁` recurrence not mapped (**inference**) |
| Templates, Templater | ◐ | Our templates + 9 placeholders; Templater tags preserved verbatim, not executed |
| Daily / periodic notes | ✗ | Today screen exists, but no daily-note file with format and template (grep finds none). Core habit for most Obsidian users. |
| Folder notes, notebooks | ✅ | Notebooks view |

### Canvas, media, capture

| Obsidian | Us | Notes |
| --- | --- | --- |
| Canvas JSON Canvas `.canvas` | ◐ | Indexed and described for agents (✅); our own boards are `.canvas.json` with extensions; editing Obsidian `.canvas` in place in our canvas UI not confirmed |
| Excalidraw drawings | ◐ | Indexed (incl. LZ-String) for agents; not editable |
| Web page and base cards on canvas | ◐ | Live notes/tasks ✅; web previews ✗ |
| Slides | ✅ | Frames as slides on boards |
| Audio recorder | ✅ | Plus timestamps that seek; transcription ✗ (Obsidian iOS transcribes) |
| PDF annotation | ✅ | Obsidian has none in core |
| OCR | ✅ | Apple Vision; Obsidian none in core |
| Web Clipper | ✗ | |
| Quick capture | ✅ | ⌥Space natural language (desktop); no mobile |
| URI scheme | ✗ | not found |

### Sync, publish, platform, extensibility

| Obsidian | Us | Notes |
| --- | --- | --- |
| Sync E2E with version history | ✅ | XChaCha20, version vectors, three-way merge, lossless conflicts; Git sync too |
| Selective sync, shared vaults | ◐ | Shared vaults / team spaces ✗ (E1.4) |
| Publish (website) | ✗ | |
| Mobile apps | ✗ | |
| Windows/Linux | ◐ | Tauri can build them; OCR is macOS only |
| CLI | ◐ | Headless `unboundslate-mcp` server exists; no user-facing CLI documented |
| Agent access | ✅ | MCP with dry run, audit log, undo, budgets, scopes. Obsidian: CLI `eval` (requires the app) + skills; MCP "in progress" |
| Plugins / extensions | ✗ | Deliberately postponed (audit-2026-11). |
| Themes / CSS snippets | ◐ | Light/dark design system; no user CSS or themes |
| Hotkey customization | ✗ | not found |
| Restricted mode / trust prompt | n/a | Nothing third-party runs yet |

### Top 12 gaps ranked by impact

Impact = how often an Obsidian switcher hits it × how much it blocks adoption.

1. **Bases `.base` read/write fidelity**, mapped onto our database engine. Without it, migrating users lose their dashboards.
2. **Tabs, splits and multiple windows** (plus saved workspaces). An everyday habit; its absence makes the app feel "single-document".
3. **Daily notes / periodic notes** with format, folder and template, linked to Today and Calendar.
4. **Extension architecture.** At least a sandboxed, capability-based v1 with commands, views, blocks and MCP tools, because every Obsidian power user has 10–40 plugins.
5. **Dataview/Tasks query execution**, or automatic conversion into our databases and saved views. Dashboards built from ```` ```dataview ```` and ```` ```tasks ```` blocks show as dead code today.
6. **Mobile capture** (iOS Share Sheet / Quick Capture into the vault), even before a full mobile app.
7. **Page preview on hover**, plus an outline pane and an outgoing-links pane.
8. **Search operator grammar** (`path:`, `tag:`, `[prop:value]`, `task:`, regex) and embeddable saved searches.
9. **Version history with visual diff** per note (we hold the data in sync history and Git).
10. **Publish**: a static site or wiki export, ideally self-hostable (Cloudflare Pages / Tunnel).
11. **Bookmarks and a tags pane** (nested tags, rename tag everywhere).
12. **Editing power features**: Templater execution (sandboxed), Vim mode, highlight colors, Mermaid rendering, image resize handles, note composer.

## AI-native + local-first 10× ideas

1. **"Bring your Obsidian vault, get it understood."** On open, an agent reads `.obsidian/` (enabled plugins, Templater folders, daily-note format, `types.json`), every `.base`, and every ```` ```dataview ```` / ```` ```tasks ```` block. It then proposes (dry run) equivalent live databases, saved views and templates. Original files stay untouched, and every proposal can be undone. Obsidian users spend weekends building this; we hand it to them in one review screen.
2. **Plain language → base, query, template.** "Show me every client meeting this quarter without follow-ups, grouped by client" becomes a database view with filters and formulas, previewed before saving and stored as portable YAML. This replaces learning three languages (DQL, Templater JS, Bases formulas) with one sentence, and the agent explains the generated filter.
3. **Agent-safe extensions.** Every extension runs sandboxed (WASM/iframe) with enforced capabilities. Its writes go through the MCP pipeline (dry run, minimal diff, audit log, undo), and its commands are automatically MCP tools. "Undo what this plugin did yesterday" is one click. No Obsidian plugin can offer this, and companies will pay for it.
4. **Conflict-free by construction.** The Obsidian forum's favorite horror is sync duplicates and overwrites. We already have version vectors and lossless three-way merges. Add an AI merge assistant that explains a conflict in one sentence and proposes the merged block, never auto-applied. Combine it with live co-editing later, on the same merge base.
5. **Daily note as an agent briefing.** The daily note is generated from calendar, open tasks, yesterday's unfinished items and new highlights. It is written as normal Markdown that a person edits. At day's end an agent turns open checkboxes into tasks and links meetings, and logs every change for undo. It is Obsidian's most common workflow (Periodic Notes + Templater + Dataview + Calendar) without any plugins.
6. **Semantic graph instead of a hairball.** The graph view clusters by meaning (local embeddings), labels clusters, and suggests missing links ("these 7 notes discuss the same RFP but never link"). Each suggestion is applied as an undoable agent action. It also answers "how did this idea evolve?" with a time-lapse of a cluster.
7. **Ask the vault with citations to blocks.** Answers cite `[[Note#^block]]`, so you can click through and transclude the passage. Answers can be saved as a note whose citations stay live: if a source changes, the note is flagged as stale.
8. **Local-first Publish.** A static wiki export from selected folders, with an agent that checks the selection for private data (client names, amounts, credentials) before publishing. It deploys to your own Cloudflare/self-hosted target. Obsidian charges $8–$10 per site per month and doesn't check privacy.
9. **One capture inbox for everything.** Web clips, share-sheet items, voice memos (transcribed on device), screenshots (OCR) and emails all land in one inbox. An agent files each one with a proposed destination and properties, and you approve them in a batch. This compares with Obsidian's Web Clipper + Quick Capture + QuickAdd + Templater stack.
10. **Explainable automations instead of Templater scripts.** Rules like "when a note gets `status: won`, create the kickoff note from the template and move the deal" are written in natural language. They are compiled to our rules file and shown as a diff before they run, with an audit trail. Users get Templater's power without JS and its risks.

## Sources

Official Obsidian:

- Changelog, releases September–November 2026: https://obsidian.md/changelog/
- Changelog, July–September 2026: https://obsidian.md/changelog/page/2/
- Changelog, February–July 2026: https://obsidian.md/changelog/page/3/
- Changelog, October–December 2025: https://obsidian.md/changelog/page/5/
- Roadmap: https://obsidian.md/roadmap/
- Pricing: https://obsidian.md/pricing
- Sync landing page (plans, prices): https://obsidian.md/sync
- Sync plans: https://obsidian.md/help/sync/plans
- Sync troubleshooting and conflict resolution: https://obsidian.md/help/sync/troubleshoot
- Core plugins list: https://obsidian.md/help/plugins
- Bases: https://obsidian.md/help/bases
- Bases syntax: https://obsidian.md/help/bases/syntax
- Canvas: https://obsidian.md/help/plugins/canvas
- Publish: https://obsidian.md/help/publish
- CLI: https://obsidian.md/help/cli
- Hotkeys: https://obsidian.md/help/hotkeys
- Editing shortcuts: https://obsidian.md/help/editing-shortcuts
- Plugin security: https://obsidian.md/help/plugin-security
- Community directory help: https://obsidian.md/help/community-directory
- "The future of plugins" (12 May 2026): https://obsidian.md/blog/future-of-plugins/
- JSON Canvas 1.0 spec: https://jsoncanvas.org/spec/1.0/

Developer docs and API:

- obsidian-api (type definitions, README): https://github.com/obsidianmd/obsidian-api
- Plugin guidelines: https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines
- Submit your plugin: https://docs.obsidian.md/Plugins/Releasing/Submit+your+plugin
- Editor extensions (CodeMirror 6): https://docs.obsidian.md/Plugins/Editor/Editor+extensions
- `registerBasesView`: https://docs.obsidian.md/Reference/TypeScript+API/Plugin/registerBasesView
- Bases view guide: https://docs.obsidian.md/plugins/guides/bases-view
- CodeMirror 6 docs: https://codemirror.net/docs/
- Official agent skills: https://raw.githubusercontent.com/kepano/obsidian-skills/HEAD/README.md

Plugin directory and statistics:

- Directory: https://community.obsidian.md/
- Kanban (seeking maintainers): https://community.obsidian.md/plugins/obsidian-kanban
- Dataview: https://community.obsidian.md/plugins/dataview
- Datacore: https://community.obsidian.md/plugins/datacore
- Smart Connections: https://community.obsidian.md/plugins/smart-connections
- TaskNotes: https://community.obsidian.md/plugins/tasknotes
- TaskNotes README: https://raw.githubusercontent.com/callumalpass/tasknotes/main/README.md
- Projects (discontinued May 2025): https://github.com/obsmd-projects/obsidian-projects
- Obsidian Stats weekly downloads (27 Sep 2026): https://www.obsidianstats.com/posts/2026-09-27-weekly-updates
- Obsidian Stats most downloaded: https://www.obsidianstats.com/most-downloaded
- Plugin download milestones: https://www.moritzjung.dev/obsidian-stats/pluginstats/milestones
- Dataview, Templater, Excalidraw, QuickAdd, Omnisearch, Tasks, Outliner, Linter, Git, Remotely Save, Make.md, Iconize, Style Settings, Advanced Tables, Calendar, Periodic Notes, Full Calendar, Copilot: each on its community.obsidian.md page and GitHub README. Feature descriptions there come from those READMEs and long-standing usage, not re-verified for November 2026.

Press, reviews, discussions:

- AlternativeTo, Community hub launch: https://alternativeto.net/news/2026/5/obsidian-launches-community-hub-with-automated-plugin-reviews-and-enhanced-safety/
- Gigazine, plugin future and the PHANTOMPULSE case: https://www.gigazine.net/gsc_news/en/20260513-obsidian-plugin-future
- Hacker News threads: https://news.ycombinator.com/item?id=45307242 and the May 2026 plugin overhaul discussion (mirror): https://hn.nuxt.dev/item/48109970
- Forum, supply chain security: https://forum.obsidian.md/t/how-does-obsidian-handle-supply-chain-security/105771/12.md
- Forum, iPhone Sync overwrites: https://forum.obsidian.md/t/obsidian-sync-on-iphone-overwrites-newer-data-causing-data-loss/85214?page=3
- Forum, Sync duplicating sections: https://forum.obsidian.md/t/obsidian-sync-incorrectly-duplicates-sections-of-files/94732.md?page=4
- Forum, 40,000-note vault on iPhone: https://forum.obsidian.md/t/performance-issues-on-iphone-14-pro-with-large-vault-40-000-notes-using-obsidian-sync/98759
- Forum, iOS memory reloads: https://forum.obsidian.md/t/frequent-reloads-on-ios-with-official-sync-request-to-optimize-memory-usage-in-obsidian-for-ios/88015
- Forum, table performance in Live Preview: https://forum.obsidian.md/t/improve-table-performance-in-live-preview/90957
- Forum, poor Live Preview performance: https://forum.obsidian.md/t/poor-performance-in-live-preview-mode/50136
- Forum, table editor deleting text: https://forum.obsidian.md/t/live-preview-table-editor-deletes-text-from-other-rows-after-an-arrow-key-or-app-switch-trailing-space-in-the-longest-cell/119877
- AI plugin comparison (secondary): https://wetheflywheel.com/en/radar/obsidian-ai-plugins/
- Smart Connections review (license change; secondary): https://www.promptquorum.com/power-local-llm/smart-connections-review

YouTube walkthroughs (titles as listed on YouTube; content not reviewed in depth):

- "How To Use Obsidian Bases [Full Guide 2026]": https://www.youtube.com/watch?v=b5agkXg5wxc
- "How to Use Bases in Obsidian": https://www.youtube.com/watch?v=pftp6yX9kBw
- "The Basics of using Bases in Obsidian": https://www.youtube.com/watch?v=MTousqjQM0w
- "Obsidian - Bases - Released!": https://www.youtube.com/watch?v=KmUsWrA9YoE
- "Obsidian - Intro to Templater (with downloadable zettelkasten examples)": https://www.youtube.com/watch?v=iL8klmMIe_o
- "Dataview in 10 mins": https://www.youtube.com/watch?v=P1JW_7q_Eew
- "Obsidian task management with Dataviewjs, Templates, Daily Notes": https://www.youtube.com/watch?v=ccN5vJzXwvo
- "Real use case for Obsidian: Dataview and Database Folder": https://www.youtube.com/watch?v=Ak7cuIyQeYw
- "Excalidraw Obsidian Tutorial For Beginners (2026)": https://www.youtube.com/watch?v=pfgUbDxfMtQ
- "Character sheets in Obsidian with Excalidraw" (likely Nicole van der Hoeven, unconfirmed): https://www.youtube.com/watch?v=E49DMsRg3QE
- "How to Use Excalidraw for Visual Daily Notes in Obsidian": https://www.youtube.com/watch?v=l8hmtTRAGP4
- "OBSIDIAN + CLAUDE CODE + DATAVIEW + TEMPLATER" (French): https://www.youtube.com/watch?v=mL8FPwg5oVk

UnboundSlate (this repository): `docs/knowledge.md`, `docs/databases.md`, `docs/parity.md`, `docs/sync.md`, `docs/ai-readiness.md`, `docs/architecture.md`, `docs/audit-2026-11.md`, and `src-tauri/src/core/work.rs` (Tasks emoji and Dataview field parsing).

No studies were used. Hotkeys marked as long-standing defaults (`⌘G`, `⌘L`, `⌘]`, `⌘K`, tab hotkeys) come from prior knowledge of the app and were not re-verified on the November 2026 help pages.
