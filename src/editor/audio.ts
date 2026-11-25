// Audio notes (OneNote): record in the page, the file goes to `assets/`
// (save_asset_bytes) and is embedded as `![[assets/recording-….m4a]]`.
// While recording, ⌘⏎ starts a line with a timestamp `[00:03:12]`; a
// click on a timestamp plays the recording above it from that second.
// Everything stays plain Markdown: the embed and the bracketed times.
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { api, errorMessage } from "../lib/api";

export const AUDIO = /\.(m4a|webm|mp3|wav|ogg|aac)$/i;
export const STAMP = /\[(\d{1,2}):([0-5]\d):([0-5]\d)\]/g;

/** `[hh:mm:ss]` for a number of seconds. */
export function formatStamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const p = (n: number) => String(n).padStart(2, "0");
  return `[${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}]`;
}

export function stampSeconds(h: string, m: string, s: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/** File name for a recording started at `d`, with the container's extension. */
export function recordingName(d: Date, mime: string): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const ext = /mp4|m4a|aac/.test(mime) ? "m4a" : /ogg/.test(mime) ? "ogg" : "webm";
  return `recording-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

/** The audio embed a timestamp at `pos` belongs to: the last one above it, else the first one. */
export function audioFor(doc: PMNode, pos: number): string | null {
  let before: string | null = null;
  let first: string | null = null;
  doc.descendants((n, p) => {
    if (n.type.name !== "embed" || !AUDIO.test(String(n.attrs.target))) return true;
    const t = String(n.attrs.target);
    first ??= t;
    if (p < pos) before = t;
    return false;
  });
  return before ?? first;
}

// ---------------------------------------------------------------------------
// The recorder (one per window).

type RecState = { status: "idle" } | { status: "recording" | "saving"; target: string; started: number; editor: Editor };

let state: RecState = { status: "idle" };
let media: MediaRecorder | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const recorder = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  elapsed: () => (state.status === "idle" ? 0 : (Date.now() - state.started) / 1000),
};

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Start recording into the page at the caret. Rejects when there is no microphone. */
export async function startRecording(editor: Editor, onError: (message: string) => void): Promise<void> {
  if (state.status !== "idle") return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    onError("Recording needs a microphone and MediaRecorder (macOS 14.1 or later).");
    return;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    onError(`No microphone: ${errorMessage(e)}`);
    return;
  }
  const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  const name = recordingName(new Date(), mime || "audio/webm");
  const target = `assets/${name}`;
  const chunks: Blob[] = [];
  media = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  media.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  media.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    const s = state;
    if (s.status === "idle") return;
    state = { ...s, status: "saving" };
    emit();
    try {
      const blob = new Blob(chunks, { type: media?.mimeType || mime || "audio/webm" });
      const rel = await api.saveAssetBytes(name, await toBase64(blob));
      if (rel !== target) retarget(s.editor, target, rel);
    } catch (e) {
      onError(`The recording was not saved: ${errorMessage(e)}`);
    } finally {
      state = { status: "idle" };
      media = null;
      emit();
    }
  };
  // The embed goes in first, so timestamps typed during the recording sit below it.
  const { $from } = editor.state.selection;
  const empty = $from.parent.type.name === "paragraph" && $from.parent.content.size === 0;
  const embed = { type: "paragraph", content: [{ type: "embed", attrs: { target, sub: null, alias: null } }] };
  editor
    .chain()
    .focus()
    .insertContent(empty ? [embed, { type: "paragraph" }] : [{ type: "paragraph" }, embed, { type: "paragraph" }])
    .run();
  state = { status: "recording", target, started: Date.now(), editor };
  media.start(1000);
  emit();
}

export function stopRecording(): void {
  if (state.status === "recording") media?.stop();
}

/** Point the embed of a recording at the path the vault stored it under. */
function retarget(editor: Editor, from: string, to: string) {
  if (editor.isDestroyed) return;
  const tr = editor.state.tr;
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === "embed" && n.attrs.target === from) tr.setNodeMarkup(pos, undefined, { ...n.attrs, target: to });
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

/** ⌘⏎ while recording: a new line that starts with the current time of the recording. */
export function insertStamp(editor: Editor): boolean {
  if (state.status !== "recording") return false;
  const text = `${formatStamp(recorder.elapsed())} `;
  const { $from } = editor.state.selection;
  const empty = $from.parent.isTextblock && $from.parent.content.size === 0;
  const chain = editor.chain().focus();
  if (!empty) {
    chain.setTextSelection($from.end());
    if (editor.isActive("listItem")) chain.splitListItem("listItem");
    else if (editor.isActive("taskItem")) chain.splitListItem("taskItem");
    else chain.splitBlock();
  }
  chain.insertContent(text).run();
  return true;
}

// ---------------------------------------------------------------------------
// Timestamps: highlighted when the page has a recording, a click seeks.

function stampDecorations(doc: PMNode): DecorationSet {
  if (!audioFor(doc, 0)) return DecorationSet.empty;
  const decos: Decoration[] = [];
  doc.descendants((n, pos) => {
    if (!n.isText || !n.text) return true;
    for (const m of n.text.matchAll(STAMP)) {
      const from = pos + (m.index ?? 0);
      decos.push(Decoration.inline(from, from + m[0].length, { class: "audio-stamp", "data-seconds": String(stampSeconds(m[1], m[2], m[3])), title: "Play the recording from here" }));
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

/** Play `target` from `seconds` (the embed's <audio> element in the page). */
export function seek(root: HTMLElement, target: string, seconds: number): boolean {
  const el = [...root.querySelectorAll<HTMLAudioElement>("audio[data-audio]")].find((a) => a.dataset.audio === target);
  if (!el) return false;
  el.currentTime = seconds;
  void el.play().catch(() => {});
  return true;
}

export const AudioNotes = Extension.create({
  name: "audioNotes",
  addKeyboardShortcuts() {
    return { "Mod-Enter": ({ editor }) => insertStamp(editor) };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("audioStamps"),
        state: {
          init: (_, s) => stampDecorations(s.doc),
          apply: (tr, old) => (tr.docChanged ? stampDecorations(tr.doc) : old),
        },
        props: {
          decorations(s) {
            return this.getState(s);
          },
          handleClick(view, pos, event) {
            const el = (event.target as HTMLElement).closest?.(".audio-stamp") as HTMLElement | null;
            if (!el) return false;
            const target = audioFor(view.state.doc, pos);
            return !!target && seek(view.dom as HTMLElement, target, Number(el.dataset.seconds));
          },
        },
      }),
    ];
  },
});
