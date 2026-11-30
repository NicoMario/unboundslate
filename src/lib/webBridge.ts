// --- web --- The app in a browser (`unboundslate-cli serve`, src-tauri/src/app_web.rs).
// The server marks the page with <meta name="unboundslate-web">. Then this module,
// imported first in main.tsx, installs a Tauri IPC bridge before anything else
// reads it: every `invoke` is posted to /__web/ipc and runs through the app's own
// IPC router; app events arrive over Server-Sent Events; vault files come from
// /__web/asset. Window commands have no native window to act on and are answered
// here. In the desktop app and in the preview this module does nothing.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

type Args = Record<string, unknown> | undefined;

/** What the browser answers itself, without the server (`undefined` = send it). */
export function localAnswer(cmd: string, args: Args): { value: unknown } | { error: string } | undefined {
  if (cmd === "plugin:webview|create_webview_window" || cmd === "plugin:webview|create_webview")
    return { error: "Opening another window needs the desktop app." };
  if (cmd === "plugin:window|set_fullscreen") {
    const on = Boolean(args?.value);
    if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
    if (!on && document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    return { value: null };
  }
  if (cmd === "plugin:window|is_fullscreen") return { value: Boolean(document.fullscreenElement) };
  if (cmd === "plugin:window|is_visible" || cmd === "plugin:window|is_focused") return { value: true };
  if (cmd.startsWith("plugin:window|is_")) return { value: false };
  if (cmd === "plugin:window|close" || cmd === "plugin:window|destroy") return { value: null };
  if (cmd.startsWith("plugin:window|") || cmd.startsWith("plugin:webview|")) return { value: null };
  return undefined;
}

/** The URL of a file in the open vault, served by the local server. */
export function webAssetUrl(path: string): string {
  return `/__web/asset?path=${encodeURIComponent(path)}`;
}

async function send(cmd: string, args: Args): Promise<unknown> {
  const res = await fetch("/__web/ipc", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-unboundslate-web": "1" },
    body: JSON.stringify({ cmd, args: args ?? {} }),
  });
  if (res.status === 401) throw "The browser session ended. Open the link printed in the terminal again.";
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) throw body ?? `${cmd} failed (${res.status})`;
  return body;
}

function install() {
  mockWindows("main");
  mockIPC(
    (cmd, args) => {
      const local = localAnswer(cmd, args as Args);
      if (local && "error" in local) return Promise.reject(local.error);
      if (local) return local.value;
      return send(cmd, args as Args);
    },
    { shouldMockEvents: true },
  );
  const internals = (window as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__;
  internals.convertFileSrc = (path: string) => webAssetUrl(path);
  (globalThis as { isTauri?: boolean }).isTauri = true;
  (globalThis as { __US_WEB__?: boolean }).__US_WEB__ = true;

  const invoke = internals.invoke as (cmd: string, args: unknown) => Promise<unknown>;
  const events = new EventSource("/__web/events");
  events.onmessage = (m) => {
    try {
      const { event, payload } = JSON.parse(m.data as string) as { event: string; payload: unknown };
      void invoke("plugin:event|emit", { event, payload });
    } catch {
      /* a malformed event is dropped */
    }
  };
}

export const inBrowserBridge =
  typeof document !== "undefined" && document.querySelector('meta[name="unboundslate-web"]') !== null && !(globalThis as { isTauri?: boolean }).isTauri;

if (inBrowserBridge) install();
