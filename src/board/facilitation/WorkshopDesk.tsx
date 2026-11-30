import { useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { api, errorMessage, type BoardDoc, type CanvasDoc } from "../../lib/api";
import { useSlate } from "../../lib/store";
import { boardAi } from "../ai/api";
import { castVote, liveSession, sessions, startSession, voterKey, votesUsed } from "./model";
import {
  addContributions,
  applyGroups,
  causes,
  changed,
  contributions,
  publicWall,
  scriptOf,
  snapshot,
  type Cause,
  type Draft,
  type Phase,
  type Proposal,
  type Results,
  type Script,
  type Step,
} from "./workshop";
import { Countdown, openWall, usePublishWall, Wall } from "./WorkshopWall";
import { ProposalReview } from "./ProposalReview";
import { useTimer } from "./timer";

interface Props {
  path: string;
  doc: CanvasDoc;
  current: () => CanvasDoc;
  commit: (doc: CanvasDoc) => void;
  flush: () => Promise<void>;
  showCard: (id: string) => void;
  reload: (b: BoardDoc) => void;
}
const blank: Draft = { decision: "", task: "", owner: "", decisionTitle: "", taskTitle: "" };
const phaseName = (p: Phase) => ({ collect: "Sammeln", group: "Gruppieren", vote: "Priorisieren", close: "Beschließen" })[p];

export function WorkshopDesk(c: Props) {
  const script = scriptOf(c.doc)!;
  const results = c.doc.workshopResults as Results | undefined;
  const liveTask = useSlate((s) => s.work.find((w) => w.task.id === results?.task.id)?.task);
  const [open, setOpen] = useState(() => !useSlate.getState().canvasItem);
  const [editing, setEditing] = useState<Phase | null>(null);
  const [text, setText] = useState("");
  const [review, setReview] = useState<{ key: string; proposal: Proposal } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const reviewedFinish = useRef("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Results | null>(null);
  const wall = useMemo(() => publicWall(c.doc), [c.doc]);
  usePublishWall(script.current ? wall : null);
  const step = script.steps.find((s) => s.phase === script.current);
  const index = script.steps.findIndex((s) => s.phase === script.current);
  const all = contributions(c.doc);
  const { groups } = causes(c.doc);
  const draft = { ...blank, ...(c.doc.workshopDraft as Partial<Draft>) };
  const updateDraft = (patch: Partial<Draft>) => {
    setPreview(null);
    c.commit({ ...c.current(), workshopDraft: { ...blank, ...(c.current().workshopDraft as Draft), ...patch } });
  };
  const vote = sessions(c.doc).find((v) => v.id === script.vote);
  const voter = vote ? voterKey(vote, script.voter ?? 1, "Moderation") : "";
  const proposals = Object.entries(c.doc).filter(([key, value]) => key.startsWith("workshopProposal-") && value);
  const actions = (c.doc.workshopActions ?? []) as Cause[];
  const patchScript = (patch: Partial<Script>, doc = c.current()) => c.commit({ ...doc, workshopScript: { ...scriptOf(doc), ...patch } });
  const editStep = (phase: Phase, patch: Partial<Step>) =>
    patchScript({ steps: script.steps.map((s) => (s.phase === phase ? { ...s, ...patch } : s)) });
  const moveStep = (i: number, delta: number) => {
    const order = [...script.steps];
    const [s] = order.splice(i, 1);
    order.splice(i + delta, 0, s);
    patchScript({ steps: order });
  };
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const go = (s: Step) => {
    if (s.phase === script.current) return;
    setReview(null);
    setPreview(null);
    setError("");
    setEditing(null);
    useTimer.getState().start(s.minutes);
    patchScript({ current: s.phase, endsAt: useTimer.getState().endsAt });
  };
  const local = () =>
    run(async () => {
      const base = c.current();
      const cards = contributions(base).filter((n) => !n.locked);
      if (cards.length < 2) throw Error("Mindestens zwei bewegliche Beiträge sammeln.");
      await c.flush();
      const plan = await boardAi.clusterPlan(
        c.path,
        cards.map((n) => n.id),
        null,
        "lexical",
      );
      const rows: Cause[] = plan.groups.map((g) => ({ label: g.label, members: g.members }));
      const used = new Set(rows.flatMap((r) => r.members));
      const loose = cards.filter((n) => !used.has(n.id)).map((n) => n.id);
      if (loose.length) rows.push({ label: "Noch zuordnen", members: loose });
      if (rows.length < 2) rows.push({ label: "Weitere Ursache", members: [] });
      setReview({ key: "", proposal: { source: "Lokal · " + plan.method, kind: "group", rows, before: cards.map(snapshot) } });
    });
  const finishReview = (rows: Cause[] | null) =>
    run(async () => {
      if (!review) return;
      if (!rows && !review.key) {
        setReview(null);
        return;
      }
      await c.flush();
      const base = c.current();
      const { proposal, key } = review;
      if (key && !base[key]) throw Error("Der Vorschlag wurde bereits bearbeitet.");
      let next = { ...base };
      if (rows) {
        if (rows.some((r) => r.members.some((id) => changed(base, proposal, id)))) throw Error("Die Auswahl hat sich geändert.");
        if (proposal.kind === "group") next = applyGroups(base, proposal, rows);
        else next.workshopActions = [...((base.workshopActions as Cause[]) ?? []), ...rows];
      }
      if (key) delete next[key];
      const saved = await invoke<BoardDoc>("workshop_review", { path: c.path, base, next });
      c.reload(saved);
      setReview(null);
    });
  const startVote = () => {
    if (vote) return;
    if (liveSession(c.doc)) {
      setError("Die laufende freie Abstimmung zuerst beenden.");
      return;
    }
    const v = startSession(
      c.current(),
      { topic: step!.action, votesPerPerson: 2, anonymous: true, onlyStickies: false, scope: [], causes: groups.map((g) => g.id) },
      "Moderation",
    );
    patchScript({ vote: v.id, voter: 1 }, v.doc);
  };
  const point = (id: string) => {
    if (!vote) return;
    const next = castVote(c.current(), vote.id, id, voter, 1);
    if (next) c.commit(next);
    else setError("Beide Punkte sind vergeben. Nächste Person wählen.");
  };
  const finish = (dry: boolean) =>
    run(async () => {
      await c.flush();
      const source = (id: string, title: string) => {
        const g = causes(c.current()).groups.find((g) => g.id === id);
        if (!g) throw Error("Bitte eine vorhandene Ursache wählen.");
        return {
          cause: id,
          label: g.label,
          sources: g.members,
          quotes: g.members.map((id) => c.current().nodes.find((n) => n.id === id)!.text!),
          title: title.trim(),
        };
      };
      const input = {
        decision: source(draft.decision, draft.decisionTitle),
        task: source(draft.task, draft.taskTitle),
        owner: draft.owner.trim(),
      };
      if (!dry && JSON.stringify(input) !== reviewedFinish.current) {
        setPreview(null);
        throw Error("Ursprungsbeiträge oder Auftrag wurden geändert. Abschluss erneut prüfen.");
      }
      const result = await invoke<Results>("workshop_finish", { path: c.path, input, dryRun: dry });
      if (dry) {
        reviewedFinish.current = JSON.stringify(input);
        setPreview(result);
        return;
      }
      c.reload(await api.getBoard(c.path));
      setPreview(null);
      useTimer.getState().stop();
      await useSlate.getState().refresh();
    });
  const editForm = (s: Step) => (
    <div className="ws-edit">
      <label>
        Schrittname
        <input value={s.title} onChange={(e) => editStep(s.phase, { title: e.target.value })} />
      </label>
      <label>
        Minuten
        <input
          type="number"
          min="1"
          max="180"
          value={s.minutes}
          onChange={(e) => editStep(s.phase, { minutes: Math.max(1, Math.min(180, Number(e.target.value))) })}
        />
      </label>
      <label>
        Frage an die Gruppe
        <input value={s.action} onChange={(e) => editStep(s.phase, { action: e.target.value })} />
      </label>
      <label>
        Private Notizen
        <textarea value={s.notes} onChange={(e) => editStep(s.phase, { notes: e.target.value })} />
      </label>
    </div>
  );
  if (!open)
    return (
      <button className="ws-return" onClick={() => setOpen(true)}>
        Workshop öffnen
      </button>
    );
  return (
    <section
      className="ws ws-desk"
      data-overlay=""
      aria-label="Workshop moderieren"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <span>
          Canvas <span className="ws-muted">/ Workshop</span>
        </span>
        <div>
          <button disabled={busy} onClick={() => void run(openWall)}>
            Publikumsfenster öffnen ↗
          </button>
          <button onClick={() => setOpen(false)}>Freie Wand</button>
        </div>
      </header>
      {!step ? (
        <main className="ws-prep">
          <p className="ws-kicker">Workshop vorbereiten</p>
          <h1>{c.doc.title}</h1>
          <div className="ws-material">
            <strong>{script.steps.reduce((n, s) => n + s.minutes, 0)} Minuten</strong>
            <span>Digitale Klebezettel · zwei Stimmpunkte pro Person · Arbeitswand</span>
          </div>
          <ol>
            {script.steps.map((s, i) => (
              <li key={s.phase}>
                <div>
                  <span className="ws-num">{String(i + 1).padStart(2, "0")}</span>
                  <button className="ws-stepname" onClick={() => setEditing(editing === s.phase ? null : s.phase)}>
                    {s.title}
                  </button>
                  <span>{s.minutes} min</span>
                  <button aria-label={s.title + " nach oben"} disabled={!i} onClick={() => moveStep(i, -1)}>
                    ↑
                  </button>
                  <button aria-label={s.title + " nach unten"} disabled={i === script.steps.length - 1} onClick={() => moveStep(i, 1)}>
                    ↓
                  </button>
                </div>
                {editing === s.phase && editForm(s)}
              </li>
            ))}
          </ol>
          <button className="ws-primary" onClick={() => go(script.steps[0])}>
            Workshop starten →
          </button>
        </main>
      ) : (
        <div className="ws-body">
          <main className="ws-surface">
            {review ? (
              <ProposalReview
                key={review.key || "local"}
                doc={c.doc}
                proposal={review.proposal}
                busy={busy}
                accept={(rows) => void finishReview(rows)}
                discard={() => void finishReview(null)}
              />
            ) : (
              <>
                <p className="ws-kicker">{c.doc.title}</p>
                <h1>{step.action}</h1>
                <Wall wall={wall} vote={step.phase === "vote" && vote && !vote.endedAt ? point : undefined} />
                {!all.length && <p className="ws-empty">Die erste Beobachtung erscheint hier auf der Arbeitswand.</p>}
                {step.phase === "close" && results && (
                  <div className="ws-outcomes">
                    <h2>Im Vault festgehalten</h2>
                    {(["decision", "task"] as const).map((k) => (
                      <section key={k}>
                        <p className="ws-kicker">{k === "decision" ? "Entscheidung" : "Aufgabe · " + results.owner}</p>
                        <h3>{results[k].title}</h3>
                        <small>
                          {results[k].path}
                          {k === "task" && liveTask?.status ? " · " + liveTask.status : ""}
                        </small>
                        <button
                          onClick={() => {
                            setOpen(false);
                            c.showCard(results[k].id);
                          }}
                        >
                          Karte auf der Wand zeigen
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await c.flush();
                              const store = useSlate.getState();
                              if (k === "decision") await store.openDoc(results[k].id);
                              else {
                                await store.refresh();
                                store.selectTask(results[k].id);
                                store.go("work");
                              }
                            })
                          }
                        >
                          {k === "decision" ? "Entscheidung öffnen" : "In Work öffnen"} ↗
                        </button>
                      </section>
                    ))}
                  </div>
                )}
              </>
            )}
          </main>
          <aside>
            <div className="ws-rail-head">
              <p className="ws-kicker">
                Moderation · {index + 1} / {script.steps.length}
              </p>
              <h2>{step.title}</h2>
              <div className="ws-clock">
                <Countdown endsAt={script.endsAt} />
                <button
                  onClick={() => {
                    const end = Math.max(Date.now(), script.endsAt ?? 0) + 60000;
                    useTimer
                      .getState()
                      .load({ endsAt: end, total: Math.max(end - Date.now(), useTimer.getState().total + 60000), paused: null, doneAt: null });
                    patchScript({ endsAt: end });
                  }}
                >
                  +1 min
                </button>
              </div>
            </div>
            <label className="ws-notes">
              Private Notizen
              <textarea value={step.notes} onChange={(e) => editStep(step.phase, { notes: e.target.value })} />
            </label>
            <section className="ws-controls">
              {step.phase === "collect" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    c.commit(addContributions(c.current(), text));
                    setText("");
                  }}
                >
                  <label>
                    Beobachtung
                    <textarea placeholder="Ein Beitrag pro Zeile" value={text} onChange={(e) => setText(e.target.value)} />
                  </label>
                  <button className="ws-primary" disabled={!text.trim()}>
                    An die Wand
                  </button>
                </form>
              )}
              {step.phase === "group" && (
                <button className="ws-primary" disabled={busy || all.length < 2 || !!review} onClick={() => void local()}>
                  Gruppierung ausprobieren
                </button>
              )}
              {step.phase === "vote" &&
                (vote ? (
                  <>
                    <p>
                      {vote.endedAt
                        ? "Abstimmung beendet"
                        : `Person ${script.voter ?? 1} · ${vote.votesPerPerson - votesUsed(vote, voter)} von ${vote.votesPerPerson} Punkten übrig`}
                    </p>
                    {!vote.endedAt && (
                      <button
                        onClick={() => {
                          setError("");
                          patchScript({ voter: (script.voter ?? 1) + 1 });
                        }}
                      >
                        Nächste Person →
                      </button>
                    )}
                  </>
                ) : (
                  <button className="ws-primary" onClick={startVote} disabled={groups.length < 2}>
                    Abstimmung starten
                  </button>
                ))}
              {step.phase === "close" && !results && (
                <>
                  <h3>Ergebnisse vereinbaren</h3>
                  {(["decision", "task"] as const).map((k) => {
                    const titleKey = k === "task" ? "taskTitle" : "decisionTitle";
                    const group = groups.find((g) => g.id === draft[k]);
                    return (
                      <div key={k}>
                        <label>
                          {k === "decision" ? "Ursache für Entscheidung" : "Ursache für Aufgabe"}
                          <select value={draft[k]} onChange={(e) => updateDraft({ [k]: e.target.value })}>
                            <option value="">Ursache wählen</option>
                            {groups.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.label} · {wall.groups.find((x) => x.id === g.id)?.votes} P.
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          {k === "task" ? "Auftrag" : "Beschluss"}
                          <input value={draft[titleKey]} onChange={(e) => updateDraft({ [titleKey]: e.target.value })} />
                        </label>
                        {actions
                          .filter((a) => group && a.members.every((id) => group.members.includes(id)))
                          .map((a, i) => (
                            <button key={i} onClick={() => updateDraft({ [titleKey]: a.label })}>
                              {a.label}
                            </button>
                          ))}
                      </div>
                    );
                  })}
                  <label>
                    Verantwortlich
                    <input value={draft.owner} onChange={(e) => updateDraft({ owner: e.target.value })} />
                  </label>
                  {preview && (
                    <p>
                      {preview.decision.path}
                      <br />
                      {preview.task.path}
                    </p>
                  )}
                  <button
                    className="ws-primary"
                    disabled={
                      busy ||
                      !draft.decision ||
                      draft.task === draft.decision ||
                      !draft.task ||
                      ![draft.owner, draft.taskTitle, draft.decisionTitle].every((s) => s.trim())
                    }
                    onClick={() => void finish(!preview)}
                  >
                    {preview ? "Im Vault festhalten" : "Abschluss prüfen"}
                  </button>
                </>
              )}
              {proposals.map(([key, p]) => (
                <button key={key} disabled={busy} onClick={() => setReview({ key, proposal: p as Proposal })}>
                  {(p as Proposal).source} · Vorschlag prüfen
                </button>
              ))}
            </section>
            <nav aria-label="Workshopablauf">
              {script.steps.map((s, i) => (
                <button aria-current={s.phase === step.phase ? "step" : undefined} key={s.phase} disabled={busy} onClick={() => go(s)}>
                  <span>{i + 1}</span>
                  {phaseName(s.phase)}
                </button>
              ))}
            </nav>
            {index < script.steps.length - 1 && (
              <button className="ws-next" disabled={busy} onClick={() => go(script.steps[index + 1])}>
                Weiter zu {phaseName(script.steps[index + 1].phase)} →
              </button>
            )}
          </aside>
        </div>
      )}
      {error && (
        <div role="alert" className="ws-error">
          {error}
          <button onClick={() => setError("")}>Schließen</button>
        </div>
      )}
    </section>
  );
}
