// @vitest-environment jsdom
// Markdown round trip. The demo vault goes through the editor's save path
// (byte-exact); the syntax samples test the plain serializer, which writes
// new and edited blocks.
import { describe, expect, test } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { MarkdownManager } from "@tiptap/markdown";
import { Editor } from "@tiptap/core";
import { baseExtensions, documentExtensions, encodeText, joinFrontmatter, parseLinkInner, splitFrontmatter } from "./schema";

const manager = new MarkdownManager({ extensions: baseExtensions() });
const roundTrip = (md: string) => manager.serialize(manager.parse(md));

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".md") ? [p] : [];
  });
}

// Opening and saving through the editor (with fidelity.ts) is byte-exact.
describe("demo vault", () => {
  for (const file of walk("src-tauri/resources/demo-vault")) {
    test(file.replace("src-tauri/resources/demo-vault/", ""), () => {
      const raw = readFileSync(file, "utf8");
      const { frontmatter, body } = splitFrontmatter(raw);
      const ed = new Editor({ extensions: documentExtensions(), content: body, contentType: "markdown" });
      expect(joinFrontmatter(frontmatter, ed.getMarkdown())).toBe(raw);
      ed.destroy();
    });
  }
});

test("relative links render in the keyboard tab order without rewriting Markdown", () => {
  const raw = "[Workbook](../Files/Team%20plan.xlsx)";
  const editor = new Editor({ extensions: documentExtensions(), content: raw, contentType: "markdown" });
  try {
    expect(editor.view.dom.querySelector("a")?.getAttribute("tabindex")).toBe("0");
    expect(editor.getMarkdown()).toBe(raw);
  } finally { editor.destroy(); }
});

const SAMPLES: Record<string, string> = {
  wikilinks: "See [[Acme Corp]], [[Note#Heading|alias]] and [[Note#^block-id]].",
  embeds: "![[Architecture Workshop#^ingest-flow]]\n\nInline: see ![[assets/acme-rfp.pdf]] here.",
  callout: "> [!warning] Mind the gap\n> First line with [[Link]].\n>\n> - item one\n> - item two",
  calloutNoTitle: "> [!tip]\n> Just a tip.",
  quote: "> A plain quote.",
  mathInline: "Energy $E = mc^2$ and money $5 and $10 stay text.",
  mathBlock: "$$\n\\int_0^1 x^2\\,dx = \\tfrac{1}{3}\n$$",
  blockIds: "A paragraph with an id. ^my-block\n\n- list item ^item-1",
  literals: "snake_case_name, AT&T, 3 * 4 = 12, a < b, x_1 and C:\\path",
  tasks: "- [ ] open\n- [x] done\n  - [ ] nested",
  ordered: "1. one\n2. two\n3. three",
  code: "```rust\nfn main() { println!(\"[[not a link]]\"); }\n```",
  table: "| a   | b   |\n| --- | --- |\n| 1   | 2   |",
  html: "<details>\n<summary>More</summary>\n\nHidden\n\n</details>",
  marks: "**bold**, *italic*, ~~gone~~ and `code`.",
  link: "A [markdown link](https://example.com) stays.",
  rule: "Above\n\n---\n\nBelow",
  headings: "# One\n\n## Two\n\n### Three",
  codeSpanLink: "Write `[[Note]]` to link, and `$x$` for math.",
  nestedCallout: "> [!todo] Next\n> - [ ] write [[Spec]]\n> - [x] review",
  mixed: "Paragraph one\nstill paragraph one.\n\n1. first\n   - nested bullet\n2. second",
  columns: ':::: {.columns}\n::: {.column width="40%"}\n## Left\n\nText with [[Link]].\n:::\n::: {.column width="60%"}\n- one\n- two\n:::\n::::',
  columnsBare: "::: columns\n::: column\nA\n:::\n::: column\nB\n\n> [!tip]\n> Nested callout.\n:::\n:::",
  columnsEmpty: ":::: {.columns}\n::: {.column}\n:::\n::: {.column}\nRight\n:::\n::::\n\nAfter the columns.",
  timestamps: "![[assets/recording-2026-11-25-0940.m4a]]\n\n[00:00:05] Intro by Alex\n\n[00:03:12] Budget question",
  colonsText: "Ratio 3:2 and ::: not a fence here.",
};

describe("syntax samples", () => {
  for (const [name, md] of Object.entries(SAMPLES)) {
    test(name, () => expect(roundTrip(md).trim()).toBe(md));
  }
  test("parses into the right nodes", () => {
    const doc = manager.parse(SAMPLES.wikilinks + "\n\n" + SAMPLES.callout + "\n\n" + SAMPLES.mathBlock);
    const types = JSON.stringify(doc);
    for (const t of ["wikiLink", "callout", "mathBlock"]) expect(types).toContain(`"${t}"`);
  });
});

describe("columns", () => {
  test("parse into columns with widths", () => {
    const doc = manager.parse(SAMPLES.columns) as { content: { type: string; content: { type: string; attrs: { width: string } }[] }[] };
    expect(doc.content[0].type).toBe("columns");
    expect(doc.content[0].content.map((c) => [c.type, c.attrs.width])).toEqual([
      ["column", "40%"],
      ["column", "60%"],
    ]);
    const bare = manager.parse(SAMPLES.columnsBare) as { content: { type: string; content: unknown[] }[] };
    expect(bare.content[0].type).toBe("columns");
    expect(JSON.stringify(bare)).toContain('"callout"');
  });
  test("a changed width rewrites only that fence", () => {
    const doc = manager.parse(SAMPLES.columns) as { content: { content: { attrs: { width: string } }[] }[] };
    doc.content[0].content[0].attrs.width = "30%";
    doc.content[0].content[1].attrs.width = "70%";
    const md = manager.serialize(doc as never);
    expect(md).toContain('::: {.column width="30%"}\n## Left');
    expect(md).toContain('::: {.column width="70%"}\n- one');
    expect(md.startsWith(":::: {.columns}\n")).toBe(true);
  });
  test("an unclosed fence stays text", () => {
    const md = ":::: {.columns}\n::: {.column}\nNever closed";
    expect(JSON.stringify(manager.parse(md))).not.toContain('"columns"');
  });
});

describe("helpers", () => {
  test("link parts", () => {
    expect(parseLinkInner("Note#^b1|Alias")).toEqual({ target: "Note", sub: "^b1", alias: "Alias" });
    expect(parseLinkInner("Plain")).toEqual({ target: "Plain", sub: null, alias: null });
  });
  test("text encoder escapes only what would re-parse", () => {
    expect(encodeText("[[x]]", false)).toBe("\\[[x\\]]");
    expect(encodeText("# not a heading", true)).toBe("\\# not a heading");
    expect(encodeText("a_b & c", false)).toBe("a_b & c");
  });
  test("frontmatter is split and joined losslessly", () => {
    const raw = "---\nid: a\ntitle: A\n---\n# A\n\nBody\n";
    const { frontmatter, body } = splitFrontmatter(raw);
    expect(frontmatter).toBe("---\nid: a\ntitle: A\n---\n");
    expect(joinFrontmatter(frontmatter, body)).toBe(raw);
  });
});
