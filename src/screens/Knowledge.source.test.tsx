// @vitest-environment jsdom
import { act } from "react";
import type { Editor } from "@tiptap/core";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { Knowledge } from "./Knowledge";
import { useSlate } from "../lib/store";
import type { NodeDocument, NodeSummary } from "../lib/api";

// This test drives the document pane. The folder tree needs browser layout.
vi.mock("../components/PageTree", () => ({ PageTree: () => null }));

const node: NodeSummary = {
  id: "workshop", path: "Workshop.md", title: "Workshop", kind: "markdown", node_type: "note",
  client: null, project: null, status: null, priority_score: null, due_date: null,
  duration_minutes: null, gcal_event_id: null, github_issue_url: null, tags: [],
};
const original = "# Workshop\r\n\r\n- [ ] Café 🗒\r\n";
const doc: NodeDocument = {
  vault_path: "Workshop", raw: original, context: {
    node, body: original, frontmatter: {}, outgoing: [], backlinks: [], transclusions: [], unlinked_mentions: [], open_blockers: [],
  },
};
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

async function mount(document: NodeDocument) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.document.body.append(container);
  useSlate.setState({ doc: document, nodes: [node], checkboxSource: { note_id: node.id, note_path: node.path, note_title: node.title, line: 3, text: "Café 🗒" } });
  root = createRoot(container);
  await act(async () => root.render(<Knowledge />));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  container.remove();
  useSlate.setState(useSlate.getInitialState(), true);
  clearMocks();
  vi.unstubAllGlobals();
});

test("source and page saves preserve the original vault, Unicode and CRLF", async () => {
  const calls: unknown[] = [];
  mockIPC((cmd, args) => {
    if (cmd === "save_node_raw") {
      calls.push(args);
      return { id: node.id, raw: (args as { raw: string }).raw, merged: false };
    }
    if (cmd === "database_row" || cmd === "daily_of") return null;
    return [];
  });
  await mount(doc);
  const input = container.querySelector<HTMLTextAreaElement>('[aria-label="Markdown source"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, input.value.replace("Café", "Résumé"));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent.startsWith("Save "))!;
  await act(async () => button.click());
  expect(calls).toEqual([{ path: node.path, raw: original.replace("Café", "Résumé"), base: original, vault: doc.vault_path }]);
  expect(input.value).toContain("Résumé 🗒");
  expect(button.disabled).toBe(true);
  const page = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(tab => tab.textContent === "Page")!;
  await act(async () => page.click());
  expect(container.querySelector('[contenteditable="true"]')?.textContent).toContain("Résumé 🗒");
  const editor = (globalThis as typeof globalThis & { __US_EDITOR__: Editor }).__US_EDITOR__;
  let position = -1;
  editor.state.doc.descendants((n, pos) => {
    if (n.isText && n.text?.includes("Résumé")) position = pos + n.text.indexOf("Résumé");
  });
  expect(position).toBeGreaterThan(0);
  await act(async () => {
    editor.view.dispatch(editor.state.tr.insertText("Archive", position, position + "Résumé".length));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true }));
  });
  expect(calls[1]).toEqual({ path: node.path, raw: original.replace("Café", "Archive"), base: original.replace("Café", "Résumé"), vault: doc.vault_path });
});

test("damaged text opens as a read-only preview from a source-line link", async () => {
  mockIPC(() => []);
  await mount({ ...doc, encoding_read_only: true, raw: "�" });
  expect(container.textContent).toContain("Read-only preview");
  expect(container.querySelector('textarea, [contenteditable="true"]')).toBeNull();
});
