import { lazy, Suspense, useEffect } from "react";
import { api, inTauri, onMcpStatus, onVaultEvent, type VaultEvent } from "./lib/api";
import { useSlate } from "./lib/store";
import { Mark, TopBar } from "./components/TopBar";
import { CommandLine, CommandOverlay } from "./components/Command";
import { Toast } from "./components/Toast";
import { Today } from "./screens/Today";
import { Work } from "./screens/Work";
import { Canvas } from "./screens/Canvas";
import { Calendar } from "./screens/Calendar";
import { Agents } from "./screens/Agents";

// The editor (TipTap, KaTeX) and the graph load with the Knowledge screen.
const Knowledge = lazy(() => import("./screens/Knowledge").then((m) => ({ default: m.Knowledge })));

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

export default function App() {
  const { boot, refresh, screen, commandOpen } = useSlate();

  useEffect(() => {
    if (!inTauri) return;
    void boot();
    // Coalesce bursts of file-system events into one refresh.
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), 150);
    };
    // An agent changed the vault: say so and make it undoable with ⌘Z.
    const onEvent = (ev: VaultEvent) => {
      // --- performance --- progress ticks of a running scan do not reload the screens
      if (ev.kind === "scan_progress") return;
      schedule();
      if (ev.kind === "agent_activity" && !ev.undone) {
        useSlate.getState().pushUndo({ label: ev.summary, undo: async () => void (await api.undoAgentAction(ev.id)) }, `Agent: ${ev.summary}`);
      }
    };
    const unlisten = Promise.all([onVaultEvent(onEvent), onMcpStatus(schedule)]);
    const onKey = (e: KeyboardEvent) => {
      const s = useSlate.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (s.commandOpen) s.closeCommand();
        else s.openCommand();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "z" && !isEditable(e.target) && !s.commandOpen && s.screen !== "canvas") {
        // The canvas keeps its own undo history.
        e.preventDefault();
        void s.undo();
      } else if (mod && /^[1-5]$/.test(e.key) && !s.commandOpen) {
        e.preventDefault();
        s.go((["today", "work", "knowledge", "canvas", "calendar"] as const)[+e.key - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void unlisten.then((fns) => fns.forEach((f) => f()));
    };
  }, [boot, refresh]);

  if (!inTauri) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-steel">
        <div className="flex flex-col items-center gap-5">
          <Mark size={48} />
          <p>
            UnboundSlate runs inside its desktop shell. Start it with <code className="font-mono text-bone">npm run tauri dev</code>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1 flex-col">
        {screen === "today" && <Today />}
        {screen === "work" && <Work />}
        {screen === "knowledge" && (
          <Suspense fallback={null}>
            <Knowledge />
          </Suspense>
        )}
        {screen === "canvas" && <Canvas />}
        {screen === "calendar" && <Calendar />}
        {screen === "agents" && <Agents />}
      </div>
      <CommandLine />
      {commandOpen && <CommandOverlay />}
      <Toast />
    </div>
  );
}
