// @vitest-environment jsdom
// Byte fidelity of the editor (fidelity.ts): opening and saving without edits
// changes 0 bytes; editing one block changes only that block, and keeps the
// block's own spelling where the edit does not touch it. All fixtures are
// synthetic.
import { afterEach, describe, expect, test } from "vitest";
import { Editor } from "@tiptap/core";
import { documentExtensions } from "./schema";
import { applySourceInput, diffSegments, mapEdit } from "./fidelity";

const editors: Editor[] = [];
afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
});

function open(md: string): Editor {
  const ed = new Editor({ extensions: documentExtensions(), content: md, contentType: "markdown" });
  editors.push(ed);
  return ed;
}

/** Document position of the first occurrence of `needle` in a text node (+ offset). */
function posOf(ed: Editor, needle: string, offset = 0): number {
  let found = -1;
  ed.state.doc.descendants((n, pos) => {
    if (found >= 0) return false;
    if (n.isText && n.text) {
      const i = n.text.indexOf(needle);
      if (i >= 0) found = pos + i + offset;
    }
    return true;
  });
  if (found < 0) throw new Error(`not found: ${needle}`);
  return found;
}

function type(ed: Editor, needle: string, text: string, offset = needle.length) {
  ed.view.dispatch(ed.state.tr.insertText(text, posOf(ed, needle, offset)));
}

/** Expect `after` to equal `before` with `inserted` added at one place. */
function expectInsertOnly(before: string, after: string, inserted: string) {
  let p = 0;
  while (p < before.length && before[p] === after[p]) p++;
  expect(after.slice(0, p) + after.slice(p + inserted.length)).toBe(before);
  expect(after.slice(p, p + inserted.length)).toBe(inserted);
}

/** Every syntax class the audit found or the vaults use, as synthetic notes. */
export const FIXTURES: Record<string, string> = {
  blankLines: "# Title\n\n\n\nText after three blank lines.\n\n\n- a\n- b\n\n\n",
  noFinalNewline: "Just one line",
  leadingBlank: "\n\nStarts after blank lines.\n",
  trailingSpaces: "Line with trailing spaces   \nnext line  \n\nPara\t\n",
  crlf: "# Title\r\n\r\nFirst line\r\nsecond line\r\n\r\n- item\r\n",
  setext: "Heading\n=======\n\nSub\n---\n\nText\n",
  bullets: "* star\n* list\n\n+ plus\n+ list\n\n1) paren\n2) list\n",
  emphasis: "_em_ and __strong__ and ***both*** and ~~del~~\n",
  rules: "***\n\n___\n\n- - -\n",
  escapes: "a \\| b and 1\\. not a list and \\*stars\\* and C:\\\\path\n",
  autolinks: "See <https://example.com/a?b=c> and https://plain.example.com and <mail@example.com>.\n",
  angleLinks: "siehe [Raumplanung](<Raumplanung im Neubau.md>) und [Bild](Mein%20Bild.png) und [x](<a b.md> \"Titel\").\n",
  refLinks: "Read [the docs][d] and [d].\n\n[d]: https://example.com/docs \"Docs\"\n",
  boldLinks: "**Maßgeblich ist [[Vertriebsplan|Plan]].** and **[[Einarbeitung|öffnen]]** and *[[Note]]*\n",
  currency: "**ca. 580 US-$/Monat für A, ca. 537 US-$ danach**. Also $5 and $10, and $x^2$ math.\n",
  inlineHtml: 'Text <span style="color:red">rot</span> weiter<br>neu <kbd>⌘</kbd>\n',
  blockHtml: "<details>\n<summary>More</summary>\n\nHidden\n\n</details>\n\n<!-- a comment -->\n",
  footnotes: "A claim[^1] and another[^note].\n\n[^1]: Die Quelle.\n[^note]: Second source\n    with a continuation.\n",
  templater: '<%* const t = await tp.system.prompt("Titel") %>\n# <% tp.file.title %>\n\nCreated <% tp.date.now("YYYY-MM-DD") %>\n',
  emptyItems: "## Optionen\n\n1. \n2. \n\n- \n- [ ] \n",
  embeds: "![[diagram.png|300]]\n\n![[Note#Heading]] and ![[doc.pdf#page=3]]\n",
  blockIds: "A paragraph with an id. ^my-block\n\n- list item ^item-1\n\n^standalone\n",
  callouts: "> [!warning]- Folded\n> Body *text*.\n\n> [!tip]+ Open\n> - item\n\n> [!NOTE]\n> Upper case kind.\n",
  math: "Inline $E = mc^2$ here.\n\n$$\n\\int_0^1 x^2\\,dx\n$$\n",
  tags: "#tag and #nested/tag and #2024 and a#not\n",
  comments: "Visible %% hidden inline %% text\n\n%%\nblock comment\n%%\n",
  dataview: "```dataview\nTABLE file.mtime FROM #project\n```\n\n```dataviewjs\ndv.list([1,2])\n```\n",
  codeBlocks: "~~~python\nprint('x')\n~~~\n\n    indented code\n\n````md\n```\nnested\n```\n````\n",
  tables: "| Name | Wert |\n|:-----|-----:|\n| a    | 1    |\n| b \\| c | `x|y` |\n\nText\n",
  tasks: "- [ ] open\n- [x] done\n- [/] half\n- [-] cancelled\n  - [ ] nested\n",
  nestedLists: "- a\n    - four spaces\n        - eight\n- b\n\n1. one\n   1. nested\n",
  hardBreaks: "line one  \nline two\\\nline three\n",
  wikilinks: "[[Note]], [[Note#Heading|alias]], [[Note#^block]] and [[folder/Ümlaut Note]]\n",
  highlight: "Some ==highlighted== text.\n",
  // --- editor --- syntax added by the C3a editor work
  highlightColors: "A ==🔴red== and ==🟢green **bold**== and ==plain== mark; a == b and x==y stay text.\n",
  highlightEdge: "Not ==  spaced== and not ===three=== but ==a\\=\\=b==.\n",
  embedSizes: "![[shot.png|400]]\n\n![[photo.jpg|640x480]]\n\n![[assets/offer.docx]] and ![[rfp.pdf]]\n",
  calloutTypes:
    "> [!abstract] Sum\n> a\n\n> [!tldr]\n> b\n\n> [!success]+ Done\n> c\n\n> [!FAQ]- Folded question\n> d\n\n> [!bug]\n> e\n\n> [!cite]\n> f\n\n> [!caution]\n> g\n",
  headingSections: "# A\n\nText\n\n## B\n\n- item\n\n# C\n\nEnd\n",
  columns: ':::: {.columns}\n::: {.column width="40%"}\nLeft\n:::\n::: {.column width="60%"}\nRight\n:::\n::::\n',
  frontmatterLike: "Text\n\n---\n\nAfter a rule\n",
  mixedEndings: "One\r\nTwo\nThree\r\n\r\nFour\n",
  unicode: "Grüße — „Zitat“ … 😀 and non-breaking\u00a0space\n",
  quote: "> Quote line one\n> line two\n>\n> > nested\n",
  malformedTable: "Text before.\n\n| ID | Ziel | R5 | R6 | Befund |\n|---|---|---|---|\n| F01 | Strategie | 1 | 1 | ok |\n\nAfter\n",
  blanksInTemplates: "Vorgang: ___ · Zeitraum: ___\nE ___ = N ___ + H ___\n",
  bareUrls: "#### Quellen\n- https://example.com/a-b_c?d=1\n- www.example.org\n",
};

describe("open and save without edits", () => {
  for (const [name, md] of Object.entries(FIXTURES)) {
    test(name, () => expect(open(md).getMarkdown()).toBe(md));
  }
});

describe("one edit changes only that block", () => {
  test("typing in the middle paragraph", () => {
    const md = "* star bullet\n* list\n\n\n__strong__ middle _em_ text\n\n<https://x.de>\n";
    const ed = open(md);
    type(ed, "middle", "X");
    expectInsertOnly(md, ed.getMarkdown(), "X");
  });

  test("the edited block keeps its markers and escapes", () => {
    const md = "* one\n* two \\* star\n* three\n";
    const ed = open(md);
    type(ed, "two", "!");
    expect(ed.getMarkdown()).toBe("* one\n* two! \\* star\n* three\n");
  });

  test("emphasis spelling survives an edit inside it", () => {
    const ed = open("Some __strong__ and _em_ words\n");
    type(ed, "strong", "o");
    expect(ed.getMarkdown()).toBe("Some __strongo__ and _em_ words\n");
  });

  test("angle-bracket links survive an edit next to them", () => {
    const md = "siehe [Raumplanung](<Raumplanung im Neubau.md>) jetzt\n";
    const ed = open(md);
    type(ed, "jetzt", "!");
    expect(ed.getMarkdown()).toBe("siehe [Raumplanung](<Raumplanung im Neubau.md>) jetzt!\n");
  });

  test("CRLF files stay CRLF", () => {
    const md = "First\r\n\r\nSecond line\r\nthird\r\n";
    const ed = open(md);
    type(ed, "Second", "X");
    expect(ed.getMarkdown()).toBe("First\r\n\r\nSecondX line\r\nthird\r\n");
  });

  test("a new paragraph gets blank lines around it, others stay", () => {
    const md = "# H\nText right below\n\n\nLast\n";
    const ed = open(md);
    const end = posOf(ed, "below", 5);
    ed.commands.setTextSelection(end);
    ed.commands.splitBlock();
    ed.commands.insertContent("New");
    expect(ed.getMarkdown()).toBe("# H\nText right below\n\nNew\n\n\nLast\n");
  });

  test("deleting a block removes only its bytes", () => {
    const md = "One\n\nTwo\n\n* three\n";
    const ed = open(md);
    const from = posOf(ed, "Two") - 1;
    ed.view.dispatch(ed.state.tr.delete(from, from + 5));
    expect(ed.getMarkdown()).toBe("One\n\n* three\n");
  });

  test("undo restores the original bytes", () => {
    const md = "* a\n* b\n\nText __x__\n";
    const ed = open(md);
    type(ed, "Text", "!");
    expect(ed.getMarkdown()).not.toBe(md);
    ed.commands.undo();
    expect(ed.getMarkdown()).toBe(md);
  });

  test("moving a block moves its source verbatim", () => {
    const md = "First __a__\n\n* second\n";
    const ed = open(md);
    const first = ed.state.doc.child(0);
    const tr = ed.state.tr.delete(0, first.nodeSize);
    tr.insert(tr.doc.content.size, first);
    ed.view.dispatch(tr);
    expect(ed.getMarkdown()).toBe("* second\n\nFirst __a__\n");
  });

  test("typing into a blank-line paragraph keeps the blank lines", () => {
    const md = "A\n\n\n\nB\n";
    const ed = open(md);
    expect(ed.state.doc.childCount).toBe(3);
    ed.view.dispatch(ed.state.tr.insertText("x", ed.state.doc.child(0).nodeSize + 1));
    const out = ed.getMarkdown();
    expect(out.startsWith("A\n\n")).toBe(true);
    expect(out.endsWith("\n\nB\n")).toBe(true);
    expect(out).toContain("x");
  });

  test("setContent reloads with a fresh source map", () => {
    const ed = open("Old\n");
    ed.commands.setContent("* new  \n* file\n\n\n", { contentType: "markdown", emitUpdate: false });
    expect(ed.getMarkdown()).toBe("* new  \n* file\n\n\n");
  });

  for (const [name, md] of Object.entries(FIXTURES)) {
    test(`edit in every block of ${name} stays inside the block`, () => {
      const ed = open(md);
      const count = ed.state.doc.childCount;
      for (let i = 0; i < count; i++) {
        const fresh = open(md);
        let at = -1;
        let offset = 0;
        fresh.state.doc.forEach((_c, o, idx) => {
          if (idx === i) offset = o;
        });
        fresh.state.doc.child(i).descendants((n, p) => {
          if (at >= 0) return false;
          if (n.isText && n.text && !n.marks.some((m) => m.type.name === "code" || m.type.name === "link") && n.text.length > 1) at = offset + 1 + p + 1;
          return true;
        });
        if (at < 0) continue;
        if (fresh.state.doc.resolve(at).parent.type.spec.code) continue;
        fresh.view.dispatch(fresh.state.tr.insertText("Q", at));
        const out = fresh.getMarkdown();
        expectInsertOnly(md, out, "Q");
        const check = open(out);
        expect(check.state.doc.toJSON()).toEqual(fresh.state.doc.toJSON());
      }
    });
  }
});

describe("diff helpers", () => {
  test("segments cover both strings", () => {
    const segs = diffSegments("- a\n- b", "* a\n* b");
    expect(segs.map((s) => s.eq)).toEqual([false, true, false, true]);
  });
  test("an edit maps into the original spelling", () => {
    expect(mapEdit("__x__ y", "**x** y", "**x** yz")[0]).toBe("__x__ yz");
    expect(mapEdit("\\* a", "\\* a", "\\* ab")[0]).toBe("\\* ab");
  });
});


test("preserves mixed line endings across textarea edits", () => {
  const original = "one\r\ntwo\nthree\rfour";
  expect(applySourceInput(original, "one\ntwo\nthree\nfour")).toBe(original);
  expect(applySourceInput(original, "one\nsecond\nthree\nfour")).toBe("one\r\nsecond\nthree\rfour");
  expect(applySourceInput(original, "one\ntwo\nthree\nfour\nmore")).toBe(original + "\r\nmore");
});
