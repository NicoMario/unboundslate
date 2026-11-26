// --- content --- The template picker (library v2): a calm full-width sheet
// over the lower part of the stage. Categories as a text row, a search
// field, a grid of templates whose thumbnails are drawn from the template
// data (not images), and the facilitation script of the template under the
// pointer on the right. One click on a template places it and puts the
// cursor in its first prompt sticky; typing replaces the prompt.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "../../lib/api";
import { PrimaryButton, TextAction } from "../../components/ui";
import { bounds } from "../model";
import { PAPER } from "../stage";
import { shapeDef } from "../shapes";
import { CATALOG, CATEGORIES, searchTemplates, userTemplate, type BoardTemplate, type Category, type TemplateMeta } from ".";
import { boardAi, type SavedTemplate } from "../ai/api";
import { inTauri } from "../../lib/api";

const MODE: Record<string, string> = { silent: "silent", private: "private", discuss: "together", vote: "vote", cluster: "cluster", present: "present" };

/** A template drawn small from its own data. */
export const Thumbnail = memo(function Thumbnail({ t, className = "" }: { t: BoardTemplate; className?: string }) {
  const r = useMemo(() => {
    let i = 0;
    return t.build(0, 0, (p) => `${p}-${i++}`);
  }, [t]);
  const b = bounds(r.nodes) ?? { x: 0, y: 0, width: 1, height: 1 };
  const pad = Math.max(b.width, b.height) * 0.05;
  const vb = `${b.x - pad} ${b.y - pad} ${b.width + 2 * pad} ${b.height + 2 * pad}`;
  const byId = new Map(r.nodes.map((n) => [n.id, n]));
  const draw = (n: CanvasNode) => {
    switch (n.type) {
      case "group":
        return <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} fill="none" stroke="var(--color-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
      case "sticky":
        return <rect key={n.id} x={n.x} y={n.y} width={n.width} height={n.height} fill={PAPER[n.color ?? ""] ?? PAPER[""]} opacity={n.prompt ? 0.62 : 1} />;
      case "text": {
        const fs = n.style?.fontSize ?? 16;
        const w = Math.min(n.width, (n.text ?? "").length * fs * 0.5);
        return <rect key={n.id} x={n.x} y={n.y + fs * 0.2} width={w} height={fs * 0.62} fill="var(--color-steel)" opacity={fs > 24 ? 0.9 : 0.45} />;
      }
      case "shape": {
        const def = shapeDef(n.shape);
        return <path key={n.id} d={def.path(n.width, n.height)} transform={`translate(${n.x} ${n.y})`} fill="none" stroke="var(--color-soft)" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />;
      }
      case "table": {
        const rows = n.cells?.length ?? 1;
        const cols = n.cells?.[0]?.length ?? 1;
        return (
          <g key={n.id} stroke="var(--color-edge)" strokeWidth={1} fill="none">
            <rect x={n.x} y={n.y} width={n.width} height={n.height} vectorEffect="non-scaling-stroke" />
            {Array.from({ length: rows - 1 }, (_, i) => (
              <line key={`r${i}`} x1={n.x} x2={n.x + n.width} y1={n.y + ((i + 1) * n.height) / rows} y2={n.y + ((i + 1) * n.height) / rows} vectorEffect="non-scaling-stroke" />
            ))}
            {Array.from({ length: cols - 1 }, (_, i) => (
              <line key={`c${i}`} y1={n.y} y2={n.y + n.height} x1={n.x + ((i + 1) * n.width) / cols} x2={n.x + ((i + 1) * n.width) / cols} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
        );
      }
      case "icon":
        return <circle key={n.id} cx={n.x + n.width / 2} cy={n.y + n.width / 2} r={n.width / 3} fill="none" stroke="var(--color-soft)" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />;
      default:
        return null;
    }
  };
  return (
    <svg viewBox={vb} preserveAspectRatio="xMidYMid meet" className={className} aria-hidden="true">
      {r.nodes.filter((n) => n.type === "group").map(draw)}
      {r.edges.map((e) => {
        const a = byId.get(e.fromNode);
        const c = byId.get(e.toNode);
        if (!a || !c) return null;
        return <line key={e.id} x1={a.x + a.width / 2} y1={a.y + a.height / 2} x2={c.x + c.width / 2} y2={c.y + c.height / 2} stroke="var(--color-wire-dim)" strokeWidth={1} vectorEffect="non-scaling-stroke" />;
      })}
      {r.nodes.filter((n) => n.type !== "group").map(draw)}
    </svg>
  );
});

const people = (g: [number, number]) => (g[0] === g[1] ? `${g[0]}` : `${g[0]}–${g[1]}`);

interface Props {
  hasSelection: boolean;
  onPick: (t: BoardTemplate) => void;
  onSave: (meta: TemplateMeta, selection: boolean) => Promise<void>;
  onClose: () => void;
}

export function TemplatePicker({ hasSelection, onPick, onSave, onClose }: Props) {
  const [saved, setSaved] = useState<SavedTemplate[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!inTauri) return;
    boardAi
      .templates()
      .then(setSaved)
      .catch(() => setSaved([]));
  }, [version]);
  const [cat, setCat] = useState<Category | "All" | "Mine">("All");
  const [q, setQ] = useState("");
  const all = useMemo(() => [...CATALOG, ...saved.map(userTemplate)], [saved]);
  const mine = useMemo(() => all.filter((t) => t.path), [all]);
  const list = useMemo(() => (cat === "Mine" ? searchTemplates(mine, q, "All") : searchTemplates(all, q, cat)), [all, mine, q, cat]);
  const [focus, setFocus] = useState<BoardTemplate | null>(null);
  const shown = focus && list.includes(focus) ? focus : list[0] ?? null;
  const [saving, setSaving] = useState<null | { name: string; category: Category; minutes: string; purpose: string; selection: boolean }>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus({ preventScroll: true }), []);

  const tabs: (Category | "All" | "Mine")[] = ["All", ...CATEGORIES, ...(mine.length ? (["Mine"] as const) : [])];
  return (
    <div
      role="dialog"
      aria-label="Templates"
      data-overlay=""
      className="absolute inset-x-0 bottom-0 z-40 flex h-[min(80%,780px)] flex-col border-t border-rule"
      style={{ background: "var(--stage)" }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
        if (e.key === "Enter" && shown && !saving && (e.target as HTMLElement).tagName === "INPUT") onPick(shown);
      }}
    >
      <div className="flex h-14 shrink-0 items-center gap-6 border-b border-line px-8">
        <span className="text-[17px] font-light text-bone">Templates</span>
        <nav aria-label="Template categories" className="flex min-w-0 flex-1 items-center gap-5 overflow-x-auto whitespace-nowrap text-[13px]">
          {tabs.map((c) => (
            <button key={c} aria-pressed={cat === c} onClick={() => setCat(c)} className={`relative py-1 transition-colors duration-150 ${cat === c ? "text-bone" : "text-steel hover:text-bone"}`}>
              {c}
              {cat === c && <span aria-hidden="true" className="absolute inset-x-0 -bottom-px h-px bg-signal" />}
            </button>
          ))}
        </nav>
        <input
          ref={search}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search templates"
          aria-label="Search templates"
          className="focus-line w-56 border-b border-rule bg-transparent py-1 text-[14px] text-bone outline-none placeholder:text-dim"
        />
        <TextAction muted onClick={() => setSaving({ name: "", category: "Planning", minutes: "30", purpose: "", selection: hasSelection })}>
          {hasSelection ? "Save selection as template" : "Save board as template"}
        </TextAction>
        <button aria-label="Close templates" onClick={onClose} className="text-steel hover:text-bone">
          ✕
        </button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(248px,1fr))]">
            {list.map((t) => (
              <li key={t.id} className="border-r border-b border-line">
                <button
                  onClick={() => onPick(t)}
                  onPointerEnter={() => setFocus(t)}
                  onFocus={() => setFocus(t)}
                  aria-label={`${t.name}: ${t.purpose}`}
                  className={`group flex w-full flex-col gap-2 p-5 text-left transition-colors duration-150 ${shown === t ? "bg-graphite/40" : "hover:bg-graphite/40"}`}
                >
                  <span className="stage-field block aspect-[16/10] w-full overflow-hidden border border-line" style={{ backgroundImage: "none" }}>
                    <Thumbnail t={t} className="h-full w-full p-2" />
                  </span>
                  <span className="mt-1 text-[15px] text-bone">{t.name}</span>
                  <span className="font-mono text-[12px] text-dim tabular-nums">
                    {t.minutes} min · {people(t.group)} people{t.path ? " · yours" : ""}
                  </span>
                  <span className="line-clamp-2 text-[13px] leading-snug text-steel">{t.purpose}</span>
                </button>
              </li>
            ))}
            {!list.length && <li className="col-span-full p-8 text-steel">No template matches “{q}”.</li>}
          </ul>
        </div>
        <aside aria-label="Template details" className="flex w-[360px] shrink-0 flex-col border-l border-line">
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-8">
          {saving ? (
            <form
              className="flex flex-col gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!saving.name.trim()) return;
                void onSave({ name: saving.name.trim(), category: saving.category, purpose: saving.purpose.trim() || "Saved from a board.", minutes: Math.max(5, Number(saving.minutes) || 30), group: [2, 8], steps: [] }, saving.selection).then(() => {
                  setSaving(null);
                  setVersion((v) => v + 1);
                  setCat("Mine");
                });
              }}
            >
              <span className="text-[20px] font-light text-bone">{saving.selection ? "Save the selection" : "Save the board"}</span>
              <span className="text-[13px] text-steel">Stored in the vault as templates/boards/…canvas.json. Votes, reactions and authors are left out.</span>
              <label className="flex flex-col gap-1 text-[13px] text-steel">
                Name
                <input autoFocus value={saving.name} onChange={(e) => setSaving({ ...saving, name: e.target.value })} className="focus-line border-b border-rule bg-transparent py-1 text-[15px] text-bone outline-none" />
              </label>
              <label className="flex flex-col gap-1 text-[13px] text-steel">
                What it is for
                <input value={saving.purpose} onChange={(e) => setSaving({ ...saving, purpose: e.target.value })} className="focus-line border-b border-rule bg-transparent py-1 text-[15px] text-bone outline-none" />
              </label>
              <label className="flex flex-col gap-1 text-[13px] text-steel">
                Category
                <select value={saving.category} onChange={(e) => setSaving({ ...saving, category: e.target.value as Category })} className="focus-line border-b border-rule bg-transparent py-1 text-[15px] text-bone outline-none">
                  {CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[13px] text-steel">
                Minutes
                <input inputMode="numeric" value={saving.minutes} onChange={(e) => setSaving({ ...saving, minutes: e.target.value })} className="focus-line w-24 border-b border-rule bg-transparent py-1 font-mono text-[15px] text-bone outline-none" />
              </label>
              {hasSelection && (
                <label className="flex items-center gap-2 text-[13px] text-steel">
                  <input type="checkbox" checked={saving.selection} onChange={(e) => setSaving({ ...saving, selection: e.target.checked })} />
                  Only the selection
                </label>
              )}
              <div className="flex items-center gap-6">
                <PrimaryButton type="submit" disabled={!saving.name.trim()}>
                  Save template
                </PrimaryButton>
                <TextAction muted type="button" onClick={() => setSaving(null)}>
                  Cancel
                </TextAction>
              </div>
            </form>
          ) : shown ? (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-[13px] text-dim">{shown.category}</span>
                <span className="text-[22px] leading-tight font-light text-bone">{shown.name}</span>
                <span className="text-[14px] leading-snug text-soft">{shown.purpose}</span>
                {shown.credit && <span className="text-[12px] leading-snug text-dim">{shown.credit}</span>}
              </div>
              <dl className="grid grid-cols-3 border-y border-line py-3">
                {[
                  [String(shown.minutes), "minutes"],
                  [people(shown.group), "people"],
                  [String(shown.steps.length), "steps"],
                ].map(([v, l]) => (
                  <div key={l} className="flex flex-col">
                    <dd className="font-mono text-[20px] font-light text-bone tabular-nums">{v}</dd>
                    <dt className="text-[12px] text-dim">{l}</dt>
                  </div>
                ))}
              </dl>
              {shown.steps.length > 0 && (
                <ol className="flex flex-col">
                  {shown.steps.map((s, i) => (
                    <li key={i} className="grid grid-cols-[28px_1fr_auto] gap-x-2 border-b border-line py-2.5 last:border-b-0">
                      <span className="font-mono text-[12px] text-dim tabular-nums">{String(i + 1).padStart(2, "0")}</span>
                      <span className="flex flex-col gap-0.5">
                        <span className="text-[14px] text-bone">{s.title}</span>
                        <span className="text-[12px] leading-snug text-steel">{s.prompt}</span>
                      </span>
                      <span className="text-right font-mono text-[12px] text-dim tabular-nums">
                        {s.minutes}′{s.mode ? <span className="block">{MODE[s.mode]}</span> : null}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </>
          ) : null}
          </div>
          {shown && !saving && (
            <div className="shrink-0 border-t border-line px-8 py-5">
              <PrimaryButton onClick={() => onPick(shown)}>Use template</PrimaryButton>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
