// Canvas (Phase 2): the board rendered from its live Mermaid topology, and
// what agents read from it. The interactive infinite canvas is Phase 4.
import { useEffect, useMemo, useState } from "react";
import { api, type NodeContext } from "../lib/api";
import { useSlate } from "../lib/store";
import { Mermaid } from "../components/Mermaid";
import { Dot, Empty, PrimaryButton, Telemetry, TextAction } from "../components/ui";

export function Canvas() {
  const { nodes, canvasId, openCanvas, openDoc, notify } = useSlate();
  const canvases = useMemo(() => nodes.filter((n) => n.kind === "canvas"), [nodes]);
  const [ctx, setCtx] = useState<NodeContext | null>(null);
  const current = canvases.find((c) => c.id === canvasId) ?? canvases[0];

  useEffect(() => {
    let live = true;
    if (!current) {
      setCtx(null);
      return;
    }
    api.getNode(current.id).then((d) => live && setCtx(d.context)).catch(() => live && setCtx(null));
    return () => {
      live = false;
    };
  }, [current?.id, current]);

  if (!current) {
    return (
      <div className="flex-1 px-12 py-10">
        <Empty>No canvases in this scope. Import an Obsidian vault with ⌘K to bring JSON Canvas boards in.</Empty>
      </div>
    );
  }
  const topo = ctx?.canvas_topology;
  const live = topo?.nodes.filter((n) => n.node_ref) ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-8 border-b border-line px-12">
        <span className="text-steel">
          {current.client ? `${current.client} / ` : ""}
          <span className="text-bone">{current.title}</span>
        </span>
        {canvases.length > 1 && (
          <div className="flex gap-6">
            {canvases
              .filter((c) => c.id !== current.id)
              .map((c) => (
                <TextAction key={c.id} muted onClick={() => openCanvas(c.id)}>
                  {c.title}
                </TextAction>
              ))}
          </div>
        )}
        <span className="flex-1" />
        <span className="text-steel">Editing arrives with the interactive canvas</span>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="field min-w-0 flex-1 overflow-auto px-12 py-10">{topo ? <Mermaid code={topo.mermaid} /> : <span className="text-steel">Loading…</span>}</div>

        <aside aria-label="What agents read" className="flex w-[380px] shrink-0 flex-col gap-6 overflow-y-auto border-l border-line py-8 pr-12 pl-8">
          <div className="flex justify-between">
            <span>What agents read</span>
            <span className="flex items-center gap-1.5 text-steel">
              <Dot tone="verified" size={6} /> live
            </span>
          </div>
          <div className="grid grid-cols-3 border-y border-line">
            <div className="py-3.5">
              <Telemetry size="md" value={topo?.clusters.length ?? "–"} label="areas" />
            </div>
            <div className="border-l border-line py-3.5 pl-4">
              <Telemetry size="md" value={topo?.nodes.length ?? "–"} label="elements" />
            </div>
            <div className="border-l border-line py-3.5 pl-4">
              <Telemetry size="md" value={topo?.edges.length ?? "–"} label="flows" />
            </div>
          </div>
          {live.length > 0 && (
            <div className="flex flex-col">
              <span className="pb-2 text-steel">Live cards</span>
              {live.map((n, i) => (
                <button
                  key={n.id}
                  onClick={() => void openDoc(n.node_ref!)}
                  className={`truncate border-t border-line py-2.5 text-left hover:text-signal ${i === live.length - 1 ? "border-b" : ""}`}
                >
                  {n.label}
                </button>
              ))}
            </div>
          )}
          <pre className="selectable m-0 overflow-x-auto font-mono text-[11.5px] leading-[1.7] whitespace-pre text-[#A3A9B3]">{topo?.mermaid}</pre>
          <div className="flex-1" />
          <PrimaryButton
            className="h-[46px]"
            disabled={!topo}
            onClick={() => {
              if (!topo) return;
              void navigator.clipboard.writeText(topo.mermaid).then(() => notify("Mermaid copied"));
            }}
          >
            Copy Mermaid
          </PrimaryButton>
        </aside>
      </div>
    </div>
  );
}
