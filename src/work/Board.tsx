// Board v4: Linear's speed and keyboard-first calm with Trello's card joy.
// - Columns by status (editable), priority band, client, assignee, tag or
//   any frontmatter key, at a fixed comfortable width that scrolls sideways;
//   collapsible, with counts, colour marks and WIP limits that tint them.
// - Card tiles (BoardCard) with hover actions; density comfortable/compact.
// - Drag and drop with physics (useBoardDrag): lifted card, opening slot,
//   neighbours slide aside, edge auto-scroll, Esc cancels. Order inside a
//   cell is the card's `rank:` (src/work/rank.ts): one line per drop.
// - Optimistic writes (workStore): the UI changes in the same frame, the
//   vault write runs behind it, a failure rolls back with a message.
// - "+ Add card" per cell (and `c`/`n`), keyboard model, bulk pickers,
//   filter bar with saved views, swimlanes.
// Settings that travel with the vault live in boardPrefs.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProposalList, usePendingChanges } from "../components/PendingChanges";
import { api, type WorkItem } from "../lib/api";
import { cleanTitle, statusLabel } from "../lib/format";
import { useSlate } from "../lib/store";
import { PRESETS } from "../board/model";
import { NO_CLIENT, statusOf } from "./model";
import {
  addColumn,
  BANDS,
  band,
  columnsFor,
  groupKeys,
  GROUPS,
  DEFAULT_CONFIG,
  previousColumns,
  moveColumn,
  NONE,
  removeColumn,
  renameColumn,
  sumPoints,
  tagColor,
  type BoardConfig,
  type Column,
} from "./columns";
import {
  applyChange,
  cellCards,
  dropRank,
  EMPTY_BOARD_FILTER,
  filterActive,
  inherited,
  laneKey,
  laneKeys,
  laneLabel,
  LANES,
  matchesBoard,
  moveChange,
  neighbourColumn,
  type BoardFilter,
  type Change,
  type LaneBy,
} from "./boardModel";
import { keyBetween, rankOf } from "./rank";
import { commit, useWorkOverlay, withOverlay } from "./workStore";
import { useBoardPrefs, type SavedView } from "./boardPrefs";
import { BoardCard } from "./BoardCard";
import { createBoardCards } from "./createBoardCards";
import { BoardComposer } from "./BoardComposer";
import { BoardFilterBar } from "./BoardFilterBar";
import { BoardPicker, type PickOption } from "./BoardPicker";
import { useBoardDrag, useFlip, type DragState } from "./useBoardDrag";
import { useWorkActions } from "./workActions";
import { currentCycle, cycleLabel, cycleOf, cyclesFrom, nextCycleStart, rollover } from "./cycles";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** Separator between column and lane in a cell key (never in a name). */
const SEP = "\u0001";
const cellId = (col: string, lane: string) => `${col}${SEP}${lane}`;
const WIDTH = { comfortable: 300, compact: 280 } as const;
const COLLAPSED = 44;

type PickKind = "status" | "assignee" | "priority" | "label" | "due" | "more";
interface PickState {
  kind: PickKind;
  ids: string[];
  anchor: DOMRect | null;
}



function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

declare global {
  interface Window {
    /** Board v4 measurements for the acceptance checks (browser preview). */
    __board?: { dropStateMs: number; dropFrameMs: number; drops: number };
  }
}

export function Board({ items, all, showDone, onDetails, project }: { project?: string | null; items: WorkItem[]; all: WorkItem[]; showDone: boolean; onDetails: (id: string) => void }) {
  const { taskId, selectTask, scope, setError, notify, openDoc, clients, conventions, nodes } = useSlate();
  const vault = useSlate((s) => s.info?.vault_path ?? "");
  const { prefs, set: setPrefs, load, views, saveView, deleteView, error: prefsError } = useBoardPrefs();
  useEffect(() => {
    if (!vault) return;
    void load(vault);
    const onFocus = () => { void load(vault, true); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [vault, load]);
  const pending = useWorkOverlay((s) => s.pending);
  const added = useWorkOverlay((s) => s.added);
  const live = useMemo(() => withOverlay(items, { pending, added }), [items, pending, added]);
  const liveAll = useMemo(() => withOverlay(all, { pending, added: [] }), [all, pending]);
  const byId = useMemo(() => new Map(liveAll.concat(live).map((i) => [i.task.id, i])), [liveAll, live]);
  const titleOf = useCallback((id: string) => byId.get(id)?.task.title ?? "", [byId]);

  const cfg = prefs.config ?? DEFAULT_CONFIG;
  const setCfg = (config: BoardConfig) => setPrefs({ config });
  const [legacyColumns] = useState(previousColumns);
  const [editCols, setEditCols] = useState(false);
  const [filter, setFilter] = useState<BoardFilter>(EMPTY_BOARD_FILTER);
  const [displayName, setDisplayName] = useState("");
  useEffect(() => {
    api
      .getDisplayName()
      .then(setDisplayName)
      .catch(() => {});
  }, []);
  const me = prefs.me || displayName;

  const cycles = useMemo(() => cyclesFrom(nodes), [nodes]);
  const cur = useMemo(() => currentCycle(cycles, new Date()), [cycles]);
  const [rollPlan, setRollPlan] = useState<Change[] | null>(null);
  const rollable = useMemo(() => (cur ? rollover(liveAll, cycles, cur) : []), [liveAll, cycles, cur]);
  const startCycle = async () => {
    const key = nextCycleStart(new Date());
    try {
      await api.createNote(key, "cycles");
      await useSlate.getState().refresh();
      notify(`Started the cycle in cycles/${key}.md (14 days)`);
    } catch (e) {
      setError(String(e));
    }
  };
  const toggleCycle = (list: WorkItem[]) => {
    if (!cur) return notify("No current cycle. Start one first.");
    const allIn = list.every((i) => cycleOf(i) === cur.key);
    run(
      list.map((i) => ({ item: i, fields: { cycle: allIn ? null : cur.key }, fieldsBefore: { cycle: cycleOf(i) } })),
      `${allIn ? "Removed" : "Added"} ${list.length === 1 ? `“${cleanTitle(list[0].task.title)}”` : `${list.length} cards`} ${allIn ? "from" : "to"} the cycle ${cycleLabel(cur)}`,
    );
  };

  const density = prefs.density;
  const lanes = prefs.lanes;
  const status = cfg.groupBy === "status";
  const proposals = usePendingChanges().filter(p => p.task && (!scope || p.client?.toLowerCase() === scope.toLowerCase()) && (!project || p.project === project));
  const shown = useMemo(() => live.filter((i) => showDone || !i.done), [live, showDone]);
  const active = filterActive(filter);
  const matchSet = useMemo(() => new Set(shown.filter((i) => matchesBoard(i, filter, me)).map((i) => i.task.id)), [shown, filter, me]);
  const visible = useMemo(() => (active && filter.hide ? shown.filter((i) => matchSet.has(i.task.id)) : shown), [shown, active, filter.hide, matchSet]);
  const cols = useMemo(() => columnsFor(live, cfg, showDone), [live, cfg, showDone]);
  const laneList = useMemo(() => laneKeys(visible, lanes, titleOf), [visible, lanes, titleOf]);
  const cells = useMemo(() => {
    const m = new Map<string, WorkItem[]>();
    for (const lane of laneList) for (const c of cols) m.set(cellId(c.key, lane), cellCards(visible, cfg, c.key, lanes, lane));
    return m;
  }, [laneList, cols, visible, cfg, lanes]);
  const people = useMemo(() => [...new Set(liveAll.map((i) => i.assignee).filter((a): a is string => !!a))].sort(), [liveAll]);
  const tags = useMemo(() => [...new Set(liveAll.flatMap((i) => i.task.tags.map((t) => t.toLowerCase())))].sort(), [liveAll]);
  const clientNames = useMemo(() => [...new Set([...clients.map((c) => c.name), ...liveAll.map((i) => i.task.client ?? "").filter(Boolean)])].sort(), [clients, liveAll]);

  // ---------------------------------------------------------------------------
  // Focus, selection, editing, composer, picker

  const [focus, setFocusState] = useState<string | null>(() => taskId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ col: string; lane: string; before?: string } | null>(null);
  const [picker, setPicker] = useState<PickState | null>(null);
  const [colMenu, setColMenu] = useState<{ col: string; rect: DOMRect } | null>(null);
  const [wipEdit, setWipEdit] = useState<string | null>(null);
  const [captureMenu, setCaptureMenu] = useState<DOMRect | null>(null);
  const [viewMenu, setViewMenu] = useState<{ kind: "group" | "lanes"; rect: DOMRect } | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const flipFrom = useRef<{ id: string; x: number; y: number } | null>(null);
  /** The last focus change came from the keyboard (scroll the card into view). */
  const reveal = useRef(false);

  const setFocus = useCallback(
    (id: string | null) => {
      setFocusState(id);
      if (id) selectTask(id);
    },
    [selectTask],
  );

  const collapsed = useMemo(() => new Set(prefs.collapsed), [prefs.collapsed]);
  const lanesCollapsed = useMemo(() => new Set(prefs.collapsedLanes), [prefs.collapsedLanes]);
  /** Keyboard grid: lanes × open columns, each a list of card ids. */
  const grid = useMemo(
    () =>
      laneList
        .filter((l) => !lanesCollapsed.has(l))
        .map((lane) => cols.filter((c) => !collapsed.has(c.key)).map((c) => ({ col: c.key, lane, ids: (cells.get(cellId(c.key, lane)) ?? []).map((i) => i.task.id) }))),
    [laneList, lanesCollapsed, cols, collapsed, cells],
  );
  const where = useCallback(
    (id: string | null) => {
      for (let l = 0; l < grid.length; l++) for (let c = 0; c < grid[l].length; c++) {
        const k = id ? grid[l][c].ids.indexOf(id) : -1;
        if (k >= 0) return { l, c, k };
      }
      return null;
    },
    [grid],
  );
  const firstCard = () => grid.flat().find((g) => g.ids.length)?.ids[0] ?? null;

  const targets = useCallback((): WorkItem[] => {
    const ids = selected.size ? [...selected] : focus ? [focus] : [];
    return ids.map((id) => byId.get(id)).filter((i): i is WorkItem => !!i);
  }, [selected, focus, byId]);

  // ---------------------------------------------------------------------------
  // Writes

  const statusCfg: BoardConfig = useMemo(() => ({ ...cfg, groupBy: "status" }), [cfg]);
  const run = useCallback(
    (changes: (Change | null)[], label: string) => {
      const list = changes.filter((c): c is Change => !!c);
      if (list.some((c) => c.item.task.id.startsWith("pending:"))) { notify("This card is still saving."); return 0; }
      const blocked = list.filter((c) => c.item.checkbox && (Object.keys(c.task ?? {}).some((k) => k !== "status") || !["todo", "done"].includes(c.task?.status ?? "") || Object.keys(c.fields ?? {}).length));

      if (blocked.length) notify(`${blocked.length === 1 ? "A checkbox task" : `${blocked.length} checkbox tasks`} can only be ticked here; open the note to change more.`);
      return blocked.length ? 0 : commit(list, label);
    },
    [notify],
  );

  const plural = (n: number, one: string) => (n === 1 ? one : `${n} cards`);

  const setStatus = (list: WorkItem[], to: string) => {
    const label = `Moved ${plural(list.length, `“${cleanTitle(list[0]?.task.title ?? "")}”`)} to ${statusLabel(to)}`;
    // Checkbox tasks have two states: done and open.
    run(
      list.map((i) => moveChange(i, statusCfg, groupKeys(i, statusCfg)[0], to)),
      label,
    );
  };

  const complete = (list: WorkItem[]) => {
    const allDone = list.every((i) => i.done);
    setStatus(list, allDone ? "todo" : "done");
  };

  const moveTo = (list: WorkItem[], dir: -1 | 1) => {
    const changes = list.map((i) => {
      const from = groupKeys(i, cfg)[0];
      const to = neighbourColumn(cols, from, dir);
      return to ? moveChange(i, cfg, from, to.key) : null;
    });
    const to = list[0] && neighbourColumn(cols, groupKeys(list[0], cfg)[0], dir);
    run(changes, `Moved ${plural(list.length, `“${cleanTitle(list[0]?.task.title ?? "")}”`)}${to ? ` to ${to.label}` : ""}`);
  };

  const rename = (i: WorkItem, title: string | null) => {
    setEditing(null);
    const t = title?.trim();
    if (!t || t === cleanTitle(i.task.title)) return;
    if (i.checkbox) {
      notify("A checkbox task is renamed in its note.");
      return;
    }
    run([{ item: i, task: { title: t }, taskBefore: { title: i.task.title } }], `Renamed “${cleanTitle(i.task.title)}”`);
  };

  const idsFor = (id: string) => selected.has(id)
    ? [...new Set(grid.flat().flatMap((c) => c.ids).filter((key) => selected.has(key)))]
    : [id];
  const [keyDrag, setKeyDrag] = useState<DragState | null>(null);
  const onDrop = (d: DragState, at?: { x: number; y: number }) => {
    if (!d.cell) return;
    const t0 = performance.now();
    const [col, lane] = d.cell.split(SEP);
    const items = d.ids.map((id) => byId.get(id)).filter((i): i is WorkItem => !!i);
    if (!items.length) return;
    if (items.length === 1 && items[0].checkbox && status && (col === "todo" || col === "done") && laneKey(items[0], lanes) === lane) {
      setStatus(items, col);
      return;
    }
    if (items.some((i) => i.checkbox || i.task.id.startsWith("pending:"))) {
      notify("Move saved task notes together. Checkbox lines stay in their source note.");
      return;
    }
    if (lanes === "parent" && items.some((i) => laneKey(i, lanes) !== lane)) {
      notify("Choose a position in the same epic lane.");
      return;
    }
    const cell = cells.get(d.cell) ?? [];
    const rest = cell.filter((c) => !d.ids.includes(c.task.id));
    const index = collapsed.has(col) ? rest.length : Math.min(d.index, rest.length);
    let lo = index ? rankOf(rest[index - 1]) : null;
    const hi = rest[index] ? rankOf(rest[index]) : null;
    const changes = items.map((item) => {
      const from = item.task.id === d.id ? d.from.split(SEP)[0] : groupKeys(item, cfg)[0];
      const rank = items.length === 1 ? dropRank(item, cell, index) : keyBetween(lo, hi);
      lo = rank;
      return moveChange(item, cfg, from, col, { lanes, fromLane: laneKey(item, lanes), toLane: lane, rank });
    });
    if (at) flipFrom.current = { id: d.id, ...at };
    const stateMs = run(changes, `Move ${plural(items.length, cleanTitle(items[0].task.title))} to ${cols.find((c) => c.key === col)?.label}`);
    requestAnimationFrame(() => {
      window.__board = { dropStateMs: stateMs, dropFrameMs: performance.now() - t0, drops: (window.__board?.drops ?? 0) + 1 };
    });
  };
  const { drag: pointerDrag, handle } = useBoardDrag({ scroller, onDrop, idsFor,
    onCancel: (d, at) => { flipFrom.current = { id: d.id, ...at }; }, disabled: editCols || !!editing || !!keyDrag });
  const drag = keyDrag ?? pointerDrag;
  useFlip(scroller, flipFrom, drag?.id ?? null);
  const lift = (id: string) => {
    const pos = where(id);
    if (!pos) return;
    const c = grid[pos.l][pos.c];
    const ids = idsFor(id);
    if (ids.some((key) => byId.get(key)?.checkbox)) { notify("Checkbox lines stay in their source note."); return; }
    const rect = anchorOf(id);
    setKeyDrag({ id, ids, from: cellId(c.col, c.lane), cell: cellId(c.col, c.lane),
      index: c.ids.slice(0, pos.k).filter((i) => !ids.includes(i)).length,
      width: rect?.width ?? 270, height: rect?.height ?? 60, x: 0, y: 0, dx: 0, dy: 0 });
  };
  useEffect(() => {
    if (!keyDrag) return;
    scroller.current?.focus({ preventScroll: true });
    scroller.current?.querySelector("[data-slot]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [keyDrag]);

  // ---------------------------------------------------------------------------
  // Pickers (one undo step per bulk action)

  const anchorOf = (id: string | null) => (id ? (scroller.current?.querySelector(`[data-card="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null) : null);
  const openPicker = (kind: PickKind, anchor?: DOMRect | null) => {
    const list = targets();
    if (!list.length) return;
    if (kind !== "more" && list.some((i) => i.checkbox)) {
      notify("Checkbox lines can be completed here. Edit other fields in the source note.");
      return;
    }
    setPicker({ kind, ids: list.map((i) => i.task.id), anchor: anchor ?? anchorOf(focus ?? list[0].task.id) });
  };

  const pickerOptions = (p: PickState): { title: string; options: PickOption[]; free?: string } => {
    const list = p.ids.map((id) => byId.get(id)).filter((i): i is WorkItem => !!i);
    const every = (f: (i: WorkItem) => boolean) => list.length > 0 && list.every(f);
    switch (p.kind) {
      case "more":
        if (list.length === 1 && list[0].checkbox) return { title: "Checkbox in note", options: [
          { key: "complete", label: list[0].done ? "Reopen" : "Complete" },
          { key: "source", label: "Edit in source note", hint: `line ${list[0].checkbox.line}` },
          { key: "open", label: "Details" },
        ] };
        return {
          title: "Card",
          options: [
            { key: "status", label: "Status", hint: "s" },
            { key: "assignee", label: "Assignee", hint: "a" },
            { key: "priority", label: "Priority", hint: "p" },
            { key: "label", label: "Label", hint: "l" },
            { key: "due", label: "Due date", hint: "d" },
            { key: "edit", label: "Rename", hint: "e" },
            { key: "insert", label: "Insert card below", hint: "c" },
            { key: "move", label: "Move to position", hint: "m" },
            { key: "prev", label: "Move to previous column", hint: "," },
            { key: "next", label: "Move to next column", hint: "." },
            ...(cur ? [{ key: "cycle", label: "Add to / remove from current cycle", hint: "y" }] : []),
            { key: "open", label: "Details", hint: "⏎" },
            { key: "source", label: "Open document" },
          ],
        };
      case "status": {
        const known = [...cfg.columns.map((c) => c.key), "done"];
        return { title: "Status", options: [...new Set(known)].map((k) => ({ key: k, label: cfg.columns.find((c) => c.key === k)?.label ?? statusLabel(k), on: every((i) => (i.done ? "done" : statusOf(i)) === k) })) };
      }
      case "assignee":
        return {
          title: "Assignee",
          free: "Name",
          options: [{ key: NONE, label: "Unassigned", on: every((i) => !i.assignee) }, ...people.map((x) => ({ key: x, label: x, on: every((i) => i.assignee === x) }))],
        };
      case "priority":
        return { title: "Priority", options: [...BANDS.map((b) => ({ key: b.key, label: b.label, on: every((i) => band(i.task.priority_score) === b.key) })), { key: NONE, label: "No priority", on: every((i) => !i.task.priority_score) }] };
      case "label":
        return { title: "Label", free: "New label", options: tags.map((t) => ({ key: t, label: t, swatch: tagColor(t), on: every((i) => i.task.tags.some((x) => x.toLowerCase() === t)) })) };
      case "due": {
        const now = new Date();
        const day = (n: number) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
        const fri = (5 - now.getDay() + 7) % 7 || 7;
        const mon = (1 - now.getDay() + 7) % 7 || 7;
        return {
          title: "Due",
          free: "YYYY-MM-DD or in 3 days",
          options: [
            { key: day(0), label: "Today", hint: day(0).slice(5) },
            { key: day(1), label: "Tomorrow", hint: day(1).slice(5) },
            { key: day(fri), label: "Friday", hint: day(fri).slice(5) },
            { key: day(mon), label: "Next Monday", hint: day(mon).slice(5) },
            { key: day(14), label: "In two weeks", hint: day(14).slice(5) },
            { key: NONE, label: "No due date" },
          ],
        };
      }
    }
  };

  const pick = async (p: PickState, key: string, typed: boolean) => {
    const list = p.ids.map((id) => byId.get(id)).filter((i): i is WorkItem => !!i);
    setPicker(null);
    const n = list.length;
    const what = plural(n, `“${cleanTitle(list[0]?.task.title ?? "")}”`);
    switch (p.kind) {
      case "more": {
        if (key === "edit") setEditing(list[0]?.task.id ?? null);
        else if (key === "prev" || key === "next") moveTo(list, key === "prev" ? -1 : 1);
        else if (key === "open") list[0] && onDetails(list[0].task.id);
        else if (key === "source") list[0] && void openDoc(list[0].checkbox?.note_id ?? list[0].task.id, { checkboxSource: list[0].checkbox });
        else if (key === "complete") complete(list);
        else if (key === "move") list[0] && lift(list[0].task.id);
        else if (key === "insert") act("new");
        else if (key === "cycle") toggleCycle(list);
        else setPicker({ ...p, kind: key as PickKind });
        return;
      }
      case "status":
        return setStatus(list, key);
      case "assignee": {
        const acfg = { ...cfg, groupBy: "assignee" as const };
        run(
          list.map((i) => moveChange(i, acfg, i.assignee ?? NONE, key)),
          key ? `Assigned ${what} to ${key}` : `Unassigned ${what}`,
        );
        return;
      }
      case "priority": {
        const pcfg = { ...cfg, groupBy: "priority" as const };
        run(
          list.map((i) => moveChange(i, pcfg, band(i.task.priority_score), key)),
          `Priority of ${what}: ${BANDS.find((b) => b.key === key)?.label ?? "none"}`,
        );
        return;
      }
      case "label": {
        const t = key.trim().toLowerCase().replace(/^#/, "");
        if (!t) return;
        const has = (i: WorkItem) => i.task.tags.some((x) => x.toLowerCase() === t);
        const remove = !typed && list.every(has);
        run(
          list.map((i) => {
            const next = remove ? i.task.tags.filter((x) => x.toLowerCase() !== t) : has(i) ? null : [...i.task.tags, t];
            return next ? { item: i, task: { tags: next }, taskBefore: { tags: i.task.tags } } : null;
          }),
          `${remove ? "Removed" : "Added"} #${t} ${remove ? "from" : "to"} ${what}`,
        );
        return;
      }
      case "due": {
        let due = key;
        if (typed) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
            const cap = await api.parseCapture(`x due ${key}`, null).catch(() => null);
            due = cap?.due_date?.slice(0, 10) ?? "";
            if (!due) {
              notify(`“${key}” is not a date.`);
              return;
            }
          }
        }
        run(
          list.map((i) => ({ item: i, task: { due_date: due || "" }, taskBefore: { due_date: i.task.due_date ?? "" } })),
          due ? `Due date of ${what}: ${due}` : `Cleared the due date of ${what}`,
        );
        return;
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Keyboard

  const toggleCollapse = (col: string) => setPrefs({ collapsed: collapsed.has(col) ? prefs.collapsed.filter((c) => c !== col) : [...prefs.collapsed, col] });

  const act = (id: string, shift = false) => {
    const pos = where(focus);
    const cur = focus && byId.get(focus);
    const moveFocus = (dir: "up" | "down" | "left" | "right") => {
      if (!pos) return setFocus(firstCard());
      const { l, c, k } = pos;
      if (dir === "down" || dir === "up") {
        const d = dir === "down" ? 1 : -1;
        const ids = grid[l][c].ids;
        if (ids[k + d]) return ids[k + d];
        for (let ll = l + d; ll >= 0 && ll < grid.length; ll += d) {
          const other = grid[ll][c]?.ids ?? [];
          if (other.length) return d > 0 ? other[0] : other[other.length - 1];
        }
        return null;
      }
      const d = dir === "right" ? 1 : -1;
      for (let cc = c + d; cc >= 0 && cc < grid[l].length; cc += d) {
        const other = grid[l][cc].ids;
        if (other.length) return other[Math.min(k, other.length - 1)];
      }
      return null;
    };
    switch (id) {
      case "down":
      case "up":
      case "left":
      case "right": {
        const next = moveFocus(id);
        if (typeof next === "string") {
          reveal.current = true;
          if (shift) setSelected((s) => new Set([...s, ...(focus ? [focus] : []), next]));
          setFocus(next);
        }
        return;
      }
      case "move":
        if (focus) lift(focus);
        return;
      case "extend":
        return;
      case "open":
        if (focus) onDetails(focus);
        return;
      case "edit":
        if (cur && !cur.checkbox) setEditing(cur.task.id);
        return;
      case "complete":
        return complete(targets());
      case "select":
        if (!focus) return setFocus(firstCard());
        setSelected((s) => {
          const n = new Set(s);
          if (n.has(focus)) n.delete(focus);
          else n.add(focus);
          return n;
        });
        return;
      case "all":
        setSelected(new Set(visible.filter((i) => !active || matchSet.has(i.task.id)).map((i) => i.task.id)));
        return;
      case "status":
      case "assignee":
      case "priority":
      case "label":
      case "due":
        return openPicker(id);
      case "prev-col":
      case "next-col":
        return moveTo(targets(), id === "prev-col" ? -1 : 1);
      case "new": {
        const g = pos ? grid[pos.l][pos.c] : grid[0]?.[0];
        if (g) setComposer({ col: g.col, lane: g.lane, before: pos && prefs.capture.mode === "task" ? g.ids[pos.k + 1] : undefined });
        else if (cols[0]) setComposer({ col: cols[0].key, lane: laneList[0] ?? "" });
        return;
      }
      case "filter":
        filterRef.current?.focus();
        return;
      case "cycle":
        return toggleCycle(targets());
      case "mine":
        setFilter((f) => ({ ...f, mine: !f.mine }));
        return;
      case "clear-filter":
        setFilter((f) => ({ ...EMPTY_BOARD_FILTER, hide: f.hide }));
        return;
      case "collapse": {
        const col = cur ? groupKeys(cur, cfg)[0] : null;
        if (col !== null) toggleCollapse(col);
        return;
      }
      case "density":
        setPrefs({ density: density === "compact" ? "comfortable" : "compact" });
        return;
      case "escape":
        if (picker) setPicker(null);
        else if (composer) setComposer(null);
        else setSelected(new Set());
        return;
      case "undo":
        void useSlate.getState().undo();
        return;
    }
  };
  const actRef = useRef(act);
  useEffect(() => {
    actRef.current = act;
  });
  const registry = useWorkActions((s) => s.set);
  useEffect(() => {
    registry((id) => actRef.current(id));
    return () => registry(null);
  }, [registry]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useSlate.getState();
      if (s.commandOpen || s.switcherOpen || s.screen !== "work") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("aside, input, textarea, select, [contenteditable='true']")) return;
      if (keyDrag && keyDrag.cell) {
        const [col, lane] = keyDrag.cell.split(SEP);
        const keys = cols.filter((c) => !collapsed.has(c.key)).map((c) => c.key);
        const lanesOpen = laneList.filter((l) => !lanesCollapsed.has(l));
        let cell = keyDrag.cell, index = keyDrag.index;
        if (e.key === "Escape" || e.key === "Enter") {
          e.preventDefault();
          if (e.key === "Enter") onDrop(keyDrag);
          setKeyDrag(null); return;
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const next = keys[keys.indexOf(col) + (e.key === "ArrowRight" ? 1 : -1)];
          if (next !== undefined) cell = cellId(next, lane);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const dir = e.key === "ArrowDown" ? 1 : -1;
          if (e.shiftKey) {
            const next = lanesOpen[lanesOpen.indexOf(lane) + dir];
            if (next !== undefined) cell = cellId(col, next);
          } else index += dir;
        } else return;
        e.preventDefault();
        const count = (cells.get(cell) ?? []).filter((i) => !keyDrag.ids.includes(i.task.id)).length;
        setKeyDrag({ ...keyDrag, cell, index: Math.max(0, Math.min(count, index)) });
        return;
      }
      if (picker || drag || document.querySelector("dialog[open]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        return actRef.current("all");
      }
      if (mod || e.altKey) return;
      const map: Record<string, string> = {
        j: "down",
        ArrowDown: "down",
        k: "up",
        ArrowUp: "up",
        ArrowLeft: "left",
        ArrowRight: "right",
        J: "down",
        K: "up",
        Enter: "open",
        e: "edit",
        F2: "edit",
        " ": "complete",
        x: "select",
        m: "move",
        s: "status",
        a: "assignee",
        p: "priority",
        l: "label",
        d: "due",
        ",": "prev-col",
        ".": "next-col",
        c: "new",
        n: "new",
        f: "filter",
        "/": "filter",
        q: "mine",
        z: "collapse",
        D: "density",
        y: "cycle",
        Escape: "escape",
      };
      const id = map[e.key];
      if (!id) return;
      // Buttons inside the board keep ⏎ and Space for themselves.
      if ((e.key === "Enter" || e.key === " ") && t?.closest("button") ) return;
      e.preventDefault();
      actRef.current(id, e.shiftKey && (id === "down" || id === "up"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The inspector's task (selected elsewhere) is the board's focus too.
  useEffect(() => {
    if (taskId) setFocusState(taskId);
  }, [taskId]);

  // Keep focus on a card that still exists.
  useEffect(() => {
    if (focus && !byId.has(focus)) setFocusState(null);
  }, [focus, byId]);

  // ---------------------------------------------------------------------------
  // Render

  const width = WIDTH[density];
  const colWidth = (key: string) => (collapsed.has(key) ? COLLAPSED : width);
  const gap = density === "compact" ? 8 : 10;

  const header = (col: Column) => {
    const cards = cols.length ? visible.filter((i) => groupKeys(i, cfg).includes(col.key)) : [];
    const limit = status ? prefs.wip[col.key] : undefined;
    const over = limit !== undefined && cards.length > limit;
    const points = sumPoints(cards);
    const colour = prefs.colors[col.key] ? PRESETS[prefs.colors[col.key]] : cfg.groupBy === "tag" && col.value ? tagColor(col.key) : null;
    const custom = status && cfg.columns.some((c) => c.key === col.key);
    const isCollapsed = collapsed.has(col.key);
    if (isCollapsed)
      return (
        <button
          key={col.key || "none"}
          onClick={() => toggleCollapse(col.key)}
          title={`Expand ${col.label}`}
          style={{ width: COLLAPSED }}
          className={`flex shrink-0 flex-col items-center gap-2 rounded-[2px] py-3 text-steel hover:text-bone ${over ? "bg-[color-mix(in_srgb,var(--color-amber)_10%,var(--color-carbon))]" : "bg-carbon"}`}
        >
          {colour && <span aria-hidden="true" className="size-2" style={{ background: colour }} />}
          <span className={`font-mono text-[12px] ${over ? "text-amber" : ""}`}>{cards.length}</span>
          <span className="[writing-mode:vertical-rl]">{col.label}</span>
        </button>
      );
    return (
      <div
        key={col.key || "none"}
        style={{ width }}
        className={`group/col relative flex shrink-0 flex-col gap-1 rounded-t-[2px] px-3 pt-3 pb-2 ${over ? "bg-[color-mix(in_srgb,var(--color-amber)_10%,var(--color-carbon))]" : "bg-carbon"}`}
      >
        {colour && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] rounded-t-[2px]" style={{ background: colour }} />}
        {editCols && custom ? (
          <>
            <input
              defaultValue={col.label}
              aria-label={`Name of column ${col.label}`}
              onBlur={(e) => setCfg(renameColumn(cfg, col.key, e.target.value))}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              className="focus-line selectable w-full border-b border-rule bg-transparent text-bone outline-none focus:border-signal"
            />
            <span className="flex gap-3 text-[12px] text-steel">
              <button aria-label={`Move ${col.label} left`} onClick={() => setCfg(moveColumn(cfg, col.key, -1))} className="hover:text-bone">
                ←
              </button>
              <button aria-label={`Move ${col.label} right`} onClick={() => setCfg(moveColumn(cfg, col.key, 1))} className="hover:text-bone">
                →
              </button>
              <button onClick={() => setCfg(removeColumn(cfg, col.key))} className="ml-auto hover:text-bone" title="Hide this column (cards keep their status)">
                Hide
              </button>
            </span>
          </>
        ) : (
          <span className="flex items-baseline gap-2">
            <span className={`min-w-0 truncate ${col.value ? "text-soft" : "text-steel"}`} title={col.label}>
              {col.label}
            </span>
            {wipEdit === col.key ? (
              <input
                autoFocus
                defaultValue={limit ?? ""}
                aria-label={`WIP limit for ${col.label}`}
                onBlur={(e) => setWip(col.key, e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") setWip(col.key, (e.target as HTMLInputElement).value);
                  if (e.key === "Escape") setWipEdit(null);
                }}
                className="focus-line w-10 border-b border-signal bg-transparent text-right font-mono text-[12px] text-bone outline-none"
              />
            ) : (
              <span className={`shrink-0 font-mono text-[12px] ${over ? "text-amber" : "text-steel"}`} title={limit ? `WIP limit ${limit}${over ? " exceeded" : ""}` : undefined}>
                {cards.length}
                {limit ? <span className={over ? "" : "text-dim"}> / {limit}</span> : null}
              </span>
            )}
            <span className="flex-1" />
            <button
              aria-label={`Column ${col.label}: options`}
              onClick={(e) => setColMenu({ col: col.key, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() })}
              className="shrink-0 px-0.5 text-dim opacity-0 group-hover/col:opacity-100 focus-visible:opacity-100 hover:text-bone"
            >
              ⋯
            </button>
            <button
              aria-label={`Collapse ${col.label}`}
              title="Collapse (z)"
              onClick={() => toggleCollapse(col.key)}
              className="shrink-0 px-0.5 text-dim opacity-0 group-hover/col:opacity-100 focus-visible:opacity-100 hover:text-bone"
            >
              ‹
            </button>
          </span>
        )}
        {status && <ProposalList shown={proposals.filter(p => (p.status || "todo") === col.key)} />}
        {points > 0 && <span className="font-mono text-[11px] text-dim">{+points.toFixed(1)} pt</span>}
      </div>
    );
  };

  const setWip = (col: string, v: string) => {
    const n = parseInt(v, 10);
    const next = { ...prefs.wip };
    if (Number.isFinite(n) && n > 0) next[col] = n;
    else delete next[col];
    setPrefs({ wip: next });
    setWipEdit(null);
  };

  const cell = (col: Column, lane: string) => {
    const id = cellId(col.key, lane);
    const cards = cells.get(id) ?? [];
    const limit = status ? prefs.wip[col.key] : undefined;
    const count = shown.filter((i) => groupKeys(i, cfg).includes(col.key)).length;
    const over = limit !== undefined && count > limit;
    const tint = over ? "bg-[color-mix(in_srgb,var(--color-amber)_10%,var(--color-carbon))]" : "bg-carbon";
    if (collapsed.has(col.key))
      return <div key={id} data-cell={id} data-collapsed="1" style={{ width: COLLAPSED }} className={`shrink-0 ${tint}`} />;
    const here = drag && drag.cell === id;
    const list = drag ? cards.filter((c) => !drag.ids.includes(c.task.id)) : cards;
    const slot = here ? Math.min(drag.index, list.length) : -1;
    const open = composer && composer.col === col.key && composer.lane === lane;
    const editor = open && <BoardComposer people={people} clients={clientNames} scope={scope} hint={col.label}
      column={col.key} columns={cols} ownerColumn={cfg.groupBy === "assignee"} owner={String(inherited(cfg, col.key, lanes, lane).fields.assignee ?? "")}
      inbox={prefs.capture.mode === "checkbox" ? prefs.capture.inbox : undefined}
      onCreate={async (rows) => {
        const inbox = prefs.capture.mode === "checkbox" ? prefs.capture.inbox : undefined;
        await createBoardCards(rows, { cfg, column: col.key, lanes, lane, before: composer.before, scope, people, clients: clientNames, cycle: filter.cycle, inbox });
        if (inbox && !conventions?.conventions.checkbox_tasks) notify(`Added to ${inbox}. Enable checkbox tasks in Settings → Conventions to show the lines here.`);
      }}
      onClose={() => setComposer(null)} />;
    return (
      <div key={id} data-cell={id} role="listbox" aria-label={`${col.label}${lane ? ` · ${laneLabel(lane, lanes, titleOf)}` : ""}`} aria-multiselectable="true" style={{ width, gap }} className={`flex shrink-0 flex-col px-2 pb-2 ${tint}`}>
        {list.map((i, k) => (
          <CardSlot key={i.task.id} show={k === slot} height={drag?.height ?? 0}>
            {open && composer.before === i.task.id && editor}
            <BoardCard
              blockers={i.blocked_by.map((id) => cleanTitle(titleOf(id) || id))}
              onInsert={prefs.capture.mode === "task" ? () => setComposer({ col: col.key, lane, before: i.task.id }) : undefined}
              onQuick={(kind, anchor) => { setFocus(i.task.id); setPicker({ kind, ids: [i.task.id], anchor }); }}
              item={i}
              density={density}
              vault={vault}
              focused={focus === i.task.id}
              reveal={focus === i.task.id && reveal.current}
              selected={selected.has(i.task.id)}
              dimmed={active && !filter.hide && !matchSet.has(i.task.id)}
              editing={editing === i.task.id}
              dragHandle={handle(i.task.id, id)}
              onFocus={(e) => {
                if (e.shiftKey || e.metaKey || e.ctrlKey) { // --- windows --- Ctrl+click there
                  setSelected((s) => {
                    const n = new Set(s);
                    if (n.has(i.task.id)) n.delete(i.task.id);
                    else n.add(i.task.id);
                    return n;
                  });
                } else setSelected(new Set());
                reveal.current = false;
                setFocus(i.task.id);
              }}
              onOpen={() => onDetails(i.task.id)}
              onComplete={() => complete([i])}
              onMore={(rect) => {
                setFocus(i.task.id);
                setPicker({ kind: "more", ids: selected.has(i.task.id) ? [...selected] : [i.task.id], anchor: rect });
              }}
              onRename={(t) => rename(i, t)}
            />
          </CardSlot>
        ))}
        {here && slot === list.length && <div aria-hidden="true" data-slot style={{ scrollMarginTop: 68, height: drag.height }} className="shrink-0 rounded-[2px] border border-dashed border-signal bg-[color-mix(in_srgb,var(--color-signal)_8%,transparent)]" />}
        {open && (!composer.before || !list.some((i) => i.task.id === composer.before)) ? editor : (
          <button
            onClick={() => setComposer({ col: col.key, lane })}
            className={`flex items-baseline gap-2 rounded-[2px] px-2 text-left text-steel hover:bg-graphite hover:text-bone ${density === "compact" ? "py-1" : "py-1.5"} ${list.length ? "" : "mt-0"}`}
          >
            <span aria-hidden="true">+</span>
            <span>Add card</span>
            <span className="ml-auto font-mono text-[11px] text-dim">c</span>
          </button>
        )}
      </div>
    );
  };

  const ghost = pointerDrag ? byId.get(pointerDrag.id) : null;
  const targetCol = drag?.cell?.split(SEP)[0];
  const limit = status && targetCol !== undefined ? prefs.wip[targetCol] : undefined;
  const projected = targetCol === undefined || !drag ? 0 : shown.filter((i) => groupKeys(i, cfg).includes(targetCol) || drag.ids.includes(i.task.id)).length;
  const destination = drag && targetCol !== undefined ? `${cols.find((c) => c.key === targetCol)?.label} · position ${collapsed.has(targetCol) ? (cells.get(drag.cell!) ?? []).filter((i) => !drag.ids.includes(i.task.id)).length + 1 : drag.index + 1}` : "Choose a column";
  const moveSummary = drag && <span className="flex flex-wrap items-center gap-2"><strong>{drag.ids.length} {drag.ids.length === 1 ? "card" : "cards"}</strong> → {destination}
    {limit && <span className={projected > limit ? "text-amber" : "text-steel"}>WIP {projected}/{limit}{projected > limit ? " · over limit" : ""}</span>}</span>;
  const matching = visible.filter((i) => matchSet.has(i.task.id)).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-steel">
        <button onClick={(e) => setViewMenu({ kind: "group", rect: (e.currentTarget as HTMLElement).getBoundingClientRect() })} aria-haspopup="dialog" className="hover:text-bone">
          <span className="text-dim">Columns </span>
          <span className="text-bone">{GROUPS.find((g) => g.id === cfg.groupBy)?.label}</span>
          <span className="ml-1 text-dim">▾</span>
        </button>
        {cfg.groupBy === "field" && (
          <input
            key={cfg.field}
            defaultValue={cfg.field}
            placeholder="frontmatter key"
            aria-label="Frontmatter key for the columns"
            list="us-board-fields"
            onBlur={(e) => setCfg({ ...cfg, field: e.target.value.trim() })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="focus-line selectable w-36 border-b border-rule bg-transparent py-0.5 font-mono text-[13px] text-bone outline-none placeholder:text-dim focus:border-signal"
          />
        )}
        <datalist id="us-board-fields">
          {[...new Set(all.flatMap((i) => Object.keys(i.fields ?? {})))].sort().map((k) => (
            <option key={k} value={k} />
          ))}
        </datalist>
        <button onClick={(e) => setViewMenu({ kind: "lanes", rect: (e.currentTarget as HTMLElement).getBoundingClientRect() })} aria-haspopup="dialog" className="hover:text-bone">
          <span className="text-dim">Lanes </span>
          <span className={lanes === "none" ? "" : "text-bone"}>{LANES.find((l) => l.id === lanes)?.label}</span>
          <span className="ml-1 text-dim">▾</span>
        </button>
        {cur ? (
          <button
            aria-pressed={filter.cycle === cur.key}
            onClick={() => setFilter((f) => ({ ...f, cycle: f.cycle === cur.key ? null : cur.key }))}
            className="hover:text-bone"
            title="Only the cards of the current cycle"
          >
            <span className="text-dim">Cycle </span>
            <span className={filter.cycle === cur.key ? "text-bone" : ""}>{cycleLabel(cur)}</span>
            <span className="ml-1.5 font-mono text-[12px] text-dim">
              {liveAll.filter((i) => cycleOf(i) === cur.key && i.done).length}/{liveAll.filter((i) => cycleOf(i) === cur.key).length}
            </span>
          </button>
        ) : (
          <button onClick={() => void startCycle()} className="hover:text-bone" title="Create cycles/<this Monday>.md, a 14-day cycle">
            Start a cycle
          </button>
        )}
        {cur && rollable.length > 0 && (
          <button onClick={() => setRollPlan(rollable)} className="text-amber hover:text-bone" title="Move the open cards of ended cycles into this one">
            Roll over {rollable.length}
          </button>
        )}
        <span className="flex-1" />
        <button
          aria-pressed={density === "compact"}
          onClick={() => setPrefs({ density: density === "compact" ? "comfortable" : "compact" })}
          className="hover:text-bone"
          title={kbd("Density (⇧D)")}
        >
          {density === "compact" ? "Compact" : "Comfortable"}
        </button>
        <button
          onClick={(e) => setCaptureMenu((e.currentTarget as HTMLElement).getBoundingClientRect())}
          aria-haspopup="dialog"
          className="hover:text-bone"
          title="Where “+ Add card” writes new cards"
        >
          <span className="text-dim">New cards </span>
          {prefs.capture.mode === "checkbox" ? `lines in ${prefs.capture.inbox}` : "task notes"}
        </button>
        {status && (
          <button aria-pressed={editCols} onClick={() => setEditCols(!editCols)} className={editCols ? "text-bone" : "hover:text-bone"}>
            {editCols ? "Done editing" : "Edit columns"}
          </button>
        )}
      </div>

      {rollPlan && cur && (
        <div role="dialog" aria-label="Roll over" className="flex flex-col gap-2 border-y border-rule py-3">
          <span className="flex items-baseline gap-3">
            <span className="text-bone">Roll over {rollPlan.length} open {rollPlan.length === 1 ? "card" : "cards"} into {cycleLabel(cur)}</span>
            <span className="text-steel">Dry run · nothing changes until you apply · one Undo step</span>
          </span>
          <ul className="flex flex-col font-mono text-[12px] text-steel">
            {rollPlan.slice(0, 8).map((c) => (
              <li key={c.item.task.id} className="truncate">
                {c.item.task.path}: <span className="text-dim">cycle: {String(c.fieldsBefore?.cycle)}</span> → <span className="text-soft">cycle: {cur.key}</span>
              </li>
            ))}
            {rollPlan.length > 8 && <li>… and {rollPlan.length - 8} more</li>}
          </ul>
          <span className="flex gap-5">
            <button
              onClick={() => {
                run(rollPlan, `Rolled ${rollPlan.length} ${rollPlan.length === 1 ? "card" : "cards"} into the cycle ${cycleLabel(cur)}`);
                setRollPlan(null);
              }}
              className="text-bone underline decoration-edge underline-offset-4 hover:decoration-bone"
            >
              Apply {rollPlan.length} {rollPlan.length === 1 ? "change" : "changes"}
            </button>
            <button onClick={() => setRollPlan(null)} className="text-steel hover:text-bone">
              Cancel
            </button>
          </span>
        </div>
      )}

      <BoardFilterBar
        ref={filterRef}
        filter={filter}
        onChange={setFilter}
        people={people}
        tags={tags}
        clients={clientNames.length ? clientNames : [NO_CLIENT]}
        matching={matching}
        total={visible.length}
        views={views}
        onSave={(name) =>
          void saveView(name, { filter, groupBy: cfg.groupBy, field: cfg.field, lanes })
            .then(() => notify(`Saved the view “${name}” in .unboundslate/views`))
            .catch((e) => setError(String(e)))
        }
        onApply={(v: SavedView) => {
          setFilter({ ...EMPTY_BOARD_FILTER, ...v.view.filter });
          if (v.view.groupBy) setCfg({ ...cfg, groupBy: v.view.groupBy, field: v.view.field ?? cfg.field });
          if (v.view.lanes) setPrefs({ lanes: v.view.lanes });
        }}
        onDelete={(slug) => void deleteView(slug).catch((e) => setError(String(e)))}
        onExit={(jump) => {
          const hit = jump && active ? shown.find((i) => matchSet.has(i.task.id)) : undefined;
          const id = hit?.task.id ?? focus;
          if (hit) {
            const col = groupKeys(hit, cfg)[0];
            const lane = laneKey(hit, lanes);
            if (collapsed.has(col) || lanesCollapsed.has(lane)) setPrefs({
              collapsed: prefs.collapsed.filter((c) => c !== col), collapsedLanes: prefs.collapsedLanes.filter((l) => l !== lane),
            });
            setFocus(id);
          }
          requestAnimationFrame(() => {
            const el = scroller.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id ?? "")}"]`) ?? scroller.current;
            el?.focus({ preventScroll: true });
            if (hit) el?.scrollIntoView({ block: "nearest", inline: "nearest" });
          });
        }}
      />

      {selected.size > 0 && (
        <div className="flex items-baseline gap-4 text-steel" aria-live="polite">
          <span className="text-bone">
            {selected.size} selected
          </span>
          {(["status", "assignee", "priority", "label", "due"] as const).map((k) => (
            <button key={k} onClick={() => openPicker(k)} className="hover:text-bone">
              {k[0].toUpperCase() + k.slice(1)} <span className="font-mono text-[11px] text-dim">{k === "label" ? "l" : k[0]}</span>
            </button>
          ))}
          <button onClick={() => lift(selected.has(focus ?? "") ? focus! : [...selected][0])} className="hover:text-bone">Move <span className="font-mono text-[11px] text-dim">m</span></button>
          <button onClick={() => complete(targets())} className="hover:text-bone">
            Complete <span className="font-mono text-[11px] text-dim">Space</span>
          </button>
          <button onClick={() => setSelected(new Set())} className="hover:text-bone">
            Clear <span className="font-mono text-[11px] text-dim">Esc</span>
          </button>
        </div>
      )}

      {prefsError && <p role="alert" className="text-sm text-amber">{prefsError}</p>}
      {editCols && legacyColumns && !prefs.config && <button className="self-start text-sm text-steel" onClick={() => setCfg(legacyColumns)}>Use this device’s previous column layout</button>}
      <ProposalList shown={proposals.filter(p => !status || !cols.some(c => c.key === (p.status || "todo")) || collapsed.has(p.status || "todo"))} />
      {keyDrag && <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-y border-signal py-2 text-sm">{moveSummary}<span className="text-steel">← → column · ↑ ↓ position · ⇧↑↓ lane · Enter drop · Esc cancel</span></div>}
      <div data-work-board ref={scroller} tabIndex={-1} className="relative -mx-1 min-h-32 overflow-auto px-1 pb-3 outline-none" style={{ scrollbarGutter: "stable" }}>
        <div className="flex w-max flex-col" style={{ gap: lanes === "none" ? 0 : 14 }}>
          <div className="sticky top-0 z-20 flex bg-graphite" style={{ gap: 12 }}>
            {cols.map(header)}
            {editCols && (
              <div style={{ width }} className="flex shrink-0 flex-col gap-1.5 bg-carbon px-3 pt-3 pb-2">
                <input
                  placeholder="New column"
                  aria-label="New status column"
                  onKeyDown={(e) => {
                    const el = e.target as HTMLInputElement;
                    if (e.key === "Enter" && el.value.trim()) {
                      setCfg(addColumn(cfg, el.value));
                      el.value = "";
                    }
                  }}
                  className="focus-line selectable w-full border-b border-rule bg-transparent text-bone outline-none placeholder:text-dim focus:border-signal"
                />
                <span className="text-[12px] text-dim">⏎ adds a status</span>
              </div>
            )}
          </div>
          {laneList.map((lane) => {
            const isCol = lanesCollapsed.has(lane);
            const count = shown.filter((i) => laneKey(i, lanes) === lane).length;
            return (
              <section key={lane || "all"} aria-label={lane ? laneLabel(lane, lanes, titleOf) : "Board"} className="flex flex-col">
                {lanes !== "none" && (
                  <button
                    onClick={() => setPrefs({ collapsedLanes: isCol ? prefs.collapsedLanes.filter((l) => l !== lane) : [...prefs.collapsedLanes, lane] })}
                    aria-expanded={!isCol}
                    className="flex items-baseline gap-2.5 py-2 text-left text-steel hover:text-bone"
                  >
                    <span aria-hidden="true" className={`inline-block w-3 font-mono text-[12px] text-dim transition-transform ${isCol ? "" : "rotate-90"}`}>
                      ›
                    </span>
                    <span className="text-soft">{laneLabel(lane, lanes, titleOf)}</span>
                    <span className="font-mono text-[12px] text-dim">{count}</span>
                  </button>
                )}
                {!isCol && (
                  <div className="flex" style={{ gap: 12 }}>
                    {cols.map((c) => cell(c, lane))}
                    {editCols && <div style={{ width }} className="shrink-0" />}
                  </div>
                )}
              </section>
            );
          })}
          <div className="flex" style={{ gap: 12 }} aria-hidden="true">
            {cols.map((c) => (
              <div key={c.key || "none"} style={{ width: colWidth(c.key) }} className="h-2 shrink-0 rounded-b-[2px] bg-carbon" />
            ))}
          </div>
        </div>
      </div>

      {drag && ghost && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-50"
          style={{ width: drag.width, transform: `translate(${drag.x}px, ${drag.y}px) rotate(2.5deg)`, filter: "none" }}
        >
          <div className="mb-1 rounded-[2px] border border-edge bg-carbon px-2 py-1 text-sm">{moveSummary}</div>
          <div className={`rounded-[2px] shadow-[var(--sticky-shadow)] ${drag.ids.length > 1 ? "border-r-4 border-b-4 border-edge" : ""}`}>
            <BoardCard
              item={applyChange(ghost, {})}
              density={density}
              vault={vault}
              focused={false}
              selected={false}
              dimmed={false}
              editing={false}
              dragHandle={{ onPointerDown: () => {} }}
              onFocus={() => {}}
              onOpen={() => {}}
              onComplete={() => {}}
              onMore={() => {}}
              onRename={() => {}}
            />
          </div>
        </div>
      )}

      {picker && (
        <BoardPicker
          key={picker.kind}
          {...pickerOptions(picker)}
          anchor={picker.anchor}
          onClose={() => setPicker(null)}
          onPick={(k, typed) => void pick(picker, k, typed)}
        />
      )}
      {viewMenu && (
        <BoardPicker
          title={viewMenu.kind === "group" ? "Columns" : "Lanes"}
          anchor={new DOMRect(viewMenu.rect.left - 272, viewMenu.rect.bottom + 4, 0, 0)}
          options={
            viewMenu.kind === "group"
              ? GROUPS.map((g) => ({ key: g.id, label: g.label, on: cfg.groupBy === g.id }))
              : LANES.map((l) => ({ key: l.id, label: l.label, on: lanes === l.id }))
          }
          onClose={() => setViewMenu(null)}
          onPick={(k) => {
            const kind = viewMenu.kind;
            setViewMenu(null);
            if (kind === "group") {
              setEditCols(false);
              setCfg({ ...cfg, groupBy: k as BoardConfig["groupBy"] });
            } else setPrefs({ lanes: k as LaneBy });
          }}
        />
      )}
      {captureMenu && (
        <BoardPicker
          title="New cards"
          anchor={new DOMRect(captureMenu.left - 272, captureMenu.bottom + 4, 0, 0)}
          free="Inbox note path, e.g. Inbox.md"
          options={[
            { key: "task", label: "Task notes (one file per card)", on: prefs.capture.mode === "task" },
            { key: "checkbox", label: `- [ ] lines in ${prefs.capture.inbox}`, on: prefs.capture.mode === "checkbox" },
          ]}
          onClose={() => setCaptureMenu(null)}
          onPick={(k, typed) => {
            setCaptureMenu(null);
            if (typed) setPrefs({ capture: { mode: "checkbox", inbox: /\.md$/i.test(k) ? k : `${k}.md` } });
            else setPrefs({ capture: { ...prefs.capture, mode: k === "checkbox" ? "checkbox" : "task" } });
          }}
        />
      )}
      {colMenu && (
        <BoardPicker
          title="Column"
          anchor={new DOMRect(colMenu.rect.left - 272, colMenu.rect.bottom + 4, 0, 0)}
          options={[
            { key: "collapse", label: "Collapse", hint: "z" },
            ...(status ? [{ key: "wip", label: prefs.wip[colMenu.col] ? `WIP limit ${prefs.wip[colMenu.col]}` : "Set WIP limit" }] : []),
            { key: "add", label: "Add card", hint: "c" },
            ...Object.entries(PRESETS).map(([k, v]) => ({ key: `color:${k}`, label: ["Red", "Orange", "Yellow", "Green", "Cyan", "Purple"][+k - 1] ?? k, swatch: v, on: prefs.colors[colMenu.col] === k })),
            { key: "color:", label: "No colour" },
          ]}
          onClose={() => setColMenu(null)}
          onPick={(k) => {
            const col = colMenu.col;
            setColMenu(null);
            if (k === "collapse") toggleCollapse(col);
            else if (k === "wip") setWipEdit(col);
            else if (k === "add") setComposer({ col, lane: laneList[0] ?? "" });
            else if (k.startsWith("color:")) {
              const colors = { ...prefs.colors };
              const v = k.slice(6);
              if (v) colors[col] = v;
              else delete colors[col];
              setPrefs({ colors });
            }
          }}
        />
      )}
    </div>
  );
}

/** A card with the drop slot opening above it. */
function CardSlot({ show, height, children }: { show: boolean; height: number; children: React.ReactNode }) {
  return (
    <>
      {show && <div aria-hidden="true" data-slot style={{ scrollMarginTop: 68, height }} className="shrink-0 rounded-[2px] border border-dashed border-signal bg-[color-mix(in_srgb,var(--color-signal)_8%,transparent)]" />}
      {children}
    </>
  );
}
