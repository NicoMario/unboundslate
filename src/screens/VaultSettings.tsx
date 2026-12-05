// --- onboarding ---
// Settings → Vault (the open vault, where it syncs, switching, recent vaults)
// and the cloud part of Settings → Vault health (conflict copies, files not
// downloaded yet, leftover temp files). Docs: docs/onboarding.md.
import { VaultCompatibility } from "./VaultCompatibility";
import { useEffect, useState } from "react";
import { errorMessage } from "../lib/api";
import { useSlate } from "../lib/store";
import { locationLabel, switchVault, syncSentence, vaultsApi, type CloudHealth, type RecentVault } from "../lib/vaults";
import { TextAction } from "../components/ui";
import { isMac } from "../lib/platform"; // --- windows --- Finder / Explorer wording
import { DailySettings } from "../editor/daily"; // --- editor ---

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,220px)_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5">
      <span className="text-steel">{label}</span>
      <div className="min-w-0 text-soft">{children}</div>
    </div>
  );
}

export function VaultTab() {
  const { info, startOnboarding, openSettings, notify, setError } = useSlate();
  const [recent, setRecent] = useState<RecentVault[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    vaultsApi
      .recent()
      .then(setRecent)
      .catch(() => setRecent([]));
  useEffect(() => {
    void load();
  }, [info?.vault_path]);

  if (!info) return null;
  const loc = info.location;
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const open = (r: RecentVault) =>
    run(async () => {
      await switchVault({ kind: "open", path: r.path });
      notify(`Opened ${r.name}`);
    });

  return (
    <div className="flex max-w-[1100px] flex-col gap-10 px-12 py-10">
      <section aria-label="This vault" className="flex flex-col">
        <span className="pb-2 text-steel">This vault</span>
        <Row label={info.is_demo ? "Sample data (fictional)" : info.vault_name}>
          <span className="flex items-baseline gap-6">
            <span className="selectable min-w-0 flex-1 font-mono text-[13px] break-all text-bone">{info.vault_path}</span>
            <TextAction onClick={() => void vaultsApi.reveal().catch((e) => setError(errorMessage(e)))}>Show in Finder</TextAction>
          </span>
        </Row>
        <Row label="Sync">
          {loc ? syncSentence(loc) : "If a sync service already mirrors this folder, keep it in place."}{" "}
          <TextAction onClick={() => openSettings("sync")}>Sync settings</TextAction>
        </Row>
        <Row label="Compatibility"><VaultCompatibility key={info.vault_path} path={info.vault_path} /></Row>
        <Row label="Vault files">Tasks and Kanban cards use Markdown. Checkboxes stay in their source notes. Whiteboards use .canvas.json. Saved Kanban filters and column layouts live in .unboundslate/. Database views live in their Markdown note.</Row>
        <Row label="Index and write lock">
          <span className="selectable font-mono text-[12px] break-all">{info.state_dir}</span>
        </Row>
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-3 border-t border-line py-4">
          <TextAction disabled={busy} onClick={() => startOnboarding("open")}>
            Open another folder…
          </TextAction>
          <TextAction disabled={busy} onClick={() => startOnboarding("new")}>
            New vault…
          </TextAction>
          <TextAction
            disabled={busy || info.is_demo}
            muted
            onClick={() =>
              run(async () => {
                await switchVault({ kind: "demo" });
                notify("Opened the sample data (fictional)");
              })
            }
          >
            Open sample data
          </TextAction>
        </div>
      </section>

      <DailySettings /> {/* --- editor --- */}

      <section aria-label="Recent vaults" className="flex flex-col">
        <span className="pb-2 text-steel">Recent vaults</span>
        {recent === null ? (
          <span className="border-t border-line py-3 text-steel">Loading…</span>
        ) : recent.length === 0 ? (
          <span className="border-t border-line py-3 text-steel">None yet.</span>
        ) : (
          recent.map((r) => (
            <div key={r.path} className="grid grid-cols-[minmax(0,220px)_minmax(0,1fr)_auto] items-baseline gap-6 border-t border-line py-3">
              <span className={`truncate ${r.current ? "text-bone" : "text-soft"}`} title={r.name}>
                {r.is_demo ? "Sample data (fictional)" : r.name}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-mono text-[12px] text-steel" title={r.path}>
                  {r.display}
                </span>
                <span className={`text-[13px] ${r.exists ? "text-dim" : "text-amber"}`}>{!r.exists ? "Not found (moved, renamed or on a disconnected drive)" : r.location ? locationLabel(r.location) : "Local or manually mirrored"}</span>
              </span>
              <span className="flex gap-6">
                {r.current ? (
                  <span className="text-dim">Open now</span>
                ) : (
                  <TextAction disabled={busy || !r.exists} onClick={() => void open(r)}>
                    Open
                  </TextAction>
                )}
                {!r.current && (
                  <TextAction
                    muted
                    disabled={busy}
                    aria-label={`Remove ${r.name} from the recent vaults`}
                    onClick={() =>
                      run(async () => {
                        await vaultsApi.forget(r.path);
                        await load();
                      })
                    }
                  >
                    Remove
                  </TextAction>
                )}
              </span>
            </div>
          ))
        )}
        <span className="border-t border-line pt-3 text-[13px] text-steel">Removing an entry only shortens this list; the folder is not touched. The list is kept on this Mac (at most 10).</span>
      </section>
    </div>
  );
}

/** Conflict copies, online-only files and leftover temp files in the open vault. */
export function CloudHealthSection() {
  const { openDoc, info } = useSlate();
  const [h, setH] = useState<CloudHealth | null>(null);
  useEffect(() => {
    vaultsApi
      .health()
      .then(setH)
      .catch(() => setH(null));
  }, [info?.vault_path]);
  if (!h) return null;
  const sync = h.location ? locationLabel(h.location) : null;
  return (
    <div className="flex flex-col gap-8">
      <section aria-label="Possible sync conflicts" className="flex flex-col">
        <span className="pb-2 text-steel">Possible sync conflicts</span>
        {h.conflicts.length === 0 ? (
          <span className="border-t border-line py-2.5 text-steel">No conflict copies{sync ? ` from ${sync}` : ""} (“Note (1).md”, “Note 2.md”, “… conflicted copy …”).</span>
        ) : (
          <>
            <span className="max-w-[760px] pb-3 text-soft">
              {h.conflicts.length} {h.conflicts.length === 1 ? "file looks" : "files look"} like a second version a sync client kept when two devices changed the same file. Compare both, keep what you need and delete the copy in any editor or in Finder; the app never deletes them.
            </span>
            {h.conflicts.map((c) => (
              <div key={c.path} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 border-t border-line py-2.5">
                <span className="flex min-w-0 flex-col gap-1">
                  <button onClick={() => void openDoc(c.path)} title={c.path} className="truncate text-left text-bone hover:text-signal">
                    {c.path}
                  </button>
                  <span className="text-[13px] text-steel">{c.reason}</span>
                </span>
                <span className="min-w-0 text-steel">
                  {c.original ? (
                    <>
                      copy of{" "}
                      <button onClick={() => void openDoc(c.original!)} title={c.original} className="text-soft hover:text-signal">
                        {c.original}
                      </button>
                    </>
                  ) : (
                    "original not found next to it"
                  )}
                </span>
              </div>
            ))}
          </>
        )}
      </section>
      <section aria-label="Not downloaded yet" className="flex flex-col">
        <span className="pb-2 text-steel">Not downloaded yet</span>
        {h.not_downloaded.length === 0 ? (
          <span className="border-t border-line py-2.5 text-steel">Every file is on this Mac.</span>
        ) : (
          <>
            <span className="max-w-[760px] pb-3 text-soft">
              {h.not_downloaded.length} {h.not_downloaded.length === 1 ? "file is" : "files are"} online only. The app does not read them (that would start a download and could wait for the network); they are indexed once your sync app has downloaded them. In Finder: right-click → Download Now, or “Keep Downloaded” / “Always keep on this device” for the vault folder.
            </span>
            {h.not_downloaded.map((p) => (
              <span key={p} className="truncate border-t border-line py-2 font-mono text-[12px] text-soft" title={p}>
                {p}
              </span>
            ))}
          </>
        )}
      </section>
      {h.temp_files.length > 0 && (
        <section aria-label="Leftover temp files" className="flex flex-col">
          <span className="pb-2 text-steel">Leftover temp files</span>
          <span className="max-w-[760px] pb-3 text-soft">{isMac ? "Hidden files of a save that was interrupted (the app quit or the Mac lost power). The note itself is intact; these can be deleted in Finder (⌘⇧. shows hidden files)." : "Hidden files of a save that was interrupted (the app quit or the PC lost power). The note itself is intact; these can be deleted in Explorer (View → Show → Hidden items)."}</span>
          {h.temp_files.map((p) => (
            <span key={p} className="truncate border-t border-line py-2 font-mono text-[12px] text-soft" title={p}>
              {p}
            </span>
          ))}
        </section>
      )}
      {h.truncated && <span className="text-steel">Only the first 500 entries of each list are shown.</span>}
      <span className="text-[13px] text-steel">
        Index and write lock: <span className="selectable font-mono text-[12px] break-all">{h.state_dir}</span>
        {h.state_in_vault ? " (legacy storage inside the vault)" : " (on this device, outside the vault)"}
      </span>
    </div>
  );
}
