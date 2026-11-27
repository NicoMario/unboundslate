## What and why

<!-- What changes for the user or contributor, and why. Link the issue. -->

## How it was checked

### Gates (all required)

- [ ] `npx tsc --noEmit -p .` clean
- [ ] `npm test` green (number of tests: )
- [ ] `npm run build` ok
- [ ] `cd src-tauri && cargo test` green (if Rust changed)
- [ ] `cd src-tauri && cargo clippy --all-targets` with 0 warnings (if Rust changed)
- [ ] Acceptance criteria measured, with numbers and how they were taken
- [ ] Performance budgets in `docs/performance.md` hold (if index, search, board engine or editor changed)

### Docs

- [ ] Area doc in `docs/` updated: **Before / Now / Watch out for / Sources** (sources linked, or "none used" stated), Mermaid for flows and architecture
- [ ] `docs/parity.md` rows honest (✅ / ◐ / ✗)
- [ ] `DESIGN.md` / `AGENTS.md` updated if a rule, token or primitive changed

### UI (if the UI changed)

- [ ] Screenshots attached in **dark and light** at **1024, 1440 and 1920 px** (browser preview is fine)
- [ ] Follows `DESIGN.md`: tokens only, one primary action, no DON'Ts, visible focus, keyboard reachable, reduced motion respected

### Platforms tested

- [ ] macOS (version: )
- [ ] Windows (version: )
- [ ] Browser preview only
- [ ] Platform-specific code is gated with `cfg(target_os = ...)` and has a Windows implementation or a documented fallback

### Safety

- [ ] Agent/MCP writes go through dry run → audit log → undo
- [ ] Markdown round trip stays byte-exact (no reformatting of user files)
- [ ] New dependencies are AGPL-compatible (MIT, Apache-2.0, BSD, ISC, MPL-2.0); credited in `NOTICE`
- [ ] Only synthetic data (Acme, Globex, Nordlicht, `alex.morgan@…example`); no real notes, names, tokens or private paths
