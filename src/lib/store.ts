import { create } from "zustand";
import {
  api,
  errorMessage,
  type AppInfo,
  type ClientInfo,
  type ClientPriorities,
  type NodeDocument,
  type NodeSummary,
  type PrioritizedTask,
  type TaskInput,
  type TimeBlock,
  type WorkItem,
} from "./api";
import type { Screen } from "./planner";

/** One reversible change. `undo` restores the state before it. */
export interface UndoEntry {
  label: string;
  undo: () => Promise<void>;
}

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "error";
  undoable: boolean;
}

export interface Focus {
  taskId: string;
  startedAt: number;
}

interface SlateState {
  info: AppInfo | null;
  clients: ClientInfo[];
  /** Client scope, `null` = all clients. */
  scope: string | null;
  screen: Screen;
  priorities: ClientPriorities[];
  blocks: TimeBlock[];
  /** Work items in scope (open and done) with hierarchy and schedule. */
  work: WorkItem[];
  /** Everything in scope: notes, canvases, assets and tasks. */
  nodes: NodeSummary[];
  /** Selected task on Work. */
  taskId: string | null;
  /** Open document on Knowledge. */
  doc: NodeDocument | null;
  /** Selected canvas id on Canvas. */
  canvasId: string | null;
  commandOpen: boolean;
  commandText: string;
  focus: Focus | null;
  /** Tasks the user pushed back on Today ("Later"), this session only. */
  later: string[];
  undoStack: UndoEntry[];
  toast: Toast | null;

  boot: () => Promise<void>;
  refresh: () => Promise<void>;
  go: (screen: Screen) => void;
  setScope: (client: string | null) => void;
  selectTask: (id: string | null) => void;
  openDoc: (reference: string) => Promise<void>;
  openCanvas: (id: string) => void;
  openCommand: (text?: string) => void;
  closeCommand: () => void;
  setCommandText: (text: string) => void;
  /** Upsert a task and record the inverse change for Undo. */
  updateTask: (task: NodeSummary, patch: TaskInput, label: string, before?: TaskInput) => Promise<void>;
  pushUndo: (entry: UndoEntry, message?: string) => void;
  undo: () => Promise<void>;
  startFocus: (taskId: string) => void;
  stopFocus: () => void;
  pushLater: (taskId: string) => void;
  notify: (message: string, tone?: Toast["tone"]) => void;
  setError: (error: string | null) => void;
  dismissToast: () => void;
}

let toastSeq = 0;
/** Only the latest openDoc request may set the document (clicks can overtake loads). */
let docSeq = 0;
let toastTimer: number | undefined;

/** All open tasks across groups, best first. */
export function rankedTasks(groups: ClientPriorities[]): PrioritizedTask[] {
  return groups.flatMap((g) => g.tasks).sort((a, b) => b.effective_score - a.effective_score);
}

export const useSlate = create<SlateState>((set, get) => ({
  info: null,
  clients: [],
  scope: localStorage.getItem("us-scope") || null,
  screen: (localStorage.getItem("us-screen") as Screen | null) ?? "today",
  priorities: [],
  blocks: [],
  work: [],
  nodes: [],
  taskId: null,
  doc: null,
  canvasId: null,
  commandOpen: false,
  commandText: "",
  focus: null,
  later: [],
  undoStack: [],
  toast: null,

  boot: async () => {
    await get().refresh();
    const { clients, scope } = get();
    if (scope && !clients.some((c) => c.name === scope)) get().setScope(null);
  },

  refresh: async () => {
    try {
      const scope = get().scope;
      const [info, clients, priorities, blocks, nodes, work] = await Promise.all([
        api.appInfo(),
        api.listClients(),
        api.clientPriorities(scope),
        api.timeBlocks(),
        // --- performance --- all nodes in pages (was capped at 5,000)
        api.listAllNodes({ client: scope }),
        api.workItems(scope),
      ]);
      set({ info, clients, priorities, blocks, nodes, work });
      const doc = get().doc;
      if (doc) {
        try {
          set({ doc: await api.getNode(doc.context.node.id) });
        } catch {
          set({ doc: null });
        }
      }
    } catch (e) {
      get().setError(errorMessage(e));
    }
  },

  go: (screen) => {
    localStorage.setItem("us-screen", screen);
    set({ screen });
  },

  setScope: (client) => {
    if (client) localStorage.setItem("us-scope", client);
    else localStorage.removeItem("us-scope");
    set({ scope: client, taskId: null });
    void get().refresh();
  },

  selectTask: (id) => set({ taskId: id }),

  openDoc: async (reference) => {
    const seq = ++docSeq;
    try {
      const doc = await api.getNode(reference);
      if (seq !== docSeq) return;
      if (doc.context.node.kind === "canvas") {
        set({ canvasId: doc.context.node.id });
        get().go("canvas");
        return;
      }
      set({ doc });
      get().go("knowledge");
    } catch (e) {
      get().setError(errorMessage(e));
    }
  },

  openCanvas: (id) => {
    set({ canvasId: id });
    get().go("canvas");
  },

  openCommand: (text) => set({ commandOpen: true, commandText: text ?? get().commandText }),
  closeCommand: () => set({ commandOpen: false, commandText: "" }),
  setCommandText: (commandText) => set({ commandText }),

  updateTask: async (task, patch, label, known) => {
    const before: TaskInput = { id: task.id };
    for (const key of Object.keys(patch) as (keyof TaskInput)[]) {
      if (key === "id") continue;
      const prev = known && key in known ? known[key] : (task as unknown as Record<string, unknown>)[key];
      // A missing status restores to the default; an empty date string clears the date.
      (before as Record<string, unknown>)[key] =
        prev ?? (key === "status" ? "todo" : key === "due_date" || key === "start_date" ? "" : undefined);
    }
    try {
      await api.upsertTask({ ...patch, id: task.id });
      // Linked GitHub issues follow status and title changes right away.
      if (task.github_issue_url && ("status" in patch || "title" in patch)) void api.githubSync().catch(() => {});
      get().pushUndo(
        {
          label,
          undo: async () => {
            await api.upsertTask(before);
          },
        },
        label,
      );
      await get().refresh();
    } catch (e) {
      get().setError(errorMessage(e));
    }
  },

  pushUndo: (entry, message) => {
    set({ undoStack: [...get().undoStack.slice(-49), entry] });
    if (message) {
      window.clearTimeout(toastTimer);
      const id = ++toastSeq;
      set({ toast: { id, message, tone: "info", undoable: true } });
      toastTimer = window.setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null });
      }, 8000);
    }
  },

  undo: async () => {
    const stack = get().undoStack;
    const last = stack[stack.length - 1];
    if (!last) {
      get().notify("Nothing to undo.");
      return;
    }
    set({ undoStack: stack.slice(0, -1) });
    try {
      await last.undo();
      get().notify(`Undone: ${last.label}`);
      await get().refresh();
    } catch (e) {
      get().setError(`Undo failed: ${errorMessage(e)}`);
    }
  },

  startFocus: (taskId) => set({ focus: { taskId, startedAt: Date.now() } }),
  stopFocus: () => set({ focus: null }),
  pushLater: (taskId) => set({ later: [...get().later, taskId] }),

  notify: (message, tone = "info") => {
    window.clearTimeout(toastTimer);
    const id = ++toastSeq;
    set({ toast: { id, message, tone, undoable: false } });
    toastTimer = window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, tone === "error" ? 12000 : 5000);
  },
  setError: (error) => (error ? get().notify(error, "error") : set({ toast: null })),
  dismissToast: () => set({ toast: null }),
}));
