# Canvas: interactive infinite canvas, Mural parity and boards agents can read (Phases 4 and 6)

## Before

Since Phase 1 every `.canvas.json` board (JSON Canvas 1.0 plus stickies, shapes, live node cards and votes) has been compiled into a semantic topology and a Mermaid flowchart that agents read over MCP. The Canvas screen of Phase 2 only rendered that Mermaid diagram next to the "What agents read" column. Boards could not be edited in the app, and a note could not be turned into a board or the reverse. The specification (Epic 2) asks for an endless whiteboard with stickies, frames, labelled connectors with magnetic anchors, architecture shapes, live cards, mindmap shortcuts, facilitation tools (frames as slides, timer, voting, private mode), a Doc ↔ Canvas toggle on the same data, and 60 FPS with 3 000+ elements.

**Before Phase 6** (end of Phase 4) the board had stickies, text, frames, five architecture shapes, ink and live cards. It lacked a shape library for process charts, tables, icons, images, templates, free lines, line widths and dash styles, connector routing, alignment guides and copy and paste. Agents got a graph and Mermaid, but no description that keeps the layout, tables or the order of a process. Mural itself exports boards only as PDF, PNG or HTML, where the relations between items are lost.

**Before Phase 6d** the board still lacked what makes Mural and Miro feel collaborative and finished: comments and reactions on items, rotating items, grouping without a frame, a minimap, export as image or PDF, automatic sticky authors, alignment tools and a shortcut overview. Stickies carried an `author` field, but nothing filled it.

## Now

### Phase 6: working like Mural

| Feature | How |
| --- | --- |
| **Object library** (R) | Search 21 silhouettes, paper formats and workshop materials in English or German. Place six editable assemblies or one of three complete walls. Click to arm and place, or drag from the library. The shape kind carries its meaning into the Rust topology. See [Canvas materials](canvas-stage.md#object-library-and-workshop-walls). |
| **Process charts that snap** | Drag a side dot of an item onto another item: the connector snaps to the nearest side (the target and the anchor light up). **Click** a side dot instead and the next step appears beside it, connected and ready for typing. A decision creates a rectangular process step. If something is already there, it moves on to the next free spot. Connectors follow when items move. |
| **Connectors** | Select a connector to set its route (**curved, straight, elbow** with right angles), width, line style (solid, dashed, dotted), colour and arrowheads at either end. Double-click to label it. Templates for processes use elbow routes. |
| **Lines and arrows** (L) | Drag a free line or arrow (Shift snaps to 45°). From one item to another it becomes a real connector. Free lines keep their own ends: drag an end onto an item and it snaps to its side, and agents then read the line as a connection between the two. |
| **Style** | A bar above the selection holds the controls that apply to it: colour, fill (none, tint, solid; frames as coloured areas), stroke width (1, 2, 4, 6), stroke style, text size (S M L XL), bold, alignment, shape, arrowheads, layer order (front, back, ⌘] / ⌘[) and lock (⌘L). |
| **Tables** (B) | A hairline grid whose first row is the header. Double-click to edit; Tab moves to the next cell and selects its text. The style bar adds and removes rows and columns. Tab-separated text pasted on the board (from Excel, Numbers or Sheets) becomes a table. |
| **Icons** (Icons ▾, I) | 194 icons (lucide, bundled), searchable, with a caption, colour and stroke width. |
| **Images** | Use the Image tool, paste (⌘V) or drop files from Finder. Images are copied into `assets/` and their text is recognized and indexed, so a photo of a whiteboard becomes searchable. |
| **Templates** (Dock → Templates) | 25 templates with purpose, duration, group size and a facilitation script; see "Templates, layout and AI actions (v4)" below. A template is placed in free space next to the board and the view moves to it. Its frames carry the template name for agents. |
| **Pen** (P) | Colour, width (1, 2, 4, 8) and solid or dashed. |
| **Smart guides** | While moving, edges and centres snap to items nearby and an Amber line shows the alignment (⌥ turns it off). |
| **Clipboard** | ⌘C / ⌘X / ⌘V copy items with the connectors between them, and paste lands at the pointer. Other apps receive the text of the items. Pasted text becomes stickies, one per paragraph. |
| **Hand tool** (H) | Drag to pan, as with Space. |

### Phase 6d: comments, reactions, rotation, groups, minimap, export

| Feature | How |
| --- | --- |
| **Comments** (C) | Press **C** (or **Comment** in the style bar) and click an item, a connector or empty board: a composer opens there (⏎ posts, ⇧⏎ new line). Threads show as a small numbered pin at the item's top-right corner. **Comments** in the toolbar opens the panel: every open thread with its item, author and time, **Reply**, **Resolve** / **Reopen**, **Delete** and **Show resolved**. Clicking a thread or a pin moves the view to its item and selects it. Deleting an item deletes its threads. |
| **Reactions** | Four monochrome glyphs in the style bar: **+1** (agree), **✓** (done / yes), **?** (question), **!** (important). Each person reacts once per glyph; clicking again takes it back. Counts show under the item and can be toggled there too. |
| **Rotation** | Drag the round handle above a selected item; **⇧** snaps to 15°. Connectors leave and enter along the turned sides, resizing keeps the top-left corner in place, and the style bar shows the angle (click it to reset). |
| **Groups** (⌘G / ⇧⌘G) | Groups items without a frame. A click selects the whole group (dashed outline), a second click picks one member. Groups move, copy and align as one; copies form their own group. |
| **Align and distribute** | With two or more items selected the style bar aligns left, centre, right, top, middle or bottom; with three or more it distributes horizontally or vertically with equal gaps. |
| **Duplicate** | ⌥-drag moves a copy (connectors among the copies come along); ⌘D still works. |
| **Minimap** (M) | Bottom right: the whole board with the viewport outlined in Signal. Click or drag to move the view. **Map** in the zoom control hides it. |
| **Zoom control** | Bottom right: Map, −, zoom (click fits, **0**), +, and **?** for the shortcut overview. **⇧2** zooms to the selection. |
| **Shortcuts** (?) | A hairline grid of all canvas shortcuts. |
| **Export ▾** | **PNG** (2×), **SVG**, **PDF** (one page per frame in presenting order, or the selection on one page), **Markdown** (exactly what agents read) and **JSON Canvas** (the board file). PNG, SVG and PDF can cover the whole board or the selection. The desktop app saves through the system save dialog; the browser preview downloads the file. |
| **Import Mermaid / Export ▾ → Mermaid** | In the desktop app, paste Mermaid or open a text file to add editable nodes, frames and connectors to a writable UnboundSlate board. Export writes the whole current diagram as a standalone `.mmd` file. |
| **Authors** | New stickies carry your name. It comes from the app settings (`display_name` in `config.json`, outside the vault) and defaults to the full name of the macOS user. Change it in the Comments panel ("As …"). Comments and reactions use the same name. |
| **Tags** | A selected sticky shows a tag field in the style bar (`#risk #erp`); tags appear on the sticky and reach agents. |
| **Facilitate ▾** | Present, Vote, Private mode and the Timer moved into one menu; what is running (Voting, Private, the countdown, Reveal N) stays visible in the toolbar. |

```mermaid
flowchart LR
    subgraph board[".canvas.json (JSON Canvas 1.0 + extensions)"]
        c["comments: threads with target, author, at, text, resolved, replies"]
        n["node: reactions · rotation · group · author · tags"]
    end
    ui["BoardEditor<br/>pins · panel · style bar · handles"] --> board
    agent["edit_canvas ops<br/>comment · resolve_comment · react<br/>group · ungroup · rotate"] --> board
    board --> topo["canvas.rs + canvas_mural.rs<br/>topology: groups, comments,<br/>per node rotation, group, reactions"]
    topo --> md["Markdown: item suffixes,<br/>## Groups, ## Comments"]
    ui --> svg["exportSvg.ts<br/>board → SVG"]
    svg --> png["PNG (webview canvas)"]
    svg --> pdf["export_board_pdf<br/>svg2pdf → vector PDF"]
```

**Mermaid flowchart exchange.** Choose **Import Mermaid**, then paste a flowchart (raw or in a single Mermaid code fence) or choose its file. Import places it beside existing items as one undoable edit and fits the new diagram in view. It supports `flowchart` and `graph`, classic node shapes, nested subgraphs, and labelled connectors. The import limit is 1 MiB or 4,000 nodes and groups. Unsupported statements report their line before the board changes. An exported diagram keeps labels, groups and connector endpoints. Canvas shapes outside the supported set become rectangles. Import computes new positions. Use JSON Canvas to preserve exact geometry and board-specific data. See the [Mermaid flowchart syntax](https://mermaid.js.org/syntax/flowchart.html).

**How export works.** `exportSvg.ts` draws the board from the data (not from the DOM): frames, stickies, text, shapes, tables, icons (lucide, rendered once off-screen), lines, ink, live cards, images (inlined as data URLs), connectors with labels and arrowheads, rotation and reactions. SVG does not wrap text, so lines are broken with the app font's measurements. PNG rasterises that SVG on a canvas with Geist embedded; the SVG file embeds Geist too. The PDF is vector: Rust turns one SVG per frame into pages with [svg2pdf](https://github.com/typst/svg2pdf) (MIT / Apache-2.0), using system fonts. The preview has no Rust side and writes a raster PDF (one JPEG per page) instead.

### What agents read: the board in words

**Board description.** `get_canvas_topology` now returns a Markdown description next to the graph and Mermaid (format `markdown`, resource `slate://canvas/{id}/markdown`, the **Described** tab in the right column, **Copy for an AI**). It contains:

- **Frames** with their position on the board (top left, centre, ...) and their template.
- **Items** in reading order: kind, colour, votes, tags and author. Shapes are named by their process role ("Decision: Paid?"), icons by name, images by file, and live cards by the current title of their note.
- **Tables** as Markdown tables.
- **Process flows** following the arrows from each start: numbered steps, branches with their labels ("“yes” → Ship"), and loops ("continues at ..."). Dashed links and arrows into data stores count as data access, not steps.
- **Every connection** with its label and style (dashed, thick), including free arrows drawn from one item to another.

**Graph and Mermaid.**

- The JSON topology carries per item its shape and role, icon, table cells and position (`bounds`).
- Edges carry their style and whether they were drawn as a free line.
- Mermaid uses the matching flowchart shapes: stadium for start/end, rhombus for decisions, cylinder for databases, parallelogram for input/output, hexagon, trapezoid, and dashed (`-.->`) and thick (`==>`) arrows.

**Agents draw too.** `edit_canvas` accepts the new item types (table with `cells`, icon, image, every shape) and a `style` on items and connectors.

**Comments, reactions, rotation and groups (Phase 6d).** The topology carries `groups` (id, label "Group of 3 items: …", members) and `comments` (threads with target, target label, author, time, text, resolved, replies), and per item `rotation`, `group`, `reactions` (counts) and `comments` (messages). The Markdown description adds to each item line `(rotated 15°)`, `[reactions: +1 ×2 (Alex, Ana), ? ×1]` and `— 2 comments`, and closes with `## Groups` and `## Comments` (open threads first, replies indented, resolved ones marked). `edit_canvas` takes the ops `comment` (`target` or none for the board, `text`, `author`, `reply_to`), `resolve_comment`, `react` (`+1`, `check`, `question`, `important`; `remove`), `group` (`targets`), `ungroup` and `rotate` (`degrees`). `get_schema` lists all of it under `canvas.mural`.

Stored format (open JSON Canvas extensions, unknown to other tools but kept):

```json
{
  "nodes": [
    {"id": "s1", "type": "sticky", "text": "Fast deploys", "x": 0, "y": 0, "width": 208, "height": 144,
     "author": "Alex", "tags": ["devops"], "rotation": -15, "group": "group-1",
     "reactions": {"+1": ["Alex", "Ana"], "question": ["Ben"]}}
  ],
  "comments": [
    {"id": "comment-1", "target": "s1", "author": "Alex", "at": "2026-11-25T09:40:00", "text": "Can we measure this?",
     "replies": [{"id": "reply-1", "author": "Ana", "at": "2026-11-25T09:45:00", "text": "Yes, DORA metrics."}]},
    {"id": "comment-2", "x": 400, "y": 900, "author": "Ben", "at": "2026-11-25T10:00:00", "text": "Board looks good", "resolved": true}
  ]
}
```


```mermaid
flowchart LR
    subgraph ui["Canvas screen"]
        ed["BoardEditor<br/>pan · zoom · select · move · resize<br/>connect · mindmap · undo"]
        side["What agents read<br/>areas · elements · flows<br/>frames · votes · Mermaid"]
    end
    subgraph rust["Rust core"]
        save["save_board<br/>validate + write + re-index"]
        topo["canvas.rs<br/>topology + Mermaid"]
        bridge["board.rs<br/>doc_board · card_to_doc"]
    end
    file[(".canvas.json")]
    note[(".md note")]
    agents["Agents (MCP)<br/>get_canvas_topology"]
    ed -- "debounced 500 ms" --> save --> file
    save --> topo --> side
    topo --> agents
    bridge --> file & note
```

### Working on a board

| Do | How |
| --- | --- |
| Create | Tools **Sticky (S)**, **Text (T)**, **Frame (F)**, **Shape (R)** (box, database, decision, actor, service), **Pen (P)** for ink, **Card (K)** for a live task or note; click to place. Double-click empty space for a sticky. |
| Edit text | Double-click a node; ⌘⏎ or Esc finishes. Frames: double-click the label. |
| Move, resize | Drag (frames carry what sits inside them), drag the corner; arrows nudge by 8 px (⇧ 32 px). Everything snaps to an 8 px grid. |
| Connect | Select a node and drag one of its four side dots onto another node; the arrow docks to the side nearest the pointer. Release on empty space to create a connected sticky. Double-click a connector to label it (`Webhook JSON`), select and ⌫ to delete. Moving nodes keeps their connector ports. |
| Mindmap | **Tab** adds a child to the right, **⏎** a sibling below (connected to the same parent); both open for typing. |
| Select | Click, ⇧-click, drag a box on empty space, ⌘A. ⌘D duplicates (with connectors among the copies), ⌫ deletes. |
| Navigate | Two-finger scroll pans, pinch or ⌘-scroll zooms at the pointer, Space-drag pans, **0** fits, + / − zoom. The Frames list on the right jumps to a frame. |
| Undo | ⌘Z / ⇧⌘Z: the canvas keeps its own history of 100 steps. |
| Colour | With stickies, shapes, frames or ink selected, the swatches in the toolbar set the JSON Canvas colour presets 1–6. |

Every change is saved 500 ms later through `save_board`, which validates ids, connector ends, positions and sizes before writing. The topology on the right ("What agents read") is recomputed with each save. Changes made by an agent or in another editor are taken over when there are no unsaved local edits.

### Facilitation

Present, timer, voting sessions, private mode, laser, celebrate, floating reactions and the presenter view: see [Facilitation v4](#facilitation-v4) at the end of this file.

### Doc ↔ Canvas

```mermaid
sequenceDiagram
    participant U as User
    participant K as Knowledge
    participant R as board.rs
    participant C as Canvas
    U->>K: Open as canvas
    K->>R: doc_board(note)
    R->>R: one frame per section (## or ###), each with a live file card (subpath #Heading)
    R-->>C: board (created once, linked both ways: note `canvas:`, board `doc:`)
    U->>C: write a sticky in the "Hosting" frame, Add to document
    C->>R: card_to_doc(board, card)
    R->>R: append "text ^card-id" to the Hosting section of the note
    R->>R: turn the card into a live block card (subpath #^card-id)
```

- **Doc → Canvas:** "Open as canvas" on a note opens its board. The first time it is created next to the note; afterwards, sections added to the note appear as new frames the next time. The cards show the current text of their section, so edits in the editor show up on the board.
- **Canvas → Doc:** select a sticky, text or shape on a board that mirrors a note and press **Add to document**. The text becomes a paragraph with a block id in the section named by the frame the card sits in (or at the end), and the card becomes a live reference to that block. Undo restores the board; the paragraph stays in the note.
- **Document** in the board header jumps back to the note.

### New Rust commands

| Command | Purpose |
| --- | --- |
| `get_board(reference)` | The board as written on disk, its topology and its linked note |
| `save_board(path, canvas)` | Validate, write, re-index; returns the fresh topology |
| `create_board(title, client?)` | New board in `clients/<client>/` or `boards/` |
| `doc_board(note)` | Doc → Canvas |
| `card_to_doc(path, node_id)` | Canvas → Doc |
| `get_display_name()` / `set_display_name(name)` | The name on stickies, comments and reactions (app config, default: macOS full name) |
| `write_export_file(path, data, base64)` | Writes an export to the path chosen in the save dialog |
| `export_board_pdf(path, pages)` | SVG pages → one vector PDF (svg2pdf) |

The JSON Canvas `subpath` field of file nodes is now typed (`#Heading`, `#^block-id`), and its label reads `Note › Heading`.

### Performance

Superseded by the rendering engine v4 (below, and [performance.md § Board rendering](performance.md#board-rendering)); the numbers here are history. The board rendered only what is in view (plus a margin), connectors are recomputed only when the board, the selection or the zoom changes, and below 35 % zoom with more than 400 visible nodes the nodes are drawn as plain blocks. Measured in the WebKit preview with a synthetic board of 3 000 nodes and 2 950 connectors (`preview.html?screen=canvas&bigboard=3000`): panning averages 17.3 ms per frame with 1 972 nodes visible at 10 % zoom and 16.7 ms at 400 %, i.e. about 60 FPS.

After Phase 6d (minimap, rotation, reaction badges and comment pins in place), the same measurement gives 17.1–17.8 ms per frame (p95 21–23 ms) with 1 904 nodes visible at 10 % zoom and 16.7 ms (p95 19 ms) at 400 %: still about 60 FPS. The minimap redraws its canvas only when items change; panning moves just the viewport outline.

The Mermaid renderer (about 4 MB) is gone from the app; the Mermaid text stays in the right column and on MCP.

## Watch out for

- **Still missing compared to Mural:** live collaboration with several people, cursors and Follow-me (needs the CRDT sync of Phase 8), @mentions and notifications in comments, a free emoji picker (on purpose: four monochrome reactions), rotating several items at once, nested groups, and an icon set beyond the 194 bundled icons. These are listed in [parity.md](parity.md).
- **Comments are stored in the board file.** Everyone who can read the vault (and every agent) reads them. Resolved threads stay in the file until deleted. Agents' comments default to the author "Agent".
- **Export fidelity:** the export is drawn from the data, so it is close to but not pixel-identical with the screen: Markdown in text items is flattened to plain text, live cards show their title only, file cards their name, and the PDF uses the system sans-serif (Helvetica Neue) instead of Geist. Comment pins are not exported. Very large boards are scaled down to stay within 8 192 px (PNG) and 14 400 pt (PDF page).
- **Groups vs. frames:** a group has no name and no area; agents read it as "Group of N items". Use a frame when the area itself means something.
- **Pasted images land in `assets/`;** deleting the image on the board does not delete the file.
- **Free lines are connections only for agents.** They do not follow when items move; use a connector (drag from a side dot) for links that should stay attached.

- **One person per board.** There is no live multi-user editing, so Follow-me mode and anonymous voting across people are not built; votes and private stickies are stored in the file and work when people take turns or sync the vault. Real-time collaboration needs the CRDT sync of the specification.
- **Not yet:** no web previews for links, ink is a simple stroke without pressure, and no image or PDF page cards.
- **Card → document** works for stickies, text and shapes on boards made with "Open as canvas" (they carry the `doc` link). Undo of that step restores the board but leaves the paragraph in the note.
- **Large boards:** the 60 FPS figure is for panning; selecting and dragging hundreds of nodes at once re-renders them and is slower.
- **Canvas undo is separate** from the app-wide ⌘Z (tasks, documents) and lives only while the board is open.

## Sources

- JSON Canvas 1.0 specification (nodes, `subpath`, edges, sides, ends, colour presets): https://jsoncanvas.org/spec/1.0/
- Bézier curves for connectors (cubic curve point at t = 0.5): https://en.wikipedia.org/wiki/B%C3%A9zier_curve#Cubic_B%C3%A9zier_curves
- Level of detail and view culling as used in canvas editors, e.g. tldraw's culling of off-screen shapes: https://tldraw.dev/docs/editor
- Mural facilitation features as the reference for timer, voting, private mode and outline/presentation: https://support.mural.co/en/collections/2575355-facilitation-features
- Flowchart symbol meanings (ISO 5807 conventions: terminator, process, decision, data, document, predefined process, preparation, manual operation): https://en.wikipedia.org/wiki/Flowchart#Common_symbols
- Mermaid flowchart node shapes and link styles: https://mermaid.js.org/syntax/flowchart.html
- Lucide icons (ISC licence): https://lucide.dev/
- svg2pdf (SVG to PDF, MIT / Apache-2.0), used for the vector PDF export: https://github.com/typst/svg2pdf and its `to_chunk` example for embedding several SVGs in one PDF: https://docs.rs/svg2pdf/0.12.0/svg2pdf/fn.to_chunk.html
- PDF 1.4 file structure (objects, xref table, DCTDecode images) for the preview's raster PDF: https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/pdfreference1.4.pdf
- Mural help centre as the reference for comments, reactions and grouping: https://support.mural.co/ (the individual articles were not re-read in this phase; the behaviour follows Mural and Miro as commonly used)
- Rotation about the centre (2D rotation matrix): https://en.wikipedia.org/wiki/Rotation_matrix
- That Mural exports boards only as PDF or HTML, losing relations, is the user's own experience; it was not checked against Mural's documentation.
- No studies or YouTube videos were used.

## Facilitation v4

Workstream C1-facilitation (26 Nov 2026): the board as a facilitator's tool for a client workshop run full screen on a big board. Code: `src/board/facilitation/` (owned by this workstream; `BoardEditor.tsx` only calls one hook, marked `// --- facilitation ---`), Rust: `src-tauri/src/core/canvas_facilitation.rs`.

### Before

Facilitation lived inside `BoardEditor.tsx` as four switches: **Present** walked the frames in reading order and jumped to each one (no animation, no notes, no custom order); the **Timer** had 3/5/10/15 minutes and a toast at the end (no pause, no added minutes, no sound); **Vote** turned clicks on stickies into `votes` on the node (no topic, no limit per person, not anonymous, no session, no results page); **Private** hid new stickies and revealed them at once (authors always shown). There was no laser, no celebration, no floating reactions and no presenter view. That was enough to try the ideas alone, but a facilitator in front of a client could not plan the session, keep notes off the big screen or run a fair vote. The Mural teardown ([research/mural.md](research/mural.md), sections 2C and 6) listed these as the gaps.

### Now

**The workflow of a 60-minute workshop** is the order of the **Facilitate ▾** menu (top right of the board):

| Section | Controls | Keys |
| --- | --- | --- |
| Before the session | **Outline** (order, notes, hidden steps), **Presenter view** (second window) | ⌥O, ⌥P |
| Open and frame · 0–10 min | **Present** full screen from the current step; **Timer** 3 · 5 · 10 · 15 or custom minutes | ⌘⏎; ⌥T (5 min, then pause / resume), ⇧⌥T stop, ⌥1 / ⌥5 add |
| Diverge · 10–30 min | **Private mode**; **Reveal N** with or without authors | ⌥H; ⌥R / ⇧⌥R |
| Converge · 30–50 min | **Vote…** (or **End vote**), **Results** of the last vote | ⌥V, ⌥N next voter |
| Close · 50–60 min | **Celebrate** | ⌥C |
| Any time | **Laser**, **Reactions** +1 ✓ ? !, end chime on/off, focus sound on/off | hold Q (and L while presenting), 1–4 |

All keys are in the shortcut overview (**?**, new column "Facilitate"). None replaces an existing key: ⌥-letters and ⌘⏎ were free, Q and the digits 1–4 had no binding (0 still fits the board, ⇧2 still zooms to the selection).

**Presenting with an outline.** Every frame is a step. The **Outline** panel lists the steps with their number (`01`), label and an eye: drag a row to reorder (or ⌥↑ / ⌥↓ on a row), click the eye to hide a step until it is revealed, select a row to write **facilitator notes**. ⌘⏎ goes full screen (the stage of `stage.ts`) and starts at the selected frame or the outline's current row. ← → / Space / Page keys move between steps, Home / End jump, Esc ends and restores the previous stage state. The camera flies between frames with an ease-in-out curve in **520 ms**, interpolating the zoom in log space and dipping out a little across long distances, so the room never sees a jump. The bar at the bottom shows the step label and `02 / 05` in fixed-width cells, fades when the pointer rests, and a one-pixel progress line runs along the bottom edge. A **hidden step** is covered by the plain stage with "Hidden until revealed"; on stage the first → reveals it, the next → moves on. With the outline open while presenting, the frame is fitted beside it.

**Timer.** A quiet strip at the top left of the stage (beside the outline when it is open): pause / resume, `04:12` in Geist Mono with tabular figures, +1, +5, stop, and a one-pixel progress line. The last 30 seconds turn Amber. At zero a gentle two-note bell (G5 → C5, sine partials with a long decay) is synthesised with WebAudio and "Time is up" stays for 8 seconds. An optional **focus sound** (filtered brown noise under a quiet, slowly breathing open fifth) plays while the timer runs; it is off by default and never starts by itself. No audio files are shipped.

**Voting sessions.** **Vote…** opens a dialog with the topic, votes per person (− 3 +), where (**whole board** or the **selected frames**), what (**stickies only** or any item) and **anonymous** or **named**; ⏎ starts. While it runs, a click on an eligible item adds one of your votes (several on one item are allowed), ⌥-click or ⇧-click takes one back, the scope frames carry a Signal outline and your votes show as dots on the items. The strip shows `2 of 3 left`, the votes cast and the voters. **Next voter** (⌥N) hands the laptop on to the next person with a fresh allowance, so a room can vote on one Mac. **End vote** freezes the results and opens the **results panel**: votes, voters and items as telemetry, the ranking with a bar and count per item, **Select top N** (selects them and flies there), **Add results to board** (a text item with the Markdown, which agents read), **Copy Markdown**, **Delete vote** and earlier votes. While an anonymous vote runs, the counts stay closed so nobody follows the crowd.

**Private mode** hides new stickies until revealed; the cluster shows **Reveal N** with the count. Reveal **with authors** keeps the names; **without authors** removes the author from those stickies (the file is shared, so anonymity has to be real).

**Laser, celebrate, reactions.** Hold **Q** (or **L** while presenting; or switch it on in the menu) and the pointer becomes a red dot with a trail that fades in 0.65 s, drawn on a canvas above the board (no glow; colour token `--laser` in both themes). **Celebrate** drops paper confetti in the six sticky colours (squares, triangles and discs that flip like paper while they flutter down, 3.2 s). Keys **1–4** float the reactions +1, ✓, ?, ! up the screen in a hairline square. With *reduce motion* the laser has no trail, the confetti appears still and fades, reactions fade without rising, and the camera cuts instead of flying.

**Presenter view.** ⌥P opens a second window (`presenter.html`, Tauri window `presenter`) for the laptop screen while the board window shows the calm stage on the big screen: the step number and label large, the facilitator notes, the next step, the timer with its controls, the vote and private-mode status, the outline (click to jump), Previous / Next (→ also works) and Present / Stop. It has no board of its own: it sends commands and receives the state.

```mermaid
flowchart LR
    subgraph win1["Board window (big screen)"]
        ed["BoardEditor<br/>// --- facilitation --- hook"]
        hook["useBoardFacilitation<br/>outline · present · camera<br/>votes · private · effects"]
        timer["timer.ts (zustand)<br/>endsAt / paused"]
        audio["audio.ts<br/>WebAudio chime + focus sound"]
        ed --> hook --> timer --> audio
    end
    subgraph win2["Presenter window (laptop)"]
        pres["Presenter.tsx<br/>notes · next · timer · outline"]
    end
    bus(("session.ts bus<br/>Tauri events + BroadcastChannel"))
    hook -- "state" --> bus --> pres
    pres -- "command: next, goto, timer…" --> bus --> hook
    future["later: multi-user layer<br/>summon · follow · votes from devices"] -. "same messages" .- bus
    hook -- "commit (undo, save_board)" --> file[(".canvas.json<br/>outline · votingSessions")]
    file --> rust["canvas_facilitation.rs<br/>topology.outline / voting_sessions"] --> md["Markdown<br/>## Outline · ## Voting sessions"] --> agents["Agents (MCP)"]
```

```mermaid
sequenceDiagram
    participant F as Facilitator
    participant B as Board window
    participant P as Presenter view
    F->>B: ⌥O outline: reorder, notes, hide "Themes"
    F->>B: ⌥P presenter view
    B-->>P: state (steps, notes, timer)
    F->>B: ⌘⏎ present
    B->>B: stage full screen, fly to step 01 (520 ms)
    F->>P: Next →
    P-->>B: command next
    B->>B: fly to 02, P shows its notes
    F->>B: ⌥H private, timer 10 min
    F->>B: ⇧⌥R reveal without authors
    F->>B: ⌥V vote: 3 per person, frame "Ideas", anonymous
    B->>B: clicks → votes[item][voter], Next voter
    F->>B: End vote → results, Select top 3
    B->>B: save: votingSessions with frozen results
    F->>B: ⌥C celebrate
```

**Stored format** (open JSON Canvas extensions; other tools keep them untouched):

```json
{
  "outline": [
    {"frame": "f-ideas", "notes": "Private mode on, timer 10 min.", "hidden": true},
    {"frame": "f-welcome"}
  ],
  "votingSessions": [
    {"id": "vote-1", "topic": "What should we try first?", "votesPerPerson": 3, "scope": ["f-ideas"],
     "anonymous": true, "onlyStickies": true, "startedAt": "2026-11-26T09:48:00", "endedAt": "2026-11-26T09:55:00",
     "by": "Alex Morgan", "votes": {"i1": {"v1": 2, "v2": 1}},
     "results": [{"node": "i1", "label": "Guided setup in the first session", "votes": 3, "voters": 2}]}
  ]
}
```

Frames missing from `outline` follow in reading order; entries of deleted frames are ignored. Ballots are keyed per voter (`v1`, `v2` in anonymous sessions, names otherwise), so votes from other devices can be merged later without a new format. Every change goes through the editor's `commit`: it can be undone (⌘Z) and is saved through `save_board` with the per-node merge.

**What agents read.** The topology carries `outline` (step, frame, label, notes, hidden, items) when the board has one, and `voting_sessions` (topic, status, settings, scope labels, totals and the ranked results; voter keys of anonymous sessions never leave the file). The Markdown description adds:

```markdown
## Outline

The order in which the facilitator presents the frames.

1. Ideas (hidden until revealed) — 3 items
   - Facilitator note: Ask for one idea per sticky.
2. Welcome — 0 items

## Voting sessions

### What matters most?

Ended 2026-11-26 10:06 · 3 votes per person · in Ideas · stickies only · anonymous · 7 votes from 2 voters.

1. Faster onboarding — 3 votes from 2 voters
```

`get_schema` lists the format under `canvas.facilitation`. Agents read outlines and sessions; starting a vote or a timer stays with the facilitator in the app.

**Summon / Follow foundations.** `facilitation/session.ts` defines the messages a multi-user layer will forward: `bringEveryoneHere(view, by, frame)` (`summon`) and `followMe(on, by)` (`follow`), next to the presenter messages (`state`, `command`, `hello`, `bye`). The plan for the receiving side, from Mural's and Miro's weak spots (a sudden jump is alarming): show "Moving to ‹frame›" for a moment, then fly with the same eased camera; offer "Back to where I was"; Follow ends with any own pan or zoom.

**Measured** (WebKit, `preview.html?screen=canvas&board=workshop`, 1440 × 900):

| Criterion | Result |
| --- | --- |
| 5-minute timer from an open board | 2 clicks (Facilitate ▾ → 5), or ⌥T |
| Start a vote | 3 clicks (Facilitate ▾ → Vote… → Start vote), or ⌥V ⏎ |
| Full-screen presentation | 1 shortcut (⌘⏎) |
| Camera flight between frames | 541 ms from the first to the last moved frame (32 frames), target 520 ms, limit 600 ms |
| Chrome layout shift between steps | none: all overlay boxes identical before and after a step |
| Results persist | the saved board holds `votingSessions` with `endedAt` and frozen `results`; Rust tests read them into the topology and the Markdown |

Tests: `src/board/facilitation/model.test.ts` (outline order, hidden steps, reveal with/without authors, vote limits, scope, item types, anonymity, frozen results, Markdown, camera easing and zoom dip) and `canvas_facilitation::tests` (order with deleted and new frames, ranking, anonymity in topology and Markdown, malformed sessions skipped, round trip).

### Watch out for

- **One Mac, several voters.** Voting across people works by handing the laptop on (**Next voter**); nothing stops someone from voting twice as two voters. Votes from participants' own devices need the multi-user layer; the stored ballots are already per voter.
- **Reveal without authors** can be undone with ⌘Z while the board is open, but not after it is closed: it deletes the names from the file on purpose.
- **Hidden steps hide content on the board only.** Agents, exports, the minimap and the file still see what is inside a hidden frame; it is a presentation device, not access control.
- **Presenter view** was tested in the browser preview with two windows (BroadcastChannel). In the desktop app it uses Tauri events and the window `presenter` (capability `core:webview:allow-create-webview-window`); it compiles, but has not yet been run in a desktop build on two screens. Moving it to the laptop screen is up to macOS (drag it, or Window › Move to).
- **The timer belongs to the window**, not to the board: switching boards keeps it running, quitting ends it. It is not written to the file.
- **Sound** needs a user gesture before WebAudio may play; the timer is always started by one, so the chime plays. The focus sound is deliberately plain (noise and a drone), not music.
- **Legacy `votes` on stickies** (click-to-vote before v4) are still shown and still read by agents (`## Votes`); new votes go into sessions only.
- **Keys:** Q holds the laser everywhere on the board; L only while presenting (L stays the line tool). While presenting every other key is swallowed, so no tool changes the board by accident.
- **Not built:** CSV export of votes, a facilitator lock, hiding cursors, a custom toolbar, nested outline steps and Take control (the last three need several people).

### Sources

- Mural, Facilitation Superpowers (the feature list this workstream answers): https://www.mural.co/features/superpowers
- Mural learning, timer details: https://learning.mural.co/lessons/manage-meeting-time
- Mural learning, Summon / Follow / Take control: https://learning.mural.co/lessons/guide-collaborators-around-the-mural
- Mural learning, voting sessions and results: https://learning.mural.co/lessons/prioritize-decisions-with-voting-sessions
- Mural learning, presenting and the outline: https://learning.mural.co/lessons/presenting-in-murals and https://learn.mural.co/lessons/share-examples-and-resources
- Mural blog, private mode, confetti, timer alert: https://www.mural.co/blog/8-new-features-for-facilitation-superheroes
- Mural release notes 2025 and 2026 (presentation hover menu, timer in presentation, CSV of votes): https://www.mural.co/blog/product-release-notes-2025 and https://www.mural.co/blog/product-release-notes
- Third-party walkthroughs of voting scope, timer sound and ending private mode (Mural's help centre answered HTTP 401 during the research): https://www.guideflow.com/tutorial/how-to-start-a-voting-session-in-mural, https://www.guideflow.com/tutorial/how-to-change-timer-sound-in-mural, https://www.guideflow.com/et-ee/tutorial/how-to-end-private-mode-in-an-infinite-canvas-in-mural
- YouTube, listed in the teardown and not re-watched for this workstream: "Custom Toolbar - MURAL 'Facilitation Super Powers'" https://www.youtube.com/watch?v=eU4m30n6VAA and "[FULL Session] Facilitator 101 - MURAL Essentials" https://www.youtube.com/watch?v=ccgTzmJiZuE
- The teardowns: [research/mural.md](research/mural.md), [research/miro.md](research/miro.md) (abrupt Bring-to-me, always-anonymous votes), [research/figjam.md](research/figjam.md) (timer music, votes visible only after the end)
- J. J. van Wijk and W. A. A. Nuij, "Smooth and efficient zooming and panning", IEEE InfoVis 2003, the idea behind the zoom dip on long flights: https://www.win.tue.nl/~vanwijk/zoompan.pdf
- MDN, Web Audio API (oscillators, gain envelopes, biquad filters): https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API
- MDN, `prefers-reduced-motion`: https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
- Tauri v2, windows from JavaScript and events between windows: https://v2.tauri.app/reference/javascript/api/namespacewebviewwindow/ and https://v2.tauri.app/develop/calling-frontend/
- ⌘⏎ to present follows Google Slides (from memory, not re-checked). No studies were used.

## Templates, layout and AI actions (v4)

Workstream C1-content (26 Nov 2026): templates people can use at once in a client workshop, auto-layout, and board actions that run on the Mac and are open to agents through the same dry run, audit log and undo.

### Before

- **Templates:** 14 layout-only templates (Kanban, Retrospective, SWOT, …) in a small two-column palette. They had no purpose, duration, group size or steps, were drawn in four different styles (some with connectors crossing frames, the empathy map's actor overlapping two frames), and could not be saved from a board. Mural shows prep time, group size and on-canvas instructions per template and lets teams publish their own ([research/mural.md](research/mural.md), Epic C and D).
- **Layout:** align and distribute only. No tidy-up, no arrange-in-frame, no mind-map layout, no stack or spread.
- **AI on the board:** clusters existed only in the topology that agents read. There was no clustering action, no summary, and no way to turn stickies into a spec or tasks. Mural, Miro and FigJam all cluster and summarise, in the cloud, for credits; Mural's clustering is a black box with accept or discard ([research/mural.md](research/mural.md) §7 idea 9, [research/miro.md](research/miro.md), [research/figjam.md](research/figjam.md)).
- **Agent edits on an open board** appeared only when the board had no unsaved local edits; otherwise they waited until the next save, and nothing showed what had changed.

### Now

**Template library v2.** The Dock's Templates button opens a full-width sheet over the lower part of the stage:

- Categories as a text row (Brainstorm & ideation, Strategy, Retrospective, Research, Process & mapping, Planning, Icebreakers, and "Mine" once you have saved one), a search field (name, purpose, keywords such as "osterwalder" or "retro"), and a grid of templates. Each thumbnail is drawn from the template's own data (frames, paper stickies, shapes, tables), not from images, so it always matches what is placed.
- The right column shows the template under the pointer: purpose, minutes, group size, number of steps, and the facilitation script (step, what to say, minutes, how people work: silent, private, together, vote, cluster, present). One primary action: **Use template**.
- **25 templates**, all built with one kit ([templates/kit.ts](../src/board/templates/kit.ts)): a heading with the name and purpose, frames 48 px apart (room for the frame label), a hint line inside each frame, and faded "prompt" stickies with example text. Brainstorm & ideation: Crazy 8s, Round-robin brainstorm, Mind map. Strategy: Lean Canvas, Business Model Canvas, Value Proposition Canvas, SWOT, Stakeholder map. Retrospective: Start/stop/continue, 4Ls, Sailboat. Research: Empathy map, Affinity mapping, Customer journey map. Process & mapping: Process map (swimlanes with BPMN-like events, tasks, gateway and data store), Flowchart, System architecture. Planning: Roadmap (now/next/later), Impact/effort matrix, Decision matrix, Pre-mortem, Kanban, Meeting agenda. Icebreakers: Weather check-in, Hopes and fears.
- **Open → pick → type.** One click on a template places it right of the board, fits the view and puts the cursor in its first prompt sticky with the text selected; typing replaces the prompt. A prompt sticky someone wrote on becomes a normal sticky (`prompt` is dropped).
- **The script is stored in the board** as the extension `workshops`: `[{id, template, name, minutes, group, steps, frames}]`, so a later workshop autopilot (or an agent) can run it step by step.
- **Save as template:** "Save board as template" (or "Save selection as template" when something is selected) writes `templates/boards/<name>.canvas.json` with the meta (`template`: name, category, purpose, minutes, group, steps). Votes, reactions, authors, comments and links are left out. Saved templates appear under "Mine" and in their category.

**Auto-layout** ([layout.ts](../src/board/layout.ts), pure functions, 9 Vitest cases). Each layout is one undo step; locked items, lines and ink stay where they are.

| Action | Key | What it does |
| --- | --- | --- |
| Tidy up | ⌥G | Grid with equal 24 px gaps from the selection's top left, in reading order (rows, then left to right); the column count keeps roughly the selection's shape |
| Arrange in frames | ⌥F | The items of each selected frame (or the frame of a selected sticky; all frames when nothing is selected) as a grid inside it; a hint text at the top stays; the frame grows to fit |
| Mind map layout | ⌥M | Every tree among the connected items: children right of their parent, siblings in their vertical order and centred on it; the root keeps its place; edges back into an ancestor are ignored |
| Stack / spread | ⌥S / ⌥D | A pile with a 12 px offset in reading order; a pile laid out again as a roomy grid |

The same actions are in **Arrange ▾** in the board's top bar, with the shortcuts shown.

**AI-native board actions**, under Arrange ▾ → Synthesize (on the selection, else the whole board):

- **Cluster by topic** (⌥K). Runs in Rust ([core/board_ai.rs](../src-tauri/src/core/board_ai.rs)): with the on-device embedding model (EmbeddingGemma) when it is installed, else TF-IDF vectors and spherical k-means (cosine; k-means++ seeding with a fixed seed, four restarts; k chosen by the best silhouette between 2 and 10 unless you set it). Labels are the two terms whose mean weight in the group exceeds their weight elsewhere the most, in the spelling used most on the stickies ("Pricing · Invoice"). The **preview** lists the groups with their size and terms and draws the planned frames and positions as dashed outlines on the board; − / + changes the number of groups; **Apply** adds one frame per group (with `cluster: {terms, method}`) and moves the stickies into a grid in it, as one undo step. Prompt stickies, hidden stickies and stickies that share no word with any other are left out.
- **Summary note** (extractive, deterministic): themes (frames with their sticky count and characteristic words), top voted, most reactions, decisions (decision shapes, items tagged `decision`, items in a frame named like "Decisions", stickies marked ✓ or important), open questions (stickies ending in "?" or marked ?) and open comments.
- **Spec note:** one section per frame in reading order, items by votes then position, items outside frames under "Other items", and the labelled connections.
- **Backlog:** one task per sticky (`type: task`, `status: todo`, tag `board`, body quoting the sticky and linking `[[board]]`), or **one checklist note** of `- [ ] …` lines. Each source sticky gets `links: [{kind, id, path}]`.
- **Board as Markdown note:** the description agents read, saved as a note.

Note actions always show a **dry run** first (the files that would be written, how many stickies get a link, and the note body). **Write** runs through `Vault::agent_write` with the actor "Board action": the change is journaled and logged under Agents, and **Undo** (in the panel, in the toast, or under Agents) moves the notes to the vault trash and puts the board back without the links, in one step.

**Agents** get the same through MCP ([mcp/board_tools.rs](../src-tauri/src/mcp/board_tools.rs)):

| Tool / capability | What it does |
| --- | --- |
| `cluster_board {canvas, targets?, k?, method: auto\|lexical\|semantic, dry_run}` | Plan (dry run) or apply clustering; logged, undoable |
| `board_to_notes {canvas, kind: spec\|backlog\|checklist\|summary\|markdown, targets?, title?, folder?, dry_run}` | Dry run lists every file; the real run writes notes and sticky links; logged, undoable |
| `summarize_board {canvas}` | The extractive summary plus the board in Markdown, as material for the agent's own summary (read-only) |
| Prompt `summarize_board {board, audience?}` | `prompts/list` / `prompts/get`: instructions plus both texts, so an external LLM writes a richer summary and saves it with `write_note` |
| Resource `slate://canvas/{id}/summary` | The extractive summary as Markdown |

**The agent draws live.** The open board listens for the index event of its own file and re-reads it at once (in-process MCP writes arrive immediately; an external MCP process after the file watcher's 250 ms debounce), instead of waiting for the app-wide refresh. The change is merged three-way per item into what is on screen ([ai/live.ts](../src/board/ai/live.ts)): base = the board as last loaded or saved; what only the other side changed is taken, what only you changed is kept, when both changed the same item your edit wins and is saved next (the save merges on disk again). Added and changed items get a signal outline that fades over 2.4 s.

```mermaid
flowchart LR
    subgraph app["Board (React)"]
        picker["Template picker<br/>catalog + templates/boards/*"]
        lay["layout.ts<br/>tidy · frames · tree · stack · spread"]
        menu["Arrange ▾"]
        prev["Preview panel<br/>groups / files + outlines"]
        live["useLiveBoard + mergeBoards<br/>fading outline"]
    end
    subgraph rust["Rust core"]
        ai["board_ai.rs<br/>cluster_plan · spec · summary · backlog"]
        emb["embedding model<br/>(when installed)"]
        log["agent_write<br/>journal · audit log · undo"]
        mcp["MCP: cluster_board · board_to_notes<br/>summarize_board · prompt · resource"]
    end
    vault[("vault<br/>.canvas.json · notes · tasks<br/>templates/boards")]
    picker -- "placeTemplate → one commit<br/>+ workshops script" --> vault
    lay -- "one commit" --> vault
    menu --> prev
    prev -- "dry run" --> ai
    ai --> emb
    prev -- "apply cluster: one commit<br/>write notes: agent_write" --> log --> vault
    mcp --> log
    vault -- "indexed event" --> live
```

```mermaid
sequenceDiagram
    participant U as Facilitator
    participant B as Board
    participant R as Rust (board_ai)
    participant V as Vault
    U->>B: Arrange ▾ → Cluster by topic
    B->>B: save pending edits
    B->>R: board_cluster_plan (dry run)
    R-->>B: groups, frames, moves (no write)
    B-->>U: preview list + outlines on the board
    U->>B: Apply
    B->>V: one save (one ⌘Z step)
    U->>B: Arrange ▾ → Backlog
    B->>R: board_notes dry_run
    R-->>B: 20 files, 20 links
    U->>B: Write 20 files
    B->>R: board_notes (agent_write)
    R->>V: tasks + board links, journaled
    R-->>B: action id
    U->>B: Undo
    B->>R: undo_agent_action
    R->>V: tasks to trash, board restored
```

**Measured (acceptance):**

| Criterion | Result |
| --- | --- |
| Time to first sticky on a template | 3 interactions: Templates → click the template → type (WebKit preview: after the click the focus is in the first prompt's editor, `aria-label="Edit text"`, and the typed text replaces the prompt). Every template has a first prompt sticky or, for diagrams, a first shape (Vitest) |
| No overlap in templates | Vitest checks every pair of items of all 25 templates: no overlap unless a frame fully contains the other, and nothing in the 32 px label strip above a frame |
| Dark and light | Lean Canvas, BMC, Customer journey, Start/stop/continue, Process map, Value Proposition Canvas, Empathy map and Weather check-in screenshotted at 1440 in both themes and reviewed; picker at 1024, 1440 and 1920 |
| Clustering 200 synthetic stickies, 5 topics, lexical | purity 1.00, 5 clusters, 533 ms in a debug build (`cargo test`), labels "Answer · Response", "Checklist · Onboarding", "Pricing · Invoice", "Speed · Slow", "Touch · Tablet" |
| Backlog from 20 stickies | Rust test: dry run lists 20 unique paths and writes and logs nothing; the real run writes exactly those 20 tasks and links all 20 stickies (21 files in one log entry); Undo removes the tasks and the links |

### Watch out for

- **The summary in the app is extractive,** not written by a language model: it picks and orders what is on the board. A richer summary needs an agent (prompt `summarize_board`). The app ships no LLM.
- **Lexical clustering needs shared words.** Stickies that share no word with any other are left where they are (the preview says how many); synonyms ("price" / "cost") only meet with the on-device model installed. Labels are words from the stickies, not written headlines; rename the frames afterwards.
- **The semantic path** embeds every sticky with the installed model when you open the preview; on a big board this takes longer than the lexical path. `method: "lexical"` forces the fast path for agents.
- **Clusters land where the stickies were** unless that area overlaps other items; then the frames go right of the board. Use "Show" in the preview to see them.
- **Note actions are logged as "Board action"** under Agents (that is what makes one Undo possible); the canvas ⌘Z does not undo them, the Undo in the panel, the toast or Agents does.
- **Live merge:** when you and an agent change the same item at the same time, your edit wins on screen and in the next save; the agent's version is not kept as a copy (the Rust save keeps a conflict copy only when the disk changed under a save).
- **Board text in Geist:** text items on the stage now use the sans face at the size the item asks for, instead of the 18 px reading serif of notes.
- **User templates are boards too:** files in `templates/boards/` are indexed like any `.canvas.json` and appear in the Canvas board list.
- **Not yet:** how-to videos per template, template thumbnails for user templates with images, sentiment clustering, a workshop autopilot that runs the stored script (the data is there), and clustering by author, tag or votes as separate modes.

### Sources

- Mural teardown (template metadata, clustering with preview, 50-minute templates, AI features, gaps): [research/mural.md](research/mural.md); Miro ([research/miro.md](research/miro.md)) and FigJam ([research/figjam.md](research/figjam.md)) teardowns for clustering and board-to-backlog ideas. Each teardown links its own sources.
- TF-IDF weighting: https://en.wikipedia.org/wiki/Tf%E2%80%93idf
- k-means and k-means++ seeding: https://en.wikipedia.org/wiki/K-means%2B%2B ; spherical k-means on unit vectors (cosine): Dhillon & Modha, "Concept decompositions for large sparse text data using clustering", Machine Learning 42 (2001), https://doi.org/10.1023/A:1007612920971
- Silhouette for choosing k: Rousseeuw, "Silhouettes: a graphical aid to the interpretation and validation of cluster analysis", J. Comput. Appl. Math. 20 (1987), https://doi.org/10.1016/0377-0427(87)90125-7
- Methods behind the templates: Lean Canvas (Ash Maurya, CC BY-SA 3.0; credited in the picker and in NOTICE), https://leanstack.com/lean-canvas ; Business Model Canvas and Value Proposition Canvas (Strategyzer, CC BY-SA 3.0; credited in the picker and in NOTICE), https://www.strategyzer.com/library/the-business-model-canvas and https://www.strategyzer.com/library/the-value-proposition-canvas ; Crazy 8s (Google Design Sprint kit), https://designsprintkit.withgoogle.com/methodology/phase3-sketch/crazy-8s ; Pre-mortem (Gary Klein, HBR 2007), https://hbr.org/2007/09/performing-a-project-premortem ; BPMN 2.0 shapes (OMG), https://www.omg.org/spec/BPMN/2.0/ ; Now/Next/Later roadmaps (ProdPad), https://www.prodpad.com/blog/invented-now-next-later-roadmap/
- MCP prompts and resources: https://modelcontextprotocol.io/specification/2025-06-18/server/prompts
- The pages above were not re-read in this session; they are the standard references for these methods. No YouTube videos were used.

## Rendering engine v4

### Before

`BoardEditor.tsx` drew the board as React DOM in world coordinates: one `div` per visible item (`BoardNode`), one SVG layer with **every** connector, and the camera as React state (`useState<View>`). Every wheel event, pan step and drag step re-rendered the whole 2,000-line editor, filtered all items for the viewport (`doc.nodes.filter`) and mounted or unmounted DOM at the viewport edges. A drag wrote a new `nodes` array per pointer move; undo serialised the whole board (`JSON.stringify`) per change; hit testing went through the DOM (`elementFromPoint`, `data-id`). That held for 3,000 items when panning, but not at 10,000: see the table below. JavaScript itself was not the bottleneck (a few ms per frame); WebKit lost the frames styling, laying out and painting 20,000–78,000 elements on every camera change.

### Now

The board is a **hybrid renderer**, the architecture recommended in [research/canvas-rendering.md](research/canvas-rendering.md): a Canvas 2D scene for every item, DOM only for what has to be live HTML, the camera outside React, and a spatial index for every "what is where" question.

```mermaid
flowchart TB
    subgraph Input["Input (engine/input.ts, BoardEditor pointer handlers)"]
        wheel["wheel: pan · ctrl/⌘ = pinch zoom"] & gest["WebKit gesturestart/change/end"] & ptr["pointer: hit test via the index"]
    end
    Input --> cam["Camera (engine/camera.ts)<br/>ref, not React · flyTo ease-out · fling with friction · 2 %–800 %"]
    cam -->|"one rAF per frame"| frame["frame listeners"]
    doc["React document (CanvasDoc)"] -->|"sync by object identity"| scene["Scene (engine/scene.ts)<br/>hash-grid index · paint order · connector geometry"]
    stash["Stash: items of a drag / resize / rotation"] -->|"patch"| scene
    frame --> canvas["Scene canvas (engine/renderer.ts)<br/>grid · frames · connectors · items · overlay pass"]
    frame --> dom["DOM layer (engine/ActiveLayer.tsx)<br/>one transform · editing · Markdown · live cards · handles · pins"]
    frame --> mini["minimap outline · style bar · zoom %"]
    scene --> canvas & dom
    canvas --> lod{"on-screen size"}
    lod -->|"< 14 px"| blocks["flat blocks, batched by colour"]
    lod -->|"14–32 px"| greek["greeked text bars"]
    lod -->|"≥ 32 px"| bmp["per-item bitmap (LRU, 160 MB)"]
    cam -->|"140 ms after the last change"| settled["React: settled view"]
```

- **Camera out of React.** Input handlers only change the camera (`engine/camera.ts`). One `requestAnimationFrame` callback hands the view to every listener: the scene canvas redraws, the DOM layer gets one `transform` write, the minimap moves its outline, the style bar follows its selection, the zoom percentage updates. React hears about the camera only 140 ms after it came to rest (`settled`), for code that needs the zoom in render (facilitation's world marks, content's previews).
- **Spatial index** (`engine/spatial.ts`): a uniform hash grid with 512-unit cells (the AFFiNE approach; RBush was not needed). The scene compares items by object identity (the editor never mutates an item), so only changed items move in the index. Culling, hit testing (rotation-aware; lines by their stroke; connectors by the distance to the sampled curve; frames only when nothing else is hit, as before), marquee selection, snapping candidates (once per drag) and connector magnets query it instead of scanning the board.
- **Scene canvas** (`engine/renderer.ts`, `engine/paint.ts`): the canvas twin of `BoardNode`, with the same tokens, paddings and text layout. Level of detail goes by the item's on-screen size (its smaller side): below 14 px a flat block (stickies keep their paper colour; one path per colour), 14–32 px greeked text bars, from 32 px full detail, with 15 % hysteresis so items do not flicker at a boundary. Full detail comes from a **bitmap per item**: rasterised at the exact zoom when the camera rests or pans (blitted 1:1 on whole device pixels, as sharp as DOM text), at √2 zoom steps while zooming, never more than 5 ms of rasterising per moving frame. Bitmaps live in an LRU cache with a 160 MB budget and are dropped while the window is hidden (WKWebView kills pages that hog memory); a moved item keeps its bitmap, so drags never re-rasterise. Connectors are drawn from cached `Path2D`s; below 12 % zoom as one batched stroke of straight segments.
- **Overlay pass:** selection outlines, hover, group outlines, alignment guides, marquee, connector and line previews, magnets and the ink stroke in progress are drawn after the items in the same frame, so a selection never invalidates a bitmap.
- **DOM layer** (`engine/ActiveLayer.tsx`): only the item being edited, Markdown text, live cards, file and link cards at least 36 px on screen (at most 120, nearest to the centre first), selection handles, reaction badges, comment pins and the connector label editor. It re-renders when the viewport leaves the area it was rendered for (half a viewport of margin), when the zoom changes by 25 % or when a drag moves something it shows. Handles and pins keep their screen size through a CSS variable (`--inv-k`) set per frame. Facilitation's world marks render here too.
- **One text layout** (`engine/text.ts`, `stickyLayout` in `stage.ts`): stickies wrap with the same function on the canvas, in the DOM (which now renders the computed lines) and in `fitText`, so a sticky looks the same in both and never overflows (the old DOM wrapping disagreed with `fitText`, which also measured before Geist had loaded, and cut text off). Canvas text has no `font-feature-settings`, but WebKit honours the descriptor on an `@font-face` rule: "Geist Canvas" is Geist with the app's `ss01` and tabular figures. Bitmaps are rasterised on a canvas inside the document, because WebKit smooths text on a detached canvas like subpixel text (measured: 24 % more ink than the DOM; 0.2 % on an attached canvas).
- **Motion:** zoom buttons, + / −, 0 (fit), ⇧2 (zoom to selection), the frame list, comment focus and template inserts ease out over 200 ms (`flyTo`, zoom interpolated geometrically). A released hand or Space drag keeps sliding with friction `v · 0.92^(dt / 16.7 ms)` (frame-rate independent; trackpad scrolling gets no JS inertia, macOS sends its own momentum). Trackpad pinch works through ctrl + wheel and WebKit's `gesturestart/change/end` (`k = k₀ · scale` at the fingers; ctrl-wheel ignored while a gesture runs). Zoom range 2 %–800 % (was 10 %–400 %). The dot grid is drawn on the canvas: 40-unit dots fade out as they get denser than 28 px and 5× coarser dots take over, so the grid never becomes noise.
- **One write per gesture:** a drag, resize, rotation or line-end drag moves items in the *stash* (scene and DOM layer show them there); the document and undo get one commit on release. Undo keeps the documents themselves (structural sharing) instead of JSON copies: O(change) instead of O(board) per step, and an undo restores the same objects, so caches stay valid.
- **Benchmark:** `preview.html?screen=canvas&bigboard=N&mix=1` with `window.__boardBench(scenario)` (`engine/bench.ts`), also in the real app window (`UNBOUNDSLATE_BENCH`); see [performance.md](performance.md#board-rendering). Measured results (10,000 items, real app window, p95 frame interval): pan 17–18 ms (before 18–72 ms), pinch zoom 18 ms (before 105 ms), 200-item drag 60 fps (before 26 ms p95); first frame 83 ms after the data arrives (Playwright: 155 ms, before 301 ms).

### Collaboration-ready data model

Nothing for multi-user editing ships, and the file format did not change. Per-item `version` and fractional `index` fields would be kept by the Rust model (`#[serde(flatten)] extra` in `core/canvas.rs`) and ignored by other JSON Canvas readers, but they would change every saved item on every edit (noise in Git and sync diffs, more conflicts in the per-item 3-way merge) without a consumer today; the renderer does not need them, its caches key on object identity. The plan for when a sync engine lands:

```mermaid
flowchart LR
    subgraph Item["item (JSON Canvas node + optional fields)"]
        id["id"] --- v["version: n (+1 per change)"] --- z["index: fractional key, e.g. 'a0V'"] --- t["deleted: true (tombstone)"]
    end
    local["local edit"] -->|"diff {id, before, after}"| undo["undo stack (local origin only)"]
    local --> crdt["shared doc: one map per item"]
    remote["remote change"] --> crdt
    crdt -->|"changed ids"| sc["Scene.sync / patch"]
    sc --> render["renderer (unchanged)"]
```

- **Item versions** (Excalidraw `version` / `versionNonce`): a counter per item makes "did this item change" cheap across processes and decides concurrent edits per item (higher version wins, ties by nonce).
- **Fractional z index** (tldraw, BlockSuite): reordering one item writes one key between its neighbours instead of reordering the array (today the array order is the z order).
- **Tombstones:** a deleted item stays as `{id, deleted: true}` until every peer has seen it, so a late edit does not bring it back.
- **Undo as diffs**, restricted to local origins (`Y.UndoManager`, Loro undo); the reference history is already O(change).
- **Yjs vs. Automerge vs. own:** Yjs is the most used and fastest for maps of items, with an undo manager and awareness for cursors; Automerge keeps the full history and has a Rust core that would fit `src-tauri`; Loro has movable lists and fractional order built in. An own last-writer-wins per item (version + nonce, as Excalidraw does) is enough for whiteboards and keeps `.canvas.json` the source of truth, also for agents over MCP. Recommendation: own per-item LWW in Rust first, a CRDT only if text inside an item has to merge character by character.

### Watch out for

- **Two renderers to keep in sync.** A new item type or style needs `BoardNode` (editing, DOM layer) *and* `engine/paint.ts` (canvas). Stickies share one layout function; other types share tokens and paddings but are drawn twice. Compare with the screenshot script (dark, light; 100 / 40 / 10 %).
- **DOM above canvas.** Live DOM items (Markdown text, live cards) sit above all canvas items, even when a sticky is above them in z order. Beyond 120 of them, or below 36 px, they show a summary face on the canvas.
- **Accessibility.** Canvas items are invisible to VoiceOver. The board keeps its label and keyboard shortcuts, but an off-screen list of the visible items (and Tab between them) is not built yet.
- **Connector arrowheads now show** (the default `toEnd: "arrow"` of JSON Canvas). The old SVG markers never matched their colour ids, so the board showed no arrowheads, only exports did.
- **Greeked placeholders** can show for a frame or two when zooming fast into a dense area (rasterising is capped at 5 ms per moving frame).
- **The settled `view`** that React code sees lags behind the camera while it moves; code that needs the live camera reads `viewRef.current` / `cam.view` or registers `cam.onFrame`. Content's action preview ghosts follow the camera only after it rests.
- **WKWebView stops animation frames for a covered window**, so the in-app benchmark keeps its window on top (debug builds only, when `UNBOUNDSLATE_BENCH` is set).

### Sources

- Our research: [research/canvas-rendering.md](research/canvas-rendering.md) (architecture, migration steps, budgets), [research/tldraw.md](research/tldraw.md), [research/excalidraw.md](research/excalidraw.md), [research/affine-edgeless.md](research/affine-edgeless.md), [research/apple-freeform.md](research/apple-freeform.md). No code was copied; tldraw (non-free license) was studied only.
- Excalidraw (MIT), https://github.com/excalidraw/excalidraw: `packages/excalidraw/renderer/staticScene.ts` (static vs. interactive canvas), `packages/element/src/renderElement.ts` (per-element canvas cache by zoom), `packages/excalidraw/components/App.tsx` and `App.wheel.ts` (wheel and Safari gestures), `packages/excalidraw/data/reconcile.ts` (version / versionNonce).
- AFFiNE / BlockSuite (MIT parts), https://github.com/toeverything/AFFiNE: `blocksuite/framework/std/src/gfx/grid.ts` (hash-grid index), `layer.ts`, `viewport.ts`, `viewport-element.ts` (WebKit notes: no `will-change`, translate-only path, DPR caps).
- tldraw (studied, not copied), https://github.com/tldraw/tldraw: `packages/editor/src/lib/hooks/useGestureEvents.ts`, `useShapeCulling.tsx`, camera and `PerformanceManager`.
- RBush (considered, not used), https://github.com/mourner/rbush.
- MDN: GestureEvent, https://developer.mozilla.org/en-US/docs/Web/API/GestureEvent ; WheelEvent.deltaMode, https://developer.mozilla.org/en-US/docs/Web/API/WheelEvent/deltaMode ; `@font-face` `font-feature-settings`, https://developer.mozilla.org/en-US/docs/Web/CSS/@font-face/font-feature-settings ; `imageSmoothingQuality`, https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/imageSmoothingQuality .
- Yjs, https://github.com/yjs/yjs ; Automerge, https://automerge.org ; Loro, https://loro.dev ; fractional indexing (David Greenspan), https://observablehq.com/@dgreensp/implementing-fractional-indexing .
- These pages were not re-read in this session; they are the references the research teardowns cite. No studies or videos were used. All numbers are our own measurements.

## Drawing and revising a process

### Before

The side dots could create a neighbour. Naming it took a second undo entry. Inserting a step meant deleting one connector and drawing two. Moving an item could change a deliberately chosen port on release. The selection toolbar could cover adjacent steps.

### Now

Select a shape and click a **+** at the side where the process continues. Type the name and press Enter. The camera follows a successor that would otherwise fall off screen. Drag the same handle onto an existing shape to close a loop, or into free space to choose a new step's position. A decision offers **Yes branch** and **No branch**. Rename a condition by double-clicking its connector or choosing **Label**. **Style** opens the formatting controls.

Move a single shape with its centre over a connector. Two dashed paths and **Insert on release** preview the split. Release to commit the move and split together. The source half keeps the original edge ID, branch label, comments and extension data. The continuation inherits the line style. Drag either circular end of a selected connector to change its attachment. The target port lights up before release. Esc restores the previous state. Undo reverses one completed creation with its name, move with its split, or endpoint change.

| Keyboard on the board | Action |
| --- | --- |
| Enter while naming a shape / Shift+Enter | Accept / insert a newline |
| Tab / Shift+Tab on a selected shape | Add a connected step on the right / below |
| / then Enter / Shift+Enter | Select a named item or connector / extend the node selection |
| J on a shape | Connect it to a named shape, including an earlier step |
| Shift+J on a shape | Choose the connector into which to insert it |
| Enter on a connector | Edit its label |
| J / Shift+J on a connector | Choose a new target / source |
| F6 | Focus the selection controls |
| Arrow / Shift+Arrow with items selected | Move the selection by 8 / 32 world units |

The return path goes through the revision step and back to the review. This flow was drawn on the existing fictional **System Architecture** board, saved by the desktop editor, reopened in a fresh application process and checked with both JSON and Mermaid output from `get_canvas_topology`.

```mermaid
flowchart LR
    A[Anfrage] --> P[Prüfung] --> D[Datenschutzcheck] --> E{Entscheidung}
    E -->|Ja| F[Freigabe]
    E -->|Nein| U[Überarbeitung] --> P
```

| Observed pointer workflow | Before | Now |
| --- | ---: | ---: |
| Explicit tool activations | 5 | 3 |
| Menu openings | 5 | 3 |
| Manual edge edits to insert the check | 3 | 0 |
| Manual edge edits after moving the right half | 0 | 0 |

The count starts on the open board with the selection tool. Each explicit activation of Shapes also opens its palette. Automatic return to Select, typing and selecting diagram items are excluded. Both runs used boxes for the ordinary steps and the existing decision diamond. The original run placed the two branch boxes from the palette. The direct run dragged them from the decision. In a separate chain, five successive connected shapes were named with zero visits to the dock. A frame around the finished process was presented full screen. Esc returned to the editor with the same six edges.

### Watch out for

- The elbow router considers the two endpoint bounds, including the space available for its short leads. It checks a fixed set of at most 15 paths and uses a clear middle route when possible. It can route backwards around the endpoints. A third shape, a neighbouring connector or a long label can occupy the same lane. Choose another port or move a shape to leave clearance. Overlapping endpoints can leave no clear lane.
- Insertion uses a 12-screen-pixel centre-to-path tolerance. Preview the intended connector where it is separate from crossing lines. Place the step where there is room. Group and multiple-item drags preserve their internal and external edges.
- At overview scale (below 12%) the renderer batches straight segments. Zoom in to inspect bends, labels and arrowheads.
- WebKit and Chromium input checks use browser-generated mouse and keyboard events and synthetic trackpad wheel/pinch events. Native persistence was checked on macOS.

### Sources

The interaction references were the [Mural teardown](research/mural.md#5-design-and-interaction-notes) and the [stage design](../DESIGN.md). Flow counts, persistence checks and routing tests come from the local editor. The board benchmark conditions and results are in [performance](performance.md#process-drawing-benchmark).
## Guided approval workshop

### Before

In the rehearsal with the original workshop board, the facilitator had to close voting results before reaching Arrange to try clustering. The synthesis preview offered 19 files. Getting from the two selected causes to one decision and one assigned task required leaving that flow.

### Now

Choose **Canvas → Freigabe-Workshop** to create a board titled **Warum dauern unsere Freigaben so lange?**. Preparation shows digital stickies, two voting dots per person and the working wall. The four steps take 8, 7, 5 and 10 minutes by default. Click a step name to edit its title, duration, public prompt and private notes. The arrow buttons change the order.

The main window keeps the current prompt, timer and facilitator notes together. **Publikumsfenster öffnen** opens the public wall in its own window. The facilitator can extend the clock or jump to any step. Going back keeps the same stickies, cause frames and voting session. Vote on cause frames, taking turns at the facilitator’s device.

After collecting, choose **Gruppierung ausprobieren** for a local lexical proposal. Review the source, labels and affected stickies on the wall. Rename a group, move a sticky, select a subset or discard the proposal. An optional MCP agent can submit a grouping or action for the same review. A sticky edited or moved since the suggestion gets flagged. Concurrent board changes trigger another review before a write can replace them.

At closeout, select two distinct causes, name the decision and the task, and enter the assignee. The synthesis creates one decision note and one Work task, with source IDs and links to the individual stickies. Both appear as linked board cards. Open the task in Work, change its state and use **Karte auf der Wand zeigen** to return to its live card. A completed closeout reuses the board’s receipt and keeps later Work edits.


```mermaid
flowchart LR
    Gather[Collect observations] --> Group[Review groups]
    Group --> Vote[Prioritise causes]
    Vote --> Record[Record decision and task]
    Record --> Work[Open linked task in Work]
```

### Watch out for

The workshop script and its controls use German. The vault board contains the facilitator’s script. Share a workshop export for the public wall. JSON, Markdown, SVG, PNG and PDF are generated from the public projection, which omits private notes, individual ballots and pending suggestions.

The desktop acceptance run used two native macOS windows on one physical display. It collected twelve fictional observations, four each about missing cover, incomplete documents and unclear deadlines. The facilitator extended the timer, discarded the first grouping and renamed three groups on the second attempt. Two voters awarded two points to documents and one to cover. The decision **Jede Freigabe erhält eine Vertretung** and the task **Checkliste für Freigabeunterlagen erstellen** each linked to their four original stickies. The task was assigned to Alex Morgan, marked done in Work and reopened as a board card. Repeating closeout left one file of each kind.

WebKit preview covered 1024, 1440 and 1920 px in both themes, Chromium preview in light mode. The preview also exercised a concurrent human edit during partial acceptance and all five public exports. Native Windows and two physical displays remain unmeasured.

In headed WebKit at DPR 2, the 10,000-item board first painted in 190 ms, pan and zoom p95 were 18 ms and the 200-item drag averaged 60 fps with one dropped frame. At 25,000 items first paint was 546 ms and pan and zoom p95 were 17–18 ms. An earlier DPR 1 run recorded 255 ms p95 for the 25,000-item pan at 10% zoom. These are browser measurements of the existing mixed-object benchmark.


### Sources

[Mural research](research/mural.md), [workshop desk](../src/board/facilitation/WorkshopDesk.tsx), [audience window](../src/board/facilitation/WorkshopWall.tsx) and [workshop persistence](../src-tauri/src/core/workshop.rs). Measurements come from the synthetic rehearsal and the board benchmark. No additional external sources were used.
