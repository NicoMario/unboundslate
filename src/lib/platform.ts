// --- windows ---
// One place for what differs between macOS and Windows in the page:
// modifier keys, how shortcuts are written, the quick-capture shortcut and
// the file manager's name. Labels are written once in the macOS notation
// (⌘ ⌥ ⇧ ⌃ ⏎ ⌫) and `kbd()` turns them into "Ctrl+Alt+Shift+…" on Windows.
//
// Detection: WebKit on macOS reports `navigator.platform` "MacIntel",
// WebView2 on Windows "Win32". An empty platform (jsdom in tests) counts as
// macOS so test expectations do not depend on the machine. In the dev
// preview `?platform=windows` (or `mac`) overrides it for screenshots.

export type Platform = "mac" | "windows" | "other";

export function detectPlatform(platform: string, override?: string | null): Platform {
  if (override === "windows" || override === "win") return "windows";
  if (override === "mac" || override === "macos") return "mac";
  if (!platform || /Mac|iPhone|iPad|iPod/i.test(platform)) return "mac";
  if (/Win/i.test(platform)) return "windows";
  return "other";
}

function currentPlatform(): Platform {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const uaPlatform = (nav as (Navigator & { userAgentData?: { platform?: string } }) | undefined)?.userAgentData?.platform;
  let override: string | null = null;
  try {
    if (import.meta.env.DEV && typeof location !== "undefined") override = new URLSearchParams(location.search).get("platform");
  } catch {
    override = null;
  }
  return detectPlatform(uaPlatform || nav?.platform || "", override);
}

export const platform: Platform = currentPlatform();
export const isMac = platform === "mac";
export const isWindows = platform === "windows";

/** The primary modifier: ⌘ on macOS, Ctrl elsewhere. */
export const modKey = isMac ? "⌘" : "Ctrl";

/** Whether the platform's primary modifier is held (⌘ on macOS, Ctrl elsewhere). */
export function modPressed(e: { metaKey: boolean; ctrlKey: boolean }, mac = isMac): boolean {
  return mac ? e.metaKey : e.ctrlKey;
}

/** Either ⌘ or Ctrl (shortcuts that accept both, as most of the app does). */
export function anyMod(e: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return e.metaKey || e.ctrlKey;
}

/** The global quick-capture shortcut (Alt+Space is the window menu on Windows). */
export const captureShortcut = isMac ? "⌥Space" : "Ctrl+Alt+Space";

/**
 * Left padding of the top bar: room for the macOS traffic lights
 * (titleBarStyle "Overlay"); Windows has its native title bar above the page.
 */
export const titleBarInset = isMac ? "pl-[92px]" : "pl-12";

/** "Finder" or "Explorer". */
export const fileManager = isMac ? "Finder" : isWindows ? "Explorer" : "the file manager";

const GLYPHS: Record<string, string> = { "⌘": "Ctrl", "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift" };
const KEYS: Record<string, string> = { "⏎": "Enter", "⌫": "Backspace", "⎋": "Esc", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right" };

/** Whole labels that are different keys on Windows, not just other glyphs. */
const SPECIAL: Record<string, string> = {
  "⌃⌘F": "F11", // full screen / stage
  "⌥Space": "Ctrl+Alt+Space", // quick capture
};

/**
 * Rewrite the macOS shortcut notation in `text` for the platform:
 * "Group (⌘G)" → "Group (Ctrl+G)", "⇧⌘Z" → "Ctrl+Shift+Z", "⌥-drag" →
 * "Alt-drag", "⇧ while rotating" → "Shift while rotating". Text without
 * glyphs is returned unchanged; on macOS everything is.
 */
export function formatKeys(text: string, mac = isMac): string {
  if (mac || !/[⌘⌃⌥⇧⏎⌫⎋]/.test(text)) return text;
  let out = text;
  for (const [from, to] of Object.entries(SPECIAL)) out = out.split(from).join(to);
  // A run of modifier glyphs, optionally followed by one key.
  return out.replace(/([⌘⌃⌥⇧]+)([⏎⌫⎋↑↓←→]|[A-Za-z0-9]+(?![a-z])|[^\s\-A-Za-z0-9⌘⌃⌥⇧])?/g, (_m, mods: string, key: string | undefined) => {
    const order = ["⌃", "⌘", "⌥", "⇧"];
    const names = Array.from(new Set([...mods].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((g) => GLYPHS[g])));
    if (!key) return names.join("+");
    return [...names, KEYS[key] ?? key].join("+");
  }).replace(/[⏎⌫⎋]/g, (k) => KEYS[k]);
}

/** Short alias for labels: `kbd("⌘K")`. */
export const kbd = (text: string): string => formatKeys(text);

/**
 * Absolute path of a vault file from the vault folder and a vault path
 * (always `/`). A Windows vault folder (`C:\…`, `\\server\share\…`)
 * gets `\` separators so the asset protocol sees one consistent path.
 */
export function joinVaultFile(vaultPath: string, relPath: string): string {
  const windows = /^[A-Za-z]:[\\/]|^\\\\/.test(vaultPath);
  if (!windows) return `${vaultPath.replace(/\/+$/, "")}/${relPath}`;
  return `${vaultPath.replace(/[\\/]+$/, "")}\\${relPath.replace(/\//g, "\\")}`;
}

/** Mark the document so CSS can tell the platforms apart (`html[data-platform="windows"]`). */
export function markDocument(doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  if (doc?.documentElement) doc.documentElement.dataset.platform = platform;
}
