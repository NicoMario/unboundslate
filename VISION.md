# Vision

What we build, why, and how we decide. For the design system see [DESIGN.md](DESIGN.md), for how to work in the code see [AGENTS.md](AGENTS.md), for what comes next see [ROADMAP.md](ROADMAP.md). Every claim about the current state links to the doc that measures it.

## The problem

People who run client workshops, juggle several projects or build with AI agents keep their work in five or more tools: notes in one, PDF highlights and handwriting in another, whiteboards in a third, tasks in a tracker, time in a calendar. Each tool owns its data in its own cloud. Two things break:

- **The person loses the thread.** The sketch from the workshop, the highlighted requirement in the client's PDF and the task that came out of both live in three places with no links between them.
- **The agent sees almost nothing.** An AI agent can read a Markdown file, but not a Mural board, a OneNote ink stroke or a Jira filter. Where tools do add agents, the agent writes straight into the cloud copy, without a reviewable diff, and the AI is metered in credits.

At the same time the cloud tools are getting heavier and pricier (acquisitions, guest-seat limits, AI credits), and none of them handles big boards well: Miro, FigJam and Excalidraw report slowdowns from roughly 1,000 to 5,000 objects ([research/strategy.md](docs/research/strategy.md)).

## The product in one paragraph

UnboundSlate is a local-first desktop app for macOS and Windows (Tauri v2, a Rust core, a React 19 UI) that puts knowledge (Obsidian, OneNote, Notion), an infinite whiteboard (Mural, Miro), work tracking (Linear, Trello, Jira), a calendar and databases into **one folder of plain files**: Markdown with YAML frontmatter, JSON Canvas boards and non-destructive annotation layers next to the original PDFs. A built-in Model Context Protocol (MCP) server lets agents such as Claude Code, Codex or Cursor read and write all of it, and every agent write supports a dry run, lands in an audit log and can be undone with one step.

## Who it is for

- **Consultants and facilitators** who run client workshops, annotate client documents and turn both into decisions and tasks, often across several clients at once (the client scope on every screen exists for them).
- **Founders and small AI-first teams** who want their agents to work on the same notes, boards and tasks they do, with a review step before anything changes.
- **Obsidian users** who want boards, work views, a calendar and agent access on top of the vault they already have, without converting a single file ([docs/knowledge.md](docs/knowledge.md)).

It is not yet for teams that need live co-editing, permissions or a mobile app; see *Non-goals* and [ROADMAP.md](ROADMAP.md).

## Product principles

1. **Local-first, plain open files.** The vault folder is the source of truth. Notes are CommonMark with YAML frontmatter, boards are [JSON Canvas 1.0](https://jsoncanvas.org/) with documented extensions, PDF marks live in `*.annotations.json` next to an untouched PDF. The index, caches and the lock are derived and can be rebuilt at any time. You can open the same folder in Obsidian, edit it in any editor and put it under Git. Unknown frontmatter keys and the original spelling survive every write; an unedited part of a file stays byte for byte.
2. **Agent-native, and reversible.** Everything a person can read, an agent can read over MCP; everything an agent can change goes through one pipeline: **dry run → write under the vault lock → audit log → undo** ([docs/ai-readiness.md](docs/ai-readiness.md)). Agents never get a side door.
3. **One vault across knowledge, canvas, work and calendar.** A task is one file, shown on the board, in the outline, on the Gantt, on a whiteboard card and as a calendar block. A whiteboard compiles to clusters, labelled edges and Mermaid, so the sketch is part of the knowledge, not a picture of it.
4. **Radically simple.** One primary action per screen, navigation as one row of text, one command line (Cmd+K on macOS, Ctrl+K on Windows) for everything else. Power sits behind the keyboard and in context, not in toolbars and badges.
5. **Measurably fast, with published budgets.** Every speed claim has a number, a method and a "before" in [docs/performance.md](docs/performance.md): for example note switch p95 1.5 ms and full-text search p95 32.7 ms at 50k notes, a 60 fps target for 10,000-item boards, with frame times reported separately for pan, zoom and drag. A change that breaks a budget does not ship.
6. **Beautiful and calm.** A strict grid of hairlines instead of cards, square corners, light Geist type, numbers set like telemetry, two themes of equal quality, and a warm paper stage for the whiteboard ([DESIGN.md](DESIGN.md)).
7. **Cross-platform.** macOS and Windows are both first-class. Platform-specific code is gated and has a Windows implementation or a documented fallback; see [platform support](docs/platforms.md).
8. **Open source.** GNU AGPL v3.0 or later ([LICENSE](LICENSE)); only AGPL-compatible dependencies, third-party work credited in [NOTICE](NOTICE).
9. **Private by default.** No telemetry. On-device models (EmbeddingGemma for semantic search, the system OCR where available) instead of cloud AI credits. Sync is end-to-end encrypted. The MCP server listens on `127.0.0.1` with a bearer token ([SECURITY.md](SECURITY.md)).

## What makes it different

From the 24 teardowns in [docs/research/](docs/research/), condensed in [research/strategy.md](docs/research/strategy.md). An idea counts only if it uses something incumbents structurally cannot do: local files, on-device models, one vault across tools, and the dry-run/undo pipeline.

| Idea | Why the incumbents cannot simply copy it |
| --- | --- |
| **Ghost layer** (W1, K2): agent and AI proposals appear in place, as translucent stickies or dashed cards, to accept or reject one by one | Rivals describe a plan in prose or write directly; we already have dry runs for every write |
| **A board that stays fast at 10,000+ items** (W7), with published benchmarks | Cloud whiteboards degrade at 1–5k objects; ours is measured at 10k–25k ([performance.md](docs/performance.md#board-rendering)) |
| **On-device clustering, summaries and memory across workshops** (W8, W9) | Free, offline, from the local index; rivals send content to the cloud and charge credits |
| **Workshop flow**: facilitator display, runnable workshop scripts, a board that turns what the room says into draft stickies (W2–W4) | Templates elsewhere are static layouts; transcription stays on the device |
| **Synthesis into the vault with links back** (W5): decisions and tasks reference the stickies they came from | Others export a PDF and lose the relations |
| **Work on plain files at Linear speed** (K1, K5): an optimistic store, and every `- [ ]` line in any note is a task | Nobody else has both the speed and the open files |
| **One local query language** over frontmatter (K4, N2), and a sentence compiles to a visible query | JQL is cloud-bound; Dataview, Bases and Tasks are three syntaxes |
| **Open an Obsidian vault and get its power back** (N1): `.obsidian/`, Bases and Dataview blocks proposed as databases and views, as a dry run | Switching costs disappear |
| **Sandboxed extensions** (N3) whose writes go through dry run, audit and undo; code pinned by hash outside the vault | Community plugins elsewhere run with full access |
| **Version history for every file without a cloud** (N4), plus Git commits when synced | Sold as a paid sync elsewhere, or kept on a vendor's servers |

Which of these are built, and how well, is tracked honestly in [docs/parity.md](docs/parity.md).

## Non-goals

What we deliberately do not chase (from [research/strategy.md](docs/research/strategy.md#what-we-deliberately-do-not-chase), plus the product rules above):

- **Thousands of shape packs.** A searchable icon set plus agent-drawn diagrams from Mermaid covers the need.
- **A plugin marketplace before the sandbox is complete.** Extensions grow through the sandbox in [docs/extensions.md](docs/extensions.md), not around it.
- **Cloud AI credits.** On-device first; bring your own model for the rest.
- **Cloning anyone's look.** We compete on quality and never copy other products' assets, logos or colours.
- **A proprietary file format or a required account.** The app must stay useful with nothing but a folder.
- **Telemetry**, also not "anonymous" or opt-out.
- **Hidden agent writes.** No feature may change files on an agent's behalf outside the dry-run/audit/undo pipeline.
- **Feature lists without depth.** Matching a checkbox on a competitor's pricing page is not a goal; the comparison that counts is what a user can do and feel ([docs/audit-2026-11-26.md](docs/audit-2026-11-26.md)).

## How decisions are made

```mermaid
flowchart LR
    idea["Idea or gap<br/>(issue, teardown, audit)"] --> fit{"Fits the principles?<br/>files · agents · one vault · simple"}
    fit -- no --> drop["Non-goal or later"]
    fit -- yes --> plan["Plan in the area doc<br/>with a measurable target"]
    plan --> build["Build"]
    build --> gates{"Gates green?<br/>tsc · tests · build · cargo test · clippy 0<br/>budgets · byte-exact round trip"}
    gates -- no --> build
    gates -- yes --> doc["Area doc: Before / Now / Watch out for / Sources<br/>parity.md row: ✅ / ◐ / ✗"]
    doc --> ship["Merge"]
```

- **Measurable gates, not opinions.** A change is done when the gates in [CONTRIBUTING.md](CONTRIBUTING.md) pass, the performance budgets in [docs/performance.md](docs/performance.md) hold, and the area's acceptance criteria are measured and written down with how they were measured.
- **Honest parity.** [docs/parity.md](docs/parity.md) is the binding backlog. A row turns ✅ only when it is built, tested and documented; ◐ names what is missing; "not measured" stays ◐. A tool counts as replaceable only when all its rows are ✅. The README and this file never claim more than parity does.
- **Compare with the tool people actually use.** Audits such as [docs/audit-2026-11-26.md](docs/audit-2026-11-26.md) say better, equal or worse per tool, with evidence.
- **Files win.** When convenience and file fidelity conflict, the file wins: no rewriting of a user's note beyond what the change needs.
- **Smallest reversible step.** Prefer the change that can be undone, previewed and reviewed; agents and people get the same Undo.

## Sources

- The original requirements specification and branding concept (German, now superseded by this file, [DESIGN.md](DESIGN.md), [ROADMAP.md](ROADMAP.md) and [docs/parity.md](docs/parity.md), which keeps their requirement IDs).
- [docs/research/strategy.md](docs/research/strategy.md) and the teardowns in [docs/research/](docs/research/), which link every external source.
- [docs/audit-2026-11-26.md](docs/audit-2026-11-26.md), [docs/performance.md](docs/performance.md), [docs/ai-readiness.md](docs/ai-readiness.md), [brand/README.md](brand/README.md).
- No other external studies, videos or pages were used for this file.
