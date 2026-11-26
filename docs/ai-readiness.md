# AI readiness: agents that write with undo, semantic search, OCR (Phase 5)

## Before

The specification promises "100 % structured, machine-readable context for AI agents". Until Phase 4 that held for reading only:

- Agents could write tasks (`upsert_task`, `quick_capture`) but no notes, links, whiteboards or PDF highlights. Nothing recorded what an agent changed, and there was no way to take it back.
- The "semantic" search used a word-hashing embedding. It matched shared words, not meaning, and found nothing across languages (0 of 8 in the evaluation below).
- Handwriting on PDFs was stored as strokes. The `ocr_text` field existed, but nothing filled it, so pen notes never reached agents. Screenshots carried no text.
- Agents had to guess the vault's conventions (fields, allowed values, folders).

## Now

```mermaid
flowchart LR
    agent["Agent<br/>(Claude Code, Cursor, n8n)"] -- MCP / REST --> tools
    subgraph tools["16 MCP tools"]
        read["read: get_schema, search_nodes,<br/>get_node_context, get_canvas_topology,<br/>get_pdf_highlights, get_work_plan, ..."]
        write["write: write_note, upsert_task, quick_capture,<br/>link_nodes, edit_canvas, annotate_pdf"]
        undo["get_agent_activity, undo_agent_change"]
    end
    write --> journal["Vault::journaled<br/>records every file touched<br/>+ its content before"]
    journal --> files[(".md · .canvas.json · .annotations.json")]
    journal --> log[(".unboundslate/agent-log.jsonl")]
    log --> ui["Agents screen: What agents changed · Undo<br/>toast + ⌘Z for the latest change"]
    undo --> log
```

### Agents can write everything they can read, and a person can take it back

| Tool | What it does |
| --- | --- |
| `get_schema` | Machine-readable conventions. Covers frontmatter fields with types and allowed values, and the clients, statuses and tags in use. Also covers body syntax (links, transclusion, block ids, callouts), canvas node types and colours, folder conventions, and how dry runs and undo work. Also available as the resource `slate://schema`. |
| `write_note` | Create a note (meeting, decision, spec, ...) or edit one. It can set frontmatter fields (typed keys are validated, `null` removes a key, `id` cannot change), replace the body, append at the end, append into a section (created when missing) or replace one section. New notes go to `clients/<client>/` (meetings to `.../meetings/`) or `notes/`. |
| `link_nodes` | Add or remove a typed relation (`blocks`, `blocked_by`, `parent`, `related`). Alternatively add a `[[link]]` under "Related", or turn the first plain mention of the target's title into a link (`mention`). The mention form skips code, existing links and headings. |
| `edit_canvas` | Add, connect, update and remove items on a whiteboard, as a list of operations. Items are stickies, text, frames, shapes, live cards, section cards and links. Without coordinates, new nodes are placed in the named frame (the frame grows) or next to the board. Nodes are addressed by id, by an `id` the agent chose earlier in the call, or by their exact text or frame name. If no match is found, the error lists the names on the board. A board can also be addressed by the name of the note it sits next to. The tool returns the new topology and Mermaid. |
| `annotate_pdf` | Highlight a passage, with an optional comment. The passage must appear in the PDF text, and its page is found automatically. Notes that embed the PDF get their Extracted Highlights section updated. The layer stores the passage only; the viewer finds it in the text layer the first time the page is shown and stores the rectangles. |
| `get_agent_activity`, `undo_agent_change` | The log, and undo of one entry. |

**How it works:**

- **Journal.** Every write tool runs inside `Vault::journaled`, under the vault write lock (see "Data safety" below). While the tool runs, `write_file`, `trash_file` and `restore_file` on that thread record each file's content before and after the change. The result goes to `.unboundslate/agent-log.jsonl` with the tool, the agent (the MCP `clientInfo.name`, or "REST API") and a one-line summary. The log keeps the last 1,000 actions and is not synced.
- **Undo.**
  - Undo writes the recorded content back; files the agent created go to the vault trash.
  - It is refused when a file was changed after the agent wrote it. The refusal names the newer agent actions on that file, or says it was edited outside the agent log.
  - With `force` (in the app: "Undo anyway"), only this action's own lines are reverted: a three-way merge with the action's result as the base, the current file and the content before the action. Later edits stay. When later edits overlap the action's lines, the file goes back to its state before the action, and every later action on that file is marked `superseded_by` and can no longer be undone, so its stale snapshot cannot bring the reverted content back.
  - Read-only mode (`--read-only`) hides every write tool and `import_preview`.
- **Dry run.** Every write tool accepts `dry_run: true`, and the dry run goes through the same validation as the real call (paths, symlinks, hidden folders, typed fields). Notes, tasks, rows, template pages, links and undos return a line diff; `move_note` returns the target and the files whose links would change; boards return the resulting topology and Mermaid; annotations return the resulting Markdown; automations return the diff of `automations.json`; `resolve_conflict` describes what it would do. Nothing is written or logged.
- **Unknown arguments are rejected.** A misspelt `dryrun` or any other key that is not in the tool's schema fails with `InvalidArguments` that lists the allowed keys, before anything runs. Documented aliases (`id`/`path` for `ref`) still work.

**In the app:**

- When an agent writes, a toast names the change, and ⌘Z undoes it like any other step.
- **Agents → What agents changed** lists every action with time, agent, tool and files. The Undo state is shown per action: "Undo", "edited since" with "Undo anyway", or "Undone".
- In Knowledge, an unlinked mention in a note now has a **Link** action that uses the same mention linking.

### Data safety for parallel agents, editors and other programs (November 2026)

**Before.** The audit on copies of real-world vaults ([audit-2026-11.md](audit-2026-11.md), P0 items 1–4 and 6) found that 40 parallel `write_note` appends to one note lost 25–60 % of the acknowledged appends and in 4 of 12 rounds the whole original body: every thread used the same temp file name, and read-modify-write had no lock. Agent writes followed symlinks out of the vault, four write tools ignored `dry_run` and wrote for real, unknown arguments were silently ignored, a forced out-of-order undo brought reverted lines back, and the editor's autosave overwrote whatever had changed on disk.

**Now.**

```mermaid
sequenceDiagram
    participant A1 as Agent call 1
    participant A2 as Agent call 2 (or 2nd process)
    participant L as Vault write lock<br/>(in-process + .unboundslate/write.lock)
    participant F as Note on disk
    participant J as Agent log
    A1->>L: agent_write: acquire
    A2->>L: acquire (waits)
    A1->>F: read (hash remembered)
    A1->>F: hash unchanged? write temp file, fsync, rename
    A1->>J: append action (before/after, secrets masked)
    A1->>L: release
    L-->>A2: acquired
    A2->>F: read the new version, append, write
    A2->>J: append action
    A2->>L: release
```

- **One write lock per vault.** `Vault::write_lock()` is re-entrant on the owning thread. `agent_write`, undo, editor saves (`save_node_raw`, `save_board`, `save_annotations`), `upsert_task`, `set_row_values`, `add_row`, `create_from_template`, automations, `move_note`, highlight blocks and sync's write step run their whole read-modify-write under it. The outermost holder also takes an advisory lock (`flock`) on `.unboundslate/write.lock`, so the desktop app and a headless `unboundslate-mcp` on the same folder are serialized too. A writer that waits more than 60 s gets `vault busy`, never a silent loss.
- **Compare-and-swap against other programs.** Obsidian, VS Code or git do not take the lock. While the lock is held, every read through `read_node` / `read_tracked` remembers the file's hash; `write_file` re-reads the file right before replacing it and fails with `conflict: … was changed by another program` if it differs. The agent sees an error and can retry; nothing is overwritten.
- **Atomic writes.** Each write uses its own temp file (`.<name>.us-<pid>-<thread>-<n>.tmp`), flushed with `fsync` before the rename, and the folder is synced after it. The agent log, automation state, folds, calendar state and the folder sync backend use the same helper.
- **Containment.** `abs_path` resolves symlinks: a path whose deepest existing part resolves outside the vault is refused for reads and writes; dangling links and link cycles are refused. Writes also refuse a symbolic link as the target (a rename would replace the link) and hidden files and folders (`.git`, `.obsidian`, `.unboundslate` except the automation rules). Symlinks that stay inside the vault keep working for reads. Over MCP, `import_preview` only reads exports inside the vault and is off in read-only mode; the desktop app's import dialog may still read a folder the user chooses.
- **Undo** as described above (revert only the action's lines; otherwise supersede later actions).
- **Secrets.** Notes are scanned for likely secrets (private keys, Google OAuth client secrets and API keys, AWS keys, GitHub, OpenAI, Anthropic, Stripe and Slack tokens, JWTs, `password:`/`client_secret:`/`api_key=` assignments with a long mixed value). `get_node_context` returns `secrets_warning`, the note header in the app shows it, `Vault::secret_findings()` lists the affected notes. Semantic chunks and search snippets hold `⟦secret:<fingerprint>⟧` instead of the value. Agent-log snapshots mask every secret that is still in the file after the action; undo puts the value back from the current file.

**Measured on copies of the real vaults** (consulting: 451 notes, 26 symlinks out of the vault; saas: 135 notes). The checks are `tests/data_safety_acceptance.rs` (run on a throw-away copy, see its header) and a REST driver that starts one or two `unboundslate-mcp` processes on the same copy and fires 40 parallel `write_note` appends per note, 3 notes, 4 rounds:

| Check | consulting | saas |
| --- | --- | --- |
| 40 parallel appends, in process (5 notes) | 200 of 200 present, 200 reported ok, 5 of 5 bodies intact | 200 / 200, 5 / 5 |
| 40 parallel appends over REST, one process | 480 of 480 present and reported ok, 480 log entries, 0 temp files left | 480 / 480 |
| The same, two processes on one vault | 480 of 480 present and reported ok, 0 lost, 0 wrong reports | 480 / 480 |
| Editor save after an external change (every note) | 451 saves, 451 merged, 0 external changes lost, 0 editor texts lost | 135 / 135, 0 / 0 |
| Symlink escape attempts (write, create, task, move, move dry run, read, trash per link; `..`, absolute, `.git`, `.obsidian`, `import_preview /etc/hosts`) | 214 of 214 refused, sentinel folders unchanged | 6 of 6 refused |
| Every write tool with `dry_run` (376 calls on 60 notes, boards, templates) | 0 of 965 files changed, 0 log entries | 0 of 142 files changed |

Before the fix the audit measured 25–60 % of acknowledged appends lost. The first two-process run after the fix lost nothing but reported 120 (consulting) and 6 (saas) writes as failed that had been written, because the shared SQLite index answered "database is locked" during re-indexing. The index connection now waits for the other process (`busy_timeout`, `BEGIN IMMEDIATE` for write transactions), and an agent action that fails after writing files reports `partially applied: … logged as act-…` instead of a plain error.

Permanent regression tests with synthetic data: `core/safety_tests.rs` (40 concurrent appends, two vaults on one folder, compare-and-swap, symlink escapes, dry run of every write tool, unknown arguments, out-of-order undo, secrets in the log), `core/safe_save.rs`, `core/writelock.rs`, `core/secret_scan.rs`, `core/sync/merge.rs`.

### Semantic search with a local model

- **Passages.** Every node is split into passages of about 480 characters along paragraphs and sentences (`chunk_text`, at most 400 per node). Each passage is embedded with the node title as context. A node's best passage decides its rank and becomes the search snippet. Agents therefore see why a long note or PDF matched.
- **Storage.** Passages are stored in the `chunks` table. sqlite-vec computes the cosine distance (`vec_distance_cosine`) in SQL, so client, type, status and tag filters apply in the same query. The index schema moved to version 2; an older index is dropped and rebuilt from the files on the next scan.
- **Model.** EmbeddingGemma 300M (int8 ONNX, 768 dimensions, more than 100 languages), run with ONNX Runtime through fastembed.
  - **Install:** **Agents → Semantic search → Install model · 330 MB** downloads it once from Hugging Face into `<config>/models` (never into the vault). From then on it runs offline on the Mac, and the app and the headless MCP server load it on start.
  - **Background embedding:** a worker thread embeds the passages the model has not processed (32 per batch) without blocking indexing or the UI.
  - **Fallback:** until the model is installed, the word-hashing embedder is used.
- **Hybrid search** (the default) fuses FTS5 and semantic ranks with reciprocal rank fusion.

Measured on the demo vault with eight queries that share almost no words with the note they should find, half of them in German against English notes. The test is `tests/semantic_eval.rs`; run it with `UNBOUNDSLATE_MODELS=<dir> cargo test --release --test semantic_eval -- --ignored --nocapture`.

| Embedder | Target in top 3 | Notes |
| --- | --- | --- |
| Word hashing (before) | 0 / 8 | |
| paraphrase-multilingual-MiniLM-L12-v2 (int8) | 3 / 8 | Tried, not used |
| multilingual-e5-small | 5 / 8 | Tried, not used; 470 MB |
| **EmbeddingGemma 300M (int8)** | **6 / 8** | Five of the six hits at rank 1 |
| Hybrid with EmbeddingGemma | 6 / 8 | |

- **Misses.** The two misses are "Anmeldung mit dem Firmenkonto" → "SSO integration with Azure AD" and "how fast does the system answer" → "Latency test plan" (found at rank 4).
- **Speed** (Apple Silicon, release build): about 40 ms per query including the model, and about 40 ms per passage while embedding in the background.

### Handwriting and images are read on the device (OCR)

- **Grouping.** Ink strokes on a PDF page that come within 18 points of each other form one handwritten note (`group_ink`).
- **Reading.** Each note is drawn black on white with tiny-skia and read by Apple's Vision framework. The request is `VNRecognizeTextRequest` at the accurate level with German and English and language correction, and it runs on the device.
- **Storage.** The first stroke carries `ocr_text`, the ids of the other strokes (`ocr_of`) and a hash of the strokes (`ocr_hash`), so unchanged notes are not read again. Text that was typed in or imported (`ocr_text` without a hash) is kept.
- **When it runs.**
  - After every save in the PDF viewer, in the background. The viewer reloads the layer when the text is in, and the annotation list shows the strokes as one entry with the recognized text.
  - Once for all layers when a vault opens.
  - Saves from the viewer that do not know the result yet keep it, and results are merged into the current layer, so strokes drawn during recognition are not lost.
- **Images.** PNG, JPEG, HEIC and other images in the vault are read when they are indexed. Their text is searchable and reaches agents through `search_nodes` and `get_node_context`.

## Watch out for

- **Undo is per file content.** If a person edits a file after the agent, undo needs `force`; it keeps the later edit unless it overlaps the agent's lines, in which case that edit is discarded and later agent actions on the file become superseded. Logs written before November 2026 have no "after" content, so a forced undo of an old entry always restores the file and supersedes later actions. Undo of an agent action that created a file moves it to `.unboundslate/trash/`, not to oblivion. The log lives in `.unboundslate/`, which is not synced; another machine does not see this machine's agent log.
- **The write lock is per vault, not per file.** Writes take milliseconds, so this is invisible in practice, but a long multi-file action (a `move_note` that rewrites links in many notes) makes other writers wait until it is done. The cross-process part is an advisory `flock`: it protects UnboundSlate processes from each other, not from other programs; those are covered by the hash check, which leaves a window of microseconds between the check and the rename. On a file system without `flock` (some network shares) the app logs a warning and continues with the in-process lock and the hash check.
- **A conflict is an error, not a retry.** When another program changes a note in the middle of an agent call, the call fails with `conflict:`. Agents should read the note again and retry.
- **Secret detection is pattern based.** It finds known key formats and `key: value` assignments with a long value of letters and digits; it does not find a password written as prose, and it may flag a long ID after `token:`. The values stay in the note itself (and in the vault trash and sync store); the warning asks the user to move them to a password manager. An agent action that *removes* a secret keeps that secret in its log snapshot, because undo needs it.
- **Symlinks out of the vault are no longer readable.** A folder linked to another vault (common in a real-world vault) is skipped by the scanner as before, and reads and writes through it are refused.
- **Writes outside the tools are not logged.** An agent that edits files directly on disk (for example Claude Code with file access) bypasses the log. Only MCP and REST writes are journaled. The file watcher still picks those edits up.
- **Model licence and download.** EmbeddingGemma is under the Gemma Terms of Use, which include a prohibited-use policy; the download is opt-in and the licence is named in the app. The download uses Hugging Face; if `~/.cache/huggingface/token` exists, the hf-hub library sends it with the download. The model files need about 330 MB.
- **Embedding a large vault takes time.** At about 40 ms per passage, 25,000 notes with three passages each take about 50 minutes in the background on first install. Semantic search covers what is done; the Agents screen shows the progress.
- **OCR quality.** Vision reads neat block letters and ordinary handwriting well. Scribbles, single symbols and sketches give empty or wrong text; the note then shows "Handwriting, not readable". There is no OCR on Windows or Linux yet (the `TextRecognizer` trait is the hook). Scanned PDFs without a text layer are still not read, because rendering PDF pages in Rust needs pdfium.
- **`annotate_pdf` needs the PDF's text layer.** Agents should quote from `get_node_context` of the PDF; whitespace and case are ignored. An agent highlight has no rectangles until the page has been shown once in the viewer.
- **Measured on a small vault.** The 6/8 figure is for eight queries on the demo vault, not a benchmark. Larger and real vaults may behave differently.

## Sources

- Model Context Protocol, tools and annotations (`readOnlyHint`, `destructiveHint`): https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- sqlite-vec, `vec_distance_cosine` and loading the extension from Rust: https://alexgarcia.xyz/sqlite-vec/ and https://github.com/asg017/sqlite-vec
- fastembed-rs (ONNX Runtime embeddings in Rust): https://github.com/Anush008/fastembed-rs
- EmbeddingGemma model card and prompt format (`task: search result | query:`, `title: … | text:`): https://ai.google.dev/gemma/docs/embeddinggemma/model_card
- ONNX export used: https://huggingface.co/onnx-community/embeddinggemma-300m-ONNX
- Gemma Terms of Use: https://ai.google.dev/gemma/terms
- multilingual-e5 (compared, not used): https://huggingface.co/intfloat/multilingual-e5-small
- Reciprocal rank fusion (Cormack, Clarke, Büttcher 2009): https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf
- Apple Vision, `VNRecognizeTextRequest`: https://developer.apple.com/documentation/vision/vnrecognizetextrequest
- objc2-vision (Rust bindings): https://docs.rs/objc2-vision
- tiny-skia: https://github.com/RazrFalcon/tiny-skia
- Data safety: the November 2026 audit reports (local, not committed) and [audit-2026-11.md](audit-2026-11.md); Rust `std::fs::File::lock` / `try_lock` (advisory `flock` on Unix, stable since Rust 1.89): https://doc.rust-lang.org/std/fs/struct.File.html; the macOS manual pages `flock(2)`, `fsync(2)` and `rename(2)` (`man 2 flock`). The secret patterns use the publicly known token prefixes (GitHub `ghp_`/`github_pat_`, Google `GOCSPX-` and `AIza`, AWS `AKIA`, Stripe `sk_live_`, Slack `xox…`, OpenAI `sk-`, Anthropic `sk-ant-`); no external list or study was used.
- No YouTube videos were used.
