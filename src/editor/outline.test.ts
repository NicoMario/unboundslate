// @vitest-environment jsdom
// Outliner keys: fold keys, folding keeps the Markdown, moving items.
import { afterEach, describe, expect, test } from "vitest";
import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { TextSelection } from "@tiptap/pm/state";
import { baseExtensions } from "./schema";
import { foldables, listFoldKey, ListFold, moveBlock, toggleFold } from "./outline";

const MD = "- Phase 1\n  - design\n  - build\n- Phase 2\n- Phase 1\n  - again";

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

function make(md: string, onChange: (k: string[]) => void = () => {}) {
  editor = new Editor({
    extensions: [...baseExtensions(), Markdown.configure({ indentation: { style: "space", size: 2 } }), ListFold.configure({ onChange })],
    content: md,
    contentType: "markdown",
  });
  return editor;
}

/** Put the caret inside the first text node containing `text`. */
function caretIn(e: Editor, text: string) {
  let at = -1;
  e.state.doc.descendants((n, pos) => {
    if (at < 0 && n.isText && n.text?.includes(text)) at = pos + n.text.indexOf(text) + 1;
  });
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, at)));
}

describe("folding list items", () => {
  test("only items with children fold; repeated lines get #n", () => {
    const e = make(MD);
    expect(foldables(e.state.doc).map((f) => f.key)).toEqual(["Phase 1", "Phase 1#2"]);
  });

  test("fold, persist keys, Markdown unchanged", () => {
    const saved: string[][] = [];
    const e = make(MD, (k) => saved.push(k));
    const [first] = foldables(e.state.doc);
    caretIn(e, "build");
    toggleFold(e.state, e.view.dispatch, first.pos);
    expect(listFoldKey.getState(e.state)?.keys).toEqual(["Phase 1"]);
    expect(saved.at(-1)).toEqual(["Phase 1"]);
    // The caret left the hidden children.
    expect(e.state.selection.$from.parent.textContent).toBe("Phase 1");
    expect(e.getMarkdown()).toBe(MD);
    expect(e.view.dom.querySelector("li.is-folded")).not.toBeNull();
  });

  test("stored folds load without being saved back; ⌘. toggles", () => {
    const saved: string[][] = [];
    const e = make(MD, (k) => saved.push(k));
    e.view.dispatch(e.state.tr.setMeta(listFoldKey, { set: ["Phase 1#2"] }));
    expect(listFoldKey.getState(e.state)?.folded).toEqual([foldables(e.state.doc)[1].pos]);
    expect(saved).toEqual([]);
    caretIn(e, "Phase 2");
    caretIn(e, "design");
    // A real key press (keyboardShortcut() drops meta-only transactions).
    const mac = /Mac/.test(navigator.platform);
    e.view.someProp("handleKeyDown", (f) => f(e.view, new KeyboardEvent("keydown", { key: ".", metaKey: mac, ctrlKey: !mac })));
    expect(listFoldKey.getState(e.state)?.keys).toEqual(["Phase 1", "Phase 1#2"]);
  });
});

describe("moving blocks", () => {
  test("⌥↓ moves a list item with its children, ⌥↑ moves it back", () => {
    const e = make(MD);
    caretIn(e, "Phase 1");
    moveBlock(e.state, e.view.dispatch, 1);
    expect(e.getMarkdown()).toBe("- Phase 2\n- Phase 1\n  - design\n  - build\n- Phase 1\n  - again");
    expect(e.state.selection.$from.parent.textContent).toBe("Phase 1");
    moveBlock(e.state, e.view.dispatch, -1);
    expect(e.getMarkdown()).toBe(MD);
  });

  test("nested items move among their siblings, folds follow the item", () => {
    const e = make(MD);
    caretIn(e, "build");
    e.commands.keyboardShortcut("Alt-ArrowUp");
    expect(e.getMarkdown()).toBe("- Phase 1\n  - build\n  - design\n- Phase 2\n- Phase 1\n  - again");
    const [first] = foldables(e.state.doc);
    toggleFold(e.state, e.view.dispatch, first.pos);
    caretIn(e, "Phase 2");
    moveBlock(e.state, e.view.dispatch, -1);
    expect(listFoldKey.getState(e.state)?.keys).toEqual(["Phase 1"]);
  });

  test("outside lists, top-level blocks move", () => {
    const e = make("First\n\nSecond\n\n## Third");
    caretIn(e, "Second");
    moveBlock(e.state, e.view.dispatch, 1);
    expect(e.getMarkdown()).toBe("First\n\n## Third\n\nSecond");
  });
});
