// @vitest-environment jsdom
// --- web --- what the browser bridge answers itself and what it sends to the app
import { describe, expect, it } from "vitest";
import { inBrowserBridge, localAnswer, webAssetUrl } from "./webBridge";

describe("web bridge", () => {
  it("stays off without the server's page marker", () => {
    expect(inBrowserBridge).toBe(false);
  });

  it("sends app and plugin commands to the server", () => {
    expect(localAnswer("get_app_info", undefined)).toBeUndefined();
    expect(localAnswer("save_node_raw", { path: "a.md", raw: "x" })).toBeUndefined();
    expect(localAnswer("plugin:dialog|open", {})).toBeUndefined();
  });

  it("answers window commands in the page", () => {
    expect(localAnswer("plugin:window|show", { label: "main" })).toEqual({ value: null });
    expect(localAnswer("plugin:window|set_theme", { value: "dark" })).toEqual({ value: null });
    expect(localAnswer("plugin:window|is_visible", {})).toEqual({ value: true });
    expect(localAnswer("plugin:window|is_maximized", {})).toEqual({ value: false });
    expect(localAnswer("plugin:window|is_fullscreen", {})).toEqual({ value: false });
    expect(localAnswer("plugin:webview|create_webview_window", {})).toEqual({ error: "Opening another window needs the desktop app." });
  });

  it("serves vault files from the local server", () => {
    expect(webAssetUrl("/Vault/assets/a b.png")).toBe("/__web/asset?path=%2FVault%2Fassets%2Fa%20b.png");
    expect(webAssetUrl("C:\\Vault\\x.pdf")).toBe("/__web/asset?path=C%3A%5CVault%5Cx.pdf");
  });
});
