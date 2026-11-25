import { useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { useSlate } from "../lib/store";

function CopyBlock({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  return (
    <div className="mb-4">
      <div className="mb-1 text-[12px] font-medium text-muted">{label}</div>
      <div className="flex items-start gap-2 rounded-md border border-line bg-raised p-2.5">
        <code className="selectable min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[12px]">
          {shown ? value : "•".repeat(Math.min(value.length, 40))}
        </code>
        {secret && (
          <button onClick={() => setShown(!shown)} className="text-faint hover:text-ink" aria-label={shown ? "Hide" : "Show"}>
            {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        )}
        <button
          onClick={() => {
            void navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="text-faint hover:text-ink"
          aria-label={`Copy ${label}`}
        >
          {copied ? <Check className="size-4 text-emerald" /> : <Copy className="size-4" />}
        </button>
      </div>
    </div>
  );
}

const TOOLS: [string, string][] = [
  ["search_nodes", "Full-text + semantic search with client/type/status/tag filters"],
  ["get_node_context", "Frontmatter, body, transclusions, links, backlinks, blockers"],
  ["get_canvas_topology", "Whiteboard as clusters, labelled edges and Mermaid"],
  ["get_pdf_highlights", "Highlighted passages and handwritten notes per page"],
  ["upsert_task", "Create or update task nodes (writes Markdown)"],
  ["list_client_priorities", "Weighted cross-client priority ranking"],
  ["get_vault_overview", "Counts, clients and vault location"],
];

export function AgentsPanel() {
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

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="drag-region flex h-11 shrink-0 items-center border-b border-line px-6 text-[13px] font-semibold">Agents &amp; MCP</header>
      <div className="flex-1 overflow-y-auto px-10 py-8">
        <div className="max-w-2xl">
          <div className="mb-6 flex items-center gap-3">
            <span className={`size-2 rounded-full ${info.mcp.running ? "bg-emerald" : "bg-amber"}`} />
            <span className="text-[14px]">
              {info.mcp.running ? (
                <>
                  MCP server running on <code className="font-mono text-cyan">{info.mcp.url}</code>
                </>
              ) : (
                <>MCP HTTP server not running{info.mcp.error ? `: ${info.mcp.error}` : ""}. The stdio command below still works.</>
              )}
            </span>
          </div>
          <p className="mb-6 text-[13px] leading-relaxed text-muted">
            Every note, task, whiteboard and PDF highlight in <span className="font-mono text-ink">{info.vault_name}</span> is
            available to your agents. Files remain the source of truth; changes an agent makes show up here at once.
          </p>
          <CopyBlock label="Claude Code (stdio)" value={claude} />
          <CopyBlock label="Streamable HTTP (Cursor, Claude Desktop, custom agents)" value={jsonConfig} secret />
          <CopyBlock label="n8n MCP Client node (SSE endpoint)" value={info.mcp.sse_url ?? "http://127.0.0.1:4317/sse"} />
          <CopyBlock label="API token (Authorization: Bearer …)" value={info.api_token} secret />

          <h3 className="mb-2 mt-8 text-[11px] font-medium uppercase tracking-wider text-faint">Tools</h3>
          <dl className="divide-y divide-line rounded-md border border-line">
            {TOOLS.map(([name, desc]) => (
              <div key={name} className="flex gap-4 px-3 py-2 text-[12px]">
                <dt className="w-48 shrink-0 font-mono text-cyan">{name}</dt>
                <dd className="text-muted">{desc}</dd>
              </div>
            ))}
          </dl>

          <h3 className="mb-2 mt-8 text-[11px] font-medium uppercase tracking-wider text-faint">Index</h3>
          <p className="font-mono text-[12px] text-muted">
            {info.stats.nodes} nodes · {info.stats.tasks} tasks · {info.stats.canvases} canvases · {info.stats.links} links (
            {info.stats.unresolved_links} unresolved) · {info.stats.annotation_layers} annotation layers
          </p>
        </div>
      </div>
    </main>
  );
}
