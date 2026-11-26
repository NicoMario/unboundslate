# AI readiness: agents that write with undo, semantic search, OCR, agent tooling

## Before

The specification promises "100 % structured, machine-readable context for AI agents". Until Phase 4 that held for reading only:

- Agents could write tasks (`upsert_task`, `quick_capture`) but no notes, links, whiteboards or PDF highlights. Nothing recorded what an agent changed, and there was no way to take it back.
- The "semantic" search used a word-hashing embedding. It matched shared words, not meaning, and found nothing across languages (0 of 8 in the evaluation below).
- Handwriting on PDFs was stored as strokes. The `ocr_text` field existed, but nothing filled it, so pen notes never reached agents. Screenshots carried no text.
- Agents had to guess the vault's conventions (fields, allowed values, folders).
- (Before the agent tooling work, November 2026.) Agents could not list notes without a search query, see what changed, or read open checkboxes; reads cost 2.8–10× the note; natural-language searches returned nothing; Obsidian `.canvas` and Excalidraw drawings were invisible; and edits an agent made directly on disk were not visible anywhere. The audit measured 17 of 29 realistic tasks solved on real-world vaults.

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

- **Journal.** Every write tool runs inside `Vault::journaled`. While the tool runs, `write_file`, `trash_file` and `restore_file` on that thread record each file's content before the change and the hash after it. The result goes to `.unboundslate/agent-log.jsonl` with the tool, the agent (the MCP `clientInfo.name`, or "REST API") and a one-line summary. The log keeps the last 1,000 actions and is not synced.
- **Undo.**
  - Undo writes the recorded content back; files the agent created go to the vault trash.
  - It is refused when a file was changed after the agent wrote it, because the person's later edit would be lost. With `force` (in the app: "Undo anyway", then "Overwrite my edits") it goes ahead.
  - Read-only mode (`--read-only`) hides every write tool.
- **Dry run.** Every write tool accepts `dry_run: true`. Notes and links return a line diff, boards return the resulting topology and Mermaid, and annotations return the resulting Markdown. Nothing is written or logged.

**In the app:**

- When an agent writes, a toast names the change, and ⌘Z undoes it like any other step.
- **Agents → What agents changed** lists every action with time, agent, tool and files. The Undo state is shown per action: "Undo", "edited since" with "Undo anyway", or "Undone".
- In Knowledge, an unlinked mention in a note now has a **Link** action that uses the same mention linking.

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

### Agent tooling (November 2026): read tools, budgets, review inbox, scopes

The agent audit on real-world vaults (29 realistic tasks) found that agents could not list notes without a query, see what changed, or read open action items; that responses cost 2.8–10× the note they returned; that natural-language searches returned nothing; that Obsidian canvases and Excalidraw drawings were invisible; and that nothing showed a person what an agent had done in one place. This work closes those gaps. The code is in `src-tauri/src/mcp/agent_tools.rs`, `mcp/budget.rs`, `mcp/scopes.rs`, `core/review.rs`, `core/excalidraw.rs` and the review part of `core/agent.rs`.

```mermaid
flowchart LR
    agent["Agent<br/>(Claude Code, Cursor)"] -- "MCP (token or --scope)" --> layer
    subgraph layer["Agent layer (tools.rs call_ctx)"]
        refs["references: NFC/NFD, ambiguity → candidates,<br/>unknown → nearest matches"]
        budget["max_tokens / detail:<br/>compact by default, cut with a note"]
        scope["scope check on the files a write changed<br/>(rolled back when outside)"]
        preview["preview for tools without dry_run:<br/>apply, record diff, put back"]
    end
    layer --> read["list_nodes · recent_changes · open_items ·<br/>context_pack · search_nodes · get_node_context"]
    layer --> write["write tools → Vault::journaled"]
    write --> log[(".unboundslate/agent-log.jsonl<br/>before + after, reviewed_at")]
    watcher["file watcher"] -- "edit outside the tools<br/>during an agent session" --> log
    log --> inbox["Agents → Review agent changes:<br/>diff · Accept · Undo · filters"]
```

**New read tools**

| Tool | Answers | Example |
| --- | --- | --- |
| `list_nodes` | "All drafts in the Inbox", "all meetings of a client" — without a search query. Filters: folder (prefix or glob), exclude, type, status, client, tag, frontmatter `field`, modified date; sort by path, title, modified, created; pages with `offset`. Files the index cannot read are listed under `not_indexed` with the reason. | `{"folder": "01 Inbox", "status": "draft"}` |
| `recent_changes` | "What changed since Monday, and who changed it": `agent:<name> (act-…)`, `external edit during <agent> session`, `sync:<device>` or `person or other app`. | `{"since": "3d", "folder": "20 Kunden/Acme"}` |
| `open_items` | Open `- [ ]` checkboxes across notes (templates excluded) plus open task notes, sorted by due date, with the heading they sit under, the file line, and owner and due date parsed from the line (`**Mara:** … Fällig: 30.11.`, `@anna`, `📅 2026-12-01`, `bis 3.12.`). | `{"client": "Acme", "due_before": "2026-12-31"}` |
| `context_pack` | One call, one Markdown briefing within `max_tokens` (default 2500): key notes (cockpits/overviews) with excerpts, open items, recent decisions (decision notes and `Entscheidung:` lines), meetings (next and last), recent changes, boards described, PDF highlights, planned tasks with the critical path. Every line ends with its source path. | `{"client": "Acme", "max_tokens": 3000}` |
| `undo_agent_session` | "Undo everything you just did": every open change of one agent, newest first. | `{"agent": "claude-code"}` |

A client is matched by the `client` field, a `customer` field (and `customer_name`, `kunde`) or a folder named after the client, so `20 Kunden/<Kunde>/` vaults work without changing a byte.

**Smaller, explicit responses**

- Every tool takes `max_tokens` (estimated as bytes / 4) and `detail` (`compact` by default, `full`). Compact drops null fields and empty tags; then the biggest lists and texts are shortened until the response fits, and a `truncated` field says what was cut and how to get more. The default cap is 6,000 tokens.
- The text content of a tool result is compact JSON (it was pretty-printed).
- `get_node_context` returns the body, outgoing links with resolved paths, backlinks as `{path, title, line}` (deduplicated, with counts), transclusions and blockers. Unlinked mentions and semantically related notes come with `include: ["mentions", "related"]`; `section` returns only some sections; boards come as their Markdown description. The old shape is `detail: "full"`.
- `get_schema` is concise by default: one line per frontmatter field with the values in use, the custom keys the vault uses (e.g. `customer (7×)`), top folders, node types and the vault's own agent-rules notes. `detail: "full"` returns the old document.
- `resources/list` pages with `nextCursor` (100 per page) and no longer repeats titles and descriptions.

**Search for agents** (`search_nodes`, at the tool layer; the FTS internals are unchanged)

- `folder` and `exclude` filters (globs), and the alias-aware client filter.
- Stop words (German and English) are dropped. When no note contains every remaining word, the search falls back to any word, with a light stem ("experiments" finds "Experiment") and rarer words weighted higher; the response says `fulltext: "or"`.
- Near-identical copies (research snapshots, v1/v2/v3) collapse into one hit with `also_in`.
- Each hit says `why` it matched (title/text words, similar meaning) and which embedder ran; without the model the word-hashing leg only breaks ties.

**References and errors written for LLMs**

- A name that several notes share is an error that lists the candidate paths (it uses the index's `Ambiguous` result from the fidelity work). An unknown name returns the closest matches. Composed and decomposed Unicode names (macOS NFD) resolve either way, also for the original write tools, whose reference arguments are resolved to paths before they run.
- An undo that is refused names the newer logged changes that touched the files (`act-…`), or says a person or another app edited them.
- Write tools whose schema has no `dry_run` (`upsert_task`, `upsert_row`, `create_from_template`, `upsert_automation`, `resolve_conflict` at the time of writing) still preview: the change is applied, recorded as a diff and put back at once, without a log entry and with automation rules quiet. A tool that gains its own `dry_run` handles it itself.
- `create_from_template` takes `folder`; an Obsidian template is then copied with `{{date}}`, `{{date:DD.MM.YYYY}}`, `{{time}}` and `{{title}}` filled and named after the title.

**Boards from Obsidian**

- `*.canvas` (JSON Canvas) and Obsidian Excalidraw drawings (`*.excalidraw.md` with a plain or LZ-String-compressed scene, and raw `*.excalidraw`) are indexed as boards: frames, shapes with their text, free text and arrows bound to two elements (with their label) become the same topology, Mermaid and Markdown description as UnboundSlate boards. The LZ-String decoder is checked against vectors from lz-string 1.5.0.
- Both are read-only for agents: `edit_canvas` (dry runs included) refuses them. Obsidian canvases can be opened for writes under **Agents → Scoped agents → Obsidian canvases**; Excalidraw drawings stay read-only.

**Review inbox and scopes (Agents screen)**

- **Review agent changes** lists every logged change with filters (to review / accepted / undone / all, agent, tool, client or folder). **Review** shows per file the changes, the content before and the content after; **Accept** marks it reviewed; **Undo** puts it back (with "Undo anyway" when a person edited the file since). **Accept all shown** clears a reviewed batch. The log now stores the content after each change (up to 512 KB per file) and `reviewed_at`.
- **Edits outside the tools.** While an MCP client is active (a call in the last 30 minutes), the file watcher logs edits that did not come through the app or the tools as `external_edit`, for example Claude Code editing a note directly. The content before is rebuilt from the index (the body is stored verbatim; the frontmatter block is taken from the new file when it did not change) and verified against the indexed content hash; an unverified rebuild is marked "before rebuilt from the index". Consecutive edits of one file within five minutes fold into one entry. The setting offers "while an agent is connected" (default), "always" and "off".
- **Scoped agents.** A scoped token (created under Agents, stored in `<config>/agents.json`, outside the vault) or `--scope "<glob>"` on the headless server limits writes to matching paths, e.g. `20 Kunden/Acme/**`. The server checks the files a tool actually changed; anything outside, and any hidden folder, is rolled back and refused with an error that names the allowed globs. Dry runs are checked too, and a scoped agent cannot undo changes outside its scope. Read-only tokens see no write tools.

**Evaluation** (`scripts/agent-eval/`)

`run_eval.py` starts the headless server over stdio on a copy of a vault, runs scripted tasks (tool calls whose arguments can use values from earlier responses), checks assertions (text, paths in the top results, JSON values, files on disk, unchanged files) and records success, calls and response size per task. `tasks.json` holds the 29 tasks of the agent audit on the synthetic fixture vault `fixture-vault/`, each with the call sequence an agent needed before (`before`) and the one it needs now (`after`); `--compare` prints the table.

```bash
python3 scripts/agent-eval/run_eval.py --bin <unboundslate-mcp> --vault scripts/agent-eval/fixture-vault \
  --tasks scripts/agent-eval/tasks.json --plan after --out /tmp/after.json
python3 scripts/agent-eval/run_eval.py --compare /tmp/before.json /tmp/after.json
```

Results ("before" = the release build from before this work, "after" = this branch; both without the semantic model, hashing fallback; tokens = response bytes / 4):

**Synthetic fixture** (in the repository; reproducible with the commands above):

| # | Task | Before: ok / calls / tokens | After: ok / calls / tokens |
|---|---|---|---|
| 1 | Welche Kunden haben offene Projekte und was ist der nächste Schritt? | ✓ / 4 / 2017 | ✓ / 1 / 900 |
| 2 | Fasse die Methode 'Engpässe finden und gewichten' zusammen und verlinke verwandte Notizen | ✓ / 2 / 1597 | ✓ / 2 / 451 |
| 3 | Lege eine Meeting-Notiz für Nordlicht an, Agenda aus den offenen Punkten | ✓ / 7 / 2506 | ✓ / 2 / 512 |
| 4 | Find everything about pricing | ✗ / 1 / 578 | ✓ / 1 / 452 |
| 5 | What changed recently? | ✗ / 1 / 12 | ✓ / 1 / 158 |
| 6 | Create a task board for project Belegerkennung | ✓ / 2 / 1163 | ✓ / 2 / 388 |
| 7 | Read the Excalidraw drawing | ✗ / 2 / 936 | ✓ / 2 / 416 |
| 8 | Show my leads database | ✓ / 1 / 5 | ✓ / 1 / 4 |
| 9 | Neue Meeting-Notiz aus der Vorlage Meeting | ✗ / 2 / 10 | ✓ / 1 / 92 |
| 10 | Was steht diese Woche im Kalender? | ✓ / 1 / 27 | ✓ / 1 / 23 |
| 11 | Wann habe ich morgen Zeit? | ✓ / 1 / 171 | ✓ / 1 / 110 |
| 12 | Plane meine Aufgaben für die Woche | ✗ / 1 / 82 | ✓ / 2 / 287 |
| 13 | Block 90 min for the migration preview | ✓ / 2 / 290 | ✓ / 2 / 214 |
| 14 | Welche Automationen laufen? | ✓ / 1 / 10 | ✓ / 1 / 7 |
| 15 | Lege eine Automation an (Test), nur als Vorschau | ✗ / 2 / 183 | ✓ / 2 / 197 |
| 16 | Is sync healthy? | ✓ / 2 / 109 | ✓ / 2 / 42 |
| 17 | Preview importing this .ics | ✓ / 1 / 198 | ✓ / 1 / 175 |
| 18 | Welche Aufgaben sind bei Nordlicht offen? | ✗ / 4 / 1551 | ✓ / 1 / 352 |
| 19 | Wann ist die UStVA fällig? | ✗ / 1 / 874 | ✓ / 1 / 634 |
| 20 | Was kosten unsere laufenden Abos? | ✓ / 2 / 2617 | ✓ / 2 / 580 |
| 21 | Which systems does Nordlicht use? | ✓ / 2 / 1673 | ✓ / 2 / 578 |
| 22 | Show all draft notes in the Inbox | ✗ / 1 / 12 | ✓ / 1 / 75 |
| 23 | Which products exist and what is their status? | ✗ / 1 / 156 | ✓ / 1 / 64 |
| 24 | List architecture decisions | ✓ / 1 / 18 | ✓ / 1 / 75 |
| 25 | Which experiments validated demand for the café product? | ✗ / 1 / 598 | ✓ / 1 / 413 |
| 26 | Link the meeting to the customer cockpit | ✗ / 1 / 105 | ✓ / 2 / 161 |
| 27 | Move the method note to another section, then undo | ✓ / 3 / 381 | ✓ / 3 / 305 |
| 28 | Quick capture: Mara: Testlauf Ordnerumstellung für Nordlicht bis Freitag (dry run) | ✓ / 1 / 90 | ✓ / 1 / 61 |
| 29 | Edit the subscriptions note twice, then undo | ✓ / 5 / 605 | ✓ / 5 / 469 |

| | Before | After |
|---|---|---|
| Tasks passed | 17/29 (58.6 %) | 29/29 (100.0 %) |
| Median calls per task | 1 | 1 |
| Mean calls per task | 1.93 | 1.59 |
| Median response tokens per task | 198 | 214 (1.08×) |
| Total response tokens | 18574 | 8195 |
| tools/list size (bytes) | 29154 | 39633 |

**Copies of real-world vaults** (607 notes; same 29 tasks, task file kept outside the repository):

| | Before | After |
|---|---|---|
| Tasks passed | 17/29 (58.6 %) | 27/29 (93.1 %) |
| Mean calls per task | 1.93 | 1.59 |
| Total response tokens, all 29 tasks | 60,912 | 23,796 (0.39×) |
| Median response tokens per task, all tasks | 286 | 374 |
| Median response tokens per task, the 17 tasks both pass | 286 | 207 (0.72×) |
| Median `get_node_context` response | 24,822 B | 6,840 B (0.28×) |

The per-task median over all tasks rises because twelve tasks that used to end in an empty or wrong answer (a few dozen bytes) now return the answer. The two remaining failures: "find everything about pricing" (research snapshots still outrank the canonical note unless the agent passes `exclude`, which the tool description suggests), and an English question about product experiments against German notes (without the semantic model too few words are shared).

The same 29 tasks were also run locally on copies of real-world vaults with a task file that stays outside the repository; only the numbers are reported here.

## Watch out for

- **Undo is per file content.** If a person edits a file after the agent, undo needs `force` and then discards that edit. Undo of an agent action that created a file moves it to `.unboundslate/trash/`, not to oblivion. The log lives in `.unboundslate/`, which is not synced; another machine does not see this machine's agent log.
- **Edits outside the tools are captured only during agent sessions and only for Markdown.** The file watcher must run (the app, or the headless server without `--no-watch`). A session counts as active for 30 minutes after an MCP call; edits by a person in Obsidian during that time are logged too (as "external edit during … session"). When the frontmatter changed in the same edit, the rebuilt "before" cannot be verified and is marked; undo then writes that rebuilt text. Boards and binary files edited outside the tools are not captured.
- **Scopes check what was written, not what was read.** A scoped token limits writes; it does not hide notes outside its folders from reading. Scoped tokens live in `<config>/agents.json` (file mode 600) and are compared like the main token.
- **The preview for tools without `dry_run` really writes for a moment.** The files are put back immediately and nothing is logged, but a file watcher or sync running at that instant may see the transient change.
- **`tools/list` grew** from about 29 KB to 40 KB (five new tools and longer descriptions with examples); responses shrank much more than that per session.
- **Search ranking without the model is word-based.** With the hashing fallback, semantic hits only fill places after the full-text hits. Research copies are collapsed only when their bodies are identical; different snapshots of a topic still compete, and `exclude` is the remedy.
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
- JSON Canvas 1.0 specification (Obsidian `.canvas`): https://jsoncanvas.org/spec/1.0/
- Obsidian Excalidraw plugin, file format (`compressed-json` drawing block): https://github.com/zsviczian/obsidian-excalidraw-plugin
- Excalidraw element schema (bound text `containerId`, arrow `startBinding` / `endBinding`, frames): https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/element/types.ts
- LZ-String (compression used by the Excalidraw plugin; reference vectors from version 1.5.0): https://github.com/pieroxy/lz-string
- MCP pagination (`cursor` / `nextCursor`) and structured tool output: https://modelcontextprotocol.io/specification/2025-06-18/server/utilities/pagination
- Unicode Standard Annex #15, normalization forms (NFC/NFD): https://unicode.org/reports/tr15/
- The November 2026 agent audit of UnboundSlate on real-world vaults (local report, not committed; it quotes real notes).
- No studies or YouTube videos were used for the agent tooling work.
- No YouTube videos were used.
