# Strategy: where UnboundSlate overtakes instead of catching up

Status: 26 November 2026. Synthesis of the 24 teardowns in this folder. Every claim about another product is sourced in its teardown; this file only draws conclusions.

## Before

Until this research the backlog ([parity.md](../parity.md)) measured UnboundSlate against its own specification. That told us what was *built*, not how far each area is from the best tool people actually use. Hands-on use showed that every category was still far behind in depth, polish, felt speed and beauty: the whiteboard is functional but neither strong, simple nor beautiful; the kanban is cramped; the knowledge side lacks the editor, navigation and organisation depth of Obsidian, OneNote and Notion.

## Now

### What the market looks like (November 2026)

```mermaid
quadrantChart
    title Where the incumbents sit
    x-axis Cloud-locked --> Local files
    y-axis Agents bolted on --> Agents native
    quadrant-1 Our target
    quadrant-2 Cloud AI suites
    quadrant-3 Classic SaaS
    quadrant-4 Local but manual
    Mural: [0.12, 0.55]
    Miro: [0.1, 0.6]
    FigJam: [0.1, 0.5]
    Notion: [0.15, 0.65]
    Linear: [0.25, 0.6]
    Jira: [0.08, 0.35]
    Trello: [0.1, 0.25]
    Obsidian: [0.9, 0.4]
    Logseq: [0.8, 0.2]
    AFFiNE: [0.55, 0.35]
    UnboundSlate: [0.9, 0.85]
```

Three movements matter more than any single feature:

1. **Everyone is adding agents.** Mural ships an MCP server, Figma's agent is GA in FigJam (19 Nov 2026), Notion has agents, Linear assigns issues to agents, Obsidian shipped a CLI, headless sync and official agent skills and has MCP "in progress". Our lead in "agents can read and write everything" will not last on its own. What stays ours: **plain files, dry run before every write, an audit log and one-click undo, on-device models without credit meters, and one vault across board, notes and work**.
2. **The cloud tools are getting heavier and pricier.** Bending Spoons bought Miro (closed 26 Oct 2026); Mural limits guests to its Business plan; AI is metered in credits everywhere; Height shut down (24 Sep 2025). Local, owned, fast software has a window.
3. **Nobody has solved big boards.** Miro reports slowdowns from about 1,000 objects, FigJam is capped by browser memory, Excalidraw has open lag issues at 4–5k elements. A board that stays at 60 fps with 10,000+ items is a visible, measurable advantage.

### The 10× ideas, by category

The rule for this list: an idea qualifies only if it uses something incumbents structurally cannot do (local files, on-device models, one vault across tools, the dry-run/undo pipeline) — not if it merely matches a feature.

#### Whiteboard (Mural, Miro, FigJam, Freeform) — priority 1

| # | Idea | Why it is 10×, not parity | Builds on |
| --- | --- | --- | --- |
| W1 | **Ghost layer for agent edits**: every agent or AI proposal (cluster, new stickies, layout) appears in place as translucent items you accept or reject one by one (⏎ / Esc / ⇥) | Miro's agents describe a plan in prose; FigJam's agent shows no reviewable diff. We already have dry runs — show them on the board | agent.rs dry run, audit log |
| W2 | **The board listens**: on-device transcription turns what the room says into draft stickies in a side lane, each with the quote and timestamp; the facilitator accepts with a key | Nobody does this; it removes the "scribe" role in a workshop and stays on the Mac | audio recording, local models |
| W3 | **Facilitator display + calm board**: notes, outline, timer and AI suggestions on the laptop; the big screen shows only the board | Mural's facilitator controls are on the same screen as the content | stage mode, second window |
| W4 | **Workshop autopilot**: a template carries a runnable script (timeboxes, private mode, voting, clustering); each step is one keypress to confirm; agents can edit the script | Templates elsewhere are static layouts | template v2 metadata |
| W5 | **Synthesis into the vault with links back**: decisions become a note and tasks whose lines reference the stickies; the board shows task status live | Mural/Miro export PDFs and lose the relations | Doc ↔ Canvas, card_to_doc |
| W6 | **Join by QR code on the local network**: clients add stickies and vote anonymously from a phone browser; no accounts, data never leaves the Mac | Hits the most-hated Mural/Miro pain (seats, guest plans, data residency) | later: local relay |
| W7 | **Unbounded native board with published benchmarks** (10k+ items at 60 fps) and importers from Mural/Miro exports | The incumbents degrade at 1–5k objects | rendering engine v4 |
| W8 | **On-device clustering and summaries**, free and offline | Rivals send content to the cloud and charge credits | EmbeddingGemma, lexical fallback |
| W9 | **Memory across workshops**: "similar to what Finance said in March" from the local index | Boards are islands in every other tool | semantic search |

#### Work (Linear, Trello, Jira, GitHub Projects, Plane)

| # | Idea | Why 10× | Builds on |
| --- | --- | --- | --- |
| K1 | **Optimistic in-memory work store** (< 16 ms per edit, background write, rollback) | Linear's core trick, on top of plain files nobody else has | work.rs |
| K2 | **Ghost cards**: agent/AI proposals sit in the exact column and slot as dashed tiles; ⏎ accepts | Same pattern as W1; Jira's and Linear's AI writes directly or in a side panel | dry run |
| K3 | **A composer that speaks capture**: paste a meeting note → ghost cards in the right columns and lanes | Trello's composer only splits lines | capture.rs |
| K4 | **One local query language** over frontmatter (JQL-like, evaluated in Rust in < 10 ms) for filters, lanes, saved views (as vault files), rules and MCP; natural language compiles to a visible query | JQL is slow and cloud-bound; Linear has no query language | index.rs |
| K5 | **Checkbox lines are tasks**: every `- [ ]` in any note is a first-class task, toggled by changing exactly one line | Obsidian Tasks needs a plugin, Linear/Jira need separate items | checklist.rs |
| K6 | **Cycles as Markdown files**, rollover offered as one reviewable change, capacity from the real calendar | Linear has cycles but not calendar capacity; nobody stores them as files | calendar sync |
| K7 | **Agents as assignees with autonomy per client** (propose / apply with undo / apply) and rules suggested from repeated moves in the audit log | Butler/Jira automation are hand-built; Linear agents are cloud-only | automation.rs, audit log |

#### Knowledge (Obsidian, OneNote, Notion, AFFiNE, Logseq, Anytype, AppFlowy, Craft, Heptabase, Capacities)

| # | Idea | Why 10× | Builds on |
| --- | --- | --- | --- |
| N1 | **Open the Obsidian vault and get its power back**: an agent reads `.obsidian/`, `.base` files and Dataview/Tasks blocks and proposes equivalent databases, views and templates as a dry run | Switching costs disappear; Obsidian power users run 10–40 plugins | importers, databases |
| N2 | **A sentence becomes a view, filter or template** instead of three query languages (Dataview, Bases, Tasks) | Obsidian and Notion require learning syntax | K4 query language |
| N3 | **Sandboxed extensions whose writes go through dry run / audit / undo**; "undo what this plugin did" is one click; code pinned by hash outside the vault | Obsidian runs plugins with full access and had a plugin-malware case in April 2026 | [extensions.md](../extensions.md) |
| N4 | **Version history for every file without a cloud**, plus git commits when synced, with a visual diff | Obsidian sells it as Sync; Notion keeps 7–90 days on its servers | snapshots, gitsync |
| N5 | **Ink as open vector data with time**: recognised on device into a text layer agents read; agents can draw back | OneNote's ink is locked in a binary format | OCR, canvas ink |
| N6 | **Meeting notes fully on device**: transcript with time links → decisions and tasks with citations → time blocks; each step a dry run | Copilot and Notion AI need licences and the cloud | W2, calendar |
| N7 | **Reorganise with a visible plan**: "tidy this notebook" proposes moves, merges and link rewrites as one diff you tick | Notion AI and Copilot edit in place | agent pipeline |
| N8 | **A type is a database you can open** (Anytype) and **one block tree, two layouts** (AFFiNE: page body and canvas share block ids) | Our Doc ↔ Canvas already shares data; make it the default | databases, board.rs |
| N9 | **Agent-written daily note** as a briefing; evening cleanup turns open checkboxes into tasks | Replaces Periodic Notes + Templater + Dataview + Calendar | daily notes, K5 |

### Prioritised roadmap

Ordered by impact on those three gaps (whiteboard, kanban, knowledge), then by how much each step unlocks.

```mermaid
gantt
    title Roadmap after the November 2026 research
    dateFormat YYYY-MM-DD
    axisFormat %d %b
    section Canvas (P1)
    Stage v4 look, dock, full screen          :done, s1, 2026-11-26, 1d
    Rendering engine v4 (10k @ 60 fps)        :active, s2, 2026-11-26, 3d
    Facilitation suite (outline, timer, votes, laser) :active, s3, 2026-11-26, 3d
    Templates v2, tidy, cluster, board to backlog :active, s4, 2026-11-26, 3d
    Ghost layer for agent edits (W1)          :s5, after s4, 3d
    Facilitator display (W3), autopilot (W4)  :s6, after s3, 4d
    The board listens (W2)                    :s7, after s6, 5d
    Collaboration foundation, local QR join (W6) :s8, after s7, 10d
    section Work
    Board v4, DnD physics, optimistic store   :active, k1, 2026-11-26, 3d
    Keyboard grammar, filter bar, checkbox tasks :k2, after k1, 3d
    Query language (K4), ghost cards (K2)     :k3, after k2, 5d
    Cycles with calendar capacity (K6)        :k4, after k3, 4d
    section Knowledge
    Drag & drop files, hover preview, outline, daily notes, tabs :active, n1, 2026-11-26, 3d
    Version history + inline comments + extension slice :active, n2, 2026-11-26, 3d
    Obsidian power import (N1), sentence to view (N2) :n3, after n2, 5d
    Transcription and meeting notes (N6)      :n4, after s7, 5d
    Ink model and iPad companion (N5)         :n5, after n4, 15d
```

**Now (this session):** S1–S4, K1–K2 core, N1 core and N2 core — see the workstreams in the session plan and their sections in [canvas.md](../canvas.md), [work.md](../work.md) and [knowledge.md](../knowledge.md).

**Next:** the ghost layer (W1, K2) is the single most reusable idea: the same accept/reject surface serves board AI, work AI, agent writes and extensions. Then the facilitator display, the autopilot and the listening board, which together make a client workshop feel like nothing else.

**Later, as foundations:** real-time collaboration (CRDT-ready model first, then a local relay for the QR join, then a hosted relay), mobile/iPad capture and ink, publishing.

### What we deliberately do not chase

- **Shape packs in the thousands** (Miro's 4,700+): a searchable icon set plus agent-drawn diagrams from Mermaid covers the need.
- **A plugin marketplace before the sandbox exists**: Obsidian's history shows the cost.
- **Cloud AI credits**: on-device first; bring-your-own model for the rest.
- **Cloning anyone's look**: we beat quality, not copy assets, logos or colours.

## Watch out for

- The competitive picture moves monthly; Obsidian (MCP in progress) and Mural (MCP server) close the agent gap fast. Re-check the teardowns before each phase.
- Several teardowns could not fetch help centres (Mural, Miro) or review sites (G2, Capterra, Reddit); those claims are marked unverified in the teardown files.
- The roadmap durations are estimates for planning, not commitments.

## Sources

All sources are linked in the individual teardowns in this folder:
[mural](mural.md) · [miro](miro.md) · [figjam](figjam.md) · [tldraw](tldraw.md) · [excalidraw](excalidraw.md) · [affine-edgeless](affine-edgeless.md) · [apple-freeform](apple-freeform.md) · [canvas-rendering](canvas-rendering.md) · [obsidian](obsidian.md) · [onenote](onenote.md) · [notion](notion.md) · [affine](affine.md) · [logseq](logseq.md) · [anytype](anytype.md) · [appflowy](appflowy.md) · [craft](craft.md) · [heptabase](heptabase.md) · [capacities](capacities.md) · [trello](trello.md) · [jira](jira.md) · [linear](linear.md) · [github-projects](github-projects.md) · [height](height.md) · [plane](plane.md).
