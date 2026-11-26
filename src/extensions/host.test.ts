// --- history --- The extension host's capability checks, with the real
// frame runtime and the bundled example extensions.
import { describe, expect, it, vi } from "vitest";
import runtime from "./runtime.js?raw";
import sortCode from "../../src-tauri/resources/extensions/sort-lines/main.js?raw";
import sortManifest from "../../src-tauri/resources/extensions/sort-lines/manifest.json";
import countCode from "../../src-tauri/resources/extensions/word-count/main.js?raw";
import countManifest from "../../src-tauri/resources/extensions/word-count/manifest.json";
import { ExtensionSession, frameDocument, handleApi, type HostCallbacks, type NoteContext, type Proposal } from "./host";
import type { ExtensionInfo, Manifest } from "../history/api";

const note: NoteContext = { path: "notes/list.md", title: "List", body: "- pear\n- apple\n  - green\n- fig\n", frontmatter: { title: "List" }, raw: "---\ntitle: List\n---\n- pear\n- apple\n  - green\n- fig\n" };

function info(manifest: Manifest, granted: string[]): ExtensionInfo {
  return { id: manifest.id, manifest, hash: "h", state: "enabled", problems: [], granted, requested_new: [], bundled: true, frame_url: null };
}

/** Run an extension's code with the real runtime in a fake frame. */
function boot(ext: ExtensionInfo, code: string, cb: HostCallbacks) {
  const listeners: ((e: { source: unknown; data: unknown }) => void)[] = [];
  const parentWin = { postMessage: (m: unknown) => queueMicrotask(() => void session.receive(m as never)) };
  const frameWin = { addEventListener: (_t: string, f: (e: { source: unknown; data: unknown }) => void) => listeners.push(f) };
  const session = new ExtensionSession(ext, cb, (m) => queueMicrotask(() => listeners.forEach((f) => f({ source: parentWin, data: m }))), 1000);
  new Function("window", "parent", `${runtime}\nconst slate = window.slate;\n${code}`)(frameWin, parentWin);
  return session;
}

describe("extension host", () => {
  it("an extension without note.write cannot propose an edit", async () => {
    const propose = vi.fn();
    const s = boot(info(sortManifest as Manifest, ["note.read"]), sortCode, { note: () => note, propose });
    await expect(s.run("sort")).rejects.toThrow("capability note.write not granted");
    expect(propose).not.toHaveBeenCalled();
  });

  it("granting is not enough when the manifest does not declare it (and vice versa)", async () => {
    const m = { ...(countManifest as Manifest) };
    await expect(handleApi(info(m, ["note.read", "note.write"]), "note.proposeEdit", { body: "" }, { note: () => note, propose: vi.fn() })).rejects.toThrow("note.write");
    await expect(handleApi(info(m, []), "note.read", null, { note: () => note, propose: vi.fn() })).rejects.toThrow("note.read");
    await expect(handleApi(info(m, ["note.read"]), "vault.delete", null, { note: () => note, propose: vi.fn() })).rejects.toThrow("unknown API method");
  });

  it("a write extension proposes the edit (never writes itself)", async () => {
    const proposals: Proposal[] = [];
    const s = boot(info(sortManifest as Manifest, ["note.read", "note.write"]), sortCode, { note: () => note, propose: (p) => proposals.push(p) });
    const r = await s.run("sort");
    expect(r?.rows?.[0].label).toBe("Proposed");
    expect(proposals).toHaveLength(1);
    expect(proposals[0].body).toBe("- apple\n  - green\n- fig\n- pear\n");
    expect(proposals[0].base).toBe(note.raw);
  });

  it("word count reads the note", async () => {
    const s = boot(info(countManifest as Manifest, ["note.read"]), countCode, { note: () => ({ ...note, body: "# Plan\n\nThe budget is approved.\n\n```js\nconst x = 1\n```\n" }), propose: vi.fn() });
    const r = await s.run("count");
    expect(r?.rows?.find((x) => x.label === "Words")?.value).toBe("5");
  });

  it("only declared commands run, and a disposed extension stops", async () => {
    const s = boot(info(countManifest as Manifest, ["note.read"]), countCode, { note: () => note, propose: vi.fn() });
    await expect(s.run("other")).rejects.toThrow("no command");
    s.dispose();
    expect(s.disposed).toBe(true);
  });

  it("frames have their own CSP and cannot end the script early", () => {
    const html = frameDocument("const s = '</script><img src=x>';");
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain("'</script><img");
  });
});
