// Agents: how to connect Claude Code, Cursor, n8n and scripts to this vault.
import { useEffect, useState } from "react";
import { api, errorMessage, onVaultEvent, inTauri, type AgentAction, type GithubStatus, type RepoMapping, type SemanticStatus, type SyncReport } from "../lib/api";
import { useSlate } from "../lib/store";
import { Dot, PrimaryButton, Telemetry, TextAction } from "../components/ui";
import { Sync } from "./Sync"; // --- sync ---
import { ImportSection } from "./Import";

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

const TOOLS: [string, string, boolean][] = [
  ["get_vault_overview", "Counts, clients, vault location and the search model", false],
  ["get_schema", "Frontmatter fields and values in use, body syntax, canvas elements, how writing and undo work", false],
  ["search_nodes", "Full-text and semantic search with client, type, status and tag filters; the matching passage as snippet", false],
  ["get_node_context", "Frontmatter, body, transclusions, links, backlinks, unlinked mentions, blockers", false],
  ["get_canvas_topology", "A whiteboard as clusters, labelled edges and Mermaid", false],
  ["get_pdf_highlights", "Highlighted passages, notes and recognized handwriting per page", false],
  ["get_work_plan", "Hierarchy, dependencies and the critical-path schedule", false],
  ["list_client_priorities", "Weighted cross-client priority ranking", false],
  ["get_agent_activity", "What agents changed, and whether it can still be undone", false],
  ["write_note", "Create or edit notes: fields, body, a section", true],
  ["upsert_task", "Create or update tasks", true],
  ["quick_capture", "One sentence → a task: dates, durations, @client, p1–p3, #tags", true],
  ["link_nodes", "Relations, links, and linking unlinked mentions", true],
  ["edit_canvas", "Add, connect, update and remove whiteboard elements", true],
  ["annotate_pdf", "Highlight a passage of a PDF, with a comment", true],
  ["undo_agent_change", "Revert one logged change", true],
  ["sync_status", "Encrypted multi-device sync: backend, devices, queue, conflicts", false],
  ["list_conflicts", "Sync conflicts with both versions", false],
  ["resolve_conflict", "Keep mine, theirs or both", true],
  ["import_preview", "Dry run of importing a Trello, Jira, Miro, Mural, calendar or Notion export: files, conflicts, what does not map", false],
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

        <Activity />

        <Semantic />

        <GitHub />

        {/* --- sync --- */}
        <Sync />
        <ImportSection />

        <div className="flex flex-col">
          <span className="pb-2 text-steel">Tools · writes are logged above and can be undone</span>
          {TOOLS.map(([name, desc, writes]) => (
            <div key={name} className="grid grid-cols-[220px_minmax(0,1fr)_60px] gap-6 border-t border-line py-3">
              <span className="font-mono text-[12px] text-bone">{name}</span>
              <span className="text-steel">{desc}</span>
              <span className={`text-right text-[12px] ${writes ? "text-amber" : "text-dim"}`}>{writes ? "writes" : "reads"}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function when(at: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const [d, t] = at.split("T");
  if (d === today) return t.slice(0, 5);
  const date = new Date(`${d}T12:00`);
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${t.slice(0, 5)}`;
}

/** The audit log of agent writes, with Undo (the person stays in control). */
function Activity() {
  const { setError, notify, refresh } = useSlate();
  const [actions, setActions] = useState<AgentAction[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const load = () =>
    api
      .agentActivity(50)
      .then(setActions)
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    if (!inTauri) return;
    const off = onVaultEvent((ev) => {
      if (ev.kind === "agent_activity") void load();
    });
    return () => void off.then((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!actions) return null;

  const undo = async (a: AgentAction, force: boolean) => {
    try {
      await api.undoAgentAction(a.id, force);
      notify(`Undone: ${a.summary}`);
      setConfirm(null);
      await Promise.all([load(), refresh()]);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">What agents changed</h2>
        <p className="m-0 max-w-[720px] leading-relaxed text-steel">
          Every note, task, board or highlight an agent writes is logged with the content it replaced. Undo puts the files back;
          ⌘Z undoes the latest change while the app is open. If you edited a file afterwards, undo asks before it overwrites that.
        </p>
      </div>
      <div className="flex flex-col border-b border-line">
        {actions.length === 0 && <span className="border-t border-line py-4 text-steel">No agent has changed this vault yet.</span>}
        {actions.map((a) => {
          const edited = !a.undone_at && !a.undoable;
          return (
            <div key={a.id} className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-baseline gap-6 border-t border-line py-3">
              <span className="font-mono text-[12px] text-steel">{when(a.at)}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className={a.undone_at ? "text-dim line-through" : "text-bone"}>{a.summary}</span>
                <span className="truncate text-[12px] text-steel">
                  {a.agent ?? "Agent"} · <span className="font-mono">{a.tool}</span> · {a.files.map((f) => `${f.change} ${f.path.split("/").pop()}`).join(", ")}
                  {edited && <span className="text-amber"> · edited since</span>}
                </span>
              </span>
              <span className="flex gap-5">
                {a.undone_at ? (
                  <span className="text-[13px] text-dim">Undone</span>
                ) : a.undoable ? (
                  <TextAction onClick={() => void undo(a, false)}>Undo</TextAction>
                ) : confirm === a.id ? (
                  <>
                    <TextAction onClick={() => void undo(a, true)}>Overwrite my edits</TextAction>
                    <TextAction muted onClick={() => setConfirm(null)}>
                      Keep
                    </TextAction>
                  </>
                ) : (
                  <TextAction muted onClick={() => setConfirm(a.id)}>
                    Undo anyway
                  </TextAction>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The local semantic model: install once, then search understands meaning. */
function Semantic() {
  const { setError, notify } = useSlate();
  const [st, setSt] = useState<SemanticStatus | null>(null);
  const [installing, setInstalling] = useState(false);
  useEffect(() => {
    let live = true;
    const tick = () =>
      api
        .semanticStatus()
        .then((s) => live && setSt(s))
        .catch(() => {});
    void tick();
    const t = window.setInterval(tick, 3000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, []);
  if (!st) return null;
  const install = async () => {
    setInstalling(true);
    try {
      setSt(await api.installSemanticModel());
      notify("Semantic search is on. Passages are embedded in the background.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setInstalling(false);
    }
  };
  const pct = st.total ? Math.floor((st.embedded / st.total) * 100) : 0;
  const busy = installing || st.busy;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-8">
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-2.5 text-steel">
            <Dot tone={st.active ? (pct === 100 ? "verified" : "signal") : "steel"} />
            {st.active
              ? pct === 100
                ? `Semantic search on · ${st.total.toLocaleString("en")} passages`
                : `Embedding passages · ${st.embedded.toLocaleString("en")} of ${st.total.toLocaleString("en")}`
              : busy
                ? "Downloading and loading the model"
                : st.installed
                  ? "Model installed, loading"
                  : "Word matching only"}
          </span>
          <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">Semantic search</h2>
          <p className="m-0 max-w-[720px] leading-relaxed text-steel">
            {st.available
              ? `With the local model, search and agents find notes by meaning and across languages: "Bestellungen aus dem Onlineshop" finds "Shopify order sync". The model (EmbeddingGemma 300M, about ${st.download_mb} MB, Gemma Terms of Use) is downloaded once from Hugging Face and then runs on this Mac; your notes never leave it.`
              : "This build has no semantic model; search matches words."}
          </p>
        </div>
        {st.available && !st.active && (
          <TextAction onClick={() => void install()} disabled={busy}>
            {busy ? "Installing" : st.installed ? "Load model" : `Install model · ${st.download_mb} MB`}
          </TextAction>
        )}
      </div>
      {st.error && <span className="text-[13px] text-amber">{st.error}</span>}
    </div>
  );
}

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
