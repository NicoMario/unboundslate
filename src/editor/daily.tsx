// Daily notes (Obsidian's core plugin): ⌘⇧D or the command "today's note"
// opens daily/YYYY-MM-DD.md, creating it from the configured template; a
// daily note shows previous / next day in its header. Folder, format and
// template live in Settings → Vault (core/editor_files.rs).
import { useEffect, useState } from "react";
import { api, errorMessage, type NodeSummary } from "../lib/api";
import { useSlate } from "../lib/store";
import { TextAction } from "../components/ui";
import { editorFiles, formatExample, type DailyConfig, type DailyNote } from "./files";
import { kbd } from "../lib/platform"; // --- windows --- Cmd/Ctrl labels

/** Open (and if needed create) the daily note of `date` (default today). */
export async function openDailyNote(date: string | null = null): Promise<void> {
  const s = useSlate.getState();
  try {
    const n = await editorFiles.dailyNote(date, true);
    if (n.created) await s.refresh();
    await s.openDoc(n.id ?? n.path);
    if (n.created) s.notify(`Created ${n.path}`);
  } catch (e) {
    s.setError(errorMessage(e));
  }
}

const label = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
};

/** Previous · Today · Next for a daily note; nothing for other pages. */
export function DailyNav({ path }: { path: string }) {
  const [day, setDay] = useState<DailyNote | null>(null);
  useEffect(() => {
    let live = true;
    // Off the opening path: the page paints first.
    const t = window.setTimeout(() => {
      editorFiles
        .dailyOf(path)
        .then((d) => live && setDay(d))
        .catch(() => live && setDay(null));
    }, 0);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [path]);
  if (!day) return null;
  const today = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const todayIso = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
  return (
    <nav aria-label="Daily notes" className="flex items-baseline gap-6 text-[13px]">
      {day.prev && (
        <TextAction muted onClick={() => void openDailyNote(day.prev)} title="Previous daily note">
          ‹ {label(day.prev)}
        </TextAction>
      )}
      <span className="text-dim">{label(day.date)}</span>
      {day.date !== todayIso && (
        <TextAction muted onClick={() => void openDailyNote(null)} title={kbd("Today's note (⌘⇧D)")}>
          Today
        </TextAction>
      )}
      {day.next && (
        <TextAction muted onClick={() => void openDailyNote(day.next)} title="Next daily note">
          {label(day.next)} ›
        </TextAction>
      )}
    </nav>
  );
}

/** Settings → Vault: where daily notes go. */
export function DailySettings() {
  const { setError, notify } = useSlate();
  const [cfg, setCfg] = useState<DailyConfig | null>(null);
  const [templates, setTemplates] = useState<NodeSummary[]>([]);
  const [saved, setSaved] = useState<DailyConfig | null>(null);
  useEffect(() => {
    editorFiles
      .dailyConfig()
      .then((c) => {
        setCfg(c);
        setSaved(c);
      })
      .catch(() => {});
    api.listTemplates().then(setTemplates).catch(() => {});
  }, []);
  if (!cfg) return null;
  const dirty = !saved || saved.folder !== cfg.folder || saved.format !== cfg.format || saved.template !== cfg.template;
  const example = `${cfg.folder ? `${cfg.folder.replace(/\/+$/, "")}/` : ""}${formatExample(cfg.format)}.md`;
  const row = "grid grid-cols-[minmax(0,220px)_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5";
  const input = "selectable w-full max-w-[420px] border-b border-edge bg-transparent py-1 font-mono text-[13px] text-bone outline-none focus:border-signal";
  return (
    <section aria-label="Daily notes" className="flex flex-col">
      <span className="pb-2 text-steel">Daily notes</span>
      <label className={row}>
        <span className="text-steel">Folder</span>
        <input value={cfg.folder} onChange={(e) => setCfg({ ...cfg, folder: e.target.value })} placeholder="vault root" className={input} />
      </label>
      <label className={row}>
        <span className="text-steel">File name (Moment.js format)</span>
        <input value={cfg.format} onChange={(e) => setCfg({ ...cfg, format: e.target.value })} placeholder="YYYY-MM-DD" className={input} />
      </label>
      <label className={row}>
        <span className="text-steel">Template</span>
        <select value={cfg.template} onChange={(e) => setCfg({ ...cfg, template: e.target.value })} className={`${input} appearance-none rounded-none font-sans text-[14px]`}>
          <option value="">None (an empty note)</option>
          {templates.map((t) => (
            <option key={t.id} value={t.path.replace(/\.md$/, "")}>
              {t.title}
            </option>
          ))}
          {cfg.template && !templates.some((t) => t.path.replace(/\.md$/, "") === cfg.template) && <option value={cfg.template}>{cfg.template}</option>}
        </select>
      </label>
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 border-t border-line py-4">
        <span className="text-soft">
          Today: <span className="selectable font-mono text-[13px] text-bone">{example}</span>
        </span>
        <span className="text-[13px] text-steel">
          {cfg.source === "obsidian" ? "Read from Obsidian's daily notes settings." : kbd("⌘⇧D opens it, or type “today's note” in the command line.")}
        </span>
        <TextAction
          disabled={!dirty}
          onClick={() =>
            void editorFiles
              .saveDailyConfig(cfg)
              .then((c) => {
                setCfg(c);
                setSaved(c);
                notify("Daily notes settings saved");
              })
              .catch((e) => setError(errorMessage(e)))
          }
        >
          Save
        </TextAction>
      </div>
    </section>
  );
}
