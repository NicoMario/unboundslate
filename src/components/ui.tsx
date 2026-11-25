// Shared v3 primitives. Hairlines instead of cards, square corners, one
// bright primary action per screen.
import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

/** The one bright action of a screen: Bone fill, Void text. */
export function PrimaryButton({ className = "", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={`h-12 shrink-0 rounded-sm bg-bone px-7 text-[15px] font-medium text-void transition-opacity duration-150 hover:opacity-90 disabled:opacity-40 ${className}`}
    />
  );
}

/** Outlined secondary button. */
export function SecondaryButton({ className = "", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={`h-11 shrink-0 rounded-sm border border-edge px-5 text-bone transition-colors duration-150 hover:border-steel disabled:opacity-40 ${className}`}
    />
  );
}

/** Plain text action ("Open", "Later"). */
export function TextAction({ muted, className = "", ...props }: ButtonProps & { muted?: boolean }) {
  return (
    <button
      {...props}
      className={`${muted ? "text-steel" : "text-bone"} transition-colors duration-150 hover:text-signal disabled:opacity-40 ${className}`}
    />
  );
}

/** A large telemetry number with a unit and a plain-language label. */
export function Telemetry({
  value,
  unit,
  label,
  size = "xl",
  tone,
}: {
  value: ReactNode;
  unit?: string;
  label: ReactNode;
  size?: "xl" | "md";
  tone?: "amber" | "verified";
}) {
  const color = tone === "amber" ? "text-amber" : tone === "verified" ? "text-verified" : "";
  return (
    <div className="flex flex-col justify-center gap-1.5">
      <span className={`telemetry ${size === "xl" ? "text-[60px]" : "text-[28px]"} ${color}`}>
        {value}
        {unit && <span className={`${size === "xl" ? "text-[24px]" : "text-[16px]"} text-steel`}> {unit}</span>}
      </span>
      <span className={`${size === "xl" ? "" : "text-[12px]"} text-steel`}>{label}</span>
    </div>
  );
}

/** Text tabs underlined by a 1px Bone rule. */
export function Tabs<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-7 border-b border-line">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`-mb-px pb-2.5 transition-colors duration-150 ${
            value === o.id ? "border-b border-bone text-bone" : "text-steel hover:text-bone"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Dot({ tone = "signal", size = 7 }: { tone?: "signal" | "verified" | "amber" | "steel"; size?: number }) {
  const bg = { signal: "bg-signal", verified: "bg-verified", amber: "bg-amber", steel: "bg-steel" }[tone];
  return <span aria-hidden="true" className={`inline-block shrink-0 rounded-full ${bg}`} style={{ width: size, height: size }} />;
}

/** A thin score bar: 64px rail, Bone fill for the leader, Steel otherwise. */
export function ScoreBar({ score, lead }: { score: number; lead?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex h-0.5 w-16 bg-rule" aria-hidden="true">
        <span className={lead ? "bg-bone" : "bg-steel"} style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
      </span>
      <span className={`font-mono text-[12px] ${lead ? "text-bone" : "text-steel"}`}>{score.toFixed(1)}</span>
    </span>
  );
}

/** Empty state: one quiet sentence, optionally one action. */
export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-10 text-steel">{children}</div>;
}
