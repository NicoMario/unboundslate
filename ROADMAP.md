# Roadmap

An honest, public roadmap. It is derived from [docs/research/strategy.md](docs/research/strategy.md) (what to build and why) and [docs/parity.md](docs/parity.md) (what is built, row by row, with ✅ built and tested · ◐ partly built · ✗ missing). It promises **no dates**: the durations in the strategy's plan are planning estimates, not commitments. When this file and parity.md disagree, parity.md wins.

Where we stand today, per tool (better / equal / worse): [docs/audit-2026-11-26.md](docs/audit-2026-11-26.md). The short version: ahead on big boards, file ownership, agent safety and local speed; behind everywhere on real-time collaboration, mobile and iPad, publishing and sharing, and an extension ecosystem.

```mermaid
flowchart LR
    subgraph now["Now"]
        n1["Ghost layer for agent edits"]
        n2["Windows support"]
        n3["Work: query language, ghost cards"]
        n4["Obsidian power import, sentence to view"]
    end
    subgraph next["Next"]
        x1["More runnable workshop scripts, two-display verification"]
        x2["The board listens (transcription)"]
        x3["Cycle burn-up and cooldown"]
        x4["Signed builds, GitHub App"]
    end
    subgraph later["Later (foundations)"]
        l1["Real-time collaboration, QR join"]
        l2["iPad / mobile capture and ink"]
        l3["Publishing, sharing, permissions"]
        l4["Extension points beyond commands"]
    end
    now --> next --> later
```

## Shipped (summary)

The foundations and the sprint of 26 November 2026 are built and measured: Rust core and MCP server, knowledge base with a byte-exact editor, PDF annotation, boards with rendering engine v4 (published pan, zoom and drag measurements at 10k and 25k items), facilitation, templates and on-device board AI, work board v4 with an optimistic store, databases, importers, Google Calendar and GitHub sync, end-to-end encrypted sync, version history, inline comments and a first sandboxed extension slice. Details and the open rows of each: [docs/parity.md](docs/parity.md).

Downloadable preview releases (unsigned, macOS and Windows), the command-line tool `unboundslate-cli` and the full app in a browser (`unboundslate-cli serve`). [Releases](docs/releases.md)

The object library, direct process drawing and a guided offline approval workshop are available in Canvas. Work supports reviewed Kanban paste, inbox triage, cycle capacity and blocker tracing. [Canvas](docs/canvas.md) · [Work](docs/work.md)

## Now

Being built or next in line, in the order the strategy sets.

| Item | Why now | Parity rows |
| --- | --- | --- |
| **Ghost layer** for agent and AI edits on the board (W1) | The single most reusable idea: the same accept/reject surface serves board AI, work AI, agent writes and extensions | [Ghost layer](docs/parity.md#gaps-found-in-the-november-2026-research) ◐ (guided workshop proposals support partial acceptance; general `edit_canvas` review remains open) |
| **Ghost cards** on the work board (K2) and the **query language** over frontmatter (K4) | Agent proposals in the exact column; one query syntax for filters, views, rules and MCP | [Query language](docs/parity.md#gaps-found-in-the-november-2026-research) ✗ |
| **Windows support** | macOS and Windows are both first-class; OCR and the keychain were macOS-only | [platform support](docs/platforms.md); [OCR of handwriting](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ◐ |
| **Obsidian power import** (N1) and **a sentence becomes a view** (N2) | Bases and Dataview blocks are shown as raw text today | [Obsidian Bases and Dataview](docs/parity.md#gaps-found-in-the-november-2026-research) ✗ |
| **Board polish**: shapes, connectors and frames in the stage v4 look | The object library, paper formats and direct process drawing are available. Stage polish and board accessibility remain open. | [Calm stage](docs/parity.md#gaps-found-in-the-november-2026-research) ◐ |
| **Contributor docs and open-source readiness** | The repository is about to go public | [Open-source readiness](docs/parity.md#non-functional-requirements) ◐ |

## Next

| Item | Parity rows |
| --- | --- |
| **Facilitator display** on a second screen (W3) and **workshop autopilot** (W4) | [Summon / Follow / presenter view](docs/parity.md#gaps-found-in-the-november-2026-research) ◐ (presenter window built, not yet tried on two physical screens) |
| **The board listens** (W2): on-device transcription into draft stickies; **meeting notes on device** (N6) | [Transcription of recordings](docs/parity.md#gaps-found-in-the-november-2026-research) ✗; [Time-synced audio](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ✅ without transcription |
| **Cycle burn-up and cooldown** after calendar-based capacity planning (K6) | [Cycles](docs/parity.md#epic-3-work-jira-linear-trello-github) ◐ |
| **Checkbox tasks everywhere on the board** (K5) | [Checkbox tasks from notes](docs/parity.md#epic-3-work-jira-linear-trello-github) ◐ |
| **Mermaid in notes** rendered; **Mermaid paste becomes shapes** on the board | [Mermaid code blocks](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ✗; [Mermaid paste](docs/parity.md#gaps-found-in-the-november-2026-research) ✗ |
| **Canvas accessibility**: an off-screen list of visible items for screen readers | [Canvas accessibility](docs/parity.md#non-functional-requirements) ✗ |
| **Measure the open non-functional budgets**: cold start < 800 ms, RAM < 250 MB in the desktop app | [Cold start, note switch, RAM](docs/parity.md#non-functional-requirements) ◐ (not measured in the app) |
| **Signed and notarised builds**, a **GitHub App** instead of personal tokens | [Signed app](docs/parity.md#non-functional-requirements) ✗; [GitHub App](docs/parity.md#epic-3-work-jira-linear-trello-github) ✗ |
| **AI triage suggestions**, time-in-status and project insights | [Triage inbox](docs/parity.md#gaps-found-in-the-november-2026-research) ◐ (manual triage is available in Work → Planning) |

## Later (foundations)

| Item | Parity rows |
| --- | --- |
| **Real-time collaboration**: collaboration-ready board model first (per-item versions, fractional order, tombstones), then a local relay for **joining by QR code** on the local network (W6), then a hosted relay | [Real-time multi-user editing](docs/parity.md#epic-2-canvas-mural) ✗; [Follow-me mode](docs/parity.md#epic-2-canvas-mural) ✗; [Visitor links, cursors](docs/parity.md#gaps-found-in-the-november-2026-research) ✗ |
| **Team spaces, roles and permissions**; page status workflow | [Team spaces](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ✗; [Page status](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ◐ |
| **iPad and mobile**: capture, pen with pressure, ink as vector data with time (N5) | [Apple Pencil / iPad](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ✗; [iOS / iPadOS companion](docs/parity.md#non-functional-requirements) ✗ |
| **Publishing and share links** | [Publish to the web](docs/parity.md#gaps-found-in-the-november-2026-research) ✗ |
| **Extension points beyond commands**: views, blocks, database views, formula functions, importers, MCP tools | [Extensions](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ◐ ([extensions.md](docs/extensions.md)) |
| **Memory across workshops** (W9), agent-written daily briefing (N9) | Builds on semantic search ([Semantic search](docs/parity.md#epic-1-knowledge-obsidian-onenote-confluence) ✅) |
| **Linux builds** | The core is portable; not a current target |

## Not planned

See [VISION.md § Non-goals](VISION.md#non-goals): thousands of shape packs, a plugin marketplace before the sandbox, cloud AI credits, cloning anyone's look, telemetry.

## How this file changes

An item moves only when its parity rows move. A workstream that ships updates its area doc and parity.md first, then this file. Suggestions: open a feature request ([.github/ISSUE_TEMPLATE/feature_request.md](.github/ISSUE_TEMPLATE/feature_request.md)) and say which principle in [VISION.md](VISION.md) it serves.
