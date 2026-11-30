// Board edits paint immediately. The queue preserves gesture and undo order while
// the vault applies each gesture under its write lock.
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { api, errorMessage, type TaskInput, type WorkItem } from "../lib/api";
import { useSlate } from "../lib/store";
import { type Change, type OverlayPatch } from "./boardModel";
export { withOverlay } from "./boardModel";

export type BoardEdit =
  | { kind: "task"; input: TaskInput; fields?: Record<string, unknown> }
  | { kind: "tick"; id: string; done: boolean; expect: string }
  | { kind: "append"; inbox: string; text: string };

interface WorkOverlay {
  pending: Record<string, { patches: (OverlayPatch & { seq: number })[] }>;
  added: WorkItem[];
  lastApplyMs: number;
}
export const useWorkOverlay = create<WorkOverlay>(() => ({ pending: {}, added: [], lastApplyMs: 0 }));

let queue = Promise.resolve();
let seq = 0;

export function saveGesture(edits: () => Promise<BoardEdit[]>, label: string, settled: () => void) {
  const vault = useSlate.getState().info?.vault_path;
  const save = async () => {
    try {
      const batch = await edits();
      if (useSlate.getState().info?.vault_path !== vault) throw new Error("The open vault changed. Reopen the board to retry.");
      const receipt = await invoke<{ tasks: WorkItem["task"][]; action: string | null }>("work_board_batch", { edits: batch, label });
      return receipt.action;
    } finally {
      try {
        const scope = useSlate.getState().scope;
        const work = await api.workItems(scope);
        if (vault === useSlate.getState().info?.vault_path && scope === useSlate.getState().scope) useSlate.setState({ work });
      } catch (err) {
        useSlate.getState().setError(`Could not reload the board: ${errorMessage(err)}`);
      } finally {
        settled();
      }
    }
  };
  const job = queue.then(save);
  const entry = { label, undo: () => {
    const reversed = queue.then(async () => {
      const id = await job;
      if (id) await api.undoAgentAction(id);
    });
    queue = reversed.catch(() => {});
    return reversed;
  } };
  // Register now so an immediate Undo waits for this gesture's own receipt.
  useSlate.getState().pushUndo(entry, label);
  const complete = job.then(() => {});
  queue = complete.catch((e) => {
    useSlate.setState((s) => ({ undoStack: s.undoStack.filter((other) => other !== entry) }));
    useSlate.getState().setError(`Could not save “${label}”. ${errorMessage(e)}`);
  });
  return complete;
}

export function commit(changes: Change[], label: string): number {
  if (!changes.length) return 0;
  const t0 = performance.now();
  const mine = ++seq;
  const next = { ...useWorkOverlay.getState().pending };
  for (const c of changes) {
    const id = c.item.task.id;
    next[id] = { patches: [...(next[id]?.patches ?? []), { seq: mine, task: c.task, fields: c.fields }] };
  }
  useWorkOverlay.setState({ pending: next });
  const ms = performance.now() - t0;
  useWorkOverlay.setState({ lastApplyMs: ms });
  void saveGesture(async () => changes.map((c): BoardEdit => c.item.checkbox
    ? { kind: "tick", id: c.item.task.id, done: c.task?.status === "done", expect: c.item.checkbox.text }
    : { kind: "task", input: { ...c.task, id: c.item.task.id }, fields: c.fields }), label, () => {
    const pending = { ...useWorkOverlay.getState().pending };
    for (const c of changes) {
      const id = c.item.task.id;
      const patches = pending[id]?.patches.filter((p) => p.seq !== mine) ?? [];
      if (patches.length) pending[id] = { patches };
      else delete pending[id];
    }
    useWorkOverlay.setState({ pending });
  }).then(() => {
    if (changes.some((c) => c.item.task.github_issue_url && c.task?.status)) void api.githubSync().catch(() => {});
  }).catch(() => {});
  return ms;
}
