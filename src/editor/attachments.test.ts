// @vitest-environment jsdom
// Files dropped or pasted into a note (attachments.ts) and image sizes
// (media.tsx): the embed goes in as its own paragraph, every other byte of
// the note stays as it was, and a resize writes Obsidian's `|width`.
import { afterEach, describe, expect, test } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { documentExtensions } from "./schema";
import { embedTarget, insertEmbeds, pasteTarget } from "./attachments";
import { pastedName, sizeOf } from "./files";
import type { NodeSummary } from "../lib/api";

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
});
function open(md: string): Editor {
  const ed = new Editor({ extensions: documentExtensions(), content: md, contentType: "markdown" });
  editors.push(ed);
  return ed;
}
const node = (path: string): NodeSummary => ({ id: path, path, kind: "asset", title: path, node_type: "image" }) as NodeSummary;

describe("embed targets", () => {
  test("a unique file is embedded by name, a clash by path, other files by path", () => {
    expect(embedTarget({ path: "assets/shot.png", kind: "image", indexed: true }, [node("notes/a.md")])).toBe("shot.png");
    expect(embedTarget({ path: "assets/shot.png", kind: "image", indexed: true }, [node("old/Shot.png")])).toBe("assets/shot.png");
    expect(embedTarget({ path: "assets/offer.docx", kind: "file", indexed: false }, [])).toBe("assets/offer.docx");
  });
  test("pasted data gets an Obsidian-style name", () => {
    const f = new File(["x"], "image.png", { type: "image/png" });
    expect(pastedName(f, new Date(2026, 10, 26, 9, 30, 5))).toBe("Pasted image 20261126093005.png");
    expect(pastedName(new File(["x"], "rfp.pdf", { type: "application/pdf" }))).toBe("rfp.pdf");
  });
});

describe("inserting embeds keeps the rest of the file", () => {
  const md = "# Title\n\nFirst  paragraph with __strong__.\n\n* star\n* list\n";

  test("drop between two blocks adds one paragraph and changes nothing else", () => {
    const ed = open(md);
    const between = ed.state.doc.child(0).nodeSize + ed.state.doc.child(1).nodeSize;
    ed.view.dispatch(insertEmbeds(ed.state, between, ["shot.png"]));
    expect(ed.getMarkdown()).toBe("# Title\n\nFirst  paragraph with __strong__.\n\n![[shot.png]]\n\n* star\n* list\n");
  });

  test("several files become one paragraph each; at the end of the note too", () => {
    const ed = open(md);
    ed.view.dispatch(insertEmbeds(ed.state, ed.state.doc.content.size, ["a.png", "rfp.pdf", "assets/offer.docx"]));
    expect(ed.getMarkdown()).toBe(`${md}\n![[a.png]]\n\n![[rfp.pdf]]\n\n![[assets/offer.docx]]\n`);
  });

  test("pasting into an empty paragraph fills it; elsewhere the embed goes below the block", () => {
    const ed = open("One\n\n\n\nTwo\n");
    // The blank-lines paragraph between One and Two.
    const empty = ed.state.doc.child(0).nodeSize + 1;
    ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, empty)));
    const t = pasteTarget(ed.state);
    expect(t.to).toBeGreaterThan(t.from);
    ed.view.dispatch(insertEmbeds(ed.state, t.from, ["x.png"], t.to));
    expect(ed.getMarkdown()).toContain("One\n\n![[x.png]]");
    expect(ed.getMarkdown().endsWith("Two\n")).toBe(true);

    const ed2 = open("Some text here\n\nNext\n");
    ed2.view.dispatch(ed2.state.tr.setSelection(TextSelection.create(ed2.state.doc, 5)));
    const t2 = pasteTarget(ed2.state);
    ed2.view.dispatch(insertEmbeds(ed2.state, t2.from, ["y.png"], t2.to));
    expect(ed2.getMarkdown()).toBe("Some text here\n\n![[y.png]]\n\nNext\n");
  });

  test("inserting is fast: 50 drops into a 2,000-block note", () => {
    const big = Array.from({ length: 2000 }, (_, i) => `Paragraph ${i} with [[Link ${i}]].`).join("\n\n") + "\n";
    const ed = open(big);
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) ed.view.dispatch(insertEmbeds(ed.state, ed.state.doc.child(0).nodeSize, [`s${i}.png`]));
    const per = (performance.now() - t0) / 50;
    expect(per).toBeLessThan(300);
    expect(ed.getMarkdown().split("![[s").length - 1).toBe(50);
  });
});

describe("image size `|400` (Obsidian)", () => {
  test("parses width and width x height, nothing else", () => {
    expect(sizeOf("400")).toEqual({ width: 400, height: null });
    expect(sizeOf("400x300")).toEqual({ width: 400, height: 300 });
    expect(sizeOf("Alias text")).toBeNull();
    expect(sizeOf(null)).toBeNull();
  });

  test("embeds with sizes round-trip byte for byte, a resize changes only that embed", () => {
    const md = "Intro\n\n![[diagram.png|300]]\n\n![[photo.jpg|640x480]]\n\n![[assets/scan.png]]\n";
    const ed = open(md);
    expect(ed.getMarkdown()).toBe(md);
    let pos = -1;
    ed.state.doc.descendants((n, p) => {
      if (n.type.name === "embed" && n.attrs.target === "assets/scan.png") pos = p;
    });
    ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...ed.state.doc.nodeAt(pos)!.attrs, alias: "420" }));
    expect(ed.getMarkdown()).toBe("Intro\n\n![[diagram.png|300]]\n\n![[photo.jpg|640x480]]\n\n![[assets/scan.png|420]]\n");
    // Back to the natural size.
    ed.view.dispatch(ed.state.tr.setNodeMarkup(pos, undefined, { ...ed.state.doc.nodeAt(pos)!.attrs, alias: null }));
    expect(ed.getMarkdown()).toBe(md);
  });
});
