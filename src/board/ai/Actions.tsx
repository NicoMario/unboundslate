// --- content --- Board actions in the app: the Arrange menu (layout and
// synthesis), the preview of an action before it is applied (groups drawn
// as outlines on the board, the files a note action would write), and the
// outline that marks what an agent or another program just changed.
// Layouts and clustering apply as one undo step of the board; note actions
// run through the agent journal, so their Undo removes the files and the
// links on the stickies together.
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { api, errorMessage, type CanvasDoc, type CanvasNode } from "../../lib/api";
import { useSlate } from "../../lib/store";
import { PrimaryButton, TextAction } from "../../components/ui";
import type { View } from "../model";
import { runLayout, type LayoutAction } from "../layout";
import { boardAi, type ClusterPlan, type NotesKind, type NotesResult } from "./api";
import { TRAIL_MS } from "./live";
import { kbd } from "../../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** A cluster plan applied to the board: frames behind, stickies moved. */
export function applyClusterPlan(doc: CanvasDoc, plan: ClusterPlan): CanvasDoc {
  const pos = new Map(plan.moves.map((m) => [m.id, m]));
  const taken = new Set(doc.nodes.map((n) => n.id));
  const frames = plan.frames.filter((f) => !taken.has(f.id));
  return { ...doc, nodes: [...frames, ...doc.nodes.map((n) => (pos.has(n.id) ? { ...n, x: pos.get(n.id)!.x, y: pos.get(n.id)!.y } : n))] };
}

type Preview =
  | { kind: "cluster"; plan: ClusterPlan; targets: string[]; k: number | null }
  | { kind: "notes"; notes: NotesKind; result: NotesResult; targets: string[] }
  | { kind: "done"; notes: NotesKind; result: NotesResult; action: string | null };

interface ActionState {
  preview: Preview | null;
  busy: string | null;
  set: (p: Partial<{ preview: Preview | null; busy: string | null }>) => void;
}
export const useActions = create<ActionState>((set) => ({ preview: null, busy: null, set: (p) => set(p) }));

const NOTE_LABEL: Record<NotesKind, string> = {
  summary: "Summary note",
  spec: "Spec note",
  backlog: "Backlog: a task per sticky",
  checklist: "Backlog: one checklist note",
  markdown: "Board as Markdown note",
};

interface Ctx {
  path: string;
  doc: CanvasDoc;
  sel: Set<string>;
  commit: (next: CanvasDoc) => void;
  /** Save pending edits first, so Rust reads what is on screen. */
  flush: () => Promise<void>;
}

export async function startCluster(c: Ctx, k: number | null = null) {
  const { set } = useActions.getState();
  set({ busy: "Clustering…" });
  try {
    await c.flush();
    const targets = [...c.sel];
    const plan = await boardAi.clusterPlan(c.path, targets, k);
    set({ preview: { kind: "cluster", plan, targets, k: k ?? plan.groups.length } });
  } catch (e) {
    useSlate.getState().setError(errorMessage(e));
  } finally {
    set({ busy: null });
  }
}

export async function startNotes(c: Ctx, notes: NotesKind) {
  const { set } = useActions.getState();
  set({ busy: "Preparing…" });
  try {
    await c.flush();
    const targets = [...c.sel];
    const { result } = await boardAi.notes(c.path, notes, targets, true);
    set({ preview: { kind: "notes", notes, result, targets } });
  } catch (e) {
    useSlate.getState().setError(errorMessage(e));
  } finally {
    set({ busy: null });
  }
}

/** Run a layout on the selection; returns false when nothing moved. */
export function layout(c: Ctx, action: LayoutAction): boolean {
  const next = runLayout(c.doc, c.sel, action);
  if (!next) return false;
  c.commit(next);
  return true;
}

const LAYOUTS: { id: LayoutAction; label: string; key: string; needs: "selection" | "any" }[] = [
  { id: "tidy", label: "Tidy up", key: kbd("⌥G"), needs: "selection" },
  { id: "cluster", label: "Arrange in frames", key: kbd("⌥F"), needs: "any" },
  { id: "tree", label: "Mind map layout", key: kbd("⌥M"), needs: "any" },
  { id: "stack", label: "Stack", key: kbd("⌥S"), needs: "selection" },
  { id: "spread", label: "Spread", key: kbd("⌥D"), needs: "selection" },
];

/** The Arrange ▾ menu (opened from the board's top bar). */
export function ArrangeMenu(c: Ctx & { onClose: () => void }) {
  const stickies = c.doc.nodes.filter((n) => n.type === "sticky" && n.text?.trim() && !n.prompt).length;
  const selected = c.sel.size;
  const scope = selected ? `${selected} selected` : `${stickies} stickies`;
  const item = (label: string, hint: string, run: () => void, disabled = false) => (
    <button
      key={label}
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        c.onClose();
        run();
      }}
      className="flex w-full items-baseline justify-between gap-4 px-4 py-2 text-left hover:bg-graphite disabled:opacity-40"
    >
      <span className="text-soft">{label}</span>
      <span className="font-mono text-[12px] text-dim">{hint}</span>
    </button>
  );
  return (
    <div role="menu" aria-label="Arrange" data-overlay="" className="absolute top-14 right-3 z-30 w-80 border border-rule bg-carbon py-1 text-[14px]" onPointerDown={(e) => e.stopPropagation()}>
      <span className="block px-4 pt-2 pb-1 text-[12px] text-dim">Layout · {selected ? `${selected} selected` : "whole board"}</span>
      {LAYOUTS.map((l) => item(l.label, l.key, () => layout(c, l.id), l.needs === "selection" && selected < 2))}
      <span className="mt-1 block border-t border-line px-4 pt-3 pb-1 text-[12px] text-dim">Synthesize · {scope} · on this Mac</span>
      {item("Cluster by topic", kbd("⌥K"), () => void startCluster(c), stickies < 2)}
      {(["summary", "spec", "backlog", "checklist", "markdown"] as NotesKind[]).map((k) => item(NOTE_LABEL[k], k === "backlog" || k === "checklist" ? (selected ? "selection" : "all") : "", () => void startNotes(c, k), (k === "backlog" || k === "checklist") && !stickies))}
    </div>
  );
}

/** Outlines of the planned frames and stickies, drawn over the board. */
function Ghost({ plan, doc, view }: { plan: ClusterPlan; doc: CanvasDoc; view: View }) {
  const byId = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  return (
    <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible" aria-hidden="true">
      <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
        {plan.frames.map((f) => (
          <g key={f.id}>
            <rect x={f.x} y={f.y} width={f.width} height={f.height} fill="color-mix(in srgb, var(--color-signal) 5%, transparent)" stroke="var(--color-signal)" strokeWidth={1.5 / view.k} strokeDasharray={`${6 / view.k} ${4 / view.k}`} />
            <text x={f.x} y={f.y - 10 / view.k} fill="var(--color-signal)" fontSize={14 / view.k}>
              {f.label}
            </text>
          </g>
        ))}
        {plan.moves.map((m) => {
          const n = byId.get(m.id);
          return n ? <rect key={m.id} x={m.x} y={m.y} width={n.width} height={n.height} fill="none" stroke="var(--color-signal)" strokeOpacity={0.55} strokeWidth={1 / view.k} /> : null;
        })}
      </g>
    </svg>
  );
}

/** The preview panel and the outlines of a pending action. */
export function ActionPreview(c: Ctx & { view: View; onShow: (nodes: CanvasNode[]) => void; onOpen: (path: string) => void }) {
  const { preview, busy, set } = useActions();
  const [working, setWorking] = useState(false);
  // Leaving the board drops a pending preview.
  useEffect(() => () => useActions.getState().set({ preview: null, busy: null }), [c.path]);
  if (!preview && !busy) return null;
  const close = () => set({ preview: null });

  const apply = async () => {
    if (!preview) return;
    setWorking(true);
    try {
      if (preview.kind === "cluster") {
        c.commit(applyClusterPlan(c.doc, preview.plan));
        c.onShow(preview.plan.frames);
        useSlate.getState().notify(kbd(`Clustered into ${preview.plan.groups.length} frames. ⌘Z takes it back.`));
        close();
      } else if (preview.kind === "notes") {
        await c.flush();
        const { result, action } = await boardAi.notes(c.path, preview.notes, preview.targets, false);
        if (action) useSlate.getState().pushUndo({ label: action.summary, undo: async () => void (await api.undoAgentAction(action.id)) }, action.summary);
        set({ preview: { kind: "done", notes: preview.notes, result, action: action?.id ?? null } });
      }
    } catch (e) {
      useSlate.getState().setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  };

  const undo = async (id: string) => {
    setWorking(true);
    try {
      await api.undoAgentAction(id);
      useSlate.getState().notify("Undone: the notes are in the trash and the stickies are as before.");
      close();
    } catch (e) {
      useSlate.getState().setError(errorMessage(e));
    } finally {
      setWorking(false);
    }
  };

  const files = (r: NotesResult) => (
    <ul className="flex max-h-48 flex-col overflow-y-auto border-y border-line font-mono text-[12px] text-soft">
      {r.created.slice(0, 40).map((f) => (
        <li key={f.path} className="shrink-0 truncate border-b border-line py-1.5 last:border-b-0" title={f.path}>
          {f.path}
        </li>
      ))}
      {r.created.length > 40 && <li className="py-1.5 text-dim">and {r.created.length - 40} more</li>}
    </ul>
  );

  return (
    <>
      {preview?.kind === "cluster" && <Ghost plan={preview.plan} doc={c.doc} view={c.view} />}
      <section aria-label="Preview" data-overlay="" className="absolute right-3 bottom-24 z-30 flex w-[380px] flex-col gap-4 border border-rule bg-carbon p-5 text-[14px]" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {busy && !preview && <span className="text-steel">{busy}</span>}
        {preview?.kind === "cluster" && (
          <>
            <header className="flex flex-col gap-1">
              <span className="text-[12px] text-dim">Preview · nothing changed yet</span>
              <span className="text-[17px] font-light text-bone">Cluster by topic</span>
              <span className="font-mono text-[12px] text-dim tabular-nums">
                {preview.plan.groups.length} groups · {preview.plan.moves.length} stickies · {preview.plan.millis} ms · {preview.plan.method}
              </span>
            </header>
            <ol className="flex max-h-64 flex-col overflow-y-auto border-y border-line">
              {preview.plan.groups.map((g) => (
                <li key={g.frame} className="grid shrink-0 grid-cols-[1fr_auto] gap-x-3 border-b border-line py-2 last:border-b-0">
                  <span className="text-bone">{g.label}</span>
                  <span className="font-mono text-[12px] text-dim tabular-nums">{g.members.length}</span>
                  <span className="col-span-2 truncate text-[12px] text-steel">{g.terms.join(", ") || "no shared words"}</span>
                </li>
              ))}
            </ol>
            {preview.plan.skipped.length > 0 && <span className="text-[12px] text-steel">{preview.plan.skipped.length} stickies share no words with others and stay where they are.</span>}
            <div className="flex items-center gap-3 text-[13px] text-steel">
              Groups
              <button aria-label="Fewer groups" disabled={working || preview.k! <= 2} onClick={() => void startCluster({ ...c, sel: new Set(preview.targets) }, Math.max(2, (preview.k ?? 3) - 1))} className="px-1.5 text-bone disabled:opacity-40">
                −
              </button>
              <span className="font-mono text-bone tabular-nums">{preview.k}</span>
              <button aria-label="More groups" disabled={working} onClick={() => void startCluster({ ...c, sel: new Set(preview.targets) }, (preview.k ?? 3) + 1)} className="px-1.5 text-bone disabled:opacity-40">
                +
              </button>
            </div>
            <div className="flex items-center gap-6">
              <PrimaryButton onClick={() => void apply()} disabled={working}>
                Apply
              </PrimaryButton>
              <TextAction muted onClick={close}>
                Discard
              </TextAction>
              <TextAction muted onClick={() => c.onShow(preview.plan.frames)}>
                Show
              </TextAction>
            </div>
          </>
        )}
        {preview?.kind === "notes" && (
          <>
            <header className="flex flex-col gap-1">
              <span className="text-[12px] text-dim">Dry run · nothing written yet</span>
              <span className="text-[17px] font-light text-bone">{NOTE_LABEL[preview.notes]}</span>
              <span className="font-mono text-[12px] text-dim tabular-nums">
                {preview.result.created.length} file{preview.result.created.length === 1 ? "" : "s"} to write{preview.result.linked ? ` · ${preview.result.linked} stickies get a link` : ""}
              </span>
            </header>
            {files(preview.result)}
            {preview.result.markdown && <pre className="max-h-56 overflow-y-auto font-sans text-[12px] leading-relaxed whitespace-pre-wrap text-soft">{preview.result.markdown}</pre>}
            <div className="flex items-center gap-6">
              <PrimaryButton onClick={() => void apply()} disabled={working}>
                Write {preview.result.created.length === 1 ? "note" : `${preview.result.created.length} files`}
              </PrimaryButton>
              <TextAction muted onClick={close}>
                Discard
              </TextAction>
            </div>
          </>
        )}
        {preview?.kind === "done" && (
          <>
            <header className="flex flex-col gap-1">
              <span className="text-[12px] text-dim">Written · logged under Agents</span>
              <span className="text-[17px] font-light text-bone">{NOTE_LABEL[preview.notes]}</span>
              <span className="font-mono text-[12px] text-dim tabular-nums">
                {preview.result.created.length} written{preview.result.linked ? ` · ${preview.result.linked} stickies linked` : ""}
              </span>
            </header>
            {files(preview.result)}
            <div className="flex items-center gap-6">
              <PrimaryButton onClick={() => c.onOpen(preview.result.created[0].path)}>Open</PrimaryButton>
              {preview.action && (
                <TextAction muted disabled={working} onClick={() => void undo(preview.action!)}>
                  Undo
                </TextAction>
              )}
              <TextAction muted onClick={close}>
                Close
              </TextAction>
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** Outlines that fade on items another writer just changed. */
export function Trail({ trail, doc, view }: { trail: Map<string, number>; doc: CanvasDoc; view: View }) {
  if (!trail.size) return null;
  const nodes = doc.nodes.filter((n) => trail.has(n.id));
  return (
    <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-visible" aria-hidden="true">
      <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
        {nodes.map((n) => (
          <rect
            key={`${n.id}-${trail.get(n.id)}`}
            x={n.x - 4 / view.k}
            y={n.y - 4 / view.k}
            width={n.width + 8 / view.k}
            height={n.height + 8 / view.k}
            fill="none"
            stroke="var(--color-signal)"
            strokeWidth={1.5 / view.k}
            className="us-trail"
            style={{ animationDuration: `${TRAIL_MS}ms` }}
          />
        ))}
      </g>
    </svg>
  );
}
