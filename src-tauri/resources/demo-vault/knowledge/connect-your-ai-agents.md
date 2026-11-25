---
id: kb-connect-agents
title: Connect your AI agents
type: note
tags:
- mcp
- getting-started
demo: true
---
# Connect your AI agents

UnboundSlate has a built-in MCP server. Open **Settings → Agents** in the app for your exact command and token.

## Claude Code (stdio)

```bash
claude mcp add unboundslate -- /Applications/UnboundSlate.app/Contents/MacOS/unboundslate mcp --vault "/path/to/vault"
```

## n8n / HTTP clients

- Streamable HTTP: `http://127.0.0.1:4317/mcp`
- Legacy SSE: `http://127.0.0.1:4317/sse`
- REST: `http://127.0.0.1:4317/api/search?q=webhook`

Send `Authorization: Bearer <token>`.

## Tools

`search_nodes`, `get_node_context`, `get_canvas_topology`, `get_pdf_highlights`, `upsert_task`, `list_client_priorities`, `get_vault_overview`.
