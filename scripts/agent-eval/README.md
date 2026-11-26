# Agent evaluation

Scripted agent tasks against the headless MCP server, with assertions, call counts and response sizes. Background, results and design: `docs/ai-readiness.md` (section "Agent tooling").

- `run_eval.py`: the harness (Python standard library only). It copies the vault into a temporary folder, starts `unboundslate-mcp --vault <copy> --no-watch` over stdio, runs each task's `before` or `after` call sequence and checks the task's `expect`.
- `tasks.json`: the 29 tasks of the November 2026 agent audit on the synthetic fixture.
- `fixture-vault/`: a small invented consulting vault (German, Obsidian-style: `customer:` fields, `20 Mandate/<Kunde>/` folders, checkbox tasks, an Obsidian template with `{{date}}`, research copies, an Obsidian `.canvas`, a compressed Excalidraw drawing). The harness renames `00 Übersicht.md` to its decomposed (NFD) form, as macOS stores such names.

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml --bin unboundslate-mcp
BIN=src-tauri/target/release/unboundslate-mcp
python3 scripts/agent-eval/run_eval.py --bin $BIN --vault scripts/agent-eval/fixture-vault --tasks scripts/agent-eval/tasks.json --plan after --out /tmp/after.json
python3 scripts/agent-eval/run_eval.py --compare /tmp/before.json /tmp/after.json --md /tmp/compare.md
```

Task format: `{"id", "title", "before": [steps], "after": [steps], "expect": {...}}`; a step is `{"tool", "args"}`. Arguments may use `${N.path.to.value}` (a value from the N-th response of the task, e.g. `${1.results.0.path}`) and `${vault}` (the vault copy). Checks: `contains`, `contains_any`, `not_contains`, `last_ok`, `ok_steps`, `error_steps`, `files_exist`, `files_absent`, `unchanged`, `json` (`equals`, `min`, `max`, `contains`), `top` / `top_any` / `not_top` (paths among the first k results).

Task files for private vaults belong outside the repository: they name real notes.
