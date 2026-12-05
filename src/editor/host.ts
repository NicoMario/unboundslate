// The bridge between editor extensions and the app: node lookup, navigation
// and the embed cache. One mutable object per editor, kept in extension
// storage so node views and suggestion menus read the latest values.
import { Extension, type Editor } from "@tiptap/core";
import type { NodeSummary, Transclusion } from "../lib/api";
import type { Attachment } from "./files";

export interface EditorHost {
  nodes: NodeSummary[];
  vaultPath: string;
  /** Open a node, `Note#Heading` or asset path. */
  open: (reference: string) => void;
  /** Resolved embeds by `target#sub`. Cleared when the document reloads. */
  embeds: Map<string, Transclusion>;
  indexedTarget: (target: string) => string | undefined;
  resolve: (target: string) => NodeSummary | null;
  byId: (id: string) => NodeSummary | null;
  /** The page being edited (fold state, `/template` titles). */
  noteId: string | null;
  title: string;
  client: string | null;
  /** Fold keys of collapsed list items changed (persisted per note). */
  onFolds: (keys: string[]) => void;
  /** Fold keys of collapsed heading sections changed (`§ Heading`). */
  onHeadingFolds?: (keys: string[]) => void;
  /** Show an error to the user (recording, templates). */
  onError: (message: string) => void;
  /** Templates for `/template`, loaded on first use. */
  templates: NodeSummary[] | null;
  /** Files attached in this session by embed target: shown before the index has them. */
  attachments: Map<string, Attachment>;
  /** Files were attached (a toast). */
  onAttached?: (count: number) => void;
  /** Pointer entered (or left, `null`) a link or embed: the hover preview. */
  onHover?: (hover: LinkHover | null) => void;
}

/** A link under the pointer, for the hover preview. */
export interface LinkHover {
  /** `Note`, `Note#Heading`, `Note#^block`. */
  reference: string;
  rect: DOMRect;
  /** ⌘ held: show at once. */
  immediate: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

export function createHost(): EditorHost {
  const host: EditorHost = {
    nodes: [],
    vaultPath: "",
    open: () => {},
    embeds: new Map(),
    indexedTarget: () => undefined,
    // Same order as the Rust resolver: id → path → file name → stem → title.
    resolve: (target) => {
      const indexed = host.indexedTarget(target);
      if (indexed) return host.byId(indexed);
      const t = norm(target);
      if (!t) return null;
      return (
        host.nodes.find((n) => norm(n.id) === t) ??
        host.nodes.find((n) => {
          const p = norm(n.path);
          return p === t || p === `${t}.md` || p === `${t}.canvas.json`;
        }) ??
        host.nodes.find((n) => {
          const file = norm(n.path.split("/").pop() ?? "");
          return file === t || file.replace(/\.(md|canvas\.json)$/, "") === t;
        }) ??
        host.nodes.find((n) => norm(n.title) === t) ??
        null
      );
    },
    byId: (id) => host.nodes.find((n) => n.id === id) ?? null,
    noteId: null,
    title: "",
    client: null,
    onFolds: () => {},
    onError: () => {},
    templates: null,
    attachments: new Map(),
  };
  return host;
}

declare module "@tiptap/core" {
  interface Storage {
    slateHost: EditorHost;
  }
}

export const HostExtension = Extension.create<{ host: EditorHost }, EditorHost>({
  name: "slateHost",
  addOptions() {
    return { host: createHost() };
  },
  addStorage() {
    return this.options.host;
  },
});

export function hostOf(editor: Editor): EditorHost {
  return editor.storage.slateHost;
}
