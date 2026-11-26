// --- history --- Extension host, API v1 (see docs/extensions.md).
//
// Each enabled extension runs in its own sandboxed iframe (opaque origin:
// sandbox="allow-scripts" without allow-same-origin; CSP without network).
// It talks to the app only through postMessage. Every call is checked here
// against the capabilities the person granted, and writes are proposals:
// the app shows them as a dry run and the core checks `note.write` again
// before it saves through the agent pipeline (audit log, undo).
import runtime from "./runtime.js?raw";
import type { ExtensionInfo } from "../history/api";

export const FRAME_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'";

/** The frame document (the same as core/extensions.rs `frame_document`). */
export function frameDocument(code: string): string {
  const safe = code.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"></head><body><script>${runtime}</script><script>${safe}</script></body></html>`;
}

export interface NoteContext {
  path: string;
  title: string;
  /** The Markdown body (without frontmatter). */
  body: string;
  frontmatter: unknown;
  /** The whole file as on disk (base of a proposal). */
  raw: string;
}

export interface Proposal {
  extension: string;
  name: string;
  path: string;
  title: string;
  base: string;
  body: string;
  summary: string;
}

export interface CommandResult {
  title?: string;
  rows?: { label: string; value: string }[];
  text?: string;
}

export interface HostCallbacks {
  /** The open note, or null. */
  note: () => NoteContext | null;
  /** An edit proposal (shown as a dry run). */
  propose: (p: Proposal) => void;
}

export class CapabilityError extends Error {}

const MAX_BODY = 4 * 1024 * 1024;

/** One API call of an extension, checked against its granted capabilities. */
export async function handleApi(ext: Pick<ExtensionInfo, "id" | "granted" | "manifest">, method: string, params: unknown, cb: HostCallbacks): Promise<unknown> {
  const need = (cap: string) => {
    if (!ext.granted.includes(cap) || !ext.manifest?.capabilities.includes(cap)) throw new CapabilityError(`capability ${cap} not granted to ${ext.id}`);
  };
  switch (method) {
    case "note.read": {
      need("note.read");
      const n = cb.note();
      if (!n) throw new Error("no note is open");
      return { path: n.path, title: n.title, body: n.body, frontmatter: n.frontmatter };
    }
    case "note.proposeEdit": {
      need("note.write");
      const n = cb.note();
      if (!n) throw new Error("no note is open");
      const p = (params ?? {}) as { body?: unknown; summary?: unknown };
      if (typeof p.body !== "string") throw new Error("proposeEdit({ body }) needs the new body as a string");
      if (p.body.length > MAX_BODY) throw new Error("the proposed body is larger than 4 MB");
      cb.propose({ extension: ext.id, name: ext.manifest?.name ?? ext.id, path: n.path, title: n.title, base: n.raw, body: p.body, summary: typeof p.summary === "string" ? p.summary.slice(0, 200) : "Edit" });
      return { status: "proposed" };
    }
    default:
      throw new Error(`unknown API method ${method}`);
  }
}

type Msg = { __slate?: 1; type?: string; [k: string]: unknown };

/**
 * The host side of one extension, independent of the transport: `post`
 * sends to the frame, `receive` handles what the frame sent.
 */
export class ExtensionSession {
  commands = new Set<string>();
  ready: Promise<void>;
  private markReady!: () => void;
  private calls = new Map<number, { resolve: (v: CommandResult | null) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private seq = 0;
  disposed = false;
  constructor(
    readonly info: ExtensionInfo,
    private cb: HostCallbacks,
    private post: (msg: Msg) => void,
    private timeoutMs = 5000,
  ) {
    this.ready = new Promise((r) => (this.markReady = r));
  }

  async receive(m: Msg) {
    if (this.disposed || !m || m.__slate !== 1) return;
    switch (m.type) {
      case "ready":
        this.markReady();
        break;
      case "register":
        if (typeof m.command === "string" && this.info.manifest?.contributes.commands.some((c) => c.id === m.command)) this.commands.add(m.command);
        break;
      case "api": {
        const id = m.id as number;
        try {
          const value = await handleApi(this.info, String(m.method), m.params, this.cb);
          if (!this.disposed) this.post({ __slate: 1, type: "api-result", id, value });
        } catch (e) {
          if (!this.disposed) this.post({ __slate: 1, type: "api-result", id, error: (e as Error).message });
        }
        break;
      }
      case "result": {
        const c = this.calls.get(m.call as number);
        if (!c) return;
        this.calls.delete(m.call as number);
        clearTimeout(c.timer);
        if (m.error) c.reject(new Error(String(m.error)));
        else c.resolve((m.value as CommandResult) ?? null);
        break;
      }
    }
  }

  /** Run a command declared in the manifest. */
  async run(command: string): Promise<CommandResult | null> {
    await this.ready;
    if (!this.info.manifest?.contributes.commands.some((c) => c.id === command)) throw new Error(`${this.info.id} has no command ${command}`);
    const call = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(call);
        reject(new Error(`${this.info.manifest?.name ?? this.info.id} did not answer within ${this.timeoutMs / 1000} s`));
      }, this.timeoutMs);
      this.calls.set(call, { resolve, reject, timer });
      this.post({ __slate: 1, type: "run", call, command });
    });
  }

  dispose() {
    this.disposed = true;
    for (const c of this.calls.values()) {
      clearTimeout(c.timer);
      c.reject(new Error("the extension was turned off"));
    }
    this.calls.clear();
  }
}

/**
 * A running extension: its sandboxed frame plus the session. `dispose()`
 * removes the frame, its listener and its commands (the owner handle).
 */
export class ExtensionFrame {
  readonly session: ExtensionSession;
  private frame: HTMLIFrameElement;
  private onMessage: (e: MessageEvent) => void;
  constructor(info: ExtensionInfo, cb: HostCallbacks, container: HTMLElement = document.body) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.title = `Extension ${info.id}`;
    frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
    this.frame = frame;
    this.session = new ExtensionSession(info, cb, (m) => frame.contentWindow?.postMessage(m, "*"));
    this.onMessage = (e: MessageEvent) => {
      if (e.source === frame.contentWindow) void this.session.receive(e.data as Msg);
    };
    window.addEventListener("message", this.onMessage);
    if (info.frame_url) frame.src = info.frame_url;
    else if (info.code) frame.srcdoc = frameDocument(info.code);
    container.appendChild(frame);
  }
  dispose() {
    this.session.dispose();
    window.removeEventListener("message", this.onMessage);
    this.frame.remove();
  }
}
