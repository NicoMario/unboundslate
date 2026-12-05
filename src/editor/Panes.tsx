// The tab row over the page and the right pane of the split view
// (tabs.ts holds the state). Tabs are a text row with a hairline under the
// active one, like the rest of the navigation; no pills, no cards.
import { useEffect, useRef, useState } from "react";
import { api, errorMessage, type NodeDocument } from "../lib/api";
import { cleanTitle } from "../lib/format";
import { useSlate } from "../lib/store";
import { TextAction } from "../components/ui";
import { FileCard } from "./media";
import { followAttachmentLink } from "../lib/pageLinks";
import { HybridEditor, type SaveState } from "./HybridEditor";
import { closeAt, tabs, useTabs } from "./tabs";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** The note title for a tab: the scope's nodes, else the last known title. */
function useTitle() {
  const nodes = useSlate((s) => s.nodes);
  const t = useTabs();
  return (id: string) => cleanTitle(nodes.find((n) => n.id === id)?.title ?? t.titles[id] ?? id.split("/").pop() ?? id);
}

export function TabRow() {
  const t = useTabs();
  const { openDoc } = useSlate();
  const title = useTitle();
  if (t.tabs.length < 2) return null;
  return (
    <div role="tablist" aria-label="Open notes" className="tab-row sticky top-0 z-10 flex shrink-0 items-stretch gap-6 overflow-x-auto border-b border-line bg-void px-10 text-[13px]">
      {t.tabs.map((id, i) => {
        const active = i === t.active;
        return (
          <span key={`${id}-${i}`} className={`tab group flex shrink-0 items-baseline gap-2 ${active ? "is-active" : ""}`}>
            <button
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                tabs.activate(i);
                void openDoc(id);
              }}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                closeAt(i);
              }}
              title={title(id)}
              className={`max-w-[220px] truncate py-2.5 transition-colors duration-150 ${active ? "text-bone" : "text-steel hover:text-bone"}`}
            >
              {title(id)}
            </button>
            <button
              type="button"
              aria-label={`Close ${title(id)}`}
              title={kbd("Close tab (⌘W)")}
              onClick={() => closeAt(i)}
              className={`text-[12px] text-dim hover:text-bone ${active ? "" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
            >
              ×
            </button>
          </span>
        );
      })}
    </div>
  );
}

/** The body opens with `# <title>`: the editor's heading is the title. */
function titleInBody(body: string, title: string): boolean {
  const m = /^\s*#\s+(.+)\n?/.exec(body);
  return !!m && m[1].trim().toLowerCase() === title.trim().toLowerCase();
}

const SAVE_LABEL: Record<SaveState, string> = { saved: "Saved", dirty: "Edited", saving: "Saving", error: "Not saved" };

export function EncodingPreview({ raw }: { raw: string | null }) {
  return <div className="selectable">
    <p className="text-amber">Read-only preview. This file contains an incomplete or unsupported text encoding.</p>
    <pre className="mt-4 whitespace-pre-wrap">{raw}</pre>
  </div>;
}

/** The right pane: one more note, edited in place. Links clicked in it open in it. */
export function SplitPane({ id }: { id: string }) {
  const { nodes, info, setError } = useSlate();
  const [doc, setDoc] = useState<NodeDocument | null>(null);
  const [error, setErr] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const seq = useRef(0);

  // Load the note; again after vault changes (the store's node list refreshes then).
  useEffect(() => {
    const n = ++seq.current;
    api
      .getNode(id)
      .then((d) => {
        if (n !== seq.current) return;
        setDoc(d);
        setErr(null);
        tabs.setSplit(d.context.node.id, d.context.node.title);
      })
      .catch((e) => n === seq.current && setErr(errorMessage(e)));
  }, [id, nodes]);

  const open = (reference: string) => {
    api
      .getNode(reference)
      .then((d) => tabs.setSplit(d.context.node.id, d.context.node.title))
      .catch((e) => setError(errorMessage(e)));
  };

  const node = doc?.context.node;
  return (
    <section aria-label="Split view" className="flex min-h-0 min-w-0 flex-col overflow-y-auto border-l border-line">
      <div className="flex flex-col gap-2 px-10 pt-10">
        <span className="flex items-baseline justify-between gap-6">
          <span className="truncate text-steel">{node ? [node.node_type, node.client, node.project].filter(Boolean).join(" · ") : " "}</span>
          <span className="flex shrink-0 items-baseline gap-5">
            {node && doc?.raw !== null && !doc?.encoding_read_only && <span className={`font-mono text-[12px] ${saveState === "error" ? "text-amber" : "text-dim"}`}>{SAVE_LABEL[saveState]}</span>}
            <TextAction muted onClick={() => tabs.setSplit(null)} title={kbd("Close the split (⌘\\)")}>
              Close
            </TextAction>
          </span>
        </span>
        {node && !titleInBody(doc?.context.body ?? "", node.title) && <h2 className="m-0 text-[28px] leading-tight font-light tracking-[-0.03em]">{cleanTitle(node.title)}</h2>}
      </div>
      <div className="flex-1 px-10 pt-6 pb-16">
        {error ? (
          <p className="text-amber">{error}</p>
        ) : !doc || !node ? (
          <p className="text-steel">Opening…</p>
        ) : doc.encoding_read_only ? <EncodingPreview raw={doc.raw} /> : node.kind === "asset" && node.node_type === "file" ? (
          <div className="selectable space-y-4"><FileCard path={node.path} onError={setError} />
            {doc.context.body && <pre className="whitespace-pre-wrap break-words font-mono text-sm">{doc.context.body}</pre>}
          </div>
        ) : doc.raw === null ? (
          <div className="prose-slate selectable">
            <p className="font-sans text-[14px] text-steel">{node.kind === "asset" ? "Open files in the main pane to annotate them." : "Not a Markdown page."}</p>
          </div>
        ) : (
          <div className="split-editor" onClickCapture={e => followAttachmentLink(e, doc, open)}>
            <HybridEditor
              key={node.id}
              raw={doc.raw}
              nodes={nodes}
              context={doc.context}
              vaultPath={info?.vault_path ?? ""}
              onOpen={open}
              onSave={async (raw, base) => {
                try {
                  const r = await api.saveNodeRaw(node.path, raw, base, doc.vault_path);
                  if (r.conflict_copy) setError(`${cleanTitle(node.title)} was changed elsewhere at the same place; yours is saved as ${r.conflict_copy}.`);
                  return r;
                } catch (e) {
                  setError(errorMessage(e));
                  throw e;
                }
              }}
              onState={setSaveState}
              noteId={node.id}
              title={node.title}
              client={node.client}
              onError={setError}
              outline={false}
            />
          </div>
        )}
        {node && <p className="mt-12 font-mono text-[12px] text-dim">{node.path}</p>}
      </div>
    </section>
  );
}
