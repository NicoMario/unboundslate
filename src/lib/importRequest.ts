// ⌘K "import trello" → the Import section on Agents, with that format chosen.
// The request survives the screen switch (the section may not be mounted yet).
import type { ImportFormat } from "./api";

let pending: { format: ImportFormat | null } | null = null;
const listeners = new Set<(format: ImportFormat | null) => void>();

export function requestImport(format: ImportFormat | null) {
  pending = { format };
  for (const l of listeners) l(format);
}

/** Take the request made before the section mounted, if any. */
export function takeImportRequest(): { format: ImportFormat | null } | null {
  const p = pending;
  pending = null;
  return p;
}

export function onImportRequest(l: (format: ImportFormat | null) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
