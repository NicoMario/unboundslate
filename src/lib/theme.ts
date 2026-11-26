// Appearance: dark (default), light, or follow macOS. The choice is a device
// preference (localStorage), not vault data, so it never syncs or reaches agents.
// The palette lives in styles.css; this module only sets `data-theme` on <html>
// and lets canvas-drawn views (graph, minimap) read the resolved colours.
import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";

export type ThemeChoice = "dark" | "light" | "system";
export type Theme = "dark" | "light";

const KEY = "unboundslate.theme";
const EVENT = "unboundslate:theme";

function media(): MediaQueryList | null {
  return typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
}

export function themeChoice(): ThemeChoice {
  try {
    // Dev preview and screenshots: ?theme=light
    const fromUrl = new URLSearchParams(location.search).get("theme");
    if (fromUrl === "dark" || fromUrl === "light" || fromUrl === "system") return fromUrl;
    const v = localStorage.getItem(KEY);
    if (v === "dark" || v === "light" || v === "system") return v;
  } catch {
    /* storage unavailable: default */
  }
  return "dark";
}

export function resolveTheme(choice: ThemeChoice, prefersLight = media()?.matches ?? false): Theme {
  return choice === "system" ? (prefersLight ? "light" : "dark") : choice;
}

export function applyTheme(choice: ThemeChoice = themeChoice()): Theme {
  const theme = resolveTheme(choice);
  const root = document.documentElement;
  if (theme === "light") root.dataset.theme = "light";
  else delete root.dataset.theme;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: theme }));
  nativeSynced = syncNativeWindow(theme);
  return theme;
}

/**
 * The native window and webview behind the page get the theme's background
 * (no dark frame while a light window opens or resizes), and the title bar
 * (traffic lights) follows the theme.
 */
let nativeSynced: Promise<void> = Promise.resolve();

async function syncNativeWindow(theme: Theme): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
    const win = getCurrentWebviewWindow();
    const bg = cssColor(win.label === "capture" ? "carbon" : "void");
    await Promise.all([win.setBackgroundColor(bg), win.setTheme(theme)]);
  } catch {
    /* older runtime or missing permission: the page still renders in the theme */
  }
}

/**
 * The main window starts hidden (tauri.conf.json) and is shown once React has
 * rendered with the theme applied and the native background matches, so it
 * never flashes the other theme. (A hidden WebKit view gets no animation
 * frames, so this waits for a task, not for requestAnimationFrame.) The Rust
 * side shows the window after a few seconds anyway, should this never run.
 */
export function revealWindow(): void {
  if (!isTauri()) return;
  setTimeout(async () => {
    try {
      await nativeSynced;
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      if (win.label === "main" && !(await win.isVisible())) await win.show();
    } catch {
      /* the Rust fallback shows it */
    }
  }, 0);
}

export function setThemeChoice(choice: ThemeChoice): Theme {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    /* ignore */
  }
  return applyTheme(choice);
}

/** Apply the stored choice now and follow macOS while the choice is "system". */
export function initTheme(): void {
  applyTheme();
  media()?.addEventListener("change", () => {
    if (themeChoice() === "system") applyTheme("system");
  });
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) applyTheme();
  });
}

/** The resolved value of a colour token, e.g. cssColor("bone"). */
export function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
}

/** The current theme; re-renders when it changes (for canvas-drawn views). */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === "light" ? "light" : "dark"));
  useEffect(() => {
    const on = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return theme;
}
