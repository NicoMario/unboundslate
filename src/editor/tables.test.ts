// @vitest-environment jsdom
// Tables (tables.ts) and editor keys (keys.ts): structure, row/cell patching,
// keyboard handling. Synthetic fixtures only.
import { afterEach, describe, expect, test } from "vitest";
import { Editor } from "@tiptap/core";
import { documentExtensions } from "./schema";
import { TableKeys, TableToolbar, splitRow } from "./tables";
import { KeepTabInEditor, leaveCallout } from "./keys";

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
});

function open(md: string): Editor {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const ed = new Editor({ element: el, extensions: [...documentExtensions(), TableKeys, TableToolbar, KeepTabInEditor], content: md, contentType: "markdown" });
  editors.push(ed);
  return ed;
}

function caretIn(ed: Editor, needle: string, end = true) {
  let at = -1;
  ed.state.doc.descendants((n, pos) => {
    if (at < 0 && n.isText && n.text?.includes(needle)) at = pos + n.text.indexOf(needle) + (end ? needle.length : 0);
  });
  ed.commands.setTextSelection(at);
}

const press = (ed: Editor, key: string, shift = false) =>
  ed.view.someProp("handleKeyDown", (f) => f(ed.view, new KeyboardEvent("keydown", { key, shiftKey: shift, bubbles: true })));

const TABLE = "| Name | Wert |\n|:-----|-----:|\n| alpha    | 1    |\n| beta | 22 |\n";

describe("tables", () => {
  test("parse into a table with alignment", () => {
    const ed = open(TABLE);
    const table = ed.state.doc.child(0);
    expect(table.type.name).toBe("table");
    expect(table.childCount).toBe(3);
    expect(table.child(1).child(1).attrs.align).toBe("right");
    expect(ed.getMarkdown()).toBe(TABLE);
  });

  test("a cell edit changes only that row and keeps the cell's padding", () => {
    const ed = open(TABLE);
    caretIn(ed, "1");
    ed.commands.insertContent("0");
    expect(ed.getMarkdown()).toBe("| Name | Wert |\n|:-----|-----:|\n| alpha    | 10   |\n| beta | 22 |\n");
  });

  test("Tab moves to the next cell with the caret at its end", () => {
    const ed = open(TABLE);
    caretIn(ed, "alpha");
    expect(press(ed, "Tab")).toBe(true);
    ed.commands.insertContent("X");
    expect(ed.getMarkdown()).toContain("| 1X ");
  });

  test("Enter moves to the cell below; at the end it adds a row", () => {
    const ed = open(TABLE);
    caretIn(ed, "beta");
    press(ed, "Enter");
    ed.commands.insertContent("gamma");
    const md = ed.getMarkdown();
    expect(md.split("\n").length).toBe(TABLE.split("\n").length + 1);
    expect(md).toContain("gamma");
    // The new row keeps the column alignment.
    const table = ed.state.doc.child(0);
    expect(table.child(3).child(1).attrs.align).toBe("right");
    expect(md.startsWith("| Name | Wert |\n|:-----|-----:|\n| alpha    | 1    |\n| beta | 22 |\n")).toBe(true);
  });

  test("adding a column rewrites the delimiter row only for the new column", () => {
    const ed = open(TABLE);
    caretIn(ed, "Wert");
    ed.commands.addColumnAfter();
    const lines = ed.getMarkdown().split("\n");
    expect(lines[1].startsWith("|:-----|-----:|")).toBe(true);
    expect(lines[0].split("|").length).toBe(5);
  });

  test("row splitting respects escapes and code spans", () => {
    expect(splitRow("| a \\| b | `x|y` |").cells).toEqual([" a \\| b ", " `x|y` "]);
    expect(splitRow("a | b").cells).toEqual(["a ", " b"]);
  });

  test("a table with a short delimiter row stays a paragraph", () => {
    const md = "| a | b | c |\n|---|---|\n| 1 | 2 | 3 |\n";
    const ed = open(md);
    expect(ed.state.doc.child(0).type.name).toBe("paragraph");
    expect(ed.getMarkdown()).toBe(md);
  });
});

describe("keys", () => {
  test("Tab in a callout paragraph stays in the editor", () => {
    const ed = open("> [!tip] Title\n> Body text\n");
    caretIn(ed, "Body text");
    expect(press(ed, "Tab")).toBe(true);
    ed.commands.insertContent("Q");
    expect(ed.getMarkdown()).toBe("> [!tip] Title\n> Body textQ\n");
  });

  test("Tab still indents list items", () => {
    const ed = open("- one\n- two\n");
    caretIn(ed, "two");
    press(ed, "Tab");
    expect(ed.state.doc.child(0).childCount).toBe(1);
  });

  test("Enter on an empty last line leaves the callout", () => {
    const ed = open("> [!note]\n> Body\n");
    caretIn(ed, "Body");
    ed.commands.splitBlock();
    expect(leaveCallout(ed)).toBe(true);
    expect(ed.state.doc.childCount).toBe(2);
    expect(ed.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(ed.state.selection.$from.depth).toBe(1);
  });
});
