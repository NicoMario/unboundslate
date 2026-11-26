# Canvas: interactive infinite canvas, Mural parity and boards agents can read (Phases 4 and 6)

## Before

Since Phase 1 every `.canvas.json` board (JSON Canvas 1.0 plus stickies, shapes, live node cards and votes) has been compiled into a semantic topology and a Mermaid flowchart that agents read over MCP. The Canvas screen of Phase 2 only rendered that Mermaid diagram next to the "What agents read" column. Boards could not be edited in the app, and a note could not be turned into a board or the reverse. The specification (Epic 2) asks for an endless whiteboard with stickies, frames, labelled connectors with magnetic anchors, architecture shapes, live cards, mindmap shortcuts, facilitation tools (frames as slides, timer, voting, private mode), a Doc ↔ Canvas toggle on the same data, and 60 FPS with 3 000+ elements.

**Before Phase 6** (end of Phase 4) the board had stickies, text, frames, five architecture shapes, ink and live cards. It lacked a shape library for process charts, tables, icons, images, templates, free lines, line widths and dash styles, connector routing, alignment guides and copy and paste. Agents got a graph and Mermaid, but no description that keeps the layout, tables or the order of a process. Mural itself exports boards only as PDF, PNG or HTML, where the relations between items are lost.

**Before Phase 6d** the board still lacked what makes Mural and Miro feel collaborative and finished: comments and reactions on items, rotating items, grouping without a frame, a minimap, export as image or PDF, automatic sticky authors, alignment tools and a shortcut overview. Stickies carried an `author` field, but nothing filled it.

## Now

### Phase 6: working like Mural

| Feature | How |
| --- | --- |
| **Shape library** (Shapes ▾, R) | 17 shapes in three groups. **Basic:** box, rounded, circle, triangle, star, block arrow, callout. **Process:** start/end, decision, input/output, document, subprocess, preparation, manual step. **Systems:** database, cloud, actor. Click a shape and then the board, or drag it onto the board. Every shape carries its flowchart meaning (start/end, decision, data store, ...), which agents read. |
| **Process charts that snap** | Drag a side dot of an item onto another item: the connector snaps to the nearest side (the target and the anchor light up). **Click** a side dot instead and the next step appears beside it, in the same shape, connected and ready for typing. If something is already there, it moves on to the next free spot. Connectors follow when items move. |
| **Connectors** | Select a connector to set its route (**curved, straight, elbow** with right angles), width, line style (solid, dashed, dotted), colour and arrowheads at either end. Double-click to label it. Templates for processes use elbow routes. |
| **Lines and arrows** (L) | Drag a free line or arrow (Shift snaps to 45°). From one item to another it becomes a real connector. Free lines keep their own ends: drag an end onto an item and it snaps to its side, and agents then read the line as a connection between the two. |
| **Style** | A bar above the selection holds the controls that apply to it: colour, fill (none, tint, solid; frames as coloured areas), stroke width (1, 2, 4, 6), stroke style, text size (S M L XL), bold, alignment, shape, arrowheads, layer order (front, back, ⌘] / ⌘[) and lock (⌘L). |
| **Tables** (B) | A hairline grid whose first row is the header. Double-click to edit; Tab moves to the next cell and selects its text. The style bar adds and removes rows and columns. Tab-separated text pasted on the board (from Excel, Numbers or Sheets) becomes a table. |
| **Icons** (Icons ▾, I) | 194 icons (lucide, bundled), searchable, with a caption, colour and stroke width. |
| **Images** | Use the Image tool, paste (⌘V) or drop files from Finder. Images are copied into `assets/` and their text is recognized and indexed, so a photo of a whiteboard becomes searchable. |
| **Templates** (Templates ▾) | 14 templates: Kanban, Retrospective, SWOT, Impact/effort, Stakeholder map, Business Model Canvas, Empathy map, Customer journey (table), Flowchart, Swimlanes, System architecture, Brainstorm, Roadmap, Meeting agenda. A template is placed in free space next to the board and the view moves to it. Its frames carry the template name for agents. |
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
| Connect | Select a node and drag one of its four side dots onto another node; the arrow docks to the side nearest the pointer. Release on empty space to create a connected sticky. Double-click a connector to label it (`Webhook JSON`), select and ⌫ to delete. Moving nodes re-docks their connectors to the facing sides. |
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

The board renders only what is in view (plus a margin), connectors are recomputed only when the board, the selection or the zoom changes, and below 35 % zoom with more than 400 visible nodes the nodes are drawn as plain blocks. Measured in the WebKit preview with a synthetic board of 3 000 nodes and 2 950 connectors (`preview.html?screen=canvas&bigboard=3000`): panning averages 17.3 ms per frame with 1 972 nodes visible at 10 % zoom and 16.7 ms at 400 %, i.e. about 60 FPS.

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
- **Not yet:** no automatic clustering action (colour clusters exist only in the topology), no web previews for links, ink is a simple stroke without pressure, and no image or PDF page cards.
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
    B->>B: fly to 02; P shows its notes
    F->>B: ⌥H private, timer 10 min
    F->>B: ⇧⌥R reveal without authors
    F->>B: ⌥V vote: 3 per person, frame "Ideas", anonymous
    B->>B: clicks → votes[item][voter]; Next voter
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
