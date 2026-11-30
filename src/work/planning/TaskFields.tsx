import { useState } from "react";
import type { WorkItem } from "../../lib/api";
import { useSlate } from "../../lib/store";
import { cycleLabel, type Cycle } from "../cycles";
import { keyBetween, rankOf } from "../rank";
import { hours, type Commitment, type Edit, type Queue } from "./model";

interface Props {
  commitment?: Commitment;
  items: WorkItem[];
  all: WorkItem[];
  queue: Queue;
  cycle: Cycle | undefined;
  cycles: Cycle[];
  ordered: WorkItem[];
  review: (edits: Edit[], label: string) => void;
}
export function TaskFields({ items, all, queue, cycle, cycles, ordered, review, commitment }: Props) {
  const clients = useSlate((s) => s.clients);
  const openDoc = useSlate((s) => s.openDoc);
  const one = items.length === 1 ? items[0] : null;
  const [client, setClient] = useState("");
  const [parent, setParent] = useState("");
  const [minutes, setMinutes] = useState("");
  const targets = cycles.filter((c) => queue !== "Cycle" || c.key !== cycle?.key);
  const [target, setTarget] = useState(targets.find((c) => cycle && c.key > cycle.key)?.key ?? targets[0]?.key ?? "");
  const [disposition, setDisposition] = useState(
    queue === "Cycle" ? (target ? "move" : "backlog") : queue === "Backlog" ? (cycle ? "add" : "keep") : "backlog",
  );
  const sameClient = items.every((w) => w.task.client === items[0].task.client) ? items[0].task.client : null;
  const epics = all.filter((w) => w.task.node_type === "epic" && !w.done && (!w.task.client || w.task.client === (client || sameClient)));
  function submit() {
    const fields: Edit["fields"] = {};
    if (client) fields.client = client;
    if (parent) fields.parent = parent;
    if (minutes) fields.duration_minutes = Number(minutes);
    if (disposition === "add" || disposition === "move") {
      fields.cycle = disposition === "move" ? target : cycle!.key;
    }
    if (disposition === "backlog" || disposition === "deferred") {
      fields.triage = disposition;
      fields.cycle = null;
    }
    const label =
      disposition === "move" || disposition === "add"
        ? "Plan for " + String(fields.cycle)
        : disposition === "backlog"
          ? "Send to backlog"
          : disposition === "deferred"
            ? "Defer work"
            : "Update planning fields";
    review(
      items.map((w) => ({ id: w.task.id, fields })),
      label,
    );
  }
  const index = one ? ordered.findIndex((w) => w.task.id === one.task.id) : -1;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="plan-form"
    >
      <div className="plan-kicker">{one ? (one.task.client ?? "Unassigned client") : "Bulk triage"}</div>
      <h3>{one?.task.title ?? items.length + " selected tasks"}</h3>
      {one ? (
        <button type="button" className="plan-file" onClick={() => void openDoc(one.task.path)}>
          {one.task.path}
        </button>
      ) : (
        <ul>
          {items.map((w) => (
            <li key={w.task.id}>{w.task.title}</li>
          ))}
        </ul>
      )}
      {!!commitment?.unfunded_minutes && (
        <p className="plan-warning">
          Capacity forecast · {hours(commitment.unfunded_minutes)} of this task exceeds free time when commitments are scheduled in backlog
          order.
        </p>
      )}
      <label>
        Decision
        <select value={disposition} onChange={(e) => setDisposition(e.target.value)}>
          {queue === "Cycle" && targets.length > 0 && <option value="move">Move to another cycle</option>}
          {queue !== "Cycle" && cycle && <option value="add">Commit to {cycleLabel(cycle)}</option>}
          <option value="backlog">Send to prioritized backlog</option>
          <option value="deferred">Defer for later</option>
          <option value="keep">Edit fields in place</option>
        </select>
      </label>
      {disposition === "move" && (
        <label>
          Destination cycle
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {targets.map((c) => (
              <option value={c.key} key={c.key}>
                {cycleLabel(c)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="plan-fields">
        <label>
          Client
          <select
            value={client}
            onChange={(e) => {
              setClient(e.target.value);
              setParent("");
            }}
          >
            <option value="">{sameClient || "Keep current"}</option>
            {clients
              .filter((c) => c.name !== sameClient)
              .map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
          </select>
        </label>
        <label>
          Epic
          <select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">{(one && all.find((w) => w.task.id === one.parent)?.task.title) || "Keep current"}</option>
            {epics.map((w) => (
              <option value={w.task.id} key={w.task.id}>
                {w.task.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Estimate (minutes)
          <input
            type="number"
            min="1"
            step="1"
            max="4294967295"
            value={minutes}
            placeholder={one?.task.duration_minutes?.toString() ?? "Unestimated"}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </label>
      </div>
      <button className="plan-primary" disabled={disposition === "keep" && !minutes && !client && !parent}>
        Review change →
      </button>
      {queue === "Backlog" && one && index > 0 && (
        <button
          className="plan-link"
          type="button"
          onClick={() => review([{ id: one.task.id, fields: { rank: keyBetween(null, rankOf(ordered[0])) } }], "Move to top of backlog")}
        >
          Move to top of backlog ↑
        </button>
      )}
      {queue === "Cycle" && one?.task.duration_minutes && disposition === "move" ? (
        <p className="plan-muted">{hours(one.task.duration_minutes)} of estimated work will move. Its calendar blocks keep their dates.</p>
      ) : null}
    </form>
  );
}
