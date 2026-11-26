// Optimistic work store (Board v4). A board edit changes the UI in the same
// frame: the change is kept as an overlay over the work items from the
// vault, the Rust write runs in the background, and when it lands only the
// work items are read again (no full refresh). A failed write rolls the
// overlay back and says why. A bulk edit is one Undo step.
import { create } from "zustand";
import { api, conventionsApi, errorMessage, type WorkItem } from "../lib/api";
import { useSlate } from "../lib/store";
import { type Change, type OverlayPatch } from "./boardModel";
export { withOverlay } from "./boardModel";


interface Pending {
  seq: number;
  patches: OverlayPatch[];
}

interface WorkOverlay {
  /** Changes not yet confirmed by a fresh read, per item id. */
  pending: Record<string, Pending>;
  /** Cards created on the board that the vault has not returned yet. */
  added: WorkItem[];
  /** Duration of the last optimistic state update (ms), for the acceptance check. */
  lastApplyMs: number;
}

export const useWorkOverlay = create<WorkOverlay>(() => ({ pending: {}, added: [], lastApplyMs: 0 }));

let seq = 0;

function isCheckbox(i: WorkItem) {
  return !!i.checkbox || i.task.id.startsWith("cb:");
}

/** One write and its inverse. */
async function write(c: Change, inverse: boolean) {
  const task = inverse ? c.taskBefore : c.task;
  const fields = inverse ? c.fieldsBefore : c.fields;
  const id = c.item.task.id;
  if (isCheckbox(c.item)) {
    const other = Object.keys(task ?? {}).filter((k) => k !== "status" && k !== "id");
    if (other.length || (fields && Object.keys(fields).some((k) => k !== "rank"))) {
      throw new Error("A checkbox task can only be ticked here; open its note to change more.");
    }
    if (task?.status) {
      const done = ["done", "closed", "cancelled"].includes(task.status);
      await conventionsApi.setCheckbox(id, done, c.item.checkbox?.text ?? null);
    }
    return;
  }
  if (task && Object.keys(task).length) await api.upsertTask({ ...task, id });
  if (fields && Object.keys(fields).length) await api.updateFields(id, fields);
}

let reconcileTimer: number | undefined;
let inflight = 0;

/** Read the work items again (only them) once no write is in flight. */
export function reconcile(delay = 60) {
  window.clearTimeout(reconcileTimer);
  reconcileTimer = window.setTimeout(async () => {
    if (inflight > 0) return reconcile(delay);
    const scope = useSlate.getState().scope;
    const stamp = seq;
    try {
      const work = await api.workItems(scope);
      useSlate.setState({ work });
      // Only clear what was written before this read started.
      const { pending, added } = useWorkOverlay.getState();
      const left = Object.fromEntries(Object.entries(pending).filter(([, p]) => p.seq > stamp));
      const ids = new Set(work.map((w) => w.task.id));
      useWorkOverlay.setState({ pending: left, added: added.filter((a) => !ids.has(a.task.id)) });
    } catch {
      /* the next vault event refreshes everything */
    }
  }, delay);
}

/**
 * Apply changes optimistically, write them in the background, and record one
 * Undo step for all of them. Returns the time the UI update took (ms).
 */
export function commit(changes: Change[], label: string): number {
  if (!changes.length) return 0;
  const t0 = performance.now();
  const mine = ++seq;
  const { pending } = useWorkOverlay.getState();
  const next = { ...pending };
  for (const c of changes) {
    const id = c.item.task.id;
    next[id] = { seq: mine, patches: [...(next[id]?.patches ?? []), { task: c.task, fields: c.fields }] };
  }
  useWorkOverlay.setState({ pending: next });
  const ms = performance.now() - t0;
  useWorkOverlay.setState({ lastApplyMs: ms });

  inflight++;
  void (async () => {
    const done: Change[] = [];
    try {
      for (const c of changes) {
        await write(c, false);
        done.push(c);
      }
      const slate = useSlate.getState();
      slate.pushUndo(
        {
          label,
          undo: async () => {
            for (const c of [...done].reverse()) await write(c, true);
          },
        },
        label,
      );
      if (changes.some((c) => c.item.task.github_issue_url && c.task?.status)) void api.githubSync().catch(() => {});
    } catch (e) {
      // Roll back what was written, then the overlay.
      for (const c of done.reverse()) await write(c, true).catch(() => {});
      const p = { ...useWorkOverlay.getState().pending };
      for (const c of changes) {
        const id = c.item.task.id;
        if (p[id]?.seq === mine) delete p[id];
        else if (p[id]) p[id] = { ...p[id], patches: p[id].patches.filter((x) => !changes.some((y) => y.task === x.task && y.fields === x.fields)) };
      }
      useWorkOverlay.setState({ pending: p });
      useSlate.getState().setError(`${label} failed: ${errorMessage(e)}`);
    } finally {
      inflight--;
      reconcile();
    }
  })();
  return ms;
}

/**
 * Show a card that is being created until the vault returns it. The returned
 * function takes the written task (the card keeps showing until a read has
 * it) or nothing (the write failed: the card goes).
 */
export function addPending(item: WorkItem): (written?: WorkItem["task"]) => void {
  useWorkOverlay.setState({ added: [...useWorkOverlay.getState().added, item] });
  return (written) => {
    const added = useWorkOverlay.getState().added;
    useWorkOverlay.setState({ added: written ? added.map((a) => (a === item ? { ...a, task: { ...a.task, id: written.id, path: written.path } } : a)) : added.filter((a) => a !== item) });
    if (written) reconcile();
  };
}
