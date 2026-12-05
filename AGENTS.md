# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) and a fast orientation for human contributors. Read this first, then [VISION.md](VISION.md) (what and why), [DESIGN.md](DESIGN.md) (how it looks) and the area doc of what you touch ([docs/README.md](docs/README.md)).

For work on existing vaults, start with the [contributor handoff](docs/vault-continuity.md#continuing-development). It records implementation entry points, synthetic acceptance checks and remaining release decisions for humans and coding agents.

UnboundSlate is a local-first desktop app for macOS and Windows: Tauri v2, a Rust core (`src-tauri/`), a React 19 + TypeScript + Tailwind v4 UI (`src/`). Knowledge, whiteboard, work, calendar and databases live as plain files in one vault folder; a built-in MCP server lets agents read and write all of it with dry run, audit log and undo.

## Project map

```mermaid
flowchart TB
    subgraph ui["src/ (React UI)"]
        app["App.tsx · main.tsx"] --> screens["screens/<br/>Today · Work · Knowledge · Canvas · Calendar · Agents · Settings · Onboarding"]
        screens --> board["board/<br/>BoardEditor · engine/ · facilitation/ · ai/ · Dock · stage.ts"]
        screens --> work["work/<br/>Board · Planning · Outline · Gantt · Table · Matrix · workStore"]
        screens --> editor["editor/<br/>HybridEditor (TipTap) · fidelity.ts · schema.ts"]
        screens --> more["history/ · comments/ · extensions/ · database/ · calendar/ · graph/ · pdf/"]
        lib["lib/<br/>api.ts (IPC) · store.ts (zustand) · planner.ts · theme.ts"]
        dev["dev/<br/>preview.ts (mocked IPC) · fixtures.json"]
    end
    subgraph rust["src-tauri/src/ (Rust)"]
        appcmd["app.rs + app_*.rs<br/>Tauri commands"]
        core["core/<br/>vault · index · node · markdown · canvas · work · agent · sync · gitsync · gcal · import · history · extensions"]
        mcp["mcp/<br/>protocol · tools · stdio · http"]
        bin["bin/unboundslate-mcp.rs · cli.rs"]
    end
    lib -- "invoke / events" --> appcmd --> core
    mcp --> core
    bin --> mcp
```

| Path | What lives there |
| --- | --- |
| `src/App.tsx`, `src/main.tsx` | Shell: top bar, current screen, command line, toast |
| `src/screens/` | One file per screen (Today, Work, Knowledge, Canvas, Calendar, Agents, Settings, Onboarding, Sync, GitSync, Import, VaultSettings) |
| `src/components/` | Shared UI: `ui.tsx` primitives, `TopBar`, `Command`, `QuickSwitcher`, `PageTree`, `Toast`, `useTabFocus` |
| `src/board/` | Whiteboard: `BoardEditor.tsx`, rendering engine v4 in `engine/` (camera, scene, spatial index, renderer, bench), `facilitation/`, `ai/`, `stage.ts`, `Dock.tsx`, exporters |
| `src/work/` | Work views and the optimistic `workStore.ts`, drag and drop (`useBoardDrag.ts`), rules, cycles |
| `src/editor/` | Knowledge editor (TipTap on Markdown), byte-fidelity layer `fidelity.ts`, tabs/split, outline, daily notes, attachments |
| `src/history/`, `src/comments/`, `src/extensions/` | Version history and diff, inline comments, extension host (sandboxed iframes) |
| `src/lib/` | `api.ts` (every Tauri command), `store.ts` (global state), `planner.ts` + `execute.ts` (command line), `theme.ts`, `fuzzy.ts` |
| `src/dev/` | Browser preview: `preview.ts` mocks the Tauri bridge, `fixtures.json` from the demo vault |
| `src/styles.css` | All design tokens (dark + light), stage tokens, prose styles |
| `src-tauri/src/app.rs`, `app_*.rs` | Desktop shell and Tauri commands (calendar, editor, history, git sync, onboarding, work, conventions, board AI, bench) |
| `src-tauri/src/core/` | The engine: `vault.rs`, `index.rs` (SQLite FTS5 + vectors), `node.rs`, `markdown.rs`, `frontmatter.rs`, `canvas.rs`, `board.rs`, `work.rs`, `agent.rs` (dry run, journal, undo), `writelock.rs`, `safe_save.rs`, `sync/`, `gitsync/`, `gcal/`, `import/`, `history.rs`, `comments.rs`, `extensions.rs`, `conventions.rs`, `cloud.rs` |
| `src-tauri/src/mcp/` | MCP server: `protocol.rs` (JSON-RPC 2.0), `tools.rs` (tool definitions, also used by REST), `stdio.rs`, `http.rs`, `agent_tools.rs`, `board_tools.rs`, `note_tools.rs`, `scopes.rs`, `budget.rs` |
| `src-tauri/src/bin/unboundslate-mcp.rs`, `cli.rs` | Headless server and CLI |
| `src-tauri/resources/demo-vault/` | The fictional sample vault (source of `src/dev/fixtures.json`) |
| `src-tauri/resources/extensions/` | Example extensions (`sort-lines`, `word-count`) |
| `src-tauri/tests/` | Integration tests and shared cases (`capture-cases.json`, `anchor-cases.json`, data-safety acceptance) |
| `scripts/` | `gen-fixtures.mjs`, `bench/` (vault and board benchmarks), `agent-eval/` (agent tasks on a synthetic vault), `editor-fidelity.vault.test.ts` |
| `docs/` | One doc per area, each a Before / Now changelog; map in [docs/README.md](docs/README.md) |

System overview and data model: [docs/architecture.md](docs/architecture.md).

## Build, run, test

Requirements: Rust 1.89+, Node.js 20+, and the Tauri v2 prerequisites of your platform. macOS 11+ is the primary target; Windows prerequisites, paths and known gaps are in [platform support](docs/platforms.md).

```bash
npm install
npm run tauri dev                 # desktop app (first launch: onboarding)
npm run dev                       # UI only, browser preview with mocked IPC on http://localhost:1420
npm run mcp -- --vault ./my-vault --http --port 4317    # headless MCP/REST server
npm run tauri build               # release bundle
```

Keep your own app config out of the way while developing: `UNBOUNDSLATE_CONFIG_DIR=<some temp dir> npm run tauri dev` (also `UNBOUNDSLATE_CACHE_DIR` for the index of synced vaults). Never point a development build at a real vault you care about; use the sample data or a copy.

The commands are the same on Windows (PowerShell); use `$env:UNBOUNDSLATE_CONFIG_DIR = "..."` for the variable.

## Mandatory gates

Every change must pass all of these before it is committed or proposed. `npm run gates` runs them all in CI's order and prints one table (`--fast` skips Rust); CI runs the same scripts ([contribution pipeline](docs/contribution-pipeline.md)):

```bash
npm run guard                                 # project rules on the diff: private data, secrets, licences, pinned actions
npx tsc --noEmit -p .                         # 0 type errors
npm test                                      # Vitest, all green
npm run build                                 # production web build
cd src-tauri && cargo test --locked           # Rust tests
cd src-tauri && cargo clippy --locked --all-targets -- -D warnings   # 0 warnings
```

Report the numbers (tests passed, warnings) in your summary. On macOS, OCR tests can fail with `CRImageReaderError` under heavy parallel load or a nearly full disk; that is a resource issue, re-run them alone before calling it a code error. If you change the demo vault, run `node scripts/gen-fixtures.mjs`.

## Shared files: minimal, marked edits

Several workstreams touch the same files. Keep changes there as small as possible, put real logic in new files you own, and mark each edit with a comment naming your workstream:

```ts
// --- my-workstream --- one line on why
```

The shared files: `src-tauri/src/app.rs`, `src-tauri/src/core/vault.rs`, `src-tauri/src/mcp/tools.rs`, `src/lib/api.ts`, `src/dev/preview.ts`, `src/lib/store.ts`, `src/screens/Settings.tsx`, `src/App.tsx` and `src/board/BoardEditor.tsx`. Existing markers (`// --- stage v4 ---`, `// --- engine ---`, `// --- history ---`, …) show who owns what; do not remove other workstreams' markers.

## Browser preview and screenshots

`preview.html` runs the whole UI in any browser with the Tauri bridge mocked by `src/dev/preview.ts` and the fictional demo vault in `src/dev/fixtures.json`. Writes only change the in-memory fixtures.

```text
http://localhost:1420/preview.html?screen=canvas&theme=light
```

| Parameter | Values |
| --- | --- |
| `screen` | `today`, `work`, `knowledge`, `canvas`, `calendar`, `agents`, `settings`, `onboarding` |
| `theme` | `dark` (default), `light` |
| `tab` | a Settings tab; `step` an onboarding step (`where`, `new`, `open`, `conventions`, `extras`) |
| `scope` | a client slug; `now` a fixed clock (`2026-11-25T09:40`) |
| `board` | `rich` (a fuller work board), `workshop`, `workshop-live` (demo whiteboards); `bigboard=N&mix=1` a synthetic whiteboard of N items for benchmarks |

To take screenshots, run Playwright from a folder **outside the repository** (never add Playwright to `package.json`):

1. Start Vite on your own port: `npx vite --port 1520 --strictPort` (in the repo, in the background).
2. In a scratch folder with Playwright installed, run a small script that opens `http://localhost:1520/preview.html?screen=…&theme=…` in WebKit, waits about 1.5 s, and saves `page.screenshot()`. Use viewports of 1024, 1440 and 1920 px wide, dark and light.
3. Look at every screenshot and fix what looks wrong; save them outside the repository and attach them to the pull request. Stop Vite when done.

WebKit is the closest match to the macOS app; Chromium approximates WebView2 on Windows. Headless WebKit gives optimistic animation numbers, so benchmarks run headed ([docs/performance.md](docs/performance.md)).

## Documentation rule

Every finished development is documented in its area doc in `docs/` (map: [docs/README.md](docs/README.md)) with these sections:

- **Before** — how it was and why.
- **Now** — how it works and how to use it, with Mermaid diagrams for flows and architecture.
- **Watch out for** — limits, risks, fallbacks, open points.
- **Sources** — links to docs, studies, videos or pages used; if none were used, say so explicitly.

Add or update the honest row in [docs/parity.md](docs/parity.md): ✅ built, tested and documented · ◐ partly built (name what is missing) · ✗ missing. "Not measured" stays ◐. Never mark more than is true, in parity, the README or anywhere else. UI changes also follow [DESIGN.md](DESIGN.md).

## Data rules

- **Synthetic fixtures only.** Tests, fixtures, screenshots, examples and the demo vault use invented people and companies: Acme Corp, Globex Retail, Nordlicht Wohnbau, Alex Morgan, `alex.morgan@slatehouse.example` (or another `.example` address).
- **Never commit real vault content, real names, e-mail addresses, tokens, keys or other personal data**, not even in a test or a doc. If you measure on a real vault, report only numbers and keep the vault and any task files outside the repository.
- **No private context.** Do not write local paths of your machine, internal links, session links or anything about a maintainer's private setup into files or commit messages.
- **Productive data is not yours.** Do not run destructive commands (delete, reset, prune) against any vault or app data directory you did not create for the task.

## Agent writes go through one pipeline

Everything an agent can change over MCP or REST must go through the existing **dry run → write under the vault lock → audit log → undo** pipeline (`src-tauri/src/core/agent.rs`, `Vault::journaled`, `core/writelock.rs`; details in [docs/ai-readiness.md](docs/ai-readiness.md)). A new write tool:

- accepts `dry_run: true`, validated exactly like the real call, and returns a diff or the resulting topology;
- rejects unknown arguments;
- writes only through `Vault::write_file` / `writelock::atomic_write`, inside the vault, never into hidden folders, never through symlinks;
- is logged to the agent log with before/after content and can be undone with `undo_agent_change`;
- respects read-only mode and scoped tokens (`mcp/scopes.rs`).

The same applies to extensions (`core/extensions.rs`) and board AI actions: no side door.

## Files stay byte-exact; budgets do not regress

- **Markdown round trip.** Opening and saving a note without edits writes nothing; an edit changes only the lines it needs. Unknown frontmatter keys, key order, quoting, comments, BOM and line endings survive (`markdown::render_node`, `core/frontmatter.rs`, `src/editor/fidelity.ts`). Tests: `core/fidelity_tests.rs`, `src/editor/fidelity.test.ts`, and the local run `US_FIDELITY_VAULTS=/path/a:/path/b npx vitest run scripts/editor-fidelity.vault.test.ts` on copies of vaults. Never reformat a user's file.
- **Performance budgets** ([docs/performance.md](docs/performance.md)) that must not regress:

| Budget | Measured now |
| --- | --- |
| Cold index of 25k notes < 60 s, API responsive meanwhile | 37 s; API p95 21 ms during the scan |
| Warm start < 1 s at 25k | 0.37 s |
| Note switch p95 < 30 ms | 1.5 ms (25k), 1.4 ms (50k) |
| Full-text search p95 < 50 ms at 50k | 32.7 ms |
| External edit → searchable | 0.36–0.37 s |
| Board: 10k items pan and zoom at 60 fps (p95 ≤ 16.7 ms, harness reads 17–18 ms) | p95 17–18 ms in the app window and Playwright WebKit |
| Board: 25k items p95 ≤ 25 ms | 17–18 ms |
| Board: first paint of 10k ≤ 1 s | 83 ms (app), 155 ms (Playwright) |
| Board: 200-item drag ≥ 50 fps | 60 fps, 0 dropped |

If your change touches the index, the scan, search, the board engine or the editor, re-run the matching benchmark (`scripts/bench/`, `preview.html?screen=canvas&bigboard=N&mix=1` with `window.__boardBench`) and put the numbers in the area doc.

## Licence hygiene

- The project is **AGPL-3.0-or-later**. New dependencies must be AGPL-compatible: MIT, Apache-2.0, BSD, ISC, MPL-2.0 or similar. Name the licence in your summary and credit third-party material in [NOTICE](NOTICE).
- **The tldraw SDK is forbidden** (its licence is not compatible). Do not copy code, assets, logos or colours from other products.
- Prefer no new dependency. Do not add Playwright or other tooling to `package.json` for one-off checks.

## Cross-platform rule

UnboundSlate must work on **macOS and Windows**.

- Gate platform-specific Rust with `#[cfg(target_os = "macos")]` / `#[cfg(target_os = "windows")]` and provide a Windows implementation or a graceful, documented fallback (as `core/cloud.rs` does for network volumes).
- Build paths with `Path`/`PathBuf`, never with `/` string concatenation; do not assume `HOME` or `~/Library`.
- Shortcuts and labels use the platform modifier: Cmd on macOS, Ctrl on Windows. Do not hard-code ⌘ in new UI strings.
- Test both web engines where behaviour differs (WKWebView vs. WebView2; see [DESIGN.md § Platform notes](DESIGN.md#platform-notes)).
- Details, CI and per-platform status: [platform support](docs/platforms.md).

## Commit messages

- Imperative or descriptive summary line, area first when it helps, about 72 characters: `Work: full-width board and Gantt, details on i, compact header`, `Engine docs and measurements; in-app benchmark keeps its window in front`.
- Body (optional) says **why**, not what the diff already shows.
- Keep commits focused; do not commit `node_modules`, `dist`, build output, local config or files outside your change. Stage files explicitly instead of `git add -A`.
- No personal names, private paths or internal links in messages. Agents end the message with their own `Co-Authored-By:` trailer and commit with `git commit -s` (the `Signed-off-by:` of the git user, required on every commit by the Developer Certificate of Origin check), and nothing else.
- Changes reach `main` only through a pull request: push a branch, open the pull request with a title in this style (it becomes the squash commit), let **CI OK** and **PR policy** pass ([contribution pipeline](docs/contribution-pipeline.md#pull-requests)).

## Before you finish

- [ ] Gates green with numbers (`npm run gates`); commits signed off (`git commit -s`).
- [ ] Area doc updated (Before / Now / Watch out for / Sources, Mermaid) and parity rows honest.
- [ ] Agent writes through dry run / audit / undo; files byte-exact; budgets measured where touched.
- [ ] UI: both themes, 1024/1440/1920 screenshots reviewed ([DESIGN.md checklist](DESIGN.md#review-checklist-for-ui-pull-requests)).
- [ ] Works on macOS and Windows or has a documented fallback.
- [ ] No real data, secrets or private context in the diff.
