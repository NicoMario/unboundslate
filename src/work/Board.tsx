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
import { api, workApi, type ScoreBreakdown, type TaskInput, type WorkItem } from "../lib/api";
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
  loadConfig,
  moveColumn,
  NONE,
  removeColumn,
  renameColumn,
  saveConfig,
  sumPoints,
  tagColor,
  type BoardConfig,
  type Column,
} from "./columns";
import {
  applyChange,
  cellCards,
  checkboxLine,
  composerTokens,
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
import { addPending, commit, useWorkOverlay, withOverlay } from "./workStore";
import { useBoardPrefs, type SavedView } from "./boardPrefs";
import { BoardCard } from "./BoardCard";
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

const ZERO: ScoreBreakdown = { manual: 0, client_tier: 0, deadline: 0, leverage: 0, blocked_penalty: 0 };

function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

declare global {
  interface Window {
    /** Board v4 measurements for the acceptance checks (browser preview). */
    __board?: { dropStateMs: number; dropFrameMs: number; drops: number };
  }
}

export function Board({ items, all, showDone }: { items: WorkItem[]; all: WorkItem[]; showDone: boolean }) {
  const { taskId, selectTask, scope, setError, notify, openDoc, pushUndo, clients, conventions, nodes } = useSlate();
  const vault = useSlate((s) => s.info?.vault_path ?? "");
  const { prefs, set: setPrefs, load, views, saveView, deleteView } = useBoardPrefs();
  useEffect(() => {
    if (vault) void load(vault);
  }, [vault, load]);
  const pending = useWorkOverlay((s) => s.pending);
  const added = useWorkOverlay((s) => s.added);
  const live = useMemo(() => withOverlay(items, { pending, added }), [items, pending, added]);
  const liveAll = useMemo(() => withOverlay(all, { pending, added: [] }), [all, pending]);
  const byId = useMemo(() => new Map(liveAll.concat(live).map((i) => [i.task.id, i])), [liveAll, live]);
  const titleOf = useCallback((id: string) => byId.get(id)?.task.title ?? "", [byId]);

  const [cfg, setCfgState] = useState<BoardConfig>(loadConfig);
  const setCfg = (c: BoardConfig) => {
    saveConfig(c);
    setCfgState(c);
  };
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
  const [composer, setComposer] = useState<{ col: string; lane: string } | null>(null);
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
      const blocked = list.filter((c) => c.item.checkbox && (Object.keys(c.task ?? {}).some((k) => k !== "status") || Object.keys(c.fields ?? {}).length));
      const ok = list.filter((c) => !blocked.includes(c));
      if (blocked.length) notify(`${blocked.length === 1 ? "A checkbox task" : `${blocked.length} checkbox tasks`} can only be ticked here; open the note to change more.`);
      return commit(ok, blocked.length ? `${label} (${blocked.length} checkbox ${blocked.length === 1 ? "task" : "tasks"} skipped)` : label);
    },
    [notify],
  );

  const plural = (n: number, one: string) => (n === 1 ? one : `${n} cards`);

  const setStatus = (list: WorkItem[], to: string) => {
    const label = `Moved ${plural(list.length, `“${cleanTitle(list[0]?.task.title ?? "")}”`)} to ${statusLabel(to)}`;
    // Checkbox tasks have two states: done and open.
    run(
      list.map((i) => (i.checkbox && to !== "done" && to !== "todo" ? null : moveChange(i, statusCfg, groupKeys(i, statusCfg)[0], to))),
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

  const onDrop = (d: DragState, at: { x: number; y: number }) => {
    const t0 = performance.now();
    const item = byId.get(d.id);
    if (!item || !d.cell) return;
    const [col, lane] = d.cell.split(SEP);
    const [from, fromLane] = d.from.split(SEP);
    const cell = cells.get(d.cell) ?? [];
    const rest = cell.filter((x) => x.task.id !== item.task.id);
    const index = collapsed.has(col) ? rest.length : Math.min(d.index, rest.length);
    const rank = dropRank(item, cell, index);
    flipFrom.current = { id: item.task.id, x: at.x, y: at.y };
    const target = cols.find((c) => c.key === col);
    const ch = moveChange(item, cfg, from, col, { lanes, fromLane, toLane: lane, rank });
    if (!ch) return;
    if (item.checkbox && (Object.keys(ch.fields ?? {}).length || Object.keys(ch.task ?? {}).some((k) => k !== "status") || !["done", "todo"].includes(ch.task?.status ?? "todo"))) {
      notify("A checkbox task can only be ticked here; open its note to change more.");
      return;
    }
    const label = from === col && fromLane === lane ? `Reordered “${cleanTitle(item.task.title)}”` : `Moved “${cleanTitle(item.task.title)}” to ${target?.label ?? col}`;
    const stateMs = run([ch], label);
    requestAnimationFrame(() => {
      const m = window.__board ?? { dropStateMs: 0, dropFrameMs: 0, drops: 0 };
      window.__board = { dropStateMs: stateMs, dropFrameMs: performance.now() - t0, drops: m.drops + 1 };
    });
  };
  const onCancel = (d: DragState, at: { x: number; y: number }) => {
    flipFrom.current = { id: d.id, x: at.x, y: at.y };
  };
  const { drag, handle } = useBoardDrag({ scroller, onDrop, onCancel, disabled: editCols || !!editing });
  useFlip(scroller, flipFrom, drag?.id ?? null);

  // ---------------------------------------------------------------------------
  // Quick capture

  const createCards = async (lines: string[], col: string, lane: string) => {
    const cellNow = cells.get(cellId(col, lane)) ?? [];
    let prev = cellNow.length ? rankOf(cellNow[cellNow.length - 1]) : null;
    const inh = inherited(cfg, col, lanes, lane);
    const mode = prefs.capture.mode;
    for (const line of lines) {
      const rank = keyBetween(prev, null);
      prev = rank;
      const tok = composerTokens(line, people, clientNames);
      const temp: WorkItem = {
        task: {
          id: `pending:${Date.now()}:${Math.random()}`,
          path: "",
          kind: "markdown",
          title: tok.text,
          node_type: mode === "checkbox" ? "checkbox" : "task",
          client: inh.task.client ?? scope ?? null,
          project: null,
          status: inh.task.status ?? "todo",
          priority_score: inh.task.priority_score ?? null,
          due_date: null,
          duration_minutes: null,
          gcal_event_id: null,
          github_issue_url: null,
          tags: inh.task.tags ?? [],
        },
        start_date: null,
        parent: null,
        blocked_by: [],
        blocks: [],
        done: inh.task.status === "done",
        effective_score: 0,
        breakdown: ZERO,
        days_until_due: null,
        schedule: null,
        assignee: tok.assignee ?? ((inh.fields.assignee as string | undefined) || null),
        fields: { rank },
      };
      const resolve = addPending(temp);
      try {
        const cap = await api.parseCapture(tok.text, scope);
        const title = cap.title || tok.text;
        if (mode === "checkbox") {
          const inbox = prefs.capture.inbox;
          const text = checkboxLine(cap, tok.assignee);
          let ref = inbox;
          let edit;
          try {
            edit = await workApi.checklistEdit(ref, { op: "add", text });
          } catch {
            const slash = inbox.lastIndexOf("/");
            const created = await api.createNote(inbox.slice(slash + 1).replace(/\.md$/i, ""), slash > 0 ? inbox.slice(0, slash) : "");
            ref = created.id;
            edit = await workApi.checklistEdit(ref, { op: "add", text });
          }
          resolve();
          const item = edit.items.filter((x) => x.text === text).at(-1);
          pushUndo({ label: `Added “${title}” to ${inbox}`, undo: async () => void (item && (await workApi.checklistEdit(ref, { op: "remove", index: item.index }))) }, `Added “${title}” to ${inbox}`);
          if (!conventions?.conventions.checkbox_tasks) notify(`Added to ${inbox}. Turn on checkbox tasks (Settings → Conventions) to see inbox lines on the board.`);
          void useSlate.getState().refresh();
          continue;
        }
        const input: TaskInput = {
          title,
          client: inh.task.client ?? cap.client ?? scope ?? undefined,
          status: inh.task.status ?? "todo",
          due_date: cap.due_date ?? undefined,
          duration_minutes: cap.duration_minutes ?? undefined,
          priority_score: inh.task.priority_score ?? cap.priority_score ?? undefined,
          tags: [...new Set([...cap.tags, ...(inh.task.tags ?? [])])],
        };
        const t = await api.upsertTask(input);
        const fields: Record<string, unknown> = { ...inh.fields, rank, ...(filter.cycle ? { cycle: filter.cycle } : {}) };
        if (tok.assignee) fields.assignee = tok.assignee;
        await api.updateFields(t.id, fields);
        resolve(t);
        pushUndo({ label: `Created “${title}”`, undo: async () => void (await api.trashNode(t.path)) }, `Created “${title}”`);
      } catch (e) {
        resolve();
        setError(`Could not create “${tok.text}”: ${String(e)}`);
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Pickers (one undo step per bulk action)

  const anchorOf = (id: string | null) => (id ? (scroller.current?.querySelector(`[data-card="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null) : null);
  const openPicker = (kind: PickKind, anchor?: DOMRect | null) => {
    const list = targets();
    if (!list.length) return;
    setPicker({ kind, ids: list.map((i) => i.task.id), anchor: anchor ?? anchorOf(focus ?? list[0].task.id) });
  };

  const pickerOptions = (p: PickState): { title: string; options: PickOption[]; free?: string } => {
    const list = p.ids.map((id) => byId.get(id)).filter((i): i is WorkItem => !!i);
    const every = (f: (i: WorkItem) => boolean) => list.length > 0 && list.every(f);
    switch (p.kind) {
      case "more":
        return {
          title: "Card",
          options: [
            { key: "status", label: "Status", hint: "s" },
            { key: "assignee", label: "Assignee", hint: "a" },
            { key: "priority", label: "Priority", hint: "p" },
            { key: "label", label: "Label", hint: "l" },
            { key: "due", label: "Due date", hint: "d" },
            { key: "edit", label: "Rename", hint: "e" },
            { key: "prev", label: "Move to previous column", hint: "," },
            { key: "next", label: "Move to next column", hint: "." },
            ...(cur ? [{ key: "cycle", label: "Add to / remove from current cycle", hint: "y" }] : []),
            { key: "open", label: "Open", hint: "⏎" },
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
        else if (key === "open") list[0] && void openDoc(list[0].task.id);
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
      case "extend":
        return;
      case "open":
        if (focus) void openDoc(focus);
        return;
      case "edit":
        if (focus) setEditing(focus);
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
        if (g) setComposer({ col: g.col, lane: g.lane });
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
      if (t?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (picker || drag) return;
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
      if ((e.key === "Enter" || e.key === " ") && t?.closest("button") && !t.closest("[data-card]")) return;
      e.preventDefault();
      actRef.current(id, e.shiftKey && (id === "down" || id === "up"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picker, drag]);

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
    const count = visible.filter((i) => groupKeys(i, cfg).includes(col.key)).length;
    const over = limit !== undefined && count > limit;
    const tint = over ? "bg-[color-mix(in_srgb,var(--color-amber)_10%,var(--color-carbon))]" : "bg-carbon";
    if (collapsed.has(col.key))
      return <div key={id} data-cell={id} data-collapsed="1" style={{ width: COLLAPSED }} className={`shrink-0 ${tint}`} />;
    const here = drag && drag.cell === id;
    const list = drag ? cards.filter((c) => c.task.id !== drag.id) : cards;
    const slot = here ? Math.min(drag.index, list.length) : -1;
    const open = composer && composer.col === col.key && composer.lane === lane;
    return (
      <div key={id} data-cell={id} role="listbox" aria-label={`${col.label}${lane ? ` · ${laneLabel(lane, lanes, titleOf)}` : ""}`} aria-multiselectable="true" style={{ width, gap }} className={`flex shrink-0 flex-col px-2 pb-2 ${tint}`}>
        {list.map((i, k) => (
          <CardSlot key={i.task.id} show={k === slot} height={drag?.height ?? 0}>
            <BoardCard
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
              onOpen={() => void openDoc(i.task.id)}
              onComplete={() => complete([i])}
              onMore={(rect) => {
                setFocus(i.task.id);
                setPicker({ kind: "more", ids: selected.has(i.task.id) ? [...selected] : [i.task.id], anchor: rect });
              }}
              onRename={(t) => rename(i, t)}
            />
          </CardSlot>
        ))}
        {here && slot === list.length && <div aria-hidden="true" data-slot style={{ height: drag.height }} className="shrink-0 rounded-[2px] border border-dashed border-edge" />}
        {open ? (
          <BoardComposer
            people={people}
            clients={clientNames}
            scope={scope}
            hint={[col.label, lane ? laneLabel(lane, lanes, titleOf) : "", prefs.capture.mode === "checkbox" ? `line in ${prefs.capture.inbox}` : ""].filter(Boolean).join(" · ")}
            onCreate={(lines) => void createCards(lines, col.key, lane)}
            onClose={() => setComposer(null)}
          />
        ) : (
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

  const ghost = drag ? byId.get(drag.id) : null;
  const matching = visible.filter((i) => matchSet.has(i.task.id)).length;

  return (
    <div className="flex flex-col gap-4">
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
        onExit={() => (scroller.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(focus ?? "")}"]`) ?? scroller.current)?.focus()}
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
          <button onClick={() => complete(targets())} className="hover:text-bone">
            Complete <span className="font-mono text-[11px] text-dim">Space</span>
          </button>
          <button onClick={() => setSelected(new Set())} className="hover:text-bone">
            Clear <span className="font-mono text-[11px] text-dim">Esc</span>
          </button>
        </div>
      )}

      <div ref={scroller} tabIndex={-1} className="relative -mx-1 overflow-x-auto px-1 pb-3 outline-none" style={{ scrollbarGutter: "stable" }}>
        <div className="flex w-max flex-col" style={{ gap: lanes === "none" ? 0 : 14 }}>
          <div className="flex" style={{ gap: 12 }}>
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
            const count = visible.filter((i) => laneKey(i, lanes) === lane).length;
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
          <div className="rounded-[2px] shadow-[var(--sticky-shadow)]">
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
      {show && <div aria-hidden="true" data-slot style={{ height }} className="shrink-0 rounded-[2px] border border-dashed border-edge" />}
      {children}
    </>
  );
}
