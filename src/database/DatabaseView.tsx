// A database (Notion / Trello): views as table, board, gallery or list over
// notes whose frontmatter holds the values. Cells edit in place by type;
// board cards move between columns by drag; the schema (properties, views,
// filters) is edited here and written back to the database note.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, assetUrl, errorMessage, type DatabaseDef, type DatabaseResult, type DbFilter, type DbProperty, type DbRow, type DbView } from "../lib/api";
import { useSlate } from "../lib/store";
import { PrimaryButton, TextAction } from "../components/ui";
import { PRESETS } from "../board/model";
import { CalendarView, TimelineView } from "./DateViews";

const TYPES: { id: DbProperty["type"]; label: string }[] = [
  { id: "text", label: "Text" },
  { id: "number", label: "Number" },
  { id: "select", label: "Select" },
  { id: "multi_select", label: "Multi-select" },
  { id: "date", label: "Date" },
  { id: "checkbox", label: "Checkbox" },
  { id: "person", label: "Person" },
  { id: "url", label: "URL" },
  { id: "email", label: "Email" },
  { id: "relation", label: "Relation" },
  { id: "formula", label: "Formula" },
  { id: "rollup", label: "Rollup" },
  { id: "files", label: "Files & images" },
];
const OPS = [
  ["eq", "is"],
  ["ne", "is not"],
  ["contains", "contains"],
  ["gt", ">"],
  ["lt", "<"],
  ["empty", "is empty"],
  ["not_empty", "is not empty"],
] as const;
const PALETTE = Object.values(PRESETS);

export function optionColor(p: DbProperty | undefined, value: string): string {
  const i = p?.options?.findIndex((o) => o.toLowerCase() === value.toLowerCase()) ?? -1;
  let h = 0;
  for (const c of value) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[(i >= 0 ? i : h) % PALETTE.length];
}

export function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string" && v) return v.split(",").map((s) => s.trim()).filter(Boolean);
  return [];
}

function show(p: DbProperty, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (p.format === "percent" && typeof v === "number") return `${Math.round(v * 100)}%`;
  if (p.format === "euro" && typeof v === "number") return `${v.toLocaleString("de-DE")} €`;
  if (p.format === "dollar" && typeof v === "number") return `$${v.toLocaleString("en-US")}`;
  if (typeof v === "number") return Number.isInteger(v) ? v.toLocaleString("en") : v.toLocaleString("en", { maximumFractionDigits: 2 });
  if (typeof v === "boolean") return v ? "✓" : "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

function Tags({ p, v }: { p: DbProperty | undefined; v: unknown }) {
  return (
    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
      {list(v).map((t) => (
        <span key={t} className="flex items-center gap-1.5 truncate">
          <span aria-hidden="true" className="size-2 shrink-0" style={{ background: optionColor(p, t) }} />
          {t}
        </span>
      ))}
    </span>
  );
}

/** The value as it reads in a cell or on a card. */
export function Value({ p, v }: { p: DbProperty; v: unknown }) {
  if (p.type === "select" || p.type === "multi_select") return <Tags p={p} v={v} />;
  if (p.type === "checkbox") return <span className={v ? "text-verified" : "text-dim"}>{v ? "✓" : "—"}</span>;
  if (p.type === "url" && typeof v === "string" && v)
    return (
      <a href={v} target="_blank" rel="noreferrer" className="truncate text-signal hover:underline" onClick={(e) => e.stopPropagation()}>
        {v.replace(/^https?:\/\//, "")}
      </a>
    );
  if (p.type === "date" && typeof v === "string" && v) {
    const late = v.slice(0, 10) < new Date().toISOString().slice(0, 10);
    return <span className={`font-mono text-[12px] ${late ? "text-amber" : ""}`}>{v.replace("T", " ")}</span>;
  }
  const s = show(p, v);
  return <span className={`truncate ${p.type === "number" || p.type === "formula" || p.type === "rollup" ? "font-mono text-[12px]" : ""}`}>{s}</span>;
}

/** In-place editor for one cell; commits on blur / Enter. */
export function CellEditor({ p, v, nodes, onDone }: { p: DbProperty; v: unknown; nodes: string[]; onDone: (next: unknown | undefined) => void }) {
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const initial = p.type === "multi_select" || p.type === "relation" || p.type === "files" ? list(v).join(", ") : v === null || v === undefined ? "" : String(v);
  const [val, setVal] = useState(p.type === "date" ? initial.slice(0, 10) : initial);
  useEffect(() => {
    ref.current?.focus();
    if (ref.current && "select" in ref.current && p.type !== "select" && p.type !== "date") ref.current.select();
  }, [p.type]);
  const commit = (raw: string) => {
    if (raw === initial) return onDone(undefined);
    if (raw.trim() === "") return onDone(null);
    if (p.type === "number") return onDone(Number(raw.replace(",", ".")));
    if (p.type === "multi_select" || p.type === "relation" || p.type === "files") return onDone(raw.split(",").map((s) => s.trim()).filter(Boolean));
    onDone(raw);
  };
  const cls = "selectable h-8 w-full border border-signal bg-void px-2 text-[13px] text-bone outline-none";
  if (p.type === "select")
    return (
      <>
        <input
          ref={ref}
          list={`opts-${p.key}`}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onBlur={() => commit(val)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit(val);
            if (e.key === "Escape") onDone(undefined);
          }}
          aria-label={p.name}
          className={cls}
        />
        <datalist id={`opts-${p.key}`}>
          {(p.options ?? []).map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      </>
    );
  return (
    <>
      <input
        ref={ref}
        type={p.type === "date" ? "date" : p.type === "number" ? "text" : "text"}
        inputMode={p.type === "number" ? "decimal" : undefined}
        list={p.type === "relation" ? "db-nodes" : p.type === "multi_select" ? `opts-${p.key}` : undefined}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => commit(val)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit(val);
          if (e.key === "Escape") onDone(undefined);
        }}
        aria-label={p.name}
        className={cls}
      />
      {p.type === "relation" && (
        <datalist id="db-nodes">
          {nodes.slice(0, 500).map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      )}
      {p.type === "multi_select" && (
        <datalist id={`opts-${p.key}`}>
          {(p.options ?? []).map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      )}
    </>
  );
}

function Popover({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", h);
    return () => window.removeEventListener("pointerdown", h);
  }, [onClose]);
  return (
    <div ref={ref} className="absolute top-full left-0 z-30 mt-1 flex w-[300px] flex-col gap-2 border border-rule bg-carbon p-3 text-[13px] text-soft" onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

const field = "selectable h-8 w-full border border-rule bg-void px-2 text-[13px] text-bone outline-none focus:border-signal";

/** Rename, retype, options, formula, rollup, sort, hide, delete. */
function PropertyMenu({ p, def, view, onSave, onSort, onClose }: { p: DbProperty; def: DatabaseDef; view: DbView; onSave: (next: DbProperty | null, hide?: boolean) => void; onSort: (desc: boolean) => void; onClose: () => void }) {
  const [d, setD] = useState<DbProperty>(p);
  const relations = def.properties.filter((x) => x.type === "relation");
  const all = useSlate((st) => st.nodes);
  const databases = useMemo(() => all.filter((n) => n.node_type === "database"), [all]);
  return (
    <Popover onClose={onClose}>
      <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} aria-label="Property name" className={field} />
      <select value={d.type} onChange={(e) => setD({ ...d, type: e.target.value as DbProperty["type"] })} aria-label="Type" className={field}>
        {TYPES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
      {(d.type === "select" || d.type === "multi_select") && (
        <input value={(d.options ?? []).join(", ")} onChange={(e) => setD({ ...d, options: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} placeholder="Options, comma separated" aria-label="Options" className={field} />
      )}
      {d.type === "formula" && (
        <>
          <input value={d.formula ?? ""} onChange={(e) => setD({ ...d, formula: e.target.value })} placeholder='e.g. value * 0.4 or if(status == "Done", 1, 0)' aria-label="Formula" className={`${field} font-mono`} />
          <span className="text-[12px] text-dim">Keys: {def.properties.filter((x) => x.key !== d.key).map((x) => x.key).join(", ")}, title, progress · days_until(), round(), if()</span>
        </>
      )}
      {d.type === "relation" && (
        <>
          <select value={d.database ?? ""} onChange={(e) => setD({ ...d, database: e.target.value || undefined })} aria-label="Related database" className={field}>
            <option value="">Any note</option>
            {databases.map((n) => (
              <option key={n.id} value={n.id}>
                Rows of {n.title}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-[13px] text-soft">
            <input
              type="checkbox"
              checked={!!d.inverse}
              onChange={(e) => setD({ ...d, inverse: e.target.checked ? `${d.key}_of` : undefined })}
              className="size-3.5 accent-signal"
            />
            Two-way: the related rows link back
          </label>
          {d.inverse && (
            <>
              <input value={d.inverse} onChange={(e) => setD({ ...d, inverse: e.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, "_") })} aria-label="Property on the related rows" className={`${field} font-mono`} />
              <span className="text-[12px] text-dim">
                {d.database ? "Created in the related database if it is missing. " : ""}Setting one side writes the other side’s frontmatter.
              </span>
            </>
          )}
        </>
      )}
      {d.type === "rollup" && (
        <>
          <select value={d.relation ?? ""} onChange={(e) => setD({ ...d, relation: e.target.value })} aria-label="Relation" className={field}>
            <option value="">Relation…</option>
            {relations.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </select>
          <input value={d.target ?? ""} onChange={(e) => setD({ ...d, target: e.target.value })} placeholder="Property of the related notes (e.g. status, value)" aria-label="Target property" className={field} />
          <select value={d.function ?? "count"} onChange={(e) => setD({ ...d, function: e.target.value })} aria-label="Function" className={field}>
            {["count", "sum", "avg", "min", "max", "percent_checked", "list"].map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </>
      )}
      {(d.type === "number" || d.type === "formula" || d.type === "rollup") && (
        <select value={d.format ?? ""} onChange={(e) => setD({ ...d, format: e.target.value || undefined })} aria-label="Format" className={field}>
          <option value="">Number</option>
          <option value="euro">Euro</option>
          <option value="dollar">Dollar</option>
          <option value="percent">Percent</option>
        </select>
      )}
      <span className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2">
        <TextAction onClick={() => onSave(d)}>Apply</TextAction>
        <TextAction muted onClick={() => onSort(false)}>
          Sort ↑
        </TextAction>
        <TextAction muted onClick={() => onSort(true)}>
          Sort ↓
        </TextAction>
        <TextAction muted onClick={() => onSave(d, true)}>
          Hide in “{view.name}”
        </TextAction>
        <TextAction muted onClick={() => onSave(null)} className="text-amber">
          Delete
        </TextAction>
      </span>
    </Popover>
  );
}

export function DatabaseView({ database, initialView = null, embedded = false }: { database: string; initialView?: string | null; embedded?: boolean }) {
  const { setError, notify, openDoc, nodes } = useSlate();
  const vault = useSlate((s) => s.info?.vault_path ?? "");
  const [viewName, setViewName] = useState<string | null>(initialView);
  const [res, setRes] = useState<DatabaseResult | null>(null);
  const [edit, setEdit] = useState<{ row: string; key: string } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [panel, setPanel] = useState<"filter" | "addProp" | "addView" | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState<{ group: string | null; title: string } | null>(null);

  const load = useCallback(
    () =>
      api
        .queryDatabase(database, viewName)
        .then(setRes)
        .catch((e) => setError(errorMessage(e))),
    [database, viewName, setError],
  );
  // Reload when files change (other views, agents, the editor).
  useEffect(() => {
    void load();
  }, [load, nodes]);

  const titles = useMemo(() => nodes.filter((n) => n.kind === "markdown").map((n) => n.title), [nodes]);
  if (!res) return <p className="text-steel">Loading…</p>;
  const { def, view } = res;
  const visible = (view.columns?.length ? view.columns.map((k) => def.properties.find((p) => p.key === k)).filter((p): p is DbProperty => !!p) : def.properties).filter(Boolean);

  const saveDef = async (next: DatabaseDef) => {
    try {
      await api.saveDatabaseDef(database, next);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const patchView = (patch: Partial<DbView>) => saveDef({ ...def, views: def.views.map((v) => (v.name === view.name ? { ...v, ...patch } : v)) });

  const setCell = (row: DbRow, key: string, value: unknown) => setCells(row, { [key]: value });
  const setCells = async (row: DbRow, values: Record<string, unknown>) => {
    try {
      await api.setRowValues(database, row.id, values);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const addRow = async (title: string, group: string | null, extra: Record<string, unknown> = {}) => {
    try {
      const values: Record<string, unknown> = { ...extra };
      if (group !== null && view.group_by) values[view.group_by] = group;
      await api.addRow(database, title, values);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const cell = (r: DbRow, p: DbProperty) => {
    const editable = !r.checkbox && !(def.source.work && ["done", "days_until_due"].includes(p.key)) && p.type !== "formula" && p.type !== "rollup";
    const editing = edit?.row === r.id && edit.key === p.key;
    if (p.type === "checkbox")
      return (
        <input type="checkbox" disabled={!editable} checked={!!r.values[p.key]} onChange={(e) => void setCell(r, p.key, e.target.checked)} aria-label={`${p.name} of ${r.title}`} className="size-3.5 accent-verified" />
      );
    if (editing)
      return (
        <CellEditor
          p={p}
          v={r.values[p.key]}
          nodes={titles}
          onDone={(next) => {
            setEdit(null);
            if (next !== undefined) void setCell(r, p.key, next);
          }}
        />
      );
    return (
      <button
        onClick={() => editable && setEdit({ row: r.id, key: p.key })}
        title={editable ? undefined : res.errors[p.key] ?? "Computed"}
        className={`flex h-8 w-full min-w-0 items-center text-left ${editable ? "hover:bg-graphite" : "cursor-default"} ${res.errors[p.key] ? "text-amber" : ""}`}
      >
        <Value p={p} v={r.values[p.key]} />
      </button>
    );
  };

  const header = (p: DbProperty) => (
    <div key={p.key} className="relative">
      <button onClick={() => setMenu(menu === p.key ? null : p.key)} className="flex h-9 w-full items-center gap-1.5 truncate text-left text-steel hover:text-bone">
        {p.name}
        {view.sort?.[0]?.key === p.key && <span className="text-[11px]">{view.sort[0].desc ? "↓" : "↑"}</span>}
        <span className="font-mono text-[10px] text-dim">{p.type === "formula" ? "ƒ" : p.type === "rollup" ? "Σ" : ""}</span>
      </button>
      {menu === p.key && (
        <PropertyMenu
          p={p}
          def={def}
          view={view}
          onClose={() => setMenu(null)}
          onSort={(desc) => {
            setMenu(null);
            void patchView({ sort: [{ key: p.key, desc }] });
          }}
          onSave={(next, hide) => {
            setMenu(null);
            if (hide) {
              const cols = (view.columns?.length ? view.columns : def.properties.map((x) => x.key)).filter((k) => k !== p.key);
              void patchView({ columns: cols });
            } else if (next === null) void saveDef({ ...def, properties: def.properties.filter((x) => x.key !== p.key), views: def.views.map((v) => ({ ...v, columns: v.columns?.filter((c) => c !== p.key) })) });
            else void saveDef({ ...def, properties: def.properties.map((x) => (x.key === p.key ? next : x)) });
          }}
        />
      )}
    </div>
  );

  const cols = `minmax(220px, 1.6fr) ${visible.map((p) => (p.type === "checkbox" ? "72px" : "minmax(120px, 1fr)")).join(" ")} 40px`;

  const card = (r: DbRow, compact = false) => {
    const tags = visible.filter((p) => (p.type === "multi_select" || p.type === "select") && p.key !== view.group_by);
    const rest = visible.filter((p) => !tags.includes(p) && p.key !== view.group_by && r.values[p.key] !== null && r.values[p.key] !== undefined && r.values[p.key] !== "");
    return (
      <div
        key={r.id}
        draggable={view.kind === "board" && !r.checkbox}
        onDragStart={(e) => {
          setDrag(r.id);
          e.dataTransfer.setData("text/plain", r.id);
        }}
        onDragEnd={() => setDrag(null)}
        onClick={() => void openDoc(r.id, { checkboxSource: r.checkbox })}
        className={`flex cursor-pointer flex-col gap-2 border border-rule bg-carbon hover:border-steel ${drag === r.id ? "opacity-40" : ""}`}
      >
        {r.cover && <img src={assetUrl(vault, r.cover)} alt="" className={`w-full object-cover ${compact ? "h-28" : "h-40"}`} draggable={false} />}
        <div className="flex flex-col gap-1.5 px-3 pt-2 pb-2.5">
          {tags.map((p) => (list(r.values[p.key]).length ? <Tags key={p.key} p={p} v={r.values[p.key]} /> : null))}
          <span className="leading-snug text-bone">{r.title}</span>
          {rest.slice(0, 4).map((p) => (
            <span key={p.key} className="flex justify-between gap-3 text-[12px] text-steel">
              <span className="truncate">{p.name}</span>
              <Value p={p} v={r.values[p.key]} />
            </span>
          ))}
          {r.checklist && r.checklist[1] > 0 && (
            <span className="flex items-center gap-2 text-[12px] text-steel">
              <span className="h-px flex-1 bg-rule">
                <span className="block h-px bg-verified" style={{ width: `${(r.checklist[0] / r.checklist[1]) * 100}%` }} />
              </span>
              <span className="font-mono">
                {r.checklist[0]}/{r.checklist[1]}
              </span>
            </span>
          )}
        </div>
      </div>
    );
  };

  const groupProp = def.properties.find((p) => p.key === view.group_by);
  const dates = def.properties.filter((p) => p.type === "date");
  const colorProp = def.properties.find((p) => p.type === "select");
  const rowColor = (r: DbRow) => {
    const v = colorProp ? list(r.values[colorProp.key])[0] : undefined;
    return v ? optionColor(colorProp, v) : null;
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div role="tablist" aria-label="Views" className="flex gap-5">
          {def.views.map((v) => (
            <button key={v.name} role="tab" aria-selected={v.name === view.name} onClick={() => setViewName(v.name)} className={`border-b pb-1 ${v.name === view.name ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}>
              {v.name}
            </button>
          ))}
          <span className="relative">
            <TextAction muted onClick={() => setPanel(panel === "addView" ? null : "addView")}>
              + View
            </TextAction>
            {panel === "addView" && (
              <Popover onClose={() => setPanel(null)}>
                {(["table", "board", "gallery", "list", "calendar", "timeline"] as const).map((k) => (
                  <TextAction
                    key={k}
                    onClick={() => {
                      setPanel(null);
                      const name = `${k[0].toUpperCase()}${k.slice(1)}${def.views.some((v) => v.name.toLowerCase() === k) ? ` ${def.views.length + 1}` : ""}`;
                      const groupBy = def.properties.find((p) => p.type === "select")?.key;
                      void saveDef({ ...def, views: [...def.views, { name, kind: k, group_by: k === "board" ? groupBy : undefined }] }).then(() => setViewName(name));
                    }}
                  >
                    {k === "board"
                      ? "Board (cards by a select property)"
                      : k === "gallery"
                        ? "Gallery (cards with covers)"
                        : k === "list"
                          ? "List"
                          : k === "calendar"
                            ? "Calendar (rows on a month by a date)"
                            : k === "timeline"
                              ? "Timeline (bars from a start to an end date)"
                              : "Table"}
                  </TextAction>
                ))}
              </Popover>
            )}
          </span>
        </div>
        <span className="flex-1" />
        {view.kind === "board" && (
          <label className="flex items-center gap-2 text-steel">
            Group by
            <select value={view.group_by ?? ""} onChange={(e) => void patchView({ group_by: e.target.value })} className="h-7 border border-rule bg-void px-1 text-[13px] text-bone outline-none">
              {def.properties
                .filter((p) => p.type === "select" || p.type === "multi_select" || p.type === "person" || p.type === "checkbox")
                .map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {(view.kind === "calendar" || view.kind === "timeline") && (
          <>
            <label className="flex items-center gap-2 text-steel">
              {view.kind === "timeline" ? "Start" : "Date"}
              <select value={view.date_by ?? ""} onChange={(e) => void patchView({ date_by: e.target.value || undefined })} className="h-7 border border-rule bg-void px-1 text-[13px] text-bone outline-none">
                {dates.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {view.kind === "timeline" && (
              <label className="flex items-center gap-2 text-steel">
                End
                <select value={view.end_by ?? ""} onChange={(e) => void patchView({ end_by: e.target.value || undefined })} className="h-7 border border-rule bg-void px-1 text-[13px] text-bone outline-none">
                  <option value="">One day</option>
                  {dates
                    .filter((p) => p.key !== view.date_by)
                    .map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </>
        )}
        <span className="relative">
          <TextAction muted onClick={() => setPanel(panel === "filter" ? null : "filter")}>
            Filter{view.filter?.length ? ` · ${view.filter.length}` : ""}
          </TextAction>
          {panel === "filter" && <FilterPanel def={def} view={view} onSave={(f) => void patchView({ filter: f })} onClose={() => setPanel(null)} />}
        </span>
        <TextAction muted onClick={() => void navigator.clipboard.writeText(res.markdown).then(() => notify("View copied as Markdown"))}>
          Copy for an AI
        </TextAction>
        {embedded ? (
          <TextAction onClick={() => setNewTitle({ group: null, title: "" })}>+ Row</TextAction>
        ) : (
          <PrimaryButton onClick={() => setNewTitle({ group: null, title: "" })} className="h-9 px-4 text-[14px]">
            New row
          </PrimaryButton>
        )}
      </div>

      {newTitle && newTitle.group === null && view.kind !== "board" && (
        <input
          autoFocus
          value={newTitle.title}
          onChange={(e) => setNewTitle({ ...newTitle, title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newTitle.title.trim()) {
              void addRow(newTitle.title, null);
              setNewTitle(null);
            }
            if (e.key === "Escape") setNewTitle(null);
          }}
          onBlur={() => setNewTitle(null)}
          placeholder="Title of the new row, ⏎ to add"
          aria-label="New row title"
          className="focus-line selectable border-b border-signal bg-transparent py-2 text-bone outline-none placeholder:text-steel"
        />
      )}

      {view.kind === "table" && (
        <div className="overflow-x-auto">
          <div className="min-w-max">
            <div className="grid border-y border-line" style={{ gridTemplateColumns: cols }}>
              <span className="flex h-9 items-center text-steel">Title</span>
              {visible.map((p) => header(p))}
              <span className="relative">
                <button onClick={() => setPanel(panel === "addProp" ? null : "addProp")} aria-label="Add a property" className="h-9 w-full text-steel hover:text-bone">
                  +
                </button>
                {panel === "addProp" && (
                  <AddProperty
                    onAdd={(p) => {
                      setPanel(null);
                      void saveDef({ ...def, properties: [...def.properties, p], views: def.views.map((v) => (v.columns?.length ? { ...v, columns: [...v.columns, p.key] } : v)) });
                    }}
                    taken={def.properties.map((p) => p.key)}
                    onClose={() => setPanel(null)}
                  />
                )}
              </span>
            </div>
            {res.rows.map((r) => (
              <div key={r.id} className="grid items-center border-b border-line" style={{ gridTemplateColumns: cols }}>
                <button onClick={() => void openDoc(r.id, { checkboxSource: r.checkbox })} className="flex h-8 min-w-0 items-center gap-2 truncate pr-3 text-left text-bone hover:text-signal">
                  {r.title}
                  {r.checklist && r.checklist[1] > 0 && (
                    <span className="font-mono text-[11px] text-steel">
                      {r.checklist[0]}/{r.checklist[1]}
                    </span>
                  )}
                </button>
                {visible.map((p) => (
                  <div key={p.key} className="min-w-0 pr-3">
                    {cell(r, p)}
                  </div>
                ))}
                <span />
              </div>
            ))}
            {res.rows.length === 0 && <p className="py-4 text-steel">No rows{view.filter?.length ? " match the filter" : " yet"}.</p>}
          </div>
        </div>
      )}

      {view.kind === "board" && (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {res.groups.map((g) => (
            <div
              key={g.value ?? "—"}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData("text/plain");
                const row = res.rows.find((r) => r.id === id);
                if (row && view.group_by) void setCell(row, view.group_by, groupProp?.type === "multi_select" ? (g.value ? [g.value] : null) : g.value);
              }}
              className="flex w-[272px] shrink-0 flex-col gap-2"
            >
              <span className="flex items-center gap-2 border-b border-line pb-2 text-steel">
                {g.value && <span aria-hidden="true" className="size-2" style={{ background: optionColor(groupProp, g.value) }} />}
                <span className="text-bone">{g.value ?? `No ${groupProp?.name.toLowerCase() ?? "value"}`}</span>
                <span className="font-mono text-[12px]">{g.rows.length}</span>
              </span>
              {g.rows.map((i) => card(res.rows[i], true))}
              {newTitle?.group === (g.value ?? "") ? (
                <input
                  autoFocus
                  value={newTitle.title}
                  onChange={(e) => setNewTitle({ ...newTitle, title: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newTitle.title.trim()) {
                      void addRow(newTitle.title, g.value);
                      setNewTitle({ group: g.value ?? "", title: "" });
                    }
                    if (e.key === "Escape") setNewTitle(null);
                  }}
                  onBlur={() => setNewTitle(null)}
                  placeholder="Card title, ⏎"
                  aria-label="New card title"
                  className="selectable border border-signal bg-void px-3 py-2 text-bone outline-none"
                />
              ) : (
                <TextAction muted className="self-start" onClick={() => setNewTitle({ group: g.value ?? "", title: "" })}>
                  + Add a card
                </TextAction>
              )}
            </div>
          ))}
        </div>
      )}

      {view.kind === "calendar" && (
        <CalendarView rows={res.rows} dateBy={view.date_by} onOpen={(id) => void openDoc(id)} onSet={(r, v) => void setCells(r, v)} onAdd={(t, v) => void addRow(t, null, v)} color={rowColor} />
      )}
      {view.kind === "timeline" && (
        <TimelineView rows={res.rows} dateBy={view.date_by} endBy={view.end_by} onOpen={(id) => void openDoc(id)} onSet={(r, v) => void setCells(r, v)} onAdd={(t, v) => void addRow(t, null, v)} color={rowColor} />
      )}

      {view.kind === "gallery" && <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">{res.rows.map((r) => card(r))}</div>}

      {view.kind === "list" && (
        <div className="flex flex-col border-t border-line">
          {res.rows.map((r) => (
            <button key={r.id} onClick={() => void openDoc(r.id, { checkboxSource: r.checkbox })} className="flex items-center justify-between gap-6 border-b border-line py-2.5 text-left hover:text-signal">
              <span className="truncate">{r.title}</span>
              <span className="flex shrink-0 gap-6 text-[13px] text-steel">
                {visible.slice(0, 3).map((p) => (
                  <Value key={p.key} p={p} v={r.values[p.key]} />
                ))}
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="font-mono text-[12px] text-dim">
        {res.rows.length} rows · rows live in <span className="text-steel">{def.source.folder ?? [def.source.type, def.source.client, def.source.tag].filter(Boolean).join(" · ")}</span>
      </p>
    </div>
  );
}

function AddProperty({ onAdd, taken, onClose }: { onAdd: (p: DbProperty) => void; taken: string[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<DbProperty["type"]>("text");
  const key = (() => {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "") || "property";
    let k = base;
    for (let i = 2; taken.includes(k); i++) k = `${base}_${i}`;
    return k;
  })();
  return (
    <Popover onClose={onClose}>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Property name" aria-label="Property name" className={field} />
      <select value={type} onChange={(e) => setType(e.target.value as DbProperty["type"])} aria-label="Type" className={field}>
        {TYPES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
      <span className="text-[12px] text-dim">
        Stored as <span className="font-mono">{key}</span> in each row’s frontmatter.
      </span>
      <TextAction onClick={() => name.trim() && onAdd({ key, name: name.trim(), type, options: type === "select" || type === "multi_select" ? [] : undefined })}>Add property</TextAction>
    </Popover>
  );
}

function FilterPanel({ def, view, onSave, onClose }: { def: DatabaseDef; view: DbView; onSave: (f: DbFilter[]) => void; onClose: () => void }) {
  const [rows, setRows] = useState<DbFilter[]>(view.filter ?? []);
  const keys = [{ key: "title", name: "Title" }, ...def.properties];
  return (
    <Popover onClose={onClose}>
      {rows.map((f, i) => (
        <span key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-1.5">
          <select value={f.key} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} aria-label="Property" className={field}>
            {keys.map((k) => (
              <option key={k.key} value={k.key}>
                {k.name}
              </option>
            ))}
          </select>
          <select value={f.op} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))} aria-label="Condition" className={field}>
            {OPS.map(([id, l]) => (
              <option key={id} value={id}>
                {l}
              </option>
            ))}
          </select>
          <input value={String(f.value ?? "")} disabled={f.op === "empty" || f.op === "not_empty"} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} aria-label="Value" className={field} />
          <button aria-label="Remove condition" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="px-1 text-steel hover:text-bone">
            ×
          </button>
        </span>
      ))}
      <span className="flex gap-4">
        <TextAction muted onClick={() => setRows([...rows, { key: keys[1]?.key ?? "title", op: "eq", value: "" }])}>
          + Condition
        </TextAction>
        <TextAction onClick={() => onSave(rows)}>Apply</TextAction>
      </span>
    </Popover>
  );
}
