import { useEffect } from "react";
import { X } from "lucide-react";
import { inTauri, onMcpStatus, onVaultEvent } from "./lib/api";
import { useSlate } from "./lib/store";
import { Sidebar } from "./components/Sidebar";
import { NodeList } from "./components/NodeList";
import { NodeView } from "./components/NodeView";
import { Inspector } from "./components/Inspector";
import { AgentsPanel } from "./components/AgentsPanel";

export default function App() {
  const { boot, refresh, panel, sidebarOpen, inspectorOpen, toggleSidebar, error, setError } = useSlate();

  useEffect(() => {
    if (!inTauri) return;
    void boot();
    // Coalesce bursts of file-system events into one refresh.
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), 150);
    };
    const unlisten = Promise.all([onVaultEvent(schedule), onMcpStatus(schedule)]);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      void unlisten.then((fns) => fns.forEach((f) => f()));
    };
  }, [boot, refresh, toggleSidebar]);

  if (!inTauri) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-muted">
        <div>
          <img src="/logo.svg" alt="" className="mx-auto mb-4 size-16" />
          <p>
            UnboundSlate runs inside its desktop shell. Start it with <code className="font-mono text-cyan">npm run tauri dev</code>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full">
      {sidebarOpen && <Sidebar />}
      {panel === "agents" ? (
        <AgentsPanel />
      ) : (
        <>
          <NodeList />
          <NodeView />
          {inspectorOpen && <Inspector />}
        </>
      )}
      {error && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-50 flex max-w-xl -translate-x-1/2 items-start gap-3 rounded-lg border border-line bg-raised px-4 py-3 text-[13px] shadow-lg">
          <span className="selectable flex-1">{error}</span>
          <button onClick={() => setError(null)} className="text-faint hover:text-ink" aria-label="Dismiss">
            <X className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
