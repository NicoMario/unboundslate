import { create } from "zustand";
import {
  api,
  errorMessage,
  type AppInfo,
  type ClientInfo,
  type NodeDocument,
  type NodeSummary,
  type SearchMode,
} from "./api";

export type Section = "all" | "notes" | "tasks" | "canvases" | "assets";
export type Theme = "dark" | "light";
export type Panel = "node" | "agents";

interface SlateState {
  info: AppInfo | null;
  clients: ClientInfo[];
  /** `null` = all clients. */
  client: string | null;
  section: Section;
  query: string;
  searchMode: SearchMode;
  nodes: NodeSummary[];
  selectedId: string | null;
  doc: NodeDocument | null;
  panel: Panel;
  theme: Theme;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  error: string | null;

  boot: () => Promise<void>;
  refresh: () => Promise<void>;
  loadNodes: () => Promise<void>;
  select: (reference: string) => Promise<void>;
  setClient: (client: string | null) => void;
  setSection: (section: Section) => void;
  setQuery: (query: string) => void;
  setSearchMode: (mode: SearchMode) => void;
  setPanel: (panel: Panel) => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  toggleInspector: () => void;
  setError: (error: string | null) => void;
}

const sectionFilter: Record<Section, { kind?: string; types?: string[]; excludeTypes?: string[] }> = {
  all: {},
  notes: { kind: "markdown", excludeTypes: ["task", "story", "epic"] },
  tasks: { kind: "markdown", types: ["task", "story", "epic"] },
  canvases: { kind: "canvas" },
  assets: { kind: "asset" },
};

const initialTheme = (localStorage.getItem("us-theme") as Theme | null) ?? "dark";
document.documentElement.dataset.theme = initialTheme;

export const useSlate = create<SlateState>((set, get) => ({
  info: null,
  clients: [],
  client: null,
  section: "all",
  query: "",
  searchMode: "hybrid",
  nodes: [],
  selectedId: null,
  doc: null,
  panel: "node",
  theme: initialTheme,
  sidebarOpen: true,
  inspectorOpen: true,
  error: null,

  boot: async () => {
    await get().refresh();
    const first = get().nodes.find((n) => n.title.startsWith("Welcome")) ?? get().nodes[0];
    if (first && !get().selectedId) await get().select(first.id);
  },

  refresh: async () => {
    try {
      const [info, clients] = await Promise.all([api.appInfo(), api.listClients()]);
      set({ info, clients });
      await get().loadNodes();
      const id = get().selectedId;
      if (id) {
        try {
          set({ doc: await api.getNode(id) });
        } catch {
          set({ selectedId: null, doc: null });
        }
      }
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  loadNodes: async () => {
    const { client, section, query, searchMode } = get();
    const f = sectionFilter[section];
    const filter = { client, kind: f.kind ?? null, limit: query ? 100 : 2000 };
    try {
      const raw = query.trim() ? await api.search(query, filter, searchMode) : await api.listNodes(filter);
      const nodes = raw.filter(
        (n) =>
          (!f.types || f.types.includes(n.node_type)) &&
          (!f.excludeTypes || !f.excludeTypes.includes(n.node_type)),
      );
      set({ nodes });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  select: async (reference) => {
    try {
      const doc = await api.getNode(reference);
      set({ doc, selectedId: doc.context.node.id, panel: "node" });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  setClient: (client) => {
    set({ client });
    void get().loadNodes();
  },
  setSection: (section) => {
    set({ section });
    void get().loadNodes();
  },
  setQuery: (query) => {
    set({ query });
    void get().loadNodes();
  },
  setSearchMode: (searchMode) => {
    set({ searchMode });
    void get().loadNodes();
  },
  setPanel: (panel) => set({ panel }),
  toggleTheme: () => {
    const theme: Theme = get().theme === "dark" ? "light" : "dark";
    localStorage.setItem("us-theme", theme);
    document.documentElement.dataset.theme = theme;
    set({ theme });
  },
  toggleSidebar: () => set({ sidebarOpen: !get().sidebarOpen }),
  toggleInspector: () => set({ inspectorOpen: !get().inspectorOpen }),
  setError: (error) => set({ error }),
}));
