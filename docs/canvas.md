# Canvas: interactive infinite canvas, Mural parity and boards agents can read (Phases 4 and 6)

## Before

Since Phase 1 every `.canvas.json` board (JSON Canvas 1.0 plus stickies, shapes, live node cards and votes) has been compiled into a semantic topology and a Mermaid flowchart that agents read over MCP. The Canvas screen of Phase 2 only rendered that Mermaid diagram next to the "What agents read" column. Boards could not be edited in the app, and a note could not be turned into a board or the reverse. The specification (Epic 2) asks for an endless whiteboard with stickies, frames, labelled connectors with magnetic anchors, architecture shapes, live cards, mindmap shortcuts, facilitation tools (frames as slides, timer, voting, private mode), a Doc ↔ Canvas toggle on the same data, and 60 FPS with 3 000+ elements.

**Before Phase 6** (end of Phase 4) the board had stickies, text, frames, five architecture shapes, ink and live cards. It lacked a shape library for process charts, tables, icons, images, templates, free lines, line widths and dash styles, connector routing, alignment guides and copy and paste. Agents got a graph and Mermaid, but no description that keeps the layout, tables or the order of a process. Mural itself exports boards only as PDF, PNG or HTML, where the relations between items are lost.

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

- **Present:** steps through the frames in reading order (rows, then left to right) with ← → and zooms to each one; the Frames list on the right is the outline.
- **Timer:** 3, 5, 10 or 15 minutes; the remaining time turns Amber in the last 30 seconds, a toast says when time is up.
- **Vote:** in voting mode a click on a sticky adds a vote and ⌥-click takes one back. The Votes list ranks the stickies; votes are stored on the sticky (`votes`) and reach agents through the topology.
- **Private:** in private mode new stickies are stored with `hidden: true` and show "Private until revealed". **Reveal N** uncovers all of them at once. Hidden stickies appear to agents only as "Private note".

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

The JSON Canvas `subpath` field of file nodes is now typed (`#Heading`, `#^block-id`), and its label reads `Note › Heading`.

### Performance

The board renders only what is in view (plus a margin), connectors are recomputed only when the board, the selection or the zoom changes, and below 35 % zoom with more than 400 visible nodes the nodes are drawn as plain blocks. Measured in the WebKit preview with a synthetic board of 3 000 nodes and 2 950 connectors (`preview.html?screen=canvas&bigboard=3000`): panning averages 17.3 ms per frame with 1 972 nodes visible at 10 % zoom and 16.7 ms at 400 %, i.e. about 60 FPS.

The Mermaid renderer (about 4 MB) is gone from the app; the Mermaid text stays in the right column and on MCP.

## Watch out for

- **Still missing compared to Mural:** live collaboration with several people, cursors and Follow-me (needs the CRDT sync of Phase 8), comments and emoji reactions on items, rotating items, grouping without a frame, a minimap, export as PDF or image, and an icon set beyond the 194 bundled icons. These are listed in [parity.md](parity.md).
- **Pasted images land in `assets/`;** deleting the image on the board does not delete the file.
- **Free lines are connections only for agents.** They do not follow when items move; use a connector (drag from a side dot) for links that should stay attached.

- **One person per board.** There is no live multi-user editing, so Follow-me mode and anonymous voting across people are not built; votes and private stickies are stored in the file and work when people take turns or sync the vault. Real-time collaboration needs the CRDT sync of the specification.
- **Not yet:** sticky author is not filled automatically, no emoji reactions, no automatic clustering action (colour clusters exist only in the topology), no web previews for links, ink is a simple stroke without pressure, and no image or PDF page cards.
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
- That Mural exports boards only as PDF or HTML, losing relations, is the user's own experience; it was not checked against Mural's documentation.
- No studies or YouTube videos were used.
