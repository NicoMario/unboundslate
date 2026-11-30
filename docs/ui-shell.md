# UI shell and design system v3 (Phase 2, steps 1–2)

> The current design system, as a contributor reference, is [DESIGN.md](../DESIGN.md). This file keeps the history of the shell and of design v3 and light mode.

## Before

Phase 1 shipped a plain React three-pane shell: a sidebar with client list, section list and import buttons, a node list, a reading view and an inspector. It used the v1 tokens (Obsidian `#0F1117`, Cobalt, Inter, JetBrains Mono), rounded bordered cards, pill chips and a light/dark toggle. That was enough to look at the Rust engine, but it was a generic file browser. The approved v3 design direction is a calm, telemetry-like product with one next step per screen, and the v2/v3 reviews explicitly rejected the card-and-sidebar look.

## Now

### Design system

All tokens live in `src/styles.css` (Tailwind v4 `@theme`). Dark is the default; a light palette uses the same roles (see *Light mode* below).

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `void` | `#050607` | `#F5F6F7` | App background |
| `carbon` | `#0C0E11` | `#ECEEF1` | Selected rows, overlays, toasts |
| `graphite` | `#16191E` | `#FFFFFF` | Raised (hover on carbon) |
| `line` | `#1B1F25` | `#E1E4E8` | 1 px hairlines between rows and regions |
| `rule` | `#23272E` | `#D2D6DC` | Stronger hairline: command line, timeline rails |
| `edge` | `#5F6773` | `#7D8490` | Outlines of objects, secondary buttons and input underlines (3.55:1 on Void, ≥ 3:1 non-text) |
| `bone` | `#F2F3F5` | `#0B0D10` | Text and the one primary button (Void text) |
| `soft` | `#C9CDD4` | `#2A2F37` | Body text on carbon |
| `steel` | `#8A919C` | `#555C67` | Secondary text (6.6:1 on Void) |
| `dim` | `#7C838E` | `#646B76` | Quiet labels (counts, "Saved", placeholders); 5.3:1 on Void, AA for text |
| `signal` | `#38BDF8` | `#0369A1` | Nodes, focus, live state |
| `amber` | `#F5A524` | `#A8560A` | Deadlines, blockers, warnings |
| `verified` | `#34D399` | `#047857` | Done, synced, healthy |
| `wire` / `wire-dim` | `#3A414C` / `#5E6570` | `#B4BAC3` / `#8B929C` | Shape outlines and graph edges / default connectors |
| `sunk`, `faint`, `grid` | `#0A0C0F`, `#15181D`, `#1A1E24` | `#EEF0F2`, `#E6E9ED`, `#D9DDE2` | Meeting slots, lines next to a focus, the canvas dot grid |

Type: Geist (UI, weights 200–500), Geist Mono (numbers, times, paths), Newsreader (reading mode), all bundled through `@fontsource-variable/*`, no CDN. Corners are 0–2 px (every `--radius-*` token is capped at 2 px). Shared primitives are in `src/components/ui.tsx`: `PrimaryButton`, `SecondaryButton`, `TextAction`, `Telemetry`, `Tabs`, `Dot`, `ScoreBar`, `Empty`.

Rules kept from the review: no rounded bordered cards, no pill chips, no sidebar navigation lists, no greeting headlines, no "AI suggestion" cards, no gradients, glow or emoji, and mono uppercase only for the single task key in the inspector.

### Light mode

**Before.** The app was dark only. The v3 design defined one dark palette, and about 120 colours were written as hex values in components (canvas, graph, Gantt, calendar, PDF), so a second palette could not be applied.

**Now.** **Settings → Appearance** offers Dark (default), Light and Match macOS. The choice is stored on this Mac (`localStorage`), not in the vault, so it never syncs or reaches agents.

```mermaid
flowchart LR
    choice["Settings → Appearance<br/>dark · light · system"] --> store["localStorage<br/>unboundslate.theme"]
    store --> apply["initTheme() before the first render<br/>html[data-theme=light]"]
    mac["macOS appearance<br/>prefers-color-scheme"] -- "while 'Match macOS'" --> apply
    apply --> css["styles.css: same token names,<br/>light values"]
    css --> dom["Every component<br/>(classes, SVG var(--color-*))"]
    apply -- "theme event" --> canvas["Canvas-drawn views<br/>graph, minimap: cssColor()"]
```

- **One set of roles.** Components use token classes or `var(--color-*)` (also in SVG attributes, which WebKit resolves); nothing in the UI names a hex value for a token any more. `src/lib/theme.ts` sets `data-theme` on `<html>`, follows macOS while the choice is "system", and gives canvas-drawn views the resolved colours (`cssColor`, `useTheme`).
- **The light palette keeps the v3 rules:** paper instead of Void, ink (`bone` = `#0B0D10`) for text and for the single primary button, hairlines instead of cards, Signal only for nodes, focus and live state. Contrast as in dark: text ≥ 4.5:1 (bone 18:1, steel 6.2:1, dim 5.0:1 on Void), outlines ≥ 3:1 (edge 3.5:1), Signal 5.5:1.
- **Content colours stay as stored:** sticky and pen presets, PDF highlight colours and Google Calendar event colours are data in the files, so they look the same in both themes.
- Compare the five main views in the [dark and light screenshot gallery](../README.md#screenshots). To open Today in light mode, use `preview.html?screen=today&theme=light`.
- **Window and exports:** the window opens in its theme without a dark flash, and board exports use the current theme (see *Watch out for*).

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
- **Command line:** one input at the bottom for commands, capture and questions (`⌥Space` opens the same capture as a floating window from anywhere, see [work.md](work.md)). ⌘K toggles the overlay, ⌘Z undoes the last change (outside text fields), ⌘1–⌘5 switch screens.
- **Today:** four telemetry numbers (time left in the running block or until the next one, priorities due or scheduled today, planned hours vs. free time in a 09:00–17:00 day, things that need attention = overdue or blocked within 7 days). "Now" is the task of the running time block, else the highest-ranked unblocked task. Its reasons come from the priority engine (due date, what it unblocks, rank and score). One primary action: **Start focus** (sets the task to `in_progress`, with Undo, and starts a focus timer). The right column is today's sequence of time blocks.
- **Work:** object tree (client → project, counts), telemetry (open, blocked, late on plan or days to the next deadline) and five views of the same work items: Outline, Board, Gantt, Table and Matrix. The inspector edits start, due date and estimate (with Undo) and shows the schedule from the critical path. Details: [work.md](work.md).
- **Knowledge:** tree of documents by folder with a **Pages · Graph** switch. A page opens in the hybrid editor (Newsreader, autosave) with a Markdown source tab; PDFs open in the annotation viewer; backlinks, links and unlinked mentions on the right. Details: [knowledge.md](knowledge.md).
- **Canvas:** the interactive infinite canvas on the board, with "What agents read" (areas, elements, flows, frames, votes and the Mermaid source) beside it. Details: [canvas.md](canvas.md).
- **Calendar:** read-only day view of the time blocks with previous/next day.
- **Agents** (⌘K → "agents", or "Connect an agent" on Today): MCP endpoints, token, tools and index counts.
- **Onboarding** (first launch, and Settings → Vault → New vault… / Open another folder…): full window, one bright action per step: where the files live (new empty vault with cloud-folder suggestions, existing folder, sample data), the conventions of an existing folder, then optional appearance, agent command and GitHub sync. Esc goes back while no vault was opened. Details: [onboarding.md](onboarding.md).
- **Settings** (last text item of the top bar, ⌘,): tabs Vault · Conventions · Agents · Sync · Import · Calendar · Vault health · Appearance. Vault: the open folder (Show in Finder), where it syncs, Open another folder…, New vault…, recent vaults, sample data. Vault health also lists possible sync conflict copies and files not downloaded yet. While the sample data is open, the top bar says “Sample data · fictional”. When a vault has no confirmed conventions yet, one amber text token in the top bar says what a scan found ("1 client and 91 open checkboxes found · review"). Details: [conventions.md](conventions.md).
- **Quick switcher** (⌘O / ⌘P) and **history** (⌘[ / ⌘]); the Knowledge page tree is a collapsible folder tree with rename and delete. Details: [conventions.md](conventions.md#navigation).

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
| `Angebot für Acme bis Freitag erstellen, 2 Stunden, hohe Priorität`, `Erinnere mich morgen um 10 Uhr an den Rückruf` | German capture (dates, times, durations, priorities, `für/bei/an` client). |
| `Sicherheitsregeln` (a page title), `dark mode` (unknown words) | Never a task: opens or searches, with "Create a task instead" as an explicit action. A task needs `+`/`task`/`Aufgabe`/`remind me`, a date or a known client. |
| `settings`, `sync`, `conventions`, `undo`, `back`, `help` | Settings tabs, Undo, history, quick switcher |
| `done webhook`, `erledigt webhook`, `start deploy eu`, `move #142 to review` | Status change on the best-matching open task (title words, issue number). Shows what it unblocks or that it is still blocked. |
| `work`, `go to calendar`, `agents` | Navigation |
| `open rfp review`, `find webhook`, `What is blocking the pilot?` | Hybrid search, ↑↓ and ⏎ to open |
| `open vault`, `new vault`, `demo` / `sample data`, `import obsidian`, `import onenote`, `rescan` | Vault actions (open and new go through the onboarding steps) |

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

`preview.html` runs the UI in any browser with the Tauri bridge mocked by `src/dev/preview.ts` and demo-vault fixtures (`src/dev/fixtures.json`, regenerated with `node scripts/gen-fixtures.mjs`). Query parameters: `screen` (also `onboarding`, with `step=where|new|open|conventions|extras`), `tab` (Settings tab), `scope`, `now` (fixed clock). Writes only change the in-memory fixtures. It is not part of the production build. Headless screenshots work with Playwright WebKit, the same engine as the macOS webview.

## Watch out for

- **Light mode and the window:** the main window starts hidden (`"visible": false` in `tauri.conf.json`); the page applies the theme, sets the native window and webview background and the title-bar appearance to match (`setBackgroundColor`, `setTheme`), then shows the window (`revealWindow`). A hidden WebKit view gets no animation frames, so this waits for a task, not `requestAnimationFrame`. If the page never gets that far, Rust shows the window after 3 s. Measured on a debug build: the window appears after about 1.8 s, already in its theme.
- **Exports follow the theme:** board exports (SVG, PNG, PDF) are drawn with the palette of the theme the board is shown in (`ExportPalette` in `exportSvg.ts`, filled by `exporter.ts`); without one they are dark. Content colours (stickies, pens) are the same in both.
- **The planner is rule-based (English and German).** The same rules run in Rust for the Quick-Capture window and agents (`core/capture.rs`, shared cases in `src-tauri/tests/capture-cases.json`). It does not call a language model. Conflict notes check open tasks and the day's time blocks; they are not a calendar solver.
- **Tab order in WebKit**: `useTabFocus` gives every button and link without an explicit tabindex `tabindex="0"`, because the macOS webview skips them otherwise.
- **Layout**: Work hides its object tree below 1280 px and drops the Type and Points columns of the Outline when the column is narrower than 860 px (container query); Knowledge shows the links rail from 1280 px; the canvas "What agents read" column can be closed ("Agents view", closed by default below 1440 px).
- **Undo lives in memory** and is lost when the app quits. Status undo restores the previous status; create undo moves the file to `.unboundslate/trash/`, which is never emptied automatically.
- **Time blocks are read-only.** Writing blocks (drag and drop, Google Calendar) is Phase 5. "Free time" assumes a 09:00–17:00 day (`DAY_START`/`DAY_END` in `Today.tsx`).
- **Canvas is a rendering** of the topology, not an editor. The interactive canvas is Phase 4.
- **Focus timer** is session state only; it is not logged anywhere yet.
- **Fixtures** in `src/dev/fixtures.json` (and `src/dev/acme-rfp.pdf`) come from the demo vault. Regenerate them when the demo vault changes: `node scripts/gen-fixtures.mjs`.

## Sources

- Tailwind CSS v4 theme variables: https://tailwindcss.com/docs/theme
- Geist and Geist Mono via Fontsource: https://fontsource.org/fonts/geist, https://fontsource.org/fonts/geist-mono
- Tauri v2 window customization (drag regions, `core:window:allow-start-dragging`): https://v2.tauri.app/learn/window-customization/
- Tauri v2 IPC mocks (`@tauri-apps/api/mocks`): https://v2.tauri.app/develop/tests/mocking/
- Vitest: https://vitest.dev/
- No studies or YouTube videos were used.
