// The Outline column (Obsidian's outline and outgoing-links panes): the
// headings of the open note (click to jump, the section in view marked) and
// the notes it links to, live while typing. A quiet list, no cards.
import { useSyncExternalStore } from "react";
import { cleanTitle } from "../lib/format";
import { outlineStore } from "./outlineStore";
import { useSlate } from "../lib/store";

export function OutlinePanel({ noteId, onOpen }: { noteId: string | null; onOpen: (reference: string) => void }) {
  const s = useSyncExternalStore(outlineStore.subscribe, outlineStore.get);
  const nodes = useSlate((st) => st.nodes);
  const titleOf = (target: string) => {
    const t = target.toLowerCase().replace(/\.md$/, "");
    const n = nodes.find((x) => x.title.toLowerCase() === t || x.path.toLowerCase().replace(/\.(md|canvas\.json)$/, "") === t || x.path.toLowerCase() === t);
    return n ? n.title : (target.split("/").pop() ?? target).replace(/\.(md|canvas\.json)$/, "");
  };
  const live = s.noteId === noteId;
  const headings = live ? s.headings : [];
  const links = live ? s.links : [];
  const min = headings.reduce((m, h) => Math.min(m, h.level), 6);
  return (
    <div className="flex flex-col gap-8">
      <nav aria-label="Outline" className="flex flex-col">
        <span className="flex justify-between pb-2 text-steel">
          Outline <span className="font-mono text-[12px]">{headings.length}</span>
        </span>
        {headings.length ? (
          <ol className="m-0 flex list-none flex-col border-t border-line p-0 pt-1.5">
            {headings.map((h, i) => (
              <li key={`${h.pos}-${i}`}>
                <button
                  type="button"
                  onClick={() => s.jump(h.pos)}
                  aria-current={i === s.active ? "location" : undefined}
                  className={`outline-row w-full truncate py-1 text-left text-[14px] transition-colors duration-150 hover:text-bone ${i === s.active ? "is-active text-bone" : h.level <= min ? "text-soft" : "text-steel"}`}
                  style={{ paddingLeft: `${(h.level - min) * 14 + 10}px` }}
                  title={h.text}
                >
                  {h.text || "Untitled heading"}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <span className="border-t border-line py-2.5 text-steel">No headings</span>
        )}
      </nav>
      <div className="flex flex-col">
        <span className="flex justify-between pb-2 text-steel">
          Outgoing <span className="font-mono text-[12px]">{links.length}</span>
        </span>
        {links.length ? (
          links.map((l, i) => {
            const ref = l.sub ? `${l.target}#${l.sub}` : l.target;
            return (
              <button
                key={`${ref}-${l.embed}`}
                type="button"
                onClick={() => onOpen(ref)}
                className={`flex justify-between gap-3 border-t border-line py-2.5 text-left hover:text-signal ${i === links.length - 1 ? "border-b" : ""}`}
              >
                <span className="truncate">
                  {cleanTitle(titleOf(l.target))}
                  {l.sub ? <span className="text-steel"> › {l.sub.replace(/^\^/, "")}</span> : null}
                </span>
                <span className="shrink-0 text-steel">{l.embed ? "embed" : "link"}</span>
              </button>
            );
          })
        ) : (
          <span className="border-t border-line py-2.5 text-steel">None</span>
        )}
      </div>
    </div>
  );
}
