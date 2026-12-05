import { lazy, Suspense, useEffect } from "react";
import { api, inTauri, onMcpStatus, onVaultEvent, type VaultEvent } from "./lib/api";
// --- github sync ---
import { conflictToast, onGitSyncStatus } from "./lib/gitsync";
import { useSlate } from "./lib/store";
import { Mark, TopBar } from "./components/TopBar";
import { CommandLine, CommandOverlay } from "./components/Command";
// --- vault continuity --- receive native navigation after boot
import { PageLinkHandler } from "./components/PageLinkHandler";
import { Toast } from "./components/Toast";
import { Today } from "./screens/Today";
import { Work } from "./screens/Work";
import { Canvas } from "./screens/Canvas";
import { Calendar } from "./screens/Calendar";
import { Agents } from "./screens/Agents";
// --- conventions/ux ---
import { SettingsScreen } from "./screens/Settings";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { useTabFocus } from "./components/useTabFocus";
// --- onboarding ---
import { Onboarding } from "./screens/Onboarding";
import { GuideHost } from "./guide/Guide"; // --- guide --- welcome tour and What's new
import { useStage } from "./board/stage"; // --- stage v4 ---
import { startAppBench } from "./board/engine/appBench"; // --- engine ---
import { isMac } from "./lib/platform"; // --- windows ---

// The editor (TipTap, KaTeX) and the graph load with the Knowledge screen.
const Knowledge = lazy(() => import("./screens/Knowledge").then((m) => ({ default: m.Knowledge })));

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

export default function App() {
  useEffect(() => void startAppBench(), []); // --- engine --- benchmark run in the real window (debug builds)
  const { boot, refresh, screen, commandOpen, switcherOpen, booted, onboarding } = useSlate();
  const stage = useStage((s) => s.on); // --- stage v4 --- the board stage hides the app chrome
  useTabFocus();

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
    // --- github sync --- background runs that kept conflict copies say so
    const onGitSync = (r: Parameters<typeof conflictToast>[0]) => {
      const warn = conflictToast(r);
      if (warn) useSlate.getState().notify(warn, "error");
    };
    const unlisten = Promise.all([
      onVaultEvent(onEvent),
      onMcpStatus(schedule),
      onGitSyncStatus(onGitSync),
      import("./editor/tabs").then((m) => m.onCloseTabMenu()), // --- editor --- ⌘W closes a note tab
    ]);
    const onKey = (e: KeyboardEvent) => {
      const s = useSlate.getState();
      if (s.onboarding) return; // --- onboarding --- no shell shortcuts until a vault is open
      const mod = e.metaKey || e.ctrlKey;
      // --- windows --- no app menu catches Ctrl+W there: close the note tab (or the window) here
      if (!isMac && e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        void import("./editor/tabs").then((m) => m.closeTabOrWindow());
        return;
      }
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        s.closeSwitcher();
        if (s.commandOpen) s.closeCommand();
        else s.openCommand();
        // --- conventions/ux --- ⌘O / ⌘P quick switcher, ⌘[ ⌘] history, ⌘, settings
      } else if (mod && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === "o" || e.key.toLowerCase() === "p")) {
        e.preventDefault();
        if (s.switcherOpen) s.closeSwitcher();
        else {
          s.closeCommand();
          s.openSwitcher();
        }
      } else if (mod && (e.key === "[" || e.key === "]") && !s.commandOpen && !s.switcherOpen && s.screen !== "canvas") {
        e.preventDefault();
        if (e.key === "[") s.back();
        else s.forward();
      } else if (mod && e.shiftKey && !e.altKey && e.code === "KeyD") {
        // --- editor --- today's daily note
        e.preventDefault();
        void import("./editor/daily").then((m) => m.openDailyNote());
      } else if (mod && e.key === ",") {
        e.preventDefault();
        s.openSettings();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === "z" && !isEditable(e.target) && !s.commandOpen && s.screen !== "canvas") {
        // The canvas keeps its own undo history.
        e.preventDefault();
        void s.undo();
      } else if (mod && /^[1-5]$/.test(e.key) && !s.commandOpen && !s.switcherOpen) {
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

  // --- onboarding --- nothing until the first refresh says whether a vault is open
  if (!booted) return <div className="h-full bg-void" />;
  if (onboarding)
    return (
      <>
        <Onboarding key={onboarding.cancellable ? "switch" : "first"} />
        <Toast />
      </>
    );

  return (
    <div className="flex h-full flex-col">
      <PageLinkHandler />
      {!(stage && screen === "canvas") && <TopBar />}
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
        {screen === "settings" && <SettingsScreen />}
      </div>
      {!(stage && screen === "canvas") && <CommandLine />}
      {commandOpen && <CommandOverlay />}
      {switcherOpen && <QuickSwitcher />}
      <GuideHost /> {/* --- guide --- */}
      <Toast />
    </div>
  );
}
