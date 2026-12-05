**Preview build.** UnboundSlate is young software. Try it with the sample data or a **copy** of a vault, not with the only copy of notes you care about. What is built and what is missing, row by row: [docs/parity.md](https://github.com/NicoMario/unboundslate/blob/main/docs/parity.md).

## New in 0.2.0

- **Existing vaults in place.** Open an Obsidian vault or any Markdown folder where it is. A compatibility check runs first; notes stay byte for byte; file links, Mermaid diagrams, properties and drawings work. Kanban columns, saved views and weekly reviews are stored in the vault and travel with it to other devices.
- **Welcome guide in English and German.** On first launch: a local profile (no online account), where your files live, coming from Obsidian, the sync options and the workspaces. After an update: what is new. Reopen it from Guide in the top bar.
- **Mermaid on the canvas.** Paste a Mermaid flowchart to get editable shapes; export a board as `.mmd`.
- **Under the hood.** Tauri 2.13, Vite 8, current encryption libraries (existing encrypted sync stores keep working), a repeatable workshop and MCP smoke test.

## Downloads

| System | File |
| --- | --- |
| macOS 11+ on Apple Silicon (M1 and later) | `UnboundSlate_<version>_aarch64.dmg` |
| macOS 11+ on Intel | `UnboundSlate_<version>_x64.dmg` (without the optional on-device semantic search model; full-text search works) |
| Windows 10/11 x64 (experimental) | `UnboundSlate_<version>_x64-setup.exe` (per-user install) or `UnboundSlate_<version>_x64_en-US.msi` |
| Command-line tool (macOS Apple Silicon / Intel, Windows) | `unboundslate-cli_<version>_macos-aarch64.zip`, `…_macos-x64.zip`, `…_windows-x64.zip` |

## Command line and browser

The command-line tool `unboundslate-cli` is also inside the macOS app (`/Applications/UnboundSlate.app/Contents/MacOS/unboundslate-cli`). On Windows use the zip. The zips above contain the same tool for scripts and servers.

```bash
unboundslate-cli serve --vault ~/Notes     # the full app in your browser (127.0.0.1 only)
unboundslate-cli mcp --vault ~/Notes       # MCP server for agents (stdio; --http for HTTP/REST)
unboundslate-cli import board.json --vault ~/Notes --dry-run
unboundslate-cli --help
```

`serve` runs the same app core without a window and opens the UI in your default browser. The link it prints carries a session key; only this computer can connect. Do not run it and the desktop app on the same vault at the same time.

## These builds are not signed

There is no Apple Developer ID and no Windows code-signing certificate behind this release, so your system will warn you once.

**macOS.** Open the `.dmg` and drag UnboundSlate to Applications. On first launch macOS says it cannot verify the app. Click *Done*, open **System Settings → Privacy & Security**, scroll down to "UnboundSlate was blocked", click **Open Anyway** and confirm. On macOS 14 and earlier, right-click the app → *Open* also works. From then on it opens normally.

Terminal alternative (removes the download mark from this one app):

```bash
xattr -dr com.apple.quarantine /Applications/UnboundSlate.app
```

The command-line zip carries the same mark: after unzipping, run `xattr -d com.apple.quarantine unboundslate-cli` once (or allow it under Privacy & Security after the first try).

**Windows (experimental, not yet tried on a real PC).** SmartScreen shows "Windows protected your PC": click **More info → Run anyway**. Handwriting OCR is not available on Windows yet. Please report what you see.

## Good to know

- No automatic updates yet: download new versions from this page.
- No telemetry. Your files stay in the folder you choose.
- Agents: the installed app is also an MCP server, `/Applications/UnboundSlate.app/Contents/MacOS/unboundslate mcp --vault "/path/to/vault"` (see the README).
- Found a bug? Open an issue. Security problems: see SECURITY.md.
