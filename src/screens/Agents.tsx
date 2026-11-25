// Agents: how to connect Claude Code, Cursor, n8n and scripts to this vault.
import { useState } from "react";
import { useSlate } from "../lib/store";
import { Dot, Telemetry, TextAction } from "../components/ui";

function CopyRow({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  return (
    <div className="grid grid-cols-[220px_minmax(0,1fr)_auto] gap-6 border-t border-line py-4">
      <span className="text-steel">{label}</span>
      <code className="selectable min-w-0 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap text-soft">
        {shown ? value : "•".repeat(Math.min(value.length, 40))}
      </code>
      <span className="flex gap-5">
        {secret && (
          <TextAction muted onClick={() => setShown(!shown)}>
            {shown ? "Hide" : "Show"}
          </TextAction>
        )}
        <TextAction
          onClick={() => {
            void navigator.clipboard.writeText(value);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }}
          aria-label={`Copy ${label}`}
        >
          {copied ? "Copied" : "Copy"}
        </TextAction>
      </span>
    </div>
  );
}

const TOOLS: [string, string][] = [
  ["search_nodes", "Full-text and semantic search with client, type, status and tag filters"],
  ["get_node_context", "Frontmatter, body, transclusions, links, backlinks, blockers"],
  ["get_canvas_topology", "A whiteboard as clusters, labelled edges and Mermaid"],
  ["get_pdf_highlights", "Highlighted passages and handwritten notes per page"],
  ["upsert_task", "Create or update task nodes (writes Markdown)"],
  ["list_client_priorities", "Weighted cross-client priority ranking"],
  ["get_vault_overview", "Counts, clients and vault location"],
];

export function Agents() {
  const info = useSlate((s) => s.info);
  if (!info) return null;
  const claude = `claude mcp add unboundslate -- ${info.stdio_command}`;
  const jsonConfig = JSON.stringify(
    {
      mcpServers: {
        unboundslate: { type: "http", url: info.mcp.url ?? "http://127.0.0.1:4317/mcp", headers: { Authorization: `Bearer ${info.api_token}` } },
      },
    },
    null,
    2,
  );
  const s = info.stats;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <section className="grid h-[152px] shrink-0 grid-cols-4 border-b border-line px-12">
        <Telemetry value={s.nodes} label="nodes agents can read" />
        <div className="flex border-l border-line pl-8">
          <Telemetry value={s.tasks} label="tasks" />
        </div>
        <div className="flex border-l border-line pl-8">
          <Telemetry value={s.links} label={`links, ${s.unresolved_links} unresolved`} />
        </div>
        <div className="flex border-l border-line pl-8">
          <Telemetry value={s.annotation_layers} label="annotation layers" />
        </div>
      </section>

      <div className="flex max-w-[1100px] flex-col gap-10 px-12 py-10">
        <div className="flex flex-col gap-3">
          <span className="flex items-center gap-2.5 text-steel">
            <Dot tone={info.mcp.running ? "verified" : "amber"} />
            {info.mcp.running ? (
              <>
                MCP server live on <span className="font-mono text-[13px] text-bone">{info.mcp.url}</span>
              </>
            ) : (
              <>MCP HTTP server not running{info.mcp.error ? `: ${info.mcp.error}` : ""}. The stdio command still works.</>
            )}
          </span>
          <h1 className="m-0 text-[40px] font-light tracking-[-0.035em]">Connect an agent</h1>
          <p className="m-0 max-w-[720px] leading-relaxed text-steel">
            Every note, task, whiteboard and PDF highlight in <span className="text-bone">{info.vault_name}</span> is
            available to your agents. Files stay the source of truth; what an agent changes shows up here at once. The
            server listens on 127.0.0.1 only and needs the token below.
          </p>
        </div>

        <div className="flex flex-col border-b border-line">
          <CopyRow label="Claude Code (stdio)" value={claude} />
          <CopyRow label="Streamable HTTP (Cursor, Claude Desktop)" value={jsonConfig} secret />
          <CopyRow label="n8n MCP Client (SSE)" value={info.mcp.sse_url ?? "http://127.0.0.1:4317/sse"} />
          <CopyRow label="API token" value={info.api_token} secret />
          <CopyRow label="Vault" value={info.vault_path} />
        </div>

        <div className="flex flex-col">
          <span className="pb-2 text-steel">Tools</span>
          {TOOLS.map(([name, desc]) => (
            <div key={name} className="grid grid-cols-[220px_minmax(0,1fr)] gap-6 border-t border-line py-3">
              <span className="font-mono text-[12px] text-bone">{name}</span>
              <span className="text-steel">{desc}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
