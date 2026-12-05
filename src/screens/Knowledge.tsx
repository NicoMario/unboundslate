// Knowledge: the document. Tree of notes on the left, the page in reading
// type (Newsreader) in the middle, its links on the right.
import { PendingChanges } from "../components/PendingChanges";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, type NodeSummary } from "../lib/api";
import { cleanTitle, linkLabel, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { pageUrl } from "../lib/pageLinks";
import { applySourceInput } from "../editor/fidelity";
import { HybridEditor, type SaveState } from "../editor/HybridEditor";
import { useAnnotationLayer } from "../pdf/useAnnotationLayer";
import { AnnotationList } from "../pdf/AnnotationList";
import { Empty, PrimaryButton, Tabs, TextAction } from "../components/ui";
import { DatabaseView } from "../database/DatabaseView";
import { PageProperties, type RowContext } from "../components/PageProperties";
import { DocCanvas } from "../board/DocCanvas";
import { PageTree } from "../components/PageTree"; // --- conventions/ux ---
import { DailyNav } from "../editor/daily"; // --- editor ---
import { FileCard } from "../editor/media";
import { followAttachmentLink } from "../lib/pageLinks";
import { EncodingPreview, SplitPane, TabRow } from "../editor/Panes"; // --- editor ---
import { closeAt, loadTabs, tabs, tabsStore, useTabs } from "../editor/tabs"; // --- editor ---
// --- history --- page panels (history, comments, tools) and the history view
import { NoteHeaderActions, NoteRail, NoteSession } from "../notepanel/NoteRail";
import { usePanel } from "../notepanel/store";
import { HistoryMain } from "../history/HistoryPanel";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

const TASK_TYPES = ["task", "story", "epic"];

function folderOf(path: string): string {
  const parts = path.split("/");
  parts.pop();
  return parts.join("/");
}

// The graph is canvas + physics: load it only when it is opened.
const GraphView = lazy(() => import("../graph/GraphView").then((m) => ({ default: m.GraphView })));

type View = "pages" | "notebooks" | "graph";

export function Knowledge() {
  const { nodes, doc, openDoc, recent, checkboxSource } = useSlate();
  const docs = useMemo(() => nodes.filter((n) => n.kind !== "canvas" && !TASK_TYPES.includes(n.node_type)), [nodes]);
  const [view, setView] = useState<View>(() => checkboxSource ? "pages" : (localStorage.getItem("us-knowledge-view") as View | null) ?? "pages");
  const switchView = (v: View) => {
    localStorage.setItem("us-knowledge-view", v);
    setView(v);
  };

  useEffect(() => {
    if (doc || !docs.length) return;
    // --- conventions/ux --- the last page, else the vault's dashboard, else the first page
    const byId = new Map(docs.map((n) => [n.id, n]));
    const first =
      recent.map((id) => byId.get(id)).find(Boolean) ??
      docs.find((n) => n.node_type === "dashboard" && !n.path.includes("/")) ??
      docs.find((n) => /^(00 )?dashboard$|^home$|^start$|^index$/i.test(n.title) && !n.path.includes("/")) ??
      docs.find((n) => n.title.startsWith("Welcome")) ??
      docs[0];
    void openDoc(first.id);
  }, [doc, docs, openDoc, recent]);

  useEffect(() => {
    if (checkboxSource) usePanel.getState().setPanel("links");
  }, [checkboxSource]);
  const current = doc?.context.node.id;
  const [wide, setWide] = useState(false);
  const isDb = doc?.context.node.node_type === "database" || wide;
  const panel = usePanel((s) => s.panel); // --- history --- a chosen panel shows at every width
  const railAlways = panel !== "links";

  // --- editor --- tabs and split view, remembered per vault (src/editor/tabs.ts)
  const vaultPath = useSlate((s) => s.info?.vault_path ?? "");
  useEffect(() => loadTabs(vaultPath), [vaultPath]);
  const t = useTabs();
  const docTitle = doc?.context.node.title;
  useEffect(() => {
    if (current) tabs.showing(current, docTitle);
  }, [current, docTitle]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useSlate.getState();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || s.commandOpen || s.switcherOpen) return;
      const id = s.doc?.context.node.id ?? null;
      if (e.code === "KeyT" && !e.shiftKey) {
        e.preventDefault();
        if (!id) return;
        tabs.newTab(id); // shows the current note until a page is picked
        s.openSwitcher();
      } else if (e.code === "KeyW" && !e.shiftKey) {
        // In the desktop app the menu delivers ⌘W (tabs.ts onCloseTabMenu); this is the browser preview.
        if (tabsStore.get().tabs.length > 1) {
          e.preventDefault();
          closeAt();
        }
      } else if (e.shiftKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
        e.preventDefault();
        tabs.cycle(e.code === "BracketLeft" ? -1 : 1);
        const st = tabsStore.get();
        if (st.tabs[st.active]) void s.openDoc(st.tabs[st.active]);
      } else if (e.code === "Backslash" || e.key === "\\") {
        e.preventDefault();
        tabs.setSplit(tabsStore.get().split ? null : id, s.doc?.context.node.title);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const pdfOpen = !!doc && isPdf(doc.context.node);
  const split = view !== "graph" && !pdfOpen && t.split ? t.split : null;

  return (
    // --- conventions/ux --- the links rail only from 1280 px, so the page keeps its width
    <div
      className={`grid min-h-0 flex-1 ${
        split // --- editor --- two notes side by side
          ? "grid-cols-[240px_minmax(0,1fr)_minmax(0,1fr)] min-[1440px]:grid-cols-[280px_minmax(0,1fr)_minmax(0,1fr)]"
          : view === "graph" || isDb
          ? "grid-cols-[240px_minmax(0,1fr)] min-[1440px]:grid-cols-[280px_minmax(0,1fr)]"
          : railAlways // --- history ---
            ? "grid-cols-[220px_minmax(0,1fr)_300px] min-[1280px]:grid-cols-[264px_minmax(0,1fr)_320px] min-[1440px]:grid-cols-[280px_minmax(0,1fr)_340px]"
            : "grid-cols-[240px_minmax(0,1fr)] min-[1280px]:grid-cols-[264px_minmax(0,1fr)_300px] min-[1440px]:grid-cols-[280px_minmax(0,1fr)_320px]"
      }`}
    >
      <Tree docs={docs} view={view} onView={switchView} />
      {view === "graph" ? (
        <Suspense fallback={null}>
          <GraphView
            centerId={current ?? null}
            onOpen={(id) => {
              switchView("pages");
              void openDoc(id);
            }}
          />
        </Suspense>
      ) : doc && isPdf(doc.context.node) ? (
        <PdfDocument key={doc.context.node.id} />
      ) : (
        <>
          {/* --- history --- the History panel shows the diff in place of the page */}
          {doc && panel === "history" && !isDb ? (
            <HistoryMain key={doc.context.node.id} noteId={doc.context.node.id} path={doc.context.node.path} title={doc.context.node.title} current={doc.raw} onClose={() => usePanel.getState().setPanel("links")} />
          ) : doc ? (
            <Document key={doc.context.node.id} onWide={setWide} compact={!!split} />
          ) : (
            <main className="px-12 py-10"><Empty>No documents in this scope.</Empty></main>
          )}
          {split && <SplitPane id={split} /> /* --- editor --- */}
          {!isDb && !split && (
            <div className={`${railAlways ? "flex" : "hidden min-[1280px]:flex"} min-h-0 flex-col`}>
              <NoteRail links={<Links />} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Tree({ docs, view, onView }: { docs: NodeSummary[]; view: View; onView: (v: View) => void }) {
  const { openDoc, scope, refresh, setError } = useSlate();
  const [naming, setNaming] = useState<string | null>(null);
  const [kind, setKind] = useState<"database" | "page" | { template: string }>("page");
  const [templates, setTemplates] = useState<NodeSummary[] | null>(null);
  const create = async (title: string) => {
    try {
      const n =
        kind === "database"
          ? await api.createDatabase(title, null, scope)
          : kind === "page"
            ? await api.createNote(title, scope ? `clients/${scope.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : "notes")
            : await api.createFromTemplate(kind.template, title, scope);
      await refresh();
      await openDoc(n.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <nav aria-label="Documents" className="flex min-h-0 flex-col border-r border-line py-8 pr-5 pl-8 min-[1440px]:pl-12">
      <div role="tablist" aria-label="Knowledge view" className="mb-6 flex gap-5">
        {(["pages", "notebooks", "graph"] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => onView(v)}
            className={`transition-colors duration-150 ${view === v ? "text-bone" : "text-steel hover:text-bone"}`}
          >
            {v === "pages" ? "Pages" : v === "notebooks" ? "Notebooks" : "Graph"}
          </button>
        ))}
      </div>
      {view === "notebooks" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Notebooks docs={docs} />
        </div>
      ) : (
        <PageTree docs={docs} />
      )}
      <div className="mt-4 shrink-0 border-t border-line pt-3">
        {naming === null ? (
          <span className="flex flex-wrap items-start gap-x-5 gap-y-1 text-[13px]">
            <TextAction
              muted
              onClick={() => {
                setKind("database");
                setNaming("");
              }}
            >
              New database
            </TextAction>
            <TextAction muted onClick={() => (templates ? setTemplates(null) : void api.listTemplates().then(setTemplates).catch((e) => setError(errorMessage(e))))}>
              From template {templates ? "▾" : "▸"}
            </TextAction>
            {templates?.map((t) => (
              <TextAction
                key={t.id}
                muted
                className="pl-3.5"
                onClick={() => {
                  setKind({ template: t.id });
                  setNaming("");
                  setTemplates(null);
                }}
              >
                {t.title}
              </TextAction>
            ))}
            {templates?.length === 0 && <span className="pl-3.5 text-[13px] text-steel">No templates. A note with type: template is one.</span>}
          </span>
        ) : (
          <input
            autoFocus
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (naming.trim() || typeof kind === "object")) {
                void create(naming.trim());
                setNaming(null);
              }
              if (e.key === "Escape") setNaming(null);
            }}
            onBlur={() => setNaming(null)}
            placeholder={kind === "database" ? "Database name, ⏎" : kind === "page" ? "Page title, ⏎" : "Title (empty: the template's), ⏎"}
            aria-label="Title"
            className="selectable w-full border-b border-signal bg-transparent py-1 text-bone outline-none placeholder:text-steel"
          />
        )}
      </div>
    </nav>
  );
}

const NOTEBOOKS_OPEN = "us-notebooks-closed";

/**
 * OneNote navigation over the folder tree: top-level folders are notebooks,
 * the folders below them sections, the notes pages. Drag a page onto a
 * section (or notebook) to move the file there; links by path are rewritten.
 */
function Notebooks({ docs }: { docs: NodeSummary[] }) {
  const { doc, openDoc, refresh, setError, pushUndo } = useSlate();
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(NOTEBOOKS_OPEN) ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const [over, setOver] = useState<string | null>(null);
  const books = useMemo(() => {
    const m = new Map<string, Map<string, NodeSummary[]>>();
    for (const n of docs) {
      if (n.kind !== "markdown") continue;
      const parts = n.path.split("/");
      parts.pop();
      const book = parts[0] ?? "";
      const section = parts.slice(1).join("/");
      const sections = m.get(book) ?? new Map<string, NodeSummary[]>();
      sections.set(section, [...(sections.get(section) ?? []), n]);
      m.set(book, sections);
    }
    return [...m.entries()]
      .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
      .map(([book, sections]) => ({ book, sections: [...sections.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b))) }));
  }, [docs]);
  const toggle = (book: string) => {
    const next = closed.includes(book) ? closed.filter((b) => b !== book) : [...closed, book];
    setClosed(next);
    try {
      localStorage.setItem(NOTEBOOKS_OPEN, JSON.stringify(next));
    } catch {
      /* per-viewer convenience only */
    }
  };
  const move = async (id: string, folder: string) => {
    const page = docs.find((n) => n.id === id);
    if (!page || folderOf(page.path) === folder) return;
    try {
      const r = await api.moveNote(id, folder);
      await refresh();
      const back = folderOf(r.from);
      pushUndo(
        { label: `Move ${page.title}`, undo: async () => void (await api.moveNote(id, back)) },
        `Moved ${cleanTitle(page.title)} to ${folder || "the vault root"}${r.updated.length ? ` · ${r.updated.length} links updated` : ""}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const drop = (folder: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("application/x-us-page")) return;
      e.preventDefault();
      setOver(folder);
    },
    onDragLeave: () => setOver((o) => (o === folder ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(null);
      const id = e.dataTransfer.getData("application/x-us-page");
      if (id) void move(id, folder);
    },
  });
  const current = doc?.context.node.id;
  return (
    <div className="flex flex-col">
      {books.map(({ book, sections }, i) => {
        const open = !closed.includes(book);
        const count = sections.reduce((a, [, p]) => a + p.length, 0);
        return (
          <div key={book || "root"} className={`flex flex-col ${i ? "mt-3 border-t border-line pt-3" : ""}`}>
            <button
              type="button"
              onClick={() => toggle(book)}
              aria-expanded={open}
              {...drop(book)}
              className={`flex items-baseline justify-between gap-3 py-1 text-left text-[17px] font-light tracking-[-0.01em] ${over === book ? "bg-graphite text-bone" : "text-bone"}`}
            >
              <span className="truncate">{book || "Loose pages"}</span>
              <span className="shrink-0 font-mono text-[11px] text-dim">{count}</span>
            </button>
            {open &&
              sections.map(([section, pages]) => {
                const folder = section ? `${book}/${section}` : book;
                return (
                  <div key={section || "_"} className="flex flex-col">
                    {(section || sections.length > 1) && (
                      <span
                        {...drop(folder)}
                        className={`flex items-baseline justify-between gap-3 py-1 pl-3.5 text-[13px] ${over === folder ? "bg-graphite text-bone" : "text-steel"}`}
                        title={folder}
                      >
                        <span className="truncate">{section ? section.split("/").join(" › ") : "Pages"}</span>
                        <span className="shrink-0 font-mono text-[11px] text-dim">{pages.length}</span>
                      </span>
                    )}
                    {[...pages]
                      .sort((a, b) => a.title.localeCompare(b.title))
                      .map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData("application/x-us-page", n.id);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onClick={() => void openDoc(n.id)}
                          aria-current={n.id === current ? "page" : undefined}
                          title={`${n.path} · drag onto a section to move it`}
                          className={`truncate py-1 pl-7 text-left transition-colors duration-150 hover:text-bone ${n.id === current ? "text-bone" : "text-steel"}`}
                        >
                          {cleanTitle(n.title)}
                        </button>
                      ))}
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}

// pdf.js is about 1 MB: load it only when a PDF is opened.
const PdfViewer = lazy(() => import("../pdf/PdfViewer").then((m) => ({ default: m.PdfViewer })));

const isPdf = (n: NodeSummary) => n.kind === "asset" && n.node_type === "pdf";

/** A PDF: the viewer with its annotation layer, and the annotations on the right. */
function PdfDocument() {
  const { doc, openDoc } = useSlate();
  const node = doc!.context.node;
  const { layer, selected, setSelected, save } = useAnnotationLayer(node);
  const meta = ["pdf", node.client, node.project].filter(Boolean);
  return (
    <>
      <main className="flex min-h-0 min-w-0 flex-col">
        <div className="flex flex-col gap-2 px-14 pt-10 pb-6">
          <span className="text-steel">{meta.join(" · ")}</span>
          <h1 className="m-0 text-[40px] leading-tight font-light tracking-[-0.035em]">{cleanTitle(node.title)}</h1>
        </div>
        <Suspense fallback={<p className="px-14 text-steel">Opening…</p>}>
          <PdfViewer asset={node} layer={layer} selected={selected} onSelect={setSelected} onChange={save} />
        </Suspense>
      </main>
      <AnnotationList doc={doc!} layer={layer} selected={selected} onSelect={setSelected} onChange={save} onOpen={(r) => void openDoc(r)} />
    </>
  );
}

type Mode = "page" | "source" | "database" | "canvas";

const SAVE_LABEL: Record<SaveState, string> = { saved: "Saved", dirty: "Edited", saving: "Saving", error: "Not saved" };

/** True when the body opens with `# <title>`: the editor's first heading is then the page title. */
function startsWithTitle(body: string, title: string): boolean {
  const m = /^\s*#\s+(.+)\n?/.exec(body);
  return !!m && m[1].trim().toLowerCase() === title.trim().toLowerCase();
}

function Document({ onWide, compact = false }: { onWide: (wide: boolean) => void; compact?: boolean }) {
  const { doc, checkboxSource, nodes, info, openDoc, openCanvas, refresh, setError, notify } = useSlate();
  const [mode, setMode] = useState<Mode>(checkboxSource ? "source" : doc?.context.node.node_type === "database" ? "database" : "page");
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const input = sourceInput.current;
    if (!input || !checkboxSource || !doc || checkboxSource.note_id !== doc.context.node.id) return;
    const body = doc.context.body.replace(/\r\n?/g, "\n");
    const lines = body.split("\n");
    const index = checkboxSource.line - 1;
    const line = lines[index];
    input.focus();
    if (!input.value.endsWith(body) || !line?.trimEnd().endsWith(checkboxSource.text)) return;
    const start = input.value.length - body.length + lines.slice(0, index).reduce((n, s) => n + s.length + 1, 0);
    input.setSelectionRange(start, start + line.length);
  }, [checkboxSource, doc?.context.node.id]);
  const [showProps, setShowProps] = useState<boolean | null>(null);
  const [row, setRow] = useState<RowContext | null>(null);
  const rowKey = `${doc?.context.node.id}|${doc?.raw?.length ?? 0}|${doc?.raw?.slice(0, 400) ?? ""}`;
  useEffect(() => {
    const id = doc?.context.node.id;
    if (!id || doc?.raw === null) return;
    let live = true;
    api
      .databaseRow(id)
      .then((r) => live && setRow(r))
      .catch(() => live && setRow(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowKey]);
  // A database row opens with its properties; other pages keep them folded.
  const propsOpen = showProps ?? !!row;
  useEffect(() => {
    onWide(mode === "canvas");
    return () => onWide(false);
  }, [mode, onWide]);
  const [draft, setDraft] = useState(doc?.raw ?? "");
  /** --- data safety --- the text the source draft started from. */
  const [draftBase, setDraftBase] = useState(doc?.raw ?? "");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [allNodes, setAllNodes] = useState<NodeSummary[]>(nodes);

  useEffect(() => {
    if (dirty) return;
    setDraft(doc?.raw ?? "");
    setDraftBase(doc?.raw ?? "");
  }, [doc?.raw, dirty]);

  // Link autocomplete spans the whole vault, not only the current client scope.
  useEffect(() => {
    let live = true;
    api
      .listAllNodes() // --- performance --- no 10,000 cap
      .then((n) => live && setAllNodes(n))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [nodes]);

  if (!doc) return null;
  const { context } = doc;
  const node = context.node;
  const isMarkdown = doc.raw !== null;
  const sourceVault = doc.vault_path;
  if (doc.encoding_read_only) return <main className="flex min-w-0 flex-col gap-6 overflow-auto px-10 py-8">
    <TabRow /><h1>{cleanTitle(node.title)}</h1><EncodingPreview raw={doc.raw} />
  </main>;

  async function saveSource() {
    setSaving(true);
    try {
      const r = await api.saveNodeRaw(node.path, draft, draftBase, sourceVault);
      useSlate.setState(state => state.doc?.context.node.id === node.id && state.doc.vault_path === sourceVault
        ? { doc: { ...state.doc, raw: r.raw } } : {});
      setDraft(r.raw);
      setDraftBase(r.raw);
      setDirty(false);
      if (r.conflict_copy) conflictNotice(r.conflict_copy);
      else notify(r.merged ? `Saved ${node.path} (merged with a change made meanwhile)` : `Saved ${node.path}`);
      return true;
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  /** Doc → Canvas: the board mirroring this note (created on first use). */
  async function openAsCanvas() {
    try {
      const b = await api.docBoard(node.id);
      await refresh();
      openCanvas(b.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  // --- data safety ---
  function conflictNotice(copy: string) {
    setError(`${cleanTitle(node.title)} was changed elsewhere at the same place you edited. The version on disk is shown; yours is saved as ${copy}.`);
    void refresh();
  }

  async function saveFromEditor(raw: string, base: string) {
    try {
      const r = await api.saveNodeRaw(node.path, raw, base, sourceVault);
      if (r.conflict_copy) conflictNotice(r.conflict_copy);
      return r;
    } catch (e) {
      setError(errorMessage(e));
      throw e;
    }
  }

  const meta = [node.node_type, node.client, node.project, node.status ? statusLabel(node.status) : null].filter(Boolean);
  const titleInBody = isMarkdown && mode === "page" && startsWithTitle(context.body, node.title);

  return (
    <main data-pending-save={dirty || saving || saveState !== "saved"} className="flex min-w-0 flex-col overflow-y-auto">
      <TabRow /> {/* --- editor --- */}
      <NoteSession noteId={node.id} path={node.path} raw={doc.raw} /> {/* --- history --- */}
      <div className={`flex flex-col gap-6 pt-10 ${compact ? "px-10" : "px-14"}`}>
        <div className="flex items-start justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-steel">{meta.join(" · ")}</span>
            {/* --- data safety --- */}
            {context.secrets_warning && (
              <span role="note" className="text-amber text-[13px]" data-testid="secrets-warning">
                {context.secrets_warning}
              </span>
            )}
            {!titleInBody && <h1 className="m-0 text-[40px] leading-tight font-light tracking-[-0.035em]">{cleanTitle(node.title)}</h1>}
            {isMarkdown && <DailyNav path={node.path} /> /* --- editor --- */}
          </div>
          {mode === "source" ? (
            <PrimaryButton onClick={() => void saveSource()} disabled={!dirty || saving} className="mt-6 h-10 shrink-0 px-5 text-[14px]">
              {saving ? "Saving" : "Save"} <span className="ml-2 font-mono text-[12px]">{kbd("⌘S")}</span>
            </PrimaryButton>
          ) : (
            isMarkdown && (
              <span className="flex shrink-0 items-baseline gap-6">
                <NoteHeaderActions /> {/* --- history --- */}
                {info && <TextAction muted onClick={() => {
                  void navigator.clipboard.writeText(pageUrl(info.vault_name, node.path))
                    .then(() => notify("Page link copied")).catch(e => setError(errorMessage(e)));
                }}>Copy page link</TextAction>}
                <TextAction muted onClick={() => void openAsCanvas()} title="Open the board of this page on the Canvas screen">
                  Open board
                </TextAction>
                <span className={`font-mono text-[12px] ${saveState === "error" ? "text-amber" : "text-dim"}`} aria-live="polite">
                  {SAVE_LABEL[saveState]}
                </span>
              </span>
            )
          )}
        </div>
        {isMarkdown && (
          <Tabs
            label="Mode"
            value={mode}
            onChange={(m) => {
              if (saving) return;
              if (dirty) void saveSource().then(saved => { if (saved) setMode(m); });
              else setMode(m);
            }}
            options={[
              ...(node.node_type === "database" ? [{ id: "database" as Mode, label: "Database" }] : []),
              { id: "page", label: node.node_type === "database" ? "Description" : "Page" },
              ...(node.node_type !== "database" && node.node_type !== "template" ? [{ id: "canvas" as Mode, label: "Canvas" }] : []),
              { id: "source", label: "Markdown" },
            ]}
          />
        )}
      </div>

      <div className={`flex-1 pb-16 ${compact ? "px-10" : "px-14"} ${titleInBody ? "pt-6" : "pt-8"}`}>
        <PendingChanges target={node.path} />
        {mode === "page" && isMarkdown && (
          <div className="mb-8 flex flex-col gap-2">
            <TextAction muted className="self-start text-[13px]" onClick={() => setShowProps(!propsOpen)} aria-expanded={propsOpen}>
              {propsOpen ? "▾" : "▸"} Properties{row ? ` · ${row.database.title}` : ""}
            </TextAction>
            {propsOpen && <PageProperties node={node} frontmatter={context.frontmatter} row={row} onRowChanged={() => void api.databaseRow(node.id).then(setRow).catch(() => {})} />}
          </div>
        )}
        {mode === "database" ? (
          <DatabaseView database={node.id} />
        ) : mode === "canvas" ? (
          <Suspense fallback={<p className="text-steel">Loading the board…</p>}>
            <DocCanvas noteId={node.id} />
          </Suspense>
        ) : mode === "source" && isMarkdown ? (
          <textarea
            ref={sourceInput}
            value={draft}
            readOnly={saving}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setDraft(previous => applySourceInput(previous, value));
              setDirty(true);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "s") {
                e.preventDefault();
                void saveSource();
              }
            }}
            spellCheck={false}
            aria-label="Markdown source"
            className="selectable h-full min-h-[480px] w-full max-w-[860px] resize-none bg-transparent font-mono text-[13px] leading-relaxed text-soft outline-none focus-visible:outline-none"
          />
        ) : isMarkdown ? (
          <div className={titleInBody ? "title-in-body" : undefined} onClickCapture={e => followAttachmentLink(e, doc, r => void openDoc(r))}>
            <HybridEditor
              raw={doc.raw ?? ""}
              nodes={allNodes}
              context={doc.context}
              vaultPath={info?.vault_path ?? ""}
              onOpen={(r) => void openDoc(r)}
              onSave={saveFromEditor}
              onState={setSaveState}
              noteId={node.id}
              title={node.title}
              client={node.client}
              onError={setError}
            />
          </div>
        ) : node.kind === "asset" && node.node_type === "file" ? (
          <div className="selectable space-y-4">
            <FileCard path={node.path} onError={setError} />
            {context.body && <pre className="whitespace-pre-wrap break-words font-mono text-sm">{context.body}</pre>}
          </div>
        ) : (
          <div className="prose-slate selectable">
            <p className="font-sans text-[14px] text-steel">Extracted text, searchable by agents.</p>
            <pre className="whitespace-pre-wrap">{context.body || "No text layer."}</pre>
          </div>
        )}
        <p className="mt-12 font-mono text-[12px] text-dim">{node.path}</p>
      </div>
    </main>
  );
}

function Links() {
  const { doc, openDoc, setError, pushUndo } = useSlate();
  // --- performance --- "Related by meaning" is a semantic search: loaded after the note opens.
  const docId = doc?.context.node.id;
  const [related, setRelated] = useState<{ id: string; nodes: NodeSummary[] } | null>(null);
  useEffect(() => {
    if (!docId) return;
    let live = true;
    api
      .relatedNodes(docId)
      .then((nodes) => live && setRelated({ id: docId, nodes }))
      .catch(() => live && setRelated({ id: docId, nodes: [] }));
    return () => {
      live = false;
    };
  }, [docId]);
  if (!doc) return <aside className="border-l border-line" />;
  const c = doc.context;
  const relatedNodes = related && related.id === docId ? related.nodes : (c.related ?? []);
  const sections: { title: string; rows: { key: string; label: string; ref: string; meta: string; linkable?: boolean }[] }[] = [
    {
      title: "Backlinks",
      rows: c.backlinks.map((l, i) => ({ key: `b${i}`, label: l.source_title, ref: l.source_id, meta: l.kind === "embed" ? "embeds this" : "" })),
    },
    {
      title: "Links",
      rows: c.outgoing.map((l, i) => ({
        key: `o${i}`,
        label: l.target_title ?? l.target,
        ref: l.target_id ?? l.target,
        meta: l.target_id ? linkLabel(l.kind) : "unresolved",
      })),
    },
    {
      title: "Unlinked mentions",
      rows: c.unlinked_mentions.map((n) => ({ key: `u${n.id}`, label: n.title, ref: n.id, meta: n.node_type, linkable: n.kind === "markdown" })),
    },
    {
      title: "Related by meaning",
      rows: relatedNodes.map((n) => ({ key: `r${n.id}`, label: n.title, ref: n.id, meta: n.node_type })),
    },
  ];
  return (
    <aside aria-label="Links" className="flex min-h-0 flex-col gap-8 overflow-y-auto border-l border-line py-10 pr-12 pl-8">
      {sections.map((s) => (
        <div key={s.title} className="flex flex-col">
          <span className="flex justify-between pb-2 text-steel">
            {s.title} <span className="font-mono text-[12px]">{s.rows.length}</span>
          </span>
          {s.rows.length ? (
            s.rows.map((r, i) =>
              r.linkable ? (
                <div key={r.key} className={`flex items-baseline justify-between gap-3 border-t border-line py-2.5 ${i === s.rows.length - 1 ? "border-b" : ""}`}>
                  <button onClick={() => void openDoc(r.ref)} className="truncate text-left hover:text-signal">
                    {cleanTitle(r.label)}
                  </button>
                  <TextAction
                    className="shrink-0"
                    aria-label={`Link the mention in ${r.label}`}
                    onClick={() =>
                      void (async () => {
                        try {
                          const before = await api.getNode(r.ref);
                          await api.linkMention(r.ref, doc.context.node.id);
                          const raw = before.raw;
                          if (raw !== null) pushUndo({ label: `Link in ${r.label}`, undo: async () => void (await api.saveNodeRaw(before.context.node.path, raw, undefined, before.vault_path)) }, `Linked the mention in ${cleanTitle(r.label)}`);
                          await openDoc(doc.context.node.id);
                        } catch (e) {
                          setError(errorMessage(e));
                        }
                      })()
                    }
                  >
                    Link
                  </TextAction>
                </div>
              ) : (
              <button
                key={r.key}
                onClick={() => void openDoc(r.ref)}
                className={`flex justify-between gap-3 border-t border-line py-2.5 text-left hover:text-signal ${i === s.rows.length - 1 ? "border-b" : ""}`}
              >
                <span className="truncate">{cleanTitle(r.label)}</span>
                {r.meta && <span className={`shrink-0 ${r.meta === "unresolved" ? "text-amber" : "text-steel"}`}>{r.meta}</span>}
              </button>
              ),
            )
          ) : (
            <span className="border-t border-line py-2.5 text-steel">None</span>
          )}
        </div>
      ))}
      {c.open_blockers.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-steel">Blocked by</span>
          {c.open_blockers.map((b) => (
            <TextAction key={b} className="text-left text-amber" onClick={() => void openDoc(b)}>
              {b}
            </TextAction>
          ))}
        </div>
      )}
    </aside>
  );
}
