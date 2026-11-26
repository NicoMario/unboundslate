# Extensions: architecture and the first slice

Code: `src-tauri/src/core/extensions.rs` (manifest, approvals, hash pinning, capability check, writes), `src-tauri/src/app_history.rs` (commands, `usext:` protocol), `src/extensions/` (`runtime.js` in the frame, `host.ts` with the capability-checked RPC, `store.ts`, `ToolsPanel.tsx`), examples in `src-tauri/resources/extensions/`. Shared files carry `--- history ---` markers.

## Before

UnboundSlate had no extension mechanism at all; the November audit deliberately postponed "a plugin marketplace" ([audit-2026-11.md](audit-2026-11.md)), and parity listed "Plugins / extensions ✗". The reason was not a lack of demand: every Obsidian power user runs 10–40 plugins ([research/obsidian.md](research/obsidian.md)). It was that the obvious design — Obsidian's — is the one we must not copy:

- Obsidian plugins run in the app's own JavaScript realm with full Node and Electron access. Obsidian says it "cannot reliably restrict plugins to specific permissions". Its planned capability disclosures are declarations, not enforcement; in April 2026 malicious plugins delivered a remote access trojan.
- Plugin code lives inside the vault (`.obsidian/plugins/`), so it syncs with the notes and a cloned vault executes code.
- The fragile plugins reach into undocumented internals; the stable ones use narrow points (`addCommand`, `registerBasesView`, code-block processors).
- The best idea in it is the lifecycle: everything a plugin registers is owned by its `Component` and torn down on disable.
- The most common forum horror story is a plugin rewriting files (Linter, Templater, sync plugins).

UnboundSlate already has the piece Obsidian lacks: every agent write goes through dry run, audit log and undo ([ai-readiness.md](ai-readiness.md)). Extensions should be "just another agent" in that pipeline.

## Now

### Architecture (target)

```mermaid
flowchart TB
    subgraph config["App config folder (this Mac, never the vault)"]
        code["extensions/&lt;id&gt;/manifest.json · main.js"]
        appr["extensions.json<br/>per id: sha256 of manifest+code,<br/>granted capabilities, enabled"]
    end
    subgraph core["Rust core"]
        host["ExtensionHost<br/>validate manifest · pin hash ·<br/>check capability · serve frame"]
        pipe["agent_write<br/>dry run · audit log · undo<br/>(author extension:&lt;id&gt;)"]
        mcpx["MCP: extension commands as tools (planned)"]
    end
    subgraph ui["WebView (app origin)"]
        reg["Extension registry<br/>one owner handle per extension"]
        rpc["RPC broker<br/>checks every call against granted capabilities"]
        points["Extension points v1+<br/>commands · views · blocks · database views ·<br/>formula functions · importers · MCP tools"]
    end
    frame["Sandboxed iframe per extension<br/>sandbox=allow-scripts (opaque origin)<br/>CSP default-src 'none' · no IPC, no network"]
    wasm["WASM runtime in the core (planned)<br/>formula functions, importers, headless MCP tools"]
    code --> host
    appr --> host
    host -- "usext://localhost/&lt;id&gt;/&lt;hash&gt;/<br/>only the approved code" --> frame
    frame <-- "postMessage RPC" --> rpc
    rpc --> reg --> points
    rpc -- "proposed write" --> host --> pipe --> vault[("Vault files")]
    host --> wasm
    host --> mcpx
```

**Manifest** (`manifest.json`):

```json
{
  "id": "sort-lines",
  "name": "Sort lines",
  "version": "1.0.0",
  "api": 1,
  "description": "…",
  "main": "main.js",
  "capabilities": ["note.read", "note.write"],
  "contributes": { "commands": [{ "id": "sort", "title": "Sort list items A–Z" }] }
}
```

**Extension points**, narrow and versioned by `api` (only `commands` exists in v1):

| Point | Contract | Runs in |
| --- | --- | --- |
| `commands` (v1) | `slate.commands.register(id, fn)`; must be declared in the manifest; returns `{title, rows[], text}` shown in Tools | frame |
| `views` | A panel rendered from a typed query result the host passes in (no access to app DOM) | frame (visible) |
| `blocks` | Renderer for a fenced block (` ```chart `), gets the block text, returns HTML for its own frame | frame |
| `database views` | Like Obsidian's `registerBasesView`: rows + schema in, a rendering out | frame |
| `formula functions` | Pure functions for the formula engine (`core/formula.rs`) | WASM in the core |
| `importers` | Bytes of an export in, a list of proposed files out (dry run first, like `import_preview`) | WASM in the core |
| `MCP tools` | Every command with an input schema becomes an MCP tool `ext.<id>.<command>`; its writes are logged under the calling agent and the extension | frame or WASM |

**Capabilities** are granted, not just declared, and every call is checked twice: in the RPC broker (`handleApi`) and again in the core before anything is written (`ExtensionHost::require`). v1 has `note.read` and `note.write`; planned: `vault.read:<glob>`, `vault.write:<glob>`, `net:<host>` (fetch through a core proxy that enforces the host list), `clipboard`, `ui.view`.

**Owner handles.** Everything an extension registers (frame, message listener, commands, results, proposals; later views and MCP tools) is owned by one `ExtensionFrame`/registry entry. Turning it off or changing its code disposes the handle, which removes all of it at once — Obsidian's `Component` idea.

**Code outside the vault, pinned by hash.** Approving pins the SHA-256 of manifest + code and the granted capabilities. Changed code or a manifest asking for more capabilities turns the extension into `changed`: it no longer runs, and Tools shows the capability diff ("Allow note.write · new"). The `usext:` protocol serves code only for an enabled extension with exactly the approved hash. Extension *data* (settings, caches) will live in the vault under `.unboundslate/extensions/<id>/` so it is portable; code never is.

**All writes through the pipeline.** An extension never writes. It proposes; the core checks `note.write`, previews the change through `review::preview` (dry run), and on Apply saves through `agent_write` with the author `extension:<id>`: audit log, review inbox, version history, `undo_agent_change`.

### The first slice (built)

```mermaid
sequenceDiagram
    participant U as You
    participant T as Tools (host.ts)
    participant F as Frame (sort-lines)
    participant R as Rust core
    U->>T: Run "Sort list items A–Z"
    T->>F: {type: run, command: sort}
    F->>T: api note.read
    T->>T: granted note.read? yes
    T-->>F: {path, title, body, frontmatter}
    F->>T: api note.proposeEdit {body}
    T->>T: granted note.write? (else error, nothing proposed)
    T->>R: extension_apply_edit(dry_run: true)
    R->>R: require(note.write) · preview through agent_write · roll back
    R-->>T: would_change
    T-->>U: diff "Dry run · nothing is changed until you apply it"
    U->>T: Apply
    T->>R: extension_apply_edit(dry_run: false)
    R->>R: require(note.write) · agent_write(extension:sort-lines) · save
    R-->>T: logged act-…
    T-->>U: toast with Undo (undo_agent_change)
```

- **Where to find it.** Open a note → right column **Tools**. Each extension shows its version, state, what it may do, its commands and the first 8 hex characters of its pinned hash; **Turn off** / **Turn on**; **Allow …** for new or changed ones.
- **Examples** (copied into `<config>/extensions/` on first use and approved, since they ship with the app): **Word count & reading time** (`note.read`: words, characters, paragraphs, minutes at 230 wpm, ignoring frontmatter, code and markup) and **Sort lines** (`note.read`, `note.write`: sorts each top-level list A–Z, nested items move with their parent, proposes the result).
- **Sandbox.** Each extension runs in a hidden `<iframe sandbox="allow-scripts">`: an opaque origin, so it cannot read the app's DOM, storage or cookies, and the Tauri IPC bridge is not reachable from it. The document's CSP is `default-src 'none'; script-src 'unsafe-inline'` (response header and meta): no network, no frames, no forms. The only API is `slate` (`src/extensions/runtime.js`). Commands time out after 5 s.
- **Writing your own.** Put a folder with `manifest.json` and `main.js` into `~/Library/Application Support/dev.unboundslate.desktop/extensions/<id>/` (or `$UNBOUNDSLATE_CONFIG_DIR/extensions/`), open Tools and allow it.

**Tests.**

| Check | Where | Result |
| --- | --- | --- |
| An extension without `note.write` cannot change a note: bundled read-only one, a new one before and after approval, dry run and real, a manifest edited to ask for `note.write` | `core::extensions::an_extension_without_write_cannot_change_a_note` | refused each time; 0 bytes changed, nothing logged |
| The real `sort-lines` code with only `note.read` granted, run through the real frame runtime | `src/extensions/host.test.ts` | the command fails with "capability note.write not granted", no proposal |
| A write extension's proposal is a dry run, then logged and undoable | `core::extensions::a_write_extension_proposes_a_dry_run…` | dry run writes nothing and logs nothing; apply logs `extension:sort-lines`, history shows the extension as author; undo restores the bytes; turning it off refuses further edits |
| Changed code is not served until approved again | `core::extensions::changed_code_is_not_served…` | state `changed`, no frame URL, approval needs the reviewed hash |
| Undeclared commands, undeclared/ungranted capabilities, unknown methods, `</script` in code | `host.test.ts` | refused / escaped |

## Watch out for

- **The real-app frame path is not exercised by automated tests.** Tests run the frame runtime in a simulated window, and the browser preview frames the code with `srcdoc` (no Tauri). In the app the frame loads from the `usext:` custom protocol (`frame-src usext: http://usext.localhost` was added to the CSP). Whether WebKit injects Tauri's IPC script into a sandboxed subframe was not verified in a running app; the core's own capability check makes that a defence-in-depth question, not the only barrier.
- **Only commands exist.** Views, blocks, database views, formula functions, importers and MCP tools are designed here, not built. Extension commands are not yet MCP tools.
- **No review or signing channel.** There is no directory, no update channel and no signature check; the hash pin protects against silent changes on this Mac, not against a malicious first install. Obsidian's lesson (scan every release, show a capability diff on update) is the plan for a directory.
- **Proposals replace the body.** `proposeEdit` sends the whole new body; the core saves it with the note as the base, so a change made meanwhile is merged or kept as a conflict copy (safe save), never overwritten.
- **Bundled examples are pre-approved** on first run because they ship with the app. Deleting `<config>/extensions/` brings them back on the next start; deleting `extensions.json` asks again for anything else.
- **Frames are created on first use** and live until the extension is turned off, changed, or the window reloads.

## Sources

- Obsidian teardown with the plugin architecture lessons: [research/obsidian.md](research/obsidian.md) (and its sources: plugin security https://obsidian.md/help/plugin-security, "The future of plugins" https://obsidian.md/blog/future-of-plugins/).
- HTML Standard, the `sandbox` attribute of `iframe` (opaque origin without `allow-same-origin`): https://html.spec.whatwg.org/multipage/iframe-embed-object.html#attr-iframe-sandbox
- MDN, `Window.postMessage` (checking `event.source`): https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
- Content Security Policy Level 3 (`default-src 'none'`, `frame-src`): https://www.w3.org/TR/CSP3/
- Tauri v2, custom URI scheme protocols (`register_uri_scheme_protocol`): https://docs.rs/tauri/latest/tauri/struct.Builder.html#method.register_uri_scheme_protocol
- No studies or YouTube videos were used.
