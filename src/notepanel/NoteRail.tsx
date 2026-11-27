// --- history --- The right column of a note: Links (the existing rail),
// History (timeline; the diff opens in the main column), Comments, Tools.
import { OutlinePanel } from "../editor/OutlinePanel"; // --- editor ---
import { useEffect, type ReactNode } from "react";
import { useSlate } from "../lib/store";
import { TextAction } from "../components/ui";
import { usePanel, type Panel } from "./store";
import { useComments } from "../comments/store";
import { CommentsPanel } from "../comments/CommentsPanel";
import { HistoryTimeline } from "../history/HistoryPanel";
import { historyApi } from "../history/api";
import { ToolsPanel } from "../extensions/ToolsPanel";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const LABELS: Record<Panel, string> = { links: "Links", outline: "Outline", history: "History", comments: "Comments", tools: "Tools" }; // --- editor --- outline

function useOpenComments() {
  return useComments((s) => s.located.filter((l) => l.thread.status === "open").length);
}

export function NoteRail({ links }: { links: ReactNode }) {
  const { panel, setPanel } = usePanel();
  const doc = useSlate((s) => s.doc);
  const open = useOpenComments();
  const node = doc?.context.node;
  const isNote = node?.kind === "markdown";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" aria-label="Page panel" className="flex shrink-0 flex-wrap gap-x-4 gap-y-2 border-l border-line pt-8 pr-8 pl-8 text-[13px] min-[1440px]:pr-12" /* --- editor --- wraps with the Outline tab */>
        {(Object.keys(LABELS) as Panel[]).map((p) => (
          <button key={p} role="tab" aria-selected={panel === p} onClick={() => setPanel(p)} className={`-mb-px pb-1 transition-colors duration-150 ${panel === p ? "border-b border-bone text-bone" : "text-steel hover:text-bone"}`}>
            {LABELS[p]}
            {p === "comments" && open > 0 && <span className="ml-1.5 font-mono text-[11px] text-dim">{open}</span>}
          </button>
        ))}
      </div>
      {panel === "links" || !node ? (
        links
      ) : (
        <aside aria-label={LABELS[panel]} className="flex min-h-0 flex-1 flex-col overflow-y-auto border-l border-line pt-6 pr-8 pb-10 pl-8 min-[1440px]:pr-12">
          {panel === "outline" && <OutlinePanel noteId={node.id} onOpen={(r) => void useSlate.getState().openDoc(r)} /> /* --- editor --- */}
          {panel === "history" && <HistoryTimeline path={node.path} />}
          {panel === "comments" && (isNote ? <CommentsPanel noteId={node.id} /> : <p className="text-steel">Comments are on notes.</p>)}
          {panel === "tools" && <ToolsPanel />}
        </aside>
      )}
    </div>
  );
}

/** "History · Comments 2" in the page header below 1280 px, where the Links column is hidden. */
export function NoteHeaderActions() {
  const { panel, toggle } = usePanel();
  const open = useOpenComments();
  // Only where the right column is hidden (below 1280 px, Links chosen); else its tabs do this.
  if (panel !== "links") return null;
  return (
    <>
      {/* --- editor --- */}
      <TextAction muted className="min-[1280px]:hidden" onClick={() => toggle("outline")} title="Headings and outgoing links of this page">
        Outline
      </TextAction>
      <TextAction muted className="min-[1280px]:hidden" onClick={() => toggle("history")} title="Versions of this page">
        History
      </TextAction>
      <TextAction muted className="min-[1280px]:hidden" onClick={() => toggle("comments")} title={kbd("Comments (⌘⌥M on a selection)")}>
        Comments{open ? <span className="ml-1.5 font-mono text-[12px] text-dim">{open}</span> : null}
      </TextAction>
    </>
  );
}

/** Per open note: load its comments (again after saves), seal its history window on close. */
export function NoteSession({ noteId, path, raw }: { noteId: string; path: string; raw: string | null }) {
  const notify = useSlate((s) => s.notify);
  useEffect(() => {
    const t = window.setTimeout(() => void useComments.getState().load(noteId), raw === null ? 0 : 250);
    return () => window.clearTimeout(t);
  }, [noteId, raw]);
  useEffect(() => () => void historyApi.close(path).catch(() => {}), [path]);
  useEffect(() => {
    const onNotice = (e: Event) => notify(String((e as CustomEvent).detail));
    window.addEventListener("us:notice", onNotice);
    return () => window.removeEventListener("us:notice", onNotice);
  }, [notify]);
  return null;
}
