// Runs a reviewed plan and records Undo entries. Also hosts the vault-level
// actions reachable from ⌘K (open vault, import, rescan).
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage } from "./api";
import type { AppAction, Step } from "./planner";
import { useSlate } from "./store";
import type { ImportFormat } from "./api";
import { requestImport } from "./importRequest";

async function runStep(step: Step): Promise<string> {
  const store = useSlate.getState();
  switch (step.op) {
    case "create_task": {
      const created = await api.upsertTask(step.input);
      store.pushUndo({
        label: `Create “${created.title}”`,
        undo: async () => {
          // Moves the file into .unboundslate/trash; nothing is deleted.
          await api.trashNode(created.path);
        },
      });
      return `Created “${created.title}”`;
    }
    case "set_status": {
      const from = step.from ?? "todo";
      const updated = await api.upsertTask({ id: step.id, status: step.to });
      // A linked GitHub issue follows at once.
      if (updated.github_issue_url) void api.githubSync().catch(() => {});
      store.pushUndo({
        label: step.label,
        undo: async () => {
          await api.upsertTask({ id: step.id, status: from });
        },
      });
      return step.label;
    }
  }
}

/** Run every step in order; stop at the first failure. */
export async function runPlan(steps: Step[]): Promise<boolean> {
  const store = useSlate.getState();
  const done: string[] = [];
  try {
    for (const step of steps) done.push(await runStep(step));
    await store.refresh();
    showDone(done.join(" · "));
    return true;
  } catch (e) {
    await store.refresh();
    store.setError(`${done.length ? `${done.join(" · ")}. Then: ` : ""}${errorMessage(e)}`);
    return false;
  }
}

function showDone(message: string) {
  useSlate.setState({ toast: { id: Date.now(), message, tone: "info", undoable: true } });
  const id = useSlate.getState().toast?.id;
  window.setTimeout(() => {
    if (useSlate.getState().toast?.id === id) useSlate.setState({ toast: null });
  }, 8000);
}

export async function runAppAction(action: AppAction): Promise<void> {
  const store = useSlate.getState();
  try {
    switch (action) {
      case "open_vault": {
        const dir = await open({ directory: true, title: "Open a vault folder" });
        if (typeof dir !== "string") return;
        await api.openVault(dir);
        useSlate.setState({ doc: null, canvasId: null, taskId: null, undoStack: [], history: [], historyIndex: -1, recent: [] });
        void store.loadConventions(); // --- conventions/ux ---
        store.notify(`Opened ${dir.split("/").pop()}`);
        break;
      }
      case "open_demo":
        await api.openDemoVault();
        useSlate.setState({ doc: null, canvasId: null, taskId: null, undoStack: [], history: [], historyIndex: -1, recent: [] });
        void store.loadConventions(); // --- conventions/ux ---
        store.notify("Opened the demo vault");
        break;
      case "import_obsidian":
      case "import_onenote": {
        const format = action === "import_obsidian" ? "obsidian" : "onenote";
        const dir = await open({
          directory: true,
          title: format === "obsidian" ? "Choose an Obsidian vault" : "Choose a OneNote export folder (HTML pages)",
        });
        if (typeof dir !== "string") return;
        const r = await api.importVault(dir, format);
        store.notify(
          `Imported ${r.notes} notes, ${r.canvases} canvases, ${r.attachments} attachments` +
            (r.skipped.length ? `, skipped ${r.skipped.length} existing files` : "") +
            (r.errors.length ? `, ${r.errors.length} errors (first: ${r.errors[0][0]}: ${r.errors[0][1]})` : "."),
          r.errors.length ? "error" : "info",
        );
        break;
      }
      case "rescan": {
        await api.rescan();
        store.notify("Vault re-indexed");
        break;
      }
      case "github_sync": {
        const r = await api.githubSync();
        const n = r.created.length + r.updated.length + r.pushed.length;
        store.notify(
          r.errors.length ? `GitHub: ${r.errors[0]}` : n ? `GitHub: ${r.created.length} created, ${r.updated.length} updated, ${r.pushed.length} pushed` : "GitHub: everything in sync",
          r.errors.length ? "error" : "info",
        );
        break;
      }
      // --- github sync --- the vault repository, then the encrypted store (whichever is set up)
      case "git_sync": {
        const { gitSyncApi, gitReportSummary, conflictToast } = await import("./gitsync");
        const { syncApi, reportSummary } = await import("./sync");
        const [g, e] = await Promise.all([gitSyncApi.status(), syncApi.status()]);
        const parts: string[] = [];
        if (g.configured && g.enabled) {
          const r = await gitSyncApi.now();
          const warn = conflictToast(r);
          if (warn) parts.push(warn);
          else parts.push(`GitHub: ${gitReportSummary(r)}`);
        }
        if (e.configured && e.enabled) parts.push(`Encrypted sync: ${reportSummary(await syncApi.now())}`);
        if (!parts.length) {
          store.openSettings("sync");
          store.notify("No sync is set up yet: connect GitHub or an encrypted store here.");
          return;
        }
        store.notify(parts.join(" · "));
        break;
      }
      case "quick_capture":
        await api.openCapture();
        return;
      // --- conventions/ux ---
      case "quick_switcher":
        store.openSwitcher();
        return;
      case "undo":
        await store.undo();
        return;
      case "back":
        store.back();
        return;
      case "forward":
        store.forward();
        return;
      // --- import ---
      case "import":
      case "import_trello":
      case "import_jira":
      case "import_miro":
      case "import_mural":
      case "import_ics":
      case "import_notion":
        requestImport(action === "import" ? null : (action.slice("import_".length) as ImportFormat));
        store.openSettings("import"); // --- conventions/ux --- import lives in Settings
        return;
    }
    await store.refresh();
  } catch (e) {
    store.setError(errorMessage(e));
  }
}
