// Import from other tools: choose an export, preview every file it creates
// (the plan), Run, Undo. Shown on Agents; ⌘K "import trello" jumps here.
import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, inTauri, type ImportFormat, type ImportPreview, type ImportRunReport } from "../lib/api";
import { onImportRequest, takeImportRequest } from "../lib/importRequest";
import { useSlate } from "../lib/store";
import { Dot, SecondaryButton, Tabs, TextAction } from "../components/ui";

interface FormatInfo {
  id: ImportFormat;
  label: string;
  hint: string;
  /** File dialog filter; folders when absent. */
  extensions?: string[];
  folder?: boolean;
  preview: boolean;
}

const FORMATS: FormatInfo[] = [
  { id: "trello", label: "Trello", preview: true, extensions: ["json"], hint: "Board menu → Print, export and share → Export as JSON. Lists become the Status of a database, cards become notes. Put downloaded attachments in an “attachments” folder next to the file to copy them." },
  { id: "jira", label: "Jira", preview: true, extensions: ["csv", "json"], hint: "Filters → Export → CSV (all fields), or a saved Jira Cloud search result (JSON). Issues become epics, stories and tasks with status, priority, story points, sprint and parent." },
  { id: "miro", label: "Miro", preview: true, extensions: ["json"], hint: "Board items and connectors from the Miro REST API, saved as one JSON file. Frames, stickies, shapes, cards and connectors become a canvas." },
  { id: "mural", label: "Mural", preview: true, extensions: ["json", "csv"], hint: "Widgets from the Mural API (JSON), or the sticky notes exported as CSV. Areas become frames, arrows become connectors." },
  { id: "ics", label: "Calendar", preview: true, extensions: ["ics", "ical"], hint: "An .ics file from Google Calendar, Apple Calendar or Outlook. Events become notes and time blocks on Today and Calendar; repeating events keep their rule." },
  { id: "notion", label: "Notion", preview: true, extensions: ["zip"], hint: "Settings → Export → Markdown & CSV, with subpages. Choose the .zip, or type the path of the unzipped folder. Pages keep their links, databases keep their columns." },
  { id: "obsidian", label: "Obsidian", preview: false, folder: true, hint: "A vault folder. Notes, canvases and attachments are copied as they are; files that already exist are left alone." },
  { id: "onenote", label: "OneNote", preview: false, folder: true, hint: "A folder of exported HTML pages (notebook / section / page)." },
];

const KIND_LABEL: Record<string, [string, string]> = {
  task: ["task", "tasks"],
  note: ["page", "pages"],
  row: ["row", "rows"],
  database: ["database", "databases"],
  event: ["event", "events"],
  canvas: ["board", "boards"],
  asset: ["file", "files"],
};

function kindLabel(kind: string, n: number): string {
  const [one, many] = KIND_LABEL[kind] ?? [kind, kind];
  return n === 1 ? one : many;
}

const SHOWN = 8;

/** "4 notes, 1 board and 2 files" (zeros left out). */
function summarize(r: ImportRunReport): string {
  const parts = [
    [r.notes, "note", "notes"],
    [r.canvases, "board", "boards"],
    [r.attachments, "file", "files"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  if (!parts.length) return "nothing new";
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export function ImportSection() {
  const { notify, setError, refresh, pushUndo, go, openDoc, openCanvas } = useSlate();
  const [format, setFormat] = useState<ImportFormat>("trello");
  const [source, setSource] = useState("");
  const [dest, setDest] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [report, setReport] = useState<ImportRunReport | null>(null);
  const [busy, setBusy] = useState<"preview" | "run" | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showSample, setShowSample] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const info = FORMATS.find((f) => f.id === format)!;

  const reset = () => {
    setPreview(null);
    setReport(null);
    setShowAll(false);
    setShowSample(false);
  };
  const choose = (f: ImportFormat) => {
    setFormat(f);
    setSource("");
    setDest("");
    reset();
  };

  useEffect(() => {
    const apply = (f: ImportFormat | null) => {
      if (f) choose(f);
      window.setTimeout(() => ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
    };
    const pending = takeImportRequest();
    if (pending) apply(pending.format);
    return onImportRequest(apply);
  }, []);

  const pick = async () => {
    if (!inTauri) {
      setError("Choosing files needs the desktop app. Type the path instead.");
      return;
    }
    const picked = await open(
      info.folder
        ? { directory: true, title: `Choose the ${info.label} folder` }
        : { title: `Choose the ${info.label} export`, filters: [{ name: `${info.label} export`, extensions: info.extensions ?? [] }] },
    );
    if (typeof picked === "string") {
      setSource(picked);
      reset();
      if (info.preview) void runPreview(picked);
    }
  };

  const runPreview = async (src = source) => {
    if (!src.trim()) return;
    setBusy("preview");
    setReport(null);
    try {
      setPreview(await api.importPreview(format, src.trim(), dest.trim() || null));
    } catch (e) {
      setPreview(null);
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const run = async () => {
    setBusy("run");
    try {
      const r = await api.importRun(format, source.trim(), dest.trim() || null);
      setReport(r);
      setPreview(null);
      const created = r.created ?? [];
      const what = `${info.label} import: ${summarize(r)}`;
      if (created.length) {
        pushUndo(
          {
            label: what,
            undo: async () => {
              await api.importUndo(created);
              setReport(null);
            },
          },
          `${what}${r.skipped.length ? `, ${r.skipped.length} existing files left alone` : ""}`,
        );
      } else notify(`${what}${r.skipped.length ? `, ${r.skipped.length} existing files left alone` : ""}`, r.errors.length ? "error" : "info");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const undo = async () => {
    if (!report?.created?.length) return;
    try {
      const n = await api.importUndo(report.created);
      notify(`Moved ${n} imported files to the trash`);
      setReport(null);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const openFirst = (r: ImportRunReport) => {
    const first = (r.created ?? []).find((p) => p.endsWith(".md") || p.endsWith(".canvas.json"));
    if (!first) return;
    if (first.endsWith(".canvas.json")) {
      const board = useSlate.getState().nodes.find((n) => n.path === first);
      if (board) openCanvas(board.id);
      else go("canvas");
    } else void openDoc(first);
  };

  const field = "focus-line selectable min-w-0 border-b border-rule bg-transparent py-1.5 text-bone outline-none placeholder:text-dim focus:border-signal";
  const canRun = info.preview ? !!preview && preview.files.length > preview.conflicts : !!source.trim();
  const files = preview ? (showAll ? preview.files : preview.files.slice(0, SHOWN)) : [];
  const counts = preview ? Object.entries(preview.counts).sort((a, b) => b[1] - a[1]) : [];

  return (
    <div ref={ref} className="flex scroll-mt-6 flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-2.5 text-steel">
          <Dot tone="steel" />
          Read on this Mac · existing files are never overwritten
        </span>
        <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">Import from your tools</h2>
        <p className="m-0 max-w-[720px] leading-relaxed text-steel">
          Boards, issues, whiteboards, calendars and wikis become plain Markdown notes and canvases that you and your agents read
          like everything else. Preview lists every file before anything is written; Undo moves them to the trash.
        </p>
      </div>

      <Tabs label="Import format" value={format} options={FORMATS.map((f) => ({ id: f.id, label: f.label }))} onChange={choose} />

      <p className="m-0 max-w-[820px] text-[13px] leading-relaxed text-steel">{info.hint}</p>

      <div className="flex flex-col">
        <div className="grid grid-cols-[220px_minmax(0,1fr)_auto] items-center gap-6 border-t border-line py-3">
          <span className="text-steel">{info.folder ? "Folder" : "Export file"}</span>
          <input
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              reset();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && info.preview) void runPreview();
            }}
            placeholder={info.folder ? "/Users/you/Documents/Vault" : `/Users/you/Downloads/export.${info.extensions?.[0] ?? "json"}`}
            aria-label="Export file"
            className={`${field} font-mono text-[13px]`}
          />
          <TextAction onClick={() => void pick()}>Choose</TextAction>
        </div>
        <div className="grid grid-cols-[220px_minmax(0,1fr)_auto] items-center gap-6 border-t border-b border-line py-3">
          <span className="text-steel">Into folder</span>
          <input
            value={dest}
            onChange={(e) => {
              setDest(e.target.value);
              setPreview(null);
            }}
            placeholder={`imported/${format}`}
            aria-label="Destination folder"
            className={`${field} font-mono text-[13px]`}
          />
          <span />
        </div>
      </div>

      <div className="flex items-center gap-8">
        {info.preview && (
          <TextAction onClick={() => void runPreview()} disabled={!source.trim() || busy !== null}>
            {busy === "preview" ? "Reading" : preview ? "Preview again" : "Preview"}
          </TextAction>
        )}
        <SecondaryButton onClick={() => void run()} disabled={!canRun || busy !== null}>
          {busy === "run" ? "Importing" : preview ? `Run import · ${preview.files.length - preview.conflicts} files` : "Run import"}
        </SecondaryButton>
        {info.preview && !preview && !report && <span className="text-[13px] text-dim">Run is available after a preview.</span>}
      </div>

      {preview && (
        <div className="flex flex-col">
          <div className="grid border-t border-line" style={{ gridTemplateColumns: `repeat(${counts.length + 1}, minmax(0, 1fr))` }}>
            {counts.map(([kind, n], i) => (
              <div key={kind} className={`flex flex-col gap-1 py-4 ${i ? "border-l border-line pl-6" : ""}`}>
                <span className="telemetry text-[28px]">{n}</span>
                <span className="text-[12px] text-steel">{kindLabel(kind, n)}</span>
              </div>
            ))}
            <div className={`flex flex-col gap-1 py-4 ${counts.length ? "border-l border-line pl-6" : ""}`}>
              <span className={`telemetry text-[28px] ${preview.conflicts ? "text-amber" : ""}`}>{preview.conflicts}</span>
              <span className="text-[12px] text-steel">already in the vault, left alone</span>
            </div>
          </div>

          <div className="flex flex-col border-t border-line">
            {files.map((f) => (
              <div key={f.path} className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-baseline gap-6 border-b border-line py-2.5">
                <span className="text-[12px] text-steel">{kindLabel(f.kind, 1)}</span>
                <span className="flex min-w-0 flex-col">
                  <span className={`truncate ${f.conflict ? "text-dim" : "text-bone"}`}>{f.title}</span>
                  <span className="truncate font-mono text-[12px] text-steel">{f.path}</span>
                </span>
                <span className={`text-[12px] ${f.conflict ? "text-amber" : "text-dim"}`}>{f.conflict ? "exists, skipped" : "new"}</span>
              </div>
            ))}
            {preview.files.length > SHOWN && (
              <div className="py-3">
                <TextAction muted onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show fewer" : `Show all ${preview.files.length} files`}
                </TextAction>
              </div>
            )}
          </div>

          {preview.warnings.length > 0 && (
            <div className="flex flex-col gap-1.5 pt-4">
              <span className="text-steel">Not one to one</span>
              {preview.warnings.map((w) => (
                <span key={w} className="flex gap-2.5 text-[13px] leading-relaxed text-amber">
                  <span aria-hidden="true">·</span>
                  {w}
                </span>
              ))}
            </div>
          )}

          {preview.sample && (
            <div className="flex flex-col gap-3 pt-4">
              <TextAction muted className="self-start" onClick={() => setShowSample(!showSample)}>
                {showSample ? "Hide the first file" : "Show the first file as it will be written"}
              </TextAction>
              {showSample && (
                <pre className="selectable m-0 max-h-[360px] overflow-auto border border-line bg-carbon p-5 font-mono text-[12px] leading-relaxed text-soft">
                  {preview.sample}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {report && (
        <div className="flex items-baseline justify-between gap-6 border-t border-line pt-3 text-[13px]">
          <span className="flex flex-col gap-1">
            <span className="flex items-center gap-2.5 text-bone">
              <Dot tone={report.errors.length ? "amber" : "verified"} />
              Imported {summarize(report)}
              {report.skipped.length ? `; ${report.skipped.length} existing files left alone` : ""}
            </span>
            {report.errors.map(([p, e]) => (
              <span key={p} className="text-amber">
                {p}: {e}
              </span>
            ))}
          </span>
          <span className="flex gap-5">
            {(report.created?.length ?? 0) > 0 && <TextAction onClick={() => openFirst(report)}>Open</TextAction>}
            {(report.created?.length ?? 0) > 0 && (
              <TextAction muted onClick={() => void undo()}>
                Undo import
              </TextAction>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
