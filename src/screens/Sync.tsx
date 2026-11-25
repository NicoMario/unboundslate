// Sync across devices (Agents screen): status, backend setup, conflicts.
// End-to-end encrypted; see docs/sync.md.
import { useEffect, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { errorMessage, inTauri } from "../lib/api";
import { useSlate } from "../lib/store";
import { Dot, SecondaryButton, Tabs, TextAction } from "../components/ui";
import {
  emptyBackend,
  missingField,
  onSyncStatus,
  reportSummary,
  syncApi,
  type BackendConfig,
  type BackendKind,
  type Choice,
  type ConflictVersions,
  type ConflictView,
  type SyncStatus,
} from "../lib/sync";

const field = "focus-line selectable min-w-0 border-b border-rule bg-transparent py-1.5 text-bone outline-none placeholder:text-dim focus:border-signal";

function clock(iso: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return today ? time : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[220px_minmax(0,1fr)] items-baseline gap-6 border-t border-line py-3.5">
      <span className="text-steel">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

export function Sync() {
  const { setError, notify, refresh } = useSlate();
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [conflicts, setConflicts] = useState<ConflictView[]>([]);
  const [busy, setBusy] = useState(false);

  const load = () =>
    Promise.all([syncApi.status(), syncApi.conflicts()])
      .then(([s, c]) => {
        setSt(s);
        setConflicts(c);
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 15000);
    const off = inTauri ? onSyncStatus(() => void load()) : null;
    return () => {
      window.clearInterval(t);
      void off?.then((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!st) return null;

  const syncNow = async () => {
    setBusy(true);
    try {
      const r = await syncApi.now();
      notify(`Sync: ${reportSummary(r)}`);
      await Promise.all([load(), refresh()]);
    } catch (e) {
      setError(errorMessage(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const running = busy || st.running;
  const tone = !st.configured || !st.enabled ? "steel" : st.last_error ? "amber" : conflicts.length ? "amber" : running ? "signal" : "verified";
  const headline = !st.configured
    ? "Sync is off · everything stays on this Mac"
    : !st.enabled
      ? "Sync paused"
      : running
        ? "Syncing"
        : st.last_error
          ? `Last sync failed ${clock(st.last_attempt)} · changes wait here and go out when the store is reachable`
          : `Synced ${clock(st.last_sync)} · ${st.pending} waiting · ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} · ${st.devices.length} device${st.devices.length === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-col gap-4" data-testid="sync">
      <div className="flex items-end justify-between gap-8">
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-2.5 text-steel">
            <Dot tone={tone} />
            {headline}
          </span>
          <h2 className="m-0 text-[28px] font-light tracking-[-0.03em]">Sync across devices</h2>
          <p className="m-0 max-w-[720px] leading-relaxed text-steel">
            Files are encrypted on this Mac before they leave it. The store, a folder, WebDAV, S3 or Git, only ever holds sealed
            blobs with random names, never a title or a line of text. Notes merge per line and frontmatter key, boards per element;
            when two devices change the same thing, both versions are kept until you choose.
          </p>
        </div>
        {st.configured && (
          <SecondaryButton onClick={() => void syncNow()} disabled={running || !st.enabled} className="h-10 px-5 text-[14px]">
            {running ? "Syncing" : "Sync now"}
          </SecondaryButton>
        )}
      </div>

      {st.configured ? <Configured st={st} reload={load} /> : <Setup st={st} reload={load} />}
      {st.configured && <Conflicts conflicts={conflicts} reload={load} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Configured({ st, reload }: { st: SyncStatus; reload: () => Promise<void> }) {
  const { setError, notify } = useSlate();
  const [confirm, setConfirm] = useState(false);
  const r = st.last_report;
  const pause = async (forget: boolean) => {
    try {
      await syncApi.disable(forget);
      notify(forget ? "Sync turned off. The key was removed from the Keychain; your files and the store are unchanged." : "Sync paused.");
      setConfirm(false);
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div className="flex flex-col border-b border-line">
      <Row label="Encrypted store">
        <span className="truncate font-mono text-[13px] text-bone">{st.backend_label}</span>
        <span className="text-[12px] text-steel">
          XChaCha20-Poly1305 · key in the macOS Keychain · store <span className="font-mono">{st.store_id}</span>
        </span>
      </Row>
      <Row label="Devices">
        {st.devices.map((d) => (
          <span key={d.id} className="flex items-baseline gap-3">
            <span className={d.this_device ? "text-bone" : "text-soft"}>{d.name}</span>
            <span className="text-[12px] text-steel">{d.this_device ? "this Mac" : `last synced ${clock(d.last_seen)}`}</span>
          </span>
        ))}
        {st.devices.length === 1 && <span className="text-[12px] text-steel">Join from another Mac with the recovery key or passphrase.</span>}
      </Row>
      <Row label="Waiting to sync">
        <span className="telemetry text-[28px]">{st.pending}</span>
        {st.pending_paths.length > 0 && <span className="truncate font-mono text-[12px] text-steel">{st.pending_paths.slice(0, 4).join("  ")}</span>}
        <span className="text-[12px] text-steel">
          Every {st.interval_minutes} min, 20 s after you stop editing, and on Sync now. Offline changes wait here.
        </span>
      </Row>
      {(r || st.last_error) && (
        <Row label="Last run">
          {st.last_error ? <span className="text-amber">{st.last_error}</span> : r && <span className="text-soft">{reportSummary(r)}</span>}
          {r && [...r.notes, ...r.errors].slice(0, 4).map((n) => (
            <span key={n} className="text-[12px] text-steel">
              {n}
            </span>
          ))}
        </Row>
      )}
      <div className="flex gap-6 border-t border-line py-3">
        {st.enabled ? (
          <TextAction muted onClick={() => void pause(false)}>
            Pause sync
          </TextAction>
        ) : (
          <TextAction onClick={() => void syncApi.resume().then(reload)}>Resume sync</TextAction>
        )}
        {confirm ? (
          <>
            <TextAction onClick={() => void pause(true)}>Turn off and forget the key on this Mac</TextAction>
            <TextAction muted onClick={() => setConfirm(false)}>
              Cancel
            </TextAction>
          </>
        ) : (
          <TextAction muted onClick={() => setConfirm(true)}>
            Turn off
          </TextAction>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

const BACKENDS: { id: BackendKind; label: string }[] = [
  { id: "folder", label: "Folder" },
  { id: "webdav", label: "WebDAV" },
  { id: "s3", label: "S3" },
  { id: "git", label: "Git" },
];

function Setup({ st, reload }: { st: SyncStatus; reload: () => Promise<void> }) {
  const { setError, notify } = useSlate();
  const [mode, setMode] = useState<"create" | "join">("create");
  const [backend, setBackend] = useState<BackendConfig>(emptyBackend("folder"));
  const [secret, setSecret] = useState("");
  const [keyMode, setKeyMode] = useState<"recovery" | "passphrase">("recovery");
  const [passphrase, setPassphrase] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [recovery, setRecovery] = useState("");
  const [device, setDevice] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const set = (patch: Partial<Record<string, string | boolean>>) => setBackend({ ...backend, ...patch } as BackendConfig);
  const missing =
    missingField(backend, secret) ??
    (mode === "create" && keyMode === "passphrase"
      ? passphrase.length < 8
        ? "The passphrase needs 8 characters or more"
        : passphrase !== confirmPass
          ? "The passphrases differ"
          : null
      : mode === "join" && !recovery.trim() && !passphrase
        ? "Enter the recovery key or the passphrase"
        : null);

  const submit = async () => {
    setBusy(true);
    try {
      const res = await syncApi.setup({
        backend,
        secret: secret || null,
        mode,
        passphrase: (mode === "create" ? keyMode === "passphrase" : !recovery.trim()) ? passphrase : null,
        recovery_key: mode === "join" ? recovery.trim() || null : null,
        device_name: device.trim() || null,
      });
      setSecret("");
      setPassphrase("");
      setConfirmPass("");
      if (res.recovery_key) setShown(res.recovery_key);
      else {
        notify("Joined the encrypted store. The first sync is running.");
        await reload();
        void syncApi.now().then(reload).catch((e) => setError(errorMessage(e)));
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (shown) {
    return (
      <div className="flex flex-col gap-4 border-y border-line py-6">
        <span className="text-steel">Recovery key · shown once</span>
        <code className="selectable font-mono text-[22px] leading-relaxed font-light tracking-[0.04em] break-all text-bone">{shown}</code>
        <p className="m-0 max-w-[720px] leading-relaxed text-steel">
          Enter it on your other Macs (Join a store) and keep it in a password manager. It is the only way into the store if this Mac
          is lost{keyMode === "passphrase" ? " or the passphrase is forgotten" : ""}. Nobody, including UnboundSlate, can recover it.
        </p>
        <div className="flex gap-6">
          <TextAction
            onClick={() => {
              void navigator.clipboard.writeText(shown);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </TextAction>
          <TextAction
            onClick={() => {
              setShown(null);
              void reload();
              void syncApi.now().then(reload).catch((e) => setError(errorMessage(e)));
            }}
          >
            I saved it, start syncing
          </TextAction>
        </div>
      </div>
    );
  }

  const input = (label: string, value: string, onChange: (v: string) => void, opts: { placeholder?: string; type?: string; mono?: boolean } = {}) => (
    <Row label={label}>
      <input
        type={opts.type ?? "text"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={opts.placeholder}
        aria-label={label}
        className={`${field} ${opts.mono ? "font-mono text-[13px]" : ""}`}
      />
    </Row>
  );

  return (
    <div className="flex flex-col gap-5">
      <Tabs
        label="Store"
        value={mode}
        onChange={setMode}
        options={[
          { id: "create", label: "New encrypted store" },
          { id: "join", label: "Join a store from another Mac" },
        ]}
      />
      <div className="flex flex-col border-b border-line">
        <div className="grid grid-cols-[220px_minmax(0,1fr)] items-baseline gap-6 py-3.5">
          <span className="text-steel">Where it lives</span>
          <div className="flex gap-7">
            {BACKENDS.map((b) => (
              <button
                key={b.id}
                onClick={() => {
                  setBackend(emptyBackend(b.id));
                  setSecret("");
                }}
                aria-pressed={backend.kind === b.id}
                className={`-mb-px border-b pb-1 transition-colors duration-150 ${backend.kind === b.id ? "border-bone text-bone" : "border-transparent text-steel hover:text-bone"}`}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>

        {backend.kind === "folder" && (
          <Row label="Folder">
            <div className="flex items-baseline gap-5">
              <input
                value={backend.path}
                onChange={(e) => set({ path: e.target.value })}
                placeholder="~/Library/Mobile Documents/com~apple~CloudDocs/UnboundSlate"
                aria-label="Folder"
                className={`${field} flex-1 font-mono text-[13px]`}
              />
              <TextAction
                onClick={() =>
                  void open({ directory: true, title: "Folder for the encrypted store" })
                    .then((p) => typeof p === "string" && set({ path: p }))
                    .catch((e) => setError(errorMessage(e)))
                }
              >
                Choose
              </TextAction>
            </div>
            <span className="text-[12px] text-steel">iCloud Drive, Dropbox, Syncthing, a NAS share or a USB disk. Not the vault itself.</span>
          </Row>
        )}
        {backend.kind === "webdav" && (
          <>
            {input("WebDAV URL", backend.url, (v) => set({ url: v }), { placeholder: "https://cloud.example.com/remote.php/dav/files/me/UnboundSlate/", mono: true })}
            {input("User name", backend.username, (v) => set({ username: v }))}
            {input("Password", secret, setSecret, { type: "password", placeholder: "App password; stored in the Keychain" })}
          </>
        )}
        {backend.kind === "s3" && (
          <>
            {input("Endpoint", backend.endpoint, (v) => set({ endpoint: v }), { mono: true, placeholder: "https://s3.eu-central-1.amazonaws.com" })}
            {input("Region", backend.region, (v) => set({ region: v }), { mono: true })}
            {input("Bucket", backend.bucket, (v) => set({ bucket: v }), { mono: true })}
            {input("Prefix", backend.prefix, (v) => set({ prefix: v }), { mono: true, placeholder: "optional folder in the bucket" })}
            {input("Access key id", backend.access_key_id, (v) => set({ access_key_id: v }), { mono: true })}
            {input("Secret access key", secret, setSecret, { type: "password", placeholder: "Stored in the Keychain" })}
            <Row label="Addressing">
              <span className="flex gap-6">
                <TextAction muted={!backend.path_style} onClick={() => set({ path_style: true })}>
                  Path style (MinIO, R2, B2)
                </TextAction>
                <TextAction muted={backend.path_style} onClick={() => set({ path_style: false })}>
                  Virtual host (AWS)
                </TextAction>
              </span>
            </Row>
          </>
        )}
        {backend.kind === "git" && (
          <>
            {input("Repository", backend.url, (v) => set({ url: v }), { mono: true, placeholder: "git@github.com:me/slate-sync.git" })}
            {input("Branch", backend.branch, (v) => set({ branch: v }), { mono: true })}
            <Row label="">
              <span className="text-[12px] text-steel">Uses your git command and SSH keys. Commits contain only encrypted blobs; a private, empty repository is best.</span>
            </Row>
          </>
        )}

        {mode === "create" ? (
          <Row label="Key">
            <span className="flex gap-6">
              <TextAction muted={keyMode !== "recovery"} onClick={() => setKeyMode("recovery")}>
                Generate a recovery key
              </TextAction>
              <TextAction muted={keyMode !== "passphrase"} onClick={() => setKeyMode("passphrase")}>
                Use a passphrase
              </TextAction>
            </span>
            <span className="text-[12px] text-steel">
              {keyMode === "recovery"
                ? "A random 256-bit key, shown once as 56 characters. The strongest option."
                : "Derived with Argon2id (64 MiB, 3 passes). A recovery key is shown as well."}
            </span>
          </Row>
        ) : (
          input("Recovery key", recovery, setRecovery, { mono: true, placeholder: "XXXX-XXXX-… from the first Mac" })
        )}
        {(mode === "join" || keyMode === "passphrase") &&
          input(mode === "join" ? "or passphrase" : "Passphrase", passphrase, setPassphrase, { type: "password", placeholder: mode === "join" ? "If the store was made with one" : "8 characters or more; a sentence works well" })}
        {mode === "create" && keyMode === "passphrase" && input("Repeat passphrase", confirmPass, setConfirmPass, { type: "password" })}
        {input("This Mac is called", device, setDevice, { placeholder: st.device_name ?? "This Mac" })}
      </div>
      <div className="flex items-center gap-6">
        <SecondaryButton onClick={() => void submit()} disabled={busy || !!missing} className="h-10 px-5 text-[14px]">
          {busy ? (mode === "create" ? "Creating" : "Joining") : mode === "create" ? "Create encrypted store" : "Join store"}
        </SecondaryButton>
        {missing && <span className="text-[13px] text-steel">{missing}</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function sideLabel(s: ConflictView["mine"], who: "mine" | "theirs") {
  const name = s.this_device ? `${s.device_name}, this Mac` : s.device_name;
  return `${who === "mine" ? "Mine" : "Theirs"} · ${name}${s.deleted ? " · deleted" : ""}`;
}

function Conflicts({ conflicts, reload }: { conflicts: ConflictView[]; reload: () => Promise<void> }) {
  const { setError, notify, refresh, openDoc } = useSlate();
  const [openId, setOpenId] = useState<string | null>(null);
  const [versions, setVersions] = useState<ConflictVersions | null>(null);

  const resolve = async (c: ConflictView, choice: Choice) => {
    try {
      await syncApi.resolve(c.id, choice);
      notify(choice === "both" ? `Kept both versions of ${c.path.split("/").pop()}` : `Kept ${choice === "mine" ? "your" : "the other"} version of ${c.path.split("/").pop()}`);
      if (openId === c.id) setOpenId(null);
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const toggle = async (c: ConflictView) => {
    if (openId === c.id) return setOpenId(null);
    try {
      setVersions(await syncApi.versions(c.id));
      setOpenId(c.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="flex flex-col gap-2 pt-4">
      <h3 className="m-0 text-[20px] font-light tracking-[-0.02em]">
        Conflicts <span className="telemetry text-steel">{conflicts.length}</span>
      </h3>
      <div className="flex flex-col border-b border-line">
        {conflicts.length === 0 && <span className="border-t border-line py-4 text-steel">No conflicts. Changes from all devices merged cleanly.</span>}
        {conflicts.map((c) => (
          <div key={c.id} className="flex flex-col border-t border-line">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-6 py-3">
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex items-baseline gap-3">
                  <span className="truncate font-mono text-[13px] text-bone">{c.path}</span>
                  <span className="shrink-0 text-[12px] text-amber">
                    {c.kind === "content" ? `${c.hunks} place${c.hunks === 1 ? "" : "s"}` : c.kind === "binary" ? "file replaced on both" : "deleted vs changed"}
                  </span>
                </span>
                <span className="text-[12px] text-steel">
                  {c.detail} · {clock(c.at)}
                </span>
              </span>
              <span className="flex gap-5 text-[13px]">
                <TextAction onClick={() => void resolve(c, "mine")}>Keep mine{c.mine.deleted ? " (deleted)" : ""}</TextAction>
                <TextAction onClick={() => void resolve(c, "theirs")}>Keep theirs{c.theirs.deleted ? " (deleted)" : ""}</TextAction>
                <TextAction onClick={() => void resolve(c, "both")}>Keep both</TextAction>
                <TextAction muted onClick={() => void toggle(c)}>
                  {openId === c.id ? "Close" : "Open both"}
                </TextAction>
              </span>
            </div>
            {openId === c.id && versions && (
              <div className="grid grid-cols-2 border-t border-line">
                {(["mine", "theirs"] as const).map((who, i) => (
                  <div key={who} className={`flex min-w-0 flex-col gap-2 py-3 ${i ? "border-l border-line pl-5" : "pr-5"}`}>
                    <span className="flex items-baseline justify-between gap-4 text-[12px]">
                      <span className="text-steel">
                        {sideLabel(c[who], who)}
                        {c.in_place === who && <span className="text-verified"> · in the file now</span>}
                      </span>
                      {c.in_place === who && !c[who].deleted && (
                        <TextAction className="text-[12px]" onClick={() => void openDoc(c.path)}>
                          Open file
                        </TextAction>
                      )}
                      {c.in_place !== who && c.copy_path && (
                        <TextAction className="text-[12px]" onClick={() => void openDoc(c.copy_path!)}>
                          Open copy
                        </TextAction>
                      )}
                    </span>
                    {versions.binary ? (
                      <span className="font-mono text-[12px] text-soft">{c.in_place === who ? c.path : c.copy_path ?? c.path}</span>
                    ) : (
                      <pre className="selectable m-0 max-h-[280px] overflow-auto font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-soft">
                        {versions[who] ?? "(deleted on this device)"}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
