import { useEffect, useRef, useState } from "react";
import { useSlate } from "../lib/store";
import { clockLabel } from "../lib/format";
import type { Screen } from "../lib/planner";
import { useNow } from "../lib/useNow";
import { useGuide } from "../guide/state"; // --- guide ---
import { kbd, titleBarInset } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels, title bar inset

const NAV: { id: Screen; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "work", label: "Work" },
  { id: "knowledge", label: "Knowledge" },
  { id: "canvas", label: "Canvas" },
  { id: "calendar", label: "Calendar" },
];

export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="UnboundSlate">
      <path d="M14 8 V36 A18 18 0 0 0 50 36 V30" fill="none" stroke="var(--color-bone)" strokeWidth="9" />
      <circle cx="50" cy="12" r="7" fill="var(--color-signal)" />
    </svg>
  );
}

/**
 * Navigation as one line of text, client scope and clock on the right.
 * The macOS traffic lights sit over the left edge (titleBarStyle: Overlay),
 * so the bar starts after them and the empty areas drag the window.
 * --- windows --- Windows keeps its native title bar above the page: no inset.
 */
export function TopBar({ trailing }: { trailing?: React.ReactNode }) {
  const { screen, go, openSettings, conventionsHint, info } = useSlate();
  const openGuide = useGuide((g) => g.open); // --- guide ---
  const guideLang = useGuide((g) => g.lang);
  const now = useNow(15_000);
  return (
    <header data-tauri-drag-region className={`flex h-14 shrink-0 items-stretch border-b border-line pr-12 ${titleBarInset}`}>
      <div data-tauri-drag-region className="flex w-[72px] items-center">
        <Mark />
      </div>
      <nav aria-label="Sections" className="flex gap-8">
        {NAV.map((n) => (
          <button
            key={n.id}
            onClick={() => go(n.id)}
            aria-current={screen === n.id ? "page" : undefined}
            className={`-mb-px flex items-center border-b transition-colors duration-150 ${
              screen === n.id ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"
            }`}
          >
            {n.label}
          </button>
        ))}
      </nav>
      <div data-tauri-drag-region className="flex-1" />
      <div className="flex items-center gap-8">
        {trailing}
        {/* --- onboarding --- the sample vault says it is fictional */}
        {info?.is_demo && screen !== "settings" && (
          <button onClick={() => openSettings("vault")} className="text-steel hover:text-bone" title="Fictional sample data. Open your own folder under Settings → Vault.">
            Sample data · fictional
          </button>
        )}
        {/* --- conventions/ux --- one amber text token when the vault's conventions wait for confirmation */}
        {conventionsHint && screen !== "settings" && (
          <button onClick={() => openSettings("conventions")} className="text-amber hover:text-bone" title="Review how this vault names clients and tasks">
            {conventionsHint.text} · review
          </button>
        )}
        <ScopePicker />
        {/* --- guide --- the welcome guide, in the language it was last read in */}
        <button onClick={() => openGuide("tour")} className="text-steel hover:text-bone">
          {guideLang === "de" ? "Anleitung" : "Guide"}
        </button>
        <span className="font-mono text-[13px] text-steel">{clockLabel(now)}</span>
        {/* --- conventions/ux --- Settings (conventions, agents, sync, import, calendar) as the last text item */}
        <button
          onClick={() => go("settings")}
          aria-current={screen === "settings" || screen === "agents" ? "page" : undefined}
          title={kbd("Settings (⌘,)")}
          className={`-mb-px flex h-full items-center border-b transition-colors duration-150 ${
            screen === "settings" || screen === "agents" ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"
          }`}
        >
          Settings
        </button>
      </div>
    </header>
  );
}

function ScopePicker() {
  const { clients, scope, setScope } = useSlate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const options = [{ name: null as string | null, open_tasks: clients.reduce((s, c) => s + c.open_tasks, 0), tier: null as string | null }, ...clients];
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-2 text-bone hover:text-signal"
      >
        {scope ?? "All clients"} <span className="text-steel">▾</span>
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label="Client scope"
          className="absolute top-9 right-0 z-40 w-64 rounded-sm border border-edge bg-carbon py-1"
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        >
          {options.map((c) => (
            <li key={c.name ?? "__all"}>
              <button
                role="option"
                aria-selected={scope === c.name}
                onClick={() => {
                  setScope(c.name);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-graphite ${
                  scope === c.name ? "text-bone" : "text-soft"
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className="w-3 font-mono text-[12px] text-steel">{c.tier ?? ""}</span>
                  {c.name ?? "All clients"}
                </span>
                <span className="font-mono text-[12px] text-steel">{c.open_tasks}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
