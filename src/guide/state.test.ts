import { describe, expect, it } from "vitest";
import { COPY, TOUR, WHATS_NEW_VERSION } from "./content";
import { configDir, detectLang, fill, initialMode, stepsOf } from "./state";

/** The shape of a value: keys and list lengths, not the words. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shape);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "screen" ? x : shape(x)]));
  return typeof v;
}

describe("welcome guide", () => {
  it("opens the tour on a new device and What's new once after an update", () => {
    expect(initialMode(null)).toBe("tour");
    expect(initialMode(WHATS_NEW_VERSION)).toBeNull();
    expect(initialMode("0.1.0", "0.2.0")).toBe("whatsnew");
    expect(stepsOf("tour")).toEqual(TOUR);
    expect(stepsOf("whatsnew")).toEqual(["whatsnew"]);
  });

  it("follows the system language and a saved choice", () => {
    expect(detectLang(null, ["de-DE", "en-US"])).toBe("de");
    expect(detectLang(null, ["de-AT"])).toBe("de");
    expect(detectLang(null, ["en-GB", "de-DE"])).toBe("en");
    expect(detectLang(null, [])).toBe("en");
    expect(detectLang("en", ["de-DE"])).toBe("en");
    expect(detectLang("fr", ["de-CH"])).toBe("de");
  });

  it("has the same structure in English and German", () => {
    expect(shape(COPY.de)).toEqual(shape(COPY.en));
    for (const lang of ["en", "de"] as const) for (const step of TOUR) expect(COPY[lang].steps[step]).toBeTruthy();
  });

  it("fills platform words and leaves no placeholder", () => {
    const all = (lang: "en" | "de") => JSON.stringify(COPY[lang]);
    for (const lang of ["en", "de"] as const)
      for (const p of ["mac", "windows", "other"] as const) expect(fill(all(lang), lang, p)).not.toMatch(/\{(mod|keychain|fileManager)\}/);
    expect(fill("{mod}+K", "en", "mac")).toBe("⌘+K");
    expect(fill("{mod}+K", "de", "windows")).toBe("Ctrl+K");
    expect(fill("kept in {keychain}", "en", "windows")).toBe("kept in Windows Credential Manager");
    expect(fill("liegen {keychain}", "de", "mac")).toBe("liegen im macOS-Schlüsselbund");
    expect(configDir("windows")).toBe("%APPDATA%\\dev.unboundslate.desktop");
  });

  it("uses no emoji and no exclamation marks (DESIGN.md)", () => {
    const text = JSON.stringify(COPY);
    expect(text).not.toMatch(/!/);
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
