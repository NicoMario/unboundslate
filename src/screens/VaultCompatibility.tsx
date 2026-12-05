import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { TextAction } from "../components/ui";
import { errorMessage } from "../lib/api";

interface Report {
  notes: number;
  file_links: number;
  matched_links: number;
  truncated: boolean;
  findings: Record<string, { count: number; examples: string[] }>;
}

const labels: Record<string, string> = {
  enabled_plugins: "Enabled Obsidian plugins to check against your workflows",
  plugin_inventory_unavailable: "Plugin manifest could not be inspected",
  unmatched: "Link targets without a matching indexed filename",
  unreadable: "Files or folders that could not be read",
  online_only: "Online-only entries",
  encoding: "Files with unsupported or damaged text encoding",
  utf16: "UTF-16 notes editable in their original encoding",
  special: "Symbolic links and special files skipped",
  size_limit: "Files beyond the scan budget",
  nested_vault: "Nested vaults to open separately",
  excalidraw: "Excalidraw drawings with preview and editable copy",
  obsidian_canvas: "Obsidian canvas boards",
  bases: "Obsidian Bases definitions",
  query_blocks: "Notes using Dataview or Tasks queries",
  note_uri: "Notes with Obsidian app links",
  script_uri: "Scripts referencing Obsidian app links",
  property_links: "Notes containing wiki links in properties",
  mermaid: "Notes with Mermaid diagrams",
};

export function VaultCompatibility({ path }: { path: string }) {
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    setBusy(true);
    setError("");
    try {
      setReport(await invoke<Report>("inspect_compatibility", { path }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <TextAction disabled={busy} onClick={() => void check()}>{busy ? "Checking files…" : report ? "Check again" : "Check vault compatibility"}</TextAction>
      {error && <span role="alert" className="text-amber">{error}</span>}
      {report && <div aria-live="polite" className="w-full text-[13px]">
        <p>{report.notes} local Markdown files checked. {report.matched_links} of {report.file_links} file links match a filename. {report.truncated && "The scan reached its limit."}</p>
        {Object.entries(report.findings).map(([kind, group]) => (
          <details key={kind} className="border-t border-line py-1">
            <summary className="cursor-pointer">{labels[kind] ?? kind} · {group.count}</summary>
            <ul className="pl-4">{group.examples.map((example) => <li className="selectable break-all font-mono text-dim" key={example}>{example}</li>)}</ul>
          </details>
        ))}
      </div>}
    </div>
  );
}
