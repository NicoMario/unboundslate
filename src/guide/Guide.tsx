// --- guide --- the welcome guide: a short, full-window tour on the first
// launch of a device (where the vault lives, what goes where, coming from
// Obsidian, sync, the workspaces) and a "What's new" page once after an
// update. English and German. Same layout as the onboarding: hairlines, one
// bright action, no cards. Docs: docs/onboarding.md § Welcome guide.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useSlate } from "../lib/store";
import { platform, titleBarInset } from "../lib/platform";
import { vaultsApi } from "../lib/vaults";
import { api, errorMessage, inTauri } from "../lib/api";
import { Mark } from "../components/TopBar";
import { PrimaryButton, TextAction } from "../components/ui";
import { configDir, copyOf, fill, stepsOf, useGuide } from "./state";
import type { Item, Lang } from "./content";

/** Backticks become inline code; placeholders are filled for this platform. */
function Rich({ text, lang }: { text: string; lang: Lang }) {
  const parts = fill(text, lang, platform).split("`");
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <code key={i} className="font-mono text-[13px] text-bone">
            {p}
          </code>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

/** A hairline row: the term on the left, the explanation (and an action) on the right. */
function Row({ item, lang, children }: { item: Item; lang: Lang; children?: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(160px,220px)_1fr] gap-8 border-t border-line py-5 max-[1100px]:grid-cols-1 max-[1100px]:gap-2">
      <span className="text-bone">
        <Rich text={item.term} lang={lang} />
      </span>
      <span className="flex flex-col gap-2 leading-relaxed text-soft">
        <span>
          <Rich text={item.text} lang={lang} />
        </span>
        {children}
      </span>
    </div>
  );
}

/** A path on this device, shortened to ~ under the home folder on macOS. */
function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
}

/** Name (config.json on this device, also the author of stickies and comments) and language. */
function Profile({ lang }: { lang: Lang }) {
  const t = copyOf(lang).profile;
  const setLang = useGuide((g) => g.setLang);
  const notify = useSlate((s) => s.notify);
  const [name, setName] = useState<string | null>(null);
  const saved = useRef("");
  useEffect(() => {
    let live = true;
    api
      .getDisplayName()
      .then((n) => {
        if (!live) return;
        saved.current = n;
        setName(n);
      })
      .catch(() => live && setName(""));
    return () => {
      live = false;
    };
  }, []);
  const save = () => {
    const next = (name ?? "").trim();
    if (name === null || !next || next === saved.current) return;
    api
      .setDisplayName(next)
      .then((n) => {
        saved.current = n;
        setName(n);
      })
      .catch((e) => notify(errorMessage(e), "error"));
  };
  return (
    <>
      <div className="grid grid-cols-[minmax(160px,220px)_1fr] gap-8 border-t border-line py-5 max-[1100px]:grid-cols-1 max-[1100px]:gap-2">
        <label htmlFor="guide-name" className="text-bone">
          {t.name}
        </label>
        <span className="flex flex-col gap-2">
          <input
            id="guide-name"
            value={name ?? ""}
            disabled={name === null}
            maxLength={80}
            autoComplete="name"
            onChange={(e) => setName(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => e.key === "Enter" && save()}
            className="focus-line max-w-[420px] border-b border-edge bg-transparent py-2 text-bone outline-none"
          />
          <span className="text-steel">{t.nameHint}</span>
        </span>
      </div>
      <div className="grid grid-cols-[minmax(160px,220px)_1fr] gap-8 border-t border-line py-5 max-[1100px]:grid-cols-1 max-[1100px]:gap-2">
        <span className="text-bone">{t.language}</span>
        <span role="group" aria-label={t.language} className="flex gap-6">
          {(["en", "de"] as const).map((l) => (
            <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={lang === l ? "text-bone underline underline-offset-4" : "text-steel hover:text-bone"}>
              {copyOf(l).lang}
            </button>
          ))}
        </span>
      </div>
      {t.local.map((item) => (
        <Row key={item.term} item={item} lang={lang} />
      ))}
    </>
  );
}

export function Guide() {
  const { mode, step, lang, go, setLang, close, open } = useGuide();
  const { info, go: show, openSettings, startOnboarding } = useSlate();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), [mode, step]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  if (!mode) return null;
  const t = copyOf(lang);
  const steps = stepsOf(mode);
  const id = steps[Math.min(step, steps.length - 1)];
  const last = step >= steps.length - 1;
  /** Leave the guide, then do something in the app. */
  const leave = (then: () => void) => {
    close();
    then();
  };

  let title = "";
  let lead = "";
  let body: ReactNode = null;

  if (id === "whatsnew") {
    title = t.whatsnew.title;
    lead = t.whatsnew.lead;
    body = t.whatsnew.items.map((item) => <Row key={item.term} item={item} lang={lang} />);
  } else if (id === "profile") {
    title = t.profile.title;
    lead = t.profile.lead;
    body = <Profile lang={lang} />;
  } else if (id === "places") {
    title = t.places.title;
    lead = t.places.lead;
    const where = (path: string | null | undefined) => (
      <span className="font-mono text-[13px] break-all text-steel">{path ? shortPath(path) : <Rich text={t.places.unknownPath} lang={lang} />}</span>
    );
    body = (
      <>
        <Row item={t.places.vault} lang={lang}>
          {where(info?.vault_path)}
          {inTauri && !info?.is_demo && (
            <span>
              <TextAction onClick={() => void vaultsApi.reveal()}>
                <Rich text={t.places.reveal} lang={lang} />
              </TextAction>
            </span>
          )}
        </Row>
        <Row item={t.places.device} lang={lang}>
          {where(info?.state_dir)}
        </Row>
        <Row item={t.places.app} lang={lang}>
          {where(configDir(platform))}
        </Row>
      </>
    );
  } else if (id === "files") {
    title = t.files.title;
    lead = t.files.lead;
    body = (
      <>
        {t.files.rows.map((item) => (
          <Row key={item.term} item={item} lang={lang} />
        ))}
        <p className="m-0 border-t border-line pt-5 text-steel">
          <Rich text={t.files.backup} lang={lang} />
        </p>
      </>
    );
  } else if (id === "obsidian") {
    title = t.obsidian.title;
    lead = t.obsidian.lead;
    body = (
      <>
        {t.obsidian.steps.map((item) => (
          <Row key={item.term} item={item} lang={lang} />
        ))}
        <div className="flex flex-col gap-3 border-t border-line pt-5">
          <p className="m-0 leading-relaxed text-steel">
            <Rich text={t.obsidian.plugins} lang={lang} />
          </p>
          <span>
            <TextAction onClick={() => leave(() => startOnboarding("open"))}>{t.obsidian.action}</TextAction>
          </span>
        </div>
      </>
    );
  } else if (id === "sync") {
    title = t.sync.title;
    lead = t.sync.lead;
    body = (
      <>
        {t.sync.ways.map((item) => (
          <Row key={item.term} item={item} lang={lang} />
        ))}
        <div className="flex flex-col gap-3 border-t border-line pt-5">
          <p className="m-0 text-steel">{t.sync.oneWay}</p>
          <span>
            <TextAction onClick={() => leave(() => openSettings("sync"))}>{t.sync.action}</TextAction>
          </span>
        </div>
      </>
    );
  } else {
    title = t.workspaces.title;
    lead = t.workspaces.lead;
    body = (
      <>
        {t.workspaces.rows.map((item) => (
          <Row key={item.term} item={item} lang={lang}>
            <span>
              <TextAction muted onClick={() => leave(() => (item.screen === "agents" ? openSettings("agents") : show(item.screen)))}>
                {lang === "de" ? `${item.term} öffnen` : `Open ${item.term}`}
              </TextAction>
            </span>
          </Row>
        ))}
        <div className="flex flex-col gap-2 border-t border-line pt-5 text-steel">
          <p className="m-0">
            <Rich text={t.workspaces.command} lang={lang} />
          </p>
          <p className="m-0">{t.workspaces.reopen}</p>
          <span>
            <TextAction muted onClick={() => leave(() => startOnboarding("where"))}>
              {t.workspaces.setup}
            </TextAction>
          </span>
        </div>
      </>
    );
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="guide-title" className="fixed inset-0 z-50 flex flex-col bg-void">
      <header data-tauri-drag-region className={`flex h-14 shrink-0 items-stretch border-b border-line pr-12 ${titleBarInset}`}>
        <div data-tauri-drag-region className="flex w-[72px] items-center">
          <Mark />
        </div>
        <nav aria-label={lang === "de" ? "Schritte der Anleitung" : "Guide steps"} className="flex items-center gap-8 max-[1100px]:gap-5">
          {steps.map((s, i) => (
            <button key={s} onClick={() => go(i)} aria-current={i === step ? "step" : undefined} className={i === step ? "text-bone" : i < step ? "text-steel hover:text-bone" : "text-dim hover:text-bone"}>
              {t.steps[s]}
            </button>
          ))}
        </nav>
        <div data-tauri-drag-region className="flex-1" />
        <div role="group" aria-label={lang === "de" ? "Sprache" : "Language"} className="flex items-center gap-5">
          {(["en", "de"] as const).map((l) => (
            <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={lang === l ? "text-bone" : "text-steel hover:text-bone"}>
              {copyOf(l).lang}
            </button>
          ))}
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex w-full max-w-[920px] flex-col gap-8 px-12 pt-12 pb-10">
          <div className="flex flex-col gap-4">
            <h1 id="guide-title" ref={heading} tabIndex={-1} style={{ outline: "none" }} className="m-0 text-[40px] font-light tracking-[-0.035em]">
              {title}
            </h1>
            <p className="m-0 max-w-[680px] leading-relaxed text-soft">
              <Rich text={lead} lang={lang} />
            </p>
          </div>
          <div className="flex flex-col">{body}</div>
        </div>
      </main>
      <footer className="flex shrink-0 items-center gap-8 border-t border-rule px-12 py-6">
        {mode === "whatsnew" ? (
          <>
            <PrimaryButton onClick={close}>{t.done}</PrimaryButton>
            <TextAction onClick={() => open("tour")}>{t.tour}</TextAction>
          </>
        ) : (
          <>
            <PrimaryButton onClick={() => (last ? close() : go(step + 1))}>{last ? t.start : t.next}</PrimaryButton>
            {step > 0 && <TextAction onClick={() => go(step - 1)}>{t.back}</TextAction>}
            <span className="flex-1" />
            {!last && (
              <TextAction muted onClick={close}>
                {t.skip}
              </TextAction>
            )}
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * Mounted in the app shell (a vault is open). Opens what this device has not
 * seen yet. The browser preview opens it only on request, so screenshots and
 * tests of other screens stay unchanged: preview.html?guide=tour|whatsnew
 * (&guidestep=N, &lang=en|de).
 */
export function GuideHost() {
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const g = useGuide.getState();
    const lang = q.get("lang");
    if (lang === "en" || lang === "de") useGuide.setState({ lang });
    const asked = q.get("guide");
    if (asked === "tour" || asked === "whatsnew") {
      g.open(asked);
      g.go(Number(q.get("guidestep") ?? 0) || 0);
    } else if (inTauri && !location.pathname.endsWith("preview.html")) g.openIfNew(); // the preview mocks the bridge
  }, []);
  return <Guide />;
}
