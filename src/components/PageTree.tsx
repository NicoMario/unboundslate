// The Knowledge page tree: a real folder tree. Folders expand and collapse
// (remembered per vault), show how many pages they hold and their full path
// on hover; the current page's folders open by themselves. Keyboard: ↑↓ move,
// → open or step in, ← close or step out, ⏎ open, F2 rename, ⌫ move to trash.
// New page and new folder work in the folder you are in; rename and delete
// are undoable (delete moves the file into .unboundslate/trash).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { api, conventionsApi, errorMessage, type NodeSummary } from "../lib/api";
import { fold } from "../lib/fuzzy";
import { useSlate } from "../lib/store";
import { titleOf } from "./QuickSwitcher";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

interface Folder {
  name: string;
  path: string;
  folders: Folder[];
  pages: NodeSummary[];
  /** Pages in this folder and below. */
  count: number;
}

function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function buildTree(docs: NodeSummary[], extra: string[] = []): Folder {
  const root: Folder = { name: "", path: "", folders: [], pages: [], count: 0 };
  const byPath = new Map<string, Folder>([["", root]]);
  const ensure = (path: string): Folder => {
    const hit = byPath.get(path);
    if (hit) return hit;
    const parent = ensure(folderOf(path));
    const f: Folder = { name: path.slice(path.lastIndexOf("/") + 1), path, folders: [], pages: [], count: 0 };
    parent.folders.push(f);
    byPath.set(path, f);
    return f;
  };
  for (const n of docs) ensure(folderOf(n.path)).pages.push(n);
  for (const f of extra) ensure(f);
  const finish = (f: Folder): number => {
    f.folders.sort((a, b) => collator.compare(a.name, b.name));
    f.pages.sort((a, b) => collator.compare(titleOf(a), titleOf(b)));
    f.count = f.pages.length + f.folders.reduce((s, c) => s + finish(c), 0);
    return f.count;
  };
  finish(root);
  return root;
}

type Row =
  | { kind: "folder"; folder: Folder; depth: number; open: boolean }
  | { kind: "page"; node: NodeSummary; depth: number }
  | { kind: "input"; depth: number; folder: string; mode: "page" | "folder" | "rename"; node?: NodeSummary };

type Naming = { mode: "page" | "folder"; folder: string } | { mode: "rename"; node: NodeSummary } | null;

function rowKey(r: Row): string {
  return r.kind === "folder" ? `f:${r.folder.path}` : r.kind === "page" ? `p:${r.node.id}` : `i:${r.mode}:${r.folder}`;
}

export function PageTree({ docs }: { docs: NodeSummary[] }) {
  const { doc, openDoc, refresh, setError, pushUndo, info } = useSlate();
  const vaultKey = info?.vault_path ?? "vault";
  const storeKey = `us-tree-open:${vaultKey}`;
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storeKey) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const [virtual, setVirtual] = useState<string[]>([]);
  const [naming, setNaming] = useState<Naming>(null);
  const [filter, setFilter] = useState("");
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const current = doc?.context.node;

  const persist = (next: Set<string>) => {
    setOpen(next);
    try {
      localStorage.setItem(storeKey, JSON.stringify([...next]));
    } catch {
      /* the tree still works for this session */
    }
  };

  // The current page's folders open by themselves.
  useEffect(() => {
    if (!current) return;
    const parts = folderOf(current.path).split("/").filter(Boolean);
    const need = parts.map((_, i) => parts.slice(0, i + 1).join("/")).filter((p) => !open.has(p));
    if (need.length) persist(new Set([...open, ...need]));
    setFocusKey(`p:${current.id}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const tree = useMemo(() => buildTree(docs, virtual), [docs, virtual]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    if (filter.trim()) {
      const q = fold(filter.trim());
      for (const n of docs) if (fold(`${titleOf(n)} ${n.path}`).includes(q)) out.push({ kind: "page", node: n, depth: 0 });
      return out.slice(0, 300);
    }
    const walk = (f: Folder, depth: number) => {
      for (const c of f.folders) {
        const isOpen = open.has(c.path);
        out.push({ kind: "folder", folder: c, depth, open: isOpen });
        if (isOpen) {
          if (naming && naming.mode !== "rename" && naming.folder === c.path) out.push({ kind: "input", depth: depth + 1, folder: c.path, mode: naming.mode });
          walk(c, depth + 1);
        }
      }
      for (const n of f.pages) {
        if (naming?.mode === "rename" && naming.node.id === n.id) out.push({ kind: "input", depth, folder: f.path, mode: "rename", node: n });
        else out.push({ kind: "page", node: n, depth });
      }
    };
    if (naming && naming.mode !== "rename" && naming.folder === "") out.push({ kind: "input", depth: 0, folder: "", mode: naming.mode });
    walk(tree, 0);
    return out;
  }, [tree, open, naming, filter, docs]);

  const focusIndex = Math.max(0, rows.findIndex((r) => rowKey(r) === focusKey));
  useEffect(() => {
    const el = treeRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey ?? "")}"]`);
    if (el && treeRef.current?.contains(document.activeElement)) el.focus();
    el?.scrollIntoView({ block: "nearest" });
  }, [focusKey]);

  const toggle = (path: string, to?: boolean) => {
    const next = new Set(open);
    if (to ?? !next.has(path)) next.add(path);
    else next.delete(path);
    persist(next);
  };

  // The folder new pages go to: the focused folder, else the current page's folder.
  const contextFolder = (): string => {
    const r = rows[focusIndex];
    if (r?.kind === "folder") return r.folder.path;
    if (r?.kind === "page") return folderOf(r.node.path);
    return current ? folderOf(current.path) : "";
  };

  const startNew = (mode: "page" | "folder", folder = contextFolder()) => {
    if (folder) toggle(folder, true);
    setNaming({ mode, folder });
    setMenu(null);
  };

  const createPage = async (title: string, folder: string) => {
    try {
      const n = await api.createNote(title, folder || undefined);
      setVirtual((v) => v.filter((f) => f !== folder));
      await refresh();
      await openDoc(n.id);
      pushUndo({ label: `Create “${title}”`, undo: async () => void (await api.trashNode(n.path)) }, `Created ${n.path}`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const rename = async (node: NodeSummary, title: string) => {
    const old = titleOf(node);
    if (!title.trim() || title.trim() === old) return;
    try {
      const r = await conventionsApi.renameNote(node.id, title.trim());
      await refresh();
      if (current?.id === node.id || current?.path === node.path) await openDoc(r.node.id, { history: false });
      pushUndo(
        { label: `Rename “${old}”`, undo: async () => void (await conventionsApi.renameNote(r.node.id, old)) },
        `Renamed to ${r.to}${r.updated.length ? ` · ${r.updated.length} ${r.updated.length === 1 ? "link" : "links"} updated` : ""}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const trash = async (node: NodeSummary) => {
    setMenu(null);
    try {
      const where = await api.trashNode(node.path);
      if (current?.id === node.id) useSlate.setState({ doc: null });
      await refresh();
      pushUndo({ label: `Move “${titleOf(node)}” to the trash`, undo: async () => void (await api.restoreNode(where, node.path)) }, `Moved ${titleOf(node)} to the trash`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const r = rows[focusIndex];
    const move = (i: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, i))];
      if (next) setFocusKey(rowKey(next));
    };
    if (e.key === "ArrowDown") move(focusIndex + 1);
    else if (e.key === "ArrowUp") move(focusIndex - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(rows.length - 1);
    else if (e.key === "ArrowRight" && r?.kind === "folder") {
      if (!r.open) toggle(r.folder.path, true);
      else move(focusIndex + 1);
    } else if (e.key === "ArrowLeft" && r) {
      if (r.kind === "folder" && r.open) toggle(r.folder.path, false);
      else {
        const parent = r.kind === "folder" ? folderOf(r.folder.path) : r.kind === "page" ? folderOf(r.node.path) : "";
        if (parent) setFocusKey(`f:${parent}`);
      }
    } else if (e.key === "Enter" && r) {
      if (r.kind === "folder") toggle(r.folder.path);
      else if (r.kind === "page") void openDoc(r.node.id);
    } else if (e.key === "F2" && r?.kind === "page") setNaming({ mode: "rename", node: r.node });
    else if ((e.key === "Backspace" || e.key === "Delete") && (e.metaKey || e.ctrlKey || e.key === "Delete") && r?.kind === "page") void trash(r.node);
    else return;
    e.preventDefault();
  };

  const onContext = (e: MouseEvent, row: Row) => {
    e.preventDefault();
    setFocusKey(rowKey(row));
    const box = treeRef.current?.getBoundingClientRect();
    setMenu({ x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) + (treeRef.current?.scrollTop ?? 0), row });
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-4 pb-3">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setFilter("");
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (rows[0]) setFocusKey(rowKey(rows[0]));
              treeRef.current?.querySelector<HTMLElement>("[data-key]")?.focus();
            }
          }}
          placeholder="Filter pages"
          aria-label="Filter pages"
          className="focus-line selectable min-w-0 flex-1 border-b border-edge bg-transparent py-1 text-bone outline-none placeholder:text-steel focus:border-signal"
        />
      </div>
      <div className="flex gap-5 pb-3 text-[13px]">
        <button onClick={() => startNew("page")} className="text-bone hover:text-signal" title="New page in the folder you are in">
          New page
        </button>
        <button onClick={() => startNew("folder")} className="text-steel hover:text-bone">
          New folder
        </button>
      </div>
      <div ref={treeRef} role="tree" aria-label="Pages" onKeyDown={onKey} className="relative -mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
        {rows.length === 0 && <p className="py-2 text-steel">{filter ? "No page matches." : "No pages in this scope."}</p>}
        {rows.map((r) => {
          const key = rowKey(r);
          const pad = 4 + r.depth * 14;
          const focused = key === rowKey(rows[focusIndex] ?? r);
          if (r.kind === "input")
            return (
              <div key={key} style={{ paddingLeft: pad + 14 }} className="py-0.5">
                <NameInput
                  initial={r.mode === "rename" ? titleOf(r.node!) : ""}
                  placeholder={r.mode === "page" ? "Page title, ⏎" : r.mode === "folder" ? "Folder name, ⏎" : "New title, ⏎"}
                  onDone={(v) => {
                    const n = naming;
                    setNaming(null);
                    if (!v || !n) return;
                    if (n.mode === "rename") void rename(n.node, v);
                    else if (n.mode === "folder") {
                      const path = n.folder ? `${n.folder}/${v.replace(/\//g, " ")}` : v.replace(/\//g, " ");
                      setVirtual((x) => [...x, path]);
                      toggle(path, true);
                      setNaming({ mode: "page", folder: path });
                    } else void createPage(v, n.folder);
                  }}
                />
              </div>
            );
          if (r.kind === "folder")
            return (
              <button
                key={key}
                data-key={key}
                role="treeitem"
                aria-expanded={r.open}
                aria-level={r.depth + 1}
                tabIndex={focused ? 0 : -1}
                title={r.folder.path}
                onClick={() => {
                  setFocusKey(key);
                  toggle(r.folder.path);
                }}
                onContextMenu={(e) => onContext(e, r)}
                style={{ paddingLeft: pad }}
                className="group flex w-full items-baseline gap-1.5 py-1 pr-1 text-left text-soft hover:text-bone focus-visible:bg-graphite focus-visible:outline-none"
              >
                <span aria-hidden="true" className="w-3 shrink-0 text-[12px] text-soft">
                  {r.open ? "▾" : "▸"}
                </span>
                <span className="min-w-0 flex-1 truncate">{r.folder.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-steel">{r.folder.count || ""}</span>
              </button>
            );
          const n = r.node;
          const active = current?.id === n.id;
          return (
            <button
              key={key}
              data-key={key}
              role="treeitem"
              aria-level={r.depth + 1}
              aria-current={active ? "page" : undefined}
              aria-selected={active}
              tabIndex={focused ? 0 : -1}
              title={n.path}
              onClick={() => {
                setFocusKey(key);
                void openDoc(n.id);
              }}
              onContextMenu={(e) => onContext(e, r)}
              style={{ paddingLeft: pad + 14 }}
              className={`flex w-full items-baseline gap-2 py-1 pr-1 text-left transition-colors duration-150 hover:text-bone focus-visible:bg-graphite focus-visible:outline-none ${active ? "text-bone shadow-[inset_1px_0_0_var(--color-bone)]" : "text-steel"}`}
            >
              <span className="min-w-0 flex-1 truncate">{titleOf(n)}</span>
              {filter && <span className="max-w-[45%] shrink-0 truncate text-[12px] text-steel">{folderOf(n.path).split("/").slice(-2).join(" › ")}</span>}
              {n.kind !== "markdown" && <span className="shrink-0 font-mono text-[11px] text-steel">{n.kind === "canvas" ? "board" : n.node_type}</span>}
            </button>
          );
        })}
        {menu && (
          <ul
            role="menu"
            aria-label="Page actions"
            onMouseDown={(e) => e.stopPropagation()}
            style={{ left: Math.min(menu.x, 120), top: menu.y }}
            className="absolute z-30 w-48 rounded-sm border border-edge bg-carbon py-1"
          >
            {(menu.row.kind === "folder"
              ? [
                  ["New page here", () => startNew("page", (menu.row as { folder: Folder }).folder.path)],
                  ["New folder here", () => startNew("folder", (menu.row as { folder: Folder }).folder.path)],
                ]
              : menu.row.kind === "page"
                ? [
                    ["Open", () => (setMenu(null), void openDoc((menu.row as { node: NodeSummary }).node.id))],
                    ["New page next to it", () => startNew("page", folderOf((menu.row as { node: NodeSummary }).node.path))],
                    ...((menu.row as { node: NodeSummary }).node.kind === "markdown" ? [["Rename  F2", () => (setMenu(null), setNaming({ mode: "rename", node: (menu.row as { node: NodeSummary }).node }))]] : []),
                    [kbd("Move to trash  ⌘⌫"), () => void trash((menu.row as { node: NodeSummary }).node)],
                  ]
                : []
            ).map(([label, run]) => (
              <li key={label as string}>
                <button role="menuitem" onClick={run as () => void} className="w-full px-4 py-2 text-left text-soft hover:bg-graphite hover:text-bone">
                  {label as string}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function NameInput({ initial, placeholder, onDone }: { initial: string; placeholder: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(v.trim() || null);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={() => finish(null)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="focus-line selectable w-full border-b border-signal bg-transparent py-0.5 text-bone outline-none placeholder:text-steel"
    />
  );
}
