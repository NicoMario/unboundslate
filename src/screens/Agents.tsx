// Agents: how to connect Claude Code, Cursor, n8n and scripts to this vault.
import { useEffect, useState } from "react";
import { api, errorMessage, type GithubStatus, type RepoMapping, type SyncReport } from "../lib/api";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, Telemetry, TextAction } from "../components/ui";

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
  ["quick_capture", "One sentence → a task: dates, durations, @client, p1–p3, #tags"],
  ["get_work_plan", "Hierarchy, dependencies and the critical-path schedule"],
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

        <GitHub />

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

// ---------------------------------------------------------------------------

function summary(r: SyncReport): string {
  const parts = [
    r.created.length && `${r.created.length} created`,
    r.updated.length && `${r.updated.length} updated`,
    r.pushed.length && `${r.pushed.length} pushed`,
    r.conflicts.length && `${r.conflicts.length} conflicts`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Everything in sync";
}

/** GitHub Issues sync: token (Keychain), repositories → clients, sync now. */
function GitHub() {
  const { clients, notify, setError, refresh } = useSlate();
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const [token, setToken] = useState("");
  const [repos, setRepos] = useState<RepoMapping[]>([]);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<SyncReport | null>(null);

  const load = () =>
    api
      .githubStatus()
      .then((s) => {
        setStatus(s);
        setRepos(s.repos);
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!status) return null;
  const dirty = JSON.stringify(repos) !== JSON.stringify(status.repos);
  const last = Object.values(status.last_sync).sort().at(-1);

  const saveToken = async () => {
    setBusy(true);
    try {
      const login = await api.githubSetToken(token);
      setToken("");
      notify(login ? `GitHub connected as ${login}. The token is in the macOS Keychain.` : "GitHub token removed.");
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sync = async () => {
    setBusy(true);
    try {
      if (dirty) await api.githubSaveRepos(repos.filter((r) => r.repo.trim()));
      const r = await api.githubSync();
      setReport(r);
      notify(`GitHub: ${summary(r)}`);
      await Promise.all([load(), refresh()]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const edit = (i: number, patch: Partial<RepoMapping>) => setRepos(repos.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const field = "focus-line selectable min-w-0 border-b border-rule bg-transparent py-1.5 text-bone outline-none placeholder:text-dim focus:border-signal";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-8">
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-2.5 text-steel">
            <Dot tone={status.has_token ? "verified" : "steel"} />
            {status.has_token ? `GitHub connected · syncs every ${status.interval_minutes} min${last ? ` · last ${last.slice(0, 16).replace("T", " ")} UTC` : ""}` : "GitHub not connected"}
          </span>
          <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">GitHub Issues</h2>
          <p className="m-0 max-w-[720px] leading-relaxed text-steel">
            Issues become task nodes for the client you pick. Closing a task closes its issue, and new or edited issues arrive
            here. If both sides change, GitHub&rsquo;s title is kept and closed wins.
          </p>
        </div>
        <PrimaryButton onClick={() => void sync()} disabled={busy || !status.has_token || !repos.some((r) => r.repo.trim())} className="h-10 px-5 text-[14px]">
          {busy ? "Syncing" : "Sync now"}
        </PrimaryButton>
      </div>

      <div className="grid grid-cols-[220px_minmax(0,1fr)_auto] items-center gap-6 border-t border-line py-4">
        <span className="text-steel">Personal access token</span>
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={status.has_token ? "Stored in the Keychain. Paste a new one to replace it" : "Fine-grained token with Issues: read and write"}
          aria-label="GitHub token"
          className={field}
        />
        <span className="flex gap-5">
          <TextAction onClick={() => void saveToken()} disabled={busy || !token.trim()}>
            Save
          </TextAction>
          {status.has_token && (
            <TextAction muted onClick={() => void api.githubSetToken("").then(load)} disabled={busy}>
              Remove
            </TextAction>
          )}
        </span>
      </div>

      <div className="flex flex-col border-t border-line">
        <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_60px] gap-6 pt-3 pb-1 text-[12px] text-steel">
          <span>Repository</span>
          <span>Client</span>
          <span>Project</span>
          <span />
        </div>
        {repos.map((r, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_60px] items-center gap-6 py-1.5">
            <input value={r.repo} onChange={(e) => edit(i, { repo: e.target.value.trim() })} placeholder="owner/name" aria-label="Repository" className={`${field} font-mono text-[13px]`} />
            <input value={r.client ?? ""} onChange={(e) => edit(i, { client: e.target.value || null })} list="gh-clients" placeholder="No client" aria-label="Client" className={field} />
            <input value={r.project ?? ""} onChange={(e) => edit(i, { project: e.target.value || null })} placeholder="No project" aria-label="Project" className={field} />
            <TextAction muted onClick={() => setRepos(repos.filter((_, j) => j !== i))}>
              Remove
            </TextAction>
          </div>
        ))}
        <datalist id="gh-clients">
          {clients.map((c) => (
            <option key={c.name} value={c.name} />
          ))}
        </datalist>
        <div className="flex gap-6 py-3">
          <TextAction onClick={() => setRepos([...repos, { repo: "", client: null, project: null }])}>Add repository</TextAction>
          {dirty && (
            <TextAction
              onClick={() =>
                void api
                  .githubSaveRepos(repos.filter((r) => r.repo.trim()))
                  .then(load)
                  .catch((e) => setError(errorMessage(e)))
              }
            >
              Save mapping
            </TextAction>
          )}
        </div>
      </div>

      {report && (
        <div className="flex flex-col gap-1 border-t border-line pt-3 text-[13px]">
          <span className="text-steel">Last run: {summary(report)}</span>
          {[...report.conflicts, ...report.errors].map((c) => (
            <span key={c} className="text-amber">
              {c}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
