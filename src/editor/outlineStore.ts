// The outline of the note being edited (headings and outgoing links), for
// the Outline column of the Knowledge screen. The editor publishes; the
// column subscribes (useSyncExternalStore). Computed off the typing path:
// after opening (next idle moment) and 250 ms after the last change.
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";

export interface OutlineHeading {
  level: number;
  text: string;
  /** Document position before the heading node. */
  pos: number;
}

export interface OutlineLink {
  target: string;
  sub: string | null;
  embed: boolean;
}

export interface OutlineState {
  noteId: string | null;
  headings: OutlineHeading[];
  links: OutlineLink[];
  /** Index into `headings` of the section in view, -1 before the first. */
  active: number;
  jump: (pos: number) => void;
}

let state: OutlineState = { noteId: null, headings: [], links: [], active: -1, jump: () => {} };
const listeners = new Set<() => void>();

export const outlineStore = {
  get: () => state,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  set: (patch: Partial<OutlineState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
};

/** Headings (all levels, also inside callouts and columns) and wikilinks / embeds in document order. */
export function collectOutline(doc: PMNode): { headings: OutlineHeading[]; links: OutlineLink[] } {
  const headings: OutlineHeading[] = [];
  const links: OutlineLink[] = [];
  const seen = new Set<string>();
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      headings.push({ level: Number(node.attrs.level) || 1, text: node.textContent.trim(), pos });
      // Links inside headings still count.
    }
    if (node.type.name === "wikiLink" || node.type.name === "embed") {
      const target = String(node.attrs.target ?? "");
      const key = `${node.type.name}|${target.toLowerCase()}|${node.attrs.sub ?? ""}`;
      if (target && !seen.has(key)) {
        seen.add(key);
        links.push({ target, sub: (node.attrs.sub as string | null) ?? null, embed: node.type.name === "embed" });
      }
      return false;
    }
    // Code and math hold no headings or links.
    return !node.type.spec.code && node.type.name !== "mathBlock" && node.type.name !== "rawBlock";
  });
  return { headings, links };
}

/** Which heading's section is at the top of `scroller`. */
export function activeHeading(editor: Editor, headings: OutlineHeading[], scroller: HTMLElement | null): number {
  if (!headings.length || editor.isDestroyed) return -1;
  const top = (scroller?.getBoundingClientRect().top ?? 0) + 96;
  let active = -1;
  for (let i = 0; i < headings.length; i++) {
    const dom = editor.view.nodeDOM(headings[i].pos) as HTMLElement | null;
    const y = dom?.getBoundingClientRect?.().top;
    if (y === undefined) continue;
    if (y <= top) active = i;
    else break;
  }
  return active;
}

/** The nearest scrolling ancestor of the editor. */
export function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll") return p;
  }
  return null;
}
