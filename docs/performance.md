# Performance and scale

Status: November 2026, after the performance work of the hardening plan in [audit-2026-11.md](audit-2026-11.md) (P0 items 7–10).

## Before

The performance audit (commit `5308a9c`, release build) found that the core engine did not scale past a few hundred notes:

- **Link resolution after every write.** `Index::resolve_links` was one `UPDATE` over every link in the vault, with an unindexed path-suffix sub-query, and it ran after every single file. Cold indexing grew with about N³: 472 notes took 18 s, 1,000 notes 756 s, 25,000 notes would have taken months. One external edit at 25k blocked the index for 21 minutes.
- **One connection for everything.** All reads and writes shared one `Mutex<Connection>`. 68 of 79 Tauri commands were synchronous, so they ran on the main thread and froze the window while they waited for that lock.
- **Every note switch ran a brute-force semantic search** ("related"): 65 ms at 472 notes, 1.3 s at 25k, 3.6 s at 50k. The query sorted every passage and spilled to disk.
- **Silent row caps.** `Index::list` stopped at 10,000 rows and the store at 5,000: the work plan showed 0 of 2,000 tasks at 25k, the knowledge graph lost 74 % of its edges.
- **Warm start read and hashed every file** (9–14 s at 50k) and the headless server only listened after the scan.
- **Full-text search** joined every match to the wide `nodes` table and computed snippets for all of them (50k: p95 160 ms).

## Now

### Results

Measured with `scripts/bench/run_bench.py` (REST API of the release `unboundslate-mcp`, Apple Silicon, 10 cores, 24 GB) on the merged state of all hardening work (data safety, fidelity, editor, conventions, agent tooling), on copies of two real-world vaults (459 + 135 indexed notes, kept private, only numbers are reported) and on synthetic vaults from `scripts/bench/gen_vault.py`. Since the agent-tooling work, `/api/nodes/<id>` and `/api/search` go through the agent tools (compact note context; search with de-duplication, explanations and its own OR fallback); the desktop UI calls the index directly through Tauri commands and is faster still. Other jobs loaded the machine during all runs (load average 3–5), so the numbers carry roughly ±15 % noise. "Before" is the audit's measurement on its vaults (472 real notes, synthetic 25k/50k with the same shape); "—" means the audit has no number.

| Budget (original requirements §3, audit gates) | Size | Before | Now | Verdict |
| --- | --- | --- | --- | --- |
| Cold index, 25k notes < 60 s, API responsive meanwhile | 600 real | 17.9 s (472 notes) | 1.3 s + 0.23 s (two vaults) | pass |
| | 25k | ~160 days (extrapolated) | **37 s**; API p95 during the scan 21 ms | **pass** |
| | 50k | — | 89 s; API p95 during the scan 46 ms | no budget |
| Time until the API answers | 600 / 25k / 50k | = scan time (headless) | 264 / 93 / 168 ms | pass |
| Warm start (nothing changed), < 1 s at 25k | 600 | 0.16 s | 0.06 s | pass |
| | 25k | 1.2–4.9 s; 1,258 s with one changed file | **0.37 s** | **pass** |
| | 50k | 9.2–14.2 s | 0.62 s | pass |
| Note switch (`/api/nodes/<id>`) p95 < 30 ms | 600 | 76 ms | 1.7 ms | pass |
| | 25k | 1,368 ms | **1.5 ms** | **pass** |
| | 50k | 3,845 ms | 1.4 ms | pass |
| Full-text search p95 < 50 ms at 50k | 600 | 6.4 ms | 15.0 ms | pass |
| | 25k | 80 ms | 16.7 ms | pass |
| | 50k | 160 ms | **32.7 ms** (warm start: 32.7 ms) | **pass** |
| Semantic search p95 (hashing embedder) | 600 / 25k / 50k | 73 / 1,462 / 3,755 ms | 10.0 / 29.9 / 38.3 ms | pass |
| Hybrid search p95 | 600 / 25k / 50k | 77 / 1,419 / 3,809 ms | 17.1 / 33.4 / 54.5 ms | see watch-outs |
| Semantic recall@10 vs. brute force | 600 / 25k / 50k | (brute force = 1.0) | 0.94 + 0.95 / 0.97 / 0.91 | see watch-outs |
| 120 KB pasted query (must not hang) | 600 / 25k / 50k | 724 ms (472) | refused at once with a clear message (< 1 ms; agent tool limit 1,000 characters); the index itself caps queries at 16 words (unit test) | pass |
| Question with no note containing all words | 600 / 25k / 50k | 0 hits | 20 hits (OR + BM25) in 23 / 45 / 83 ms | pass |
| Watcher: external edit → searchable | 600 / 25k / 50k | 0.3 s / 21 min / — | 0.36 / 0.36 / 0.37 s | pass |
| Work plan: tasks returned | 25k / 50k | 0 of 2,000 / 0 of 4,000 | **2,000 / 4,000** (122 / 317 ms) | pass |
| Knowledge graph: nodes, edges | 25k | 10,000 of 25,000; 24,663 of 93,387 edges | **24,941 of 24,941; 93,698 of 93,698** (172 ms) | pass |
| | 50k | — | 49,818 of 49,818; 211,480 of 211,480 (427 ms) | pass |
| `query_database`, 5,000 rows | 25k / 50k | 73 / 158 ms (1,000 rows) | 5,000 of 5,000 rows; 98 / 171 ms (1,000 rows over REST) | pass |
| All nodes in one list call | 25k / 50k | capped at 10,000 | 24,941 / 49,818 nodes in 180 / 365 ms | pass |
| Link targets identical to the reference SQL | 600 real | — | 0 of 2,544 and 0 of 247 different | pass |
| Incremental (per file) vs. full resolution | 600 / 25k / 50k | — | 0 different; re-index p50 5.6 / 5.9 / 6.0 ms | pass |
| RAM, headless process (phys. footprint) idle / after all queries | 600 | 9.7 / 32 MB | 7.4 / 26 MB | pass |
| | 25k | — | 49 / 124 MB | pass |
| | 50k | 218 MB after queries | 50 / 201 MB | see watch-outs |
| Neural model (EmbeddingGemma 300M) footprint while embedding | 135 real notes | 1,874 MB | 1,211 MB | still too high |
| Search while the neural model embeds | 135 real notes | 0.7–3.1 s | p50 211 ms, p95 605 ms | better, not instant |
| Index size on disk | 25k / 50k | 797 MB / 1.7 GB (smaller vault) | 1,026 MB / 2,270 MB | see watch-outs |

The synthetic vaults: 25k = 17,938 notes, 2,000 tasks, a 5,000-row database, 50 canvases, 10 notes of 200–600 KB and one 5,000-line note (173 MB of Markdown, 103,932 links); 50k = 40,888 notes, 4,000 tasks, 5,000 rows, 100 canvases (390 MB, 234,538 links). Words follow a Zipf distribution, business words like "Kunde" occur in 40–70 % of the notes, which is harsher than real vaults.

### How it works

```mermaid
flowchart LR
    ui["Tauri commands<br/>(async, off the main thread)"] & mcp["MCP / REST server"] --> read
    scan["full scan<br/>(background thread)"] --> batch
    watch["watcher / saves / agents"] --> write
    subgraph Index["core/index.rs"]
        read["read pool<br/>4 read-only connections"]
        write["writer<br/>(re-entrant lock)"]
        batch["write batch<br/>≤ 400 files or 250 ms"]
        vec["passage signatures<br/>(in memory, lazy)"]
    end
    batch --> write
    write -->|"WAL commit"| db[("index.sqlite<br/>WAL, 16 KB pages")]
    read -->|"last committed state"| db
    read --> vec
```

- **One writer, four readers.** SQLite runs in WAL mode; readers see the last committed batch and never wait for the writer. The writer lock is re-entrant, so the scan can hold it across a batch and still call the index's own methods. A thread that holds the writer reads through it and sees its own uncommitted rows.
- **Batched full scans.** The scan commits every 400 files or 250 ms; between batches other writes (an editor save, an agent) get in. Progress is in `get_vault_overview.indexing`, `/api/health` and `scan_progress` events (the UI does not reload on them). The headless server and the app answer from the first millisecond.
- **Warm start.** The index stores each file's modification time and size; a scan skips unchanged files without reading or hashing them. The app's "Rescan" (`rescan_vault`) reads and hashes everything anyway.
- **Link resolution per changed file.** A write re-resolves only the links that file can affect: its own outgoing links, links that pointed at its old id, and links whose match key equals one of its keys (id, path, path suffixes, file name, title; `links.key_target` is indexed, path suffixes use an indexed reversed key). During a scan this is deferred; at the end the scan resolves either the collected changes or, above 300 changes, every link at once in Rust with hash maps. The rules are exactly those of the fidelity work (NFC, case-insensitive keys, same folder first, then the shortest path, `[[#Heading]]` = the note itself); `unboundslate-mcp check --verify-links` compares the result with that single-statement SQL.

```mermaid
sequenceDiagram
    participant S as full scan
    participant I as Index (writer)
    participant R as readers (UI, agents)
    S->>I: begin_bulk, BEGIN
    loop each file (unchanged mtime+size: skipped)
        S->>I: upsert (links stored, resolution deferred)
        I-->>R: COMMIT every 400 files / 250 ms
    end
    S->>I: end_bulk: resolve affected links (or all, in Rust)
    S->>I: merge FTS segments (after ≥ 2,000 new files)
    I-->>R: scan_complete
```

- **Note switch.** `get_node` no longer runs the semantic "related" search; the UI loads it afterwards with `related_nodes`, agents with `get_node_context {include_related: true}`. Bodies live in their own table, so metadata scans no longer read hundreds of MB.
- **Full-text search.** The ranking runs on the FTS table alone (`ORDER BY rank LIMIT k`, BM25 weights stored as the FTS5 rank configuration); only the top rows are joined and get a snippet, built in Rust from the indexed text (FTS5's `snippet()` with a `rowid` filter re-reads the whole doclist of a common term, 25 ms per row). Queries keep at most 16 distinct words of at most 64 characters from the first 1,000 characters; a statement is interrupted after 1.5 s. When no note contains all words, the search retries with the 8 longest meaningful words joined by OR (German and English question words removed), ranked by BM25. After a scan that indexed ≥ 2,000 files the FTS segments are merged.
- **Semantic search.** Each passage vector is stored as int8 (a quarter of f32) plus a ternary signature (positive/negative bits and the mean magnitude) in a narrow table. On the first semantic query the signatures are loaded into memory (about 100 bytes per passage); every query scores all passages with popcounts, keeps the two best passages of the best 1,500–3,000 notes and re-ranks only those with the stored vectors. The signatures are released after 10 minutes without a semantic search. `UNBOUNDSLATE_SEMANTIC_POOL` overrides the number of notes re-ranked (benchmarks).
- **No silent caps.** `Index::list_all` and `list_types` have no limit; `list` pages with `offset`; the UI fetches all nodes (`api.listAllNodes`); MCP `resources/list` pages with `nextCursor`; `knowledge_graph` can be sampled to `max_nodes` best-connected nodes and then says `sampled: true` with the totals.
- **Neural model.** ONNX Runtime gets at most half the cores (max. 4) and 512 tokens per passage; the background worker embeds 8 passages per call, so a search waits for at most one small batch.

### Board rendering

The canvas board was re-built as rendering engine v4 (camera outside React, spatial index, Canvas 2D scene with level of detail and per-item bitmaps, DOM only for live items; see [canvas.md § Rendering engine v4](canvas.md#rendering-engine-v4)). Before it, the board was React DOM with the camera in React state: fine for 3,000 items when panning, but 10,000 items dropped to 5–14 fps.

**Method.** A seeded synthetic board (`engine/synth.ts`: 76 % paper stickies with 5–40 words, labelled shapes, frames around clusters of 30, tables, icons, ≈ 0.7 connectors per item, 20 % of them elbow) at 3,000 / 10,000 / 25,000 items. `engine/bench.ts` drives the board through real `WheelEvent`s (ctrl = pinch) and `PointerEvent`s, one per animation frame, and records the rAF frame intervals: `pan-*` = 180 frames of diagonal panning at fit / 10 / 40 / 100 % zoom, `zoom` = pinch from the whole board to ~400 % and back, `drag200` = 200 selected items dragged for 120 frames at 30 %, `idle` = the same loop without input (calibration). WebKit reports rAF timestamps in whole milliseconds, so a perfect 60 Hz run shows intervals of 16–18 ms and an idle p95 of 17–18 ms: a p95 at the idle value means no frame over budget. "Dropped" counts intervals over 25 ms. First paint = time from the board data arriving (the preview's `get_board` mock; in the app the editor's first render) to the first drawn frame.

- **Playwright WebKit**, headed, 1440 × 900, device scale 2: `node engine-bench.mjs <label> 3000,10000,25000 headed` (scratchpad script; `DPR=2`) against `preview.html?screen=canvas&bigboard=N&mix=1`.
- **Real app window (WKWebView)**: a debug build (`npx tauri build --debug --no-bundle`), a vault from `node scripts/bench/gen_board.ts <vault> <N> <config-dir>`, then `UNBOUNDSLATE_CONFIG_DIR=<config-dir> UNBOUNDSLATE_BENCH=<results.json> <debug binary>`. The app opens the board, sizes the window to 1440 × 900 (board area 1440 × 724, DPR 2), runs the same scenarios and writes the JSON. Release builds ignore the variable.

Mean / p95 frame interval in ms (dropped frames in brackets). Idle p95 (calibration): 18 ms in every run.

| Scenario | 3k before | 3k now | 10k before | **10k now** | 25k before | **25k now** |
| --- | --- | --- | --- | --- | --- | --- |
| *Real app window (WKWebView)* | | | | | | |
| Pan, whole board (2–4 %) | 16.7 / 18 (0) | 16.7 / 18 (0) | 35.6 / 72 (143) | **16.7 / 18 (1)** | did not finish ¹ | **16.8 / 17 (1)** |
| Pan at 10 % | 16.7 / 18 (0) | 16.7 / 18 (0) | 16.8 / 20 (4) | **16.7 / 17 (0)** | — | **16.7 / 17 (0)** |
| Pan at 40 % | 16.7 / 19 (0) | 16.7 / 18 (0) | 16.7 / 18 (1) | **16.7 / 17 (0)** | — | **16.7 / 18 (0)** |
| Pan at 100 % | 16.7 / 18 (0) | 16.7 / 18 (0) | 16.7 / 18 (0) | **16.7 / 18 (0)** | — | **16.7 / 18 (0)** |
| Pinch zoom sweep | 24.3 / 34 (70) | 16.7 / 17 (0) | 69 / 105 (72), max 1.1 s | **16.8 / 18 (1)** | — | **16.8 / 18 (2)** |
| Drag 200 items | 16.7 / 18 (1) | 16.7 / 18 (0) | 22.5 / 26 (8) | **16.7 / 18 (0)** | — | **16.7 / 18 (0)** |
| First paint after the data | — ² | 38 ms | — ² | **83 ms** | — | **280 ms** |
| *Playwright WebKit, headed, DPR 2* | | | | | | |
| Pan, whole board | 16.7 / 18 (0) | 16.7 / 18 (0) | 118 / 216 (166) | **16.7 / 18 (1)** | 191 / 337 (178) | **16.8 / 17 (1)** |
| Pan at 10 / 40 / 100 % | 16.7 / 18 (0) | 16.7 / 17–18 (0) | 155–173 / 217–220 (≥ 167) | **16.7 / 18 (0)** | 157–170 / 218–220 (≥ 171) | **16.7 / 18 (0)** |
| Pinch zoom sweep | 31.3 / 47 (70) | 16.8 / 18 (1) | 164 / 216 (123) | **16.7 / 17–23 (1–3) ³** | 257 / 322 (126) | **16.8 / 18 (1)** |
| Drag 200 items | 21 / 26 (6) | 16.7 / 18 (0) | 177 / 217 (119) | **16.7 / 17–18 (0)** | 166 / 219 (118) | **16.7 / 18 (1)** |
| First paint after the data | 166 ms | 70 ms | 301 ms | **155 ms** | 624 ms | **525 ms** |

¹ The 25,000-item board did not finish the benchmark in the old renderer within 15 minutes. ² The old build had no first-paint mark in the app. ³ Four runs of the zoom sweep at 10k: p95 23, 18, 17, 17 ms (one to three intervals over 25 ms each, during the first raster of a dense area).

Budgets: 10k pan and zoom p95 ≤ 16.7 ms (60 fps) — **met** (p95 equals the idle calibration of the harness, 17–18 ms, in the app and in Playwright); 25k p95 ≤ 25 ms — **met** (17–18 ms); first paint of 10k ≤ 1 s — **met** (83 ms in the app, 155 ms in Playwright); 200-item drag ≥ 50 fps — **met** (60 fps, no dropped frame in the app). The DOM under the board went from 9,000–78,000 elements to 15.

The [material-library rerun](canvas-stage.md#visual-acceptance-and-renderer-budgets) records the newer object renderer on the same mixed workload, including the native 10k zoom p95 of 20 ms and the 25k zoom p95 of 19 ms. The table above is the original engine-v4 measurement.

### How to run the benchmark

```bash
scripts/bench/bench.sh /path/to/scratch [copy-of-a-real-vault …]
# or step by step:
python3 scripts/bench/gen_vault.py /path/g25k 25000 --rows 5000
python3 scripts/bench/run_bench.py --bin src-tauri/target/release/unboundslate-mcp --vault /path/g25k --cold --port 4593
src-tauri/target/release/unboundslate-mcp check --vault /path/g25k --incremental 50 --recall 50
```

`run_bench.py` prints one JSON report (cold start, latencies during the scan, note switch, search modes, question fallback, 120 KB query, work plan, database, list, watcher, warm start, memory). `check` prints work plan / graph / database counts and, optionally, the link comparison (`--verify-links`), incremental-vs-full resolution (`--incremental N`) and semantic recall (`--recall N`). Never use real vaults directly: copy them first; the reports contain numbers only.

## Watch out for

- **Board rendering numbers need a visible window.** WebKit stops animation frames for a covered or hidden window, so the in-app benchmark keeps its debug window on top; Playwright runs headed (headless WebKit gives optimistic numbers: the old renderer's 10k pan at 100 % looked fine headless and ran at 5 fps headed). The debug app is unoptimised Rust but the same WebKit, so its frame numbers apply to release builds.
- **Index format 4.** An index of another version is deleted and rebuilt on the next start (a cold scan: 37 s at 25k).
- **Multi-process writes (data safety).** Writer and readers wait up to 60 s for another process's lock (busy timeout); top-level writes start with `BEGIN IMMEDIATE`. The vault's write lock only orders writes; reads go to the read pool and never take it.
- **mtime + size fast path.** A tool that changes a file's content but keeps its size and modification time (e.g. `rsync -t` of a same-size edit) is not seen by the warm start; the watcher, saves and "Rescan" still catch it.
- **Semantic recall is approximate**: 0.91–0.97 of the brute-force top 10 for long queries (the "related" query is the note's title and first 700 characters); short queries are near-exact. Raise the pool if needed (at 25k: 14 ms with 1,500 notes re-ranked, 18 ms with 3,000).
- **Hybrid search at 50k** has p95 55 ms (full-text + semantic); there is no explicit budget for it.
- **Memory at 50k.** The passage signatures take ~130 MB at 50k (released after 10 idle minutes); the desktop app adds the webview (~80 MB), so 250 MB idle holds up to ~25k notes after a semantic search, not at 50k right after one. Smaller options: one vector per note for "related", or signatures only of the first passages of large notes.
- **Index size** is ~6× the Markdown: bodies, the FTS content and the passages each hold the text. Dropping `chunks.text` (re-chunk the body for snippets) would save ~20 %.
- **The neural model** still needs ~1.2 GB while it embeds (ONNX Runtime arenas; fastembed exposes no arena option) and embeds ~19 passages/s (25k notes ≈ 7 h). A separate process or a smaller default model remains open (audit F10).
- **The UI reloads every node list on each vault event.** With 50k nodes one `listAllNodes` costs ~0.4 s in the backend plus IPC; incremental store updates from `indexed` / `removed` events would remove that.
- **Graph view and sidebar at 25k+** are frontend-bound (d3 pre-layout ~0.6 s at 10k nodes, sidebar not virtualized); `knowledge_graph` offers `max_nodes` for a sampled view.
- **Large notes in the editor (frontend, not changed here):** a 5,000-line note (474 KB) blocks the UI for about 1.3 s in the production build because `HybridEditor` parses the whole Markdown on the main thread (`contentType: "markdown"` at creation and again in `setContent`), and `onUpdate` serializes the whole document on every keystroke (33 ms per key). Measured by the audit; the fix (parse in a worker or open a source view first, avoid the double parse) belongs to the editor work.
- **Measurement noise.** Other jobs ran on the machine during all runs; repeat on an idle machine before comparing small differences.

## Sources

- Board rendering: the sources of [canvas.md § Rendering engine v4](canvas.md#rendering-engine-v4) and [research/canvas-rendering.md](research/canvas-rendering.md) (benchmark method).
- SQLite documentation: Write-Ahead Logging (concurrent readers, checkpoints), https://www.sqlite.org/wal.html; PRAGMA reference (`page_size`, `cache_size`, `mmap_size`, `wal_autocheckpoint`, `shrink_memory`), https://www.sqlite.org/pragma.html; FTS5 (rank configuration, `optimize`, BM25, auxiliary functions), https://www.sqlite.org/fts5.html.
- rusqlite documentation (progress handler, scalar functions, prepared-statement cache), https://docs.rs/rusqlite/0.41.1/rusqlite/.
- Tauri v2 documentation, calling Rust from the frontend (async commands run off the main thread), https://v2.tauri.app/develop/calling-rust/.
- fastembed-rs `InitOptions` (`with_intra_threads`, `with_max_length`), https://docs.rs/fastembed/5.17.4/fastembed/.
- The performance audit (local, not committed: it quotes real notes) and its prototype fix for `resolve_links`.
- No studies or videos were used.


## Process drawing benchmark

### Before

The rendering-engine measurements above used the original side-dot editor. The direct manipulation changes add transient paths, larger ports and endpoint-aware elbow routing. Bulk drags exercise the existing spatial index and scene patch path.

### Now

Measured in foreground Playwright WebKit 27.2 on macOS 27.2, Apple M4 with 10 CPU cores and 24 GiB RAM. The window was 1440 × 900 at DPR 2, with a 1440 × 724 board. Both runs used the seeded mixed board, the same seven scenarios and no concurrent build or test from this worktree. Before starting each board, three successive 1.4-second CPU samples had to show at least 84% idle. The samples were 94/88/90% at 10k and 87/85/85% at 25k. The drag check also compared the preview positions of all 200 selected items to their committed positions at the midpoint of the gesture.

| Foreground run | 10,000 items, 6,856 edges | 25,000 items, 17,143 edges |
| --- | ---: | ---: |
| Idle calibration | 18 ms / 60 fps / 0 | 19 ms / 60 fps / 0 |
| Pan at fit | 19 ms / 60 fps / 0 | 19 ms / 59.4 fps / 1 |
| Pan at 10% | 19 ms / 60 fps / 0 | 18 ms / 60 fps / 0 |
| Pan at 40% | 18 ms / 60 fps / 0 | 19 ms / 60 fps / 0 |
| Pan at 100% | 18 ms / 60 fps / 0 | 18 ms / 60 fps / 0 |
| Pinch sweep | 19 ms / 59.5 fps / 2 | 21 ms / 60 fps / 2 |
| Drag 200 items | 19 ms / 60 fps / 0 | 18 ms / 60 fps / 1 |
| First painted frame | 157 ms | 553 ms |

Values are p95 frame interval / mean frame rate / number of intervals above 25 ms. The 200-item drag averaged 60 fps on both boards. The 25k sweep stayed within its 25 ms p95 budget. At 10k the 19 ms worst-case p95 was one millisecond above this run's idle calibration and above the nominal 16.7 ms target.

The debug desktop app repeated the scenarios in its foreground WKWebView at the same board size and DPR. The three idle CPU samples before launch were 84/88/85% for 10k and 84/85/90% for 25k.

| Desktop run | 10k | 25k |
| --- | ---: | ---: |
| Idle calibration, p95 | 18 ms | 18 ms |
| Pan at fit, 10%, 40% and 100%, p95 | 18 ms at each zoom | 18 ms at each zoom |
| Pinch sweep, p95 | 19 ms | 18 ms |
| Drag 200, p95 / fps / intervals over 25 ms | 18 ms / 60 / 0 | 18 ms / 59.9 / 1 |
| First paint | 131 ms | 504 ms |

The same desktop harness also ran the base revision (`2527639`) at 10k on this machine. First paint was 133 ms, the drag was 60 fps, and the pinch sweep was 18 ms p95 against 17 ms idle. The new editor's 19 ms sweep was also 1 ms above its idle calibration. These are individual runs, with two intervals over 25 ms in the new sweep and one in the base sweep.

### Watch out for

WebKit's integer frame timestamps include display scheduling and other activity on the host. The initial CPU samples describe the start of each run. The first pinch through a dense area includes cold raster work.

### Sources

The measurements use the [in-page benchmark](../src/board/engine/bench.ts) and its [seeded board generator](../src/board/engine/synth.ts). No external measurements were used.

## Integrated Canvas and Work measurements

### Before

The five feature branches changed board rendering, process editing, workshop facilitation, Kanban and cycle planning. The comparison below uses their common starting commit `2527639`.

### Now

The same Mac ran the original and integrated previews in sequence in headed WebKit. Each run opened the seeded mixed board at 1440 × 900 and DPR 2, brought the page to the foreground and ran `window.__boardBenchAll()`. Pan covers fit, 10%, 40% and 100% zoom. The idle column measures frame intervals without input.

| Revision | Items | First paint | Idle p95 | Pan p95 | Zoom p95 | 200-item drag |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Starting commit | 10,000 | 183 ms | 17 ms | 17–18 ms | 17 ms | 60 fps |
| Starting commit | 25,000 | 522 ms | 17 ms | 17–18 ms | 18 ms | 60 fps |
| Integrated | 10,000 | 157 ms | 18 ms | 18 ms | 18 ms | 60 fps |
| Integrated | 25,000 | 533 ms | 18 ms | 17–18 ms | 20 ms | 60 fps |

### Watch out for

An earlier integrated run recorded 114–119 ms p95 for the two widest pans at 10k. At 25k it also recorded 228 ms p95 while idle and 145 ms at fit zoom. The paired run did not reproduce those stalls. Their cause remains unknown. The strict 16.7 ms target at 10k and native Windows measurements remain open.

### Sources

[Board benchmark scenarios](../src/board/engine/bench.ts) and [synthetic board generator](../src/board/engine/synth.ts). No external sources were used.


## Existing vault continuity

The release benchmark exercised attachment lookup, YAML property links, UTF-16 detection and the device-local index on synthetic vaults. Cold scan completion at 25k took 29.70 s, with API latency of 19.9 ms p95 during the scan.

| Measurement | 25k files | 50k files |
| --- | ---: | ---: |
| Warm startup | 0.338 s | 0.381 s |
| Note switch, p95 | 1.7 ms | 1.9 ms |
| Full-text search, p95 | 15.2 ms | 29.9 ms |
| External edit visible in search | 560 ms | 388 ms |

The uncapped database check read 5,000 rows at each size. The MCP benchmark returned a budget-limited response. A separate WebKit check reopened a synthetic 5,000-line page three times in the packaged interface. Maximum frame intervals during those runs were 125, 116 and 109 ms.

[Benchmark harness](../scripts/bench/bench.sh), [existing-vault checks](vault-continuity.md).
