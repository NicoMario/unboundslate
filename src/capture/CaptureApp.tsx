// The ⌥Space quick-capture window: one line, parsed live by the Rust core
// (core/capture.rs), written on ⏎, undoable for a moment, then gone.
import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { api, errorMessage, type Capture, type NodeSummary } from "../lib/api";
import { shortDate } from "../lib/format";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const HINTS = ["Draft offer for Acme fri 2h p1 #sales", "Call Dana tomorrow 10:00 30m", "Review SOW next week @Globex !"];

function facts(c: Capture): string[] {
  const out: string[] = [c.client ?? "No client", c.due_date ? `due ${shortDate(c.due_date)}${c.due_date.length > 10 ? ` ${c.due_date.slice(11)}` : ""}` : "no due date"];
  if (c.duration_minutes) out.push(c.duration_minutes >= 60 ? `${+(c.duration_minutes / 60).toFixed(1)} h` : `${c.duration_minutes} min`);
  if (c.priority_score !== null) out.push(`priority ${c.priority_score}`);
  if (c.tags.length) out.push(c.tags.map((t) => `#${t}`).join(" "));
  return out;
}

export function CaptureApp() {
  const [text, setText] = useState("");
  const [cap, setCap] = useState<Capture | null>(null);
  const [done, setDone] = useState<NodeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const scope = () => localStorage.getItem("us-scope") || null;

  const hide = () => {
    window.clearTimeout(hideTimer.current);
    void getCurrentWindow().hide();
  };
  const reset = () => {
    setText("");
    setCap(null);
    setDone(null);
    setError(null);
    input.current?.focus();
  };

  useEffect(() => {
    input.current?.focus();
    const offOpen = listen("capture-open", () => {
      window.clearTimeout(hideTimer.current);
      reset();
    });
    const offFocus = getCurrentWindow().onFocusChanged(({ payload }) => {
      if (!payload) hide();
    });
    return () => {
      void offOpen.then((f) => f());
      void offFocus.then((f) => f());
    };
  }, []);

  // Live parse, debounced.
  useEffect(() => {
    if (!text.trim()) {
      setCap(null);
      return;
    }
    const t = window.setTimeout(() => {
      api
        .parseCapture(text, scope())
        .then(setCap)
        .catch((e) => setError(errorMessage(e)));
    }, 90);
    return () => window.clearTimeout(t);
  }, [text]);

  const submit = async () => {
    if (!text.trim() || busy || !cap?.title) return;
    setBusy(true);
    try {
      const node = await api.captureTask(text, scope());
      setDone(node);
      setText("");
      setCap(null);
      hideTimer.current = window.setTimeout(hide, 2200);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!done) return;
    window.clearTimeout(hideTimer.current);
    try {
      await api.trashNode(done.path);
      reset();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div
      className="flex h-full flex-col border border-rule bg-carbon"
      onKeyDown={(e) => {
        if (e.key === "Escape") hide();
        if (done && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          void undo();
        }
      }}
    >
      <label className="flex items-center gap-4 border-b border-rule px-7 py-5" data-tauri-drag-region>
        <span className="text-[22px] text-signal" aria-hidden="true">
          ›
        </span>
        <input
          ref={input}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setDone(null);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="Capture a task"
          aria-label="Capture a task"
          spellCheck={false}
          className="focus-line flex-1 bg-transparent text-[20px] font-light tracking-[-0.01em] text-bone outline-none placeholder:text-steel"
        />
        <span className="font-mono text-[12px] text-steel">{kbd("⌥Space")}</span>
      </label>

      <div className="flex flex-1 flex-col justify-between px-7 py-4">
        {done ? (
          <div className="flex flex-col gap-1.5" aria-live="polite">
            <span className="text-[16px]">
              <span className="text-verified">Captured</span> {done.title}
            </span>
            <span className="font-mono text-[12px] text-steel">{done.path}</span>
          </div>
        ) : cap?.title ? (
          <div className="flex flex-col gap-1.5" aria-live="polite">
            <span className="truncate text-[16px] text-bone">{cap.title}</span>
            <span className="truncate text-steel">{facts(cap).join(" · ")}</span>
            {cap.warnings.map((w) => (
              <span key={w} className="truncate text-[13px] text-amber">
                {w}
              </span>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 text-steel">
            <span>Dates, durations, @clients, p1–p3 and #tags are understood.</span>
            <span className="truncate text-dim">{HINTS.join("  ·  ")}</span>
          </div>
        )}
        {error && <span className="text-[13px] text-amber">{error}</span>}
        <div className="flex items-center justify-between font-mono text-[12px] text-dim">
          <span className="truncate">{done ? "" : cap?.path ?? ""}</span>
          <span className="shrink-0">{done ? kbd("⌘Z undo · esc close") : "⏎ capture · esc close"}</span>
        </div>
      </div>
    </div>
  );
}
