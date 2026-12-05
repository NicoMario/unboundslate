# Documentation map

Every area doc is a changelog with the sections *Before*, *Now*, *Watch out for* and *Sources* ([AGENTS.md § Documentation rule](../AGENTS.md#documentation-rule)). Start at the top; go to the area you touch.

## Start here

- [VISION.md](../VISION.md) — the problem, the product, principles, what makes it different, non-goals, how decisions are made.
- [DESIGN.md](../DESIGN.md) — the design system: tokens, type, components, layout, board stage, motion, DON'Ts, review checklist.
- [AGENTS.md](../AGENTS.md) — for AI coding agents and humans: project map, build and test, gates, rules.
- [CONTRIBUTING.md](../CONTRIBUTING.md) — how to contribute, gates, conventions, synthetic data.
- [contribution-pipeline.md](contribution-pipeline.md) — issues, pull requests, CI stages, security model, nightly checks, releases and repository settings as code; [GOVERNANCE.md](../GOVERNANCE.md) — roles and decisions.
- [ROADMAP.md](../ROADMAP.md) — Now / Next / Later, linked to parity rows.
- [architecture.md](architecture.md) — system overview, every core area, data model and where data lives.
- [parity.md](parity.md) — the binding backlog: every requirement with an honest ✅ / ◐ / ✗.
- [SECURITY.md](../SECURITY.md) and [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md).

## Product areas

- [ui-shell.md](ui-shell.md) — the shell, design system v3 and light mode history, command line, screens.
- [knowledge.md](knowledge.md) — editor with byte fidelity, transclusions, PDF annotation, graph, Obsidian fidelity, version history, inline comments.
- [conventions.md](conventions.md) — vault conventions, checkbox tasks, navigation and the command line rules.
- [databases.md](databases.md) — databases on Markdown: properties, views, relations, formulas.
- [canvas.md](canvas.md) — the whiteboard: tools, agent-readable topology, direct process drawing, guided approval workshops and rendering benchmarks.
- [canvas-stage.md](canvas-stage.md) — the board stage v4: paper formats, searchable object library, assemblies, example walls and full-screen stage.
- [work.md](work.md) — daily Kanban, meeting-note capture, cycle planning with calendar capacity, milestone dependencies and GitHub Issues.
- [work-automation.md](work-automation.md) — Trello and Jira parity: board details, story points, milestones, recurrence, rules.
- [calendar.md](calendar.md) — Google Calendar two-way sync, time blocking, smart schedule, meeting notes.
- [ai-readiness.md](ai-readiness.md) — agent writes with dry run, audit and undo, data safety, semantic search, OCR, agent tooling.
- [extensions.md](extensions.md) — the extension architecture and the first sandboxed slice.
- [import.md](import.md) — importers: Trello, Jira, Miro, Mural, ICS, Notion (plus Obsidian and OneNote).
- [vault-continuity.md](vault-continuity.md) — existing Obsidian folders, Drive storage, portable weekly reviews and replacement checks. The [contributor handoff](vault-continuity.md#continuing-development) gives entry points and repeatable tests.
- [onboarding.md](onboarding.md) — first launch, vault management, cloud-synced folders.
- [sync.md](sync.md) — end-to-end encrypted multi-device sync and the vault as a Git repository.

## Platform and performance

- [platforms.md](platforms.md) — platform support: macOS and Windows, CI, per-platform gaps.
- [releases.md](releases.md) — downloadable builds (unsigned), the command-line tool and the app in the browser (`unboundslate-cli serve`).
- [performance.md](performance.md) — budgets, measurements and how to run the benchmarks (vault and board).

## Research

- [research/strategy.md](research/strategy.md) — synthesis of all teardowns: the 10× ideas and the prioritised roadmap.
- [research/canvas-rendering.md](research/canvas-rendering.md) — target architecture for 10,000+ board items at 60 fps.
- Whiteboards: [mural](research/mural.md) · [miro](research/miro.md) · [figjam](research/figjam.md) · [tldraw](research/tldraw.md) · [excalidraw](research/excalidraw.md) · [affine-edgeless](research/affine-edgeless.md) · [apple-freeform](research/apple-freeform.md)
- Knowledge: [obsidian](research/obsidian.md) · [onenote](research/onenote.md) · [notion](research/notion.md) · [affine](research/affine.md) · [logseq](research/logseq.md) · [anytype](research/anytype.md) · [appflowy](research/appflowy.md) · [craft](research/craft.md) · [heptabase](research/heptabase.md) · [capacities](research/capacities.md)
- Work: [linear](research/linear.md) · [trello](research/trello.md) · [jira](research/jira.md) · [github-projects](research/github-projects.md) · [plane](research/plane.md) · [height](research/height.md)

## Audits

- [audit-2026-11-26.md](audit-2026-11-26.md) — honest per-tool comparison (better / equal / worse) with measurements.
- [audit-2026-11.md](audit-2026-11.md) — data safety, performance and fidelity on copies of real-world vaults, and the hardening results.
