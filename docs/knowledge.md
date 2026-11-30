# Knowledge: hybrid editor, PDF annotation and knowledge graph (Phase 2, step 4)

## Before

After steps 1–3 the Knowledge screen could read and display notes, but not really edit them. A small hand-written renderer (`MarkdownView`) showed headings, lists, callouts and transclusions read-only, and editing meant switching to a raw Markdown textarea. PDFs showed only their extracted text, with the note "The PDF viewer with highlighter arrives in the next step". The Rust core already had everything underneath: annotation layers (`*.annotations.json`), `Vault::sync_highlight_blocks`, block ids, transclusion resolution and `Index::graph_edges`. The UI just did not use them yet. The specification asks for a WYSIWYG editor that keeps full Markdown compatibility (E1.1), wikilink autocomplete and a knowledge graph (E1.2), and a non-destructive PDF highlighter and pen whose marks agents can read (E1.3).

## Now

```mermaid
flowchart LR
    subgraph ui["Knowledge screen"]
        tree["Tree<br/>Pages · Graph"]
        editor["HybridEditor<br/>TipTap + Markdown round trip"]
        pdf["PdfViewer<br/>pdf.js canvas + text layer + SVG overlay"]
        list["AnnotationList"]
        graphView["GraphView<br/>d3-force on canvas"]
    end
    subgraph rust["Rust core"]
        save["save_node_raw<br/>(validates frontmatter)"]
        outline["note_outline"]
        embed["resolve_embed"]
        ann["get_annotations · save_annotations"]
        kg["knowledge_graph"]
        sync["Vault::sync_highlight_blocks"]
    end
    disk[("Vault folder")]
    editor -- "debounced 800 ms, ⌘S" --> save --> disk
    editor -- "[[Note#" --> outline
    editor -- "![[…]]" --> embed
    pdf & list --> ann --> disk
    ann --> sync -- "## Extracted Highlights & Annotations" --> disk
    graphView --> kg
```

### Hybrid editor

Open any note on **Knowledge → Pages**. The page is the editor; **Markdown** shows the raw file.

| You type | You get | Stored as |
| --- | --- | --- |
| `/` | Block menu: text, headings, lists, task list, quote, callout, code, divider, table (a real table: Tab between cells, toolbar for rows, columns and alignment), math block, inline math, link, embed | Plain Markdown |
| `[[` | Note search across the whole vault (title, path), plus "Link to …" for pages that do not exist yet | `[[Title]]` |
| `[[Note#` | The note's headings and block ids | `[[Note#Heading]]`, `[[Note#^block-id]]` |
| `![[` | Same search, inserted as a live transclusion: note, section, block, image or PDF | `![[Note#^block-id]]` |
| `$x^2$` | Inline KaTeX | `$x^2$` |
| `$$` + space on an empty line | Math block (click to edit, ⌘⏎ to finish) | `$$ … $$` |
| `> [!note] Title` (or `/callout`) | Callout; click the kind to cycle note → info → tip → warning … | `> [!note] Title` |
| `text ^my-id` | Block id, shown dimmed | unchanged |

Frontmatter never enters the editor; it is split off and put back unchanged. A body that opens with `# <title>` uses that heading as the page title. Changes save 800 ms after the last keystroke (or with ⌘S) through `save_node_raw`, which rejects invalid YAML before anything is written. If the file changes on disk (an agent, the watcher, the Markdown tab) and there are no unsaved edits, the editor reloads it.

**Round trip.** The stock TipTap serializer escapes every `[`, `_` and `&`, so a vault file would change on its first save. `src/editor/schema.ts` adds one node per vault syntax (wikiLink, embed, callout, mathInline, mathBlock, table, rawBlock, rawInline) and replaces the text encoder with one that escapes only what would parse differently. Block HTML, link definitions, footnote definitions and Templater scripts become `rawBlock`s: they are kept verbatim and edited as source. Saving is source-preserving: untouched blocks are written byte for byte, see *Editor byte fidelity* below. `src/editor/markdown.test.ts` checks that parse → serialize reproduces every demo-vault note and 22 syntax samples byte for byte. The Rust highlight generator now writes `*Note:*` instead of `_Note:_`, so generated blocks match the editor's output exactly.

### Pages like Notion, pages and boards like AFFiNE (Phase 6)

| Feature | How |
| --- | --- |
| **New page, new database, from template** | At the bottom of the page list. A page goes to the current client's folder (or `notes/`). |
| **Templates** | A template is a note with `type: template`. Its frontmatter `for` sets the type and `folder` sets the folder (for example `clients/{{client_slug}}/meetings`). The body and frontmatter use `{{title}}`, `{{date}}`, `{{time}}`, `{{weekday}}`, `{{tomorrow}}`, `{{week}}`, `{{client}}`, `{{client_slug}}` and `{{assignee}}`. The demo vault has Meeting note, Decision record, Project brief and Weekly review in `templates/`. Agents use `create_from_template`. |
| **Properties** | **▸ Properties** above a page lists its frontmatter fields as rows. Click a value to edit it (dates with a picker, numbers, tags comma separated); **+ Add a property** writes a new key. Values are validated by the core (dates, priority 0–100, GitHub URLs). |
| **Toggles** | `/toggle`, or the dot in front of a callout's type, makes a callout foldable. It is stored the way Obsidian writes foldable callouts (`> [!note]+` open, `> [!note]-` closed), so the file stays portable. |
| **Databases in pages** | `![[Deals]]` embeds a database as a live, editable view; `![[Deals#Pipeline]]` picks the view (`/database` in the slash menu). |
| **Boards in pages** | `![[System Architecture]]` (or any board) shows a drawing of the board with its item and connection count; a click opens it (`/board`). |
| **Block handles** | Hover a block: the ⋮⋮ handle on its left drags a paragraph, list item, callout, table or embed to another place (also inside lists). |
| **Related by meaning** | The right column lists up to six notes about the same thing that are not linked yet (semantic search over the note's title and opening text). Agents get the same list as `related` in `get_node_context`. |
| **Canvas tab** | Next to Page and Markdown, every page has **Canvas**: the page's board, one frame per section with live section cards, edited in place with all canvas tools. The same data, two views. |

### Columns, outlines, audio notes and notebooks (Notion and OneNote parity)

**Before.** A page was one column of blocks. Lists could not fold (only callout toggles could), list items moved only by dragging the block handle, OneNote's audio notes did not exist, and the page list was a flat list of folders with no notebook → section → page structure. Moving a page meant moving the file by hand and fixing path links.

**Now.**

| Feature | How you use it | Stored as |
| --- | --- | --- |
| **Columns** | `/columns` (2) or `/3 columns`. Drag the hairline between two columns to resize them (10 % minimum, whole percents). | Pandoc / Quarto fenced divs: `:::: {.columns}`, then `::: {.column width="50%"}` … `:::` per column, closed by `::::` |
| **Fold a list item** | The chevron left of an item with indented items, or **⌘.** with the caret in it, or `/fold`. A folded item ends in “…”. | Nothing in the file: `.unboundslate/folds.json` (see below) |
| **Outline keys** | **Tab** / **⇧Tab** indent and outdent, **⌥↑** / **⌥↓** move the item with its children among its siblings (outside lists: the block). | Plain Markdown lists |
| **Audio notes** | `/record` starts recording at the caret; the page shows the live time and **Stop**. While it runs, **⌘⏎** starts a new line with the time, e.g. `[00:03:12]`. Click a time to play the recording from there. | `![[assets/recording-2026-11-25-094003.m4a]]` (WebKit records AAC in `.m4a`, other engines `.webm`), timestamps as plain text |
| **Templates in a page** | `/template` lists the vault's templates; picking one inserts its body (placeholders filled, the `# {{title}}` heading left out) at the caret. | Plain Markdown |
| **Database calendar / timeline in a page** | `/calendar` or `/timeline` starts `![[`; pick the database and add `#Calendar` (any view name). | `![[Deals#Calendar]]` |
| **Notebooks** | **Knowledge → Notebooks**: top-level folders are notebooks (click to fold), the folders below them sections, the notes pages. Drag a page onto a section or notebook to move it; the toast has **Undo**. | Folders and files |
| **Database rows as pages** | A note that is a row of a database opens with **Properties · Deals** expanded: the database's properties in schema order with the table's editors (select, multi-select, date picker, checkbox, number, relation, files), formulas (ƒ) and rollups (Σ) computed and read-only, two-way relations marked ⇄. Other frontmatter keys follow. | Frontmatter of the row |

```mermaid
flowchart LR
    rec["/record"] --> mr["MediaRecorder<br/>(webview, microphone)"]
    mr -- "Stop: base64" --> save["save_asset_bytes"] --> asset[("assets/recording-….m4a")]
    rec --> embed["![[assets/recording-….m4a]]<br/>inserted at the caret"]
    stamp["⌘⏎ while recording"] --> text["[00:03:12] line"]
    text -- click --> seek["audio.currentTime = 192<br/>(the recording above the line)"]
```

```mermaid
flowchart LR
    drag["Drag a page onto a section"] --> mv["move_note(ref, folder)"]
    mv --> trash["old file → .unboundslate/trash"]
    mv --> write["same file name and id in the new folder"]
    mv --> links["rewrite [[path/links]], [text](../relative.md)<br/>and canvas file cards"]
    links --> idx["reindex"]
```

**Why fenced divs for columns.** They are the one columns syntax that already exists in Markdown tooling: Pandoc and Quarto render `:::: {.columns}` as columns, every other editor shows the blocks one after the other, and agents read the columns in order. HTML `<div class="columns">` would hide the Markdown inside raw HTML for many renderers. The editor keeps the fence lines as written and rewrites a column's fence only when its width changes; the round-trip tests cover canonical, bare (`::: columns`) and empty columns.

**Why fold state lives outside the file.** Folding is a view preference, like scrolling: writing it into the note (Logseq's `collapsed:: true`) would change the file and its sync history on every click, and an agent must see every item anyway. Obsidian keeps its fold state outside the note for the same reason. `.unboundslate/folds.json` maps a note id to fold keys: an item's first line, plus `#2`, `#3` … for repeated lines. If the text of a folded item is changed in another editor, that item opens again; nothing is ever lost. Agents read it with `get_page_state`.

**Moving pages keeps links working.** Wikilinks by title (`[[SSO roll-out]]`) resolve wherever the file is. Path links are rewritten: `[[clients/acme-corp/rfp-review]]`, relative Markdown links in other notes and in the moved note itself, and `file` cards on canvases. The id and file name stay, the old file goes to the vault trash first, and agents can do the same with the logged and undoable `move_note` tool.

**Fix found on the way.** Empty list items (`- `, `1. `, `- [ ] `) crashed the Markdown serializer of the editor, because TipTap's mark pass met a hole in the item's children. A lone `- ` was also escaped to `\-`. Both are fixed (`src/editor/schema.ts`), and the demo templates now cover them in the round-trip test.

### PDF viewer and annotation layer

Open a PDF from the tree (e.g. `assets/acme-rfp.pdf`).

```mermaid
sequenceDiagram
    participant U as User
    participant V as PdfViewer
    participant R as save_annotations (Rust)
    participant FS as Vault
    U->>V: select text with Highlight (H)
    V->>V: client rects → PDF points, one rect per line
    V->>R: layer + new highlight {page, rects, text, color}
    R->>R: validate ids, pages, rects, sort by page and position
    R->>FS: write assets/x.pdf.annotations.json
    R->>FS: rewrite "## Extracted Highlights & Annotations" in every note that embeds the PDF
    R-->>V: {updated_notes}
    V-->>U: Toast "Highlighted on page 2 · 1 note updated" · Undo
```

- **Tools** (keys in brackets): Select (V), Highlight (H) in amber, green or cyan, Pen (P), Note (N) for a pinned margin note. Backspace removes the selected annotation, Esc deselects. Zoom with − / + and click the percentage to fit the width again.
- **Storage:** the PDF is never touched. Highlights keep the passage text, so agents read *what* was marked without rendering anything. Pen strokes are SVG paths in PDF points (thinned to 0.6 pt) with a bounding box. Everything goes through the existing `annotations.rs` model and `get_pdf_highlights` MCP tool.
- **Right column:** every annotation in page order. Click to jump to it and edit its note (Enter saves). "Agents read it in" lists the notes that embed the PDF, i.e. the notes whose highlight section is regenerated.
- **Undo:** every change (highlight, stroke, note, removal) is one entry on the app's Undo stack (⌘Z or the toast).
- pdf.js runs in a worker. CMaps, standard fonts and WASM image decoders are bundled under `/pdfjs/` (Vite plugin in `vite.config.ts`), nothing comes from a CDN. The legacy build is used for WebKit on older macOS versions.

### Knowledge graph

**Knowledge → Graph.** All notes, tasks, boards and files with their links (`link`), embeds (dashed) and relations (blockers in Amber), laid out by d3-force and drawn on a 2D canvas.

- **This page / Whole vault:** the neighbourhood of the open page (two hops) or everything in the current client scope (`knowledge_graph(client)` keeps the client's nodes plus everything they link to).
- **Show:** toggle notes, tasks, boards and files, and hide done tasks.
- **Interact:** hover highlights neighbours, click selects (details and **Open** on the right), double-click opens, drag moves a node, drag the background to pan, scroll to zoom around the pointer. Picking a page in the tree re-centres the graph.
- **Path to:** with a node selected, type another title to see the shortest chain of links between them, drawn in Signal.
- Telemetry: nodes, links and how many nodes have no link at all.

### Opening an existing Obsidian vault in place (fidelity, November 2026)

**Before.** The Rust core was written against its own demo vault. Frontmatter was parsed strictly, so a note with `created: {{date}}`, a duplicate key, a tab, `title: 2024` or a non-UTF-8 byte vanished from the index without notice (24 real notes). Every write, even one that changed nothing, re-serialised the whole frontmatter: it injected `id` and `title`, reordered keys, re-quoted values and dropped comments and the BOM (569 of 569 real notes). Ids were hashed from the file name, so 52 notes called `00 Übersicht` shared one id. Links compared bytes, so the decomposed (NFD) umlauts macOS stores did not match the composed (NFC) ones people type, and a reference shared by ten notes silently picked the shortest path. Templates were only notes with `type: template`, so ordinary Obsidian templates were invisible. See [audit-2026-11.md](audit-2026-11.md), P0 11, 12 and 14.

**Now.** Opening a vault never changes a byte, and a write changes only what it is asked to change.

```mermaid
flowchart TB
    file[("note.md<br/>bytes on disk")]
    subgraph read["Reading (core/markdown.rs, core/frontmatter.rs)"]
        spans["spans(): BOM · frontmatter · body"]
        lenient["parse_lenient(): placeholders quoted for the parser,<br/>tabs → spaces, last duplicate wins,<br/>broken entries read one by one"]
        coerce["coerce_typed(): 2024 → '2024', tags in any shape;<br/>a value that does not fit is left out and reported"]
    end
    subgraph index["Index (core/index.rs)"]
        keys["key_path / key_stem / key_title: NFC + lowercase"]
        probs["index_problems"]
        ids["id: own `id:` or path_id(path);<br/>a moved file keeps its id"]
    end
    subgraph write["Writing (render_node)"]
        diff["diff old vs new fields"]
        edit["frontmatter::edit(): only the changed key's lines"]
        check["read back = intended node, else refuse"]
    end
    file --> spans --> lenient --> coerce --> keys & probs & ids
    coerce --> diff --> edit --> check --> file
```

- **Reading never fails.** Every regular Markdown file becomes a node. What cannot be read is kept in the file and listed as an index problem: `kind` is `frontmatter` (an entry that is not valid YAML, a typed value such as `priority_score: high`, a duplicate key, tabs, an unclosed block), `encoding` (not UTF-8: indexed with replacement characters and read-only), or `skipped` (a symlink or named pipe with a `.md` name). Agents see the list in `get_vault_overview.index_problems`, the UI through `api.indexProblems()` and `stats.index_problems`.
- **Minimal-diff writes.** `markdown::render_node(original, node, path)` compares the fields of the file with the fields of the node. A changed scalar or list replaces only its own line(s) and keeps the key spelling, quoting style (`'…'`, `"…"`, plain), an inline comment (`customer: # nur bei Kundenbezug`) and the list style (`[a, b]` or an indented block list). A new key is one appended line; a removed key loses only its lines. A file without frontmatter gets a block with only the new key. `id` and `title` are never injected, keys never reordered, the BOM and CRLF stay. Nested values (lists of maps such as `relations`) are re-serialised as one entry, and the write result says so in `notes`. The text is read back before it is written; if it would not read as the intended node, the write is refused. An unchanged node writes nothing at all.
- **Body edits keep bytes.** `append_text`, `append_in_section` and `replace_section_content` splice into the body and never trim or re-join lines; a CRLF body gets CRLF lines.
- **Identity without writing.** A note without `id:` gets `path_id(path)`, a hash of its normalised path: unique per file and stable across restarts. When a file moves (watcher remove + create in either order, or an offline move found by a scan), the new path takes over the old id if exactly one vanished note had the same content; byte-identical copies never swap ids. Duplicate explicit ids are still indexed as `id~hash`, and writes never write an id back.
- **Names like Obsidian.** The note's name is its file name. `display_title` is the frontmatter title, else the first `# H1`, else the file name. `label` adds the folder when several notes show the same title, for lists and agent answers (`00 Übersicht (Kunden/Muster)`).
- **Ambiguity is an error.** `Index::resolve` tries id, exact path, path (NFC, case-insensitive), path suffix (`folder/note`), file name, title, display title. The first kind that matches decides; if it matches several notes, the call fails with `ambiguous reference … (candidates)` instead of picking one. Body links still resolve like Obsidian (a note in the linking note's folder first, then the shortest path) through `resolve_links` and `Index::resolve_link`.
- **Link forms.** `[[folder/note|alias]]`, `[[note#heading]]`, `[[note#^block]]`, `[[#heading]]` (the note itself), `[[note\|alias]]` in tables, `![[img.png|300]]`, Markdown links `[x](<file with spaces.md>)`, `[x](file%20name.md#Part)`, `![](pic.png)` and `./` / `../` paths. All of Obsidian's accepted file formats are indexed (Markdown, canvas, images, audio, video, PDF), so links to them resolve; links to other types stay unresolved, exactly as in Obsidian with *Detect all file extensions* off.
- **Obsidian templates.** Templates are notes with `type: template`, notes in the folder set in `.obsidian/templates.json` or Templater's settings, notes in any folder named like *Templates* / *Vorlagen* (`40 Vorlagen`, `_Vorlage Projekt`), and notes with `status: template`. `create_from_template` copies an Obsidian template as it is, fills `{{title}}`, `{{date}}`, `{{time}}`, `{{date:DD.MM.YYYY}}` (Moment.js tokens) and the basic Templater commands (`<% tp.file.title %>`, `<% tp.date.now("YYYY-MM-DD", 1) %>`, `tomorrow`, `yesterday`), leaves Templater scripts (`<%* … %>`) as they are, drops the template's own `id:` and a `status: template` marker, and names the file after the title like Obsidian (`Title.md`, then `Title 1.md`) in Obsidian's folder for new notes. When several templates share a name, one in a template folder at the top of the vault wins over copies deeper down; otherwise the name is ambiguous.

**How to check it.** `cargo test --lib fidelity` runs the synthetic regression fixtures (`core/fidelity_tests.rs`, plus the shape table in `core/markdown.rs`). On a copy of a real vault:

```bash
FIDELITY_VAULT=/path/to/copy FIDELITY_OUT=/tmp/report.json \
  cargo test --lib acceptance_on_vault_copy -- --ignored   # writes to the copy, then restores it
```

Results on copies of two real-world vaults (November 2026, kept private):

| Gate | Vault A | Vault B |
| --- | --- | --- |
| Regular Markdown files indexed | 458 of 458 | 135 of 135 |
| Files reported as problems | 19 (7 non-UTF-8, 8 symlinks, 4 named pipes) | 0 |
| No-op `write_note` on every note | 0 bytes changed (7 non-UTF-8 refused) | 0 bytes changed |
| One-field write (`status`) | 388 notes: exactly one line; 63 without frontmatter: one 3-line block; 0 other | 130 + 5; 0 other |
| Unresolved links | 194, the same 194 as Obsidian's rule computed independently | 0 (Obsidian: 0) |
| Name references that matched several notes | 414 ambiguous errors, 0 silent picks | 70, 0 |
| Colliding (`~`) ids | 0 (before: 46 groups, 198 notes) | 0 |

### Editor byte fidelity, tables and large notes (November 2026)

**Before.** The editor saved `editor.getMarkdown()`, a full re-serialization of the document, after the first keystroke. On copies of two real-world vaults (593 regular notes) the first edit rewrote 535 notes (90 %), mostly blank lines, escapes and list markers, and changed the content of 25 of them: `[x](<file with spaces.md>)` links broke, bold moved around `[[links]]` and `US-$` amounts, inline HTML, footnote definitions and Templater `<%* %>` tags were damaged, empty template list items vanished. Tables were raw Markdown blocks edited in a textarea, and Tab inside a callout moved focus to the next callout's title field. A 5,000-line note blocked the UI for 1.3 s on opening (production build), because some Markdown tokenizers scanned the whole rest of the note at every block (O(n²)); in addition every editor opened registered its tokenizers once more on the one global marked instance, so lexing got slower with every note switch.

**Now.**

```mermaid
flowchart LR
    file["Note body on disk"] --> parse["parseWithSource<br/>(marked tokens + spans)"]
    parse --> map["Source map<br/>blocks with original text,<br/>gaps between them"]
    parse --> doc["Editor document<br/>(ProseMirror nodes)"]
    map -. "bound by node identity" .- doc
    doc --> save{"Save: per top-level block"}
    save -->|"same node object"| verbatim["Original bytes"]
    save -->|"edited"| patch["Edit mapped into the<br/>original text (diff),<br/>re-parse check"]
    patch -->|"check fails"| plain["Plain serializer output"]
    verbatim & patch & plain --> out["Saved body<br/>(original gaps, CRLF kept)"]
```

- **Untouched blocks are written byte for byte** (`src/editor/fidelity.ts`). Parsing records, for every top-level block, the source text it came from and the text between blocks (blank lines, trailing spaces, CRLF). ProseMirror keeps unchanged nodes as the same objects across transactions and undo restores the original objects, so a block whose node is the same object is written verbatim. Moving a block moves its source. Undo back to the original gives the original file.
- **An edited block keeps its own spelling.** The block is serialized before and after the edit, the difference is mapped into the block's original text (Myers diff), and the result is re-parsed and compared with the edited node. `* bullets`, `__strong__`, `_em_`, escapes, `<autolinks>`, setext headings and padding survive an edit elsewhere in the block. Tables are patched per row and per cell (`src/editor/tables.ts`): unchanged rows keep their line, a changed cell keeps its padding when the text fits, the delimiter row changes only with the columns or an alignment. If no patch re-parses correctly, the block is written by the serializer (never seen on the real vaults).
- **Serializer fixes for new and edited blocks** (`src/editor/schema.ts`): inline HTML tags and Templater tags are `rawInline` atoms (shown as small source chips, written verbatim); multi-line Templater scripts and footnote definitions are raw source blocks; bold, italic and links also wrap wikilinks, embeds and math; link destinations with spaces are written as `<…>`, links whose text is their URL as `<https://…>`; a `$` right after a letter, digit or `-` (`US-$`, `5$`) never starts math; `[^1]` and runs of `___` between spaces are not escaped; a literal `<` is escaped only where CommonMark would read HTML; callouts keep the kind as written (`[!NOTE]`); a byte order mark stays with the frontmatter part.
- **Tables are real tables** (TipTap table extension, MIT). Click a cell and type. Tab / Shift-Tab move to the next / previous cell (Tab in the last cell adds a row), Enter moves to the cell below (adding a row at the end), Shift-Enter is a line break (`<br>`). The toolbar above the table adds and removes rows and columns, aligns the column (left, center, right, stored in the delimiter row) and deletes the table; ⌘⌥ + arrow keys add rows and columns. `/table` inserts a 2-column table with a header row. Tables inside callouts and lists work the same.
- **Keys stay in the document** (`src/editor/keys.ts`). Tab indents list items and moves between table cells; anywhere else it no longer leaves the editor (in a code block it inserts a tab). Tab, Enter or ↓ in a callout title moves into the callout body; Enter on an empty last line of a callout leaves the callout.
- **Large notes.** Block tokenizers look only up to the next blank line, tokenizers that split the whole rest first check the first lines, the table start detection works per line, and each tokenizer is registered once. Wikilinks render as plain DOM instead of one React root each.

| Measured on the real vault copies (593 regular notes) | Before | Now |
| --- | --- | --- |
| Open → save without edits: notes changed | 535 | **0** |
| One character typed in the middle block: notes where bytes outside that block changed | 535 (only 58 changed nothing but that byte) | **0** (590 change exactly that one byte) |
| …and the saved text re-parses to the edited document | 25 notes changed content | **593 / 593** |
| One character typed in **every** block of every note (12,806 edits) | — | **12,806** block-local and re-parsing correctly |
| 5,000-line note (474 KB), production preview build, WebKit: longest blocked frame on opening | 1,330 ms | **192–264 ms** (median 242) |
| Same note: synchronous handling of one keystroke | 33 ms | **9–10 ms** p50 (max about 22 ms) |
| Real notes with tables opened in the preview: rendered as tables / saved on open / one-cell edit changes one line | raw block | 12 / 0 / 12 of 12 |

**How to check it.**

```bash
npx vitest run src/editor                       # tables.test.ts, fidelity.test.ts: 42 synthetic syntax classes,
                                                # no-edit round trip + an edit in every block
US_FIDELITY_VAULTS=/copy/a:/copy/b \
US_FIDELITY_ALL=1 US_FIDELITY_REPORT=/tmp/fidelity.json \
npx vitest run scripts/editor-fidelity.vault.test.ts   # real vault copies; prints counts only
```

The vault script never writes to the vaults and reports numbers and note paths only (to the local report file).

**Watch out for.**

- Fidelity covers the **body**. The frontmatter is split off and written back as it was loaded; frontmatter edits go through the Rust side.
- An edited block is still written in the serializer's spelling **where the edit touches it** (for example, typing inside a `___` run or between an escape and its character). The rest of the block keeps its spelling; other blocks are never touched.
- Typing inside a bare URL changes the link text but not its target, so the block is then written as `[text](url)`. Edit the link with the Markdown tab to change the target.
- New tables are written padded (`| a   | b   |`); untouched tables keep their own style. Alignment is per column in GFM, so new rows and columns take their column's alignment. Merged cells cannot be written to GFM and are not offered.
- A block-level tokenizer only looks for its syntax up to the next blank line or 16 KB of text without one. A `:::` columns fence or a `$$` block that starts after more than 16 KB of paragraph text without a blank line is read as text.
- Headless TipTap editors in jsdom keep about 0.3 MB per editor after `destroy()` (also without these changes); the vault script reuses one editor per note.
- Opening the 5,000-line note is measured on a machine that was busy with other work (±15 %). Typing latency until the next painted frame is about 26 ms in that note (layout of 11,000 DOM nodes); virtualizing off-screen blocks is not done yet (CSS `content-visibility` made typing slower in WebKit and was dropped).

**Sources.** CommonMark 0.31 (links, link destinations in `<…>`, autolinks, raw HTML, emphasis flanking rules): https://spec.commonmark.org/0.31.2/ · GFM tables: https://github.github.com/gfm/#tables-extension- · Myers, "An O(ND) Difference Algorithm and Its Variations" (1986): http://www.xmailserver.org/diff2.pdf · ProseMirror reference (structural sharing of nodes, decorations, node views): https://prosemirror.net/docs/ref/ · TipTap table extension: https://tiptap.dev/docs/editor/extensions/nodes/table · Obsidian help (callouts, footnotes, embeds with size): https://help.obsidian.md/callouts, https://help.obsidian.md/syntax · Templater syntax (`<% %>`, `<%* %>`): https://silentvoid13.github.io/Templater/

### Editor (C3a): files, hover preview, outline, daily notes, tabs

**Before.** Images and PDFs reached a note only by typing `![[assets/x.png]]` after copying the file into the vault by hand; the canvas took dropped images, the page did not (parity E1.3 ✗). An embedded image had no size handle and a PDF embed was one line of text. Links had no preview: checking what `[[RFP Review]]` says meant leaving the page. The right column listed links, but there was no outline of the page. There were no daily notes (the Today screen is a plan, not a file), no tabs and no split view: the screen showed one page at a time with back / forward history. Callouts knew 9 kinds and cycled through them on click; `==highlights==` were plain text; headings could not fold; the slash menu matched substrings only. The research teardowns ([obsidian.md](research/obsidian.md), [onenote.md](research/onenote.md), [notion.md](research/notion.md)) list these as the everyday gaps for people coming from those tools.

**Now.**

```mermaid
flowchart LR
    subgraph in["Into a note"]
        drop["Drop from Finder<br/>(Tauri drag-drop: paths)"]
        html["Drop in the page / paste<br/>(File objects, screenshots)"]
        pick["/file (dialog)"]
    end
    drop --> imp["import_attachment(path)"]
    html --> save["save_attachment(name, base64)"]
    pick --> imp
    imp & save --> core["core/editor_files.rs<br/>assets/ · unique name · atomic write"]
    core --> embed["![[shot.png]] at the drop line<br/>(own paragraph)"]
    core -. "background thread" .-> idx["index_file<br/>(OCR for images)"] -. "attachment-indexed" .-> ui["search, agents"]
```

| Feature | How you use it | Stored as |
| --- | --- | --- |
| **Drop and paste files** | Drag images, PDFs or any file from Finder onto the page; a Signal hairline shows the block boundary they land on. Paste a screenshot (⌘⇧⌃4, then ⌘V). `/file` opens the file dialog. Each file gets its own paragraph. | Copied to `assets/` under a free name; `![[shot.png]]` (the bare name when it is unique in the vault, Obsidian's shortest path), `![[assets/offer.docx]]` for files the index does not read |
| **Image size** | Drag the square at the image's lower right corner; the width shows while dragging. Double-click it for the natural size. | `![[shot.png\|480]]` (Obsidian); `\|640x480` is read too |
| **PDF preview** | A PDF embed shows its first page, the page count and opens the viewer on click. | `![[rfp.pdf]]` |
| **Other files** | Word, ZIP and so on show as a row with the type and **Show in Finder**. | `![[assets/offer.docx]]` |
| **Hover preview** | Rest on a wiki link or an embed's title for 300 ms, or hold ⌘ for at once: the linked note, section or block in a hairline popover. Move into it to scroll; **Open** opens it; Esc closes. | — |
| **Outline** | **Outline** in the page's right column (next to Links, History, Comments, Tools): the page's headings (click to jump, the section in view marked with a Signal hairline) and its outgoing links and embeds, live while typing. Below 1280 px **Outline** in the page header opens the column. | — |
| **Daily notes** | ⌘⇧D or type "today's note" in the command line: opens `daily/2026-11-26.md`, created from the template on first use. A daily note shows ‹ previous · Today · next › (the nearest existing notes). Folder, file name (Moment.js format) and template: **Settings → Vault → Daily notes**. | A plain note; settings in `.unboundslate/daily-notes.json`, else read from Obsidian's `.obsidian/daily-notes.json` (never written) |
| **Highlights** | `==text==`, ⌘⇧H, or `/highlight red`. Obsidian 1.14's six colours. | `==text==`, `==🔴text==` … `==🟣text==` |
| **Callouts** | All 13 Obsidian types and their aliases (`faq`, `tldr`, `error` …); the type opens a list. Foldable `[!type]-` / `+` as before. | Kind as written (`[!FAQ]-`) until changed |
| **Toggle headings** | Every top-level heading folds: chevron in the margin on hover, or ⌘. in the heading. A folded heading ends in "…". `/toggle heading 2` inserts one. | Nothing in the file: `§ Heading` keys in `.unboundslate/folds.json` |
| **Slash menu** | Every block type (headings 1–6, toggle headings, 13 callouts, highlights, files, Mermaid fence, …), fuzzy: `/tgl h2`, `/warn`, `/img`. | — |
| **Tabs** | ⌘T new tab (the quick switcher opens to fill it), ⌘W close, ⌘⇧[ / ⌘⇧] previous / next, click a tab, middle-click closes. The row appears from two tabs on. | Local app state per vault (`localStorage` key `us-tabs:<vault path>`), not in the vault |
| **Split view** | ⌘\ shows the current note again on the right; links clicked there open there; **Close** or ⌘\ ends it. Both panes edit and save independently (merges as for any two editors). | Same local app state |
| **URL paste** | A URL pasted over selected text links it; on its own it stays the URL (nothing is fetched, so it works offline). | `[text](url)`, `<https://…>` |

```mermaid
flowchart TB
    open["openDoc(id)"] --> show["tabs.showing(id): the active tab shows it<br/>(or its existing tab becomes active)"]
    kt["⌘T"] --> nt["new tab with the current note"] --> qs["quick switcher"] --> open
    kw["⌘W (app menu 'Close Tab')"] --> ev["event close-tab"] --> c{"Knowledge with ≥ 2 tabs?"}
    c -- yes --> close["close tab, open the one that takes over"]
    c -- no --> win["close the window (as before)"]
    ks["⌘\\"] --> split["split = current note → SplitPane<br/>(own HybridEditor, outline off)"]
    show & close & split --> ls[("localStorage us-tabs:&lt;vault&gt;")]
```

**Measured.**

| Gate | Result |
| --- | --- |
| Drop an image → embed in the page and file in assets, browser preview (WebKit, 1600×1000 PNG, 12 drops) | 3–10 ms, median 7 ms (budget 300 ms); all 12 embeds in the saved file |
| Writing the file in Rust (`save_attachment`, 1600×1000 PNG) | 10.5 ms in the debug test build; OCR runs afterwards in a background thread |
| 50 inserts into a 2,000-block note (Vitest) | well under 300 ms each (asserted) |
| Byte fidelity | All existing fidelity tests pass; new fixtures (highlight colours and edge cases, embeds with sizes, all callout types, heading sections) pass "open → save unchanged" and "an edit in every block stays in the block" |
| Note switch, `run_bench.py`, synthetic 25k vault | p95 1.4 ms (warm index; p50 0.4 ms), baseline binary on the same vault 1.4–1.5 ms; the first run after the cold scan measured 2.6 ms on a loaded machine (load average 4–7). The work adds no code to `get_node`; the outline, daily-note check and PDF preview run after the page has painted. |

**Watch out for.**

- **Mermaid diagrams are not rendered.** `/mermaid` inserts a ```` ```mermaid ```` fence and the fence round-trips byte for byte, but rendering needs the `mermaid` package (MIT), which is not in `node_modules`, and this work was not allowed to run `npm install`. Adding it is a lazy-loaded node view on code blocks with language `mermaid`.
- **⌘W goes through the app menu.** Tauri's default macOS menu bound ⌘W to "Close Window", which the page never sees; the app now builds the same menu with "Close Tab" (`app_editor.rs`). With one tab, or on other screens, it closes the window as before; in the quick-capture window it closes that window.
- **Files the index does not read** (`.docx`, `.zip`, …) are stored in `assets/` and embedded by path; they are not searchable and agents see only the path. Markdown files are refused (import them as notes). Files over 100 MB are refused.
- **Image sizes in other apps**: `|480` is Obsidian's syntax; other Markdown viewers show the text after the pipe as alt text.
- **Highlight colours** are Obsidian 1.14's emoji prefix; older Obsidian versions and other viewers show the emoji inside the highlight.
- **Heading folds** are per top-level heading (headings inside callouts or columns do not fold) and unfold when the heading text is changed elsewhere; nothing is ever hidden in the file.
- **Tabs and split** live in the webview's local storage of this Mac: other devices and other installs start without them. A PDF in the main pane hides the split (the PDF uses the right column for its annotations). The Outline column follows the main pane, not the split pane.
- **Daily-note neighbours** look a year back and forward; formats with names of days or months are matched against ±3 years when a note is opened.
- **Hover previews** show the note's Markdown through the read-only renderer (`MarkdownView`), so embeds inside the preview show as their source line.

**Sources.** Obsidian help: embeds and image sizes, callout types and aliases, daily notes plugin settings, page preview, outline and tabs: https://help.obsidian.md/embeds, https://help.obsidian.md/callouts, https://help.obsidian.md/plugins/daily-notes, https://help.obsidian.md/plugins/page-preview, https://help.obsidian.md/plugins/outline, https://help.obsidian.md/tabs · Obsidian 1.14 highlight colours: [docs/research/obsidian.md](research/obsidian.md) (release table) · Notion help, toggle headings: https://www.notion.com/help/toggles · Tauri v2 window menu and drag-drop events: https://v2.tauri.app/learn/window-menu/, https://v2.tauri.app/reference/javascript/api/namespacewebview/#ondragdropevent · ProseMirror reference (drop handling, decorations, `posAtCoords`): https://prosemirror.net/docs/ref/ · PDF.js API (`getDocument`, page render): https://mozilla.github.io/pdf.js/api/ · MDN, `DataTransfer` and paste events: https://developer.mozilla.org/en-US/docs/Web/API/DataTransfer · Moment.js format tokens: https://momentjs.com/docs/#/displaying/format/. No studies or videos were used.

**Files.** `src/editor/attachments.ts`, `files.ts`, `media.tsx`, `HoverPreview.tsx`, `outlineStore.ts`, `OutlinePanel.tsx`, `daily.tsx`, `highlight.ts`, `callouts.ts`, `headingFold.ts`, `slashExtra.ts`, `tabs.ts`, `Panes.tsx` (+ tests `attachments.test.ts`, `polish.test.ts`, `daily.test.ts`, `tabs.test.ts`); Rust `src-tauri/src/core/editor_files.rs` (tests included), commands and the menu in `src-tauri/src/app_editor.rs`.

### Version history (November 2026)

**Before.** A note had Undo (in memory, lost on quit) and the vault trash. Older versions existed only by accident: in the encrypted sync engine's state, in the agent log's before-snapshots, or as Git commits when GitHub sync was on, and none of them could be seen or compared in the app. Obsidian's File recovery (a snapshot every 5 minutes, kept 7 days, with diff) and Notion's page history (7–90 days by plan) were missing (E1.4 ✗).

**Now.** Every note and board has a local history that works without any sync, plus the Git commits of the file when the vault is a Git repository.

```mermaid
flowchart LR
    subgraph writes["Writes"]
        save["Editor save<br/>save_note_text · save_board_checked"]
        agent["Agent / extension write<br/>agent_write"]
        close["Note closed<br/>history_close"]
        restore["Restore"]
    end
    subgraph store["Snapshot store (state dir)"]
        tl["notes/&lt;note id&gt;.json<br/>timeline: time, author, reason, hash"]
        obj["objects/ab/&lt;sha-256&gt;.z<br/>deflate, one per distinct content"]
    end
    save -- "content before (if new) + after,<br/>coalesced per 5 min" --> tl
    agent -- "before + after, never coalesced" --> tl
    close -- "seal the window" --> tl
    restore -- "before + restored" --> tl
    tl --> obj
    git[(".git<br/>git log --follow")] --> list["list_versions"]
    tl --> list --> ui["History view<br/>timeline + word diff"] & mcp["MCP list_versions / get_version / restore_version"]
```

- **Where.** `<state dir>/history/`, next to the index: `.unboundslate/history/` in a local vault (ignored by Git as derived data), the local cache folder for a vault in iCloud Drive, Google Drive, OneDrive or Dropbox ([onboarding.md](onboarding.md)), so snapshots are never synced and never written into a note. Blobs are content-addressed (SHA-256) and deflate-compressed; equal contents are stored once.
- **When.** On every save, coalesced: saves by the same author within 5 minutes of the first save of a window update that window's snapshot, so a window keeps its last state. The content on disk before a save is captured first when it is not the latest snapshot (the first edit of a note: "as found on disk"; a change made outside the app: "changed outside the app"). Closing a note seals the window. Before and after every agent or extension write a snapshot is taken and never merged with others. Restores are snapshots too. Opening a note writes nothing; an unchanged save adds nothing.
- **Retention.** Every snapshot for 7 days, then the last snapshot of each day for 90 days, then none; the newest snapshot of a note is always kept. A size cap (512 MB of content) drops the oldest snapshots first. Notes over 8 MB get no snapshots. The policy runs at most once an hour, and unreferenced blobs are deleted.
- **Git.** In a Git repository, `git log --follow` of the file adds its commits (author, subject) to the timeline; their content comes from `git show`.
- **History view.** Open a note, then **History** in the right column (or in the page header below 1280 px). The column lists versions by day with time, author (you, the agent's name, an extension, "outside the app", the commit author) and what happened. The page area shows the selected version: compared with now, or the changes made in that version; inline or side by side; changed words marked inside changed lines; unchanged stretches folded ("18 unchanged lines · show"); a rewrite of very long passages renders in pages of 400 lines. **Restore this version** (the one primary action) writes the version's exact bytes as a new save; the toast and ⌘Z undo it (refused if the file changed again since). **Copy** puts the version's text on the clipboard. ↑/↓ move through the timeline, Esc goes back to the page.
- **Boards.** Board saves and agent board edits are snapshotted the same way. On the Canvas screen, **History** opens a drawer with the timeline and an item-level diff: items and links added or removed, items moved, resized, recoloured or with changed text, by name instead of JSON lines.
- **Agents.** `list_versions`, `get_version` (exact text, or `diff: true` for a line diff to now) and `restore_version` (with `dry_run`, logged as an agent action, undoable with `undo_agent_change`).

**Measured.**

| Check | Result |
| --- | --- |
| 20 saves, one per simulated minute (`twenty_edits_follow_the_coalescing_policy`) | 5 snapshots: the found content + one per 5-minute window; a close seals, the next save starts a new one; another author never coalesces |
| Restore (`restore_brings_back_exact_bytes…`) | BOM, CRLF, odd frontmatter: byte-identical; undo of the restore brings the edited text back; nothing is written next to the note |
| Open + close + unchanged save (`opening_and_saving_unchanged_writes_no_byte…`) | 0 bytes changed, no snapshot added; the existing fidelity and safety suites pass unchanged |
| Retention over 120 days of snapshots every 6 h | nothing older than 90 days, all of the last 7 days, one per day in between, unreferenced blobs deleted |
| Diff of a 5,000-line note (427 KB, 30 changed lines), `diffText` in Vitest | median 1.7 ms (two unrelated 5,000-line notes: 20 ms) |
| Same, in the history view (preview, dev build, WebKit) | diff + React render 9 ms (inline), 9 ms (side by side), 21–33 ms (a 5,000-line rewrite, first 400 lines rendered); click to painted frame 64–85 ms including the IPC round trip |

### Inline comments (November 2026)

**Before.** Comments existed only on boards (`src/board/Comments.tsx`). Notes had none, and agents could not leave a remark on a passage without editing the note (E1.4 ✗).

**Now.**

```mermaid
sequenceDiagram
    participant U as You
    participant E as Editor (decorations)
    participant C as Comments column
    participant R as Rust core
    participant F as .unboundslate/comments/<note>.json
    U->>E: select text, ⌘⌥M
    E->>C: draft (quote + 32 chars before/after + position)
    U->>C: type, ⌘⏎
    C->>R: comments_add
    R->>F: write the sidecar (the note is not touched)
    U->>E: edit around or inside the passage, autosave
    E->>R: save_note_text
    R->>R: re-anchor every thread (exact → fuzzy → orphaned)
    R->>F: refresh quote and context when they moved
    E->>E: highlight from the editor's own text (same algorithm in TS)
```

- **Use.** Select text and press **⌘⌥M** (or **Comment on the selection** in the column). The **Comments** column lists threads in page order: the quoted passage, each comment with author and time, **Reply**, **Resolve** / **Reopen**, **Delete** on hover. Clicking a thread scrolls to its highlight; clicking a highlight opens its thread. Resolved threads fold under "Resolved · n" and show as a dashed underline when unfolded. Every change has Undo.
- **Storage.** `.unboundslate/comments/<note id>.json` in the vault: threads with an anchor, status and comments. The Markdown never changes. Comments travel with the vault in cloud folders, and GitHub sync keeps them (`!comments/` in `.unboundslate/.gitignore`).
- **Anchors** follow the W3C Web Annotation `TextQuoteSelector`: the quote, 32 characters before and after, a position hint, optionally a block id. They are matched on the plain text of the note (Markdown markup left out), whitespace-insensitively:
  1. **exact** quote; several matches are told apart by the context, then by the position;
  2. **fuzzy**: the text between the old context, or between the quote's first and last characters, if it is similar enough (Levenshtein ratio ≥ 0.4 between the old context, ≥ 0.6 otherwise) — this follows edits inside the quote;
  3. **orphaned**: the thread stays, is listed under "Text no longer in the page" with its quote struck through, and is found again if the text comes back.
  After every save the core re-anchors the note's threads and stores the moved quote and context, so a series of small edits never drifts out of range.
- **Agents.** `get_node_context` includes the open threads (quote, `exact`/`fuzzy`/`orphaned`, line, conversation). `list_comments` lists them, `add_comment` starts a thread on a quote (`occurrence` when the quote is not unique) or replies, `resolve_comment` resolves or reopens. All writes support `dry_run`, are logged and undoable.
- **Tests.** `src-tauri/tests/anchor-cases.json` holds 12 cases (insert and delete before and after the anchor, edits inside the quote, a typo fix, edits inside and around the quote, a different line wrap, two equal passages told apart by context, the quoted text deleted or replaced, the paragraph removed); both `core::comments` and `src/comments/anchor.test.ts` run them. `threads_follow_edits_and_orphans_are_kept` runs the same through real saves.

### Watch out for (history and comments)

- **History is per Mac.** It lives in the state directory, like the index: another Mac has its own history, and deleting the cache folder of a cloud vault deletes its history. Git commits are the shared history.
- **Secrets in snapshots.** Snapshots are the note's content, so a token in a note is in its snapshots for up to 90 days. They stay on this Mac and out of Git and sync; the agent log masks secrets, the history does not.
- **What triggers a snapshot.** Saves from this app, agent and extension writes and restores. A change made outside the app (Obsidian, a sync client) is captured when the note is next saved or closed here, not when it happens; the encrypted sync engine and Git pulls are not hooked yet.
- **Restore with unsaved edits.** Restoring while the editor has unsaved changes keeps those changes and merges them on the next save (the safe-save path); save first for a clean restore.
- **Anchors are on the text a reader sees.** The core strips the common Markdown markup; the editor uses its rendered text. Wikilinks shown as chips and embeds are not part of the editor's text, so a quote that spans them matches fuzzily or not at all. Comments on tables, code blocks and boards are not supported yet (board comments are separate, `src/board/Comments.tsx`).
- **Comment authors** are this Mac's display name (the one board comments use) or the agent's MCP client name. There are no accounts or mentions yet.

### New Rust commands

| Command | Module | Purpose |
| --- | --- | --- |
| `note_outline(reference)` | `core/knowledge.rs` | Headings and block ids of a note (autocomplete for `[[Note#`). |
| `resolve_embed(inner)` | `core/knowledge.rs` | Live content of one `![[…]]`, for embeds inserted before the note is saved. |
| `knowledge_graph(client?)` | `core/knowledge.rs` | Nodes with degree and deduplicated link / embed / relation edges. |
| `get_annotations(asset)` | `Vault::annotation_layer` | The layer of a PDF or image (empty if none). |
| `save_annotations(layer)` | `core/knowledge.rs` | Validates and writes the layer, then runs `sync_highlight_blocks`. Returns the generated Markdown and the ids of updated notes. |
| `move_note(reference, folder)` | `core/pages.rs` | Moves a page into a notebook section and rewrites path links (MCP `move_note`). |
| `get_folds(note)` · `set_folds(note, keys)` | `core/pages.rs` | Folded list items of a page (MCP `get_page_state`). |
| `template_body(template, title, client)` | `core/templates.rs` | A template's filled body for `/template`. |
| `index_problems()` | `Index::problems` | Files that could not be read as they are (frontmatter, encoding, skipped). |
| `database_row(note)` | `core/database.rs` | The database a page is a row of, with schema and computed values (MCP `get_page_state`). |
| `save_attachment(name, data)` · `import_attachment(path)` · `reveal_attachment(path)` | `core/editor_files.rs` | Files dropped or pasted into a note (C3a). |
| `daily_config()` · `save_daily_config(config)` · `daily_note(date?, create)` · `daily_of(path)` | `core/editor_files.rs` | Daily notes (C3a). |
| `history_list(path)` · `history_get(path, version)` · `history_restore(path, version)` · `history_undo_restore(path, previous, restored)` · `history_close(path)` | `core/history.rs` | Timeline (snapshots + Git commits), exact bytes of a version, restore as a new save and its undo, seal the window on close. MCP `list_versions`, `get_version`, `restore_version`. |
| `comments_get(note)` · `comments_add` · `comments_reply` · `comments_resolve` · `comments_edit` · `comments_delete` · `comments_restore` | `core/comments.rs` | Threads with their anchor state; changes to `.unboundslate/comments/<note>.json`. MCP `list_comments`, `add_comment`, `resolve_comment`. |

### Files

| Path | What |
| --- | --- |
| `src/editor/schema.ts` | Nodes, Markdown tokenizers and renderers, text encoder, frontmatter split |
| `src/editor/fidelity.ts` | Source map of the loaded Markdown, source-preserving save, diff patching |
| `src/editor/tables.ts`, `keys.ts`, `editor.css` | Tables (row/cell patching, keys, toolbar), Tab and callout keys, editor styles |
| `src/editor/fidelity.test.ts`, `scripts/editor-fidelity.vault.test.ts` | Synthetic fidelity suite; local run against real vault copies |
| `src/editor/extensions.ts` | Node views, input and paste rules, slash menu, `[[` autocomplete, block-id decorations |
| `src/editor/views.tsx`, `SuggestionMenu.tsx`, `host.ts`, `HybridEditor.tsx` | React parts and the bridge to the app |
| `src/pdf/PdfViewer.tsx`, `AnnotationList.tsx`, `useAnnotationLayer.ts`, `geometry.ts` | Viewer, list, state with Undo, pure geometry |
| `src/graph/GraphView.tsx`, `graph.ts` | Canvas renderer and pure graph functions |
| `scripts/gen-fixtures.mjs` | Regenerates the browser-preview fixtures and sample PDF from the demo vault |
| `src/history/` | History: `diff.ts` (Myers line diff + word marks), `boardDiff.ts` (item-level board diff), `DiffView.tsx`, `HistoryPanel.tsx` (timeline, diff view, restore), `BoardHistory.tsx`, `store.ts`, `api.ts` |
| `src/comments/` | Comments: `anchor.ts` (re-anchoring, same as the core), `editorComments.ts` (highlights, ⌘⌥M), `CommentsPanel.tsx`, `store.ts` |
| `src/notepanel/` | The right column's Links · History · Comments · Tools switch |
| `src-tauri/src/core/history.rs`, `core/comments.rs`, `mcp/note_tools.rs`, `app_history.rs` | Snapshot store and retention, comment store and anchoring, MCP tools, desktop commands |

### How to check it

```bash
npm test                      # Markdown round trip, PDF geometry, graph, planner
cd src-tauri && cargo test    # includes core::knowledge tests (outline, embeds, graph, saving annotations)
npm run dev                   # http://localhost:1420/preview.html?screen=knowledge
```

The browser preview mocks the new commands too. In dev builds the editor instance is available as `window.__US_EDITOR__` for headless UI tests.

## Watch out for

- **Not yet like Notion:** inline database blocks without a separate database note, sharing, suggested edits and @mentions in comments, columns nested inside columns (the editor treats a column as one level). **Not yet like OneNote:** free text boxes anywhere on a page (use the Canvas tab), pen input on iPad, section groups as their own level (deeper folders show as `group › section`), transcription of recordings (there is no local speech model yet; nothing is sent to a cloud).
- **Recording needs the microphone permission.** The app bundle declares `NSMicrophoneUsageDescription` (`src-tauri/Info.plist`, merged by the Tauri CLI); macOS asks once. A signed, hardened build will additionally need the `com.apple.security.device.audio-input` entitlement. MediaRecorder exists in WebKit from macOS 14.1 / Safari 14.1; on older systems `/record` says so. While a recording runs, switching pages keeps recording; **Stop** is shown in the page that holds the recording.
- **Timestamps belong to the recording above them** (or the first one in the page). A `[00:03:12]` line without any recording in the page is plain text.
- **Moving a page out of a database's folder** makes it stop being a row of that database, as in any folder-based source.
- **Fold keys** follow an item through moves and edits in the editor; renaming a folded item in another editor unfolds it.
- **Templates are plain notes.** They appear in the page list under `templates/`; renaming a placeholder in a template only affects new pages.
- **Fidelity limits.** Symlinked notes are reported, not followed (the data-safety work decides whether to follow links inside the vault). Non-UTF-8 notes are read-only. Obsidian's *Detect all file extensions* setting is not read yet, so links to `.xlsx`, `.csv` or `.json` stay unresolved even when that setting is on. Links inside frontmatter properties (`up: "[[Note]]"`) are not indexed as links yet. A move keeps its id only when the content did not change in the same step; without that, the moved note gets the id of its new path. Templater scripts and commands other than `tp.file.title` and `tp.date.*` stay as written. Two files whose names differ only in Unicode form or case are treated as the same name (as on macOS). The ambiguity check makes `[[Name]]`-style references in agent calls fail where they used to guess; agents must pass a path from the error's candidates. Weekday and month names in Moment patterns are English.

- **No OCR yet.** Pen strokes are stored and drawn, but handwriting is not recognised. Type what a stroke says into its note; agents read that note exactly like OCR text (`ocr_text` stays reserved for the OCR pipeline). Apple Pencil works through pointer events, but nothing is tuned for pressure or palm rejection yet.
- **Highlights reach agents only through embedding notes.** If no note contains `![[assets/x.pdf]]`, the layer is still saved and readable via `get_pdf_highlights`, but no Markdown section is written. The right column says so.
- **Not modelled as rich blocks:** block HTML, footnotes and link definitions are kept as raw Markdown blocks. They are safe, just edited as source. Dataview-style live queries, foldable outliner lists and 150+ highlighted languages (lowlight's `common` set has 37) are still open from E1.1.
- **Equivalent Markdown spellings are kept.** Untouched blocks are written verbatim and an edited block keeps its spelling outside the edit (see *Editor byte fidelity*). New blocks are written in one canonical spelling (`-` bullets, `**bold**`, `#` headings, padded tables).
- **The graph** has no time-lapse mode yet (E1.2) and colours by kind and status, not by client. Use the client scope in the top bar to focus one client. Canvas drawing stays fast to a few thousand nodes; the initial layout is computed synchronously and capped at about 120 000 node-ticks.
- **Link autocomplete loads the whole node list** once per refresh (`list_nodes`, limit 10 000). For much larger vaults this should move to a search-backed query.
- **Bundle:** the Knowledge chunk (TipTap, KaTeX, lowlight) is about 1 MB and pdf.js another 0.5 MB plus its 1.3 MB worker; both load only when the screen or a PDF is opened. The CSP now allows `'wasm-unsafe-eval'` for pdf.js image decoders.

## Sources

- TipTap 3 documentation (React, node views, suggestion utility, Markdown extension and custom tokenizers): https://tiptap.dev/docs/editor/getting-started/overview, https://tiptap.dev/docs/editor/markdown
- ProseMirror guide (schema, decorations, input rules): https://prosemirror.net/docs/guide/
- marked.js extensions (custom block and inline tokenizers): https://marked.js.org/using_pro#extensions
- CommonMark 0.31 specification (emphasis and intraword underscores, escapes): https://spec.commonmark.org/0.31.2/
- Pandoc manual, `tex_math_dollars` (rule for inline `$…$`): https://pandoc.org/MANUAL.html#extension-tex_math_dollars
- Obsidian help: internal links, embeds, block references and callouts (syntax compatibility): https://help.obsidian.md/links, https://help.obsidian.md/callouts
- Obsidian help: properties, accepted file formats, core Templates plugin (`{{date}}`, `{{time}}`, `{{title}}`, Moment formats): https://help.obsidian.md/properties, https://help.obsidian.md/file-formats, https://help.obsidian.md/plugins/templates
- Templater documentation (`tp.date`, `tp.file` and command syntax): https://silentvoid13.github.io/Templater/
- Moment.js format tokens: https://momentjs.com/docs/#/displaying/format/
- YAML 1.2.2 specification (indentation without tabs, plain scalars, flow collections): https://yaml.org/spec/1.2.2/
- Unicode Standard Annex #15, normalization forms NFC and NFD: https://unicode.org/reports/tr15/
- SQLite application-defined SQL functions (`slate_key`): https://www.sqlite.org/appfunc.html
- KaTeX API: https://katex.org/docs/api
- PDF.js API and examples (`getDocument`, `TextLayer`, worker, CMaps, standard fonts, WASM): https://mozilla.github.io/pdf.js/api/, https://github.com/mozilla/pdf.js/tree/master/examples
- d3-force (simulation, link, many-body, collide): https://d3js.org/d3-force
- Tauri v2 asset protocol and `convertFileSrc`: https://v2.tauri.app/reference/javascript/api/namespacecore/#convertfilesrc
- Pandoc manual, fenced divs (`::: {.class}` syntax used for columns): https://pandoc.org/MANUAL.html#extension-fenced_divs
- Quarto, multi-column layout with `:::: {.columns}` / `::: {.column width="40%"}`: https://quarto.org/docs/presentations/revealjs/#multiple-columns
- MDN, MediaRecorder and `getUserMedia` (recording in the webview, `isTypeSupported`): https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder
- Tauri v2, macOS application bundle: `src-tauri/Info.plist` is merged into the generated Info.plist; entitlements apply when signing: https://v2.tauri.app/distribute/macos-application-bundle/
- Notion help, columns and synced layouts (reference for the feature): https://www.notion.com/help/columns-headings-and-dividers
- Microsoft support, OneNote audio notes and playback from a point in the notes: https://support.microsoft.com/office/record-audio-or-video-notes-b90fa4a2-253b-47ec-99bd-c9b368268465
- Workflowy and Logseq outliner keys (fold, indent, move) as the model for the outline keys; Logseq stores `collapsed:: true` in the file, which we chose not to do: https://docs.logseq.com/
- W3C Web Annotation Data Model, `TextQuoteSelector` (exact, prefix, suffix) and `TextPositionSelector`: https://www.w3.org/TR/annotation-model/#text-quote-selector
- Hypothesis, "Fuzzy anchoring" (how quote + context selectors are re-attached after edits): https://web.hypothes.is/blog/fuzzy-anchoring/
- Myers, "An O(ND) Difference Algorithm and Its Variations" (1986), used for line and word diffs: http://www.xmailserver.org/diff2.pdf
- Obsidian help, File recovery (snapshot interval and retention as the reference point): https://obsidian.md/help/plugins/file-recovery
- Notion help, comments (inline comments on selected text, resolve): https://www.notion.com/help/comments-mentions-and-reminders ; page history retention per plan from `docs/research/notion.md`
- Git documentation, `git log --follow` and `git show <rev>:<path>`: https://git-scm.com/docs/git-log , https://git-scm.com/docs/git-show
- The teardowns in `docs/research/obsidian.md`, `notion.md` and `onenote.md` (history and comment features of those products).
- No studies or YouTube videos were used.

## Opening decisions from the workshop

### Before

Opening a workshop decision could mount the outline effect while the TipTap view was detached during a React StrictMode remount. The decision file existed, but its contents could fail to appear.

### Now

The outline binds its scroll listener when the editor view mounts and releases the listener on cleanup. The decision opens in Knowledge and each source link focuses its original board sticky.

```mermaid
flowchart LR
    Decision[Workshop decision] --> Knowledge[Knowledge editor]
    Knowledge --> Mount[Bind outline to mounted view]
    Knowledge --> Link[Select a source link]
    Link --> Sticky[Focus original board sticky]
```

### Watch out for

The large-note measurement used a synthetic 5,000-line, 461,886-byte note in the production WebKit preview. The longest frame during each of three warm reopens was 213, 187 and 252 ms. A synchronous single-character TipTap edit took 8, 5 and 4 ms. These numbers measure the editor UI, separately from the indexed note-switch benchmark.

### Sources

[Editor outline lifecycle](../src/editor/HybridEditor.tsx), [synthetic vault generator](../scripts/bench/gen_vault.py) and [workshop acceptance](canvas.md#guided-approval-workshop). No external sources were used.
