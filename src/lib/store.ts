import { create } from "zustand";
import {
  api,
  checkboxNote,
  conventionsApi,
  errorMessage,
  type AppInfo,
  type CheckboxRef, // --- kanban --- source address for a note-backed card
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
import type { ConventionsState } from "./conventions";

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
  checkboxSource: CheckboxRef | null; // --- kanban --- open its exact Markdown line
  /** Selected canvas id on Canvas. */
  canvasId: string | null;
  // --- guided workshop --- a vault backlink can focus its original canvas item
  canvasItem: string | null;
  commandOpen: boolean;
  commandText: string;
  focus: Focus | null;
  /** Tasks the user pushed back on Today ("Later"), this session only. */
  later: string[];
  undoStack: UndoEntry[];
  toast: Toast | null;
  // --- conventions/ux ---
  /** The vault's conventions (null until loaded). */
  conventions: ConventionsState | null;
  /** Pages opened in this session, oldest first, for ⌘[ / ⌘]. */
  history: string[];
  historyIndex: number;
  /** Recently opened pages (ids, newest first), kept per vault. */
  recent: string[];
  switcherOpen: boolean;
  /** Tab of the Settings screen. */
  settingsTab: string;
  /** What a scan found when the vault has no confirmed conventions yet. */
  conventionsHint: { clients: number; checkboxes: number; text: string } | null;
  // --- onboarding ---
  /** The first refresh finished (the shell or the onboarding can render). */
  booted: boolean;
  /** Full-window onboarding: first launch, or "New vault…" / "Open another folder…". */
  onboarding: OnboardingState | null;
  startOnboarding: (step: OnboardingStep, opts?: { cancellable?: boolean }) => void;
  finishOnboarding: (then?: () => void) => void;

  boot: () => Promise<void>;
  refresh: () => Promise<void>;
  go: (screen: Screen) => void;
  setScope: (client: string | null) => void;
  selectTask: (id: string | null) => void;
  /** Open a page (a checkbox task opens its note); `history: false` for back/forward. */
  openDoc: (reference: string, opts?: { history?: boolean; checkboxSource?: CheckboxRef | null }) => Promise<void>;
  back: () => void;
  forward: () => void;
  openSwitcher: () => void;
  closeSwitcher: () => void;
  openSettings: (tab?: string) => void;
  loadConventions: () => Promise<void>;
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

// --- conventions/ux --- recent pages survive restarts (per-viewer convenience only)
function loadRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem("us-recent") ?? "[]") as string[];
  } catch {
    return [];
  }
}
function saveRecent(ids: string[]) {
  try {
    localStorage.setItem("us-recent", JSON.stringify(ids));
  } catch {
    /* the list still works for this session */
  }
}

// --- onboarding ---
export type OnboardingStep = "where" | "new" | "open" | "conventions" | "extras";
export interface OnboardingState {
  step: OnboardingStep;
  /** A vault is open behind it (Settings → New vault…): Esc on the first step returns to it. */
  cancellable: boolean;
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
  checkboxSource: null, // --- kanban ---
  canvasId: null,
  canvasItem: null,
  commandOpen: false,
  commandText: "",
  focus: null,
  later: [],
  undoStack: [],
  toast: null,
  // --- conventions/ux ---
  conventions: null,
  history: [],
  historyIndex: -1,
  recent: loadRecent(),
  switcherOpen: false,
  settingsTab: localStorage.getItem("us-settings-tab") ?? "conventions",
  conventionsHint: null,
  // --- onboarding ---
  booted: false,
  onboarding: null,
  startOnboarding: (step, opts) => set({ onboarding: { step, cancellable: opts?.cancellable ?? true }, commandOpen: false, switcherOpen: false }),
  finishOnboarding: (then) => {
    set({ onboarding: null });
    if (then) then();
    else get().go("today");
  },

  boot: async () => {
    await get().refresh();
    // --- onboarding --- no vault yet: the onboarding instead of an empty shell
    if (get().info?.needs_onboarding) {
      set({ onboarding: { step: "where", cancellable: false }, booted: true });
      return;
    }
    set({ booted: true });
    void get().loadConventions();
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

  openDoc: async (reference, opts) => {
    const seq = ++docSeq;
    try {
      // --- conventions/ux --- a checkbox task opens the note it is written in
      // --- guided workshop --- resolve the board and its item separately
      const item = /^(.*\.canvas\.json)#\^(.+)$/.exec(reference);
      const doc = await api.getNode(item?.[1] ?? checkboxNote(reference) ?? reference);
      if (seq !== docSeq) return;
      if (doc.context.node.kind === "canvas") {
        set({ canvasId: doc.context.node.id, canvasItem: item?.[2] ?? null });
        get().go("canvas");
        return;
      }
      const id = doc.context.node.id;
      const st = get();
      if (opts?.history !== false && st.history[st.historyIndex] !== id) {
        const history = [...st.history.slice(0, st.historyIndex + 1), id].slice(-100);
        set({ history, historyIndex: history.length - 1 });
      }
      const recent = [id, ...st.recent.filter((r) => r !== id)].slice(0, 20);
      saveRecent(recent);
      set({ doc, recent, checkboxSource: opts?.checkboxSource ?? null }); // --- kanban ---
      get().go("knowledge");
    } catch (e) {
      get().setError(errorMessage(e));
    }
  },

  back: () => {
    const { history, historyIndex } = get();
    if (historyIndex <= 0) return;
    set({ historyIndex: historyIndex - 1 });
    void get().openDoc(history[historyIndex - 1], { history: false });
  },
  forward: () => {
    const { history, historyIndex } = get();
    if (historyIndex >= history.length - 1) return;
    set({ historyIndex: historyIndex + 1 });
    void get().openDoc(history[historyIndex + 1], { history: false });
  },
  openSwitcher: () => set({ switcherOpen: true, commandOpen: false }),
  closeSwitcher: () => set({ switcherOpen: false }),
  openSettings: (tab) => {
    if (tab) {
      localStorage.setItem("us-settings-tab", tab);
      set({ settingsTab: tab });
    }
    get().go("settings");
  },
  loadConventions: async () => {
    try {
      const conventions = await conventionsApi.get();
      set({ conventions, conventionsHint: null });
      // First open of a vault: scan in the background and offer the mapping (nothing is applied).
      if (!conventions.exists) {
        const p = await conventionsApi.detect();
        const clients = p.effect.clients_after.length - p.effect.clients_before.length;
        const checkboxes = p.effect.checkbox_tasks;
        if (clients > 0 || checkboxes > 0) {
          const parts = [clients > 0 && `${clients} ${clients === 1 ? "client" : "clients"}`, checkboxes > 0 && `${checkboxes} open checkboxes`].filter(Boolean);
          set({ conventionsHint: { clients, checkboxes, text: `${parts.join(" and ")} found` } });
        }
      }
    } catch {
      set({ conventions: null });
    }
  },

  openCanvas: (id) => {
    set({ canvasId: id, canvasItem: null });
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
