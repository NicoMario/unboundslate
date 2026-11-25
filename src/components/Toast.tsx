import { useSlate } from "../lib/store";
import { Dot, TextAction } from "./ui";

/** Status line above the command line: result of the last action, with Undo. */
export function Toast() {
  const { toast, undo, dismissToast } = useSlate();
  if (!toast) return null;
  return (
    <div
      role={toast.tone === "error" ? "alert" : "status"}
      className="fixed bottom-[88px] left-12 z-40 flex max-w-[720px] items-start gap-4 rounded-sm border border-edge bg-carbon px-5 py-3.5"
    >
      <span className="mt-[6px]">
        <Dot tone={toast.tone === "error" ? "amber" : "verified"} />
      </span>
      <span className="selectable flex-1 leading-relaxed text-soft">{toast.message}</span>
      {toast.undoable && <TextAction onClick={() => void undo()}>Undo</TextAction>}
      <TextAction muted onClick={dismissToast} aria-label="Dismiss">
        Close
      </TextAction>
    </div>
  );
}
