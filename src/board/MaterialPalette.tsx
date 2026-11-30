import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTheme } from "../lib/theme";
import { boardToSvg } from "./exportSvg";
import { readPalette } from "./engine/paint";
import { measureWidth } from "./engine/text";
import { MATERIALS, placeMaterial, recentMaterials, type Family, type Material } from "./materials";

export const MATERIAL_MIME = "application/x-unboundslate-material";
const families: Family[] = ["Paper", "Process", "Systems", "Workshop", "Assemblies", "Walls", "Basic"];
const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function Preview({ m }: { m: Material }) {
  const theme = useTheme();
  const src = useMemo(() => {
    let id = 0;
    const doc = { version: "1.0", ...placeMaterial(m, { x: 0, y: 0 }, () => String(++id)) };
    const palette = readPalette();
    const svg = boardToSvg(doc, null, { palette, background: palette.stage, measure: measureWidth, pad: 10 });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg ?? "")}`;
  }, [m, theme]);
  return <img draggable={false} alt="" src={src} className="h-[72px] w-full object-contain" />;
}

export function MaterialPalette({ active, onPick, onClose }: { active: string | null; onPick: (id: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<Family | "All">("All");
  const [recent] = useState(recentMaterials);
  const words = normalize(query).trim().split(/\s+/);
  const matches = MATERIALS.filter(m => (family === "All" || m.family === family) && words.every(w => normalize([m.name, m.id, m.family, m.terms].join(" ")).includes(w)));
  const sections = families.map(f => ({ name: f as string, items: matches.filter(m => m.family === f) }));

  return (
    <section aria-label="Object library" className="flex w-[min(656px,92vw)] flex-col border border-rule bg-carbon shadow-lg" onPointerDown={e => e.stopPropagation()} onKeyDown={e => {
      e.stopPropagation();
      if (e.key === "Escape") onClose();
    }}>
      <div className="flex items-center gap-3 border-b border-rule px-4 py-3">
        <Search size={17} className="text-steel" />
        <input autoFocus aria-label="Search materials" placeholder="Search shapes, paper and assemblies" value={query}
          onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && matches[0]) onPick(matches[0].id); }}
          className="min-w-0 flex-1 bg-transparent text-bone outline-none placeholder:text-steel" />
        <select aria-label="Material family" value={family} onChange={e => setFamily(e.target.value as typeof family)} className="border-l border-rule bg-carbon pl-3 text-soft">
          {["All", ...families].map(f => <option key={f}>{f}</option>)}
        </select>
      </div>
      <div key={family + query} className="max-h-[min(48vh,428px)] overflow-y-auto px-4 pb-4">
        {!query.trim() && family === "All" && recent.length > 0 && <div className="flex flex-wrap items-center gap-2 border-b border-line py-2">
          <span className="mr-1 text-[12px] text-steel">Recently used</span>
          {recent.map(m => <button key={m.id} type="button" onClick={() => onPick(m.id)}
            className="focus-line border border-rule px-2 py-1 text-[12px] text-soft hover:border-steel">{m.name}</button>)}
        </div>}
        {sections.filter(s => s.items.length).map(s => <div key={s.name}>
          <h3 className="pb-2 pt-3 text-[13px] font-medium text-soft">{s.name}</h3>
          <div className="grid grid-cols-4 gap-2">
            {s.items.map(m => <button type="button" key={m.id} aria-label={m.name} aria-pressed={active === m.id} draggable
              onDragStart={e => e.dataTransfer.setData(MATERIAL_MIME, m.id)} onClick={() => onPick(m.id)}
              className={`focus-line border p-1.5 text-left hover:border-steel ${active === m.id ? "border-signal" : "border-rule"}`}>
              <div style={{ background: "var(--stage)" }}><Preview m={m}/></div>
              <span className="block px-1 pt-1.5 text-[12px] leading-tight text-bone">{m.name}</span>
            </button>)}
          </div>
        </div>)}
        {!matches.length && <p className="py-4 text-soft">No matching material.</p>}
      </div>
    </section>
  );
}
