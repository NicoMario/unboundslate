// --- guide --- when the welcome guide opens, in which language, and the small
// state it keeps. Everything is stored in the webview's localStorage of this
// device (not in the vault): having seen the guide is a fact about this
// computer, and the guide must never write into a user's folder.
import { create } from "zustand";
import { COPY, TOUR, WHATS_NEW_VERSION, type GuideCopy, type Lang, type StepId } from "./content";
import type { Platform } from "../lib/platform";

const SEEN_KEY = "unboundslate.guide.seen";
const LANG_KEY = "unboundslate.guide.lang";

export type GuideMode = "tour" | "whatsnew";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage disabled: the guide simply opens from the top bar
  }
}

/**
 * What to show at launch. Nothing recorded on this device: the full tour.
 * The tour or "What's new" of an older release seen: "What's new" once.
 */
export function initialMode(seen: string | null, current = WHATS_NEW_VERSION): GuideMode | null {
  if (!seen) return "tour";
  return seen === current ? null : "whatsnew";
}

/** The steps of a mode. "What's new" is a single page with a link into the tour. */
export function stepsOf(mode: GuideMode): StepId[] {
  return mode === "whatsnew" ? ["whatsnew"] : TOUR;
}

/** German for German-speaking systems, English otherwise, unless chosen. */
export function detectLang(saved: string | null, languages: readonly string[]): Lang {
  if (saved === "en" || saved === "de") return saved;
  const first = languages.find(Boolean) ?? "en";
  return first.toLowerCase().startsWith("de") ? "de" : "en";
}

/** Fill the placeholders of a guide sentence for this platform and language. */
export function fill(text: string, lang: Lang, platform: Platform): string {
  const mac = platform === "mac";
  const keychain = lang === "de" ? (mac ? "im macOS-Schlüsselbund" : platform === "windows" ? "in der Windows-Anmeldeinformationsverwaltung" : "im Schlüsselspeicher des Systems") : mac ? "the macOS Keychain" : platform === "windows" ? "Windows Credential Manager" : "the system keyring";
  const fileManager = mac ? "Finder" : platform === "windows" ? "Explorer" : lang === "de" ? "Dateimanager" : "file manager";
  return text.replaceAll("{mod}", mac ? "⌘" : "Ctrl").replaceAll("{keychain}", keychain).replaceAll("{fileManager}", fileManager);
}

/** Where the app's own settings live (platform::config_dir in Rust). */
export function configDir(platform: Platform): string | null {
  if (platform === "mac") return "~/Library/Application Support/dev.unboundslate.desktop";
  if (platform === "windows") return "%APPDATA%\\dev.unboundslate.desktop";
  return null;
}

interface GuideState {
  mode: GuideMode | null;
  step: number;
  lang: Lang;
  open: (mode: GuideMode) => void;
  /** At launch: open what this device has not seen yet. */
  openIfNew: () => void;
  go: (step: number) => void;
  setLang: (lang: Lang) => void;
  /** Close and remember the current release as seen. */
  close: () => void;
}

export const useGuide = create<GuideState>((set) => ({
  mode: null,
  step: 0,
  lang: detectLang(store()?.getItem(LANG_KEY) ?? null, typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language]),
  open: (mode) => set({ mode, step: 0 }),
  openIfNew: () => {
    const mode = initialMode(store()?.getItem(SEEN_KEY) ?? null);
    if (mode) set({ mode, step: 0 });
  },
  go: (step) => set({ step }),
  setLang: (lang) => {
    store()?.setItem(LANG_KEY, lang);
    set({ lang });
  },
  close: () => {
    store()?.setItem(SEEN_KEY, WHATS_NEW_VERSION);
    set({ mode: null, step: 0 });
  },
}));

export const copyOf = (lang: Lang): GuideCopy => COPY[lang];
