// --- windows ---
// Settings → Health: what this computer's platform can do (text
// recognition, secret store, shortcuts). The same object reaches agents in
// get_schema → platform (src-tauri/src/core/platform.rs).

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../lib/api";
import { captureShortcut, fileManager, isMac, isWindows, modKey } from "../lib/platform";

export interface PlatformInfo {
  os: "macos" | "windows" | "other";
  ocr: { available: boolean; engine: string | null; note: string };
  secrets: string;
  file_manager: string;
  modifier: string;
  capture_shortcut: string;
}

/** What the page can tell without the core (browser preview). */
export function localPlatformInfo(): PlatformInfo {
  return {
    os: isMac ? "macos" : isWindows ? "windows" : "other",
    ocr: isMac
      ? { available: true, engine: "vision", note: "Text in images, screenshots and handwriting is recognized on this device and indexed." }
      : { available: false, engine: null, note: "Text recognition is not available on this platform: images, PDFs and handwriting are stored, shown and searchable by name and PDF text, but text inside images and ink is not recognized." },
    secrets: isMac ? "macOS Keychain" : isWindows ? "Windows Credential Manager" : "Secret Service (if available)",
    file_manager: fileManager,
    modifier: isMac ? "Cmd" : "Ctrl",
    capture_shortcut: captureShortcut,
  };
}

const OS_NAME: Record<PlatformInfo["os"], string> = { macos: "macOS", windows: "Windows", other: "Linux / other" };

export function PlatformSection() {
  const [p, setP] = useState<PlatformInfo>(localPlatformInfo);
  useEffect(() => {
    if (!inTauri) return;
    invoke<PlatformInfo>("platform_info")
      .then((v) => {
        if (v?.os && v.ocr) setP(v);
      })
      .catch(() => undefined);
  }, []);
  const rows: [string, string, string?][] = [
    ["System", OS_NAME[p.os]],
    ["Text recognition", p.ocr.available ? `On, ${p.ocr.engine === "vision" ? "Apple Vision" : p.ocr.engine}, on this device` : "Not available", p.ocr.note],
    ["Secrets", p.secrets, "Tokens and sync keys are stored here, never in the vault or a config file."],
    ["Shortcuts", `${modKey} is the main modifier`, isMac ? undefined : "Shortcut lists show Ctrl, Alt and Shift; the canvas stage is F11."],
    ["Quick capture", p.capture_shortcut, isMac ? undefined : "Alt+Space stays with Windows (the window menu)."],
    ["Files", `Reveal in ${p.file_manager}`, "New file names are valid on macOS and Windows alike."],
  ];
  return (
    <section aria-label="This computer" className="flex flex-col">
      <span className="pb-2 text-steel">This computer</span>
      {rows.map(([label, value, note]) => (
        <div key={label} className="grid grid-cols-[180px_minmax(0,1fr)] gap-6 border-t border-line py-2.5">
          <span className="text-steel">{label}</span>
          <span className="flex min-w-0 flex-col gap-1">
            <span className={label === "Text recognition" && !p.ocr.available ? "text-amber" : "text-bone"}>{value}</span>
            {note && <span className="max-w-[760px] text-[13px] text-steel">{note}</span>}
          </span>
        </div>
      ))}
    </section>
  );
}
