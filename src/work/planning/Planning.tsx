import { useEffect, useRef, useState } from "react";
import { api, errorMessage, type WorkItem } from "../../lib/api";
import { useSlate } from "../../lib/store";
import { currentCycle, cycleLabel, cyclesFrom, nextCycleStart, type Cycle } from "../cycles";
import { Capacity, Impact } from "./Evidence";
import { TaskFields } from "./TaskFields";
import { hours, planning, queueItems, type Edit, type Queue, type Report, type Review } from "./model";
import "./planning.css";

type Detail = "capacity" | "task" | "impact";
type Filter = "All" | "Blocked" | "Unestimated";
const queues: Queue[] = ["Inbox", "Backlog", "Cycle", "Deferred"];

export function Planning() {
  const { work, scope, refresh, pushUndo, setError } = useSlate();
  const [cycles, setCycles] = useState<Cycle[]>([]);
  const [cyclePath, setCyclePath] = useState("");
  const [queue, setQueue] = useState<Queue>("Cycle");
  const [filter, setFilter] = useState<Filter>("All");
  const [detail, setDetail] = useState<Detail>("capacity");
  const [selected, setSelected] = useState<string[]>([]);
  const [trace, setTrace] = useState("");
  const [review, setReview] = useState<(Review & { edits: Edit[]; label: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [capture, setCapture] = useState("");
  const [newCycle, setNewCycle] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [reportError, setReportError] = useState("");
  const [reload, setReload] = useState(0);
  const [loadingCycles, setLoadingCycles] = useState(true);
  const panel = useRef<HTMLElement>(null);
  const cycle = cycles.find((c) => c.node.path === cyclePath);
  useEffect(() => {
    let active = true;
    void planning
      .cycles()
      .then((nodes) => {
        if (!active) return;
        const list = cyclesFrom(nodes);
        setCycles(list);
        const now = new Date();
        const initial = currentCycle(list, now) ?? list.find((c) => c.start >= now) ?? list.at(-1);
        setCyclePath((prev) => (list.some((c) => c.node.path === prev) ? prev : (initial?.node.path ?? "")));
        setLoadingCycles(false);
      })
      .catch((e) => {
        if (active) {
          setLoadingCycles(false);
          setError(errorMessage(e));
        }
      });
    return () => {
      active = false;
    };
  }, [work, setError, reload]);
  useEffect(() => {
    let active = true;
    setReportError("");
    if (cyclePath)
      void planning
        .report(cyclePath, scope)
        .then((result) => {
          if (active) setReport(result);
        })
        .catch((e) => {
          if (active) {
            setReport(null);
            setReportError(errorMessage(e));
          }
        });
    return () => {
      active = false;
    };
  }, [work, cyclePath, scope, reload]);
  const r = report?.cycle.path === cyclePath ? report : null;
  const all = work.filter((w) => !scope || w.task.client?.toLowerCase() === scope.toLowerCase());
  const byId = new Map(all.map((w) => [w.task.id, w]));
  const ordered = queueItems(all, queue, cycle?.key);
  const committed = new Map(r?.commitments.map((c) => [c.task.id, c]));
  const isBlocked = (w: WorkItem) => committed.get(w.task.id)?.blocked ?? (!!w.blocked_by.length || w.task.status === "blocked");
  const visible = ordered.filter(
    (w) => filter === "All" || (filter === "Blocked" ? isBlocked(w) : !w.milestone && !w.task.duration_minutes),
  );
  const picked = visible.filter((w) => selected.includes(w.task.id));
  const oneCommitment = (items: WorkItem[]) => (items.length === 1 ? committed.get(items[0].task.id) : undefined);
  function switchQueue(next: Queue, f: Filter = "All") {
    setQueue(next);
    setFilter(f);
    setSelected([]);
    setReview(null);
    setDetail("capacity");
  }
  function select(w: WorkItem, bulk = false) {
    setReview(null);
    setDetail("task");
    setSelected((ids) => (bulk ? (ids.includes(w.task.id) ? ids.filter((id) => id !== w.task.id) : [...ids, w.task.id]) : [w.task.id]));
  }
  function showTrace(id: string) {
    setTrace(id);
    setDetail("impact");
    setReview(null);
  }
  async function stage(edits: Edit[], label: string) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await planning.review(edits);
      setReview({ ...result, edits, label });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!review || busy) return;
    setBusy(true);
    try {
      const { action_id } = await planning.apply(review.edits, review.review);
      if (action_id)
        pushUndo(
          {
            label: review.label,
            undo: async () => {
              await api.undoAgentAction(action_id);
            },
          },
          review.label,
        );
      setReview(null);
      setSelected([]);
      setDetail("capacity");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
      setReview(null);
    } finally {
      setBusy(false);
    }
  }
  async function createCycle() {
    if (!newCycle || busy) return;
    if (cycles.some((c) => c.key === newCycle)) {
      setError("A cycle already starts on that date.");
      return;
    }
    setBusy(true);
    try {
      const node = await api.createNote(newCycle, "cycles");
      setCyclePath(node.path);
      setNewCycle("");
      setReload((n) => n + 1);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function addTask() {
    if (!capture.trim() || busy) return;
    setBusy(true);
    try {
      await api.captureTask(capture.trim(), scope);
      setCapture("");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const balance =
    r &&
    (!r.calendar.has_calendar_data
      ? "Calendar unconfirmed"
      : r.balance_minutes < 0
        ? hours(r.balance_minutes) + " over capacity"
        : r.balance_minutes === 0
          ? "Estimates fit exactly"
          : hours(r.balance_minutes) + " available");
  return (
    <section className="planning" aria-label="Cycle planning">
      <div className="plan-cyclebar">
        <div>
          <label htmlFor="planning-cycle">Planning cycle</label>
          <select
            id="planning-cycle"
            value={cyclePath}
            disabled={busy || !cycles.length}
            onChange={(e) => {
              setCyclePath(e.target.value);
              switchQueue("Cycle");
            }}
          >
            {!cycles.length && <option value="">{loadingCycles ? "Loading cycles…" : "No cycles yet"}</option>}
            {cycles.map((c) => (
              <option key={c.node.path} value={c.node.path}>
                {cycleLabel(c)} · {c.start.getFullYear()}
              </option>
            ))}
          </select>
          <button className="plan-link" onClick={() => setNewCycle(nextCycleStart(new Date()))}>
            Add cycle
          </button>
        </div>
        {r && (
          <div className="plan-totals">
            <button
              className={"plan-balance " + (r.balance_minutes < 0 ? "plan-warning" : "")}
              onClick={() => {
                setReview(null);
                setDetail("capacity");
              }}
            >
              <strong>{balance}</strong>
              <span>Capacity calculation ↗</span>
            </button>
            <div className="plan-facts">
              <button onClick={() => switchQueue("Cycle")}>{hours(r.estimate_minutes)} estimated</button>
              <button
                onClick={() => {
                  setReview(null);
                  setDetail("capacity");
                }}
              >
                {hours(r.free_minutes)} free
              </button>
              {r.unestimated_count > 0 && (
                <button onClick={() => switchQueue("Cycle", "Unestimated")}>{r.unestimated_count} unestimated</button>
              )}
            </div>
          </div>
        )}
      </div>
      {newCycle && (
        <form
          className="plan-inline"
          onSubmit={(e) => {
            e.preventDefault();
            void createCycle();
          }}
        >
          <label>
            Cycle start <input type="date" required value={newCycle} onChange={(e) => setNewCycle(e.target.value)} />
          </label>
          <button className="plan-button" disabled={busy}>
            Create 14-day cycle
          </button>
          <button type="button" onClick={() => setNewCycle("")}>
            Cancel
          </button>
        </form>
      )}
      <div className="plan-layout">
        <section className="plan-list">
          <nav aria-label="Planning queues">
            {queues.map((q) => (
              <button key={q} aria-pressed={queue === q} onClick={() => switchQueue(q)}>
                {q} <span>{queueItems(all, q, cycle?.key).length}</span>
              </button>
            ))}
          </nav>
          <div className="plan-list-head">
            <h2>
              {queue === "Cycle"
                ? "Cycle commitments"
                : queue === "Backlog"
                  ? "Prioritized backlog"
                  : queue === "Inbox"
                    ? "Triage inbox"
                    : "Deferred work"}
            </h2>
            {queue === "Cycle" && (
              <select
                aria-label="Filter commitments"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value as Filter);
                  setReview(null);
                  setSelected([]);
                }}
              >
                {["All", "Blocked", "Unestimated"].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            )}
          </div>
          {queue === "Inbox" && (
            <form
              className="plan-capture"
              onSubmit={(e) => {
                e.preventDefault();
                void addTask();
              }}
            >
              <input aria-label="New task" placeholder="Capture a task…" value={capture} onChange={(e) => setCapture(e.target.value)} />
              <button disabled={!capture.trim() || busy}>Add to inbox</button>
            </form>
          )}
          <div
            className="plan-rows"
            onKeyDown={(e) => {
              const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row]");
              if (!row || e.ctrlKey || e.metaKey || e.altKey) return;
              const i = Number(row.dataset.row);
              if (["ArrowDown", "j", "ArrowUp", "k"].includes(e.key)) {
                e.preventDefault();
                const next = Math.max(0, Math.min(visible.length - 1, i + (["j", "ArrowDown"].includes(e.key) ? 1 : -1)));
                e.currentTarget.querySelector<HTMLButtonElement>(`[data-row="${next}"] .plan-row-title`)?.focus();
              } else if (e.key === "x") {
                e.preventDefault();
                select(visible[i], true);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                select(visible[i]);
                requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("select,button")?.focus());
              }
            }}
          >
            {visible.map((w, i) => (
              <div className="plan-row" key={w.task.id} data-row={i} data-selected={selected.includes(w.task.id)}>
                <input
                  aria-label={"Select " + w.task.title}
                  type="checkbox"
                  checked={selected.includes(w.task.id)}
                  onChange={() => select(w, true)}
                />
                <button className="plan-row-title" onClick={() => select(w)}>
                  <strong>
                    {w.milestone && "◇ "}
                    {w.task.title}
                  </strong>
                  <small>{[w.task.client ?? "Unassigned", byId.get(w.parent ?? "")?.task.title].filter(Boolean).join(" / ")}</small>
                </button>
                {r?.dependencies[w.task.id] && isBlocked(w) && (
                  <button
                    className="plan-blocked"
                    aria-label={"Trace blockers for " + w.task.title}
                    onClick={() => {
                      setSelected([w.task.id]);
                      showTrace(w.task.id);
                    }}
                  >
                    Blocked ↗
                  </button>
                )}
                {!!committed.get(w.task.id)?.unfunded_minutes && !isBlocked(w) && (
                  <button className="plan-blocked" onClick={() => select(w)}>
                    Over capacity ↗
                  </button>
                )}
                <button className="plan-estimate" aria-label={"Edit estimate for " + w.task.title} onClick={() => select(w)}>
                  {w.milestone ? "Milestone" : w.task.duration_minutes ? hours(w.task.duration_minutes) : "Unestimated"}
                </button>
              </div>
            ))}
            {!visible.length && (
              <p className="plan-empty">
                {queue === "Backlog"
                  ? "Backlog is empty. Review the inbox to prioritize new work."
                  : filter === "Unestimated"
                    ? "No visible commitments need an estimate."
                    : filter === "Blocked"
                      ? "No visible commitments are blocked."
                      : queue === "Cycle"
                        ? "No commitments here yet. Choose work from the backlog."
                        : queue === "Inbox"
                          ? "Inbox is clear. Capture new work above."
                          : "No deferred work."}
              </p>
            )}
          </div>
        </section>
        <aside ref={panel} className="plan-detail" aria-label="Planning details" aria-busy={busy}>
          {review ? (
            <>
              <div className="plan-kicker">
                Review · {review.files.length} {review.files.length === 1 ? "file" : "files"}
              </div>
              <h3>{review.label}</h3>
              <p className="plan-muted">Apply these changes together as one undo step.</p>
              {r && review.edits.every((e) => e.fields.cycle && e.fields.cycle !== r.cycle.key && committed.has(e.id)) && (
                <p>
                  {hours(
                    review.edits.reduce((sum, e) => {
                      const c = committed.get(e.id)!;
                      return sum + (c.estimate_minutes ?? 0) - c.credited_minutes;
                    }, 0),
                  )}{" "}
                  less to schedule in this cycle. Existing calendar reservations keep their dates.
                </p>
              )}
              {review.files.map((f) => (
                <div className="plan-diff" key={f.path}>
                  <strong>{f.title}</strong>
                  <small>{f.path}</small>
                  <pre>{f.diff || "Already matches"}</pre>
                </div>
              ))}
              <div className="plan-inline">
                <button className="plan-primary" autoFocus onClick={() => void apply()} disabled={busy}>
                  Apply change{review.files.length > 1 ? "s" : ""}
                </button>
                <button onClick={() => setReview(null)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </>
          ) : detail === "impact" && r ? (
            <Impact
              report={r}
              id={trace}
              select={showTrace}
              resolve={(ref) => void stage([{ id: ref.id, fields: { status: "done" } }], "Complete " + ref.title)}
            />
          ) : detail === "task" && picked.length ? (
            <TaskFields
              key={picked.map((w) => w.task.id).join("/") + queue + cyclePath}
              items={picked}
              all={all}
              queue={queue}
              cycle={cycle}
              cycles={cycles}
              ordered={ordered}
              commitment={oneCommitment(picked)}
              review={stage}
            />
          ) : r ? (
            <Capacity
              report={r}
              propose={() => {
                const option = r.scope_option;
                if (option) void stage([{ id: option.task.id, fields: { cycle: option.to } }], "Plan for " + option.to);
              }}
              showMissing={() => switchQueue("Cycle", "Unestimated")}
            />
          ) : (
            <p>
              {reportError ||
                (cyclePath || loadingCycles ? "Loading capacity…" : "Add a dated cycle to compare estimated work with calendar time.")}
              {reportError && <button onClick={() => setReload((n) => n + 1)}>Retry</button>}
            </p>
          )}
        </aside>
      </div>
    </section>
  );
}
