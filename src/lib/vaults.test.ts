// --- onboarding ---
import { describe, expect, it } from "vitest";
import { homeFrom, locationLabel, nameProblem, shortAccount, tildePath } from "./vaults";

describe("vault labels", () => {
  it("shortens long accounts after the @", () => {
    expect(shortAccount("alex@example.com")).toBe("alex@example.com");
    expect(shortAccount("alex.morgan@northwind-consulting.example")).toBe("alex.morgan@…");
    expect(shortAccount("a-very-long-organisation-name-without-at")).toBe("a-very-long-organisation-…");
    expect(shortAccount(null)).toBeNull();
  });

  it("names provider and account", () => {
    expect(locationLabel({ name: "Google Drive", account: "alex@example.com" })).toBe("Google Drive · alex@example.com");
    expect(locationLabel({ label: "iCloud Drive", account: null })).toBe("iCloud Drive");
  });

  it("writes paths in the home folder with ~", () => {
    const home = homeFrom([{ id: "documents", parent: "/Users/alex/Documents", label: "Documents", account: null, hint: "", provider: null }]);
    expect(home).toBe("/Users/alex");
    expect(tildePath("/Users/alex/Library/CloudStorage/OneDrive-X", home)).toBe("~/Library/CloudStorage/OneDrive-X");
    expect(tildePath("/Users/alexandra/x", home)).toBe("/Users/alexandra/x");
    expect(tildePath("/Volumes/Share", null)).toBe("/Volumes/Share");
  });

  it("checks vault names like the Rust side", () => {
    expect(nameProblem("UnboundSlate")).toBeNull();
    expect(nameProblem("  ")).not.toBeNull();
    expect(nameProblem(".hidden")).not.toBeNull();
    expect(nameProblem("a/b")).not.toBeNull();
    expect(nameProblem("a:b")).not.toBeNull();
  });
});
