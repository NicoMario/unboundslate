// Commands of the editor workstream (src-tauri/src/app_editor.rs): files
// dropped or pasted into a note, daily notes. Kept out of lib/api.ts, which
// every workstream edits.
import { invoke } from "@tauri-apps/api/core";

export interface Attachment {
  /** Vault-relative path (`assets/shot.png`). */
  path: string;
  /** image, pdf, audio, video or file (stored, not indexed). */
  kind: string;
  indexed: boolean;
}

export interface DailyConfig {
  folder: string;
  /** Moment.js pattern of the file name. */
  format: string;
  /** Template name or path, empty for none. */
  template: string;
  /** app, obsidian (read from .obsidian/daily-notes.json) or default. */
  source?: string;
}

export interface DailyNote {
  date: string;
  path: string;
  exists: boolean;
  created: boolean;
  id: string | null;
  prev: string | null;
  next: string | null;
}

export const editorFiles = {
  saveAttachment: (name: string, data: string) => invoke<Attachment>("save_attachment", { name, data }),
  importAttachment: (path: string) => invoke<Attachment>("import_attachment", { path }),
  revealAttachment: (path: string) => invoke<void>("reveal_attachment", { path }),
  dailyConfig: () => invoke<DailyConfig>("daily_config"),
  saveDailyConfig: (config: DailyConfig) => invoke<DailyConfig>("save_daily_config", { config }),
  dailyNote: (date: string | null, create: boolean) => invoke<DailyNote>("daily_note", { date, create }),
  dailyOf: (path: string) => invoke<DailyNote | null>("daily_of", { path }),
};

export async function fileToBase64(f: Blob): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A name for pasted data without one (`Pasted image 20261126093012.png`, as Obsidian). */
export function pastedName(file: File, now = new Date()): string {
  if (file.name && file.name !== "image.png" && file.name !== "blob") return file.name;
  const ext = (file.type.split("/")[1] ?? "png").replace("jpeg", "jpg").replace(/\+.*$/, "") || "png";
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `Pasted image ${stamp}.${ext}`;
}

/** `400` or `400x300` in an embed's alias: the display size (Obsidian). */
export function sizeOf(alias: string | null | undefined): { width: number; height: number | null } | null {
  const m = /^\s*(\d{1,5})(?:\s*x\s*(\d{1,5}))?\s*$/.exec(alias ?? "");
  return m ? { width: Number(m[1]), height: m[2] ? Number(m[2]) : null } : null;
}


/** The common Moment tokens for the settings preview (the Rust side formats the real name). */
export function formatExample(format: string, d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const map: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    YY: String(d.getFullYear()).slice(2),
    MMMM: months[d.getMonth()],
    MMM: months[d.getMonth()].slice(0, 3),
    MM: p(d.getMonth() + 1),
    M: String(d.getMonth() + 1),
    DD: p(d.getDate()),
    D: String(d.getDate()),
    dddd: days[d.getDay()],
    ddd: days[d.getDay()].slice(0, 3),
  };
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd/g, (t, lit?: string) => (lit !== undefined ? lit : map[t] ?? t));
}
