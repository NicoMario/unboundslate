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
        graph["GraphView<br/>d3-force on canvas"]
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
    graph --> kg
```

### Hybrid editor

Open any note on **Knowledge → Pages**. The page is the editor; **Markdown** shows the raw file.

| You type | You get | Stored as |
| --- | --- | --- |
| `/` | Block menu: text, headings, lists, task list, quote, callout, code, divider, table, math block, inline math, link, embed | Plain Markdown |
| `[[` | Note search across the whole vault (title, path), plus "Link to …" for pages that do not exist yet | `[[Title]]` |
| `[[Note#` | The note's headings and block ids | `[[Note#Heading]]`, `[[Note#^block-id]]` |
| `![[` | Same search, inserted as a live transclusion: note, section, block, image or PDF | `![[Note#^block-id]]` |
| `$x^2$` | Inline KaTeX | `$x^2$` |
| `$$` + space on an empty line | Math block (click to edit, ⌘⏎ to finish) | `$$ … $$` |
| `> [!note] Title` (or `/callout`) | Callout; click the kind to cycle note → info → tip → warning … | `> [!note] Title` |
| `text ^my-id` | Block id, shown dimmed | unchanged |

Frontmatter never enters the editor; it is split off and put back unchanged. A body that opens with `# <title>` uses that heading as the page title. Changes save 800 ms after the last keystroke (or with ⌘S) through `save_node_raw`, which rejects invalid YAML before anything is written. If the file changes on disk (an agent, the watcher, the Markdown tab) and there are no unsaved edits, the editor reloads it.

**Round trip.** The stock TipTap serializer escapes every `[`, `_` and `&`, so a vault file would change on its first save. `src/editor/schema.ts` adds one node per vault syntax (wikiLink, embed, callout, mathInline, mathBlock, rawBlock) and replaces the text encoder with one that escapes only what would parse differently. Tables, block HTML and link definitions become `rawBlock`s: they are kept verbatim and edited as source. `src/editor/markdown.test.ts` checks that parse → serialize reproduces every demo-vault note and 22 syntax samples byte for byte. The Rust highlight generator now writes `*Note:*` instead of `_Note:_`, so generated blocks match the editor's output exactly.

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
    R->>R: validate ids, pages, rects; sort by page and position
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
| `database_row(note)` | `core/database.rs` | The database a page is a row of, with schema and computed values (MCP `get_page_state`). |

### Files

| Path | What |
| --- | --- |
| `src/editor/schema.ts` | Nodes, Markdown tokenizers and renderers, text encoder, frontmatter split |
| `src/editor/extensions.ts` | Node views, input and paste rules, slash menu, `[[` autocomplete, block-id decorations |
| `src/editor/views.tsx`, `SuggestionMenu.tsx`, `host.ts`, `HybridEditor.tsx` | React parts and the bridge to the app |
| `src/pdf/PdfViewer.tsx`, `AnnotationList.tsx`, `useAnnotationLayer.ts`, `geometry.ts` | Viewer, list, state with Undo, pure geometry |
| `src/graph/GraphView.tsx`, `graph.ts` | Canvas renderer and pure graph functions |
| `scripts/gen-fixtures.mjs` | Regenerates the browser-preview fixtures and sample PDF from the demo vault |

### How to check it

```bash
npm test                      # Markdown round trip, PDF geometry, graph, planner
cd src-tauri && cargo test    # includes core::knowledge tests (outline, embeds, graph, saving annotations)
npm run dev                   # http://localhost:1420/preview.html?screen=knowledge
```

The browser preview mocks the new commands too. In dev builds the editor instance is available as `window.__US_EDITOR__` for headless UI tests.

## Watch out for

- **Not yet like Notion:** inline database blocks without a separate database note, comments, page history and sharing, columns nested inside columns (the editor treats a column as one level). **Not yet like OneNote:** free text boxes anywhere on a page (use the Canvas tab), pen input on iPad, section groups as their own level (deeper folders show as `group › section`), transcription of recordings (there is no local speech model yet; nothing is sent to a cloud).
- **Recording needs the microphone permission.** The app bundle declares `NSMicrophoneUsageDescription` (`src-tauri/Info.plist`, merged by the Tauri CLI); macOS asks once. A signed, hardened build will additionally need the `com.apple.security.device.audio-input` entitlement. MediaRecorder exists in WebKit from macOS 14.1 / Safari 14.1; on older systems `/record` says so. While a recording runs, switching pages keeps recording; **Stop** is shown in the page that holds the recording.
- **Timestamps belong to the recording above them** (or the first one in the page). A `[00:03:12]` line without any recording in the page is plain text.
- **Moving a page out of a database's folder** makes it stop being a row of that database, as in any folder-based source.
- **Fold keys** follow an item through moves and edits in the editor; renaming a folded item in another editor unfolds it.
- **Templates are plain notes.** They appear in the page list under `templates/`; renaming a placeholder in a template only affects new pages.

- **No OCR yet.** Pen strokes are stored and drawn, but handwriting is not recognised. Type what a stroke says into its note; agents read that note exactly like OCR text (`ocr_text` stays reserved for the OCR pipeline). Apple Pencil works through pointer events, but nothing is tuned for pressure or palm rejection yet.
- **Highlights reach agents only through embedding notes.** If no note contains `![[assets/x.pdf]]`, the layer is still saved and readable via `get_pdf_highlights`, but no Markdown section is written. The right column says so.
- **Not modelled as rich blocks:** tables, HTML, footnotes and link definitions are kept as raw Markdown blocks. They are safe, just edited as source. Dataview-style live queries, foldable outliner lists and 150+ highlighted languages (lowlight's `common` set has 37) are still open from E1.1.
- **Equivalent Markdown spellings are normalised on the first edit of a note:** `*` list markers become `-`, `__bold__` / `_it_` become `**bold**` / `*it*`, `1)` becomes `1.`, `* * *` becomes `---`, setext headings become `#` headings and inline `<b>` becomes `**`. The meaning never changes, and opening a note never writes it; only an actual edit saves.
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
- No studies or YouTube videos were used.
