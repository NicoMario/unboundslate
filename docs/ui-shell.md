# UI shell and design system v3 (Phase 2, steps 1–2)

## Before

Phase 1 shipped a plain React three-pane shell: a sidebar with client list, section list and import buttons, a node list, a reading view and an inspector. It used the v1 tokens (Obsidian `#0F1117`, Cobalt, Inter, JetBrains Mono), rounded bordered cards, pill chips and a light/dark toggle. That was enough to look at the Rust engine, but it was a generic file browser. The approved direction from the design canvas (page "v3 · Product") is a calm, telemetry-like product with one next step per screen, and the v2/v3 reviews explicitly rejected the card-and-sidebar look.

## Now

### Design system

All tokens live in `src/styles.css` (Tailwind v4 `@theme`). Dark only; light mode is deferred.

| Token | Hex | Use |
| --- | --- | --- |
| `void` | `#050607` | App background |
| `carbon` | `#0C0E11` | Selected rows, overlays, toasts |
| `graphite` | `#16191E` | Raised (hover on carbon) |
| `line` | `#1B1F25` | 1 px hairlines between rows and regions |
| `rule` | `#23272E` | Stronger hairline: command line, timeline rails |
| `edge` | `#3A414C` | Outlines of objects and secondary buttons |
| `bone` | `#F2F3F5` | Text and the one primary button (Void text) |
| `soft` | `#C9CDD4` | Body text on carbon |
| `steel` | `#8A919C` | Secondary text (6.6:1 on Void) |
| `dim` | `#5E6570` | Tick labels only, never content |
| `signal` | `#38BDF8` | Nodes, focus, live state |
| `amber` | `#F5A524` | Deadlines, blockers, warnings |
| `verified` | `#34D399` | Done, synced, healthy |

Type: Geist (UI, weights 200–500), Geist Mono (numbers, times, paths), Newsreader (reading mode), all bundled through `@fontsource-variable/*`, no CDN. Corners are 0–2 px (every `--radius-*` token is capped at 2 px). Shared primitives are in `src/components/ui.tsx`: `PrimaryButton`, `SecondaryButton`, `TextAction`, `Telemetry`, `Tabs`, `Dot`, `ScoreBar`, `Empty`.

Rules kept from the review: no rounded bordered cards, no pill chips, no sidebar navigation lists, no greeting headlines, no "AI suggestion" cards, no gradients, glow or emoji, and mono uppercase only for the single task key in the inspector.

### Shell

```mermaid
flowchart TB
    subgraph shell["App.tsx"]
        top["TopBar<br/>Today · Work · Knowledge · Canvas · Calendar<br/>client scope · clock"]
        screen["Screen<br/>Today | Work | Knowledge | Canvas | Calendar | Agents"]
        cmd["CommandLine (bottom)<br/>⌘K opens CommandOverlay"]
        toast["Toast<br/>result + Undo"]
    end
    store[("zustand store<br/>scope, screen, priorities,<br/>time blocks, nodes, undo stack")]
    rust["Tauri commands<br/>client_priorities · time_blocks · list_nodes<br/>get_node · upsert_task · trash_node · restore_node"]
    top --> store
    screen --> store
    cmd --> planner["planner.ts<br/>sentence → plan"] --> exec["execute.ts<br/>run steps, record Undo"] --> rust
    store --> rust
    rust -- vault-event --> store
```

- **Top bar:** navigation as one line of text, client scope (persisted) and clock on the right. The window uses `titleBarStyle: Overlay`; the bar starts after the traffic lights and its empty areas drag the window (`data-tauri-drag-region`, permission `core:window:allow-start-dragging`).
- **Command line:** one input at the bottom for commands, capture and questions. ⌘K toggles the overlay, ⌘Z undoes the last change (outside text fields), ⌘1–⌘5 switch screens.
- **Today:** four telemetry numbers (time left in the running block or until the next one, priorities due or scheduled today, planned hours vs. free time in a 09:00–17:00 day, things that need attention = overdue or blocked within 7 days). "Now" is the task of the running time block, else the highest-ranked unblocked task. Its reasons come from the priority engine (due date, what it unblocks, rank and score). One primary action: **Start focus** (sets the task to `in_progress`, with Undo, and starts a focus timer). The right column is today's sequence of time blocks.
- **Work:** object tree (client → project, counts), telemetry (open, blocked, days to the next deadline or overdue count), and three views. Table: issue number, task, state, due, priority bar. Board: columns by status with drag and drop (writes the status, with Undo). Timeline: bars end on the due date and span the estimate (8 h = 1 day), with Signal lines from a blocker to what it blocks. The inspector shows schedule, due date, estimate, GitHub, the score breakdown (manual, client tier, deadline, leverage) and connected nodes.
- **Knowledge:** tree of documents by folder with a **Pages · Graph** switch. A page opens in the hybrid editor (Newsreader, autosave) with a Markdown source tab; PDFs open in the annotation viewer; backlinks, links and unlinked mentions on the right. Details: [knowledge.md](knowledge.md).
- **Canvas:** the board rendered from its live Mermaid topology (Mermaid 12, lazy-loaded, themed to the tokens, `securityLevel: "strict"`), and "What agents read": areas, elements, flows, live cards and the Mermaid source. Primary action: **Copy Mermaid**.
- **Calendar:** read-only day view of the time blocks with previous/next day.
- **Agents** (⌘K → "agents", or "Connect an agent" on Today): MCP endpoints, token, tools and index counts.

### Command: sentence → plan → Run → Undo

```mermaid
sequenceDiagram
    participant U as User
    participant O as CommandOverlay
    participant P as planner.ts
    participant E as execute.ts
    participant R as Rust core
    U->>O: "Draft offer for Acme fri 2h p1"
    O->>P: plan(text, clients, tasks, scope, now)
    P-->>O: steps [create_task …], notes [No conflicts, writes clients/acme-corp/tasks/draft-offer.md]
    O-->>U: Plan · 1 step (nothing changes yet)
    U->>O: Run ⏎
    O->>E: runPlan(steps)
    E->>R: upsert_task {title, client, due_date, duration_minutes, priority_score}
    R-->>E: NodeSummary
    E->>E: push Undo (trash_node path)
    E-->>U: Toast "Created …" · Undo
    U->>E: ⌘Z / Undo
    E->>R: trash_node(path) → .unboundslate/trash/<time>/…
```

What the planner understands today:

| Input | Result |
| --- | --- |
| `Draft offer for Acme fri 2h p1 #sales` | Create task: client (known name, first word after `for`/`@`, else the current scope), due date (`today`, `tomorrow`, weekdays, `next fri`, `next week`, `in 3 days`, `3 Dec`, `2.1.`, `2026-12-24`), duration (`90m`, `1.5h`), priority (`p1`/`!high` = 90, `p2` = 70, `p3` = 40), tags. Warns about past dates, duplicate titles and unknown clients. |
| `done webhook`, `start deploy eu`, `move #142 to review` | Status change on the best-matching open task (title words, issue number). Shows what it unblocks or that it is still blocked. |
| `work`, `go to calendar`, `agents` | Navigation |
| `open rfp review`, `find webhook`, `What is blocking the pilot?` | Hybrid search, ↑↓ and ⏎ to open |
| `open vault`, `demo`, `import obsidian`, `import onenote`, `rescan` | Vault actions |

### New Rust commands

| Command | Module | Purpose |
| --- | --- | --- |
| `time_blocks(date?)` | `core/schedule.rs` | Blocks of one day from the `blocks:` list of `type: event` notes, tasks resolved like links. |
| `trash_node(path)` | `Vault::trash_file` | Moves a file to `.unboundslate/trash/<timestamp>/<path>` and drops it from the index. Used by Undo; nothing is deleted. |
| `restore_node(trash_path, path)` | `Vault::restore_file` | Moves it back and re-indexes. |

### How to work on the UI

```bash
npm run tauri dev                         # the real app (UNBOUNDSLATE_CONFIG_DIR=<dir> keeps your config untouched)
npm test                                  # planner unit tests (Vitest)
npm run dev                               # then open http://localhost:1420/preview.html?screen=work&now=2026-11-25T09:40
```

`preview.html` runs the UI in any browser with the Tauri bridge mocked by `src/dev/preview.ts` and demo-vault fixtures (`src/dev/fixtures.json`, regenerated with `node scripts/gen-fixtures.mjs`). Query parameters: `screen`, `scope`, `now` (fixed clock). Writes only change the in-memory fixtures. It is not part of the production build. Headless screenshots work with Playwright WebKit, the same engine as the macOS webview.

## Watch out for

- **The planner is rule-based and English-only.** It runs in the UI for now; Phase 3 moves NLP quick-capture into Rust (shared with agents and the Quick-Capture window) behind the same `Step` shape. It does not call a language model.
- **Undo lives in memory** and is lost when the app quits. Status undo restores the previous status; create undo moves the file to `.unboundslate/trash/`, which is never emptied automatically.
- **Time blocks are read-only.** Writing blocks (drag and drop, Google Calendar) is Phase 5. "Free time" assumes a 09:00–17:00 day (`DAY_START`/`DAY_END` in `Today.tsx`).
- **Timeline bars are derived** (due date minus estimate); tasks have no start date yet.
- **Canvas is a rendering** of the topology, not an editor. The interactive canvas is Phase 4.
- **Focus timer** is session state only; it is not logged anywhere yet.
- **Fixtures** in `src/dev/fixtures.json` (and `src/dev/acme-rfp.pdf`) come from the demo vault. Regenerate them when the demo vault changes: `node scripts/gen-fixtures.mjs`.
- **Bundle size:** Mermaid adds about 4 MB of lazy chunks; they load only on the Canvas screen.

## Sources

- Design canvas, pages "v3 · Product" (screens Today, Work, Command, Canvas) and "v2 · Brand & Product" (brand kit): (design canvas, not public)
- Tailwind CSS v4 theme variables: https://tailwindcss.com/docs/theme
- Geist and Geist Mono via Fontsource: https://fontsource.org/fonts/geist, https://fontsource.org/fonts/geist-mono
- Tauri v2 window customization (drag regions, `core:window:allow-start-dragging`): https://v2.tauri.app/learn/window-customization/
- Tauri v2 IPC mocks (`@tauri-apps/api/mocks`): https://v2.tauri.app/develop/tests/mocking/
- Mermaid configuration and theming (`base` theme, `themeVariables`, `securityLevel`): https://mermaid.js.org/config/theming.html
- Vitest: https://vitest.dev/
- No studies or YouTube videos were used.
