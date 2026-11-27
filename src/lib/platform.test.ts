// --- windows ---
import { describe, expect, it } from "vitest";
import { detectPlatform, formatKeys, joinVaultFile, modPressed } from "./platform";

describe("platform detection", () => {
  it("reads navigator.platform and the preview override", () => {
    expect(detectPlatform("MacIntel")).toBe("mac");
    expect(detectPlatform("Win32")).toBe("windows");
    expect(detectPlatform("Windows")).toBe("windows"); // userAgentData.platform
    expect(detectPlatform("Linux x86_64")).toBe("other");
    expect(detectPlatform("")).toBe("mac"); // jsdom: stable tests
    expect(detectPlatform("MacIntel", "windows")).toBe("windows");
    expect(detectPlatform("Win32", "mac")).toBe("mac");
  });
});

describe("shortcut labels", () => {
  const win = (s: string) => formatKeys(s, false);
  it("are unchanged on macOS", () => {
    expect(formatKeys("Group (⌘G)", true)).toBe("Group (⌘G)");
    expect(formatKeys("⌥Space", true)).toBe("⌥Space");
  });
  it("become Ctrl / Alt / Shift on Windows", () => {
    expect(win("Group (⌘G)")).toBe("Group (Ctrl+G)");
    expect(win("⌘Z / ⇧⌘Z")).toBe("Ctrl+Z / Ctrl+Shift+Z");
    expect(win("⌘C ⌘X ⌘V")).toBe("Ctrl+C Ctrl+X Ctrl+V");
    expect(win("⌘] / ⌘[")).toBe("Ctrl+] / Ctrl+[");
    expect(win("⌘⌥M")).toBe("Ctrl+Alt+M");
    expect(win("⌘⇧D")).toBe("Ctrl+Shift+D");
    expect(win("⇧⌥T")).toBe("Alt+Shift+T");
    expect(win("⌘⏎")).toBe("Ctrl+Enter");
    expect(win("⇧⏎ new line")).toBe("Shift+Enter new line");
    expect(win("Move to trash  ⌘⌫")).toBe("Move to trash  Ctrl+Backspace");
    expect(win("Add a row below (⌘⌥↓)")).toBe("Add a row below (Ctrl+Alt+Down)");
    expect(win("Settings (⌘,)")).toBe("Settings (Ctrl+,)");
    expect(win("Collapse (⌘.)")).toBe("Collapse (Ctrl+.)");
    expect(win("Close the split (⌘\\)")).toBe("Close the split (Ctrl+\\)");
    expect(win("⇧2")).toBe("Shift+2");
    expect(win("⇧j ⇧k")).toBe("Shift+j Shift+k");
    expect(win("⌘Z takes it back.")).toBe("Ctrl+Z takes it back.");
  });
  it("keep words after a lone modifier", () => {
    expect(win("⌥-drag")).toBe("Alt-drag");
    expect(win("⌥-click takes it back")).toBe("Alt-click takes it back");
    expect(win("⇧ while rotating")).toBe("Shift while rotating");
    expect(win("Nudge 8 px (⇧ 32)")).toBe("Nudge 8 px (Shift 32)");
  });
  it("map keys that differ on Windows", () => {
    expect(win("Stage (⌃⌘F, Esc leaves)")).toBe("Stage (F11, Esc leaves)");
    expect(win("Open quick capture (⌥Space)")).toBe("Open quick capture (Ctrl+Alt+Space)");
    expect(win("Plain text")).toBe("Plain text");
  });
});

describe("vault file paths", () => {
  it("use the vault folder's separator", () => {
    expect(joinVaultFile("/Users/alex/Vault/", "assets/a b.png")).toBe("/Users/alex/Vault/assets/a b.png");
    expect(joinVaultFile("C:\\Users\\alex\\Vault", "assets/x.png")).toBe("C:\\Users\\alex\\Vault\\assets\\x.png");
    expect(joinVaultFile("\\\\nas\\team\\Vault\\", "a/b.md")).toBe("\\\\nas\\team\\Vault\\a\\b.md");
  });
});

describe("modifier", () => {
  it("is ⌘ on macOS and Ctrl elsewhere", () => {
    expect(modPressed({ metaKey: true, ctrlKey: false }, true)).toBe(true);
    expect(modPressed({ metaKey: false, ctrlKey: true }, true)).toBe(false);
    expect(modPressed({ metaKey: false, ctrlKey: true }, false)).toBe(true);
    expect(modPressed({ metaKey: true, ctrlKey: false }, false)).toBe(false);
  });
});
