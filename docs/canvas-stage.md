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
| **Stickies** | Solid paper in six colours (`PAPER` in `src/board/stage.ts`: butter, coral, apricot, sage, sky, lilac) with dark ink (`#1D1A15`, ≥ 9:1 on every paper) in **both** themes, so a board reads like a wall of notes. Default 200 × 200 px. Text is set as large as fits (`fitText`: binary search over the wrapped line count measured with Geist), up to 1/9 of the note's side (22 px on a 200 px note). Author, tags and votes sit in a small footer in ink at 62 %. A short contact shadow (`--sticky-shadow`) gives depth — the one deliberate exception to "hairlines instead of cards", limited to paper on the stage. |
| **Dock** | One bar at the bottom centre: Select, Hand · Sticky, Text, Shapes, Line, Pen · Frame, Table, Icons, Image, Live card · Templates, Comment. Icons (lucide, 18 px, stroke 1.5), the key in the tooltip, the active tool in Bone on Graphite with a 1 px Signal mark. The Sticky tool opens a row of paper colours (the next sticky takes it), the Pen its colours, widths and dash. Shapes, Icons and Templates open their palettes above the dock. |
| **Board actions** | Comments, Export, Facilitate, Agents view and Stage float top right on `--stage-chrome`. |
| **Agents column** | Closed by default; **Agents view** opens it (remembered on this Mac). |
| **Stage** | **Stage** or ⌃⌘F: the window goes full screen, the top bar, board header, command line and agents column disappear; Esc (with nothing selected) or **Leave stage** returns. Leaving the Canvas screen leaves the stage. |

Code: `src/board/stage.ts` (store, paper colours, text fitting), `src/board/Dock.tsx`, the sticky branch of `src/board/BoardNode.tsx`, `.stage-field` and the stage tokens in `src/styles.css`, and minimal marked hooks (`// --- stage v4 ---`) in `BoardEditor.tsx`, `App.tsx` and `screens/Canvas.tsx`. Tauri permission `core:window:allow-set-fullscreen`.

## Watch out for

- This is the first pass. Shapes, connectors, frames and live cards still use the v3 look; the rendering engine, motion (animated zoom, inertia), facilitation and templates are separate workstreams (see [canvas.md](canvas.md)).
- Exports (`exportSvg.ts`) still draw stickies in the old tinted style until the export is updated to `PAPER`.
- The minimap colours stickies with the v3 presets, not the paper colours.
- `fitText` measures with a 2D canvas; in the browser preview without the font loaded the first measurement can fall back to the system font for one frame.

## Sources

- The Mural teardown in this repository, [research/mural.md](research/mural.md), and the canvas rendering study, [research/canvas-rendering.md](research/canvas-rendering.md), which link their own sources.
- [lucide](https://lucide.dev) icons (ISC licence), already bundled.
- No other external studies, videos or pages were used for this design pass.
