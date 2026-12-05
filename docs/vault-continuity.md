# Working in an existing Obsidian vault

## Before

The app already edited a selected folder in place. A folder mirrored by a desktop sync client could look like an ordinary local folder and receive a SQLite index inside the mirror. Custom Kanban columns lived in the webview on one computer. Existing databases, Work and the meeting editor exposed different entry points for the same weekly review.

## Now

Choose **Open existing folder** and select the directory containing the vault’s own `.obsidian` folder. Choose **Check vault compatibility** before opening it. The scan lists counts and examples of local files, file links, nested vaults, enabled plugins, scripts with app links, query blocks and drawings. It skips placeholders, hidden content directories and symbolic links. Opening creates the app’s metadata directory. Existing notes keep their folder names and file format.

| Data | Location | What travels in a folder mirror |
| --- | --- | --- |
| Notes, meetings and task notes | Existing Markdown files. Vault conventions choose where new notes go. | Body, properties, due dates, status and card rank |
| Meeting action items | The original Markdown checkbox line | Completion and inline dates |
| Whiteboards and workshop walls | Native `.canvas.json` files | Board items, connectors, positions and workshop content saved in the board |
| Database and weekly review | Markdown database note, with source, properties, filters and views in YAML | The definition. Each device builds results from its local files. |
| Kanban layout and named board filters | `.unboundslate/work-board.json` and `.unboundslate/views/*.json` | Custom column names and order, grouping, colours, limits and saved views |
| Attachments and PDF highlights | The asset and its annotation sidecar | Both files |
| Agent proposals and undo | A Markdown proposal beside its target and `.unboundslate/agent-log.jsonl` | Pending review, recorded changes and available undo entries |
| Index, write lock and version snapshots | Device state directory shown in Settings → Vault. A legacy local vault may still use its original state directory. | Fresh vaults rebuild the index on each device. Version snapshots in that directory require a separate backup. |
| Recent vaults, MCP access token and UI preferences | Local app configuration and webview storage | Each installation has its own access credentials and navigation state. |

```mermaid
flowchart LR
    A["Local vault files and .unboundslate metadata"] <-->|"Google Drive desktop client"| B["Cloud folder"]
    B <-->|"Google Drive desktop client"| C["Second device's vault files"]
    A --> D["Local search index and history"]
    C --> E["Second device's index and history"]
```

**Weekly review.** Enable checkbox tasks under Settings → Conventions if meeting checkboxes are actionable. In Today or Work open **Saved reviews → Create weekly review**. The first view shows overdue items and items due today through six days from today. The other views show undated items and all open work. Selecting a checkbox result takes you to its source line. **Open database** lets you change filters and save another view. MCP reads the identical definition with `query_database` and its `database` and `view` arguments. The ordinary page embed `![[Weekly review#All open]]` works too. To reuse an older device’s custom Kanban columns, select **Work → Board → Edit columns → Use this device’s previous column layout** in the intended vault.

**Text encoding.** The page editor and Markdown source can edit UTF-8 and BOM-marked UTF-16 in either byte order. The index searches the decoded text. Saving an unchanged page leaves the file untouched. Edits, local history and overlapping conflict copies preserve its encoding. Damaged or unknown encodings open in a read-only preview. Agent text changes and task-property commands require UTF-8.

**Attachment links.** Open a wiki link or relative Markdown link to a regular file in the vault. The index records its name and location. The desktop page shows a literal preview for supported text files up to 256 KiB and a Finder or Explorer button for the original. Binary workbooks and archives open as file cards. This also works for files without extensions.

**Notes and drawings.** The page editor renders Mermaid locally and exposes the editable fence under **Diagram source**. Wiki links in YAML string values and lists contribute to outgoing links and backlinks. **Copy page link** creates an `unboundslate://open` URL with a vault name and relative path. The app also understands Obsidian’s `open` links with a vault, file and optional heading. Register a folder by opening it once. When several vaults share a name, use the full vault path on that device. The desktop bundle declares both URL schemes. The operating system chooses the handler for external links. Existing Obsidian commands for creating or modifying files are outside this handler’s scope.

On Canvas, open an Excalidraw drawing and select **Create editable copy**. This creates a separate native board next to it. Shapes, bound connectors, text, frames, ink and unbound lines have native representations. Embedded images appear as placeholders. A JSON Canvas file also offers a copy when in-place JSON Canvas writes are disabled.

**Agent review.** An agent can call `propose_note` with the same note input and dry-run option as `write_note`. The real proposal is an ordinary file within its write scope. Open **Review** on the target page, in Work or in Agents to compare the changes. A proposal in a visible status column appears in its proposed destination. Accepting applies the displayed revision, removes the proposal and records one undoable action. Dismissing keeps the target as it was. A changed target requires a fresh proposal.

## Continuing development

Start with the [project rules](../AGENTS.md) and [parity table](parity.md). Issue #23 and pull request #24 track this change. Check the current branch and CI before picking up open work. All acceptance runs can use fictional files in a fresh checkout. A contributor needs no private vault, account credentials or previous chat.

| When changing | Start here | Preserve |
| --- | --- | --- |
| Folder selection, preflight or cache placement | [Compatibility reader](../src-tauri/src/core/compatibility.rs), [device state](../src-tauri/src/core/cloud.rs) | Preflight reads files without opening a writable vault. An ordinary folder may be mirrored. |
| Notes, links, diagrams or drawings | [Encoding](../src-tauri/src/core/note_encoding.rs), [editor extensions](../src/editor/extensions.ts), [knowledge screen](../src/screens/Knowledge.tsx), [drawing conversion](../src-tauri/src/core/excalidraw.rs) | Resolve links from the source note. Keep original bytes and drawing files recoverable. |
| Tasks, reviews or Kanban | [Database query](../src-tauri/src/core/database.rs), [review picker](../src/components/VaultReview.tsx), [board preferences](../src-tauri/src/core/work_board.rs) | A checkbox stays in its meeting note. Desktop and MCP query the same saved definition. |
| Agent proposals | [Proposal implementation](../src-tauri/src/core/proposals.rs), [desktop decisions](../src-tauri/src/app_continuity.rs) | Validate scope and revision. Accept and undo through the existing journal. |

From the repository root, install the locked dependencies and run the focused checks:

```sh
npm ci
npx vitest run src/screens/Knowledge.source.test.tsx src/editor/markdown.test.ts src/lib/pageLinks.test.ts
cargo test --locked --manifest-path src-tauri/Cargo.toml --test vault_continuity
npm run gates
```

The [restore test](../src-tauri/tests/vault_continuity.rs) creates two vaults and isolated caches and checks the weekly review, drawing, saved layout, scope and undo. The [editor integration tests](../src/screens/Knowledge.source.test.tsx) exercise real page and source edits, read-only decoding and clicks on relative attachments. For index changes, rerun the [benchmark](performance.md#existing-vault-continuity) on generated files. For desktop acceptance, use two invented files of the same name in separate folders, follow a relative link from a note, then reopen the vault with a fresh device cache.

**Remaining decisions.** Validate required plugin workflows individually before declaring replacement parity. For a drawing-fidelity change, start with a synthetic scene containing an embedded image, rotated shape or pressure-sensitive stroke. For concurrent offline sync, test the same file on two independent clients and verify that both edits can be recovered. A public release and its platform signing are tracked separately in the [release guide](releases.md). Keep case details, machine paths, account names and private inventory counts out of handoffs, issues, screenshots and commits.

## Watch out for

- Make the complete folder available offline and include hidden files when transferring or backing up the vault. Provider recognition uses the path. For a manually mirrored ordinary folder, Drive’s own client reports its connection and transfer state.
- Two devices can change the same Markdown, board or settings file while offline. Drive copies files independently. Settings → Vault health identifies common provider conflict filenames. Compare divergent versions before choosing one. A complete folder backup includes the hidden metadata directory.
- The compatibility scan checks up to 50,000 entries, 8 MiB per file, 256 MiB of file reads and 250,000 link occurrences. A filename match cannot prove that a link resolves to the intended heading or alias. Plugin IDs are an inventory. Obsidian plugins, DataviewJS, Tasks queries and Bases definitions each need a workflow check or a replacement.
- A copied Excalidraw scene approximates styling and geometry. Pressure-sensitive ink, rotated objects and embedded binaries need visual inspection of the original. Mermaid rendering is bounded at 50,000 characters and 500 edges. Agent proposals support Markdown changes up to 96 KiB per target.
- The integration test transfers synthetic files between isolated roots, opens the second with a fresh cache, reopens a saved review, verifies a drawing and undoes an accepted edit. This exercises the restoration contract. A separate macOS test used a new synthetic Google Drive folder. Server and independent download checksums matched for all 17 files, including hidden settings, a binary attachment and an edited UTF-16 note. The restored note kept its byte order, line endings and supplementary Unicode character. The downloaded copy reopened its weekly review, tasks, saved Kanban layout and workshop wall, and undid an accepted change byte for byte. Launch Services also delivered an Obsidian page URL to a selected UnboundSlate bundle. A user's default URL handler and offline edits from two devices depend on their setup.

## Sources

[Mirror restoration integration test](../src-tauri/tests/vault_continuity.rs), [vault preflight](../src-tauri/src/core/compatibility.rs), [local state selection](../src-tauri/src/core/cloud.rs), [Mermaid usage](https://mermaid.js.org/config/usage.html), [Tauri deep linking](https://v2.tauri.app/plugin/deep-linking/).
