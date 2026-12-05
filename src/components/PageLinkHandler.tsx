import { useEffect, useState } from "react";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { errorMessage } from "../lib/api";
import { parsePageLink, resolveVault, type PageLink } from "../lib/pageLinks";
import { useSlate } from "../lib/store";
import { switchVault, vaultsApi } from "../lib/vaults";
import { outlineStore } from "../editor/outlineStore";
import { TextAction } from "./ui";

function jumpToHeading(id: string, heading: string) {
  function jump() {
    const outline = outlineStore.get();
    if (outline.noteId !== id) return false;
    const target = outline.headings.find(h => h.text.normalize().toLowerCase() === heading.normalize().toLowerCase());
    if (target) outline.jump(target.pos);
    else useSlate.getState().notify(`Heading not found: ${heading}`);
    return true;
  }
  if (jump()) return;
  const timer = window.setTimeout(() => { unsubscribe(); }, 5000);
  const unsubscribe = outlineStore.subscribe(() => {
    if (outlineStore.get().noteId !== id) return;
    unsubscribe();
    window.clearTimeout(timer);
    jump();
  });
}

let initialUrlHandled = false;
let navigation = Promise.resolve();

export function PageLinkHandler() {
  const [pending, setPending] = useState<PageLink | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    let active = true;
    function receive(raw: string) {
      if (!active) return;
      try {
        setWaiting(false);
        setPending(parsePageLink(raw));
      } catch (e) { useSlate.getState().setError(errorMessage(e)); }
    }
    const clicked = (e: MouseEvent) => {
      const url = (e.target as Element | null)?.closest?.("a")?.getAttribute("href") ?? "";
      if (/^(?:unboundslate|obsidian):\/\/open\?/i.test(url)) {
        e.preventDefault();
        receive(url);
      }
    };
    document.addEventListener("click", clicked, true);
    let unlisten: (() => void) | undefined;
    if (!document.querySelector('meta[name="unboundslate-web"]') && !location.pathname.endsWith("preview.html")) {
      void (async () => {
        let delivered = false;
        const stop = await onOpenUrl(urls => {
          delivered = true;
          if (urls[0]) receive(urls[0]);
        });
        if (!active) { stop(); return; }
        unlisten = stop;
        const initial = await getCurrent();
        if (!active || initialUrlHandled) return;
        initialUrlHandled = true;
        if (!delivered && initial?.[0]) receive(initial[0]);
      })().catch(e => { if (active) useSlate.getState().setError(errorMessage(e)); });
    }
    return () => { active = false; unlisten?.(); document.removeEventListener("click", clicked, true); };
  }, []);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    navigation = navigation.then(async () => {
      if (!active) return;
      const known = (await vaultsApi.recent()).filter(v => v.exists);
      const target = resolveVault(pending, known);
      if (!active) return;
      if (document.querySelector('[data-pending-save="true"]')) { setWaiting(true); return; }
      if (target !== useSlate.getState().info?.vault_path) await switchVault({ kind: "open", path: target });
      if (!active) return;
      const id = await invoke<string>("page_link_target", { file: pending.file });
      if (!active) return;
      await useSlate.getState().openDoc(id);
      if (!active) return;
      if (pending.heading && useSlate.getState().doc?.context.node.id === id) jumpToHeading(id, pending.heading);
      await getCurrentWindow().setFocus().catch(() => {});
      setPending(null);
    }).catch(e => { if (active) { useSlate.getState().setError(errorMessage(e)); setPending(null); } });
    return () => { active = false; };
  }, [pending, attempt]);
  return pending && waiting ? (
    <aside className="flex items-center justify-between gap-6 border-b border-line px-8 py-3" aria-live="polite">
      <span>Finish saving to open {pending.file}.</span>
      <TextAction onClick={() => setAttempt(n => n + 1)}>Open page</TextAction>
      <TextAction muted onClick={() => setPending(null)}>Dismiss</TextAction>
    </aside>
  ) : null;
}
