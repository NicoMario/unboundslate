// @vitest-environment jsdom
// The editor polish of the C3a work: highlights with colours, all callout
// types, toggle headings (folding never changes the file), fuzzy slash menu.
import { afterEach, describe, expect, test } from "vitest";
import { Editor } from "@tiptap/core";
import { documentExtensions, encodeText } from "./schema";
import { HeadingFold, headingFoldKey, headingSections, toggleHeading } from "./headingFold";
import { calloutType } from "./callouts";

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
});
function open(md: string, extra = false): Editor {
  const ed = new Editor({ extensions: [...documentExtensions(), ...(extra ? [HeadingFold] : [])], content: md, contentType: "markdown" });
  editors.push(ed);
  return ed;
}

describe("highlights", () => {
  test("parse with colour, write back the same bytes", () => {
    const ed = open("A ==🔴red== b\n");
    let color: unknown = null;
    ed.state.doc.descendants((n) => {
      const m = n.marks.find((x) => x.type.name === "highlight");
      if (m) color = m.attrs.color;
    });
    expect(color).toBe("red");
    expect(ed.getMarkdown()).toBe("A ==🔴red== b\n");
  });

  test("a new highlight and a recoloured one are written Obsidian-style", () => {
    const ed = open("one two\n");
    ed.commands.setTextSelection({ from: 1, to: 4 });
    ed.commands.toggleHighlight();
    expect(ed.getMarkdown()).toBe("==one== two\n");
    ed.commands.setTextSelection({ from: 5, to: 8 });
    ed.commands.toggleHighlight({ color: "blue" });
    expect(ed.getMarkdown()).toBe("==one== ==🔵two==\n");
  });

  test("literal == that would open a highlight is escaped, other = are not", () => {
    expect(encodeText("a ==b== c", false)).toBe("a \\==b== c");
    expect(encodeText("a == b and x=y", false)).toBe("a == b and x=y");
  });
});

describe("callout types", () => {
  test("aliases belong to their Obsidian type", () => {
    expect(calloutType("FAQ").kind).toBe("question");
    expect(calloutType("tldr").kind).toBe("abstract");
    expect(calloutType("error").tone).toBe("amber");
    expect(calloutType("unknown-kind").kind).toBe("note");
  });

  test("changing a callout's type rewrites only its first line", () => {
    const md = "> [!FAQ]- Folded question\n> body **x**\n> more\n\nAfter\n";
    const ed = open(md);
    ed.view.dispatch(ed.state.tr.setNodeMarkup(0, undefined, { ...ed.state.doc.child(0).attrs, kind: "warning" }));
    expect(ed.getMarkdown()).toBe("> [!warning]- Folded question\n> body **x**\n> more\n\nAfter\n");
  });
});

describe("toggle headings", () => {
  const md = "# A\n\nText\n\n## B\n\n- item\n\n# C\n\nEnd\n";

  test("sections end at the next heading of the same or a higher level", () => {
    const ed = open(md);
    const s = headingSections(ed.state.doc);
    expect(s.map((x) => [x.level, x.key])).toEqual([
      [1, "§ A"],
      [2, "§ B"],
      [1, "§ C"],
    ]);
    expect(s[0].end).toBe(s[2].pos);
    expect(s[1].end).toBe(s[2].pos);
    expect(s[2].end).toBe(ed.state.doc.content.size);
  });

  test("folding and unfolding never change the Markdown", () => {
    const ed = open(md, true);
    toggleHeading(ed.state, ed.view.dispatch, 0);
    expect(headingFoldKey.getState(ed.state)?.keys).toEqual(["§ A"]);
    expect(ed.getMarkdown()).toBe(md);
    expect(ed.view.dom.querySelectorAll(".is-fold-hidden").length).toBe(3); // Text, ## B, the list
    toggleHeading(ed.state, ed.view.dispatch, 0);
    expect(ed.view.dom.querySelectorAll(".is-fold-hidden").length).toBe(0);
    expect(ed.getMarkdown()).toBe(md);
  });

  test("stored folds load by key; a renamed heading unfolds", () => {
    const ed = open(md, true);
    ed.view.dispatch(ed.state.tr.setMeta(headingFoldKey, { set: ["§ B", "list item key"] }));
    expect(headingFoldKey.getState(ed.state)?.keys).toEqual(["§ B"]);
    const b = headingSections(ed.state.doc)[1];
    ed.view.dispatch(ed.state.tr.insertText("X", b.pos + 2));
    expect(headingFoldKey.getState(ed.state)?.keys).toEqual([]);
  });
});

// jsdom has no ClipboardEvent; ProseMirror's pasteText only needs the type.
(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {
  clipboardData = null;
};

describe("smart paste of URLs (offline: no title fetch)", () => {
  test("a URL pasted on an empty line stays a URL, written as an autolink", () => {
    const ed = open("Before\n\nAfter\n");
    ed.commands.setTextSelection(ed.state.doc.child(0).nodeSize - 1);
    ed.commands.splitBlock();
    ed.view.pasteText("https://example.com/a-b?c=1");
    expect(ed.getMarkdown()).toBe("Before\n\n<https://example.com/a-b?c=1>\n\nAfter\n");
  });

  test("a URL pasted over selected text links that text", () => {
    const ed = open("Read the docs today\n");
    ed.commands.setTextSelection({ from: 10, to: 14 });
    ed.view.pasteText("https://example.com/docs");
    expect(ed.getMarkdown()).toBe("Read the [docs](https://example.com/docs) today\n");
  });
});
