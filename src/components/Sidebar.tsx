import { FileText, FolderOpen, Image, KanbanSquare, LayoutGrid, Library, Moon, Plug, RefreshCw, Sun, Upload } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage } from "../lib/api";
import { useSlate, type Section } from "../lib/store";

const sections: { id: Section; label: string; icon: typeof FileText }[] = [
  { id: "all", label: "Everything", icon: Library },
  { id: "notes", label: "Notes", icon: FileText },
  { id: "tasks", label: "Tasks", icon: KanbanSquare },
  { id: "canvases", label: "Canvases", icon: LayoutGrid },
  { id: "assets", label: "PDFs & assets", icon: Image },
];

function tierTone(tier: string | null) {
  if (tier === "A") return "text-amber";
  if (tier === "B") return "text-cyan";
  return "text-faint";
}

export function Sidebar() {
  const { info, clients, client, section, panel, theme, setClient, setSection, setPanel, toggleTheme, refresh, setError } =
    useSlate();

  async function pickVault() {
    const dir = await open({ directory: true, title: "Open a vault folder" });
    if (typeof dir !== "string") return;
    try {
      await api.openVault(dir);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function importFrom(format: "obsidian" | "onenote") {
    const dir = await open({
      directory: true,
      title: format === "obsidian" ? "Choose an Obsidian vault" : "Choose a OneNote export folder (HTML pages)",
    });
    if (typeof dir !== "string") return;
    try {
      const r = await api.importVault(dir, format);
      setError(
        `Imported ${r.notes} notes, ${r.canvases} canvases, ${r.attachments} attachments` +
          (r.skipped.length ? `, skipped ${r.skipped.length} existing files` : "") +
          (r.errors.length ? `, ${r.errors.length} errors (first: ${r.errors[0][0]}: ${r.errors[0][1]})` : "."),
      );
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-line bg-panel">
      <div className="drag-region h-11 shrink-0" />
      <div className="px-3 pb-3">
        <button
          onClick={pickVault}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-raised"
          title={info?.vault_path}
        >
          <img src="/logo.svg" alt="" className="size-6 rounded" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold">{info?.vault_name ?? "…"}</span>
            <span className="block truncate text-[11px] text-faint">{info?.is_demo ? "Demo vault" : "Vault"}</span>
          </span>
          <FolderOpen className="size-4 text-faint" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3">
        <div className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-faint">Client context</div>
        <button
          onClick={() => setClient(null)}
          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[13px] ${
            client === null ? "bg-raised text-ink" : "text-muted hover:bg-raised/60"
          }`}
        >
          All clients
        </button>
        {clients.map((c) => (
          <button
            key={c.name}
            onClick={() => setClient(c.name)}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] ${
              client === c.name ? "bg-raised text-ink" : "text-muted hover:bg-raised/60"
            }`}
          >
            <span className={`w-3 font-mono text-[11px] font-semibold ${tierTone(c.tier)}`}>{c.tier ?? "·"}</span>
            <span className="flex-1 truncate text-left">{c.name}</span>
            {c.open_tasks > 0 && <span className="font-mono text-[11px] text-faint">{c.open_tasks}</span>}
          </button>
        ))}

        <div className="mb-1 mt-5 px-2 text-[11px] font-medium uppercase tracking-wider text-faint">Views</div>
        {sections.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => {
              setSection(id);
              setPanel("node");
            }}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] ${
              section === id && panel === "node" ? "bg-raised text-ink" : "text-muted hover:bg-raised/60"
            }`}
          >
            <Icon className="size-4" strokeWidth={1.75} />
            {label}
          </button>
        ))}

        <div className="mb-1 mt-5 px-2 text-[11px] font-medium uppercase tracking-wider text-faint">Import</div>
        <button onClick={() => importFrom("obsidian")} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-muted hover:bg-raised/60">
          <Upload className="size-4" strokeWidth={1.75} /> Obsidian vault
        </button>
        <button onClick={() => importFrom("onenote")} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-muted hover:bg-raised/60">
          <Upload className="size-4" strokeWidth={1.75} /> OneNote export
        </button>
      </nav>

      <div className="flex items-center gap-1 border-t border-line p-2">
        <button
          onClick={() => setPanel("agents")}
          className={`flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-[13px] ${
            panel === "agents" ? "bg-raised text-ink" : "text-muted hover:bg-raised/60"
          }`}
        >
          <Plug className={`size-4 ${info?.mcp.running ? "text-cyan" : "text-faint"}`} strokeWidth={1.75} />
          Agents
          <span className={`ml-auto size-1.5 rounded-full ${info?.mcp.running ? "bg-emerald" : "bg-faint"}`} />
        </button>
        <button onClick={() => void api.rescan().then(refresh)} className="rounded-md p-1.5 text-faint hover:bg-raised hover:text-ink" title="Re-index vault">
          <RefreshCw className="size-4" strokeWidth={1.75} />
        </button>
        <button onClick={toggleTheme} className="rounded-md p-1.5 text-faint hover:bg-raised hover:text-ink" title="Toggle theme">
          {theme === "dark" ? <Sun className="size-4" strokeWidth={1.75} /> : <Moon className="size-4" strokeWidth={1.75} />}
        </button>
      </div>
    </aside>
  );
}
