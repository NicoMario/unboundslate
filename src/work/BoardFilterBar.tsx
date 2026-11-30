// Board v4 filter bar: one text field (`f` or `/`), facets as text menus
// (assignee, tag, client, due), "only mine" (`q`), dim or hide, clear (`x`
// in the empty field), and saved views stored in the vault.
import { forwardRef, useState } from "react";
import { NONE, tagColor } from "./columns";
import { filterActive, type BoardFilter, type DueFilter } from "./boardModel";
import { BoardPicker, type PickOption } from "./BoardPicker";
import type { SavedView } from "./boardPrefs";

const DUE: { key: DueFilter; label: string }[] = [
  { key: "", label: "Any date" },
  { key: "overdue", label: "Overdue" },
  { key: "soon", label: "Due within a day" },
  { key: "week", label: "Due this week" },
  { key: "none", label: "No due date" },
];

type Facet = "assignee" | "tag" | "client" | "due" | "views";

export const BoardFilterBar = forwardRef<
  HTMLInputElement,
  {
    filter: BoardFilter;
    onChange: (f: BoardFilter) => void;
    people: string[];
    tags: string[];
    clients: string[];
    matching: number;
    total: number;
    views: SavedView[];
    onSave: (name: string) => void;
    onApply: (v: SavedView) => void;
    onDelete: (slug: string) => void;
    onExit: (jumpToMatch: boolean) => void;
  }
>(function BoardFilterBar(p, ref) {
  const [facet, setFacet] = useState<{ kind: Facet; rect: DOMRect } | null>(null);
  const [naming, setNaming] = useState(false);
  const [applied, setApplied] = useState<SavedView | null>(null);
  const f = p.filter;
  const active = filterActive(f);
  const set = (patch: Partial<BoardFilter>) => p.onChange({ ...f, ...patch });
  const open = (kind: Facet) => (e: React.MouseEvent) => setFacet({ kind, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() });

  const options: Record<Facet, PickOption[]> = {
    assignee: [{ key: NONE, label: "Unassigned", on: f.assignee === NONE }, ...p.people.map((x) => ({ key: x, label: x, on: f.assignee === x }))],
    tag: p.tags.map((t) => ({ key: t, label: t, swatch: tagColor(t), on: f.tag === t })),
    client: p.clients.map((c) => ({ key: c, label: c, on: f.client === c })),
    due: DUE.map((d) => ({ key: d.key, label: d.label, on: f.due === d.key })),
    views: p.views.map((v) => ({ key: v.slug, label: v.name })),
  };
  const facetLabel = (kind: Exclude<Facet, "views">, value: string | null, empty: string) => (
    <button onClick={open(kind)} aria-haspopup="dialog" className={value !== null && (value !== "" || kind === "assignee") ? "text-bone" : "hover:text-bone"}>
      {value !== null && (value !== "" || kind === "assignee") ? (kind === "assignee" && value === NONE ? "Unassigned" : kind === "due" ? DUE.find((d) => d.key === value)?.label : value) : empty}
      <span className="ml-1 text-dim">▾</span>
    </button>
  );

  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 text-steel">
      <label className={`flex w-[200px] items-baseline gap-2 border-b py-1 ${active ? "border-signal" : "border-rule"} focus-within:border-signal`}>
        <span className="font-mono text-[12px] text-dim" aria-hidden="true">
          f
        </span>
        <input
          ref={ref}
          value={f.text}
          aria-label="Filter cards"
          placeholder="Filter cards"
          title="Find a title, issue number or source note · Enter to jump"
          onChange={(e) => set({ text: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape" || e.key === "Enter") {
              e.preventDefault();
              p.onExit(e.key === "Enter");
            } else if (e.key === "x" && !f.text) {
              e.preventDefault();
              p.onChange({ ...f, text: "", assignee: null, tag: null, client: null, due: "", mine: false, cycle: null });
            }
          }}
          className="focus-line min-w-0 flex-1 bg-transparent text-bone outline-none placeholder:text-dim focus-visible:outline-none"
        />
      </label>
      {facetLabel("assignee", f.assignee, "Assignee")}
      {facetLabel("tag", f.tag, "Tag")}
      {facetLabel("client", f.client, "Client")}
      {facetLabel("due", f.due, "Due")}
      <button aria-pressed={f.mine} onClick={() => set({ mine: !f.mine })} className={f.mine ? "text-bone" : "hover:text-bone"} title="Only my cards (q)">
        Only mine
      </button>
      {active && (
        <>
          <span className="font-mono text-[12px] text-dim">
            {p.matching}/{p.total}
          </span>
          <button onClick={() => set({ hide: !f.hide })} className="hover:text-bone" title="Dim or hide the cards that do not match">
            {f.hide ? "Show others" : "Hide others"}
          </button>
          <button onClick={() => p.onChange({ ...f, text: "", assignee: null, tag: null, client: null, due: "", mine: false, cycle: null })} className="hover:text-bone" title="Clear (x in the empty field)">
            Clear
          </button>
        </>
      )}
      <span className="flex-1" />
      {naming ? (
        <input
          autoFocus
          aria-label="Name of the view"
          placeholder="View name"
          onKeyDown={(e) => {
            e.stopPropagation();
            const v = (e.target as HTMLInputElement).value.trim();
            if (e.key === "Enter" && v) {
              p.onSave(v);
              setNaming(false);
            } else if (e.key === "Escape") setNaming(false);
          }}
          onBlur={() => setNaming(false)}
          className="focus-line w-36 border-b border-signal bg-transparent py-0.5 text-bone outline-none placeholder:text-dim"
        />
      ) : (
        active && (
          <button onClick={() => setNaming(true)} className="hover:text-bone">
            Save view
          </button>
        )
      )}
      {applied && p.views.some((v) => v.slug === applied.slug) && (
        <button
          onClick={() => {
            p.onDelete(applied.slug);
            setApplied(null);
          }}
          className="hover:text-bone"
          title={`Delete the saved view “${applied.name}”`}
        >
          Delete “{applied.name}”
        </button>
      )}
      {p.views.length > 0 && (
        <button onClick={open("views")} aria-haspopup="dialog" className="hover:text-bone">
          Views <span className="font-mono text-[12px] text-dim">{p.views.length}</span>
          <span className="ml-1 text-dim">▾</span>
        </button>
      )}
      {facet && (
        <BoardPicker
          title={facet.kind === "views" ? "Saved views" : facet.kind[0].toUpperCase() + facet.kind.slice(1)}
          options={options[facet.kind]}
          anchor={new DOMRect(facet.rect.left - facet.rect.width - 8, facet.rect.bottom + 6, facet.rect.width, 0)}
          onClose={() => setFacet(null)}
          onPick={(key) => {
            const k = facet.kind;
            setFacet(null);
            if (k === "views") {
              const v = p.views.find((x) => x.slug === key);
              if (v) {
                setApplied(v);
                p.onApply(v);
              }
            } else if (k === "due") set({ due: key as DueFilter });
            else set({ [k]: f[k] === key ? null : key });
          }}
        />
      )}
    </div>
  );
});
