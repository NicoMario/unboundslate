import { useState } from "react";
import type { CanvasDoc } from "../../lib/api";
import { changed, type Cause, type Proposal } from "./workshop";

export function ProposalReview({
  doc,
  proposal,
  busy,
  accept,
  discard,
}: {
  doc: CanvasDoc;
  proposal: Proposal;
  busy: boolean;
  accept: (rows: Cause[]) => void;
  discard: () => void;
}) {
  const [rows, setRows] = useState(() => proposal.rows.map((r) => ({ ...r, members: [...r.members] })));
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [omitted, setOmitted] = useState(new Set<number>());
  const memberKey = (i: number, id: string) => (proposal.kind === "action" ? i + "/" + id : id);
  const move = (id: string, index: number) => {
    setRows((current) =>
      current.map((r, i) => ({ ...r, members: i === index ? [...r.members.filter((m) => m !== id), id] : r.members.filter((m) => m !== id) })),
    );
  };
  const selected = rows
    .map((r, i) => ({
      ...r,
      label: r.label.trim(),
      members: r.members.filter((id) => !excluded.has(memberKey(i, id)) && !changed(doc, proposal, id)),
    }))
    .filter((r, i) => r.members.length && !omitted.has(i));
  return (
    <section className="ws-review" aria-label="Vorschlag prüfen">
      <p className="ws-kicker">Private Vorschau · {proposal.source}</p>
      <h2>{proposal.kind === "group" ? "Gruppierung prüfen" : "Maßnahmen prüfen"}</h2>
      <p>
        {proposal.kind === "group"
          ? "Beiträge zwischen Ursachen verschieben oder für die Teilannahme abwählen."
          : "Vorgeschlagene Maßnahmen und Ursprungsbeiträge auswählen."}
      </p>
      <div className="ws-groups">
        {rows.map((r, i) => (
          <section
            className="ws-group"
            key={i}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData("text/plain");
              if (proposal.kind === "group" && proposal.before.some((b) => b.id === id)) move(id, i);
            }}
          >
            <label>
              <input
                type="checkbox"
                checked={!omitted.has(i)}
                onChange={() =>
                  setOmitted((old) => {
                    const n = new Set(old);
                    if (n.has(i)) n.delete(i);
                    else n.add(i);
                    return n;
                  })
                }
              />{" "}
              {proposal.kind === "action" ? "Maßnahme" : "Ursache"} übernehmen
            </label>
            <input
              aria-label={`Vorschlag ${i + 1}`}
              value={r.label}
              onChange={(e) => setRows(rows.map((g, k) => (i === k ? { ...g, label: e.target.value } : g)))}
            />
            <div className="ws-cards">
              {r.members.map((id) => {
                const key = memberKey(i, id);
                const stale = changed(doc, proposal, id);
                const before = proposal.before.find((n) => n.id === id);
                return (
                  <div
                    key={id}
                    className="ws-card"
                    draggable={proposal.kind === "group" && !stale}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", id)}
                  >
                    <label>
                      <input
                        type="checkbox"
                        checked={!omitted.has(i) && !stale && !excluded.has(key)}
                        disabled={!!stale || omitted.has(i)}
                        onChange={() =>
                          setExcluded((old) => {
                            const n = new Set(old);
                            if (n.has(key)) n.delete(key);
                            else n.add(key);
                            return n;
                          })
                        }
                      />
                      {before?.text}
                    </label>
                    <small>{stale ? "Zwischenzeitlich geändert · ausgenommen" : id}</small>
                    {proposal.kind === "group" && (
                      <select aria-label={`Ursache für ${before?.text}`} value={i} onChange={(e) => move(id, Number(e.target.value))}>
                        {rows.map((g, j) => (
                          <option key={j} value={j}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {proposal.kind === "group" && (
        <button onClick={() => setRows([...rows, { label: "Neue Ursache", members: [] }])}>+ Ursache ergänzen</button>
      )}
      <footer>
        <button className="ws-primary" disabled={busy || !selected.length || selected.some((r) => !r.label)} onClick={() => accept(selected)}>
          Auswahl übernehmen
        </button>
        <button disabled={busy} onClick={discard}>
          Verwerfen
        </button>
      </footer>
    </section>
  );
}
