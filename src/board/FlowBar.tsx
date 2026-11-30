import { useState, type ReactNode } from "react";
import type { Side } from "../lib/api";

interface Props {
  active: boolean;
  multi: boolean;
  decision: boolean;
  edge: boolean;
  onStep: (side: Side) => void;
  onConnect: () => void;
  onLabel: () => void;
  children: ReactNode;
}

/** Keep extended formatting off the diagram while someone is drawing a flow. */
export function FlowBar({ active, multi, decision, edge, onStep, onConnect, onLabel, children }: Props) {
  const [styles, setStyles] = useState(false);
  if (!active) return children;
  const button = "px-2 py-1 text-[12px] text-soft hover:bg-graphite focus-visible:outline-2 focus-visible:outline-signal";
  return <div onPointerDown={e => e.stopPropagation()}>
    <div className="flex w-max items-center gap-1 border border-rule bg-carbon p-1">
      {multi ? null : edge ? <button className={button} onClick={onLabel}>Label</button> : <>
        <button className={button} title="Add a step to the right · Tab" onClick={() => onStep("right")}>{decision ? "Yes branch" : "Next step"}</button>
        {decision && <button className={button} title="Add a step below · Shift+Tab" onClick={() => onStep("bottom")}>No branch</button>}
        <button className={button} title="Connect to a named shape · J" onClick={onConnect}>Connect…</button>
      </>}
      <button className={button} aria-expanded={styles} onClick={() => setStyles(!styles)}>Style</button>
    </div>
    {styles && children}
  </div>;
}
