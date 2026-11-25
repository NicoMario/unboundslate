# Canvas: interactive infinite canvas and Doc ↔ Canvas (Phase 4)

## Before

Since Phase 1 every `.canvas.json` board (JSON Canvas 1.0 plus stickies, shapes, live node cards and votes) has been compiled into a semantic topology and a Mermaid flowchart that agents read over MCP. The Canvas screen of Phase 2 only rendered that Mermaid diagram next to the "What agents read" column. Boards could not be edited in the app, and a note could not be turned into a board or the reverse. The specification (Epic 2) asks for an endless whiteboard with stickies, frames, labelled connectors with magnetic anchors, architecture shapes, live cards, mindmap shortcuts, facilitation tools (frames as slides, timer, voting, private mode), a Doc ↔ Canvas toggle on the same data, and 60 FPS with 3 000+ elements.

## Now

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
- No studies or YouTube videos were used.
