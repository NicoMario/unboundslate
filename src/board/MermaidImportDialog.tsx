import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../lib/api";

export function MermaidImportDialog({ onImport, onClose }: { onImport: (source: string) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  const read = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      if (file.size > 1024 * 1024) throw new Error("Choose a Mermaid file under 1 MiB.");
      setSource(await file.text());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onImport(source);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="mermaid-import-title"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] border border-rule bg-carbon p-5 text-bone backdrop:bg-black/60"
    >
      <form onSubmit={(event) => { event.preventDefault(); if (!busy && source.trim()) void submit(); }} aria-busy={busy}>
        <h2 id="mermaid-import-title" className="mb-4 text-lg">Import Mermaid</h2>
        <label htmlFor="mermaid-source" className="mb-2 block text-sm text-steel">Paste a Mermaid flowchart or choose a text file.</label>
        <textarea
          id="mermaid-source"
          autoFocus
          spellCheck={false}
          rows={9}
          value={source}
          onChange={(event) => { setSource(event.currentTarget.value); setError(null); }}
          disabled={busy}
          placeholder={"flowchart LR\n  Start --> Finish"}
          className="w-full resize-y border border-rule bg-void p-3 font-mono text-sm text-bone"
        />
        {error && <p role="alert" className="mb-3 text-sm text-bone">{error}</p>}
        <input
          ref={picker}
          type="file"
          hidden
          accept=".mmd,.mermaid,.txt,text/plain"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void read(file);
          }}
        />
        <div className="mt-4 flex items-center justify-between gap-4">
          <button type="button" onClick={() => picker.current?.click()} disabled={busy} className="text-sm text-steel hover:text-bone">Choose file…</button>
          <div className="flex gap-4">
            <button type="button" onClick={onClose} disabled={busy} className="text-sm text-steel hover:text-bone">Cancel</button>
            <button type="submit" disabled={busy || !source.trim()} className="bg-bone px-4 py-2 text-sm text-void disabled:opacity-40">Import</button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
