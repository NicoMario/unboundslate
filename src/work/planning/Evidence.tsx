import type { ReactNode } from "react";
import type { Report, Ref } from "./model";
import { hours } from "./model";
import { useSlate } from "../../lib/store";

function Line({ label, value }: { label: ReactNode; value: string }) {
  return (
    <div className="plan-line">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export function Capacity({ report: r, showMissing, propose }: { report: Report; showMissing: () => void; propose: () => void }) {
  const h = r.calendar.working_hours;
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const openDoc = useSlate((s) => s.openDoc);
  return (
    <>
      <h3>Capacity calculation</h3>
      <p className="plan-muted">
        {h.days.map((d) => days[d - 1]).join(" · ")}
        <br />
        {h.start}–{h.end} · full 14-day cycle
      </p>
      <Line label="Working time" value={hours(r.calendar.working_minutes)} />
      {r.calendar.booked_minutes > r.calendar.busy_minutes && (
        <p className="plan-muted">
          {hours(r.calendar.booked_minutes)} booked, including {hours(r.calendar.booked_minutes - r.calendar.busy_minutes)} of overlap.
        </p>
      )}
      <Line label="Busy time, overlaps merged" value={"− " + hours(r.calendar.busy_minutes)} />
      <Line label={<strong>Free calendar time</strong>} value={hours(r.free_minutes)} />
      <div className="plan-space" />
      <Line label="Estimated commitments" value={hours(r.estimate_minutes)} />
      <Line label="Already reserved for these tasks" value={"− " + hours(r.credited_minutes)} />
      <Line label={<strong>Still to schedule</strong>} value={hours(r.estimate_minutes - r.credited_minutes)} />
      <p className={r.balance_minutes < 0 ? "plan-warning" : ""}>
        {hours(r.free_minutes)} free − {hours(r.estimate_minutes - r.credited_minutes)} still to schedule ={" "}
        {r.balance_minutes < 0 ? "−" : ""}
        {hours(r.balance_minutes)}.
      </p>
      {r.scope_option && (
        <button className="plan-button" onClick={propose}>
          Review moving “{r.scope_option.task.title}” →
        </button>
      )}
      {r.other_client_estimate_minutes > 0 && (
        <p className="plan-muted">Includes {hours(r.other_client_estimate_minutes)} estimated for other clients.</p>
      )}
      {r.unestimated_count > 0 && (
        <button className="plan-link" onClick={showMissing}>
          Review missing estimates ({r.unestimated_count}) →
        </button>
      )}
      {!r.calendar.has_calendar_data && (
        <p className="plan-warning">No calendar entries in this cycle. Availability uses working hours only.</p>
      )}
      <details className="plan-sources">
        <summary>Calculation sources</summary>
        <div>{r.calendar.settings_source}</div>
        {[r.cycle.path, ...r.calendar.sources].map((path) => (
          <button key={path} onClick={() => void openDoc(path)}>
            {path}
          </button>
        ))}
      </details>
    </>
  );
}

export function Impact({
  report,
  id,
  select,
  resolve,
}: {
  report: Report;
  id: string;
  select: (id: string) => void;
  resolve: (ref: Ref) => void;
}) {
  const node = report.dependencies[id];
  const commitment = report.commitments.find((c) => c.task.id === id);
  const openDoc = useSlate((s) => s.openDoc);
  if (!node) return null;
  const name = (key: string) => report.dependencies[key]?.task.title ?? key;
  const links = (ids: string[]) =>
    ids.map((key) => (
      <button className="plan-trace" onClick={() => select(key)} key={key}>
        {name(key)} <span>→</span>
      </button>
    ));
  return (
    <>
      <div className="plan-kicker">Dependency evidence</div>
      <h3>{node.task.title}</h3>
      <button className="plan-file" onClick={() => void openDoc(node.task.path)}>
        {node.task.path}
      </button>
      <h4>Direct cause</h4>
      {links(node.blocked_by)}
      {node.outside_scope && <p>A prerequisite is outside this client scope.</p>}
      {!node.blocked_by.length && !node.outside_scope && (
        <p>
          {node.status === "blocked" ? "Marked blocked in the task file. No prerequisite is linked." : "No open prerequisite recorded."}
        </p>
      )}
      {node.blocks.length > 0 && (
        <>
          <h4>Work waiting on this</h4>
          {links(node.blocks)}
        </>
      )}
      {commitment?.milestone_paths.some((p) => p.length > 1) && (
        <>
          <h4>Milestone at risk</h4>
          {commitment.milestone_paths
            .filter((p) => p.length > 1)
            .map((path) => (
              <p key={path.join("/")} className="plan-chain">
                {path.map((part, i) => (
                  <span key={part}>
                    {i > 0 && " → "}
                    <button onClick={() => select(part)}>{name(part)}</button>
                  </span>
                ))}
              </p>
            ))}
          <p className="plan-muted">Linked work can hold this milestone. The chain alone gives no delay in hours.</p>
        </>
      )}
      {!node.blocked_by.length && !node.outside_scope && (
        <button className="plan-button" onClick={() => resolve(node.task)}>
          Review completion
        </button>
      )}
    </>
  );
}
