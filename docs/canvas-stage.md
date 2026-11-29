# Canvas stage v4: a warm, calm surface for workshops

> The stage rules (paper colours, ink, dock, stage mode) are summarised for contributors in [DESIGN.md § The board stage](../DESIGN.md#the-board-stage). This file keeps the history of stage v4.

## Before

The board used the app's own surface (Void with the app dot grid) and drew stickies as dark tinted cards with a 2 px colour rule on top, 15 px text, 208 × 144 px. Eleven tool words and four menus sat in a row above the board, the "What agents read" column took 340 px on wide windows by default, and the board always lived inside the app chrome (top bar, board header, command line). It was functional, but it read like a diagram editor, not like a wall of notes a client wants to stand in front of. The Mural teardown ([research/mural.md](research/mural.md)) names the calm full-screen workshop experience as the main gap.

## Now

```mermaid
flowchart TB
    subgraph app["App (normal)"]
        top["Top bar"] --> hdr["Board header: client / title, other boards, New board"]
        hdr --> board
        board --> cmd["Command line"]
    end
    subgraph board["Board area"]
        actions["Floating actions top right<br/>Comments · Export · Facilitate · Agents view · Stage"]
        surface[".stage-field<br/>--stage + quiet dot grid"]
        dock["Dock bottom centre<br/>tools with keys, colour row for stickies, pen row"]
        zoom["Zoom + minimap bottom right"]
    end
    stage["Stage (⌃⌘F)"] -->|hides top bar, header, command line, agents column; window full screen| board
```

| Element | Design |
| --- | --- |
| **Surface** | Its own tokens inside design v3: `--stage` `#121211` (charcoal with a hint of warmth) in dark, `#F5F3EE` (paper) in light; a quieter dot grid (`--stage-dot`). |
| **Stickies** | Solid paper in six colours (`PAPER` in `src/board/stage.ts`: butter, coral, apricot, sage, sky, lilac) with dark ink (`#1D1A15`, ≥ 9:1 on every paper) in **both** themes, so a board reads like a wall of notes. Default 200 × 200 px. Text is set as large as fits (`fitText`: binary search over the wrapped line count measured with Geist), up to 34 px on the direct tool. The three library formats have their own caps and proportions. Author, tags and votes sit in a small footer in ink at 62 %. A short contact shadow (`--sticky-shadow`) gives depth — the one deliberate exception to "hairlines instead of cards", limited to paper on the stage. |
| **Dock** | One bar at the bottom centre: Select, Hand · Sticky, Text, Object library, Line, Pen · Frame, Table, Icons, Image, Live card · Templates, Comment. Icons (lucide, 18 px, stroke 1.5), the key in the tooltip, the active tool in Bone on Graphite with a 1 px Signal mark. The Sticky tool opens a row of paper colours (the next sticky takes it), the Pen its colours, widths and dash. Object library, Icons and Templates open above the dock. |
| **Board actions** | Comments, Export, Facilitate, Agents view and Stage float top right on `--stage-chrome`. |
| **Agents column** | Closed by default; **Agents view** opens it (remembered on this Mac). |
| **Stage** | **Stage** or ⌃⌘F: the window goes full screen, the top bar, board header, command line and agents column disappear; Esc (with nothing selected) or **Leave stage** returns. Leaving the Canvas screen leaves the stage. |

Code: `src/board/stage.ts` (store, paper colours, text fitting), `src/board/Dock.tsx`, the sticky branch of `src/board/BoardNode.tsx`, `.stage-field` and the stage tokens in `src/styles.css`, and minimal marked hooks (`// --- stage v4 ---`) in `BoardEditor.tsx`, `App.tsx` and `screens/Canvas.tsx`. Tauri permission `core:window:allow-set-fullscreen`.

## Watch out for

- The object library supplies the paper and diagram defaults below. The board also supports individually styled objects, existing templates and live vault cards (see [canvas.md](canvas.md)).
- The material-library update below shares paper layout with the exporter.
- The minimap colours stickies with the v3 presets, not the paper colours.
- `fitText` measures with a 2D canvas; in the browser preview without the font loaded the first measurement can fall back to the system font for one frame.

## Sources

- The Mural teardown in this repository, [research/mural.md](research/mural.md), and the canvas rendering study, [research/canvas-rendering.md](research/canvas-rendering.md), which link their own sources.
- [lucide](https://lucide.dev) icons (ISC licence), already bundled.
- No other external studies, videos or pages were used for this design pass.

## Object library and workshop walls

### Before

A three-object reconstruction in WebKit, at 100% zoom, showed three issues.

| What the facilitator saw | Product change |
| --- | --- |
| The three-word idea and the 12-word observation had almost the same type size on identical squares. | Three paper formats balance writing width, padding, colour and fitted type. |
| “Datenschutzfreigabe” ran close to the sides of the 176 × 112 decision diamond. | New decisions start at 288 × 144. The central writing rectangle fits inside its sloping edges. |
| Several names were cut short below empty outline thumbnails. The palette had no text search. | Searchable, labelled previews use the actual board geometry and example text. Four recent materials occupy one compact row. |

### Now

Press **R** or open **Object library**, search by name or material, and click the result followed by the board. Dragging a result places it directly. Search accepts *Entscheidung*, *Datenbank* and *Zitat*. The family menu opens **Assemblies** and **Walls** directly.

| Paper | Default | Writing |
| --- | --- | --- |
| Short idea | 208 × 184, butter | Up to 34 px, medium weight |
| Quote | 336 × 168, lilac | Up to 28 px with a wider inset |
| Observation | 336 × 208, sage | Up to 23 px with room for several lines |

The direct Sticky tool still creates a 200 × 200 note in the selected colour. Author, tags and votes reserve their own footer. Long words wrap within the writing area. Auto-sized shape labels use their own geometry for both writing and display. The review at 1024 px also exposed section headings turning into empty rectangles. The renderer now keeps text legible when its on-screen type is at least 9 px.

The six assemblies are **Card stack**, **Decision with two exits**, **Team handoff**, **Evidence and hypothesis**, **Asynchronous delivery**, and **Write a record**. Individual pieces include section titles, labelled frames, swimlanes, two editable axes and a dot. The three completed walls share a fictional parcel collection service. **Idea wall** leads from interviews to an experiment. **Service blueprint** traces the visitor, front desk and backstage actions across the line of visibility. **System architecture** follows a reservation through a durable ledger, a queue and an SMS provider. Each wall has one presentation frame.

```mermaid
flowchart LR
    library["Object library"] --> kit["Nodes and connectors with fresh IDs"]
    kit --> board["One undoable insertion"]
    board --> scene["Canvas and text editor"]
    board --> topology["Rust topology and Mermaid"]
    board --> svg["SVG with shared fitted lines"]
    svg --> pdf["Frame pages in PDF"]
```

### Visual acceptance and renderer budgets

Each wall was inserted into an empty in-memory board. Review covered overview at 1024 × 768, working zoom at 1440 × 900 and presentation at 1920 × 1080 in both themes, including selection and text entry in WebKit and Chromium. The SVGs, browser PDFs and PDFs from the desktop Rust converter were rendered for inspection. All three saved documents survived Rust parse, serialisation and reparse with equal content and roles on every shape. Chromium ran on macOS. Native Windows rendering remains unmeasured.

Seeded mixed boards, 1440 × 900 window, DPR 2. Frame intervals are p95 milliseconds. Pan spans fit, 10%, 40% and 100%. Drag moves 200 selected items.

| Host | Items | First paint | Idle | Pan | Zoom | Drag fps / dropped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop WKWebView | 10,000 | 83 ms | 18 | 18–19 | 20 | 60 / 0 |
| Desktop WKWebView | 25,000 | 287 ms | 18 | 18–19 | 19 | 59.9 / 0 |
| Headed WebKit | 10,000 | 152 ms | 18 | 18–19 | 19 | 60 / 0 |
| Headed WebKit | 25,000 | 525 ms | 18 | 18–19 | 19 | 59.9 / 1 |

The 25k interval, 10k first-paint and drag budgets passed in those runs. The strict 10k interval target of 16.7 ms remains open. The starting revision under the same headed DPR 2 harness measured 202 ms first paint and 27 ms zoom p95 at 10k, and 730 ms and 19 ms respectively at 25k. A paired repeat on the finished revision measured 165 ms first paint and 19 ms zoom p95 at 10k, and 546 ms and 19 ms at 25k. Intermediate runs also included a 29 ms zoom at 25k and DPR 1. Repeated text measurements now use a bounded cache. While pinching, object bitmaps use at most two pixels per world unit. The settle frame restores exact resolution.

### Watch out for

Fixed-size objects have a finite writing area. Very long passages or an explicitly oversized font can exceed it. Resize the object to keep the complete text visible. PDF uses installed system fonts for vector output. Browser preview produces a raster PDF. The four recent entries are device-local. Boards use the existing JSON Canvas extensions. Older clients can display unfamiliar shapes with their generic fallback. The stored kind `service` still represents a predefined subprocess. The new service component is `component`.

### Sources

The repository's [Mural workshop research](research/mural.md), [stage design](../DESIGN.md#the-board-stage) and [board benchmark method](performance.md#board-rendering) informed this pass. The silhouettes, assemblies and example walls were drawn for UnboundSlate. No external assets or dependencies were added.
